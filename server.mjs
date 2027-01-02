// server.ts
import "dotenv/config";
import express2 from "express";
import fs7 from "fs";
import path6 from "path";
import { fileURLToPath } from "url";

// server/db.ts
import crypto2 from "crypto";
import fs4 from "fs";
import os2 from "os";
import path3 from "path";

// src/types.ts
var DEFAULT_PRINT_SETTINGS = {
  thermal: {
    paper_width_mm: 80,
    content_width_mm: 74,
    margin_top_mm: 2,
    margin_right_mm: 2,
    margin_bottom_mm: 2,
    margin_left_mm: 2,
    font_size_px: 11.5,
    show_logo: true,
    show_footer: true
  },
  a4: {
    paper_size: "A4",
    orientation: "portrait",
    margin_top_mm: 12,
    margin_right_mm: 12,
    margin_bottom_mm: 12,
    margin_left_mm: 12,
    font_size_px: 11,
    show_logo: true,
    show_kop: true
  }
};

// server/security.ts
import crypto from "crypto";
import net from "net";

// server/appDb.ts
import fs2 from "fs";
import path from "path";

// server/sqliteDriver.ts
import fs from "fs";
import { DatabaseSync } from "node:sqlite";
function configurePragmas(raw, isMemory) {
  raw.exec("PRAGMA busy_timeout = 5000;");
  raw.exec("PRAGMA temp_store = MEMORY;");
  raw.exec("PRAGMA cache_size = -16000;");
  if (!isMemory) {
    raw.exec("PRAGMA journal_mode = WAL;");
    raw.exec("PRAGMA synchronous = NORMAL;");
  }
}
function getSqliteDiskSize(filePath) {
  if (!filePath || filePath === ":memory:") return 0;
  let total = 0;
  for (const suffix of ["", "-wal"]) {
    const candidate = `${filePath}${suffix}`;
    try {
      if (fs.existsSync(candidate)) {
        total += fs.statSync(candidate).size;
      }
    } catch {
    }
  }
  return total;
}
function openSqliteFile(filePath) {
  const isMemory = filePath === ":memory:";
  const raw = new DatabaseSync(filePath);
  configurePragmas(raw, isMemory);
  const stmtCache = /* @__PURE__ */ new Map();
  const getCachedStmt = (sql) => {
    let stmt = stmtCache.get(sql);
    if (!stmt) {
      stmt = raw.prepare(sql);
      stmtCache.set(sql, stmt);
    }
    return stmt;
  };
  let closed = false;
  let txDepth = 0;
  return {
    filePath,
    exec(sql) {
      raw.exec(sql);
    },
    run(sql, params = []) {
      const res = getCachedStmt(sql).run(...params);
      return {
        changes: Number(res.changes || 0),
        lastInsertRowid: Number(res.lastInsertRowid || 0)
      };
    },
    get(sql, params = []) {
      const row = getCachedStmt(sql).get(...params);
      return row ? { ...row } : void 0;
    },
    all(sql, params = []) {
      return getCachedStmt(sql).all(...params).map((row) => ({ ...row }));
    },
    prepare(sql) {
      return raw.prepare(sql);
    },
    transaction(fn) {
      const isOuter = txDepth === 0;
      const savepoint = `sp_${txDepth}`;
      txDepth++;
      raw.exec(isOuter ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
      try {
        const result = fn();
        raw.exec(isOuter ? "COMMIT" : `RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (err) {
        try {
          raw.exec(isOuter ? "ROLLBACK" : `ROLLBACK TO SAVEPOINT ${savepoint}`);
          if (!isOuter) raw.exec(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
        }
        throw err;
      } finally {
        txDepth--;
      }
    },
    checkpoint(mode = "TRUNCATE") {
      if (isMemory || closed) return;
      try {
        raw.exec(`PRAGMA wal_checkpoint(${mode});`);
      } catch {
      }
    },
    scalarNumber(sql, params = []) {
      const row = getCachedStmt(sql).get(...params);
      if (!row) return 0;
      const firstVal = Object.values(row)[0];
      const n = Number(firstVal);
      return Number.isFinite(n) ? n : 0;
    },
    close() {
      if (closed) return;
      stmtCache.clear();
      if (!isMemory) {
        try {
          raw.exec("PRAGMA wal_checkpoint(TRUNCATE);");
        } catch {
        }
      }
      closed = true;
      raw.close();
    }
  };
}
function openSqliteWithRecovery(filePath) {
  const existed = fs.existsSync(filePath);
  if (existed) {
    try {
      const handle = openSqliteFile(filePath);
      handle.scalarNumber("PRAGMA schema_version");
      return { handle, existed: true };
    } catch {
      const backupPath = `${filePath}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(filePath, backupPath);
      } catch {
      }
      for (const suffix of ["", "-wal", "-shm"]) {
        const candidate = `${filePath}${suffix}`;
        try {
          if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
        } catch {
        }
      }
      return { handle: openSqliteFile(filePath), existed: false };
    }
  }
  return { handle: openSqliteFile(filePath), existed: false };
}

// server/appDb.ts
var APP_DB_FILENAME = "kassekolah.sqlite";
var ARCHIVE_DIR_NAME = "archives";
var TA_ID_PATTERN = /^[A-Za-z0-9_-]{2,20}$/;
var appDb = null;
var activeDbPath = "";
var lastMetaSig = "";
var lastProfileSig = "";
var lastSyncConfigSig = "";
var tableRowSnapshots = /* @__PURE__ */ new Map();
function resetSnapshots() {
  lastMetaSig = "";
  lastProfileSig = "";
  lastSyncConfigSig = "";
  tableRowSnapshots.clear();
}
function fastSig(vals) {
  let out = "";
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === void 0) {
      out += "\0";
    } else if (typeof v === "number") {
      out += `${v}\0`;
    } else {
      const s = String(v);
      out += `${s.length}:${s}\0`;
    }
  }
  return out;
}
function asStr(v, fallback = "") {
  return v == null ? fallback : String(v);
}
function asNullStr(v) {
  return v == null ? null : String(v);
}
function asNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function ensureColumnExists(db, table, column, ddl) {
  const cols = db.all(`PRAGMA table_info(${table})`);
  const exists = cols.some((c) => asStr(c.name) === column);
  if (!exists) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}
function ensureSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS school_profile (
      id INTEGER PRIMARY KEY,
      app_name TEXT NOT NULL DEFAULT 'KasSekolah',
      kode_sekolah TEXT NOT NULL DEFAULT '0000',
      nama_sekolah TEXT NOT NULL,
      alamat_singkat TEXT NOT NULL DEFAULT '',
      telepon TEXT NOT NULL DEFAULT '',
      header_kop TEXT NOT NULL DEFAULT '',
      footer_kwitansi TEXT NOT NULL DEFAULT '',
      logo_url TEXT NOT NULL DEFAULT '',
      print_settings_json TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_config (
      id INTEGER PRIMARY KEY,
      endpoint_url TEXT NOT NULL DEFAULT '',
      api_token TEXT NOT NULL DEFAULT '',
      interval_mode TEXT NOT NULL DEFAULT '15m',
      auto_sync_enabled INTEGER NOT NULL DEFAULT 0,
      offline_simulation INTEGER NOT NULL DEFAULT 0,
      last_sync_at TEXT,
      last_pull_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'idle',
      last_message TEXT NOT NULL DEFAULT '',
      device_id TEXT NOT NULL,
      queue_db_dir TEXT
    );

    CREATE TABLE IF NOT EXISTS receipt_seq (
      date_key TEXT PRIMARY KEY,
      seq INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      nama_lengkap TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      nis_link TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      nama_lengkap TEXT NOT NULL,
      role TEXT NOT NULL,
      nis_link TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jenjang (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      kode_sekolah TEXT NOT NULL DEFAULT '0000',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS kelas (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      id_jenjang TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS tahun_ajaran (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS bulan_akademik (
      id TEXT PRIMARY KEY,
      urutan INTEGER NOT NULL,
      nama TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jenis_bayar (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      nominal_default REAL NOT NULL DEFAULT 0,
      ket TEXT NOT NULL DEFAULT '',
      is_spp INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS jenis_masuk (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      nominal_default REAL NOT NULL DEFAULT 0,
      ket TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS jenis_keluar (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      nominal_default REAL NOT NULL DEFAULT 0,
      ket TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS siswa (
      nis TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
      id_jenjang TEXT NOT NULL,
      kelas TEXT NOT NULL,
      spp_nominal REAL NOT NULL DEFAULT 0,
      angkatan INTEGER NOT NULL DEFAULT 0,
      ttl TEXT NOT NULL DEFAULT '',
      kelamin TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS kelas_siswa (
      id TEXT PRIMARY KEY,
      nis TEXT NOT NULL,
      id_tahun TEXT NOT NULL,
      nama_kelas TEXT NOT NULL,
      tgl_upload TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS pembayaran (
      id TEXT PRIMARY KEY,
      kode_transaksi TEXT NOT NULL,
      id_bayar TEXT NOT NULL,
      nis TEXT NOT NULL,
      id_jenjang TEXT NOT NULL,
      ket_kelas TEXT NOT NULL,
      id_tahun TEXT NOT NULL,
      jenis TEXT NOT NULL,
      id_bulan TEXT,
      nominal REAL NOT NULL DEFAULT 0,
      tanggal TEXT NOT NULL,
      keterangan TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS pemasukan (
      id TEXT PRIMARY KEY,
      id_jenis TEXT NOT NULL,
      nominal REAL NOT NULL DEFAULT 0,
      tanggal TEXT NOT NULL,
      keterangan TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS pengeluaran (
      id TEXT PRIMARY KEY,
      id_jenis TEXT NOT NULL,
      nominal REAL NOT NULL DEFAULT 0,
      tanggal TEXT NOT NULL,
      keterangan TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      nama_user TEXT NOT NULL,
      role TEXT NOT NULL,
      aksi TEXT NOT NULL,
      entitas TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_siswa_jenjang ON siswa (id_jenjang);
    CREATE INDEX IF NOT EXISTS idx_siswa_kelas ON siswa (kelas);
    CREATE INDEX IF NOT EXISTS idx_ks_nis_tahun ON kelas_siswa (nis, id_tahun);
    CREATE INDEX IF NOT EXISTS idx_pay_nis_tanggal ON pembayaran (nis, tanggal);
    CREATE INDEX IF NOT EXISTS idx_pay_nis_tahun_jenis ON pembayaran (deleted_at, nis, id_tahun, jenis, id_bulan);
    CREATE INDEX IF NOT EXISTS idx_pay_kode ON pembayaran (kode_transaksi);
    CREATE INDEX IF NOT EXISTS idx_pay_tanggal ON pembayaran (tanggal);
    CREATE INDEX IF NOT EXISTS idx_pay_active_tgl_upd ON pembayaran (deleted_at, tanggal DESC, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pay_tahun ON pembayaran (id_tahun);
    CREATE INDEX IF NOT EXISTS idx_pay_tahun_jenis ON pembayaran (id_tahun, jenis, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_pay_jenjang ON pembayaran (deleted_at, id_jenjang);
    CREATE INDEX IF NOT EXISTS idx_in_tanggal ON pemasukan (deleted_at, tanggal DESC);
    CREATE INDEX IF NOT EXISTS idx_out_tanggal ON pengeluaran (deleted_at, tanggal DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);
  `);
  ensureColumnExists(db, "school_profile", "print_settings_json", "print_settings_json TEXT");
  ensureColumnExists(db, "school_profile", "kode_sekolah", "kode_sekolah TEXT NOT NULL DEFAULT '0000'");
  ensureColumnExists(db, "jenjang", "kode_sekolah", "kode_sekolah TEXT NOT NULL DEFAULT '0000'");
}
function getAppDbHandle() {
  return appDb;
}
function getAppDbPath() {
  return activeDbPath;
}
function getAppDbFileSize() {
  return getSqliteDiskSize(activeDbPath);
}
function getArchiveDir() {
  const baseDir = activeDbPath ? path.dirname(activeDbPath) : path.resolve(process.cwd(), "data");
  return path.join(baseDir, ARCHIVE_DIR_NAME);
}
function resolveArchiveFilePath(idTahun) {
  const clean = idTahun.trim().toUpperCase();
  if (!TA_ID_PATTERN.test(clean)) {
    throw new Error("Kode tahun ajaran arsip tidak valid.");
  }
  const archiveDir = path.resolve(getArchiveDir());
  const resolved = path.resolve(archiveDir, `archive_${clean}.sqlite`);
  if (!resolved.startsWith(archiveDir + path.sep)) {
    throw new Error("Lokasi file arsip tidak valid.");
  }
  return resolved;
}
async function openAppDb(dataDir) {
  const resolvedDir = path.resolve(dataDir);
  fs2.mkdirSync(resolvedDir, { recursive: true });
  activeDbPath = path.join(resolvedDir, APP_DB_FILENAME);
  resetSnapshots();
  if (appDb) {
    try {
      appDb.close();
    } catch {
    }
    appDb = null;
  }
  const { handle, existed } = openSqliteWithRecovery(activeDbPath);
  appDb = handle;
  ensureSchema(appDb);
  return { exists: existed, path: activeDbPath };
}
function closeAppDb() {
  if (!appDb) return;
  try {
    appDb.close();
  } catch {
  }
  appDb = null;
  resetSnapshots();
}
function hasAppDbData() {
  if (!appDb) return false;
  const metaRow = appDb.get("SELECT value FROM app_meta WHERE key = 'version'");
  const profileRow = appDb.get("SELECT id FROM school_profile LIMIT 1");
  return Boolean(metaRow && profileRow);
}
function primeSnapshot(table, entries) {
  const map = /* @__PURE__ */ new Map();
  for (const [k, sig] of entries) {
    map.set(k, sig);
  }
  tableRowSnapshots.set(table, map);
}
function diffAndSyncTable(db, table, pkCol, rows, keyOf, valuesOf, upsertSql, forceFull) {
  const prevMap = tableRowSnapshots.get(table);
  const nextMap = /* @__PURE__ */ new Map();
  const toUpsert = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const k = keyOf(row);
    const vals = valuesOf(row);
    const sig = fastSig(vals);
    nextMap.set(k, sig);
    if (forceFull || !prevMap || prevMap.get(k) !== sig) {
      toUpsert.push(vals);
    }
  }
  const toDelete = [];
  if (prevMap && !forceFull) {
    for (const oldKey of prevMap.keys()) {
      if (!nextMap.has(oldKey)) {
        toDelete.push(oldKey);
      }
    }
  }
  const changed = forceFull || !prevMap || toUpsert.length > 0 || toDelete.length > 0;
  if (!changed) return false;
  if (forceFull || !prevMap) {
    db.run(`DELETE FROM ${table}`);
    if (toUpsert.length > 0) {
      const stmt = db.prepare(upsertSql);
      for (let i = 0; i < toUpsert.length; i++) {
        stmt.run(...toUpsert[i]);
      }
    }
  } else {
    if (toDelete.length > 0) {
      const delStmt = db.prepare(`DELETE FROM ${table} WHERE ${pkCol} = ?`);
      for (let i = 0; i < toDelete.length; i++) {
        delStmt.run(toDelete[i]);
      }
    }
    if (toUpsert.length > 0) {
      const upsertStmt = db.prepare(upsertSql);
      for (let i = 0; i < toUpsert.length; i++) {
        upsertStmt.run(...toUpsert[i]);
      }
    }
  }
  tableRowSnapshots.set(table, nextMap);
  return true;
}
function parsePrintSettings(raw) {
  if (typeof raw !== "string" || !raw.trim()) return void 0;
  try {
    return JSON.parse(raw);
  } catch {
    return void 0;
  }
}
function readSchemaFromSqlite(fallback) {
  if (!appDb) return fallback;
  const db = appDb;
  resetSnapshots();
  const meta = /* @__PURE__ */ new Map();
  for (const row of db.all("SELECT key, value FROM app_meta")) {
    meta.set(asStr(row.key), asStr(row.value));
  }
  const profileRow = db.get(
    "SELECT id, app_name, kode_sekolah, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, print_settings_json, updated_at FROM school_profile LIMIT 1"
  );
  const parsedPrintSettings = profileRow ? parsePrintSettings(profileRow.print_settings_json) : void 0;
  const school_profile = profileRow ? {
    id: asNum(profileRow.id, 1),
    app_name: asStr(profileRow.app_name, "KasSekolah").trim() || "KasSekolah",
    kode_sekolah: asStr(profileRow.kode_sekolah, "0000").trim() || "0000",
    nama_sekolah: asStr(profileRow.nama_sekolah, fallback.school_profile.nama_sekolah),
    alamat_singkat: asStr(profileRow.alamat_singkat),
    telepon: asStr(profileRow.telepon),
    header_kop: asStr(profileRow.header_kop),
    footer_kwitansi: asStr(profileRow.footer_kwitansi),
    logo_url: asStr(profileRow.logo_url),
    print_settings: parsedPrintSettings || fallback.school_profile.print_settings,
    updated_at: asStr(profileRow.updated_at, fallback.school_profile.updated_at)
  } : fallback.school_profile;
  const syncRow = db.get(
    "SELECT endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir FROM sync_config LIMIT 1"
  );
  const sync_config = syncRow ? {
    endpoint_url: asStr(syncRow.endpoint_url),
    api_token: asStr(syncRow.api_token),
    interval_mode: asStr(syncRow.interval_mode, "15m") || "15m",
    auto_sync_enabled: asNum(syncRow.auto_sync_enabled) === 1,
    offline_simulation: asNum(syncRow.offline_simulation) === 1,
    last_sync_at: asNullStr(syncRow.last_sync_at),
    last_pull_at: asNullStr(syncRow.last_pull_at),
    last_status: asStr(syncRow.last_status, "idle") || "idle",
    last_message: asStr(syncRow.last_message),
    device_id: asStr(syncRow.device_id, fallback.sync_config.device_id),
    ...syncRow.queue_db_dir != null && String(syncRow.queue_db_dir).trim() ? { queue_db_dir: String(syncRow.queue_db_dir) } : {}
  } : fallback.sync_config;
  const receipt_seq = {};
  const receiptSeqSnap = [];
  for (const row of db.all("SELECT date_key, seq FROM receipt_seq")) {
    const k = asStr(row.date_key);
    const v = asNum(row.seq);
    receipt_seq[k] = v;
    receiptSeqSnap.push([k, fastSig([k, v])]);
  }
  primeSnapshot("receipt_seq", receiptSeqSnap);
  const users = db.all("SELECT id, username, nama_lengkap, password_hash, role, nis_link, active, updated_at FROM users").map((r) => ({
    id: asStr(r.id),
    username: asStr(r.username),
    nama_lengkap: asStr(r.nama_lengkap),
    password_hash: asStr(r.password_hash),
    role: asStr(r.role),
    nis_link: asNullStr(r.nis_link),
    active: asNum(r.active, 1) === 1,
    updated_at: asStr(r.updated_at)
  }));
  primeSnapshot(
    "users",
    users.map((u) => [
      u.id,
      fastSig([u.id, u.username, u.nama_lengkap, u.password_hash, u.role, u.nis_link ?? null, u.active ? 1 : 0, u.updated_at || ""])
    ])
  );
  const jenjang = db.all("SELECT id, nama, kode_sekolah, is_active FROM jenjang").map((r) => ({
    id: asStr(r.id),
    nama: asStr(r.nama),
    kode_sekolah: asStr(r.kode_sekolah, "0000").trim() || "0000",
    is_active: asNum(r.is_active, 1) === 1
  }));
  primeSnapshot(
    "jenjang",
    jenjang.map((j) => [j.id, fastSig([j.id, j.nama, j.kode_sekolah || "0000", j.is_active !== false ? 1 : 0])])
  );
  const kelas = db.all("SELECT id, nama, id_jenjang, is_active FROM kelas ORDER BY nama ASC").map((r) => ({
    id: asStr(r.id),
    nama: asStr(r.nama),
    id_jenjang: asStr(r.id_jenjang),
    is_active: asNum(r.is_active, 1) === 1
  }));
  primeSnapshot("kelas", kelas.map((k) => [k.id, fastSig([k.id, k.nama, k.id_jenjang || "", k.is_active !== false ? 1 : 0])]));
  const tahun_ajaran = db.all("SELECT id, label, is_active FROM tahun_ajaran").map((r) => ({
    id: asStr(r.id),
    label: asStr(r.label),
    is_active: asNum(r.is_active, 0) === 1
  }));
  primeSnapshot("tahun_ajaran", tahun_ajaran.map((t) => [t.id, fastSig([t.id, t.label, t.is_active ? 1 : 0])]));
  const bulan_akademik = db.all("SELECT id, urutan, nama FROM bulan_akademik ORDER BY urutan ASC").map((r) => ({
    id: asStr(r.id),
    urutan: asNum(r.urutan),
    nama: asStr(r.nama)
  }));
  primeSnapshot("bulan_akademik", bulan_akademik.map((b) => [b.id, fastSig([b.id, b.urutan, b.nama])]));
  const jenis_bayar = db.all("SELECT id, nama, nominal_default, ket, is_spp FROM jenis_bayar").map((r) => ({
    id: asStr(r.id),
    nama: asStr(r.nama),
    nominal_default: asNum(r.nominal_default),
    ket: asStr(r.ket),
    is_spp: asNum(r.is_spp, 0) === 1
  }));
  primeSnapshot(
    "jenis_bayar",
    jenis_bayar.map((j) => [j.id, fastSig([j.id, j.nama, j.nominal_default || 0, j.ket || "", j.is_spp ? 1 : 0])])
  );
  const jenis_masuk = db.all("SELECT id, nama, nominal_default, ket FROM jenis_masuk").map((r) => ({
    id: asStr(r.id),
    nama: asStr(r.nama),
    nominal_default: asNum(r.nominal_default),
    ket: asStr(r.ket)
  }));
  primeSnapshot("jenis_masuk", jenis_masuk.map((j) => [j.id, fastSig([j.id, j.nama, j.nominal_default || 0, j.ket || ""])]));
  const jenis_keluar = db.all("SELECT id, nama, nominal_default, ket FROM jenis_keluar").map((r) => ({
    id: asStr(r.id),
    nama: asStr(r.nama),
    nominal_default: asNum(r.nominal_default),
    ket: asStr(r.ket)
  }));
  primeSnapshot("jenis_keluar", jenis_keluar.map((j) => [j.id, fastSig([j.id, j.nama, j.nominal_default || 0, j.ket || ""])]));
  const siswa = db.all("SELECT nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at FROM siswa").map((r) => ({
    nis: asStr(r.nis),
    nama: asStr(r.nama),
    id_jenjang: asStr(r.id_jenjang),
    kelas: asStr(r.kelas),
    spp_nominal: asNum(r.spp_nominal),
    angkatan: asNum(r.angkatan),
    ttl: asStr(r.ttl),
    kelamin: r.kelamin === "L" || r.kelamin === "P" ? r.kelamin : "",
    created_at: asStr(r.created_at),
    updated_at: asStr(r.updated_at),
    deleted_at: asNullStr(r.deleted_at)
  }));
  primeSnapshot(
    "siswa",
    siswa.map((s) => [
      s.nis,
      fastSig([
        s.nis,
        s.nama,
        s.id_jenjang,
        s.kelas,
        s.spp_nominal || 0,
        s.angkatan || 0,
        s.ttl || "",
        s.kelamin === "L" || s.kelamin === "P" ? s.kelamin : "",
        s.created_at || "",
        s.updated_at || "",
        s.deleted_at ?? null
      ])
    ])
  );
  const kelas_siswa = db.all("SELECT id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at FROM kelas_siswa").map((r) => ({
    id: asStr(r.id),
    nis: asStr(r.nis),
    id_tahun: asStr(r.id_tahun),
    nama_kelas: asStr(r.nama_kelas),
    tgl_upload: asStr(r.tgl_upload),
    updated_at: asStr(r.updated_at),
    deleted_at: asNullStr(r.deleted_at)
  }));
  primeSnapshot(
    "kelas_siswa",
    kelas_siswa.map((k) => [
      k.id,
      fastSig([k.id, k.nis, k.id_tahun, k.nama_kelas, k.tgl_upload || "", k.updated_at || "", k.deleted_at ?? null])
    ])
  );
  const pembayaran = [];
  const pemasukan = [];
  const pengeluaran = [];
  const audit_logs = [];
  const metaVersion = asNum(meta.get("version"), 1);
  const setupClaimed = meta.get("setup_claimed") === "1" || users.length > 0;
  lastMetaSig = fastSig([String(metaVersion), setupClaimed ? "1" : "0"]);
  lastProfileSig = fastSig([
    school_profile.id ?? 1,
    school_profile.app_name || "KasSekolah",
    school_profile.kode_sekolah || "0000",
    school_profile.nama_sekolah || "",
    school_profile.alamat_singkat || "",
    school_profile.telepon || "",
    school_profile.header_kop || "",
    school_profile.footer_kwitansi || "",
    school_profile.logo_url || "",
    school_profile.print_settings ? JSON.stringify(school_profile.print_settings) : null,
    school_profile.updated_at || ""
  ]);
  lastSyncConfigSig = fastSig([
    sync_config.endpoint_url || "",
    sync_config.api_token || "",
    sync_config.interval_mode || "15m",
    sync_config.auto_sync_enabled ? 1 : 0,
    sync_config.offline_simulation ? 1 : 0,
    sync_config.last_sync_at ?? null,
    sync_config.last_pull_at ?? null,
    sync_config.last_status || "idle",
    sync_config.last_message || "",
    sync_config.device_id || "",
    sync_config.queue_db_dir ?? null
  ]);
  return {
    version: metaVersion,
    setup_claimed: setupClaimed,
    school_profile,
    users,
    jenjang: jenjang.length > 0 ? jenjang : fallback.jenjang,
    kelas,
    tahun_ajaran: tahun_ajaran.length > 0 ? tahun_ajaran : fallback.tahun_ajaran,
    bulan_akademik: bulan_akademik.length > 0 ? bulan_akademik : fallback.bulan_akademik,
    jenis_bayar: jenis_bayar.length > 0 ? jenis_bayar : fallback.jenis_bayar,
    jenis_masuk,
    jenis_keluar,
    siswa,
    kelas_siswa,
    pembayaran,
    pemasukan,
    pengeluaran,
    audit_logs,
    sync_config,
    receipt_seq
  };
}
function writeSchemaToSqlite(schema, forceFull = false) {
  if (!appDb) return;
  const db = appDb;
  const fallbackTs = (/* @__PURE__ */ new Date()).toISOString();
  try {
    db.transaction(() => {
      const metaVals = [String(schema.version ?? 1), schema.setup_claimed ? "1" : "0"];
      const metaSig = fastSig(metaVals);
      if (forceFull || metaSig !== lastMetaSig) {
        db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)", ["version", metaVals[0]]);
        db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)", ["setup_claimed", metaVals[1]]);
        lastMetaSig = metaSig;
      }
      const sp = schema.school_profile;
      const printJson = sp.print_settings ? JSON.stringify(sp.print_settings) : null;
      const profileVals = [
        sp.id ?? 1,
        sp.app_name || "KasSekolah",
        sp.kode_sekolah || "0000",
        sp.nama_sekolah || "",
        sp.alamat_singkat || "",
        sp.telepon || "",
        sp.header_kop || "",
        sp.footer_kwitansi || "",
        sp.logo_url || "",
        printJson,
        sp.updated_at || fallbackTs
      ];
      const profileSig = fastSig(profileVals);
      if (forceFull || profileSig !== lastProfileSig) {
        db.run("DELETE FROM school_profile");
        db.run(
          `INSERT INTO school_profile
            (id, app_name, kode_sekolah, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, print_settings_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          profileVals
        );
        lastProfileSig = profileSig;
      }
      const sc = schema.sync_config;
      const syncVals = [
        sc.endpoint_url || "",
        sc.api_token || "",
        sc.interval_mode || "15m",
        sc.auto_sync_enabled ? 1 : 0,
        sc.offline_simulation ? 1 : 0,
        sc.last_sync_at ?? null,
        sc.last_pull_at ?? null,
        sc.last_status || "idle",
        sc.last_message || "",
        sc.device_id || "",
        sc.queue_db_dir ?? null
      ];
      const syncSig = fastSig(syncVals);
      if (forceFull || syncSig !== lastSyncConfigSig) {
        db.run("DELETE FROM sync_config");
        db.run(
          `INSERT INTO sync_config
            (id, endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          syncVals
        );
        lastSyncConfigSig = syncSig;
      }
      diffAndSyncTable(
        db,
        "receipt_seq",
        "date_key",
        Object.entries(schema.receipt_seq || {}),
        ([k]) => k,
        ([k, v]) => [k, Number(v) || 0],
        "INSERT OR REPLACE INTO receipt_seq (date_key, seq) VALUES (?, ?)",
        forceFull
      );
      diffAndSyncTable(
        db,
        "users",
        "id",
        schema.users,
        (u) => u.id,
        (u) => [u.id, u.username, u.nama_lengkap, u.password_hash, u.role, u.nis_link ?? null, u.active ? 1 : 0, u.updated_at || fallbackTs],
        `INSERT OR REPLACE INTO users (id, username, nama_lengkap, password_hash, role, nis_link, active, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      );
      diffAndSyncTable(
        db,
        "jenjang",
        "id",
        schema.jenjang,
        (j) => j.id,
        (j) => [j.id, j.nama, j.kode_sekolah || "0000", j.is_active !== false ? 1 : 0],
        "INSERT OR REPLACE INTO jenjang (id, nama, kode_sekolah, is_active) VALUES (?, ?, ?, ?)",
        forceFull
      );
      diffAndSyncTable(
        db,
        "kelas",
        "id",
        schema.kelas || [],
        (k) => k.id,
        (k) => [k.id, k.nama, k.id_jenjang || "", k.is_active !== false ? 1 : 0],
        "INSERT OR REPLACE INTO kelas (id, nama, id_jenjang, is_active) VALUES (?, ?, ?, ?)",
        forceFull
      );
      diffAndSyncTable(
        db,
        "tahun_ajaran",
        "id",
        schema.tahun_ajaran,
        (t) => t.id,
        (t) => [t.id, t.label, t.is_active ? 1 : 0],
        "INSERT OR REPLACE INTO tahun_ajaran (id, label, is_active) VALUES (?, ?, ?)",
        forceFull
      );
      diffAndSyncTable(
        db,
        "bulan_akademik",
        "id",
        schema.bulan_akademik,
        (b) => b.id,
        (b) => [b.id, b.urutan, b.nama],
        "INSERT OR REPLACE INTO bulan_akademik (id, urutan, nama) VALUES (?, ?, ?)",
        forceFull
      );
      diffAndSyncTable(
        db,
        "jenis_bayar",
        "id",
        schema.jenis_bayar,
        (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || "", j.is_spp ? 1 : 0],
        "INSERT OR REPLACE INTO jenis_bayar (id, nama, nominal_default, ket, is_spp) VALUES (?, ?, ?, ?, ?)",
        forceFull
      );
      diffAndSyncTable(
        db,
        "jenis_masuk",
        "id",
        schema.jenis_masuk,
        (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || ""],
        "INSERT OR REPLACE INTO jenis_masuk (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)",
        forceFull
      );
      diffAndSyncTable(
        db,
        "jenis_keluar",
        "id",
        schema.jenis_keluar,
        (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || ""],
        "INSERT OR REPLACE INTO jenis_keluar (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)",
        forceFull
      );
      diffAndSyncTable(
        db,
        "siswa",
        "nis",
        schema.siswa,
        (s) => s.nis,
        (s) => [
          s.nis,
          s.nama,
          s.id_jenjang,
          s.kelas,
          s.spp_nominal || 0,
          s.angkatan || 0,
          s.ttl || "",
          s.kelamin === "L" || s.kelamin === "P" ? s.kelamin : "",
          s.created_at || fallbackTs,
          s.updated_at || fallbackTs,
          s.deleted_at ?? null
        ],
        `INSERT OR REPLACE INTO siswa (nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      );
      diffAndSyncTable(
        db,
        "kelas_siswa",
        "id",
        schema.kelas_siswa,
        (k) => k.id,
        (k) => [k.id, k.nis, k.id_tahun, k.nama_kelas, k.tgl_upload || "", k.updated_at || fallbackTs, k.deleted_at ?? null],
        `INSERT OR REPLACE INTO kelas_siswa (id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      );
      if (forceFull) {
        if (schema.pembayaran.length > 0) {
          const stmt = db.prepare(
            `INSERT OR REPLACE INTO pembayaran (id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const p of schema.pembayaran) {
            stmt.run(
              p.id,
              p.kode_transaksi,
              p.id_bayar,
              p.nis,
              p.id_jenjang,
              p.ket_kelas,
              p.id_tahun,
              p.jenis,
              p.id_bulan ?? null,
              p.nominal || 0,
              p.tanggal,
              p.keterangan || "",
              p.user_id,
              p.updated_at || fallbackTs,
              p.deleted_at ?? null
            );
          }
        }
        if (schema.pemasukan.length > 0) {
          const stmt = db.prepare(
            `INSERT OR REPLACE INTO pemasukan (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const m of schema.pemasukan) {
            stmt.run(m.id, m.id_jenis, m.nominal || 0, m.tanggal, m.keterangan || "", m.user_id, m.updated_at || fallbackTs, m.deleted_at ?? null);
          }
        }
        if (schema.pengeluaran.length > 0) {
          const stmt = db.prepare(
            `INSERT OR REPLACE INTO pengeluaran (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const o of schema.pengeluaran) {
            stmt.run(o.id, o.id_jenis, o.nominal || 0, o.tanggal, o.keterangan || "", o.user_id, o.updated_at || fallbackTs, o.deleted_at ?? null);
          }
        }
        if (schema.audit_logs.length > 0) {
          const stmt = db.prepare(
            `INSERT OR REPLACE INTO audit_logs (id, user_id, username, nama_user, role, aksi, entitas, detail, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const a of schema.audit_logs) {
            stmt.run(a.id, a.user_id, a.username, a.nama_user, a.role, a.aksi, a.entitas, a.detail, a.created_at || fallbackTs);
          }
        }
      }
    });
  } catch (err) {
    resetSnapshots();
    throw err;
  }
}
function getAppDbPageStats() {
  const fileSize = getAppDbFileSize();
  if (!appDb) {
    return {
      file_size_bytes: fileSize,
      page_count: 0,
      page_size: 4096,
      freelist_count: 0,
      reclaimable_bytes: 0
    };
  }
  const pageCount = appDb.scalarNumber("PRAGMA page_count");
  const pageSize = appDb.scalarNumber("PRAGMA page_size") || 4096;
  const freelistCount = appDb.scalarNumber("PRAGMA freelist_count");
  return {
    file_size_bytes: fileSize,
    page_count: pageCount,
    page_size: pageSize,
    freelist_count: freelistCount,
    reclaimable_bytes: freelistCount * pageSize
  };
}
function vacuumAppDb() {
  const before = getAppDbFileSize();
  if (!appDb || !activeDbPath) {
    return { before_bytes: before, after_bytes: before, saved_bytes: 0 };
  }
  appDb.exec("VACUUM;");
  appDb.checkpoint("TRUNCATE");
  const after = getAppDbFileSize();
  return { before_bytes: before, after_bytes: after, saved_bytes: Math.max(0, before - after) };
}
function upsertSessionRow(rec) {
  if (!appDb) return;
  try {
    appDb.run(
      `INSERT OR REPLACE INTO sessions (token, user_id, username, nama_lengkap, role, nis_link, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [rec.token, rec.userId, rec.username, rec.namaLengkap, rec.role, rec.nisLink, rec.createdAt, rec.expiresAt]
    );
  } catch {
  }
}
function readSessionRow(token) {
  if (!appDb) return null;
  try {
    const r = appDb.get(
      "SELECT token, user_id, username, nama_lengkap, role, nis_link, created_at, expires_at FROM sessions WHERE token = ?",
      [token]
    );
    if (!r) return null;
    return {
      token: asStr(r.token),
      userId: asStr(r.user_id),
      username: asStr(r.username),
      namaLengkap: asStr(r.nama_lengkap),
      role: asStr(r.role),
      nisLink: asNullStr(r.nis_link),
      createdAt: asNum(r.created_at),
      expiresAt: asNum(r.expires_at)
    };
  } catch {
    return null;
  }
}
function deleteSessionRow(token) {
  if (!appDb) return;
  try {
    appDb.run("DELETE FROM sessions WHERE token = ?", [token]);
  } catch {
  }
}
function deleteSessionRowsForUser(userId) {
  if (!appDb) return;
  try {
    appDb.run("DELETE FROM sessions WHERE user_id = ?", [userId]);
  } catch {
  }
}
function updateSessionRowsForUser(userId, fields) {
  if (!appDb) return;
  try {
    appDb.run(
      "UPDATE sessions SET username = ?, nama_lengkap = ?, role = ?, nis_link = ? WHERE user_id = ?",
      [fields.username, fields.namaLengkap, fields.role, fields.nisLink, userId]
    );
  } catch {
  }
}
function pruneExpiredSessionRows(nowMs) {
  if (!appDb) return 0;
  try {
    return appDb.run("DELETE FROM sessions WHERE expires_at <= ?", [nowMs]).changes;
  } catch {
    return 0;
  }
}
function ensureArchiveSchema(adb) {
  adb.exec(`
    CREATE TABLE IF NOT EXISTS archive_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kelas_siswa (
      id TEXT PRIMARY KEY,
      nis TEXT NOT NULL,
      id_tahun TEXT NOT NULL,
      nama_kelas TEXT NOT NULL,
      tgl_upload TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS pembayaran (
      id TEXT PRIMARY KEY,
      kode_transaksi TEXT NOT NULL,
      id_bayar TEXT NOT NULL,
      nis TEXT NOT NULL,
      id_jenjang TEXT NOT NULL,
      ket_kelas TEXT NOT NULL,
      id_tahun TEXT NOT NULL,
      jenis TEXT NOT NULL,
      id_bulan TEXT,
      nominal REAL NOT NULL DEFAULT 0,
      tanggal TEXT NOT NULL,
      keterangan TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_arch_pay_tanggal ON pembayaran (tanggal);
    CREATE INDEX IF NOT EXISTS idx_arch_pay_nis ON pembayaran (nis);
  `);
}
async function listArchiveFiles() {
  const dir = getArchiveDir();
  if (!fs2.existsSync(dir)) return [];
  const entries = fs2.readdirSync(dir).filter((f) => /^archive_[A-Za-z0-9_-]{2,20}\.sqlite$/.test(f));
  const list = [];
  for (const filename of entries) {
    const fullPath = path.resolve(dir, filename);
    if (!fullPath.startsWith(path.resolve(dir) + path.sep)) continue;
    let statSize = 0;
    let mtimeIso = "";
    try {
      const st = fs2.statSync(fullPath);
      statSize = st.size;
      mtimeIso = st.mtime.toISOString();
    } catch {
      continue;
    }
    const matchId = filename.replace(/^archive_/, "").replace(/\.sqlite$/, "");
    let label = matchId;
    let archivedAt = mtimeIso;
    let payCount = 0;
    let ksCount = 0;
    try {
      const adb = openSqliteFile(fullPath);
      try {
        for (const r of adb.all("SELECT key, value FROM archive_meta")) {
          const k = asStr(r.key);
          const v = asStr(r.value);
          if (k === "label" && v) label = v;
          if (k === "archived_at" && v) archivedAt = v;
        }
        payCount = adb.scalarNumber("SELECT COUNT(*) FROM pembayaran");
        ksCount = adb.scalarNumber("SELECT COUNT(*) FROM kelas_siswa");
      } finally {
        adb.close();
      }
    } catch {
      continue;
    }
    list.push({
      id_tahun: matchId,
      label,
      filename,
      size_bytes: statSize,
      pembayaran_count: payCount,
      kelas_siswa_count: ksCount,
      archived_at: archivedAt
    });
  }
  return list.sort((a, b) => b.id_tahun.localeCompare(a.id_tahun));
}
async function writeArchiveFile(idTahun, label, pembayaranRows, kelasSiswaRows) {
  const cleanId = idTahun.trim().toUpperCase();
  const filePath = resolveArchiveFilePath(cleanId);
  fs2.mkdirSync(path.dirname(filePath), { recursive: true });
  const archivedAt = (/* @__PURE__ */ new Date()).toISOString();
  const adb = openSqliteFile(filePath);
  try {
    ensureArchiveSchema(adb);
    adb.transaction(() => {
      adb.run("INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)", ["id_tahun", cleanId]);
      adb.run("INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)", ["label", label]);
      adb.run("INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)", ["archived_at", archivedAt]);
      if (pembayaranRows.length > 0) {
        const stmt = adb.prepare(
          `INSERT OR REPLACE INTO pembayaran (id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const p of pembayaranRows) {
          stmt.run(
            p.id,
            p.kode_transaksi,
            p.id_bayar,
            p.nis,
            p.id_jenjang,
            p.ket_kelas,
            p.id_tahun,
            p.jenis,
            p.id_bulan ?? null,
            p.nominal || 0,
            p.tanggal,
            p.keterangan || "",
            p.user_id,
            p.updated_at || archivedAt,
            p.deleted_at ?? null
          );
        }
      }
      if (kelasSiswaRows.length > 0) {
        const stmt = adb.prepare(
          `INSERT OR REPLACE INTO kelas_siswa (id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const k of kelasSiswaRows) {
          stmt.run(
            k.id,
            k.nis,
            k.id_tahun,
            k.nama_kelas,
            k.tgl_upload || "",
            k.updated_at || archivedAt,
            k.deleted_at ?? null
          );
        }
      }
    });
    adb.exec("VACUUM;");
    adb.checkpoint("TRUNCATE");
  } finally {
    adb.close();
  }
  const sizeBytes = fs2.statSync(filePath).size;
  return { path: filePath, size_bytes: sizeBytes, archived_at: archivedAt };
}
async function readArchiveFile(idTahun) {
  const cleanId = idTahun.trim().toUpperCase();
  const filePath = resolveArchiveFilePath(cleanId);
  if (!fs2.existsSync(filePath)) {
    throw new Error(`File arsip untuk tahun ajaran ${cleanId} tidak ditemukan.`);
  }
  const adb = openSqliteFile(filePath);
  try {
    ensureArchiveSchema(adb);
    let label = cleanId;
    let archived_at = "";
    for (const r of adb.all("SELECT key, value FROM archive_meta")) {
      const k = asStr(r.key);
      const v = asStr(r.value);
      if (k === "label" && v) label = v;
      if (k === "archived_at" && v) archived_at = v;
    }
    const pembayaran = adb.all("SELECT id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pembayaran").map((r) => ({
      id: asStr(r.id),
      kode_transaksi: asStr(r.kode_transaksi),
      id_bayar: asStr(r.id_bayar),
      nis: asStr(r.nis),
      id_jenjang: asStr(r.id_jenjang),
      ket_kelas: asStr(r.ket_kelas),
      id_tahun: asStr(r.id_tahun),
      jenis: asStr(r.jenis),
      id_bulan: asNullStr(r.id_bulan),
      nominal: asNum(r.nominal),
      tanggal: asStr(r.tanggal),
      keterangan: asStr(r.keterangan),
      user_id: asStr(r.user_id),
      updated_at: asStr(r.updated_at),
      deleted_at: asNullStr(r.deleted_at)
    }));
    const kelas_siswa = adb.all("SELECT id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at FROM kelas_siswa").map((r) => ({
      id: asStr(r.id),
      nis: asStr(r.nis),
      id_tahun: asStr(r.id_tahun),
      nama_kelas: asStr(r.nama_kelas),
      tgl_upload: asStr(r.tgl_upload),
      updated_at: asStr(r.updated_at),
      deleted_at: asNullStr(r.deleted_at)
    }));
    return { id_tahun: cleanId, label, archived_at, pembayaran, kelas_siswa };
  } finally {
    adb.close();
  }
}
function deleteArchiveFile(idTahun) {
  const filePath = resolveArchiveFilePath(idTahun);
  if (!fs2.existsSync(filePath)) return false;
  for (const suffix of ["", "-wal", "-shm"]) {
    const candidate = `${filePath}${suffix}`;
    if (fs2.existsSync(candidate)) fs2.unlinkSync(candidate);
  }
  return true;
}

// server/security.ts
var SESSION_TTL_MS = 1e3 * 60 * 60 * 12;
var SESSION_COOKIE_NAME = "kassekolah_sid";
var SESSION_CLEANUP_INTERVAL_MS = 1e3 * 60 * 15;
var sessions = /* @__PURE__ */ new Map();
var SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString("hex");
function pruneExpiredSessions(nowMs = Date.now()) {
  let removed = 0;
  for (const [key, val] of sessions.entries()) {
    if (nowMs >= val.expiresAt) {
      sessions.delete(key);
      removed++;
    }
  }
  removed += pruneExpiredSessionRows(nowMs);
  return removed;
}
var cleanupTimer = setInterval(() => {
  pruneExpiredSessions();
}, SESSION_CLEANUP_INTERVAL_MS);
if (typeof cleanupTimer.unref === "function") {
  cleanupTimer.unref();
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, "hex");
    const derived = crypto.scryptSync(password, salt, keyBuf.length);
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}
function createSession(user) {
  const raw = crypto.randomBytes(32).toString("hex");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(raw).digest("hex").slice(0, 16);
  const token = `${raw}.${sig}`;
  const now = Date.now();
  const rec = {
    token,
    userId: user.id,
    username: user.username,
    namaLengkap: user.nama_lengkap,
    role: user.role,
    nisLink: user.nis_link,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS
  };
  sessions.set(token, rec);
  upsertSessionRow(rec);
  return rec;
}
function getSession(token) {
  if (!token) return null;
  let rec = sessions.get(token) || null;
  if (!rec) {
    rec = readSessionRow(token);
    if (rec) sessions.set(token, rec);
  }
  if (!rec) return null;
  if (Date.now() >= rec.expiresAt) {
    sessions.delete(token);
    deleteSessionRow(token);
    return null;
  }
  return rec;
}
function deleteSession(token) {
  if (!token) return;
  sessions.delete(token);
  deleteSessionRow(token);
}
function deleteSessionsForUser(userId) {
  for (const [key, val] of sessions.entries()) {
    if (val.userId === userId) sessions.delete(key);
  }
  deleteSessionRowsForUser(userId);
}
function updateSessionsForUser(userId, fields) {
  for (const val of sessions.values()) {
    if (val.userId === userId) {
      val.username = fields.username;
      val.namaLengkap = fields.namaLengkap;
      val.role = fields.role;
      val.nisLink = fields.nisLink;
    }
  }
  updateSessionRowsForUser(userId, fields);
}
function parseBearerToken(headerValue) {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  return match ? match[1].trim() : null;
}
function parseCookieHeader(cookieHeader, name) {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      const val = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}
function isPrivateIp(ip) {
  if (ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:")) {
    return true;
  }
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (net.isIPv4(v4)) {
    const octets = v4.split(".").map(Number);
    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}
function validateSyncEndpointUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: "URL endpoint sinkronisasi belum diisi." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Format URL tidak valid." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "Hanya protokol http:// atau https:// yang diizinkan." };
  }
  const host = parsed.hostname.toLowerCase();
  const allowLocal = process.env.ALLOW_LOCAL_SYNC_TARGET === "true";
  if (host === "169.254.169.254" || host === "metadata.google.internal") {
    return { ok: false, reason: "Alamat host tidak diizinkan." };
  }
  const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!allowLocal && (isLocalHost || isPrivateIp(host))) {
    return {
      ok: false,
      reason: "Target localhost/IP privat diblokir secara default. Untuk uji PHP lokal, aktifkan ALLOW_LOCAL_SYNC_TARGET=true di file .env."
    };
  }
  return { ok: true, url: parsed };
}

// server/syncQueueDb.ts
import fs3 from "fs";
import os from "os";
import path2 from "path";
var QUEUE_BATCH_SIZE = 2e3;
var QUEUE_DB_FILENAME = "sync_queue.sqlite";
function resolveDefaultQueueBaseDir() {
  if (process.env.SQLITE_QUEUE_DIR?.trim()) {
    return path2.resolve(process.env.SQLITE_QUEUE_DIR.trim());
  }
  if (process.env.DATA_DIR?.trim()) {
    return path2.resolve(process.env.DATA_DIR.trim());
  }
  for (const cfg of [
    process.env.DATA_DIR_CONFIG_FILE?.trim(),
    path2.resolve(process.cwd(), ".kassekolah_data_dir"),
    path2.resolve(process.cwd(), "queue-dir.cfg")
  ]) {
    if (!cfg) continue;
    try {
      if (fs3.existsSync(cfg)) {
        const raw = fs3.readFileSync(cfg, "utf8").trim();
        if (raw && !raw.includes("\0")) return path2.resolve(raw);
      }
    } catch {
    }
  }
  const legacyDir = path2.resolve(process.cwd(), "data");
  if (fs3.existsSync(path2.join(legacyDir, QUEUE_DB_FILENAME))) {
    return legacyDir;
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA?.trim() || path2.join(os.homedir(), "AppData", "Roaming");
    return path2.join(appData, "KasSekolah", "data");
  }
  return path2.join(os.homedir(), ".kassekolah", "data");
}
var queueDb = null;
var activeDir = resolveDefaultQueueBaseDir();
function getQueueDbDir() {
  return activeDir;
}
function getQueueDbPath() {
  return path2.join(activeDir, QUEUE_DB_FILENAME);
}
function validateQueueDir(rawDir) {
  const trimmed = String(rawDir || "").trim();
  if (!trimmed) {
    return { ok: false, reason: "Direktori database antrean SQLite tidak boleh kosong." };
  }
  if (trimmed.includes("\0")) {
    return { ok: false, reason: "Direktori tidak valid." };
  }
  const resolved = path2.resolve(trimmed);
  try {
    fs3.mkdirSync(resolved, { recursive: true });
    const probe = path2.join(resolved, `.ks_write_test_${Date.now()}`);
    fs3.writeFileSync(probe, "ok", "utf8");
    fs3.unlinkSync(probe);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Izin ditolak";
    return { ok: false, reason: `Direktori "${resolved}" tidak dapat dibuat atau ditulis (${msg}).` };
  }
  return { ok: true, resolved };
}
function ensureSchema2(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_queue (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL,
      synced_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sq_status_created ON sync_queue (status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sq_created ON sync_queue (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sq_entity_status ON sync_queue (entity_type, entity_id, status);
  `);
}
function getQueueDbFileSize() {
  if (!activeDir) return 0;
  return getSqliteDiskSize(path2.join(activeDir, QUEUE_DB_FILENAME));
}
function vacuumQueueDb() {
  const before = getQueueDbFileSize();
  if (!queueDb || !activeDir) {
    return { before_bytes: before, after_bytes: before, saved_bytes: 0 };
  }
  queueDb.exec("VACUUM;");
  queueDb.checkpoint("TRUNCATE");
  const after = getQueueDbFileSize();
  return { before_bytes: before, after_bytes: after, saved_bytes: Math.max(0, before - after) };
}
function requireDb() {
  if (!queueDb) {
    throw new Error("Database antrean SQLite belum diinisialisasi.");
  }
  return queueDb;
}
function pruneSyncedHistory(db, keepSynced = 200) {
  const res = db.run(
    `DELETE FROM sync_queue
     WHERE status = 'synced'
       AND id NOT IN (
         SELECT id FROM sync_queue WHERE status = 'synced' ORDER BY created_at DESC LIMIT ?
       )`,
    [keepSynced]
  );
  return res.changes;
}
function deduplicateAndPrune(db) {
  let removed = 0;
  removed += db.run(`
    DELETE FROM sync_queue
    WHERE status IN ('pending', 'failed')
      AND rowid NOT IN (
        SELECT MAX(rowid)
        FROM sync_queue
        WHERE status IN ('pending', 'failed')
        GROUP BY entity_type, entity_id
      )
  `).changes;
  removed += pruneSyncedHistory(db, 200);
  return removed;
}
async function initSyncQueueDb(dir) {
  const checked = validateQueueDir(dir);
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  activeDir = checked.resolved;
  const dbPath = path2.join(activeDir, QUEUE_DB_FILENAME);
  if (queueDb) {
    try {
      queueDb.close();
    } catch {
    }
    queueDb = null;
  }
  const { handle } = openSqliteWithRecovery(dbPath);
  queueDb = handle;
  ensureSchema2(queueDb);
  const initialSize = getQueueDbFileSize();
  const deduped = deduplicateAndPrune(queueDb);
  if (deduped > 0 || initialSize > 5 * 1024 * 1024) {
    try {
      queueDb.exec("VACUUM;");
      queueDb.checkpoint("TRUNCATE");
    } catch {
    }
    const afterBytes = getQueueDbFileSize();
    if (deduped > 0 || afterBytes < initialSize) {
      console.log(
        `[syncQueueDb] Compacted sync_queue.sqlite: removed ${deduped} duplicate/old rows (${(initialSize / 1024 / 1024).toFixed(1)} MB -> ${(afterBytes / 1024 / 1024).toFixed(1)} MB)`
      );
    }
  }
}
function closeSyncQueueDb() {
  if (!queueDb) return;
  try {
    queueDb.close();
  } catch {
  }
  queueDb = null;
}
function parseRowToStored(row) {
  let payload = {};
  try {
    payload = JSON.parse(String(row.payload_json || "{}"));
  } catch {
    payload = {};
  }
  return {
    id: String(row.id),
    entity_type: String(row.entity_type),
    entity_id: String(row.entity_id),
    operation: row.operation === "delete" ? "delete" : "upsert",
    payload,
    status: row.status === "synced" ? "synced" : row.status === "failed" ? "failed" : "pending",
    attempts: Number(row.attempts || 0),
    last_error: row.last_error == null ? null : String(row.last_error),
    created_at: String(row.created_at),
    synced_at: row.synced_at == null ? null : String(row.synced_at)
  };
}
function readAllRawItems(db) {
  return db.all(
    "SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at FROM sync_queue ORDER BY created_at DESC"
  ).map(parseRowToStored);
}
async function reconfigureQueueDbDir(newDir) {
  const checked = validateQueueDir(newDir);
  if (!checked.ok) {
    return { ok: false, dir: activeDir, path: getQueueDbPath(), migrated: 0, error: checked.reason };
  }
  if (checked.resolved === activeDir && queueDb) {
    return { ok: true, dir: activeDir, path: getQueueDbPath(), migrated: 0 };
  }
  const existingItems = queueDb ? readAllRawItems(queueDb) : [];
  await initSyncQueueDb(checked.resolved);
  const migrated = migrateLegacyJsonQueue(existingItems);
  return {
    ok: true,
    dir: activeDir,
    path: getQueueDbPath(),
    migrated
  };
}
function flushQueueDb() {
  queueDb?.checkpoint("PASSIVE");
}
function compactQueueIfNeeded(minFreelistPages = 64) {
  if (!queueDb) return false;
  const deduped = deduplicateAndPrune(queueDb);
  const freelist = queueDb.scalarNumber("PRAGMA freelist_count");
  if (deduped > 0 || freelist >= minFreelistPages) {
    try {
      queueDb.exec("VACUUM;");
      queueDb.checkpoint("TRUNCATE");
    } catch {
    }
    return true;
  }
  return false;
}
function enqueueQueueItem(item) {
  if (!queueDb) return;
  queueDb.transaction(() => {
    queueDb.run(
      `DELETE FROM sync_queue
       WHERE entity_type = ? AND entity_id = ? AND status IN ('pending', 'failed')`,
      [item.entity_type, item.entity_id]
    );
    queueDb.run(
      `INSERT OR REPLACE INTO sync_queue
        (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.id,
        item.entity_type,
        item.entity_id,
        item.operation,
        JSON.stringify(item.payload || {}),
        item.status,
        item.attempts,
        item.last_error,
        item.created_at,
        item.synced_at
      ]
    );
    pruneSyncedHistory(queueDb, 200);
  });
}
function enqueueQueueItemsBatch(items, batchSize = QUEUE_BATCH_SIZE, onBatchFlushed) {
  if (!queueDb || items.length === 0) return 0;
  const dedupedMap = /* @__PURE__ */ new Map();
  for (const item of items) {
    dedupedMap.set(`${item.entity_type}\0${item.entity_id}`, item);
  }
  const uniqueItems = [...dedupedMap.values()];
  const size = Math.max(100, Math.min(QUEUE_BATCH_SIZE, Math.floor(batchSize)));
  let processed = 0;
  for (let offset = 0; offset < uniqueItems.length; offset += size) {
    const chunk = uniqueItems.slice(offset, offset + size);
    queueDb.transaction(() => {
      const delStmt = queueDb.prepare(
        `DELETE FROM sync_queue
         WHERE entity_type = ? AND entity_id = ? AND status IN ('pending', 'failed')`
      );
      const stmt = queueDb.prepare(
        `INSERT OR REPLACE INTO sync_queue
          (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of chunk) {
        delStmt.run(item.entity_type, item.entity_id);
        stmt.run(
          item.id,
          item.entity_type,
          item.entity_id,
          item.operation,
          JSON.stringify(item.payload || {}),
          item.status,
          item.attempts,
          item.last_error,
          item.created_at,
          item.synced_at
        );
      }
      pruneSyncedHistory(queueDb, 200);
    });
    processed += chunk.length;
    onBatchFlushed?.(processed, uniqueItems.length);
  }
  return processed;
}
function migrateLegacyJsonQueue(items) {
  if (!queueDb || !Array.isArray(items) || items.length === 0) return 0;
  let inserted = 0;
  queueDb.transaction(() => {
    const stmt = queueDb.prepare(
      `INSERT OR IGNORE INTO sync_queue
        (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of items) {
      if (!item || !item.id) continue;
      stmt.run(
        String(item.id),
        String(item.entity_type || ""),
        String(item.entity_id || ""),
        item.operation === "delete" ? "delete" : "upsert",
        JSON.stringify(item.payload || {}),
        item.status === "synced" ? "synced" : item.status === "failed" ? "failed" : "pending",
        Number(item.attempts || 0),
        item.last_error ?? null,
        String(item.created_at || (/* @__PURE__ */ new Date()).toISOString()),
        item.synced_at ?? null
      );
      inserted++;
    }
  });
  return inserted;
}
function getQueueCounts() {
  if (!queueDb) {
    return { pending_count: 0, failed_count: 0, synced_count: 0, total_count: 0 };
  }
  let pending_count = 0;
  let failed_count = 0;
  let synced_count = 0;
  for (const row of queueDb.all("SELECT status, COUNT(*) AS cnt FROM sync_queue GROUP BY status")) {
    const status = String(row.status);
    const count = Number(row.cnt || 0);
    if (status === "pending") pending_count = count;
    else if (status === "failed") failed_count = count;
    else if (status === "synced") synced_count = count;
  }
  return {
    pending_count,
    failed_count,
    synced_count,
    total_count: pending_count + failed_count + synced_count
  };
}
function listRecentQueue(limit = 50) {
  if (!queueDb) return [];
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  return queueDb.all(
    `SELECT id, entity_type, entity_id, operation, status, attempts, last_error, created_at, synced_at
       FROM sync_queue
       ORDER BY created_at DESC
       LIMIT ?`,
    [safeLimit]
  ).map((row) => ({
    id: String(row.id),
    entity_type: String(row.entity_type),
    entity_id: String(row.entity_id),
    operation: row.operation === "delete" ? "delete" : "upsert",
    status: row.status === "synced" ? "synced" : row.status === "failed" ? "failed" : "pending",
    attempts: Number(row.attempts || 0),
    last_error: row.last_error == null ? null : String(row.last_error),
    created_at: String(row.created_at),
    synced_at: row.synced_at == null ? null : String(row.synced_at)
  }));
}
function listPendingOrFailedQueue(limit = 100) {
  const db = requireDb();
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  return db.all(
    `SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at
       FROM sync_queue
       WHERE status IN ('pending', 'failed')
       ORDER BY created_at ASC
       LIMIT ?`,
    [safeLimit]
  ).map(parseRowToStored);
}
function markQueueBatchSynced(ids, syncedAt, _flush = true) {
  if (!queueDb || ids.length === 0) return;
  queueDb.transaction(() => {
    const stmt = queueDb.prepare(
      `UPDATE sync_queue
       SET status = 'synced', attempts = attempts + 1, last_error = NULL, synced_at = ?
       WHERE id = ?`
    );
    for (const id of ids) {
      stmt.run(syncedAt, id);
    }
    pruneSyncedHistory(queueDb, 200);
  });
}
function markQueueBatchFailed(ids, errorText, _flush = true) {
  if (!queueDb || ids.length === 0) return;
  const cleanErr = errorText.slice(0, 240);
  queueDb.transaction(() => {
    const stmt = queueDb.prepare(
      `UPDATE sync_queue
       SET status = 'failed', attempts = attempts + 1, last_error = ?
       WHERE id = ?`
    );
    for (const id of ids) {
      stmt.run(cleanErr, id);
    }
  });
}
function markAllActiveQueueSynced(syncedAt) {
  if (!queueDb) return;
  queueDb.transaction(() => {
    queueDb.run(
      `UPDATE sync_queue
       SET status = 'synced', last_error = NULL, synced_at = ?
       WHERE status IN ('pending', 'failed')`,
      [syncedAt]
    );
    pruneSyncedHistory(queueDb, 200);
  });
}
function clearAllQueue() {
  if (!queueDb) return 0;
  const before = getQueueCounts().total_count;
  queueDb.run("DELETE FROM sync_queue");
  try {
    queueDb.exec("VACUUM;");
    queueDb.checkpoint("TRUNCATE");
  } catch {
  }
  return before;
}

// server/txRepo.ts
function asStr2(v, fallback = "") {
  return v == null ? fallback : String(v);
}
function asNullStr2(v) {
  return v == null ? null : String(v);
}
function asNum2(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function requireDb2() {
  const db = getAppDbHandle();
  if (!db) {
    throw new Error("Database SQLite utama belum terbuka.");
  }
  return db;
}
function mapPembayaran(r) {
  return {
    id: asStr2(r.id),
    kode_transaksi: asStr2(r.kode_transaksi),
    id_bayar: asStr2(r.id_bayar),
    nis: asStr2(r.nis),
    id_jenjang: asStr2(r.id_jenjang),
    ket_kelas: asStr2(r.ket_kelas),
    id_tahun: asStr2(r.id_tahun),
    jenis: asStr2(r.jenis),
    id_bulan: asNullStr2(r.id_bulan),
    nominal: asNum2(r.nominal),
    tanggal: asStr2(r.tanggal),
    keterangan: asStr2(r.keterangan),
    user_id: asStr2(r.user_id),
    updated_at: asStr2(r.updated_at),
    deleted_at: asNullStr2(r.deleted_at)
  };
}
function mapKasEntry(r) {
  return {
    id: asStr2(r.id),
    id_jenis: asStr2(r.id_jenis),
    nominal: asNum2(r.nominal),
    tanggal: asStr2(r.tanggal),
    keterangan: asStr2(r.keterangan),
    user_id: asStr2(r.user_id),
    updated_at: asStr2(r.updated_at),
    deleted_at: asNullStr2(r.deleted_at)
  };
}
function mapAuditLog(r) {
  return {
    id: asStr2(r.id),
    user_id: asStr2(r.user_id),
    username: asStr2(r.username),
    nama_user: asStr2(r.nama_user),
    role: asStr2(r.role),
    aksi: asStr2(r.aksi),
    entitas: asStr2(r.entitas),
    detail: asStr2(r.detail),
    created_at: asStr2(r.created_at)
  };
}
var PAY_COLS = "id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at";
var KAS_COLS = "id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at";
var AUDIT_COLS = "id, user_id, username, nama_user, role, aksi, entitas, detail, created_at";
function upsertPembayaranBatch(rows) {
  if (rows.length === 0) return;
  const db = requireDb2();
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO pembayaran (${PAY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (const p of rows) {
      stmt.run(
        p.id,
        p.kode_transaksi,
        p.id_bayar,
        p.nis,
        p.id_jenjang,
        p.ket_kelas,
        p.id_tahun,
        p.jenis,
        p.id_bulan ?? null,
        p.nominal || 0,
        p.tanggal,
        p.keterangan || "",
        p.user_id,
        p.updated_at,
        p.deleted_at ?? null
      );
    }
  });
}
function mergePembayaranBatch(rows) {
  if (rows.length === 0) return 0;
  const db = requireDb2();
  let merged = 0;
  const selStmt = db.prepare("SELECT updated_at FROM pembayaran WHERE id = ?");
  const upStmt = db.prepare(
    `INSERT OR REPLACE INTO pembayaran (${PAY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (const p of rows) {
      const existing = selStmt.get(p.id);
      if (!existing) {
        upStmt.run(
          p.id,
          p.kode_transaksi,
          p.id_bayar,
          p.nis,
          p.id_jenjang,
          p.ket_kelas,
          p.id_tahun,
          p.jenis,
          p.id_bulan ?? null,
          p.nominal || 0,
          p.tanggal,
          p.keterangan || "",
          p.user_id,
          p.updated_at,
          p.deleted_at ?? null
        );
        merged++;
      } else {
        const localTime = Date.parse(asStr2(existing.updated_at, "1970-01-01"));
        const remoteTime = Date.parse(p.updated_at || "1970-01-01");
        if (remoteTime >= localTime) {
          upStmt.run(
            p.id,
            p.kode_transaksi,
            p.id_bayar,
            p.nis,
            p.id_jenjang,
            p.ket_kelas,
            p.id_tahun,
            p.jenis,
            p.id_bulan ?? null,
            p.nominal || 0,
            p.tanggal,
            p.keterangan || "",
            p.user_id,
            p.updated_at,
            p.deleted_at ?? null
          );
          merged++;
        }
      }
    }
  });
  return merged;
}
function getPembayaranById(id, includeDeleted = false) {
  const db = getAppDbHandle();
  if (!db) return null;
  const sql = includeDeleted ? `SELECT ${PAY_COLS} FROM pembayaran WHERE id = ? LIMIT 1` : `SELECT ${PAY_COLS} FROM pembayaran WHERE id = ? AND deleted_at IS NULL LIMIT 1`;
  const row = db.get(sql, [id]);
  return row ? mapPembayaran(row) : null;
}
function getPembayaranByKode(kodeTransaksi) {
  const db = getAppDbHandle();
  if (!db) return [];
  return db.all(
    `SELECT ${PAY_COLS} FROM pembayaran WHERE kode_transaksi = ? AND deleted_at IS NULL ORDER BY updated_at ASC, id ASC`,
    [kodeTransaksi]
  ).map(mapPembayaran);
}
function getPembayaranByNisTanggal(nis, tanggal) {
  const db = getAppDbHandle();
  if (!db) return [];
  return db.all(
    `SELECT ${PAY_COLS} FROM pembayaran WHERE nis = ? AND tanggal = ? AND deleted_at IS NULL ORDER BY updated_at ASC`,
    [nis, tanggal]
  ).map(mapPembayaran);
}
function findActiveSppDuplicate(nis, idTahun, idBulan) {
  const db = getAppDbHandle();
  if (!db) return null;
  const row = db.get(
    `SELECT ${PAY_COLS} FROM pembayaran
     WHERE deleted_at IS NULL AND nis = ? AND id_tahun = ? AND jenis = 'SPP' AND id_bulan = ?
     LIMIT 1`,
    [nis, idTahun, idBulan]
  );
  return row ? mapPembayaran(row) : null;
}
function getSppPaidSummaryByMonth(nis, idTahun) {
  const db = getAppDbHandle();
  const map = /* @__PURE__ */ new Map();
  if (!db) return map;
  for (const r of db.all(
    `SELECT id_bulan, COALESCE(SUM(nominal), 0) AS total, COUNT(*) AS cnt
     FROM pembayaran
     WHERE deleted_at IS NULL AND nis = ? AND id_tahun = ? AND jenis = 'SPP' AND id_bulan IS NOT NULL
     GROUP BY id_bulan`,
    [nis, idTahun]
  )) {
    map.set(asStr2(r.id_bulan), { total: asNum2(r.total), count: asNum2(r.cnt) });
  }
  return map;
}
function listPembayaran(opts = {}) {
  const db = getAppDbHandle();
  if (!db) return [];
  const clauses = ["deleted_at IS NULL"];
  const params = [];
  if (opts.nis) {
    clauses.push("nis = ?");
    params.push(opts.nis);
  }
  if (opts.idTahun) {
    clauses.push("id_tahun = ?");
    params.push(opts.idTahun);
  }
  if (opts.jenis && opts.jenis !== "ALL") {
    clauses.push("jenis = ?");
    params.push(opts.jenis);
  }
  if (opts.jenisNot) {
    clauses.push("jenis <> ?");
    params.push(opts.jenisNot);
  }
  if (opts.jenjang && opts.jenjang !== "ALL") {
    clauses.push("id_jenjang = ?");
    params.push(opts.jenjang);
  }
  if (opts.kelas && opts.kelas !== "ALL") {
    clauses.push("ket_kelas = ?");
    params.push(opts.kelas);
  }
  if (opts.start) {
    clauses.push("tanggal >= ?");
    params.push(opts.start);
  }
  if (opts.end) {
    clauses.push("tanggal <= ?");
    params.push(opts.end);
  }
  if (opts.q) {
    const like = `%${opts.q.toLowerCase()}%`;
    const orParts = [
      "LOWER(nis) LIKE ?",
      "LOWER(kode_transaksi) LIKE ?",
      "LOWER(keterangan) LIKE ?"
    ];
    params.push(like, like, like);
    if (opts.matchedNis && opts.matchedNis.length > 0) {
      const capped = opts.matchedNis.slice(0, 400);
      orParts.push(`nis IN (${capped.map(() => "?").join(",")})`);
      params.push(...capped);
    }
    clauses.push(`(${orParts.join(" OR ")})`);
  }
  const order = opts.orderBy === "asc" ? "ORDER BY tanggal ASC, updated_at ASC" : "ORDER BY tanggal DESC, updated_at DESC";
  let sql = `SELECT ${PAY_COLS} FROM pembayaran WHERE ${clauses.join(" AND ")} ${order}`;
  if (opts.limit && opts.limit > 0) {
    sql += " LIMIT ?";
    params.push(opts.limit);
    if (opts.offset && opts.offset > 0) {
      sql += " OFFSET ?";
      params.push(opts.offset);
    }
  }
  return db.all(sql, params).map(mapPembayaran);
}
function getRecentReceiptRows(maxGroups) {
  const db = getAppDbHandle();
  if (!db) return [];
  const kodes = db.all(
    `SELECT kode_transaksi, MAX(tanggal) AS max_tgl, MAX(updated_at) AS max_upd
     FROM pembayaran
     WHERE deleted_at IS NULL
     GROUP BY kode_transaksi
     ORDER BY max_tgl DESC, max_upd DESC
     LIMIT ?`,
    [maxGroups]
  );
  if (kodes.length === 0) return [];
  const list = kodes.map((k) => asStr2(k.kode_transaksi));
  const placeholders = list.map(() => "?").join(",");
  return db.all(
    `SELECT ${PAY_COLS} FROM pembayaran
       WHERE deleted_at IS NULL AND kode_transaksi IN (${placeholders})
       ORDER BY tanggal DESC, updated_at DESC`,
    list
  ).map(mapPembayaran);
}
function getDashboardPayStats(todayStr2, monthPrefix, trendStartDate, idTahun) {
  const db = getAppDbHandle();
  if (!db) {
    return {
      bayarHariIni: 0,
      trxHariIni: 0,
      bayarBulanIni: 0,
      trendByDate: /* @__PURE__ */ new Map(),
      totalByJenjang: /* @__PURE__ */ new Map(),
      recent: []
    };
  }
  const todayRow = db.get(
    `SELECT COALESCE(SUM(nominal), 0) AS total, COUNT(*) AS cnt
     FROM pembayaran WHERE deleted_at IS NULL AND tanggal = ?`,
    [todayStr2]
  );
  const monthRow = db.get(
    `SELECT COALESCE(SUM(nominal), 0) AS total
     FROM pembayaran WHERE deleted_at IS NULL AND tanggal >= ? AND tanggal <= ?`,
    [`${monthPrefix}-01`, `${monthPrefix}-31`]
  );
  const trendByDate = /* @__PURE__ */ new Map();
  for (const r of db.all(
    `SELECT tanggal, COALESCE(SUM(nominal), 0) AS total
     FROM pembayaran WHERE deleted_at IS NULL AND tanggal >= ?
     GROUP BY tanggal`,
    [trendStartDate]
  )) {
    trendByDate.set(asStr2(r.tanggal), asNum2(r.total));
  }
  const totalByJenjang = /* @__PURE__ */ new Map();
  const jenjangRows = idTahun && idTahun !== "ALL" ? db.all(
    `SELECT id_jenjang, COALESCE(SUM(nominal), 0) AS total
           FROM pembayaran WHERE deleted_at IS NULL AND id_tahun = ?
           GROUP BY id_jenjang`,
    [idTahun]
  ) : db.all(
    `SELECT id_jenjang, COALESCE(SUM(nominal), 0) AS total
           FROM pembayaran WHERE deleted_at IS NULL
           GROUP BY id_jenjang`
  );
  for (const r of jenjangRows) {
    totalByJenjang.set(asStr2(r.id_jenjang), asNum2(r.total));
  }
  const recent = db.all(
    `SELECT ${PAY_COLS} FROM pembayaran
       WHERE deleted_at IS NULL
       ORDER BY tanggal DESC, updated_at DESC
       LIMIT 8`
  ).map(mapPembayaran);
  return {
    bayarHariIni: asNum2(todayRow?.total),
    trxHariIni: asNum2(todayRow?.cnt),
    bayarBulanIni: asNum2(monthRow?.total),
    trendByDate,
    totalByJenjang,
    recent
  };
}
function getSppMatrixByYear(idTahun) {
  const db = getAppDbHandle();
  const map = /* @__PURE__ */ new Map();
  if (!db) return map;
  for (const r of db.all(
    `SELECT nis, id_bulan, COALESCE(SUM(nominal), 0) AS total FROM pembayaran
     WHERE deleted_at IS NULL AND id_tahun = ? AND jenis = 'SPP' AND id_bulan IS NOT NULL
     GROUP BY nis, id_bulan`,
    [idTahun]
  )) {
    map.set(`${asStr2(r.nis)}:${asStr2(r.id_bulan)}`, asNum2(r.total));
  }
  return map;
}
function softDeletePembayaranByIds(ids, deletedAt) {
  if (ids.length === 0) return;
  const db = requireDb2();
  const stmt = db.prepare("UPDATE pembayaran SET deleted_at = ?, updated_at = ? WHERE id = ?");
  db.transaction(() => {
    for (const id of ids) stmt.run(deletedAt, deletedAt, id);
  });
}
function countPembayaran(includeDeleted = true) {
  const db = getAppDbHandle();
  if (!db) return 0;
  return includeDeleted ? db.scalarNumber("SELECT COUNT(*) FROM pembayaran") : db.scalarNumber("SELECT COUNT(*) FROM pembayaran WHERE deleted_at IS NULL");
}
function countPembayaranByYear() {
  const db = getAppDbHandle();
  const out = /* @__PURE__ */ new Map();
  if (!db) return out;
  for (const r of db.all("SELECT id_tahun, COUNT(*) AS cnt FROM pembayaran GROUP BY id_tahun")) {
    out.set(asStr2(r.id_tahun), asNum2(r.cnt));
  }
  return out;
}
function getPembayaranByYear(idTahunUpper) {
  const db = getAppDbHandle();
  if (!db) return [];
  return db.all(`SELECT ${PAY_COLS} FROM pembayaran WHERE UPPER(id_tahun) = ?`, [idTahunUpper]).map(mapPembayaran);
}
function deletePembayaranByYear(idTahunUpper) {
  const db = requireDb2();
  return db.run("DELETE FROM pembayaran WHERE UPPER(id_tahun) = ?", [idTahunUpper]).changes;
}
function insertMissingPembayaran(rows) {
  if (rows.length === 0) return 0;
  const db = requireDb2();
  let inserted = 0;
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO pembayaran (${PAY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (const p of rows) {
      const res = stmt.run(
        p.id,
        p.kode_transaksi,
        p.id_bayar,
        p.nis,
        p.id_jenjang,
        p.ket_kelas,
        p.id_tahun,
        p.jenis,
        p.id_bulan ?? null,
        p.nominal || 0,
        p.tanggal,
        p.keterangan || "",
        p.user_id,
        p.updated_at,
        p.deleted_at ?? null
      );
      inserted += Number(res.changes || 0);
    }
  });
  return inserted;
}
function forEachPembayaranChunk(chunkSize, cb) {
  return (async () => {
    const db = getAppDbHandle();
    if (!db) return;
    let lastRowId = 0;
    while (true) {
      const raw = db.all(
        `SELECT rowid AS _rid, ${PAY_COLS} FROM pembayaran WHERE rowid > ? ORDER BY rowid ASC LIMIT ?`,
        [lastRowId, chunkSize]
      );
      if (raw.length === 0) break;
      lastRowId = asNum2(raw[raw.length - 1]._rid);
      await cb(raw.map(mapPembayaran));
    }
  })();
}
function truncatePembayaran() {
  const db = requireDb2();
  return db.run("DELETE FROM pembayaran").changes;
}
function insertKas(kind, entry) {
  const db = requireDb2();
  db.run(
    `INSERT OR REPLACE INTO ${kind} (${KAS_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.id_jenis,
      entry.nominal || 0,
      entry.tanggal,
      entry.keterangan || "",
      entry.user_id,
      entry.updated_at,
      entry.deleted_at ?? null
    ]
  );
}
function upsertKasBatch(kind, rows) {
  if (rows.length === 0) return;
  const db = requireDb2();
  const stmt = db.prepare(`INSERT OR REPLACE INTO ${kind} (${KAS_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const m of rows) {
      stmt.run(m.id, m.id_jenis, m.nominal || 0, m.tanggal, m.keterangan || "", m.user_id, m.updated_at, m.deleted_at ?? null);
    }
  });
}
function mergeKasBatch(kind, rows) {
  if (rows.length === 0) return 0;
  const db = requireDb2();
  let merged = 0;
  const selStmt = db.prepare(`SELECT updated_at FROM ${kind} WHERE id = ?`);
  const upStmt = db.prepare(`INSERT OR REPLACE INTO ${kind} (${KAS_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const m of rows) {
      const existing = selStmt.get(m.id);
      if (!existing || Date.parse(m.updated_at || "1970-01-01") >= Date.parse(asStr2(existing.updated_at, "1970-01-01"))) {
        upStmt.run(m.id, m.id_jenis, m.nominal || 0, m.tanggal, m.keterangan || "", m.user_id, m.updated_at, m.deleted_at ?? null);
        merged++;
      }
    }
  });
  return merged;
}
function getKasById(kind, id, includeDeleted = false) {
  const db = getAppDbHandle();
  if (!db) return null;
  const sql = includeDeleted ? `SELECT ${KAS_COLS} FROM ${kind} WHERE id = ? LIMIT 1` : `SELECT ${KAS_COLS} FROM ${kind} WHERE id = ? AND deleted_at IS NULL LIMIT 1`;
  const row = db.get(sql, [id]);
  return row ? mapKasEntry(row) : null;
}
function listKas(kind, opts = {}) {
  const db = getAppDbHandle();
  if (!db) return [];
  const clauses = ["deleted_at IS NULL"];
  const params = [];
  if (opts.start) {
    clauses.push("tanggal >= ?");
    params.push(opts.start);
  }
  if (opts.end) {
    clauses.push("tanggal <= ?");
    params.push(opts.end);
  }
  if (opts.idJenis && opts.idJenis !== "ALL") {
    clauses.push("id_jenis = ?");
    params.push(opts.idJenis);
  }
  const order = opts.orderBy === "asc" ? "ORDER BY tanggal ASC, updated_at ASC" : "ORDER BY tanggal DESC, updated_at DESC";
  let sql = `SELECT ${KAS_COLS} FROM ${kind} WHERE ${clauses.join(" AND ")} ${order}`;
  if (opts.limit && opts.limit > 0) {
    sql += " LIMIT ?";
    params.push(opts.limit);
  }
  return db.all(sql, params).map(mapKasEntry);
}
function getDashboardKasStats(kind, todayStr2, monthPrefix, trendStartDate) {
  const db = getAppDbHandle();
  const trendByDate = /* @__PURE__ */ new Map();
  if (!db) return { hariIni: 0, bulanIni: 0, trendByDate };
  const hariIni = db.scalarNumber(
    `SELECT COALESCE(SUM(nominal), 0) FROM ${kind} WHERE deleted_at IS NULL AND tanggal = ?`,
    [todayStr2]
  );
  const bulanIni = db.scalarNumber(
    `SELECT COALESCE(SUM(nominal), 0) FROM ${kind} WHERE deleted_at IS NULL AND tanggal >= ? AND tanggal <= ?`,
    [`${monthPrefix}-01`, `${monthPrefix}-31`]
  );
  for (const r of db.all(
    `SELECT tanggal, COALESCE(SUM(nominal), 0) AS total
     FROM ${kind} WHERE deleted_at IS NULL AND tanggal >= ?
     GROUP BY tanggal`,
    [trendStartDate]
  )) {
    trendByDate.set(asStr2(r.tanggal), asNum2(r.total));
  }
  return { hariIni, bulanIni, trendByDate };
}
function softDeleteKas(kind, id, deletedAt) {
  const db = requireDb2();
  db.run(`UPDATE ${kind} SET deleted_at = ?, updated_at = ? WHERE id = ?`, [deletedAt, deletedAt, id]);
}
function countKas(kind) {
  const db = getAppDbHandle();
  return db ? db.scalarNumber(`SELECT COUNT(*) FROM ${kind}`) : 0;
}
function forEachKasChunk(kind, chunkSize, cb) {
  return (async () => {
    const db = getAppDbHandle();
    if (!db) return;
    let lastRowId = 0;
    while (true) {
      const raw = db.all(
        `SELECT rowid AS _rid, ${KAS_COLS} FROM ${kind} WHERE rowid > ? ORDER BY rowid ASC LIMIT ?`,
        [lastRowId, chunkSize]
      );
      if (raw.length === 0) break;
      lastRowId = asNum2(raw[raw.length - 1]._rid);
      await cb(raw.map(mapKasEntry));
    }
  })();
}
function truncateKas(kind) {
  const db = requireDb2();
  return db.run(`DELETE FROM ${kind}`).changes;
}
function insertAuditLog(entry, maxKeep = 2e3) {
  const db = getAppDbHandle();
  if (!db) return;
  db.run(
    `INSERT OR REPLACE INTO audit_logs (${AUDIT_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.user_id,
      entry.username,
      entry.nama_user,
      entry.role,
      entry.aksi,
      entry.entitas,
      entry.detail,
      entry.created_at
    ]
  );
  const cnt = db.scalarNumber("SELECT COUNT(*) FROM audit_logs");
  if (cnt > maxKeep + 100) {
    db.run(
      `DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY created_at DESC LIMIT ?)`,
      [maxKeep]
    );
  }
}
function listAuditLogs(opts = {}) {
  const db = getAppDbHandle();
  if (!db) return [];
  const clauses = [];
  const params = [];
  if (opts.start) {
    clauses.push("substr(created_at, 1, 10) >= ?");
    params.push(opts.start);
  }
  if (opts.end) {
    clauses.push("substr(created_at, 1, 10) <= ?");
    params.push(opts.end);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.min(Math.max(opts.limit || 1e3, 1), 2e3);
  return db.all(`SELECT ${AUDIT_COLS} FROM audit_logs ${where} ORDER BY created_at DESC LIMIT ?`, [...params, limit]).map(mapAuditLog);
}
function countAuditLogs() {
  const db = getAppDbHandle();
  return db ? db.scalarNumber("SELECT COUNT(*) FROM audit_logs") : 0;
}
function pruneAuditLogsBefore(cutoffIso) {
  const db = requireDb2();
  return db.run("DELETE FROM audit_logs WHERE created_at < ?", [cutoffIso]).changes;
}
function truncateAuditLogs() {
  const db = requireDb2();
  return db.run("DELETE FROM audit_logs").changes;
}

// server/db.ts
function resolveExternalDefaultDataDir() {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA?.trim() || path3.join(os2.homedir(), "AppData", "Roaming");
    return path3.join(appData, "KasSekolah", "data");
  }
  return path3.join(os2.homedir(), ".kassekolah", "data");
}
var LEGACY_APP_DATA_DIR = path3.resolve(process.cwd(), "data");
var DATA_DIR_POINTER_FILE = process.env.DATA_DIR_CONFIG_FILE?.trim() ? path3.resolve(process.env.DATA_DIR_CONFIG_FILE.trim()) : path3.resolve(process.cwd(), ".kassekolah_data_dir");
var INSTALLER_CFG_FILE = path3.resolve(process.cwd(), "queue-dir.cfg");
var LEGACY_POINTER_FILE = path3.join(LEGACY_APP_DATA_DIR, ".active_data_dir");
var DEFAULT_DATA_DIR = process.env.DATA_DIR?.trim() ? path3.resolve(process.env.DATA_DIR.trim()) : resolveExternalDefaultDataDir();
var LEGACY_JSON_DB_FILE = path3.join(LEGACY_APP_DATA_DIR, "kassekolah.db.json");
var activeDataDir = DEFAULT_DATA_DIR;
function readSavedDataDirPointer() {
  if (process.env.DATA_DIR?.trim()) return null;
  const candidates = [DATA_DIR_POINTER_FILE, INSTALLER_CFG_FILE, LEGACY_POINTER_FILE];
  for (const file of candidates) {
    try {
      if (!fs4.existsSync(file)) continue;
      const raw = fs4.readFileSync(file, "utf8").trim();
      if (!raw || raw.includes("\0")) continue;
      return path3.resolve(raw);
    } catch {
    }
  }
  if (fs4.existsSync(path3.join(LEGACY_APP_DATA_DIR, "kassekolah.sqlite"))) {
    return LEGACY_APP_DATA_DIR;
  }
  return null;
}
function getMainDbPath() {
  return getAppDbPath() || path3.join(activeDataDir, "kassekolah.sqlite");
}
function getDefaultQueueDir() {
  if (dbInstance?.sync_config.queue_db_dir?.trim()) {
    return path3.resolve(dbInstance.sync_config.queue_db_dir.trim());
  }
  if (process.env.SQLITE_QUEUE_DIR?.trim()) {
    return path3.resolve(process.env.SQLITE_QUEUE_DIR.trim());
  }
  return activeDataDir;
}
function nowIso() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function todayStr() {
  const d = /* @__PURE__ */ new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function shiftDays(daysAgo) {
  const d = /* @__PURE__ */ new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function createInitialSchema() {
  const ts = nowIso();
  return {
    version: 1,
    setup_claimed: false,
    school_profile: {
      id: 1,
      app_name: "KasSekolah",
      kode_sekolah: "0000",
      nama_sekolah: "Sekolah Terpadu Nusantara",
      alamat_singkat: "Jl. Pendidikan No. 12, Bogor",
      telepon: "0251-8001234",
      header_kop: "YAYASAN PENDIDIKAN NUSANTARA",
      footer_kwitansi: "Simpan struk ini sebagai bukti pembayaran sah.",
      logo_url: "/src/assets/images/logo_yayasan_default_1798185986002.jpg",
      print_settings: {
        thermal: { ...DEFAULT_PRINT_SETTINGS.thermal },
        a4: { ...DEFAULT_PRINT_SETTINGS.a4 }
      },
      updated_at: ts
    },
    users: [],
    jenjang: [
      { id: "J01", nama: "MI", kode_sekolah: "0000", is_active: true },
      { id: "J02", nama: "SMP", kode_sekolah: "0000", is_active: true },
      { id: "J03", nama: "SMA", kode_sekolah: "0000", is_active: true },
      { id: "J04", nama: "SMK - Bisnis dan Pemasaran", kode_sekolah: "0000", is_active: true },
      { id: "J05", nama: "SMK - Akuntansi dan Keuangan", kode_sekolah: "0000", is_active: true },
      { id: "J06", nama: "SMK - Farmasi", kode_sekolah: "0000", is_active: true }
    ],
    kelas: [],
    tahun_ajaran: [
      { id: "TH2425", label: "2024 - 2025", is_active: false },
      { id: "TH2526", label: "2025 - 2026", is_active: false },
      { id: "TH2627", label: "2026 - 2027", is_active: true }
    ],
    bulan_akademik: [
      { id: "001A", urutan: 1, nama: "Juli" },
      { id: "002B", urutan: 2, nama: "Agustus" },
      { id: "003C", urutan: 3, nama: "September" },
      { id: "004D", urutan: 4, nama: "Oktober" },
      { id: "005E", urutan: 5, nama: "November" },
      { id: "006F", urutan: 6, nama: "Desember" },
      { id: "007G", urutan: 7, nama: "Januari" },
      { id: "008H", urutan: 8, nama: "Februari" },
      { id: "009I", urutan: 9, nama: "Maret" },
      { id: "010J", urutan: 10, nama: "April" },
      { id: "011K", urutan: 11, nama: "Mei" },
      { id: "012L", urutan: 12, nama: "Juni" }
    ],
    // Normalisasi: kode SP lama dan SPP disatukan menjadi satu kode SPP
    jenis_bayar: [
      { id: "SPP", nama: "SPP Bulanan", nominal_default: 0, ket: "Iuran bulanan (gabungan kode SPP/SP)", is_spp: true },
      { id: "SS", nama: "SPP Santri", nominal_default: 25e4, ket: "Iuran bulanan asrama/santri", is_spp: false },
      { id: "UP", nama: "DSP / Gedung", nominal_default: 75e4, ket: "Dana Sumbangan Pendidikan", is_spp: false },
      { id: "DU", nama: "Daftar Ulang", nominal_default: 35e4, ket: "Registrasi tahun ajaran baru", is_spp: false },
      { id: "PS", nama: "PAS / ASAS", nominal_default: 135e3, ket: "Penilaian Akhir Semester", is_spp: false },
      { id: "PT", nama: "PTS / ASTS", nominal_default: 95e3, ket: "Penilaian Tengah Semester", is_spp: false },
      { id: "UK", nama: "PAT / ASAT", nominal_default: 15e4, ket: "Penilaian Akhir Tahun", is_spp: false },
      { id: "RP", nama: "Sampul & Raport", nominal_default: 57e3, ket: "Pengadaan raport", is_spp: false },
      { id: "SR", nama: "Seragam", nominal_default: 45e4, ket: "Paket seragam sekolah", is_spp: false },
      { id: "BK", nama: "Buku Paket", nominal_default: 28e4, ket: "Buku ajar / LKS", is_spp: false },
      { id: "PL", nama: "PKL / Prakerin", nominal_default: 9e5, ket: "Biaya Praktik Kerja Lapangan SMK", is_spp: false },
      { id: "PK", nama: "Praktikum", nominal_default: 2e5, ket: "Bahan praktik laboratorium", is_spp: false },
      { id: "KA", nama: "Kegiatan Akhir Tahun", nominal_default: 3e5, ket: "KAT / pelepasan", is_spp: false },
      { id: "KK", nama: "Kenaikan Kelas", nominal_default: 15e4, ket: "Administrasi kenaikan kelas", is_spp: false },
      { id: "MH", nama: "Manasik Haji", nominal_default: 175e3, ket: "Kegiatan keagamaan", is_spp: false },
      { id: "ST", nama: "Study Tour", nominal_default: 85e4, ket: "Kunjungan edukatif", is_spp: false },
      { id: "AP", nama: "Administrasi Pindahan", nominal_default: 25e4, ket: "Biaya mutasi siswa masuk", is_spp: false }
    ],
    jenis_masuk: [
      { id: "KB", nama: "Kembalian", nominal_default: 0, ket: "Pengembalian dana/kasbon" },
      { id: "LL", nama: "Lain-Lain", nominal_default: 0, ket: "Pemasukan non-siswa lainnya" }
    ],
    jenis_keluar: [
      { id: "PU", nama: "Pengeluaran Umum", nominal_default: 0, ket: "Operasional harian kantor" },
      { id: "KB", nama: "Kasbon", nominal_default: 0, ket: "Pinjaman sementara pegawai" },
      { id: "P2", nama: "PPDB", nominal_default: 0, ket: "Penerimaan Peserta Didik Baru" },
      { id: "MI", nama: "Unit MI", nominal_default: 0, ket: "Belanja operasional MI" },
      { id: "MP", nama: "Unit SMP", nominal_default: 0, ket: "Belanja operasional SMP" },
      { id: "MA", nama: "Unit SMA", nominal_default: 0, ket: "Belanja operasional SMA" },
      { id: "MK", nama: "Unit SMK", nominal_default: 0, ket: "Belanja operasional SMK" }
    ],
    siswa: [],
    kelas_siswa: [],
    pembayaran: [],
    pemasukan: [],
    pengeluaran: [],
    audit_logs: [],
    sync_config: {
      endpoint_url: "",
      api_token: process.env.SYNC_API_TOKEN?.trim() || "",
      interval_mode: "15m",
      auto_sync_enabled: false,
      offline_simulation: false,
      last_sync_at: null,
      last_pull_at: null,
      last_status: "idle",
      last_message: "Belum terhubung ke endpoint PHP aaPanel.",
      device_id: `PC-${crypto2.randomBytes(4).toString("hex").toUpperCase()}`
    },
    receipt_seq: {}
  };
}
var dbInstance = null;
var legacyJsonQueueBuffer = [];
var legacyJsonPendingRemoval = false;
function consumeLegacyJsonQueue() {
  const items = legacyJsonQueueBuffer;
  legacyJsonQueueBuffer = [];
  return items;
}
function normalizeSchema(parsed) {
  if (!parsed.sync_config.api_token && process.env.SYNC_API_TOKEN?.trim()) {
    parsed.sync_config.api_token = process.env.SYNC_API_TOKEN.trim();
  }
  if (Array.isArray(parsed.jenjang)) {
    parsed.jenjang = parsed.jenjang.map((j) => ({
      ...j,
      is_active: j.is_active !== false
    }));
  }
  if (Array.isArray(parsed.tahun_ajaran) && parsed.tahun_ajaran.length > 0) {
    if (!parsed.tahun_ajaran.some((t) => t.is_active)) {
      parsed.tahun_ajaran[parsed.tahun_ajaran.length - 1].is_active = true;
    }
  }
  if (parsed.school_profile) {
    if (!parsed.school_profile.app_name?.trim()) {
      parsed.school_profile.app_name = "KasSekolah";
    }
    parsed.school_profile.print_settings = {
      thermal: {
        ...DEFAULT_PRINT_SETTINGS.thermal,
        ...parsed.school_profile.print_settings?.thermal || {}
      },
      a4: {
        ...DEFAULT_PRINT_SETTINGS.a4,
        ...parsed.school_profile.print_settings?.a4 || {}
      }
    };
  }
  if (!Array.isArray(parsed.kelas)) {
    parsed.kelas = [];
  } else {
    parsed.kelas = parsed.kelas.map((k) => ({
      ...k,
      id_jenjang: k.id_jenjang || "",
      is_active: k.is_active !== false
    }));
  }
  if (parsed.kelas.length === 0) {
    const seen = /* @__PURE__ */ new Map();
    for (const s of parsed.siswa || []) {
      if (s.deleted_at) continue;
      const nm = (s.kelas || "").trim();
      if (!nm) continue;
      const key = nm.toLowerCase();
      if (!seen.has(key)) seen.set(key, s.id_jenjang || "");
    }
    for (const ks of parsed.kelas_siswa || []) {
      if (ks.deleted_at) continue;
      const nm = (ks.nama_kelas || "").trim();
      if (!nm) continue;
      const key = nm.toLowerCase();
      if (!seen.has(key)) seen.set(key, "");
    }
    const usedIds = /* @__PURE__ */ new Set();
    const seeded = [];
    const sortedEntries = [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    for (const [lowerKey, idJenjang] of sortedEntries) {
      const original = (parsed.siswa || []).find((s) => !s.deleted_at && s.kelas.trim().toLowerCase() === lowerKey)?.kelas.trim() || (parsed.kelas_siswa || []).find((k) => !k.deleted_at && k.nama_kelas.trim().toLowerCase() === lowerKey)?.nama_kelas.trim() || lowerKey.toUpperCase();
      let baseId = buildKelasId(original);
      let candidate = baseId;
      let seq = 2;
      while (usedIds.has(candidate)) {
        candidate = `${baseId.slice(0, 16)}-${seq}`;
        seq++;
      }
      usedIds.add(candidate);
      seeded.push({
        id: candidate,
        nama: original,
        id_jenjang: idJenjang,
        is_active: true
      });
    }
    parsed.kelas = seeded;
  }
  return parsed;
}
function buildKelasId(nama) {
  const cleaned = nama.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 16);
  return cleaned ? `K-${cleaned}` : `K-${crypto2.randomBytes(2).toString("hex").toUpperCase()}`;
}
function persist() {
  if (!dbInstance) return;
  writeSchemaToSqlite(dbInstance);
}
async function reconfigureMainDbDir(newDir) {
  const trimmed = String(newDir || "").trim();
  if (!trimmed || trimmed.includes("\0")) {
    return { ok: false, error: "Direktori database SQLite tidak valid." };
  }
  const resolved = path3.resolve(trimmed);
  try {
    fs4.mkdirSync(resolved, { recursive: true });
    const probe = path3.join(resolved, `.ks_main_probe_${Date.now()}`);
    fs4.writeFileSync(probe, "ok", "utf8");
    fs4.unlinkSync(probe);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Izin ditolak";
    return { ok: false, error: `Direktori "${resolved}" tidak dapat ditulis (${msg}).` };
  }
  const { path: newPath } = await openAppDb(resolved);
  activeDataDir = resolved;
  if (dbInstance) {
    dbInstance.sync_config.queue_db_dir = resolved;
    persist();
  }
  if (!process.env.DATA_DIR?.trim()) {
    if (resolved !== DEFAULT_DATA_DIR) {
      fs4.mkdirSync(path3.dirname(DATA_DIR_POINTER_FILE), { recursive: true });
      fs4.writeFileSync(DATA_DIR_POINTER_FILE, resolved, "utf8");
    } else if (fs4.existsSync(DATA_DIR_POINTER_FILE)) {
      fs4.unlinkSync(DATA_DIR_POINTER_FILE);
    }
  }
  return { ok: true, dir: resolved, path: newPath };
}
async function initMainDb() {
  const savedDir = readSavedDataDirPointer();
  activeDataDir = savedDir || DEFAULT_DATA_DIR;
  fs4.mkdirSync(activeDataDir, { recursive: true });
  const { path: dbPath } = await openAppDb(activeDataDir);
  const fallback = createInitialSchema();
  if (hasAppDbData()) {
    const raw = readSchemaFromSqlite(fallback);
    const hadKelas = raw.kelas.length > 0;
    dbInstance = normalizeSchema(raw);
    if (!hadKelas && dbInstance.kelas.length > 0) {
      persist();
    }
    return { migratedFromJson: false, dbPath };
  }
  if (fs4.existsSync(LEGACY_JSON_DB_FILE)) {
    try {
      const raw = fs4.readFileSync(LEGACY_JSON_DB_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.sync_queue) && parsed.sync_queue.length > 0) {
        legacyJsonQueueBuffer = parsed.sync_queue;
      }
      delete parsed.sync_queue;
      dbInstance = normalizeSchema(parsed);
      persist();
      legacyJsonPendingRemoval = true;
      return { migratedFromJson: true, dbPath };
    } catch {
    }
  }
  dbInstance = fallback;
  persist();
  return { migratedFromJson: false, dbPath };
}
function removeLegacyJsonDbFile() {
  if (!legacyJsonPendingRemoval) return false;
  if (!fs4.existsSync(LEGACY_JSON_DB_FILE)) {
    legacyJsonPendingRemoval = false;
    return false;
  }
  const sqlitePath = getAppDbPath();
  if (!sqlitePath || !fs4.existsSync(sqlitePath) || fs4.statSync(sqlitePath).size === 0) {
    return false;
  }
  fs4.unlinkSync(LEGACY_JSON_DB_FILE);
  legacyJsonPendingRemoval = false;
  return true;
}
function getDb() {
  if (!dbInstance) {
    throw new Error("Database SQLite utama belum diinisialisasi. Panggil initMainDb() saat startup.");
  }
  return dbInstance;
}
function saveDb() {
  persist();
}
function nextReceiptCode(tanggal) {
  const db = getDb();
  const compactDate = tanggal.replace(/-/g, "");
  const seq = (db.receipt_seq[compactDate] || 0) + 1;
  db.receipt_seq[compactDate] = seq;
  return `TR${compactDate}${String(seq).padStart(4, "0")}`;
}
function enqueueSync(entityType, entityId, operation, payload) {
  const item = {
    id: crypto2.randomUUID(),
    entity_type: entityType,
    entity_id: entityId,
    operation,
    payload,
    status: "pending",
    attempts: 0,
    last_error: null,
    created_at: nowIso(),
    synced_at: null
  };
  enqueueQueueItem(item);
}
function enqueueSyncBatch(entries, batchSize = QUEUE_BATCH_SIZE, onBatchFlushed) {
  if (!entries.length) return 0;
  const ts = nowIso();
  const items = entries.map((e) => ({
    id: crypto2.randomUUID(),
    entity_type: e.entityType,
    entity_id: e.entityId,
    operation: e.operation,
    payload: e.payload,
    status: "pending",
    attempts: 0,
    last_error: null,
    created_at: ts,
    synced_at: null
  }));
  return enqueueQueueItemsBatch(items, batchSize, onBatchFlushed);
}
function writeAudit(actor, aksi, entitas, detail) {
  insertAuditLog(
    {
      id: crypto2.randomUUID(),
      user_id: actor.userId,
      username: actor.username,
      nama_user: actor.namaLengkap,
      role: actor.role,
      aksi,
      entitas,
      detail,
      created_at: nowIso()
    },
    1e3
  );
}
function seedSyntheticDemoData(actor) {
  const db = getDb();
  if (db.siswa.length > 0) return;
  const ts = nowIso();
  const sampleStudents = [
    { nis: "262701001", nama: "Ahmad Fauzi Pratama", id_jenjang: "J01", kelas: "6 A", spp: 12e4, angkatan: 2021, kelamin: "L", ttl: "Bogor, 14 Mei 2015" },
    { nis: "262701002", nama: "Nadia Putri Rahma", id_jenjang: "J01", kelas: "5 B", spp: 12e4, angkatan: 2022, kelamin: "P", ttl: "Bogor, 03 Agu 2016" },
    { nis: "262707101", nama: "Rafi Akbar Maulana", id_jenjang: "J02", kelas: "7 A", spp: 185e3, angkatan: 2026, kelamin: "L", ttl: "Depok, 21 Jan 2014" },
    { nis: "262707102", nama: "Siti Aisyah Kartika", id_jenjang: "J02", kelas: "7 B", spp: 185e3, angkatan: 2026, kelamin: "P", ttl: "Bogor, 09 Mar 2014" },
    { nis: "252607201", nama: "Dimas Saputra Wijaya", id_jenjang: "J02", kelas: "8 A", spp: 185e3, angkatan: 2025, kelamin: "L", ttl: "Bogor, 12 Des 2013" },
    { nis: "252607202", nama: "Citra Maharani Dewi", id_jenjang: "J02", kelas: "8 C", spp: 135e3, angkatan: 2025, kelamin: "P", ttl: "Bekasi, 27 Sep 2013" },
    { nis: "242507301", nama: "Bagas Kurniawan", id_jenjang: "J02", kelas: "9 A", spp: 185e3, angkatan: 2024, kelamin: "L", ttl: "Bogor, 05 Feb 2012" },
    { nis: "242507302", nama: "Aulia Azzahra", id_jenjang: "J02", kelas: "9 D", spp: 185e3, angkatan: 2024, kelamin: "P", ttl: "Jakarta, 19 Jun 2012" },
    { nis: "262704101", nama: "Fajar Ramadhan", id_jenjang: "J03", kelas: "10 SMA", spp: 225e3, angkatan: 2026, kelamin: "L", ttl: "Bogor, 08 Jul 2011" },
    { nis: "252604201", nama: "Intan Permatasari", id_jenjang: "J03", kelas: "11 SMA", spp: 225e3, angkatan: 2025, kelamin: "P", ttl: "Sukabumi, 16 Nov 2010" },
    { nis: "242504301", nama: "Gilang Prasetyo", id_jenjang: "J03", kelas: "12 SMA", spp: 225e3, angkatan: 2024, kelamin: "L", ttl: "Bogor, 22 Apr 2009" },
    { nis: "262710101", nama: "Hendra Gunawan", id_jenjang: "J04", kelas: "10 BDR 1", spp: 195e3, angkatan: 2026, kelamin: "L", ttl: "Bogor, 30 Okt 2010" },
    { nis: "252610201", nama: "Laila Nuraini", id_jenjang: "J04", kelas: "11 BDR 2", spp: 195e3, angkatan: 2025, kelamin: "P", ttl: "Bogor, 11 Jan 2010" },
    { nis: "242510301", nama: "Rizky Hidayatullah", id_jenjang: "J04", kelas: "12 BDR 1", spp: 195e3, angkatan: 2024, kelamin: "L", ttl: "Depok, 04 Mei 2009" },
    { nis: "252610401", nama: "Putri Wulandari", id_jenjang: "J05", kelas: "11 AK", spp: 195e3, angkatan: 2025, kelamin: "P", ttl: "Bogor, 25 Agu 2009" },
    { nis: "242510501", nama: "Salsa Amelia", id_jenjang: "J05", kelas: "12 AK", spp: 195e3, angkatan: 2024, kelamin: "P", ttl: "Bogor, 02 Des 2008" },
    { nis: "252610601", nama: "Dewi Anggraini", id_jenjang: "J06", kelas: "11 FAR", spp: 38e4, angkatan: 2025, kelamin: "P", ttl: "Jakarta, 17 Mar 2010" },
    { nis: "242510701", nama: "Farhan Alfarizi", id_jenjang: "J06", kelas: "12 FAR", spp: 38e4, angkatan: 2024, kelamin: "L", ttl: "Bogor, 13 Jul 2009" }
  ];
  for (const s of sampleStudents) {
    const rec = {
      nis: s.nis,
      nama: s.nama,
      id_jenjang: s.id_jenjang,
      kelas: s.kelas,
      spp_nominal: s.spp,
      angkatan: s.angkatan,
      ttl: s.ttl,
      kelamin: s.kelamin,
      created_at: shiftDays(90),
      updated_at: ts,
      deleted_at: null
    };
    db.siswa.push(rec);
    const ks = {
      id: crypto2.randomUUID(),
      nis: s.nis,
      id_tahun: "TH2627",
      nama_kelas: s.kelas,
      tgl_upload: shiftDays(90),
      updated_at: ts,
      deleted_at: null
    };
    db.kelas_siswa.push(ks);
    enqueueSync("siswa", rec.nis, "upsert", rec);
  }
  const months = db.bulan_akademik.slice(0, 6);
  const seededPays = [];
  sampleStudents.forEach((s, idx) => {
    const paidMonths = idx % 3 === 0 ? 6 : idx % 3 === 1 ? 5 : 4;
    const payDate = idx < 5 ? todayStr() : shiftDays(idx % 6 + 1);
    const kode = nextReceiptCode(payDate);
    for (let mIdx = 0; mIdx < paidMonths; mIdx++) {
      const m = months[mIdx];
      const tgl = mIdx >= paidMonths - 2 ? payDate : shiftDays(35 + (6 - mIdx) * 15);
      const id = crypto2.randomUUID();
      const pay = {
        id,
        kode_transaksi: mIdx >= paidMonths - 2 ? kode : `KW-HIST-${s.nis}-${m.id}`,
        id_bayar: `${s.nis}-${m.id}-TH2627`,
        nis: s.nis,
        id_jenjang: s.id_jenjang,
        ket_kelas: s.kelas,
        id_tahun: "TH2627",
        jenis: "SPP",
        id_bulan: m.id,
        nominal: s.spp,
        tanggal: tgl,
        keterangan: `SPP ${m.nama} (TA 2026 - 2027)`,
        user_id: actor.userId,
        updated_at: ts,
        deleted_at: null
      };
      seededPays.push(pay);
      if (tgl === todayStr()) {
        enqueueSync("pembayaran", pay.id, "upsert", pay);
      }
    }
    if (idx % 2 === 0) {
      const id = crypto2.randomUUID();
      const pay = {
        id,
        kode_transaksi: kode,
        id_bayar: `${s.nis}-PS-1`,
        nis: s.nis,
        id_jenjang: s.id_jenjang,
        ket_kelas: s.kelas,
        id_tahun: "TH2627",
        jenis: "PS",
        id_bulan: null,
        nominal: s.id_jenjang === "J06" ? 205e3 : 135e3,
        tanggal: payDate,
        keterangan: "PAS / ASAS Semester 1",
        user_id: actor.userId,
        updated_at: ts,
        deleted_at: null
      };
      seededPays.push(pay);
    }
    if (idx % 4 === 1) {
      const id = crypto2.randomUUID();
      const isPkl = s.id_jenjang === "J04" || s.id_jenjang === "J05" || s.id_jenjang === "J06";
      const jenisCode = isPkl ? "PL" : "UP";
      const pay = {
        id,
        kode_transaksi: kode,
        id_bayar: `${s.nis}-${jenisCode}-1`,
        nis: s.nis,
        id_jenjang: s.id_jenjang,
        ket_kelas: s.kelas,
        id_tahun: "TH2627",
        jenis: jenisCode,
        id_bulan: null,
        nominal: isPkl ? 5e5 : 35e4,
        tanggal: payDate,
        keterangan: isPkl ? "Cicilan Biaya PKL" : "Cicilan DSP / Gedung",
        user_id: actor.userId,
        updated_at: ts,
        deleted_at: null
      };
      seededPays.push(pay);
    }
    if (idx % 5 === 0) {
      const id = crypto2.randomUUID();
      const pay = {
        id,
        kode_transaksi: kode,
        id_bayar: `${s.nis}-RP-1`,
        nis: s.nis,
        id_jenjang: s.id_jenjang,
        ket_kelas: s.kelas,
        id_tahun: "TH2627",
        jenis: "RP",
        id_bulan: null,
        nominal: 57e3,
        tanggal: payDate,
        keterangan: "Sampul & Raport",
        user_id: actor.userId,
        updated_at: ts,
        deleted_at: null
      };
      seededPays.push(pay);
    }
  });
  upsertPembayaranBatch(seededPays);
  const sampleIn = [
    ["KB", 25e4, 1, "Pengembalian sisa dana kegiatan OSIS"],
    ["LL", 65e4, 4, "Sewa kantin periode Desember"],
    ["LL", 3e5, 0, "Donasi operasional perpustakaan"]
  ];
  const seededIn = [];
  for (const [id_jenis, nominal, daysAgo, keterangan] of sampleIn) {
    const entry = {
      id: crypto2.randomUUID(),
      id_jenis,
      nominal,
      tanggal: shiftDays(daysAgo),
      keterangan,
      user_id: actor.userId,
      updated_at: ts,
      deleted_at: null
    };
    seededIn.push(entry);
    if (daysAgo === 0) enqueueSync("pemasukan", entry.id, "upsert", entry);
  }
  upsertKasBatch("pemasukan", seededIn);
  const sampleOut = [
    ["PU", 32e4, 0, "Pembelian kertas HVS & thermal 80mm"],
    ["MP", 45e4, 0, "Honor pengawas tambahan SMP"],
    ["MK", 625e3, 1, "Bahan praktikum lab farmasi"],
    ["PU", 275e3, 2, "Pembayaran listrik & internet kantor"],
    ["KB", 5e5, 3, "Kasbon sementara operasional kegiatan"],
    ["MA", 38e4, 4, "Perawatan proyektor kelas SMA"],
    ["P2", 41e4, 5, "Cetak brosur sosialisasi PPDB"],
    ["MI", 22e4, 6, "Perlengkapan kebersihan unit MI"]
  ];
  const seededOut = [];
  for (const [id_jenis, nominal, daysAgo, keterangan] of sampleOut) {
    const entry = {
      id: crypto2.randomUUID(),
      id_jenis,
      nominal,
      tanggal: shiftDays(daysAgo),
      keterangan,
      user_id: actor.userId,
      updated_at: ts,
      deleted_at: null
    };
    seededOut.push(entry);
    if (daysAgo === 0) enqueueSync("pengeluaran", entry.id, "upsert", entry);
  }
  upsertKasBatch("pengeluaran", seededOut);
  writeAudit(actor, "SEED_DEMO", "sistem", `Memuat ${sampleStudents.length} data siswa contoh & transaksi simulasi.`);
  saveDb();
}
function applyRemoteRecords(bundle) {
  const db = getDb();
  let merged = 0;
  const mergeByKey = (target, incoming, keyFn) => {
    if (!Array.isArray(incoming)) return;
    const indexMap = /* @__PURE__ */ new Map();
    target.forEach((item, idx) => indexMap.set(keyFn(item), idx));
    for (const row of incoming) {
      const k = keyFn(row);
      const existingIdx = indexMap.get(k);
      if (existingIdx === void 0) {
        target.push(row);
        indexMap.set(k, target.length - 1);
        merged++;
      } else {
        const localTime = Date.parse(target[existingIdx].updated_at || "1970-01-01");
        const remoteTime = Date.parse(row.updated_at || "1970-01-01");
        if (remoteTime >= localTime) {
          target[existingIdx] = row;
          merged++;
        }
      }
    }
  };
  if (bundle.school_profile) {
    const localTime = Date.parse(db.school_profile.updated_at || "1970-01-01");
    const remoteTime = Date.parse(bundle.school_profile.updated_at || "1970-01-01");
    if (remoteTime >= localTime) {
      const incoming = bundle.school_profile;
      db.school_profile = {
        ...db.school_profile,
        ...incoming,
        app_name: incoming.app_name?.trim() || db.school_profile.app_name || "KasSekolah",
        kode_sekolah: incoming.kode_sekolah?.trim() || db.school_profile.kode_sekolah || "0000",
        print_settings: incoming.print_settings || db.school_profile.print_settings
      };
      merged++;
    }
  }
  mergeByKey(db.siswa, bundle.siswa, (r) => r.nis);
  mergeByKey(db.kelas_siswa, bundle.kelas_siswa, (r) => r.id);
  if (Array.isArray(bundle.pembayaran) && bundle.pembayaran.length > 0) {
    merged += mergePembayaranBatch(bundle.pembayaran);
  }
  if (Array.isArray(bundle.pemasukan) && bundle.pemasukan.length > 0) {
    merged += mergeKasBatch("pemasukan", bundle.pemasukan);
  }
  if (Array.isArray(bundle.pengeluaran) && bundle.pengeluaran.length > 0) {
    merged += mergeKasBatch("pengeluaran", bundle.pengeluaran);
  }
  const mergeSimple = (target, incoming) => {
    if (!Array.isArray(incoming)) return;
    const map = /* @__PURE__ */ new Map();
    target.forEach((r, i) => map.set(r.id, i));
    for (const row of incoming) {
      const idx = map.get(row.id);
      if (idx === void 0) {
        target.push(row);
        merged++;
      } else {
        target[idx] = row;
      }
    }
  };
  if (Array.isArray(bundle.jenjang)) {
    const jenjangMap = /* @__PURE__ */ new Map();
    db.jenjang.forEach((r, i) => jenjangMap.set(r.id, i));
    for (const row of bundle.jenjang) {
      const idx = jenjangMap.get(row.id);
      if (idx === void 0) {
        db.jenjang.push({
          ...row,
          kode_sekolah: typeof row.kode_sekolah === "string" && row.kode_sekolah.trim() ? row.kode_sekolah.trim() : "0000"
        });
        jenjangMap.set(row.id, db.jenjang.length - 1);
        merged++;
      } else {
        const prev = db.jenjang[idx];
        db.jenjang[idx] = {
          ...prev,
          ...row,
          kode_sekolah: typeof row.kode_sekolah === "string" && row.kode_sekolah.trim() ? row.kode_sekolah.trim() : prev.kode_sekolah || "0000"
        };
      }
    }
  }
  if (!Array.isArray(db.kelas)) db.kelas = [];
  mergeSimple(db.kelas, bundle.kelas);
  mergeSimple(db.tahun_ajaran, bundle.tahun_ajaran);
  mergeSimple(db.jenis_bayar, bundle.jenis_bayar);
  mergeSimple(db.jenis_masuk, bundle.jenis_masuk);
  mergeSimple(db.jenis_keluar, bundle.jenis_keluar);
  saveDb();
  return merged;
}
function getPublicUser(u) {
  return {
    id: u.id,
    username: u.username,
    nama_lengkap: u.nama_lengkap,
    role: u.role,
    nis_link: u.nis_link,
    active: u.active,
    updated_at: u.updated_at
  };
}
function createUserRecord(input) {
  const rec = {
    id: crypto2.randomUUID(),
    username: input.username.trim().toLowerCase(),
    nama_lengkap: input.nama_lengkap.trim(),
    password_hash: hashPassword(input.password),
    role: input.role,
    nis_link: input.nis_link?.trim() || null,
    active: true,
    updated_at: nowIso()
  };
  return rec;
}

// server/syncWorker.ts
var INTERVAL_MS = {
  manual: null,
  "1m": 60 * 1e3,
  "5m": 5 * 60 * 1e3,
  "15m": 15 * 60 * 1e3,
  "30m": 30 * 60 * 1e3,
  "1h": 60 * 60 * 1e3,
  "6h": 6 * 60 * 60 * 1e3,
  "1d": 24 * 60 * 60 * 1e3,
  "3d": 3 * 24 * 60 * 60 * 1e3,
  "7d": 7 * 24 * 60 * 60 * 1e3
};
var timerHandle = null;
var runningSync = false;
var pausedSync = false;
var pausedAccumMs = 0;
var pauseStartedAtMs = 0;
var syncStartedAtMs = 0;
var etaSeconds = null;
var activeSyncMode = null;
var progressDone = 0;
var progressTotal = 0;
var progressMessage = "";
var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function updateEta() {
  if (!runningSync || pausedSync || progressDone < 10 || progressTotal <= progressDone || syncStartedAtMs === 0) {
    if (progressTotal > 0 && progressDone >= progressTotal) {
      etaSeconds = 0;
    } else if (!pausedSync) {
      etaSeconds = null;
    }
    return;
  }
  const activeElapsedSec = (Date.now() - syncStartedAtMs - pausedAccumMs) / 1e3;
  if (activeElapsedSec <= 0.25) return;
  const rate = progressDone / activeElapsedSec;
  if (rate <= 0) return;
  const remaining = progressTotal - progressDone;
  etaSeconds = Math.max(1, Math.round(remaining / rate));
}
async function waitWhilePaused(onBeforePause) {
  if (!pausedSync) return;
  pauseStartedAtMs = Date.now();
  const prevMessage = progressMessage;
  progressMessage = "Sinkronisasi dijeda \u2014 klik Lanjutkan untuk meneruskan...";
  onBeforePause?.();
  while (pausedSync && runningSync) {
    await sleep(250);
  }
  if (pauseStartedAtMs > 0) {
    pausedAccumMs += Date.now() - pauseStartedAtMs;
    pauseStartedAtMs = 0;
  }
  progressMessage = prevMessage;
}
function pauseSync() {
  if (!runningSync) {
    return { ok: false, is_paused: false, message: "Tidak ada proses sinkronisasi yang sedang berjalan." };
  }
  if (activeSyncMode === "pull" || activeSyncMode === "restore") {
    return { ok: false, is_paused: false, message: "Mode tarik/restore satu permintaan tidak dapat dijeda di tengah proses." };
  }
  pausedSync = true;
  progressMessage = "Menjeda proses setelah paket saat ini selesai...";
  return { ok: true, is_paused: true, message: "Sinkronisasi dijeda." };
}
function resumeSync() {
  if (!runningSync) {
    pausedSync = false;
    return { ok: false, is_paused: false, message: "Tidak ada proses sinkronisasi yang sedang dijeda." };
  }
  pausedSync = false;
  progressMessage = "Melanjutkan sinkronisasi...";
  return { ok: true, is_paused: false, message: "Sinkronisasi dilanjutkan." };
}
function startProgress(mode, total, message) {
  runningSync = true;
  pausedSync = false;
  pausedAccumMs = 0;
  pauseStartedAtMs = 0;
  syncStartedAtMs = Date.now();
  etaSeconds = null;
  activeSyncMode = mode;
  progressDone = 0;
  progressTotal = total;
  progressMessage = message;
}
function resetProgress() {
  runningSync = false;
  pausedSync = false;
  pausedAccumMs = 0;
  pauseStartedAtMs = 0;
  syncStartedAtMs = 0;
  etaSeconds = null;
  activeSyncMode = null;
  progressDone = 0;
  progressTotal = 0;
  progressMessage = "";
}
function getSyncStatusPublic() {
  const db = getDb();
  const cfg = db.sync_config;
  const counts = getQueueCounts();
  return {
    endpoint_url: cfg.endpoint_url,
    has_token: Boolean(cfg.api_token || process.env.SYNC_API_TOKEN?.trim()),
    interval_mode: cfg.interval_mode,
    auto_sync_enabled: cfg.auto_sync_enabled,
    offline_simulation: cfg.offline_simulation,
    last_sync_at: cfg.last_sync_at,
    last_pull_at: cfg.last_pull_at,
    last_status: cfg.last_status,
    last_message: cfg.last_message,
    device_id: cfg.device_id,
    pending_count: counts.pending_count,
    failed_count: counts.failed_count,
    synced_count: counts.synced_count,
    is_syncing: runningSync,
    is_paused: runningSync && pausedSync,
    sync_mode: activeSyncMode,
    progress_done: progressDone,
    progress_total: progressTotal,
    progress_message: progressMessage,
    eta_seconds: etaSeconds,
    queue_engine: "sqlite",
    queue_db_dir: getQueueDbDir(),
    queue_db_path: getQueueDbPath(),
    recent_queue: listRecentQueue(50)
  };
}
function getEffectiveToken() {
  const db = getDb();
  return (db.sync_config.api_token || process.env.SYNC_API_TOKEN?.trim() || "").trim();
}
async function runPushSync() {
  if (runningSync) {
    return { ok: false, pushed: 0, failed: 0, message: "Proses sinkronisasi sedang berjalan." };
  }
  const db = getDb();
  const cfg = db.sync_config;
  if (cfg.offline_simulation) {
    cfg.last_status = "offline";
    cfg.last_message = "Mode Offline aktif \u2014 transaksi disimpan aman di antrean SQLite lokal.";
    saveDb();
    return { ok: false, pushed: 0, failed: 0, message: cfg.last_message };
  }
  const counts = getQueueCounts();
  const initialTotal = counts.pending_count + counts.failed_count;
  if (!cfg.endpoint_url) {
    cfg.last_status = "idle";
    cfg.last_message = "URL endpoint PHP aaPanel belum dikonfigurasi.";
    saveDb();
    return { ok: false, pushed: 0, failed: 0, message: cfg.last_message };
  }
  const validated = validateSyncEndpointUrl(cfg.endpoint_url);
  if (!validated.ok) {
    cfg.last_status = "error";
    cfg.last_message = validated.reason;
    saveDb();
    return { ok: false, pushed: 0, failed: initialTotal, message: validated.reason };
  }
  const token = getEffectiveToken();
  if (!token) {
    cfg.last_status = "error";
    cfg.last_message = "Token sinkronisasi belum diisi.";
    saveDb();
    return { ok: false, pushed: 0, failed: initialTotal, message: cfg.last_message };
  }
  if (initialTotal === 0) {
    cfg.last_status = "ok";
    cfg.last_sync_at = (/* @__PURE__ */ new Date()).toISOString();
    cfg.last_message = "Semua data lokal sudah tersinkronisasi.";
    saveDb();
    return { ok: true, pushed: 0, failed: 0, message: cfg.last_message };
  }
  const fetchBatchSize = 500;
  const chunkSize = 150;
  const flushEvery = 1e3;
  startProgress("push", initialTotal, `Mengirim 0 dari ${initialTotal.toLocaleString("id-ID")} antrean...`);
  let pushedCount = 0;
  let dirtySinceFlush = 0;
  let currentChunkIds = [];
  try {
    const pushUrl = new URL(validated.url.toString());
    pushUrl.searchParams.set("action", "push");
    while (true) {
      await waitWhilePaused(() => {
        if (dirtySinceFlush > 0) {
          flushQueueDb();
          saveDb();
          dirtySinceFlush = 0;
        }
      });
      const batch = listPendingOrFailedQueue(fetchBatchSize);
      if (batch.length === 0) break;
      for (let i = 0; i < batch.length; i += chunkSize) {
        await waitWhilePaused(() => {
          if (dirtySinceFlush > 0) {
            flushQueueDb();
            saveDb();
            dirtySinceFlush = 0;
          }
        });
        const chunk = batch.slice(i, i + chunkSize);
        currentChunkIds = chunk.map((q) => q.id);
        const displayDone = Math.min(pushedCount + chunk.length, Math.max(progressTotal, pushedCount + chunk.length));
        if (pushedCount + chunk.length > progressTotal) {
          progressTotal = pushedCount + chunk.length;
        }
        progressMessage = `Mengirim ${displayDone.toLocaleString("id-ID")} dari ${progressTotal.toLocaleString("id-ID")} antrean...`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2e4);
        const res = await fetch(pushUrl.toString(), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "X-Sync-Token": token
          },
          body: JSON.stringify({
            device_id: cfg.device_id,
            sent_at: (/* @__PURE__ */ new Date()).toISOString(),
            items: chunk.map((q) => ({
              id: q.id,
              entity_type: q.entity_type,
              entity_id: q.entity_id,
              operation: q.operation,
              payload: q.payload,
              created_at: q.created_at
            }))
          }),
          signal: controller.signal
        });
        clearTimeout(timeout);
        if (!res.ok) {
          const errText = (await res.text().catch(() => "")).slice(0, 200);
          try {
            markQueueBatchFailed(
              currentChunkIds,
              `HTTP ${res.status}: ${errText || "Server menolak permintaan"}`,
              true
            );
            dirtySinceFlush = 0;
          } catch (writeErr) {
            console.warn("[syncWorker] Gagal menyimpan status failed ke sync_queue:", writeErr);
          }
          const remainingCount = Math.max(currentChunkIds.length, initialTotal - pushedCount);
          cfg.last_status = "error";
          cfg.last_message = `Sinkronisasi gagal (HTTP ${res.status}). Antrean tetap disimpan di SQLite lokal.`;
          saveDb();
          return { ok: false, pushed: pushedCount, failed: remainingCount, message: cfg.last_message };
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        markQueueBatchSynced(currentChunkIds, now, false);
        currentChunkIds = [];
        pushedCount += chunk.length;
        dirtySinceFlush += chunk.length;
        progressDone = pushedCount;
        updateEta();
        cfg.last_sync_at = now;
        if (dirtySinceFlush >= flushEvery) {
          progressMessage = `Menyimpan progres (${pushedCount.toLocaleString("id-ID")} terkirim)...`;
          flushQueueDb();
          saveDb();
          dirtySinceFlush = 0;
        }
      }
    }
    if (dirtySinceFlush > 0) {
      flushQueueDb();
      dirtySinceFlush = 0;
    }
    cfg.last_status = "ok";
    cfg.last_message = `Berhasil mengirim ${pushedCount.toLocaleString("id-ID")} perubahan ke server aaPanel.`;
    saveDb();
    return { ok: true, pushed: pushedCount, failed: 0, message: cfg.last_message };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Koneksi gagal";
    if (currentChunkIds.length > 0) {
      try {
        markQueueBatchFailed(currentChunkIds, msg, false);
        dirtySinceFlush += currentChunkIds.length;
      } catch {
      }
    }
    if (dirtySinceFlush > 0) {
      try {
        flushQueueDb();
        dirtySinceFlush = 0;
      } catch (flushErr) {
        console.warn("[syncWorker] Gagal flush sync_queue saat error:", flushErr);
      }
    }
    const remainingCount = Math.max(1, initialTotal - pushedCount);
    cfg.last_status = "offline";
    cfg.last_message = `Sinkronisasi terhenti (${msg}). Transaksi tetap aman di SQLite lokal.`;
    try {
      saveDb();
    } catch {
    }
    return { ok: false, pushed: pushedCount, failed: remainingCount, message: cfg.last_message };
  } finally {
    if (dirtySinceFlush > 0) {
      try {
        flushQueueDb();
      } catch {
      }
    }
    if (pushedCount >= 200) {
      try {
        compactQueueIfNeeded(32);
      } catch (compactErr) {
        console.warn("[syncWorker] Compact sync_queue dilewati:", compactErr);
      }
    }
    resetProgress();
  }
}
function formatPhpResponseSnippet(rawText) {
  return rawText.replace(/<[^>]*>/g, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#0*39;/gi, "'").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim().slice(0, 260);
}
async function runPullOrRestore(mode) {
  if (runningSync) {
    return { ok: false, merged: 0, message: "Proses sinkronisasi lain sedang berjalan." };
  }
  const db = getDb();
  const cfg = db.sync_config;
  if (cfg.offline_simulation) {
    return { ok: false, merged: 0, message: "Nonaktifkan Mode Offline terlebih dahulu untuk menarik data." };
  }
  const validated = validateSyncEndpointUrl(cfg.endpoint_url);
  if (!validated.ok) {
    return { ok: false, merged: 0, message: validated.reason };
  }
  const token = getEffectiveToken();
  if (!token) {
    return { ok: false, merged: 0, message: "Token sinkronisasi belum diisi." };
  }
  startProgress(
    mode,
    0,
    mode === "restore" ? "Mengunduh seluruh data backup dari server..." : "Mengambil pembaruan terbaru dari server..."
  );
  try {
    const pullUrl = new URL(validated.url.toString());
    pullUrl.searchParams.set("action", mode);
    if (mode === "pull" && cfg.last_pull_at) {
      pullUrl.searchParams.set("since", cfg.last_pull_at);
    }
    const controller = new AbortController();
    const timeoutMs = mode === "restore" ? 12e4 : 45e3;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(pullUrl.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Sync-Token": token
        },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }
    const rawText = await res.text();
    if (!res.ok) {
      let errMsg = "";
      try {
        const errJson = JSON.parse(rawText);
        if (errJson && typeof errJson.error === "string" && errJson.error.trim()) {
          errMsg = errJson.error.trim();
        }
      } catch {
        errMsg = formatPhpResponseSnippet(rawText);
      }
      return {
        ok: false,
        merged: 0,
        message: `Server mengembalikan HTTP ${res.status}${errMsg ? `: ${errMsg}` : "."}`
      };
    }
    if (!rawText.trim()) {
      return {
        ok: false,
        merged: 0,
        message: "Respons server PHP kosong (kemungkinan batas memori atau timeout PHP). Perbarui file api_sync.php di server aaPanel."
      };
    }
    let json;
    try {
      json = JSON.parse(rawText);
    } catch {
      const snippet = formatPhpResponseSnippet(rawText);
      return {
        ok: false,
        merged: 0,
        message: `Respons server PHP bukan JSON valid (kemungkinan error PHP atau versi api_sync.php lama): ${snippet || "Format tidak dikenali"}. Perbarui file api_sync.php di server aaPanel.`
      };
    }
    if (json.ok === false) {
      return {
        ok: false,
        merged: 0,
        message: json.error || "Server PHP gagal memproses permintaan tarik/restore data."
      };
    }
    if (!json.data) {
      return { ok: false, merged: 0, message: "Format respons server PHP tidak valid (field data kosong)." };
    }
    progressMessage = "Menggabungkan data ke database lokal...";
    const merged = applyRemoteRecords(json.data);
    cfg.last_pull_at = json.server_time || (/* @__PURE__ */ new Date()).toISOString();
    cfg.last_status = "ok";
    cfg.last_message = mode === "restore" ? `Restore selesai: ${merged} data dipulihkan dari cloud aaPanel.` : `Tarik pembaruan selesai: ${merged} data digabungkan.`;
    saveDb();
    return { ok: true, merged, message: cfg.last_message };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        merged: 0,
        message: "Waktu tunggu habis (timeout) saat mengunduh data dari server PHP."
      };
    }
    const msg = err instanceof Error ? err.message : "Koneksi gagal";
    return { ok: false, merged: 0, message: `Gagal menghubungi server PHP: ${msg}` };
  } finally {
    resetProgress();
  }
}
async function runFullSnapshotPush() {
  if (runningSync) {
    return { ok: false, pushed: 0, message: "Proses sinkronisasi lain sedang berjalan." };
  }
  const db = getDb();
  const cfg = db.sync_config;
  if (cfg.offline_simulation) {
    return { ok: false, pushed: 0, message: "Mode Offline aktif. Matikan simulasi offline untuk backup penuh." };
  }
  const validated = validateSyncEndpointUrl(cfg.endpoint_url);
  if (!validated.ok) return { ok: false, pushed: 0, message: validated.reason };
  const token = getEffectiveToken();
  if (!token) return { ok: false, pushed: 0, message: "Token sinkronisasi belum diisi." };
  const masterItems = [];
  masterItems.push({ id: `snap-prof`, entity_type: "school_profile", entity_id: "1", operation: "upsert", payload: db.school_profile });
  for (const r of db.jenjang) masterItems.push({ id: `snap-j-${r.id}`, entity_type: "jenjang", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.kelas || []) masterItems.push({ id: `snap-k-${r.id}`, entity_type: "kelas", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.tahun_ajaran) masterItems.push({ id: `snap-t-${r.id}`, entity_type: "tahun_ajaran", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.jenis_bayar) masterItems.push({ id: `snap-jb-${r.id}`, entity_type: "jenis_bayar", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.jenis_masuk) masterItems.push({ id: `snap-jm-${r.id}`, entity_type: "jenis_masuk", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.jenis_keluar) masterItems.push({ id: `snap-jk-${r.id}`, entity_type: "jenis_keluar", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.siswa) masterItems.push({ id: `snap-s-${r.nis}`, entity_type: "siswa", entity_id: r.nis, operation: "upsert", payload: r });
  for (const r of db.kelas_siswa) masterItems.push({ id: `snap-ks-${r.id}`, entity_type: "kelas_siswa", entity_id: r.id, operation: "upsert", payload: r });
  const totalCount = masterItems.length + countPembayaran() + countKas("pemasukan") + countKas("pengeluaran");
  startProgress("snapshot", totalCount, `Menyiapkan backup penuh (${totalCount.toLocaleString("id-ID")} data)...`);
  let pushed = 0;
  try {
    const pushUrl = new URL(validated.url.toString());
    pushUrl.searchParams.set("action", "push");
    const chunkSize = 250;
    const sendChunk = async (chunk) => {
      if (chunk.length === 0) return { ok: true };
      await waitWhilePaused();
      progressMessage = `Mengirim backup ${Math.min(pushed + chunk.length, totalCount).toLocaleString("id-ID")} dari ${totalCount.toLocaleString("id-ID")} data...`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3e4);
      const res = await fetch(pushUrl.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-Sync-Token": token
        },
        body: JSON.stringify({
          device_id: cfg.device_id,
          sent_at: (/* @__PURE__ */ new Date()).toISOString(),
          items: chunk
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (!res.ok) {
        const errText = (await res.text().catch(() => "")).slice(0, 200);
        return {
          ok: false,
          errorMessage: `Backup penuh terhenti pada HTTP ${res.status}${errText ? `: ${errText}` : "."}`
        };
      }
      pushed += chunk.length;
      progressDone = Math.min(pushed, totalCount);
      updateEta();
      return { ok: true };
    };
    for (let i = 0; i < masterItems.length; i += chunkSize) {
      const r = await sendChunk(masterItems.slice(i, i + chunkSize));
      if (!r.ok) return { ok: false, pushed, message: r.errorMessage };
    }
    let abortedMsg = null;
    await forEachPembayaranChunk(chunkSize, async (rows) => {
      if (abortedMsg) return;
      const chunk = rows.map((p) => ({
        id: `snap-p-${p.id}`,
        entity_type: "pembayaran",
        entity_id: p.id,
        operation: "upsert",
        payload: p
      }));
      const r = await sendChunk(chunk);
      if (!r.ok) abortedMsg = r.errorMessage;
    });
    if (abortedMsg) return { ok: false, pushed, message: abortedMsg };
    await forEachKasChunk("pemasukan", chunkSize, async (rows) => {
      if (abortedMsg) return;
      const chunk = rows.map((m) => ({
        id: `snap-in-${m.id}`,
        entity_type: "pemasukan",
        entity_id: m.id,
        operation: "upsert",
        payload: m
      }));
      const r = await sendChunk(chunk);
      if (!r.ok) abortedMsg = r.errorMessage;
    });
    if (abortedMsg) return { ok: false, pushed, message: abortedMsg };
    await forEachKasChunk("pengeluaran", chunkSize, async (rows) => {
      if (abortedMsg) return;
      const chunk = rows.map((k) => ({
        id: `snap-out-${k.id}`,
        entity_type: "pengeluaran",
        entity_id: k.id,
        operation: "upsert",
        payload: k
      }));
      const r = await sendChunk(chunk);
      if (!r.ok) abortedMsg = r.errorMessage;
    });
    if (abortedMsg) return { ok: false, pushed, message: abortedMsg };
    const now = (/* @__PURE__ */ new Date()).toISOString();
    markAllActiveQueueSynced(now);
    cfg.last_sync_at = now;
    cfg.last_status = "ok";
    cfg.last_message = `Backup penuh selesai: ${pushed} record diamankan ke aaPanel.`;
    saveDb();
    return { ok: true, pushed, message: cfg.last_message };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Koneksi gagal";
    return { ok: false, pushed, message: `Backup penuh gagal: ${msg}` };
  } finally {
    resetProgress();
  }
}
var REMOTE_TRUNCATABLE_TABLES = /* @__PURE__ */ new Set([
  "pembayaran",
  "pemasukan",
  "pengeluaran",
  "siswa",
  "kelas_siswa",
  "jenis_bayar",
  "jenis_masuk",
  "jenis_keluar",
  "jenjang",
  "kelas",
  "tahun_ajaran"
]);
async function runRemoteTruncate(tables) {
  const remoteTables = [...new Set(tables)].filter((t) => REMOTE_TRUNCATABLE_TABLES.has(t));
  if (remoteTables.length === 0) {
    return {
      ok: true,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: "Tidak ada tabel server aaPanel yang dipilih (hanya tabel lokal PC)."
    };
  }
  const db = getDb();
  const cfg = db.sync_config;
  if (cfg.offline_simulation) {
    return {
      ok: false,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: "Mode Offline aktif \u2014 database aaPanel belum ikut dikosongkan."
    };
  }
  if (!cfg.endpoint_url) {
    return {
      ok: false,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: "URL endpoint aaPanel belum dikonfigurasi \u2014 hanya database lokal yang dikosongkan."
    };
  }
  const validated = validateSyncEndpointUrl(cfg.endpoint_url);
  if (!validated.ok) {
    return {
      ok: false,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: `${validated.reason} \u2014 database aaPanel belum dikosongkan.`
    };
  }
  const token = getEffectiveToken();
  if (!token) {
    return {
      ok: false,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: "Token sinkronisasi belum diisi \u2014 database aaPanel belum dikosongkan."
    };
  }
  try {
    const truncateUrl = new URL(validated.url.toString());
    truncateUrl.searchParams.set("action", "truncate");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2e4);
    const res = await fetch(truncateUrl.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-Sync-Token": token
      },
      body: JSON.stringify({
        device_id: cfg.device_id,
        requested_at: (/* @__PURE__ */ new Date()).toISOString(),
        tables: remoteTables
      }),
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!res.ok) {
      const errText = (await res.text().catch(() => "")).slice(0, 220);
      const hint = res.status === 400 && /aksi tidak dikenali/i.test(errText) ? " Perbarui file api_sync.php di server aaPanel." : "";
      return {
        ok: false,
        skipped: false,
        total_removed: 0,
        truncated: [],
        message: `Server aaPanel mengembalikan HTTP ${res.status}${errText ? `: ${errText}` : "."}${hint}`
      };
    }
    const json = await res.json();
    if (!json.ok) {
      return {
        ok: false,
        skipped: false,
        total_removed: 0,
        truncated: [],
        message: json.error || "Server aaPanel gagal mengosongkan tabel."
      };
    }
    const truncated = Array.isArray(json.truncated) ? json.truncated : [];
    const totalRemoved = typeof json.total_removed === "number" ? json.total_removed : truncated.reduce((sum, item) => sum + (Number(item.removed) || 0), 0);
    return {
      ok: true,
      skipped: false,
      total_removed: totalRemoved,
      truncated,
      message: `Database aaPanel ikut dikosongkan (${totalRemoved.toLocaleString("id-ID")} baris dari ${truncated.length} tabel).`
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Koneksi gagal";
    return {
      ok: false,
      skipped: false,
      total_removed: 0,
      truncated: [],
      message: `Gagal menghubungi server aaPanel untuk mengosongkan tabel (${msg}).`
    };
  }
}
function restartSyncScheduler() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
  const db = getDb();
  const cfg = db.sync_config;
  if (!cfg.auto_sync_enabled) return;
  const ms = INTERVAL_MS[cfg.interval_mode];
  if (!ms) return;
  timerHandle = setInterval(() => {
    void runPushSync();
  }, ms);
}

// server/routes/authRoutes.ts
import crypto3 from "crypto";
import { Router } from "express";
import { z } from "zod";

// server/http/auth.ts
function isSecureRequest(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "").toLowerCase();
  return req.secure || proto.includes("https");
}
function setSessionCookie(req, res, token) {
  const secure = isSecureRequest(req);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1e3);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${maxAgeSec}`,
    "HttpOnly",
    secure ? "SameSite=None" : "SameSite=Lax",
    ...secure ? ["Secure", "Partitioned"] : []
  ];
  res.setHeader("Set-Cookie", attrs.join("; "));
}
function clearSessionCookie(req, res) {
  const secure = isSecureRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "Max-Age=0",
    "HttpOnly",
    secure ? "SameSite=None" : "SameSite=Lax",
    ...secure ? ["Secure", "Partitioned"] : []
  ];
  res.setHeader("Set-Cookie", attrs.join("; "));
}
function extractRequestToken(req) {
  return parseBearerToken(req.headers.authorization) || parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
}
var STATE_CHANGING_METHODS = /* @__PURE__ */ new Set(["POST", "PUT", "PATCH", "DELETE"]);
function isSameOriginHeader(req) {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== "string") return true;
  const expectedHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
  if (!expectedHost) return true;
  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}
function requireAuth(req, res, next) {
  const bearerToken = parseBearerToken(req.headers.authorization);
  const token = bearerToken || parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
  const sess = getSession(token);
  if (!sess) {
    res.status(401).json({ error: "Sesi tidak valid atau telah berakhir. Silakan masuk kembali." });
    return;
  }
  if (!bearerToken && STATE_CHANGING_METHODS.has(req.method.toUpperCase()) && !isSameOriginHeader(req)) {
    res.status(403).json({ error: "Permintaan lintas origin ditolak." });
    return;
  }
  req.auth = sess;
  next();
}
function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.auth) {
      res.status(401).json({ error: "Silakan masuk terlebih dahulu." });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: "Anda tidak memiliki izin untuk tindakan ini." });
      return;
    }
    next();
  };
}

// server/routes/authRoutes.ts
var router = Router();
var setupSchema = z.object({
  nama_sekolah: z.string().min(3).max(100),
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z.string().min(2).max(60),
  password: z.string().min(6).max(100),
  sqlite_dir: z.string().max(400).optional(),
  load_demo_data: z.boolean().optional()
});
var loginSchema = z.object({
  username: z.string().min(1).max(60),
  password: z.string().min(1).max(120)
});
var changePasswordSchema = z.object({
  old_password: z.string().min(1),
  new_password: z.string().min(6).max(100)
});
router.get("/api/health", (_req, res) => {
  res.json({ ok: true, time: (/* @__PURE__ */ new Date()).toISOString() });
});
router.get("/api/auth/status", (_req, res) => {
  const db = getDb();
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  const hasAdmin = db.users.some((u) => u.role === "superadmin");
  res.json({
    setup_required: !db.setup_claimed && !envPass && !hasAdmin,
    app_name: db.school_profile.app_name || "KasSekolah",
    school_name: db.school_profile.nama_sekolah,
    logo_url: db.school_profile.logo_url || "",
    default_queue_dir: getDefaultQueueDir(),
    has_demo_data: db.siswa.length > 0
  });
});
router.post("/api/auth/setup", async (req, res) => {
  const db = getDb();
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (db.setup_claimed || envPass || db.users.some((u) => u.role === "superadmin")) {
    res.status(409).json({ error: "Setup awal sudah pernah dilakukan." });
    return;
  }
  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data setup tidak valid. Password minimal 6 karakter." });
    return;
  }
  const { nama_sekolah, username, nama_lengkap, password, sqlite_dir, load_demo_data } = parsed.data;
  if (sqlite_dir && sqlite_dir.trim()) {
    const targetDir = sqlite_dir.trim();
    const movedQueue = await reconfigureQueueDbDir(targetDir);
    if (!movedQueue.ok) {
      res.status(400).json({ error: movedQueue.error || "Direktori SQLite tidak valid." });
      return;
    }
    const movedMain = await reconfigureMainDbDir(movedQueue.dir);
    if (!movedMain.ok) {
      res.status(400).json({ error: movedMain.error || "Direktori database utama tidak valid." });
      return;
    }
    db.sync_config.queue_db_dir = movedQueue.dir;
  } else {
    db.sync_config.queue_db_dir = getDefaultQueueDir();
  }
  const adminUser = createUserRecord({
    username,
    nama_lengkap,
    password,
    role: "superadmin"
  });
  db.users.push(adminUser);
  db.school_profile.nama_sekolah = nama_sekolah.trim();
  db.school_profile.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  db.setup_claimed = true;
  const actor = {
    userId: adminUser.id,
    username: adminUser.username,
    namaLengkap: adminUser.nama_lengkap,
    role: adminUser.role
  };
  writeAudit(
    actor,
    "SETUP_AWAL",
    "sistem",
    `Inisialisasi sekolah "${nama_sekolah.trim()}" oleh ${username} (Direktori SQLite: ${db.sync_config.queue_db_dir}).`
  );
  if (load_demo_data) {
    seedSyntheticDemoData(actor);
  } else {
    saveDb();
  }
  const sess = createSession(adminUser);
  setSessionCookie(req, res, sess.token);
  res.json({
    token: sess.token,
    user: getPublicUser(adminUser)
  });
});
router.post("/api/auth/login", (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Username dan password wajib diisi." });
    return;
  }
  const username = parsed.data.username.trim().toLowerCase();
  const password = parsed.data.password;
  const db = getDb();
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass && username === "superadmin") {
    const a = Buffer.from(password);
    const b = Buffer.from(envPass);
    if (a.length === b.length && crypto3.timingSafeEqual(a, b)) {
      let sup = db.users.find((u) => u.username === "superadmin");
      if (!sup) {
        sup = createUserRecord({
          username: "superadmin",
          nama_lengkap: "Super Admin",
          password: envPass,
          role: "superadmin"
        });
        db.users.push(sup);
        db.setup_claimed = true;
        saveDb();
      }
      const sess2 = createSession(sup);
      setSessionCookie(req, res, sess2.token);
      res.json({ token: sess2.token, user: getPublicUser(sup) });
      return;
    }
  }
  const user = db.users.find((u) => u.username === username && u.active);
  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: "Username atau password salah." });
    return;
  }
  const sess = createSession(user);
  setSessionCookie(req, res, sess.token);
  writeAudit(
    { userId: user.id, username: user.username, namaLengkap: user.nama_lengkap, role: user.role },
    "LOGIN",
    "auth",
    `Masuk sebagai ${user.role}`
  );
  saveDb();
  res.json({
    token: sess.token,
    user: getPublicUser(user)
  });
});
router.post("/api/auth/logout", (req, res) => {
  const token = extractRequestToken(req);
  deleteSession(token);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});
router.get("/api/auth/me", requireAuth, (req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth.userId);
  if (!user || !user.active) {
    res.status(401).json({ error: "Akun tidak ditemukan atau nonaktif." });
    return;
  }
  res.json({ user: getPublicUser(user) });
});
router.post("/api/auth/change-password", requireAuth, (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Password baru minimal 6 karakter." });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth.userId);
  if (!user || !verifyPassword(parsed.data.old_password, user.password_hash)) {
    res.status(400).json({ error: "Password lama tidak sesuai." });
    return;
  }
  user.password_hash = hashPassword(parsed.data.new_password);
  user.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  writeAudit(req.auth, "UBAH_PASSWORD", "auth", `User ${user.username} memperbarui password.`);
  saveDb();
  res.json({ ok: true });
});
var authRoutes_default = router;

// server/routes/masterRoutes.ts
import { Router as Router2 } from "express";
import { z as z2 } from "zod";

// src/lib/siswaStatus.ts
var ALUMNI_CLASS_REGEX = /(?:^|[^a-z])(lulus|alumni)(?:$|[^a-z])/i;
var EMPTY_KELAS_FILTER = "__EMPTY__";
function isAlumniKelas(kelas) {
  return ALUMNI_CLASS_REGEX.test(String(kelas || "").trim());
}
function matchesSiswaQuery(siswa, rawQuery) {
  const cleaned = String(rawQuery || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!cleaned) return true;
  const haystack = `${siswa.nis || ""} ${siswa.nama || ""} ${siswa.kelas || ""}`.toLowerCase().replace(/\s+/g, " ");
  const tokens = cleaned.split(" ");
  return tokens.every((tok) => haystack.includes(tok));
}
function cmpNatural(a, b) {
  return a.localeCompare(b, "id", { numeric: true, sensitivity: "base" });
}
function sortKelasItems(items) {
  return [...items].sort((a, b) => {
    const aa = isAlumniKelas(a.nama);
    const ab = isAlumniKelas(b.nama);
    if (aa !== ab) return aa ? 1 : -1;
    const ja = String(a.id_jenjang || "").trim();
    const jb = String(b.id_jenjang || "").trim();
    if (ja && !jb) return -1;
    if (!ja && jb) return 1;
    if (ja !== jb) {
      const jCmp = cmpNatural(ja, jb);
      if (jCmp !== 0) return jCmp;
    }
    const nCmp = cmpNatural(a.nama || "", b.nama || "");
    if (nCmp !== 0) return nCmp;
    return cmpNatural(a.id || "", b.id || "");
  });
}
function buildSortedActiveKelasNames(masterKelas, extraStudents) {
  const inactiveNames = new Set(
    masterKelas.filter((k) => k.is_active === false).map((k) => k.nama.trim()).filter(Boolean)
  );
  const activeNames = new Set(
    masterKelas.filter((k) => k.is_active !== false).map((k) => k.nama.trim()).filter(Boolean)
  );
  const byName = /* @__PURE__ */ new Map();
  const register = (namaRaw, jenjangRaw) => {
    const nama = String(namaRaw || "").trim();
    if (!nama) return;
    if (inactiveNames.has(nama) && !activeNames.has(nama)) return;
    const j = String(jenjangRaw || "").trim();
    const prev = byName.get(nama);
    if (prev === void 0) {
      byName.set(nama, j);
    } else if (!prev && j || prev && j && cmpNatural(j, prev) < 0) {
      byName.set(nama, j);
    }
  };
  for (const k of masterKelas) {
    if (k.is_active !== false) register(k.nama, k.id_jenjang);
  }
  if (extraStudents) {
    for (const s of extraStudents) {
      if (s.kelas && s.kelas.trim()) register(s.kelas, s.id_jenjang);
    }
  }
  return sortKelasItems(
    Array.from(byName.entries()).map(([nama, id_jenjang]) => ({ nama, id_jenjang }))
  ).map((x) => x.nama);
}
var ROMAN_GRADE_MAP = [
  [/^(?:kelas\s+)?xii(?=$|[^a-z])/i, "12"],
  [/^(?:kelas\s+)?xi(?=$|[^a-z])/i, "11"],
  [/^(?:kelas\s+)?x(?=$|[^a-z])/i, "10"],
  [/^(?:kelas\s+)?ix(?=$|[^a-z])/i, "9"],
  [/^(?:kelas\s+)?viii(?=$|[^a-z])/i, "8"],
  [/^(?:kelas\s+)?vii(?=$|[^a-z])/i, "7"],
  [/^(?:kelas\s+)?vi(?=$|[^a-z])/i, "6"],
  [/^(?:kelas\s+)?iv(?=$|[^a-z])/i, "4"],
  [/^(?:kelas\s+)?v(?=$|[^a-z])/i, "5"],
  [/^(?:kelas\s+)?iii(?=$|[^a-z])/i, "3"],
  [/^(?:kelas\s+)?ii(?=$|[^a-z])/i, "2"],
  [/^(?:kelas\s+)?i(?=$|[^a-z])/i, "1"]
];
function extractTingkatKelas(kelas) {
  const clean = String(kelas || "").trim();
  if (!clean || isAlumniKelas(clean)) return "";
  const numMatch = clean.match(/^(?:kelas\s+)?(\d{1,2})(?=$|[^0-9])/i);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n >= 1 && n <= 12) return String(n);
  }
  for (const [re, val] of ROMAN_GRADE_MAP) {
    if (re.test(clean)) return val;
  }
  return "";
}
function buildTaCode4(ta) {
  const label = String(ta?.label || "").trim();
  const labelMatch = label.match(/(\d{4})\D+(\d{4})/);
  if (labelMatch) {
    return `${labelMatch[1].slice(-2)}${labelMatch[2].slice(-2)}`;
  }
  const id = String(ta?.id || "").trim();
  const idDigits = id.replace(/\D/g, "");
  if (idDigits.length === 4) return idDigits;
  if (idDigits.length === 8) return `${idDigits.slice(2, 4)}${idDigits.slice(6, 8)}`;
  const nowYear = (/* @__PURE__ */ new Date()).getFullYear();
  return `${String(nowYear).slice(-2)}${String(nowYear + 1).slice(-2)}`;
}
var DEFAULT_KODE_SEKOLAH = "0000";
function normalizeKodeSekolah(raw) {
  const cleaned = String(raw || "").replace(/[^a-zA-Z0-9]/g, "").trim().slice(0, 12);
  return cleaned || DEFAULT_KODE_SEKOLAH;
}

// server/routes/masterRoutes.ts
var router2 = Router2();
var MASTER_TYPES = ["jenjang", "kelas", "tahun_ajaran", "jenis_bayar", "jenis_masuk", "jenis_keluar"];
var profileSchema = z2.object({
  app_name: z2.string().trim().min(2).max(50).optional(),
  kode_sekolah: z2.string().trim().max(12).regex(/^[a-zA-Z0-9]*$/).optional(),
  nama_sekolah: z2.string().min(2).max(100),
  alamat_singkat: z2.string().max(160),
  telepon: z2.string().max(40),
  header_kop: z2.string().max(120),
  footer_kwitansi: z2.string().max(160),
  logo_url: z2.string().max(75e4).optional()
});
var printSettingsSchema = z2.object({
  thermal: z2.object({
    paper_width_mm: z2.number().min(48).max(110),
    content_width_mm: z2.number().min(40).max(106),
    margin_top_mm: z2.number().min(0).max(30),
    margin_right_mm: z2.number().min(0).max(30),
    margin_bottom_mm: z2.number().min(0).max(30),
    margin_left_mm: z2.number().min(0).max(30),
    font_size_px: z2.number().min(8).max(18),
    show_logo: z2.boolean(),
    show_footer: z2.boolean()
  }),
  a4: z2.object({
    paper_size: z2.enum(["A4", "F4", "Letter"]),
    orientation: z2.enum(["portrait", "landscape"]),
    margin_top_mm: z2.number().min(0).max(50),
    margin_right_mm: z2.number().min(0).max(50),
    margin_bottom_mm: z2.number().min(0).max(50),
    margin_left_mm: z2.number().min(0).max(50),
    font_size_px: z2.number().min(8).max(16),
    show_logo: z2.boolean(),
    show_kop: z2.boolean()
  })
});
var simpleMasterSchema = z2.object({
  id: z2.string().min(1).max(12).regex(/^[a-zA-Z0-9_-]+$/),
  nama: z2.string().min(1).max(80),
  nominal_default: z2.number().int().min(0).optional(),
  ket: z2.string().max(120).optional(),
  is_spp: z2.boolean().optional()
});
function isSafeLogoUrl(url) {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  return trimmed.startsWith("/src/assets/") || trimmed.startsWith("data:image/png;base64,") || trimmed.startsWith("data:image/jpeg;base64,") || trimmed.startsWith("data:image/webp;base64,");
}
router2.get("/api/master", requireAuth, (_req, res) => {
  const db = getDb();
  res.json({
    profile: db.school_profile,
    jenjang: db.jenjang,
    kelas: [...db.kelas || []].sort((a, b) => a.nama.localeCompare(b.nama)),
    tahun_ajaran: db.tahun_ajaran,
    bulan_akademik: db.bulan_akademik,
    jenis_bayar: db.jenis_bayar,
    jenis_masuk: db.jenis_masuk,
    jenis_keluar: db.jenis_keluar
  });
});
router2.put("/api/master/profile", requireAuth, requireRoles("superadmin"), (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data profil sekolah tidak valid (nama aplikasi 2\u201350 karakter, logo maks. ~500KB)." });
    return;
  }
  if (!isSafeLogoUrl(parsed.data.logo_url)) {
    res.status(400).json({ error: "Format logo harus berupa PNG, JPG, atau WebP." });
    return;
  }
  const db = getDb();
  db.school_profile = {
    ...db.school_profile,
    ...parsed.data,
    app_name: parsed.data.app_name?.trim() || db.school_profile.app_name || "KasSekolah",
    kode_sekolah: parsed.data.kode_sekolah !== void 0 ? normalizeKodeSekolah(parsed.data.kode_sekolah) : normalizeKodeSekolah(db.school_profile.kode_sekolah),
    logo_url: parsed.data.logo_url !== void 0 ? parsed.data.logo_url.trim() : db.school_profile.logo_url,
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
  enqueueSync("school_profile", "1", "upsert", db.school_profile);
  writeAudit(req.auth, "UPDATE", "profil", "Memperbarui nama aplikasi, profil, logo, & kop kwitansi sekolah.");
  saveDb();
  res.json(db.school_profile);
});
router2.put("/api/master/print-settings", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const parsed = printSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Pengaturan cetak tidak valid. Periksa batas ukuran kertas, margin, dan font." });
    return;
  }
  const db = getDb();
  const nextSettings = {
    thermal: {
      ...DEFAULT_PRINT_SETTINGS.thermal,
      ...parsed.data.thermal,
      content_width_mm: Math.min(parsed.data.thermal.content_width_mm, parsed.data.thermal.paper_width_mm)
    },
    a4: {
      ...DEFAULT_PRINT_SETTINGS.a4,
      ...parsed.data.a4
    }
  };
  db.school_profile.print_settings = nextSettings;
  db.school_profile.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  enqueueSync("school_profile", "1", "upsert", db.school_profile);
  writeAudit(
    req.auth,
    "UPDATE",
    "pengaturan_cetak",
    `Memperbarui pengaturan cetak Thermal (${nextSettings.thermal.paper_width_mm}mm) & ${nextSettings.a4.paper_size} (${nextSettings.a4.orientation}).`
  );
  saveDb();
  res.json(nextSettings);
});
router2.post("/api/master/:type", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const type = req.params.type;
  const db = getDb();
  if (type === "jenjang") {
    const parsed = z2.object({
      id: z2.string().min(2).max(10),
      nama: z2.string().min(1).max(60),
      kode_sekolah: z2.string().trim().max(12).regex(/^[a-zA-Z0-9]*$/).optional(),
      is_active: z2.boolean().optional()
    }).safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Data jenjang tidak valid." });
    const id = parsed.data.id.trim().toUpperCase();
    const idx = db.jenjang.findIndex((j) => j.id === id);
    const existingActive = idx >= 0 ? db.jenjang[idx].is_active !== false : true;
    const existingKode = idx >= 0 ? normalizeKodeSekolah(db.jenjang[idx].kode_sekolah) : "0000";
    const rec = {
      id,
      nama: parsed.data.nama.trim(),
      kode_sekolah: parsed.data.kode_sekolah !== void 0 ? normalizeKodeSekolah(parsed.data.kode_sekolah) : existingKode,
      is_active: parsed.data.is_active !== void 0 ? parsed.data.is_active : existingActive
    };
    if (idx >= 0) db.jenjang[idx] = rec;
    else db.jenjang.push(rec);
    enqueueSync("jenjang", rec.id, "upsert", rec);
    writeAudit(
      req.auth,
      idx >= 0 ? "UPDATE" : "CREATE",
      "jenjang",
      `${rec.id} - ${rec.nama} (Kode Sekolah: ${rec.kode_sekolah}, ${rec.is_active ? "Aktif" : "Nonaktif"})`
    );
    saveDb();
    return void res.json(rec);
  }
  if (type === "kelas") {
    const parsed = z2.object({
      id: z2.string().max(30).optional(),
      nama: z2.string().trim().min(1).max(40),
      id_jenjang: z2.string().max(12).optional(),
      is_active: z2.boolean().optional()
    }).safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Data kelas tidak valid." });
    if (!Array.isArray(db.kelas)) db.kelas = [];
    const namaClean = parsed.data.nama.trim();
    const rawId = parsed.data.id?.trim().toUpperCase() || "";
    const existingById = rawId ? db.kelas.find((k) => k.id === rawId) : void 0;
    const dupByName = db.kelas.find(
      (k) => k.nama.trim().toLowerCase() === namaClean.toLowerCase() && k.id !== (existingById?.id || "")
    );
    if (dupByName) {
      return void res.status(409).json({ error: `Nama kelas "${namaClean}" sudah ada.` });
    }
    let id = existingById?.id || rawId || buildKelasId(namaClean);
    if (!existingById && db.kelas.some((k) => k.id === id)) {
      let seq = 2;
      const base = id.slice(0, 16);
      while (db.kelas.some((k) => k.id === `${base}-${seq}`)) seq++;
      id = `${base}-${seq}`;
    }
    const rec = {
      id,
      nama: namaClean,
      id_jenjang: parsed.data.id_jenjang?.trim().toUpperCase() || "",
      is_active: parsed.data.is_active !== void 0 ? parsed.data.is_active : existingById ? existingById.is_active !== false : true
    };
    const idx = db.kelas.findIndex((k) => k.id === rec.id);
    if (idx >= 0) db.kelas[idx] = rec;
    else db.kelas.push(rec);
    enqueueSync("kelas", rec.id, "upsert", rec);
    writeAudit(
      req.auth,
      idx >= 0 ? "UPDATE" : "CREATE",
      "kelas",
      `${rec.id} - ${rec.nama}${rec.id_jenjang ? ` (${rec.id_jenjang})` : ""}`
    );
    saveDb();
    return void res.json(rec);
  }
  if (type === "tahun_ajaran") {
    const parsed = z2.object({ id: z2.string().min(3).max(12), label: z2.string().min(4).max(30), is_active: z2.boolean().optional() }).safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Data tahun ajaran tidak valid." });
    const hasAnyActive = db.tahun_ajaran.some((t) => t.is_active && t.id !== parsed.data.id.trim().toUpperCase());
    const rec = {
      id: parsed.data.id.trim().toUpperCase(),
      label: parsed.data.label.trim(),
      is_active: parsed.data.is_active !== void 0 ? Boolean(parsed.data.is_active) : !hasAnyActive
    };
    if (!rec.is_active && !hasAnyActive) {
      rec.is_active = true;
    }
    if (rec.is_active) {
      db.tahun_ajaran.forEach((t) => {
        if (t.id !== rec.id) {
          t.is_active = false;
          enqueueSync("tahun_ajaran", t.id, "upsert", t);
        }
      });
    }
    const idx = db.tahun_ajaran.findIndex((t) => t.id === rec.id);
    if (idx >= 0) db.tahun_ajaran[idx] = rec;
    else db.tahun_ajaran.push(rec);
    enqueueSync("tahun_ajaran", rec.id, "upsert", rec);
    writeAudit(req.auth, idx >= 0 ? "UPDATE" : "CREATE", "tahun_ajaran", `${rec.id} - ${rec.label}${rec.is_active ? " (Aktif)" : ""}`);
    saveDb();
    return void res.json(rec);
  }
  if (type === "jenis_bayar" || type === "jenis_masuk" || type === "jenis_keluar") {
    const parsed = simpleMasterSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Data master keuangan tidak valid." });
    const normalizedId = type === "jenis_bayar" && parsed.data.id.toUpperCase() === "SP" ? "SPP" : parsed.data.id.trim().toUpperCase();
    const rec = {
      id: normalizedId,
      nama: parsed.data.nama.trim(),
      nominal_default: parsed.data.nominal_default ?? 0,
      ket: parsed.data.ket?.trim() || "",
      ...type === "jenis_bayar" ? { is_spp: normalizedId === "SPP" || Boolean(parsed.data.is_spp) } : {}
    };
    const arr = db[type];
    const idx = arr.findIndex((x) => x.id === rec.id);
    if (idx >= 0) arr[idx] = rec;
    else arr.push(rec);
    enqueueSync(type, rec.id, "upsert", rec);
    writeAudit(req.auth, idx >= 0 ? "UPDATE" : "CREATE", type, `${rec.id} - ${rec.nama}`);
    saveDb();
    return void res.json(rec);
  }
  res.status(404).json({ error: "Jenis master tidak dikenali." });
});
router2.patch("/api/master/jenjang/:id/toggle", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = db.jenjang.find((j) => j.id === id);
  if (!target) {
    res.status(404).json({ error: "Jenjang tidak ditemukan." });
    return;
  }
  const parsed = z2.object({ is_active: z2.boolean().optional() }).safeParse(req.body || {});
  const nextState = parsed.success && parsed.data.is_active !== void 0 ? parsed.data.is_active : target.is_active === false;
  target.is_active = nextState;
  enqueueSync("jenjang", target.id, "upsert", target);
  writeAudit(
    req.auth,
    "TOGGLE_STATUS",
    "jenjang",
    `Mengubah status jenjang ${target.id} (${target.nama}) menjadi ${nextState ? "Aktif" : "Nonaktif"}.`
  );
  saveDb();
  res.json(target);
});
router2.patch("/api/master/kelas/:id/toggle", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = (db.kelas || []).find((k) => k.id.toUpperCase() === id);
  if (!target) {
    res.status(404).json({ error: "Kelas tidak ditemukan." });
    return;
  }
  const parsed = z2.object({ is_active: z2.boolean().optional() }).safeParse(req.body || {});
  const nextState = parsed.success && parsed.data.is_active !== void 0 ? parsed.data.is_active : target.is_active === false;
  target.is_active = nextState;
  enqueueSync("kelas", target.id, "upsert", target);
  writeAudit(
    req.auth,
    "TOGGLE_STATUS",
    "kelas",
    `Mengubah status kelas ${target.nama} menjadi ${nextState ? "Aktif" : "Nonaktif"}.`
  );
  saveDb();
  res.json(target);
});
router2.patch("/api/master/tahun_ajaran/:id/activate", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = db.tahun_ajaran.find((t) => t.id.toUpperCase() === id);
  if (!target) {
    res.status(404).json({ error: "Tahun ajaran tidak ditemukan." });
    return;
  }
  db.tahun_ajaran.forEach((t) => {
    const nextActive = t.id === target.id;
    if (t.is_active !== nextActive) {
      t.is_active = nextActive;
      enqueueSync("tahun_ajaran", t.id, "upsert", t);
    }
  });
  writeAudit(
    req.auth,
    "ACTIVATE_TA",
    "tahun_ajaran",
    `Menjadikan ${target.id} (${target.label}) sebagai Tahun Ajaran Aktif (default transaksi).`
  );
  saveDb();
  res.json(target);
});
router2.delete("/api/master/:type/:id", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const { type, id } = req.params;
  const db = getDb();
  if (type === "jenis_bayar" && id === "SPP") {
    res.status(400).json({ error: "Kode SPP adalah pos utama dan tidak boleh dihapus." });
    return;
  }
  if (type === "tahun_ajaran") {
    const target = db.tahun_ajaran.find((t) => t.id === id);
    if (target?.is_active) {
      res.status(400).json({ error: "Tahun ajaran aktif tidak boleh dihapus. Aktifkan tahun ajaran lain terlebih dahulu." });
      return;
    }
  }
  if (!MASTER_TYPES.includes(type)) {
    res.status(404).json({ error: "Jenis master tidak dikenali." });
    return;
  }
  const key = type;
  const arr = db[key];
  const idx = arr.findIndex((x) => x.id === id);
  if (idx < 0) {
    res.status(404).json({ error: "Data tidak ditemukan." });
    return;
  }
  arr.splice(idx, 1);
  enqueueSync(key, id, "delete", { id });
  writeAudit(req.auth, "DELETE", type, `Menghapus kode ${id}`);
  saveDb();
  res.json({ ok: true });
});
router2.post("/api/master/:type/batch-delete", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const type = req.params.type;
  if (!MASTER_TYPES.includes(type)) {
    res.status(404).json({ error: "Jenis master tidak dikenali." });
    return;
  }
  const parsed = z2.object({ ids: z2.array(z2.string().min(1)).min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Pilih minimal 1 data master untuk dihapus." });
    return;
  }
  const db = getDb();
  const key = type;
  const arr = db[key];
  const targetSet = new Set(parsed.data.ids.map((x) => x.trim()));
  let deleted = 0;
  let skipped = 0;
  const kept = [];
  for (const item of arr) {
    if (!targetSet.has(item.id)) {
      kept.push(item);
      continue;
    }
    if (type === "jenis_bayar" && item.id === "SPP" || type === "tahun_ajaran" && item.is_active) {
      kept.push(item);
      skipped++;
      continue;
    }
    enqueueSync(key, item.id, "delete", { id: item.id });
    deleted++;
  }
  if (deleted > 0) {
    db[key] = kept;
    writeAudit(
      req.auth,
      "BATCH_DELETE",
      type,
      `Menghapus ${deleted} data master${skipped > 0 ? ` (${skipped} dilewati karena dilindungi)` : ""}.`
    );
    saveDb();
  }
  res.json({ ok: true, deleted, skipped });
});
router2.post("/api/master/:type/batch-toggle", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const type = req.params.type;
  if (type !== "jenjang" && type !== "kelas") {
    res.status(400).json({ error: "Status aktif massal hanya tersedia untuk Jenjang dan Kelas." });
    return;
  }
  const parsed = z2.object({
    ids: z2.array(z2.string().min(1)).min(1),
    is_active: z2.boolean()
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Parameter batch toggle tidak valid." });
    return;
  }
  const db = getDb();
  const targetSet = new Set(parsed.data.ids.map((x) => x.trim().toUpperCase()));
  const list = type === "jenjang" ? db.jenjang : db.kelas || [];
  let updated = 0;
  for (const item of list) {
    if (!targetSet.has(item.id.toUpperCase())) continue;
    item.is_active = parsed.data.is_active;
    enqueueSync(type, item.id, "upsert", item);
    updated++;
  }
  if (updated > 0) {
    writeAudit(
      req.auth,
      "BATCH_TOGGLE",
      type,
      `Mengubah status ${updated} ${type} menjadi ${parsed.data.is_active ? "Aktif" : "Nonaktif"}.`
    );
    saveDb();
  }
  res.json({ ok: true, updated });
});
var masterRoutes_default = router2;

// server/routes/usersAuditRoutes.ts
import { Router as Router3 } from "express";
import { z as z3 } from "zod";
var router3 = Router3();
var createUserSchema = z3.object({
  username: z3.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z3.string().min(2).max(60),
  password: z3.string().min(6).max(100),
  role: z3.enum(["superadmin", "admin", "bendahara", "kepsek", "ttusaha", "siswa"]),
  nis_link: z3.string().max(30).nullable().optional()
});
var updateUserSchema = z3.object({
  username: z3.string().trim().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z3.string().trim().min(2).max(60),
  password: z3.string().max(100).optional(),
  role: z3.enum(["superadmin", "admin", "bendahara", "kepsek", "ttusaha", "siswa"]),
  nis_link: z3.string().max(30).nullable().optional()
});
router3.get("/api/users", requireAuth, requireRoles("superadmin", "admin"), (_req, res) => {
  const db = getDb();
  res.json(db.users.map(getPublicUser));
});
router3.post("/api/users", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data pengguna tidak valid (password minimal 6 karakter)." });
    return;
  }
  if (parsed.data.role === "superadmin" && req.auth.role !== "superadmin") {
    res.status(403).json({ error: "Hanya Super Admin yang dapat membuat akun Super Admin." });
    return;
  }
  const db = getDb();
  const uname = parsed.data.username.trim().toLowerCase();
  if (db.users.some((u) => u.username === uname)) {
    res.status(409).json({ error: "Username sudah digunakan." });
    return;
  }
  const rec = createUserRecord(parsed.data);
  db.users.push(rec);
  writeAudit(req.auth, "CREATE", "user", `Menambahkan user ${rec.username} (${rec.role}).`);
  saveDb();
  res.status(201).json(getPublicUser(rec));
});
router3.put("/api/users/:id", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const id = req.params.id;
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data pengguna tidak valid (username min 3 karakter tanpa spasi, nama min 2 karakter)." });
    return;
  }
  const nextPassword = parsed.data.password ? parsed.data.password : "";
  if (nextPassword !== "" && nextPassword.length < 6) {
    res.status(400).json({ error: "Password baru minimal 6 karakter." });
    return;
  }
  const db = getDb();
  const target = db.users.find((u) => u.id === id);
  if (!target) {
    res.status(404).json({ error: "Pengguna tidak ditemukan." });
    return;
  }
  if (target.role === "superadmin" && req.auth.role !== "superadmin") {
    res.status(403).json({ error: "Hanya Super Admin yang dapat mengubah akun Super Admin." });
    return;
  }
  if (parsed.data.role === "superadmin" && req.auth.role !== "superadmin") {
    res.status(403).json({ error: "Hanya Super Admin yang dapat menetapkan role Super Admin." });
    return;
  }
  if (target.id === req.auth.userId && parsed.data.role !== target.role) {
    res.status(400).json({ error: "Tidak dapat mengubah role akun yang sedang digunakan." });
    return;
  }
  const nextUsername = parsed.data.username.trim().toLowerCase();
  if (db.users.some((u) => u.id !== id && u.username === nextUsername)) {
    res.status(409).json({ error: "Username sudah digunakan akun lain." });
    return;
  }
  const nextNisLink = parsed.data.role === "siswa" ? (parsed.data.nis_link || "").trim() : "";
  if (parsed.data.role === "siswa" && !nextNisLink) {
    res.status(400).json({ error: "NIS Siswa wajib diisi untuk akun role Siswa." });
    return;
  }
  const prevUsername = target.username;
  const prevRole = target.role;
  const passwordChanged = nextPassword !== "";
  const roleChanged = parsed.data.role !== prevRole;
  target.username = nextUsername;
  target.nama_lengkap = parsed.data.nama_lengkap.trim();
  target.role = parsed.data.role;
  target.nis_link = parsed.data.role === "siswa" ? nextNisLink : null;
  if (passwordChanged) {
    target.password_hash = hashPassword(nextPassword);
  }
  target.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  if (target.id !== req.auth.userId && (passwordChanged || roleChanged)) {
    deleteSessionsForUser(target.id);
  } else {
    updateSessionsForUser(target.id, {
      username: target.username,
      namaLengkap: target.nama_lengkap,
      role: target.role,
      nisLink: target.nis_link
    });
  }
  const details = [
    `Mengubah user ${prevUsername}${prevUsername !== target.username ? ` \u2192 ${target.username}` : ""}`,
    `(${target.nama_lengkap}, role: ${target.role}${passwordChanged ? ", password direset" : ""}).`
  ].join(" ");
  writeAudit(req.auth, "UPDATE", "user", details);
  saveDb();
  res.json(getPublicUser(target));
});
router3.delete("/api/users/:id", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const id = req.params.id;
  if (id === req.auth.userId) {
    res.status(400).json({ error: "Tidak dapat menghapus akun yang sedang aktif." });
    return;
  }
  const db = getDb();
  const idx = db.users.findIndex((u) => u.id === id);
  if (idx < 0) {
    res.status(404).json({ error: "Pengguna tidak ditemukan." });
    return;
  }
  const target = db.users[idx];
  if (target.role === "superadmin" && req.auth.role !== "superadmin") {
    res.status(403).json({ error: "Hanya Super Admin yang dapat menghapus akun Super Admin." });
    return;
  }
  db.users.splice(idx, 1);
  deleteSessionsForUser(id);
  writeAudit(req.auth, "DELETE", "user", `Menghapus user ${target.username}.`);
  saveDb();
  res.json({ ok: true });
});
router3.get("/api/audit", requireAuth, requireRoles("superadmin", "admin", "kepsek"), (req, res) => {
  const start = String(req.query.start || "") || void 0;
  const end = String(req.query.end || "") || void 0;
  res.json(listAuditLogs({ start, end, limit: 1e3 }));
});
router3.delete("/api/audit/prune", requireAuth, requireRoles("superadmin"), (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 90, 7), 730);
  const cutoffIso = new Date(Date.now() - days * 86400 * 1e3).toISOString();
  const removed = pruneAuditLogsBefore(cutoffIso);
  writeAudit(
    req.auth,
    "PRUNE_AUDIT",
    "audit_logs",
    `Membersihkan ${removed} log audit yang lebih lama dari ${days} hari.`
  );
  res.json({ ok: true, removed, remaining: countAuditLogs() });
});
var usersAuditRoutes_default = router3;

// server/routes/siswaRoutes.ts
import crypto4 from "crypto";
import { Router as Router4 } from "express";
import { z as z4 } from "zod";
import writeXlsxFile from "write-excel-file/node";
import { insertElementMarkupAccordingToOrderOfSiblings } from "write-excel-file/utility";

// server/http/receipts.ts
var XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
function xlsHeader(labels) {
  return labels.map((v) => ({
    value: v,
    type: String,
    fontWeight: "bold",
    backgroundColor: "#E0E7FF"
  }));
}
function parseTahunAjaranRank(ta) {
  const idDigits = ta.id.match(/\d{4}/);
  if (idDigits) return Number(idDigits[0]);
  const labelYear = ta.label.match(/(20\d{2})/);
  if (labelYear) {
    const start = Number(labelYear[1]) % 100;
    return start * 100 + (start + 1) % 100;
  }
  return 0;
}
function getServerTodayYmd() {
  const d = /* @__PURE__ */ new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function canRoleVoidDate(role, tanggal) {
  if (role === "superadmin" || role === "admin") return true;
  if (role === "bendahara") {
    return tanggal.slice(0, 10) === getServerTodayYmd();
  }
  return false;
}
function enrichPembayaran(rows) {
  const db = getDb();
  const siswaMap = new Map(db.siswa.map((s) => [s.nis, s.nama]));
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));
  return rows.map((r) => ({
    ...r,
    siswa_nama: siswaMap.get(r.nis) || r.nis,
    jenis_nama: jenisMap.get(r.jenis) || r.jenis,
    bulan_nama: r.id_bulan ? bulanMap.get(r.id_bulan) || r.id_bulan : void 0,
    user_nama: userMap.get(r.user_id) || "Petugas"
  }));
}
function formatReceiptCode(rawKode, fallbackTanggal) {
  const clean = String(rawKode || "").trim();
  const fallbackYmd = String(fallbackTanggal || "").slice(0, 10).replace(/-/g, "");
  const alreadyFullTr = /^TR(\d{8})(\d+)$/i.exec(clean);
  if (alreadyFullTr) {
    return `TR${alreadyFullTr[1]}${alreadyFullTr[2].padStart(4, "0")}`;
  }
  const kwDash = /^KW-(\d{8})-(\d+)$/i.exec(clean);
  if (kwDash) {
    return `TR${kwDash[1]}${kwDash[2].padStart(4, "0")}`;
  }
  const shortTr = /^TR(\d+)$/i.exec(clean);
  if (shortTr) {
    return `TR${fallbackYmd}${shortTr[1].padStart(4, "0")}`;
  }
  const trailingDigits = /(\d+)$/.exec(clean);
  if (trailingDigits) {
    return `TR${fallbackYmd}${trailingDigits[1].slice(-4).padStart(4, "0")}`;
  }
  return `TR${fallbackYmd}0001`;
}
function deriveSemester(rows, bulanUrutanMap) {
  const first = rows[0];
  if (rows.length === 1 && first.id_bulan) {
    const urutan = bulanUrutanMap.get(first.id_bulan);
    if (urutan !== void 0) {
      return urutan <= 6 ? "Ganjil" : "Genap";
    }
  }
  const monthPart = Number(String(first.tanggal || "").slice(5, 7));
  if (Number.isFinite(monthPart) && monthPart >= 1 && monthPart <= 12) {
    return monthPart >= 7 ? "Ganjil" : "Genap";
  }
  return "Ganjil";
}
function buildReceiptFromRows(rows, kodeOverride) {
  if (rows.length === 0) return null;
  const db = getDb();
  const first = rows[0];
  const siswa = db.siswa.find((s) => s.nis === first.nis);
  const jenjang = db.jenjang.find((j) => j.id === first.id_jenjang);
  const tahun = db.tahun_ajaran.find((t) => t.id === first.id_tahun);
  const user = db.users.find((u) => u.id === first.user_id);
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const bulanUrutanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.urutan]));
  const tahunMap = new Map(db.tahun_ajaran.map((t) => [t.id, t.label]));
  const getTaLabel = (idTahun) => tahunMap.get(idTahun) || idTahun;
  const getItemSemester = (r) => {
    if (r.id_bulan) {
      const urutan = bulanUrutanMap.get(r.id_bulan);
      if (urutan !== void 0) return urutan <= 6 ? "Ganjil" : "Genap";
    }
    const monthPart = Number(String(r.tanggal || "").slice(5, 7));
    if (Number.isFinite(monthPart) && monthPart >= 1 && monthPart <= 12) {
      return monthPart >= 7 ? "Ganjil" : "Genap";
    }
    return "Ganjil";
  };
  const sortedRows = [...rows].sort((a, b) => {
    const taCmp = getTaLabel(a.id_tahun).localeCompare(getTaLabel(b.id_tahun), "id", { numeric: true });
    if (taCmp !== 0) return taCmp;
    const aIsSpp = a.jenis === "SPP" && Boolean(a.id_bulan);
    const bIsSpp = b.jenis === "SPP" && Boolean(b.id_bulan);
    if (aIsSpp && bIsSpp) {
      const aOrd = bulanUrutanMap.get(a.id_bulan) ?? 999;
      const bOrd = bulanUrutanMap.get(b.id_bulan) ?? 999;
      if (aOrd !== bOrd) return aOrd - bOrd;
      const aIsPartial = /bayar sebagian|sebagian|cicil/i.test(a.keterangan || "");
      const bIsPartial = /bayar sebagian|sebagian|cicil/i.test(b.keterangan || "");
      if (aIsPartial !== bIsPartial) return aIsPartial ? -1 : 1;
      const updCmp2 = (a.updated_at || "").localeCompare(b.updated_at || "");
      if (updCmp2 !== 0) return updCmp2;
      return a.id.localeCompare(b.id);
    }
    if (aIsSpp !== bIsSpp) return aIsSpp ? -1 : 1;
    const updCmp = (a.updated_at || "").localeCompare(b.updated_at || "");
    if (updCmp !== 0) return updCmp;
    return a.id.localeCompare(b.id);
  });
  const items = sortedRows.map((r) => ({
    label: r.jenis === "SPP" && r.id_bulan ? `SPP ${bulanMap.get(r.id_bulan) || r.id_bulan}` : jenisMap.get(r.jenis) || r.jenis,
    keterangan: r.keterangan || "",
    nominal: r.nominal,
    is_spp: r.jenis === "SPP" && Boolean(r.id_bulan),
    tahun_ajaran: getTaLabel(r.id_tahun),
    semester: getItemSemester(r)
  }));
  const primaryTaId = sortedRows[0]?.id_tahun || first.id_tahun;
  const primaryTahun = db.tahun_ajaran.find((t) => t.id === primaryTaId) || tahun;
  const latestRow = rows[rows.length - 1] || first;
  const latestJenjang = db.jenjang.find((j) => j.id === latestRow.id_jenjang) || jenjang;
  return {
    kode_transaksi: formatReceiptCode(kodeOverride || latestRow.kode_transaksi, latestRow.tanggal),
    tanggal: latestRow.tanggal,
    kasir: user?.nama_lengkap || "Petugas",
    nis: first.nis,
    nama_siswa: siswa?.nama || first.nis,
    jenjang: latestJenjang?.nama || latestRow.id_jenjang,
    kelas: latestRow.ket_kelas || siswa?.kelas || "-",
    semester: deriveSemester(sortedRows, bulanUrutanMap),
    tahun_ajaran: primaryTahun?.label || primaryTaId,
    items,
    total: items.reduce((sum, i) => sum + i.nominal, 0)
  };
}
function buildReceiptFromCode(kodeTransaksi) {
  const rows = getPembayaranByKode(kodeTransaksi);
  return buildReceiptFromRows(rows);
}

// server/routes/siswaRoutes.ts
var router4 = Router4();
function ensureKelasInMaster(db, namaKelas, idJenjang, options) {
  const namaClean = namaKelas.trim();
  if (!namaClean) return null;
  if (!Array.isArray(db.kelas)) db.kelas = [];
  const existing = db.kelas.find(
    (k) => k.nama.trim().toLowerCase() === namaClean.toLowerCase()
  );
  if (existing) {
    return { created: false, kelas: existing };
  }
  let id = buildKelasId(namaClean);
  if (db.kelas.some((k) => k.id === id)) {
    let seq = 2;
    const base = id.slice(0, 16);
    while (db.kelas.some((k) => k.id === `${base}-${seq}`)) seq++;
    id = `${base}-${seq}`;
  }
  const rec = {
    id,
    nama: namaClean,
    id_jenjang: idJenjang.trim().toUpperCase(),
    is_active: true
  };
  db.kelas.push(rec);
  if (options?.enqueue !== false) {
    enqueueSync("kelas", rec.id, "upsert", rec);
  }
  return { created: true, kelas: rec };
}
var siswaSchema = z4.object({
  nis: z4.string().min(2).max(30),
  nama: z4.string().min(2).max(100),
  id_jenjang: z4.string().min(1).max(10),
  kelas: z4.string().max(30).optional().default(""),
  spp_nominal: z4.number().int().min(0),
  angkatan: z4.number().int().min(2e3).max(2100),
  ttl: z4.string().max(100).optional(),
  kelamin: z4.enum(["", "L", "P"]).optional()
});
var mappingSchema = z4.object({
  id_tahun: z4.string().min(2).max(12),
  nama_kelas_baru: z4.string().min(1).max(30),
  id_jenjang_baru: z4.string().min(1).max(10).optional(),
  nis_list: z4.array(z4.string().min(1)).min(1)
});
var importMappingSchema = z4.object({
  rows: z4.array(
    z4.object({
      nis: z4.string().min(1).max(30),
      id_tahun: z4.string().min(2).max(40),
      nama_kelas_baru: z4.string().min(1).max(40),
      id_jenjang_baru: z4.string().max(12).optional()
    })
  ).min(1).max(5e3)
});
var importSiswaRowSchema = siswaSchema.extend({
  nis: z4.string().max(30).optional().default("")
});
var importSiswaSchema = z4.object({
  rows: z4.array(importSiswaRowSchema).min(1).max(500)
});
function createNisSequenceTracker(db) {
  const activeTa = db.tahun_ajaran.find((t) => t.is_active) || db.tahun_ajaran[0] || null;
  const taCode = buildTaCode4(activeTa);
  const allNisSet = /* @__PURE__ */ new Set();
  const maxByPrefix = /* @__PURE__ */ new Map();
  const maxByCodeTingkat = /* @__PURE__ */ new Map();
  const jenjangCodeById = /* @__PURE__ */ new Map();
  for (const j of db.jenjang) {
    jenjangCodeById.set(j.id.trim().toUpperCase(), normalizeKodeSekolah(j.kode_sekolah));
  }
  const recordExisting = (nisRaw, idJenjangRaw, kelasRaw) => {
    const nisClean = String(nisRaw || "").trim();
    if (!nisClean) return;
    allNisSet.add(nisClean);
    const kodeSekolah = jenjangCodeById.get(String(idJenjangRaw || "").trim().toUpperCase()) || "0000";
    const tingkat = extractTingkatKelas(kelasRaw);
    if (tingkat) {
      const prefix = `${taCode}${kodeSekolah}${tingkat}`;
      if (nisClean.startsWith(prefix)) {
        const tail = nisClean.slice(prefix.length);
        if (/^\d+$/.test(tail)) {
          const seq = Number(tail);
          if (Number.isFinite(seq) && seq > (maxByPrefix.get(prefix) || 0)) {
            maxByPrefix.set(prefix, seq);
          }
        }
      }
      if (/^\d+$/.test(nisClean) && nisClean.length >= 6) {
        const tail3 = Number(nisClean.slice(-3));
        const key = `${kodeSekolah}\0${tingkat}`;
        if (Number.isFinite(tail3) && tail3 > (maxByCodeTingkat.get(key) || 0)) {
          maxByCodeTingkat.set(key, tail3);
        }
      }
    }
    for (const code of new Set(jenjangCodeById.values())) {
      const basePrefix = `${taCode}${code}`;
      if (!nisClean.startsWith(basePrefix)) continue;
      const rest = nisClean.slice(basePrefix.length);
      if (/^(1[0-2])(\d{3,})$/.test(rest)) {
        const g = rest.slice(0, 2);
        const seq = Number(rest.slice(2));
        const pfx = `${basePrefix}${g}`;
        if (Number.isFinite(seq) && seq > (maxByPrefix.get(pfx) || 0)) maxByPrefix.set(pfx, seq);
      } else if (/^([1-9])(\d{3,})$/.test(rest)) {
        const g = rest.slice(0, 1);
        const seq = Number(rest.slice(1));
        const pfx = `${basePrefix}${g}`;
        if (Number.isFinite(seq) && seq > (maxByPrefix.get(pfx) || 0)) maxByPrefix.set(pfx, seq);
      }
    }
  };
  for (const s of db.siswa) {
    recordExisting(s.nis, s.id_jenjang, s.kelas);
  }
  const nextFor = (idJenjangRaw, kelasRaw) => {
    const idJenjang = String(idJenjangRaw || "").trim().toUpperCase();
    const tingkat = extractTingkatKelas(kelasRaw);
    if (!tingkat) {
      return { nis: "", prefix: "", seq: 0, ta_code: taCode, kode_sekolah: "", tingkat: "" };
    }
    const kodeSekolah = jenjangCodeById.get(idJenjang) || "0000";
    const prefix = `${taCode}${kodeSekolah}${tingkat}`;
    const key = `${kodeSekolah}\0${tingkat}`;
    let nextSeq = Math.max(maxByPrefix.get(prefix) || 0, maxByCodeTingkat.get(key) || 0) + 1;
    let candidate = `${prefix}${String(nextSeq).padStart(3, "0")}`;
    while (allNisSet.has(candidate)) {
      nextSeq += 1;
      candidate = `${prefix}${String(nextSeq).padStart(3, "0")}`;
    }
    return { nis: candidate, prefix, seq: nextSeq, ta_code: taCode, kode_sekolah: kodeSekolah, tingkat };
  };
  const reserve = (nis, idJenjangRaw, kelasRaw) => {
    recordExisting(nis, idJenjangRaw, kelasRaw);
  };
  return { taCode, jenjangCodeById, nextFor, reserve };
}
function buildReferenceSheet() {
  const db = getDb();
  const rows = [xlsHeader(["Jenis Referensi", "Kode", "Nama / Label", "Kode Sekolah (NIS)", "Status"])];
  for (const j of db.jenjang) {
    rows.push([
      "Jenjang",
      j.id,
      j.nama,
      normalizeKodeSekolah(j.kode_sekolah),
      j.is_active !== false ? "Aktif" : "Nonaktif"
    ]);
  }
  for (const t of db.tahun_ajaran) {
    rows.push(["Tahun Ajaran", t.id, t.label, "-", t.is_active ? "Aktif" : "Arsip"]);
  }
  rows.push([
    "Catatan NIS",
    "-",
    "Kosongkan kolom nis saat impor agar dibuat otomatis: [4 digit TA][Kode Sekolah][Tingkat Kelas][3 digit urut].",
    "-",
    "Info"
  ]);
  return rows;
}
function getTahunAjaranGreaterThanActive(list) {
  const activeTa = list.find((t) => t.is_active) || list[list.length - 1];
  const activeRank = activeTa ? parseTahunAjaranRank(activeTa) : 0;
  const futureList = list.filter((t) => !t.is_active && parseTahunAjaranRank(t) > activeRank).sort((a, b) => parseTahunAjaranRank(a) - parseTahunAjaranRank(b));
  if (futureList.length > 0) {
    return { activeTa, futureList, isFallback: false };
  }
  return {
    activeTa,
    futureList: activeTa ? [activeTa] : list.slice(0, 1),
    isFallback: true
  };
}
function escapeXmlAttr(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function createDropdownValidationFeature(targetSheetIndex, rules) {
  return {
    files: {
      transform: {
        "xl/worksheets/sheet{id}.xml": {
          transform(content, _options, properties) {
            if (properties.sheetIndex !== targetSheetIndex || rules.length === 0) {
              return content;
            }
            const items = rules.map((rule) => {
              const attrs = [
                'type="list"',
                'allowBlank="1"',
                'showInputMessage="1"',
                'showErrorMessage="0"',
                `sqref="${escapeXmlAttr(rule.sqref)}"`,
                ...rule.promptTitle ? [`promptTitle="${escapeXmlAttr(rule.promptTitle)}"`] : [],
                ...rule.prompt ? [`prompt="${escapeXmlAttr(rule.prompt)}"`] : []
              ].join(" ");
              return `<dataValidation ${attrs}><formula1>${escapeXmlAttr(rule.formula1)}</formula1></dataValidation>`;
            }).join("");
            const block = `<dataValidations count="${rules.length}">${items}</dataValidations>`;
            return insertElementMarkupAccordingToOrderOfSiblings(
              content,
              "xl/worksheets/sheet{id}.xml",
              "worksheet",
              block
            );
          }
        }
      }
    }
  };
}
async function buildMappingKelasWorkbookBuffer() {
  const db = getDb();
  const activeSiswa = db.siswa.filter((s) => !s.deleted_at).sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));
  const sortedActiveKelas = buildSortedActiveKelasNames(
    db.kelas || [],
    (db.kelas || []).length === 0 ? activeSiswa : void 0
  );
  const kelasDropdown = sortedActiveKelas.some((nama) => isAlumniKelas(nama)) ? sortedActiveKelas : [...sortedActiveKelas, "LULUS"];
  const { activeTa, futureList, isFallback } = getTahunAjaranGreaterThanActive(db.tahun_ajaran);
  const taDropdown = futureList.map((t) => t.id);
  const defaultFutureTa = futureList[0]?.id || activeTa?.id || "TH2627";
  const activeJenjang = db.jenjang.filter((j) => j.is_active !== false);
  const jenjangDropdown = activeJenjang.map((j) => j.id);
  const mappingRows = [
    xlsHeader(["NIS", "Nama Siswa", "Kelas Saat Ini", "Kelas Baru", "Tahun Ajaran Baru", "Jenjang Baru (Opsional)"]),
    ...activeSiswa.map((s) => [
      { value: s.nis, type: String },
      { value: s.nama, type: String },
      { value: s.kelas, type: String },
      { value: "", type: String },
      { value: defaultFutureTa, type: String },
      { value: "", type: String }
    ])
  ];
  if (activeSiswa.length === 0) {
    mappingRows.push([
      { value: "26001", type: String },
      { value: "Contoh Siswa", type: String },
      { value: kelasDropdown[0] || "7 A", type: String },
      { value: "", type: String },
      { value: defaultFutureTa, type: String },
      { value: "", type: String }
    ]);
  }
  const refHeader = xlsHeader([
    "Daftar Kelas (Master)",
    isFallback ? "TA Tujuan (Tambahkan TA Baru)" : "TA Tujuan (> Aktif)",
    "Kode Jenjang Aktif",
    "Keterangan TA"
  ]);
  const maxLen = Math.max(kelasDropdown.length, taDropdown.length, jenjangDropdown.length, 1);
  const refRows = [refHeader];
  for (let i = 0; i < maxLen; i++) {
    const taObj = futureList[i];
    const jObj = activeJenjang[i];
    refRows.push([
      { value: kelasDropdown[i] ?? "", type: String },
      { value: taDropdown[i] ?? "", type: String },
      { value: jenjangDropdown[i] ?? "", type: String },
      {
        value: taObj ? `${taObj.id} = ${taObj.label}${isFallback ? " (Belum ada TA > aktif)" : ""}` : jObj ? `${jObj.id} = ${jObj.nama}` : "",
        type: String
      }
    ]);
  }
  const lastRow = Math.max(mappingRows.length, 200);
  const refSheetName = "'Referensi Dropdown'";
  const rules = [];
  if (kelasDropdown.length > 0) {
    rules.push({
      sqref: `D2:D${lastRow}`,
      formula1: `${refSheetName}!$A$2:$A$${kelasDropdown.length + 1}`,
      promptTitle: "Kelas Baru",
      prompt: "Pilih kelas dari dropdown Master Kelas. Kosongkan jika siswa tidak dipindahkan."
    });
  }
  if (taDropdown.length > 0) {
    rules.push({
      sqref: `E2:E${lastRow}`,
      formula1: `${refSheetName}!$B$2:$B$${taDropdown.length + 1}`,
      promptTitle: "Tahun Ajaran",
      prompt: isFallback ? "Tambahkan TA baru (> aktif) di Data Master > Tahun Ajaran agar muncul di sini." : "Pilih Tahun Ajaran tujuan (> TA aktif)."
    });
  }
  if (jenjangDropdown.length > 0) {
    rules.push({
      sqref: `F2:F${lastRow}`,
      formula1: `${refSheetName}!$C$2:$C$${jenjangDropdown.length + 1}`,
      promptTitle: "Jenjang (Opsional)",
      prompt: "Kosongkan jika jenjang siswa tetap sama."
    });
  }
  return writeXlsxFile(
    [
      {
        sheet: "Mapping Kelas",
        data: mappingRows,
        columns: [{ width: 16 }, { width: 28 }, { width: 16 }, { width: 18 }, { width: 20 }, { width: 22 }]
      },
      {
        sheet: "Referensi Dropdown",
        data: refRows,
        columns: [{ width: 24 }, { width: 26 }, { width: 20 }, { width: 34 }]
      }
    ],
    {
      features: [createDropdownValidationFeature(0, rules)]
    }
  ).toBuffer();
}
router4.get("/api/siswa", requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth.role === "siswa") {
    const s = db.siswa.find((x) => x.nis === req.auth.nisLink && !x.deleted_at);
    res.json(s ? [s] : []);
    return;
  }
  const q = String(req.query.q || "").trim();
  const jenjang = String(req.query.jenjang || "").trim();
  const kelas = String(req.query.kelas || "").trim();
  const status = String(req.query.status || "all").trim().toLowerCase();
  let list = db.siswa.filter((s) => !s.deleted_at);
  if (status === "aktif") {
    list = list.filter((s) => !isAlumniKelas(s.kelas));
  } else if (status === "alumni") {
    list = list.filter((s) => isAlumniKelas(s.kelas));
  }
  if (jenjang && jenjang !== "ALL") list = list.filter((s) => s.id_jenjang === jenjang);
  if (kelas && kelas !== "ALL") {
    if (kelas === EMPTY_KELAS_FILTER) {
      list = list.filter((s) => !String(s.kelas || "").trim());
    } else {
      list = list.filter((s) => s.kelas === kelas);
    }
  }
  if (q) {
    list = list.filter((s) => matchesSiswaQuery(s, q));
  }
  list.sort((a, b) => {
    const angkatanDiff = (Number(b.angkatan) || 0) - (Number(a.angkatan) || 0);
    if (angkatanDiff !== 0) return angkatanDiff;
    return a.nama.localeCompare(b.nama, "id", { numeric: true, sensitivity: "base" });
  });
  res.json(list);
});
router4.get("/api/siswa/export/xlsx", requireAuth, requireRoles("superadmin", "admin", "ttusaha", "kepsek", "bendahara"), async (_req, res) => {
  try {
    const db = getDb();
    const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
    const data = [
      xlsHeader(["NIS", "Nama", "Kode Jenjang", "Jenjang", "Kelas", "Nominal SPP", "Angkatan", "JK", "TTL"]),
      ...db.siswa.filter((x) => !x.deleted_at).map((s) => [
        { value: s.nis, type: String },
        { value: s.nama, type: String },
        { value: s.id_jenjang, type: String },
        { value: jenjangMap.get(s.id_jenjang) || s.id_jenjang, type: String },
        { value: s.kelas, type: String },
        { value: s.spp_nominal, type: Number },
        { value: s.angkatan, type: Number },
        { value: s.kelamin, type: String },
        { value: s.ttl, type: String }
      ])
    ];
    const buffer = await writeXlsxFile([
      {
        sheet: "Data Siswa",
        data,
        columns: [
          { width: 16 },
          { width: 28 },
          { width: 14 },
          { width: 24 },
          { width: 14 },
          { width: 15 },
          { width: 11 },
          { width: 6 },
          { width: 24 }
        ]
      },
      {
        sheet: "Referensi Kode",
        data: buildReferenceSheet(),
        columns: [{ width: 16 }, { width: 12 }, { width: 42 }, { width: 20 }, { width: 12 }]
      }
    ]).toBuffer();
    res.setHeader("Content-Type", XLSX_MIME);
    res.setHeader("Content-Disposition", 'attachment; filename="data-siswa-kassekolah.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Gagal membuat file Excel data siswa." });
  }
});
router4.get("/api/siswa/template/siswa", requireAuth, requireRoles("superadmin", "admin", "ttusaha", "kepsek", "bendahara"), async (_req, res) => {
  try {
    const db = getDb();
    const activeJenjang = db.jenjang.filter((j) => j.is_active !== false);
    const j1Obj = activeJenjang[0] || db.jenjang[0];
    const j2Obj = activeJenjang[1] || j1Obj;
    const j1 = j1Obj?.id || "J02";
    const j2 = j2Obj?.id || j1;
    const activeTa = db.tahun_ajaran.find((t) => t.is_active) || db.tahun_ajaran[0] || null;
    const taCode = buildTaCode4(activeTa);
    const exampleNis2 = `${taCode}${normalizeKodeSekolah(j2Obj?.kode_sekolah)}10001`;
    const year = (/* @__PURE__ */ new Date()).getFullYear();
    const sheet1 = [
      xlsHeader(["nis", "nama", "id_jenjang", "kelas", "spp_nominal", "angkatan", "kelamin", "ttl"]),
      [{ value: "", type: String }, { value: "Contoh Siswa Baru (NIS Otomatis)", type: String }, { value: j1, type: String }, { value: "7 A", type: String }, { value: 185e3, type: Number }, { value: year, type: Number }, { value: "L", type: String }, { value: "Bogor, 12 Mei 2013", type: String }],
      [{ value: exampleNis2, type: String }, { value: "Contoh Siswa Dua (NIS Manual)", type: String }, { value: j2, type: String }, { value: "10 IPA 1", type: String }, { value: 25e4, type: Number }, { value: year, type: Number }, { value: "P", type: String }, { value: "Jakarta, 04 Agustus 2010", type: String }]
    ];
    const buffer = await writeXlsxFile([
      {
        sheet: "Data Siswa",
        data: sheet1,
        columns: [
          { width: 18 },
          { width: 32 },
          { width: 13 },
          { width: 14 },
          { width: 14 },
          { width: 11 },
          { width: 10 },
          { width: 26 }
        ]
      },
      {
        sheet: "Referensi Kode",
        data: buildReferenceSheet(),
        columns: [{ width: 16 }, { width: 12 }, { width: 42 }, { width: 20 }, { width: 12 }]
      }
    ]).toBuffer();
    res.setHeader("Content-Type", XLSX_MIME);
    res.setHeader("Content-Disposition", 'attachment; filename="template-data-siswa.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Gagal membuat template Excel data siswa." });
  }
});
router4.get("/api/siswa/mapping/export/xlsx", requireAuth, requireRoles("superadmin", "admin", "ttusaha", "kepsek", "bendahara"), async (_req, res) => {
  try {
    const buffer = await buildMappingKelasWorkbookBuffer();
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    res.setHeader("Content-Type", XLSX_MIME);
    res.setHeader("Content-Disposition", `attachment; filename="mapping-kelas-${today}.xlsx"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Gagal membuat file Excel mapping kelas." });
  }
});
router4.get("/api/siswa/template/kelas", requireAuth, requireRoles("superadmin", "admin", "ttusaha", "kepsek", "bendahara"), async (_req, res) => {
  try {
    const buffer = await buildMappingKelasWorkbookBuffer();
    res.setHeader("Content-Type", XLSX_MIME);
    res.setHeader("Content-Disposition", 'attachment; filename="template-mapping-kelas.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Gagal membuat template Excel mapping kelas." });
  }
});
router4.get(
  "/api/siswa/next-nis",
  requireAuth,
  requireRoles("superadmin", "admin", "ttusaha", "bendahara"),
  (req, res) => {
    const db = getDb();
    const idJenjang = String(req.query.id_jenjang || "").trim();
    const kelas = String(req.query.kelas || "").trim();
    const tracker = createNisSequenceTracker(db);
    res.json(tracker.nextFor(idJenjang, kelas));
  }
);
router4.get("/api/siswa/:nis", requireAuth, (req, res) => {
  const db = getDb();
  const nis = req.params.nis.trim();
  if (req.auth.role === "siswa" && req.auth.nisLink !== nis) {
    res.status(403).json({ error: "Tidak dapat melihat data siswa lain." });
    return;
  }
  const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!siswa) {
    res.status(404).json({ error: "Siswa dengan NIS tersebut tidak ditemukan." });
    return;
  }
  const tahun = String(req.query.tahun || db.tahun_ajaran.find((t) => t.is_active)?.id || "TH2627");
  const payments = enrichPembayaran(listPembayaran({ nis, orderBy: "desc" }));
  const sppPaidTotals = {};
  for (const p of payments) {
    if (p.jenis === "SPP" && p.id_tahun === tahun && p.id_bulan) {
      sppPaidTotals[p.id_bulan] = (sppPaidTotals[p.id_bulan] || 0) + (Number(p.nominal) || 0);
    }
  }
  const sppTarget = Math.max(0, Number(siswa.spp_nominal) || 0);
  const sppPaidMonths = [];
  const sppPartialMonths = [];
  for (const [bulanId, totalPaid] of Object.entries(sppPaidTotals)) {
    if (totalPaid <= 0) continue;
    if (sppTarget > 0 && totalPaid < sppTarget) {
      sppPartialMonths.push(bulanId);
    } else {
      sppPaidMonths.push(bulanId);
    }
  }
  const tahunMap = new Map(db.tahun_ajaran.map((t) => [t.id, t.label]));
  const kelasHistory = db.kelas_siswa.filter((k) => !k.deleted_at && k.nis === nis).sort((a, b) => {
    const taCmp = b.id_tahun.localeCompare(a.id_tahun, "id", { numeric: true });
    if (taCmp !== 0) return taCmp;
    return `${b.tgl_upload || ""}|${b.updated_at || ""}`.localeCompare(
      `${a.tgl_upload || ""}|${a.updated_at || ""}`
    );
  }).map((k) => ({
    id: k.id,
    id_tahun: k.id_tahun,
    tahun_label: tahunMap.get(k.id_tahun) || k.id_tahun,
    nama_kelas: k.nama_kelas,
    tgl_upload: k.tgl_upload,
    updated_at: k.updated_at
  }));
  res.json({
    siswa,
    tahun_ajaran: tahun,
    spp_paid_months: sppPaidMonths,
    spp_partial_months: sppPartialMonths,
    spp_paid_totals: sppPaidTotals,
    kelas_history: kelasHistory,
    payments
  });
});
router4.post("/api/siswa", requireAuth, requireRoles("superadmin", "admin", "ttusaha", "bendahara"), (req, res) => {
  const parsed = siswaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data siswa tidak valid." });
    return;
  }
  const db = getDb();
  const nis = parsed.data.nis.trim();
  const existing = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (existing) {
    res.status(409).json({ error: `NIS ${nis} sudah terdaftar.` });
    return;
  }
  const rawKelas = parsed.data.kelas.trim();
  const idJenjang = parsed.data.id_jenjang.trim();
  const ensuredKelas = rawKelas ? ensureKelasInMaster(db, rawKelas, idJenjang) : null;
  const finalKelas = ensuredKelas ? ensuredKelas.kelas.nama : rawKelas;
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  const rec = {
    nis,
    nama: parsed.data.nama.trim(),
    id_jenjang: idJenjang,
    kelas: finalKelas,
    spp_nominal: parsed.data.spp_nominal,
    angkatan: parsed.data.angkatan,
    ttl: parsed.data.ttl?.trim() || "",
    kelamin: parsed.data.kelamin || "",
    created_at: today,
    updated_at: ts,
    deleted_at: null
  };
  db.siswa.push(rec);
  enqueueSync("siswa", rec.nis, "upsert", rec);
  if (rec.kelas) {
    const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || "TH2627";
    const existingKs = db.kelas_siswa.find(
      (k) => !k.deleted_at && k.nis === rec.nis && k.id_tahun === activeTa
    );
    if (existingKs) {
      if (existingKs.nama_kelas !== rec.kelas) {
        existingKs.nama_kelas = rec.kelas;
        existingKs.tgl_upload = today;
        existingKs.updated_at = ts;
        enqueueSync("kelas_siswa", existingKs.id, "upsert", existingKs);
      }
    } else {
      const ks = {
        id: crypto4.randomUUID(),
        nis: rec.nis,
        id_tahun: activeTa,
        nama_kelas: rec.kelas,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null
      };
      db.kelas_siswa.push(ks);
      enqueueSync("kelas_siswa", ks.id, "upsert", ks);
    }
  }
  writeAudit(
    req.auth,
    "CREATE",
    "siswa",
    `Menambahkan siswa ${rec.nis} - ${rec.nama}${rec.kelas ? ` (${rec.kelas})` : " (belum ada kelas)"}${ensuredKelas?.created ? ` \xB7 master kelas "${ensuredKelas.kelas.nama}" dibuat otomatis` : ""}.`
  );
  saveDb();
  res.status(201).json({ ...rec, kelas_created: Boolean(ensuredKelas?.created) });
});
router4.put("/api/siswa/:nis", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const nis = req.params.nis.trim();
  const parsed = siswaSchema.omit({ nis: true }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data perubahan siswa tidak valid." });
    return;
  }
  const db = getDb();
  const rec = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!rec) {
    res.status(404).json({ error: "Siswa tidak ditemukan." });
    return;
  }
  const prevKelas = rec.kelas;
  const rawNextKelas = parsed.data.kelas.trim();
  const nextJenjang = parsed.data.id_jenjang.trim();
  const ensuredKelas = rawNextKelas ? ensureKelasInMaster(db, rawNextKelas, nextJenjang) : null;
  const nextKelas = ensuredKelas ? ensuredKelas.kelas.nama : rawNextKelas;
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  Object.assign(rec, {
    nama: parsed.data.nama.trim(),
    id_jenjang: nextJenjang,
    kelas: nextKelas,
    spp_nominal: parsed.data.spp_nominal,
    angkatan: parsed.data.angkatan,
    ttl: parsed.data.ttl?.trim() || "",
    kelamin: parsed.data.kelamin || "",
    updated_at: ts
  });
  enqueueSync("siswa", rec.nis, "upsert", rec);
  if (nextKelas) {
    const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || "TH2627";
    const existingKs = db.kelas_siswa.find(
      (k) => !k.deleted_at && k.nis === rec.nis && k.id_tahun === activeTa
    );
    if (existingKs) {
      if (existingKs.nama_kelas !== nextKelas) {
        existingKs.nama_kelas = nextKelas;
        existingKs.tgl_upload = today;
        existingKs.updated_at = ts;
        enqueueSync("kelas_siswa", existingKs.id, "upsert", existingKs);
      }
    } else if (prevKelas !== nextKelas || nextKelas) {
      const ks = {
        id: crypto4.randomUUID(),
        nis: rec.nis,
        id_tahun: activeTa,
        nama_kelas: nextKelas,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null
      };
      db.kelas_siswa.push(ks);
      enqueueSync("kelas_siswa", ks.id, "upsert", ks);
    }
  }
  writeAudit(
    req.auth,
    "UPDATE",
    "siswa",
    `Memperbarui siswa ${rec.nis} - ${rec.nama}${ensuredKelas?.created ? ` \xB7 master kelas "${ensuredKelas.kelas.nama}" dibuat otomatis` : ""}.`
  );
  saveDb();
  res.json({ ...rec, kelas_created: Boolean(ensuredKelas?.created) });
});
router4.delete("/api/siswa/:nis", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const nis = req.params.nis.trim();
  const db = getDb();
  const rec = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!rec) {
    res.status(404).json({ error: "Siswa tidak ditemukan." });
    return;
  }
  rec.deleted_at = (/* @__PURE__ */ new Date()).toISOString();
  rec.updated_at = rec.deleted_at;
  enqueueSync("siswa", rec.nis, "delete", rec);
  writeAudit(req.auth, "DELETE", "siswa", `Menghapus siswa ${rec.nis} - ${rec.nama}.`);
  saveDb();
  res.json({ ok: true });
});
router4.post("/api/siswa/batch-delete", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const parsed = z4.object({ nis_list: z4.array(z4.string().min(1)).min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Pilih minimal 1 siswa untuk dihapus." });
    return;
  }
  const db = getDb();
  const targetSet = new Set(parsed.data.nis_list.map((n) => n.trim()));
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const entries = [];
  for (const rec of db.siswa) {
    if (rec.deleted_at || !targetSet.has(rec.nis)) continue;
    rec.deleted_at = ts;
    rec.updated_at = ts;
    entries.push({
      entityType: "siswa",
      entityId: rec.nis,
      operation: "delete",
      payload: rec
    });
  }
  if (entries.length > 0) {
    enqueueSyncBatch(entries, 2e3);
    writeAudit(req.auth, "BATCH_DELETE", "siswa", `Menghapus ${entries.length} data siswa secara massal (soft-delete).`);
    saveDb();
  }
  res.json({ ok: true, deleted: entries.length });
});
router4.post("/api/siswa/mapping", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const parsed = mappingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data mapping kelas tidak valid." });
    return;
  }
  const db = getDb();
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  const siswaMap = new Map(db.siswa.filter((s) => !s.deleted_at).map((s) => [s.nis, s]));
  const ksByKey = new Map(
    db.kelas_siswa.filter((k) => !k.deleted_at).map((k) => [`${k.nis}:${k.id_tahun}`, k])
  );
  const entries = [];
  const namaKelasBaru = parsed.data.nama_kelas_baru.trim();
  let updated = 0;
  for (const nis of parsed.data.nis_list) {
    const siswa = siswaMap.get(nis);
    if (!siswa) continue;
    siswa.kelas = namaKelasBaru;
    if (parsed.data.id_jenjang_baru) siswa.id_jenjang = parsed.data.id_jenjang_baru;
    siswa.updated_at = ts;
    entries.push({
      entityType: "siswa",
      entityId: siswa.nis,
      operation: "upsert",
      payload: siswa
    });
    const ksKey = `${nis}:${parsed.data.id_tahun}`;
    const existingKs = ksByKey.get(ksKey);
    if (existingKs) {
      existingKs.nama_kelas = namaKelasBaru;
      existingKs.tgl_upload = today;
      existingKs.updated_at = ts;
      entries.push({
        entityType: "kelas_siswa",
        entityId: existingKs.id,
        operation: "upsert",
        payload: existingKs
      });
    } else {
      const ks = {
        id: crypto4.randomUUID(),
        nis,
        id_tahun: parsed.data.id_tahun,
        nama_kelas: namaKelasBaru,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null
      };
      db.kelas_siswa.push(ks);
      ksByKey.set(ksKey, ks);
      entries.push({
        entityType: "kelas_siswa",
        entityId: ks.id,
        operation: "upsert",
        payload: ks
      });
    }
    updated++;
  }
  enqueueSyncBatch(entries, 2e3);
  writeAudit(
    req.auth,
    "MAPPING_KELAS",
    "kelas_siswa",
    `Memindahkan ${updated} siswa ke kelas "${parsed.data.nama_kelas_baru}" (${parsed.data.id_tahun}).`
  );
  saveDb();
  res.json({ ok: true, updated });
});
router4.post("/api/siswa/mapping/import", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const parsed = importMappingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Format baris Excel mapping kelas tidak valid." });
    return;
  }
  const db = getDb();
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  let updated = 0;
  let skipped = 0;
  const siswaMap = new Map(db.siswa.filter((s) => !s.deleted_at).map((s) => [s.nis, s]));
  const ksByKey = new Map(
    db.kelas_siswa.filter((k) => !k.deleted_at).map((k) => [`${k.nis}:${k.id_tahun}`, k])
  );
  const resolveTaId = (raw) => {
    const clean = raw.trim();
    const byId = db.tahun_ajaran.find((t) => t.id.toUpperCase() === clean.toUpperCase());
    if (byId) return byId.id;
    const byLabel = db.tahun_ajaran.find((t) => t.label.trim().toLowerCase() === clean.toLowerCase());
    if (byLabel) return byLabel.id;
    return clean.toUpperCase();
  };
  const pendingSyncEntries = [];
  for (const row of parsed.data.rows) {
    const nis = row.nis.trim();
    const siswa = siswaMap.get(nis);
    if (!siswa) {
      skipped++;
      continue;
    }
    const idTahun = resolveTaId(row.id_tahun);
    const namaKelasBaru = row.nama_kelas_baru.trim();
    siswa.kelas = namaKelasBaru;
    if (row.id_jenjang_baru && row.id_jenjang_baru.trim()) {
      siswa.id_jenjang = row.id_jenjang_baru.trim().toUpperCase();
    }
    siswa.updated_at = ts;
    pendingSyncEntries.push({
      entityType: "siswa",
      entityId: siswa.nis,
      operation: "upsert",
      payload: siswa
    });
    const ksKey = `${nis}:${idTahun}`;
    const existingKs = ksByKey.get(ksKey);
    if (existingKs) {
      existingKs.nama_kelas = namaKelasBaru;
      existingKs.tgl_upload = today;
      existingKs.updated_at = ts;
      pendingSyncEntries.push({
        entityType: "kelas_siswa",
        entityId: existingKs.id,
        operation: "upsert",
        payload: existingKs
      });
    } else {
      const ks = {
        id: crypto4.randomUUID(),
        nis,
        id_tahun: idTahun,
        nama_kelas: namaKelasBaru,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null
      };
      db.kelas_siswa.push(ks);
      ksByKey.set(ksKey, ks);
      pendingSyncEntries.push({
        entityType: "kelas_siswa",
        entityId: ks.id,
        operation: "upsert",
        payload: ks
      });
    }
    updated++;
  }
  enqueueSyncBatch(pendingSyncEntries, 2e3);
  writeAudit(
    req.auth,
    "IMPORT_MAPPING_KELAS",
    "kelas_siswa",
    `Impor Excel mapping kelas: ${updated} siswa dipindahkan, ${skipped} NIS tidak ditemukan.`
  );
  saveDb();
  res.json({ ok: true, updated, skipped });
});
router4.post("/api/siswa/import", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const parsed = importSiswaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Format baris impor tidak valid." });
    return;
  }
  const db = getDb();
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || "TH2627";
  const siswaMap = new Map(db.siswa.filter((s) => !s.deleted_at).map((s) => [s.nis, s]));
  const nisTracker = createNisSequenceTracker(db);
  let inserted = 0;
  let updated = 0;
  let generatedNisCount = 0;
  let skipped = 0;
  const pendingSyncEntries = [];
  for (const row of parsed.data.rows) {
    let nis = row.nis.trim();
    const idJenjang = row.id_jenjang.trim();
    const rawKelas = row.kelas.trim();
    const ensuredKelas = rawKelas ? ensureKelasInMaster(db, rawKelas, idJenjang, { enqueue: false }) : null;
    if (ensuredKelas?.created) {
      pendingSyncEntries.push({
        entityType: "kelas",
        entityId: ensuredKelas.kelas.id,
        operation: "upsert",
        payload: ensuredKelas.kelas
      });
    }
    const kelas = ensuredKelas ? ensuredKelas.kelas.nama : rawKelas;
    if (!nis) {
      const gen = nisTracker.nextFor(idJenjang, kelas);
      if (!gen.nis) {
        skipped++;
        continue;
      }
      nis = gen.nis;
      generatedNisCount++;
    } else if (nis.length < 2) {
      skipped++;
      continue;
    }
    const existing = siswaMap.get(nis);
    if (existing) {
      Object.assign(existing, {
        nama: row.nama.trim(),
        id_jenjang: idJenjang,
        kelas,
        spp_nominal: row.spp_nominal,
        angkatan: row.angkatan,
        ttl: row.ttl?.trim() || existing.ttl,
        kelamin: row.kelamin ?? existing.kelamin,
        updated_at: ts
      });
      pendingSyncEntries.push({
        entityType: "siswa",
        entityId: nis,
        operation: "upsert",
        payload: existing
      });
      nisTracker.reserve(nis, idJenjang, kelas);
      updated++;
    } else {
      const rec = {
        nis,
        nama: row.nama.trim(),
        id_jenjang: idJenjang,
        kelas,
        spp_nominal: row.spp_nominal,
        angkatan: row.angkatan,
        ttl: row.ttl?.trim() || "",
        kelamin: row.kelamin || "",
        created_at: today,
        updated_at: ts,
        deleted_at: null
      };
      db.siswa.push(rec);
      siswaMap.set(nis, rec);
      nisTracker.reserve(nis, idJenjang, kelas);
      pendingSyncEntries.push({
        entityType: "siswa",
        entityId: nis,
        operation: "upsert",
        payload: rec
      });
      if (rec.kelas) {
        const ks = {
          id: crypto4.randomUUID(),
          nis: rec.nis,
          id_tahun: activeTa,
          nama_kelas: rec.kelas,
          tgl_upload: today,
          updated_at: ts,
          deleted_at: null
        };
        db.kelas_siswa.push(ks);
        pendingSyncEntries.push({
          entityType: "kelas_siswa",
          entityId: ks.id,
          operation: "upsert",
          payload: ks
        });
      }
      inserted++;
    }
  }
  enqueueSyncBatch(pendingSyncEntries, 2e3);
  writeAudit(
    req.auth,
    "IMPORT_SISWA",
    "siswa",
    `Impor massal: ${inserted} baru${generatedNisCount > 0 ? ` (${generatedNisCount} NIS otomatis)` : ""}, ${updated} diperbarui${skipped > 0 ? `, ${skipped} dilewati` : ""}.`
  );
  saveDb();
  res.json({ ok: true, inserted, updated, generated_nis: generatedNisCount, skipped });
});
var siswaRoutes_default = router4;

// server/routes/kasPembayaranRoutes.ts
import crypto5 from "crypto";
import { Router as Router5 } from "express";
import { z as z5 } from "zod";
var router5 = Router5();
var paySchema = z5.object({
  nis: z5.string().min(1).max(30),
  id_tahun: z5.string().min(1).max(12),
  tanggal: z5.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z5.array(
    z5.object({
      jenis: z5.string().min(1).max(10),
      id_bulan: z5.string().nullable().optional(),
      nominal: z5.number().int().positive(),
      keterangan: z5.string().max(150).optional()
    })
  ).min(1)
});
var voidPaymentReasonSchema = z5.object({
  reason: z5.string().trim().min(3, "Alasan pembatalan minimal 3 karakter.").max(200, "Alasan maksimal 200 karakter.")
});
var kasSchema = z5.object({
  id_jenis: z5.string().min(1).max(10),
  nominal: z5.number().int().positive(),
  tanggal: z5.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  keterangan: z5.string().min(1).max(160)
});
router5.get("/api/dashboard", requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth.role === "siswa") {
    const nis = req.auth.nisLink;
    const student = nis ? db.siswa.find((s) => s.nis === nis && !s.deleted_at) : void 0;
    const pays = nis ? enrichPembayaran(listPembayaran({ nis, orderBy: "desc" })) : [];
    res.json({ student: student || null, payments: pays });
    return;
  }
  const todayStr2 = getServerTodayYmd();
  const monthPrefix = todayStr2.slice(0, 7);
  const trend = [];
  const trendMap = /* @__PURE__ */ new Map();
  for (let i = 6; i >= 0; i--) {
    const d = /* @__PURE__ */ new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const label = d.toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
    const entry = { tanggal: key, label, masuk: 0, keluar: 0 };
    trend.push(entry);
    trendMap.set(key, entry);
  }
  const trendStartDate = trend[0]?.tanggal || todayStr2;
  const siswaCountByJenjang = /* @__PURE__ */ new Map();
  let totalSiswa = 0;
  let totalAlumni = 0;
  for (const s of db.siswa) {
    if (s.deleted_at) continue;
    if (isAlumniKelas(s.kelas)) {
      totalAlumni++;
      continue;
    }
    totalSiswa++;
    siswaCountByJenjang.set(s.id_jenjang, (siswaCountByJenjang.get(s.id_jenjang) || 0) + 1);
  }
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || "ALL";
  const rawTahun = String(req.query.tahun || "").trim();
  const selectedTahun = rawTahun || activeTa;
  const payStats = getDashboardPayStats(todayStr2, monthPrefix, trendStartDate, selectedTahun);
  const inStats = getDashboardKasStats("pemasukan", todayStr2, monthPrefix, trendStartDate);
  const outStats = getDashboardKasStats("pengeluaran", todayStr2, monthPrefix, trendStartDate);
  for (const [tgl, amt] of payStats.trendByDate) {
    const bucket = trendMap.get(tgl);
    if (bucket) bucket.masuk += amt;
  }
  for (const [tgl, amt] of inStats.trendByDate) {
    const bucket = trendMap.get(tgl);
    if (bucket) bucket.masuk += amt;
  }
  for (const [tgl, amt] of outStats.trendByDate) {
    const bucket = trendMap.get(tgl);
    if (bucket) bucket.keluar += amt;
  }
  const byJenjang = db.jenjang.map((j) => ({
    id: j.id,
    nama: j.nama,
    is_active: j.is_active !== false,
    siswa_count: siswaCountByJenjang.get(j.id) || 0,
    total_bayar: payStats.totalByJenjang.get(j.id) || 0
  })).filter((j) => j.is_active || j.siswa_count > 0 || j.total_bayar > 0);
  const counts = getQueueCounts();
  res.json({
    today: todayStr2,
    tahun_ajaran: selectedTahun,
    summary: {
      total_siswa: totalSiswa,
      total_alumni: totalAlumni,
      masuk_hari_ini: payStats.bayarHariIni + inStats.hariIni,
      keluar_hari_ini: outStats.hariIni,
      trx_hari_ini: payStats.trxHariIni,
      masuk_bulan_ini: payStats.bayarBulanIni + inStats.bulanIni,
      keluar_bulan_ini: outStats.bulanIni,
      saldo_bulan_ini: payStats.bayarBulanIni + inStats.bulanIni - outStats.bulanIni
    },
    trend,
    by_jenjang: byJenjang,
    recent_payments: enrichPembayaran(payStats.recent),
    sync_pending: counts.pending_count + counts.failed_count
  });
});
router5.get("/api/pembayaran", requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth.role === "siswa") {
    const nis = req.auth.nisLink;
    const rows2 = nis ? listPembayaran({ nis, orderBy: "desc", limit: 300 }) : [];
    res.json(enrichPembayaran(rows2));
    return;
  }
  const start = String(req.query.start || "") || void 0;
  const end = String(req.query.end || "") || void 0;
  const jenis = String(req.query.jenis || "") || void 0;
  const jenjang = String(req.query.jenjang || "") || void 0;
  const q = String(req.query.q || "").trim().toLowerCase() || void 0;
  const matchedNis = q ? db.siswa.filter((s) => s.nama.toLowerCase().includes(q)).map((s) => s.nis) : void 0;
  const rows = listPembayaran({ start, end, jenis, jenjang, q, matchedNis, orderBy: "desc", limit: 300 });
  res.json(enrichPembayaran(rows));
});
router5.post("/api/pembayaran", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const parsed = paySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data transaksi pembayaran tidak valid." });
    return;
  }
  const db = getDb();
  const siswa = db.siswa.find((s) => s.nis === parsed.data.nis.trim() && !s.deleted_at);
  if (!siswa) {
    res.status(404).json({ error: "Siswa tidak ditemukan." });
    return;
  }
  if (!db.tahun_ajaran.some((t) => t.id === parsed.data.id_tahun)) {
    res.status(400).json({ error: "Tahun ajaran tidak valid." });
    return;
  }
  const seenBulan = /* @__PURE__ */ new Set();
  const normalizedItems = parsed.data.items.map((item) => {
    const normalizedJenis = item.jenis.trim().toUpperCase() === "SP" ? "SPP" : item.jenis.trim().toUpperCase();
    const rawBulan = typeof item.id_bulan === "string" ? item.id_bulan.trim() : "";
    const idBulan = normalizedJenis === "SPP" ? rawBulan || null : null;
    return { item, normalizedJenis, idBulan };
  });
  const sppSummary = getSppPaidSummaryByMonth(siswa.nis, parsed.data.id_tahun);
  const sppTarget = Math.max(0, Number(siswa.spp_nominal) || 0);
  for (const { item, normalizedJenis, idBulan } of normalizedItems) {
    if (normalizedJenis === "SPP") {
      if (!idBulan) {
        res.status(400).json({ error: "Bulan pembayaran SPP wajib dipilih." });
        return;
      }
      const bulanRow = db.bulan_akademik.find((b) => b.id === idBulan);
      if (!bulanRow) {
        res.status(400).json({ error: `Bulan akademik SPP (${idBulan}) tidak valid.` });
        return;
      }
      const bName = bulanRow.nama;
      if (seenBulan.has(idBulan)) {
        res.status(409).json({ error: `SPP bulan ${bName} tercatat lebih dari sekali dalam transaksi ini.` });
        return;
      }
      seenBulan.add(idBulan);
      const prev = sppSummary.get(idBulan) || { total: 0, count: 0 };
      if (sppTarget > 0) {
        if (prev.total >= sppTarget) {
          res.status(409).json({ error: `SPP bulan ${bName} untuk tahun ajaran ini sudah lunas.` });
          return;
        }
        const sisa = sppTarget - prev.total;
        if (item.nominal > sisa) {
          res.status(409).json({
            error: `Nominal SPP bulan ${bName} melebihi sisa tagihan (Rp ${sisa.toLocaleString("id-ID")}).`
          });
          return;
        }
      } else if (prev.count > 0) {
        res.status(409).json({ error: `SPP bulan ${bName} untuk tahun ajaran ini sudah dibayar.` });
        return;
      }
    }
  }
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const kodeTransaksi = nextReceiptCode(parsed.data.tanggal);
  const taLabel = db.tahun_ajaran.find((t) => t.id === parsed.data.id_tahun)?.label || parsed.data.id_tahun;
  const created = normalizedItems.map(({ item, normalizedJenis, idBulan }, idx) => {
    const prev = idBulan ? sppSummary.get(idBulan) || { total: 0, count: 0 } : null;
    const isInstallmentFollowUp = Boolean(idBulan && prev && prev.count > 0);
    const uniqueSuffix = `${idx + 1}-${crypto5.randomBytes(2).toString("hex")}`;
    const idBayar = idBulan ? isInstallmentFollowUp ? `${siswa.nis}-${idBulan}-${parsed.data.id_tahun}-C${prev.count + 1}-${uniqueSuffix}` : `${siswa.nis}-${idBulan}-${parsed.data.id_tahun}` : `${siswa.nis}-${normalizedJenis}-${Date.now().toString(36).slice(-4)}-${uniqueSuffix}`;
    let keterangan = item.keterangan?.trim() || "";
    if (normalizedJenis === "SPP" && idBulan && !keterangan) {
      const bName = db.bulan_akademik.find((b) => b.id === idBulan)?.nama || idBulan;
      const prevTotal = prev?.total || 0;
      if (sppTarget > 0 && prevTotal + item.nominal < sppTarget) {
        keterangan = `Bayar Sebagian SPP ${bName} (${taLabel}) \xB7 Sisa Rp ${(sppTarget - prevTotal - item.nominal).toLocaleString("id-ID")}`;
      } else if (prevTotal > 0) {
        keterangan = `Pelunasan SPP ${bName} (${taLabel})`;
      } else {
        keterangan = `SPP ${bName} (${taLabel})`;
      }
    }
    return {
      id: crypto5.randomUUID(),
      kode_transaksi: kodeTransaksi,
      id_bayar: idBayar,
      nis: siswa.nis,
      id_jenjang: siswa.id_jenjang,
      ket_kelas: siswa.kelas,
      id_tahun: parsed.data.id_tahun,
      jenis: normalizedJenis,
      id_bulan: idBulan,
      nominal: item.nominal,
      tanggal: parsed.data.tanggal,
      keterangan,
      user_id: req.auth.userId,
      updated_at: ts,
      deleted_at: null
    };
  });
  upsertPembayaranBatch(created);
  for (const pay of created) {
    enqueueSync("pembayaran", pay.id, "upsert", pay);
  }
  const total = created.reduce((s, i) => s + i.nominal, 0);
  writeAudit(
    req.auth,
    "PEMBAYARAN",
    "pembayaran",
    `${kodeTransaksi} \xB7 ${siswa.nis} (${siswa.nama}) \xB7 ${created.length} item \xB7 Rp ${total.toLocaleString("id-ID")}`
  );
  saveDb();
  res.status(201).json({
    kode_transaksi: kodeTransaksi,
    receipt: buildReceiptFromCode(kodeTransaksi),
    items: enrichPembayaran(created)
  });
});
router5.get("/api/pembayaran/last", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 30);
  const db = getDb();
  const siswaMap = new Map(db.siswa.map((s) => [s.nis, s.nama]));
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));
  const groups = /* @__PURE__ */ new Map();
  const active = getRecentReceiptRows(limit);
  for (const p of active) {
    let g = groups.get(p.kode_transaksi);
    if (!g) {
      if (groups.size >= limit) continue;
      g = {
        kode_transaksi: p.kode_transaksi,
        tanggal: p.tanggal,
        updated_at: p.updated_at,
        nis: p.nis,
        siswa_nama: siswaMap.get(p.nis) || p.nis,
        kelas: p.ket_kelas,
        jenjang: jenjangMap.get(p.id_jenjang) || p.id_jenjang,
        labels: [],
        item_count: 0,
        total: 0,
        kasir: userMap.get(p.user_id) || "Petugas"
      };
      groups.set(p.kode_transaksi, g);
    }
    let lbl = p.jenis === "SPP" && p.id_bulan ? `SPP ${bulanMap.get(p.id_bulan) || p.id_bulan}` : jenisMap.get(p.jenis) || p.jenis;
    if (p.jenis === "SPP" && p.keterangan) {
      if (/bayar sebagian|sebagian|cicil/i.test(p.keterangan)) {
        lbl += " (Bayar Sebagian)";
      } else if (/pelunasan/i.test(p.keterangan)) {
        lbl += " (Pelunasan)";
      }
    }
    g.labels.push(lbl);
    g.item_count += 1;
    g.total += p.nominal;
  }
  res.json(
    [...groups.values()].map((g) => ({
      kode_transaksi: g.kode_transaksi,
      tanggal: g.tanggal,
      nis: g.nis,
      siswa_nama: g.siswa_nama,
      kelas: g.kelas,
      jenjang: g.jenjang,
      ringkasan: g.labels.slice(0, 3).join(", ") + (g.labels.length > 3 ? ` +${g.labels.length - 3}` : ""),
      item_count: g.item_count,
      total: g.total,
      kasir: g.kasir
    }))
  );
});
router5.get("/api/pembayaran/receipt/:kode", requireAuth, (req, res) => {
  const receipt = buildReceiptFromCode(req.params.kode);
  if (!receipt) {
    res.status(404).json({ error: "Kwitansi tidak ditemukan." });
    return;
  }
  if (req.auth.role === "siswa" && receipt.nis !== req.auth.nisLink) {
    res.status(403).json({ error: "Tidak memiliki akses ke kwitansi ini." });
    return;
  }
  res.json(receipt);
});
router5.get("/api/pembayaran/receipt-day/:nis/:tanggal", requireAuth, (req, res) => {
  const nis = req.params.nis.trim();
  const tanggal = req.params.tanggal.trim().slice(0, 10);
  if (req.auth.role === "siswa" && nis !== req.auth.nisLink) {
    res.status(403).json({ error: "Tidak memiliki akses ke kwitansi siswa lain." });
    return;
  }
  const rows = getPembayaranByNisTanggal(nis, tanggal);
  const receipt = buildReceiptFromRows(rows);
  if (!receipt) {
    res.status(404).json({ error: "Tidak ada transaksi siswa pada tanggal tersebut." });
    return;
  }
  res.json(receipt);
});
router5.get("/api/pembayaran/receipt-item/:id", requireAuth, (req, res) => {
  const row = getPembayaranById(req.params.id.trim());
  if (!row) {
    res.status(404).json({ error: "Item transaksi tidak ditemukan." });
    return;
  }
  if (req.auth.role === "siswa" && row.nis !== req.auth.nisLink) {
    res.status(403).json({ error: "Tidak memiliki akses ke transaksi siswa lain." });
    return;
  }
  res.json(buildReceiptFromRows([row]));
});
router5.delete("/api/pembayaran/receipt/:kode", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const rawReason = req.body?.reason ?? req.query?.reason ?? "";
  const parsedReason = voidPaymentReasonSchema.safeParse({ reason: String(rawReason) });
  if (!parsedReason.success) {
    res.status(400).json({ error: parsedReason.error.issues[0]?.message || "Alasan pembatalan wajib diisi." });
    return;
  }
  const kode = String(req.params.kode || "").trim();
  const rows = getPembayaranByKode(kode);
  if (rows.length === 0) {
    res.status(404).json({ error: "Kwitansi tidak ditemukan atau sudah dibatalkan." });
    return;
  }
  if (rows.some((r) => !canRoleVoidDate(req.auth.role, r.tanggal))) {
    res.status(403).json({
      error: "Bendahara hanya dapat membatalkan transaksi hari ini. Hubungi Admin atau Super Admin untuk transaksi tanggal sebelumnya."
    });
    return;
  }
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const total = rows.reduce((sum, r) => sum + r.nominal, 0);
  softDeletePembayaranByIds(rows.map((r) => r.id), ts);
  const entries = rows.map((row) => ({
    entityType: "pembayaran",
    entityId: row.id,
    operation: "delete",
    payload: { ...row, deleted_at: ts, updated_at: ts }
  }));
  enqueueSyncBatch(entries, 2e3);
  writeAudit(
    req.auth,
    "DELETE",
    "pembayaran",
    `Membatalkan kwitansi ${kode} (${rows.length} item, total Rp ${total.toLocaleString("id-ID")}) \xB7 Alasan: ${parsedReason.data.reason}`
  );
  res.json({ ok: true, voided_count: rows.length });
});
router5.delete("/api/pembayaran/:id", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const rawReason = req.body?.reason ?? req.query?.reason ?? "";
  const parsedReason = voidPaymentReasonSchema.safeParse({ reason: String(rawReason) });
  if (!parsedReason.success) {
    res.status(400).json({ error: parsedReason.error.issues[0]?.message || "Alasan pembatalan wajib diisi." });
    return;
  }
  const row = getPembayaranById(req.params.id);
  if (!row) {
    res.status(404).json({ error: "Transaksi tidak ditemukan." });
    return;
  }
  if (!canRoleVoidDate(req.auth.role, row.tanggal)) {
    res.status(403).json({
      error: "Bendahara hanya dapat membatalkan transaksi hari ini. Hubungi Admin atau Super Admin untuk transaksi tanggal sebelumnya."
    });
    return;
  }
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  softDeletePembayaranByIds([row.id], ts);
  enqueueSync("pembayaran", row.id, "delete", { ...row, deleted_at: ts, updated_at: ts });
  writeAudit(
    req.auth,
    "DELETE",
    "pembayaran",
    `Membatalkan ${row.kode_transaksi} (${row.jenis}) Rp ${row.nominal.toLocaleString("id-ID")} \xB7 Alasan: ${parsedReason.data.reason}`
  );
  res.json({ ok: true });
});
router5.get("/api/kas/:kind", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const kind = req.params.kind;
  if (kind !== "pemasukan" && kind !== "pengeluaran") {
    res.status(404).json({ error: "Jenis kas tidak dikenali." });
    return;
  }
  const db = getDb();
  const start = String(req.query.start || "");
  const end = String(req.query.end || "");
  const jenisMap = new Map(
    (kind === "pemasukan" ? db.jenis_masuk : db.jenis_keluar).map((j) => [j.id, j.nama])
  );
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));
  const rows = listKas(kind, {
    start: start || void 0,
    end: end || void 0,
    orderBy: "desc",
    limit: start || end ? void 0 : 500
  });
  res.json(
    rows.map((r) => ({
      ...r,
      jenis_nama: jenisMap.get(r.id_jenis) || r.id_jenis,
      user_nama: userMap.get(r.user_id) || "Petugas"
    }))
  );
});
router5.post("/api/kas/:kind", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const kind = req.params.kind;
  if (kind !== "pemasukan" && kind !== "pengeluaran") {
    res.status(404).json({ error: "Jenis kas tidak dikenali." });
    return;
  }
  const parsed = kasSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data transaksi kas tidak valid." });
    return;
  }
  const entry = {
    id: crypto5.randomUUID(),
    id_jenis: parsed.data.id_jenis.trim().toUpperCase(),
    nominal: parsed.data.nominal,
    tanggal: parsed.data.tanggal,
    keterangan: parsed.data.keterangan.trim(),
    user_id: req.auth.userId,
    updated_at: (/* @__PURE__ */ new Date()).toISOString(),
    deleted_at: null
  };
  insertKas(kind, entry);
  enqueueSync(kind, entry.id, "upsert", entry);
  writeAudit(req.auth, "CREATE", kind, `${entry.id_jenis} \xB7 ${entry.keterangan} \xB7 Rp ${entry.nominal.toLocaleString("id-ID")}`);
  res.status(201).json(entry);
});
router5.delete("/api/kas/:kind/:id", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const kind = req.params.kind;
  if (kind !== "pemasukan" && kind !== "pengeluaran") {
    res.status(404).json({ error: "Jenis kas tidak dikenali." });
    return;
  }
  const row = getKasById(kind, req.params.id);
  if (!row) {
    res.status(404).json({ error: "Data kas tidak ditemukan." });
    return;
  }
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  softDeleteKas(kind, row.id, ts);
  enqueueSync(kind, row.id, "delete", { ...row, deleted_at: ts, updated_at: ts });
  writeAudit(req.auth, "DELETE", kind, `Menghapus ${row.keterangan} (Rp ${row.nominal})`);
  res.json({ ok: true });
});
var kasPembayaranRoutes_default = router5;

// server/routes/laporanRoutes.ts
import { Router as Router6 } from "express";
import writeXlsxFile2 from "write-excel-file/node";
var router6 = Router6();
function getLatestKelasHistoryByNis(db, tahun) {
  const latest = /* @__PURE__ */ new Map();
  for (const ks of db.kelas_siswa) {
    if (ks.deleted_at || ks.id_tahun !== tahun) continue;
    const prev = latest.get(ks.nis);
    const curKey = `${ks.tgl_upload || ""}|${ks.updated_at || ""}`;
    const prevKey = prev ? `${prev.tgl_upload || ""}|${prev.updated_at || ""}` : "";
    if (!prev || curKey >= prevKey) {
      latest.set(ks.nis, ks);
    }
  }
  return latest;
}
router6.get("/api/laporan", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const today = getServerTodayYmd();
  const start = String(req.query.start || today);
  const end = String(req.query.end || start);
  const jenjang = String(req.query.jenjang || "ALL");
  const jenis = String(req.query.jenis || "ALL");
  const pays = listPembayaran({ start, end, jenjang, jenis, orderBy: "asc" });
  const masukLain = jenjang === "ALL" && jenis === "ALL" ? listKas("pemasukan", { start, end, orderBy: "asc" }) : [];
  const keluar = jenjang === "ALL" && jenis === "ALL" ? listKas("pengeluaran", { start, end, orderBy: "asc" }) : [];
  const jenisBayarMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const jenisMasukMap = new Map(db.jenis_masuk.map((j) => [j.id, j.nama]));
  const jenisKeluarMap = new Map(db.jenis_keluar.map((j) => [j.id, j.nama]));
  const rekapPosMap = /* @__PURE__ */ new Map();
  let totalBayar = 0;
  for (const p of pays) {
    totalBayar += p.nominal;
    const cur = rekapPosMap.get(p.jenis) || {
      kode: p.jenis,
      nama: jenisBayarMap.get(p.jenis) || p.jenis,
      count: 0,
      total: 0
    };
    cur.count += 1;
    cur.total += p.nominal;
    rekapPosMap.set(p.jenis, cur);
  }
  const totalMasukLain = masukLain.reduce((s, p) => s + p.nominal, 0);
  const totalKeluar = keluar.reduce((s, p) => s + p.nominal, 0);
  res.json({
    start,
    end,
    profile: db.school_profile,
    total_pembayaran: totalBayar,
    total_masuk_lain: totalMasukLain,
    total_pemasukan: totalBayar + totalMasukLain,
    total_pengeluaran: totalKeluar,
    saldo_bersih: totalBayar + totalMasukLain - totalKeluar,
    rekap_pos: [...rekapPosMap.values()].sort((a, b) => b.total - a.total),
    pembayaran: enrichPembayaran([...pays].sort((a, b) => a.tanggal.localeCompare(b.tanggal))),
    pemasukan: masukLain.map((r) => ({ ...r, jenis_nama: jenisMasukMap.get(r.id_jenis) || r.id_jenis })),
    pengeluaran: keluar.map((r) => ({ ...r, jenis_nama: jenisKeluarMap.get(r.id_jenis) || r.id_jenis }))
  });
});
router6.get("/api/laporan/siswa", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek", "ttusaha"), (req, res) => {
  const db = getDb();
  const angkatan = String(req.query.angkatan || "ALL");
  const jenjang = String(req.query.jenjang || "ALL");
  const kelas = String(req.query.kelas || "ALL");
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const activeSiswa = db.siswa.filter((s) => !s.deleted_at);
  let list = activeSiswa;
  if (angkatan !== "ALL") list = list.filter((s) => String(s.angkatan) === angkatan);
  if (jenjang !== "ALL") list = list.filter((s) => s.id_jenjang === jenjang);
  if (kelas !== "ALL") list = list.filter((s) => s.kelas === kelas);
  list.sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));
  const angkatanOptions = [...new Set(activeSiswa.map((s) => s.angkatan))].sort((a, b) => b - a);
  const kelasOptions = buildSortedActiveKelasNames(db.kelas || [], activeSiswa);
  res.json({
    profile: db.school_profile,
    angkatan,
    jenjang,
    kelas,
    angkatan_options: angkatanOptions,
    kelas_options: kelasOptions,
    total_siswa: list.length,
    total_potensi_spp: list.reduce((s, r) => s + r.spp_nominal, 0),
    rows: list.map((s) => ({ ...s, jenjang_nama: jenjangMap.get(s.id_jenjang) || s.id_jenjang }))
  });
});
router6.get("/api/laporan/spp", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || "kelas");
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || "TH2627";
  const tahun = String(req.query.tahun || activeTa);
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const tahunLabel = db.tahun_ajaran.find((t) => t.id === tahun)?.label || tahun;
  const kelasOptions = buildSortedActiveKelasNames(
    db.kelas || [],
    db.siswa.filter((s) => !s.deleted_at)
  );
  if (mode === "nis") {
    const nis = String(req.query.nis || "").trim();
    const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at) || null;
    const pays = siswa ? listPembayaran({ nis, idTahun: tahun, jenis: "SPP", orderBy: "asc" }) : [];
    const byBulan = /* @__PURE__ */ new Map();
    for (const p of pays) {
      if (!p.id_bulan) continue;
      const list = byBulan.get(p.id_bulan);
      if (list) list.push(p);
      else byBulan.set(p.id_bulan, [p]);
    }
    const tarif = Math.max(0, Number(siswa?.spp_nominal) || 0);
    const rows2 = db.bulan_akademik.map((b) => {
      const items = byBulan.get(b.id) || [];
      const totalPaid = items.reduce((s, p) => s + p.nominal, 0);
      const isLunas = totalPaid > 0 && (tarif === 0 || totalPaid >= tarif);
      const isCicil = totalPaid > 0 && tarif > 0 && totalPaid < tarif;
      const status = isLunas ? "lunas" : isCicil ? "cicil" : "belum";
      const sisa = isCicil ? tarif - totalPaid : 0;
      const uniqueKelas = [...new Set(items.map((p) => p.ket_kelas).filter(Boolean))];
      const uniqueKodes = [...new Set(items.map((p) => p.kode_transaksi).filter(Boolean))];
      const uniqueDates = [...new Set(items.map((p) => p.tanggal).filter(Boolean))];
      return {
        id_bulan: b.id,
        bulan: b.nama,
        lunas: isLunas,
        cicil: isCicil,
        status,
        tarif,
        sisa,
        cicilan_count: items.length,
        tanggal: items.length > 0 ? items[items.length - 1].tanggal : null,
        tanggal_list: uniqueDates,
        kode_transaksi: uniqueKodes.length > 0 ? uniqueKodes.join(", ") : null,
        ket_kelas: uniqueKelas.length > 0 ? uniqueKelas.join(", ") : null,
        nominal: totalPaid,
        payments: items.map((p) => ({
          id: p.id,
          tanggal: p.tanggal,
          kode_transaksi: p.kode_transaksi,
          ket_kelas: p.ket_kelas,
          nominal: p.nominal,
          keterangan: p.keterangan
        }))
      };
    });
    res.json({
      mode,
      profile: db.school_profile,
      tahun,
      tahun_label: tahunLabel,
      kelas_options: kelasOptions,
      siswa: siswa ? { ...siswa, jenjang_nama: jenjangMap.get(siswa.id_jenjang) || siswa.id_jenjang } : null,
      rows: rows2,
      total: rows2.reduce((s, r) => s + r.nominal, 0),
      total_sisa_cicilan: rows2.reduce((s, r) => s + r.sisa, 0)
    });
    return;
  }
  if (mode === "tanggal") {
    const today = getServerTodayYmd();
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const rows2 = enrichPembayaran(listPembayaran({ jenis: "SPP", start, end, orderBy: "asc" }));
    res.json({
      mode,
      profile: db.school_profile,
      start,
      end,
      kelas_options: kelasOptions,
      rows: rows2,
      total: rows2.reduce((s, r) => s + r.nominal, 0)
    });
    return;
  }
  const kelas = String(req.query.kelas || "ALL");
  const siswaByNis = /* @__PURE__ */ new Map();
  for (const s of db.siswa) {
    const prev = siswaByNis.get(s.nis);
    if (!prev || prev.deleted_at && !s.deleted_at) {
      siswaByNis.set(s.nis, s);
    }
  }
  const latestHistoryByNis = getLatestKelasHistoryByNis(db, tahun);
  let students = [];
  if (kelas !== "ALL") {
    const memberMap = /* @__PURE__ */ new Map();
    for (const [nis, ks] of latestHistoryByNis.entries()) {
      if (ks.nama_kelas === kelas) {
        memberMap.set(nis, siswaByNis.get(nis)?.id_jenjang || "");
      }
    }
    const historicalPays = listPembayaran({ idTahun: tahun, kelas, jenis: "SPP" });
    for (const p of historicalPays) {
      if (!memberMap.has(p.nis)) {
        memberMap.set(p.nis, p.id_jenjang || siswaByNis.get(p.nis)?.id_jenjang || "");
      }
    }
    if (memberMap.size > 0) {
      students = Array.from(memberMap.entries()).map(([nis, fallbackJenjang]) => {
        const s = siswaByNis.get(nis);
        return {
          nis,
          nama: s?.nama || nis,
          id_jenjang: s?.id_jenjang || fallbackJenjang,
          kelas,
          spp_nominal: s?.spp_nominal || 0
        };
      });
    } else if (tahun === activeTa) {
      students = db.siswa.filter((s) => !s.deleted_at && s.kelas === kelas).map((s) => ({
        nis: s.nis,
        nama: s.nama,
        id_jenjang: s.id_jenjang,
        kelas: s.kelas,
        spp_nominal: s.spp_nominal
      }));
    } else {
      students = [];
    }
  } else {
    const includedNis = /* @__PURE__ */ new Set();
    const activeStudents = db.siswa.filter((s) => !s.deleted_at);
    if (tahun === activeTa || latestHistoryByNis.size === 0) {
      for (const s of activeStudents) {
        includedNis.add(s.nis);
        students.push({
          nis: s.nis,
          nama: s.nama,
          id_jenjang: s.id_jenjang,
          kelas: latestHistoryByNis.get(s.nis)?.nama_kelas || s.kelas,
          spp_nominal: s.spp_nominal
        });
      }
    }
    for (const [nis, ks] of latestHistoryByNis.entries()) {
      if (includedNis.has(nis)) continue;
      includedNis.add(nis);
      const s = siswaByNis.get(nis);
      students.push({
        nis,
        nama: s?.nama || nis,
        id_jenjang: s?.id_jenjang || "",
        kelas: ks.nama_kelas,
        spp_nominal: s?.spp_nominal || 0
      });
    }
    if (tahun !== activeTa) {
      const yearPays = listPembayaran({ idTahun: tahun, jenis: "SPP" });
      for (const p of yearPays) {
        if (includedNis.has(p.nis)) continue;
        includedNis.add(p.nis);
        const s = siswaByNis.get(p.nis);
        students.push({
          nis: p.nis,
          nama: s?.nama || p.nis,
          id_jenjang: s?.id_jenjang || p.id_jenjang || "",
          kelas: p.ket_kelas || s?.kelas || "",
          spp_nominal: s?.spp_nominal || 0
        });
      }
    }
  }
  students.sort(
    (a, b) => a.kelas.localeCompare(b.kelas, "id", { numeric: true, sensitivity: "base" }) || a.nama.localeCompare(b.nama, "id", { numeric: true, sensitivity: "base" })
  );
  const payIndex = getSppMatrixByYear(tahun);
  const rows = students.map((s) => {
    const bulanStatus = {};
    let total = 0;
    let lunasCount = 0;
    let cicilCount = 0;
    const tarif = Math.max(0, Number(s.spp_nominal) || 0);
    for (const b of db.bulan_akademik) {
      const val = payIndex.get(`${s.nis}:${b.id}`) || 0;
      bulanStatus[b.id] = val;
      if (val > 0) {
        total += val;
        if (tarif > 0 && val < tarif) {
          cicilCount += 1;
        } else {
          lunasCount += 1;
        }
      }
    }
    return {
      nis: s.nis,
      nama: s.nama,
      kelas: s.kelas,
      jenjang: jenjangMap.get(s.id_jenjang) || s.id_jenjang,
      spp_nominal: s.spp_nominal,
      bulan: bulanStatus,
      lunas_count: lunasCount,
      cicil_count: cicilCount,
      total
    };
  });
  res.json({
    mode: "kelas",
    profile: db.school_profile,
    tahun,
    tahun_label: tahunLabel,
    kelas,
    kelas_options: kelasOptions,
    bulan_list: db.bulan_akademik,
    rows,
    total: rows.reduce((s, r) => s + r.total, 0)
  });
});
router6.get("/api/laporan/lain", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || "tanggal");
  const jenis = String(req.query.jenis || "ALL");
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || "TH2627";
  const tahun = String(req.query.tahun || activeTa);
  const kelasOptions = buildSortedActiveKelasNames(
    db.kelas || [],
    db.siswa.filter((s) => !s.deleted_at)
  );
  let rows = [];
  if (mode === "nis") {
    const nis = String(req.query.nis || "").trim();
    if (nis) {
      rows = listPembayaran({
        nis,
        jenis: jenis !== "ALL" ? jenis : void 0,
        jenisNot: "SPP",
        orderBy: "asc"
      });
    }
  } else if (mode === "kelas") {
    const kelas = String(req.query.kelas || "ALL");
    const allYearRows = listPembayaran({
      idTahun: tahun,
      jenis: jenis !== "ALL" ? jenis : void 0,
      jenisNot: "SPP",
      orderBy: "asc"
    });
    if (kelas === "ALL") {
      rows = allYearRows;
    } else {
      const latestHistoryByNis = getLatestKelasHistoryByNis(db, tahun);
      const memberNis = /* @__PURE__ */ new Set();
      for (const [nis, ks] of latestHistoryByNis.entries()) {
        if (ks.nama_kelas === kelas) memberNis.add(nis);
      }
      if (memberNis.size === 0 && tahun === activeTa) {
        for (const s of db.siswa) {
          if (!s.deleted_at && s.kelas === kelas) memberNis.add(s.nis);
        }
      }
      rows = allYearRows.filter((p) => memberNis.has(p.nis) || p.ket_kelas === kelas).map((p) => ({
        ...p,
        ket_kelas: latestHistoryByNis.get(p.nis)?.nama_kelas || p.ket_kelas || kelas
      }));
    }
  } else {
    const today = getServerTodayYmd();
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const jenjang = String(req.query.jenjang || "ALL");
    rows = listPembayaran({
      start,
      end,
      jenjang,
      jenis: jenis !== "ALL" ? jenis : void 0,
      jenisNot: "SPP",
      orderBy: "asc"
    });
  }
  const enriched = enrichPembayaran(rows);
  res.json({
    mode,
    profile: db.school_profile,
    kelas_options: kelasOptions,
    rows: enriched,
    total: enriched.reduce((s, r) => s + r.nominal, 0)
  });
});
router6.get("/api/laporan/keseluruhan", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || "total_harian");
  const today = getServerTodayYmd();
  const tanggal = String(req.query.tanggal || today);
  const start = mode === "total_harian" || mode === "transaksi_harian" ? tanggal : String(req.query.start || today);
  const end = mode === "total_harian" || mode === "transaksi_harian" ? tanggal : String(req.query.end || start);
  const jenjangFilter = String(req.query.jenjang || "ALL");
  const bulan = String(req.query.bulan || today.slice(5, 7)).padStart(2, "0");
  const tahunKalender = String(req.query.tahun || today.slice(0, 4));
  const filterStart = mode === "bulanan" ? `${tahunKalender}-${bulan}-01` : start;
  const filterEnd = mode === "bulanan" ? `${tahunKalender}-${bulan}-31` : end;
  const pays = listPembayaran({
    start: filterStart,
    end: filterEnd,
    jenjang: mode === "bulanan" ? jenjangFilter : "ALL",
    orderBy: "asc"
  });
  const paysByJenjang = /* @__PURE__ */ new Map();
  let totalBayar = 0;
  for (const p of pays) {
    totalBayar += p.nominal;
    const bucket = paysByJenjang.get(p.id_jenjang);
    if (bucket) bucket.push(p);
    else paysByJenjang.set(p.id_jenjang, [p]);
  }
  const masukLain = mode === "bulanan" && jenjangFilter !== "ALL" ? [] : listKas("pemasukan", { start: filterStart, end: filterEnd, orderBy: "asc" });
  const keluar = mode === "bulanan" && jenjangFilter !== "ALL" ? [] : listKas("pengeluaran", { start: filterStart, end: filterEnd, orderBy: "asc" });
  const jenisBayarMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const jenisMasukMap = new Map(db.jenis_masuk.map((j) => [j.id, j.nama]));
  const jenisKeluarMap = new Map(db.jenis_keluar.map((j) => [j.id, j.nama]));
  const byJenjang = db.jenjang.filter((j) => {
    if (mode === "bulanan" && jenjangFilter !== "ALL" && j.id !== jenjangFilter) return false;
    const hasData = paysByJenjang.has(j.id);
    return j.is_active !== false || hasData;
  }).map((j) => {
    const rawPays = paysByJenjang.get(j.id) || [];
    rawPays.sort((a, b) => a.tanggal.localeCompare(b.tanggal));
    const jPays = enrichPembayaran(rawPays);
    const posMap = /* @__PURE__ */ new Map();
    let subtotal = 0;
    for (const p of jPays) {
      subtotal += p.nominal;
      const cur = posMap.get(p.jenis) || {
        kode: p.jenis,
        nama: p.jenis === "SPP" ? "SPP" : jenisBayarMap.get(p.jenis) || p.jenis,
        count: 0,
        total: 0
      };
      cur.count += 1;
      cur.total += p.nominal;
      posMap.set(p.jenis, cur);
    }
    const rekapPos = [...posMap.values()].sort((a, b) => {
      if (a.kode === "SPP") return -1;
      if (b.kode === "SPP") return 1;
      return a.nama.localeCompare(b.nama);
    });
    return {
      id: j.id,
      nama: j.nama,
      is_active: j.is_active !== false,
      subtotal,
      rekap_pos: rekapPos,
      items: jPays
    };
  });
  const masukLainMap = /* @__PURE__ */ new Map();
  let totalMasukLain = 0;
  for (const m of masukLain) {
    totalMasukLain += m.nominal;
    const cur = masukLainMap.get(m.id_jenis) || {
      kode: m.id_jenis,
      nama: jenisMasukMap.get(m.id_jenis) || m.id_jenis,
      count: 0,
      total: 0
    };
    cur.count += 1;
    cur.total += m.nominal;
    masukLainMap.set(m.id_jenis, cur);
  }
  const totalKeluar = keluar.reduce((s, p) => s + p.nominal, 0);
  res.json({
    mode,
    profile: db.school_profile,
    start: filterStart,
    end: filterEnd,
    bulan,
    tahun: tahunKalender,
    total_pembayaran: totalBayar,
    total_masuk_lain: totalMasukLain,
    total_pemasukan: totalBayar + totalMasukLain,
    total_pengeluaran: totalKeluar,
    saldo_bersih: totalBayar + totalMasukLain - totalKeluar,
    by_jenjang: byJenjang,
    rekap_pemasukan_lain: [...masukLainMap.values()],
    pemasukan: masukLain.map((r) => ({ ...r, jenis_nama: jenisMasukMap.get(r.id_jenis) || r.id_jenis })),
    pengeluaran: keluar.map((r) => ({ ...r, jenis_nama: jenisKeluarMap.get(r.id_jenis) || r.id_jenis }))
  });
});
router6.get("/api/laporan/kas", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const kind = req.query.kind === "pemasukan" ? "pemasukan" : "pengeluaran";
  const today = getServerTodayYmd();
  const start = String(req.query.start || today);
  const end = String(req.query.end || start);
  const jenis = String(req.query.jenis || "ALL");
  const jenisMap = new Map(
    (kind === "pemasukan" ? db.jenis_masuk : db.jenis_keluar).map((j) => [j.id, j.nama])
  );
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));
  const rows = listKas(kind, { start, end, idJenis: jenis, orderBy: "asc" });
  res.json({
    kind,
    start,
    end,
    jenis,
    profile: db.school_profile,
    rows: rows.map((r) => ({
      ...r,
      jenis_nama: jenisMap.get(r.id_jenis) || r.id_jenis,
      user_nama: userMap.get(r.user_id) || "Petugas"
    })),
    total: rows.reduce((s, r) => s + r.nominal, 0)
  });
});
router6.get("/api/laporan/export/xlsx", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), async (req, res) => {
  try {
    const db = getDb();
    const today = getServerTodayYmd();
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const rawStart = String(req.query.start || "");
    const rawEnd = String(req.query.end || "");
    const start = datePattern.test(rawStart) ? rawStart : today;
    const end = datePattern.test(rawEnd) ? rawEnd : start;
    const pays = enrichPembayaran(listPembayaran({ start, end, orderBy: "asc" }));
    const data = [
      xlsHeader(["Tanggal", "No Kwitansi", "NIS", "Nama Siswa", "Kelas", "Pos Bayar", "Bulan", "Nominal", "Keterangan", "Petugas"]),
      ...pays.map((r) => [
        { value: r.tanggal, type: String },
        { value: r.kode_transaksi, type: String },
        { value: r.nis, type: String },
        { value: r.siswa_nama || r.nis, type: String },
        { value: r.ket_kelas, type: String },
        { value: r.jenis_nama || r.jenis, type: String },
        { value: r.bulan_nama || "", type: String },
        { value: r.nominal, type: Number },
        { value: r.keterangan || "", type: String },
        { value: r.user_nama || "", type: String }
      ])
    ];
    const buffer = await writeXlsxFile2(data, {
      sheet: "Laporan Transaksi",
      columns: [
        { width: 12 },
        { width: 18 },
        { width: 14 },
        { width: 24 },
        { width: 12 },
        { width: 20 },
        { width: 12 },
        { width: 14 },
        { width: 26 },
        { width: 16 }
      ]
    }).toBuffer();
    res.setHeader("Content-Type", XLSX_MIME);
    res.setHeader("Content-Disposition", `attachment; filename="laporan-${start}-sd-${end}.xlsx"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Gagal membuat file Excel laporan." });
  }
});
var laporanRoutes_default = router6;

// server/routes/syncRoutes.ts
import crypto6 from "crypto";
import fs5 from "fs";
import path4 from "path";
import { Router as Router7 } from "express";
import { z as z6 } from "zod";
var router7 = Router7();
var syncConfigSchema = z6.object({
  endpoint_url: z6.string().max(300),
  api_token: z6.string().max(200).optional(),
  interval_mode: z6.enum(["manual", "1m", "5m", "15m", "30m", "1h", "6h", "1d", "3d", "7d"]),
  auto_sync_enabled: z6.boolean(),
  offline_simulation: z6.boolean()
});
var SYNC_BUNDLE_FILES = {
  "api_sync.php": "api_sync.php",
  "config.example.php": "config.example.php",
  "schema_mysql.sql": "schema_mysql.sql",
  "README_AAPANEL.md": "README_AAPANEL.md"
};
router7.get("/api/sync/status", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (_req, res) => {
  res.json(getSyncStatusPublic());
});
router7.put("/api/sync/config", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const parsed = syncConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Konfigurasi sinkronisasi tidak valid." });
    return;
  }
  if (parsed.data.endpoint_url.trim()) {
    const check = validateSyncEndpointUrl(parsed.data.endpoint_url);
    if (!check.ok) {
      res.status(400).json({ error: check.reason });
      return;
    }
  }
  const db = getDb();
  db.sync_config.endpoint_url = parsed.data.endpoint_url.trim();
  if (parsed.data.api_token && parsed.data.api_token.trim() !== "") {
    db.sync_config.api_token = parsed.data.api_token.trim();
  }
  db.sync_config.interval_mode = parsed.data.interval_mode;
  db.sync_config.auto_sync_enabled = parsed.data.auto_sync_enabled;
  db.sync_config.offline_simulation = parsed.data.offline_simulation;
  if (parsed.data.offline_simulation) {
    db.sync_config.last_status = "offline";
    db.sync_config.last_message = "Mode Offline aktif \u2014 transaksi ditampung di lokal.";
  }
  writeAudit(
    req.auth,
    "SYNC_CONFIG",
    "sinkronisasi",
    `Interval: ${parsed.data.interval_mode}, auto: ${parsed.data.auto_sync_enabled ? "aktif" : "nonaktif"}`
  );
  saveDb();
  restartSyncScheduler();
  res.json(getSyncStatusPublic());
});
router7.post("/api/sync/generate-token", requireAuth, requireRoles("superadmin", "admin"), (_req, res) => {
  const token = `ks_${crypto6.randomBytes(24).toString("hex")}`;
  res.json({ ok: true, token });
});
router7.post("/api/sync/push", requireAuth, requireRoles("superadmin", "admin", "bendahara"), async (_req, res) => {
  const result = await runPushSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});
router7.post("/api/sync/snapshot", requireAuth, requireRoles("superadmin", "admin"), async (_req, res) => {
  const result = await runFullSnapshotPush();
  res.json({ ...result, status: getSyncStatusPublic() });
});
router7.post("/api/sync/pause", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (_req, res) => {
  const result = pauseSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});
router7.post("/api/sync/resume", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (_req, res) => {
  const result = resumeSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});
router7.post("/api/sync/pull", requireAuth, requireRoles("superadmin", "admin"), async (req, res) => {
  const mode = req.body?.mode === "restore" ? "restore" : "pull";
  const result = await runPullOrRestore(mode);
  if (result.ok) {
    writeAudit(req.auth, mode === "restore" ? "RESTORE_CLOUD" : "PULL_CLOUD", "sinkronisasi", result.message);
    saveDb();
  }
  res.json({ ...result, status: getSyncStatusPublic() });
});
router7.get("/api/sync/backup-local", requireAuth, requireRoles("superadmin", "admin"), async (_req, res) => {
  const db = getDb();
  const dateStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename="backup-kassekolah-${dateStr}.json"`);
  try {
    const headerObj = {
      version: db.version,
      exported_at: (/* @__PURE__ */ new Date()).toISOString(),
      school_profile: db.school_profile,
      jenjang: db.jenjang,
      kelas: db.kelas || [],
      tahun_ajaran: db.tahun_ajaran,
      bulan_akademik: db.bulan_akademik,
      jenis_bayar: db.jenis_bayar,
      jenis_masuk: db.jenis_masuk,
      jenis_keluar: db.jenis_keluar,
      siswa: db.siswa,
      kelas_siswa: db.kelas_siswa
    };
    const prefix = JSON.stringify(headerObj).slice(0, -1);
    res.write(`${prefix},"pembayaran":[`);
    const streamArray = async (runner) => {
      let first = true;
      await runner(1e3, (rows) => {
        if (rows.length === 0) return;
        const piece = rows.map((r) => JSON.stringify(r)).join(",");
        res.write(first ? piece : `,${piece}`);
        first = false;
      });
    };
    await streamArray((size, cb) => forEachPembayaranChunk(size, cb));
    res.write('],"pemasukan":[');
    await streamArray((size, cb) => forEachKasChunk("pemasukan", size, cb));
    res.write('],"pengeluaran":[');
    await streamArray((size, cb) => forEachKasChunk("pengeluaran", size, cb));
    res.end("]}");
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Gagal membuat backup lokal." });
    } else {
      res.end();
    }
  }
});
router7.get("/api/sync/bundle/:file", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const allowed = SYNC_BUNDLE_FILES[req.params.file];
  if (!allowed) {
    res.status(404).json({ error: "File tidak tersedia." });
    return;
  }
  const baseDir = path4.resolve(process.cwd(), "sync-aapanel");
  const fullPath = path4.resolve(baseDir, allowed);
  if (!fullPath.startsWith(baseDir + path4.sep) || !fs5.existsSync(fullPath)) {
    res.status(404).json({ error: "File belum ditemukan di server." });
    return;
  }
  res.setHeader("Content-Disposition", `attachment; filename="${allowed}"`);
  res.sendFile(fullPath);
});
var syncRoutes_default = router7;

// server/routes/maintenanceRoutes.ts
import crypto8 from "crypto";
import express, { Router as Router8 } from "express";
import fs6 from "fs";
import os3 from "os";
import path5 from "path";
import { z as z7 } from "zod";

// server/legacyImporter.ts
import crypto7 from "crypto";
var LEGACY_TARGET_META = [
  { target: "jenjang", label: "Jenjang Pendidikan", adjustmentNote: "Menambahkan status is_active = aktif otomatis" },
  { target: "tahun_ajaran", label: "Tahun Ajaran", adjustmentNote: "Menyesuaikan id_tahun, label, dan status aktif" },
  { target: "jenis_bayar", label: "Jenis Bayar", adjustmentNote: "Menggabungkan kode lama SP menjadi SPP tunggal" },
  { target: "jenis_masuk", label: "Kategori Pemasukan", adjustmentNote: "Menyelaraskan kode & nominal default" },
  { target: "jenis_keluar", label: "Kategori Pengeluaran", adjustmentNote: "Menyelaraskan kode & nominal default" },
  { target: "siswa", label: "Data Siswa", adjustmentNote: "Merampingkan kolom orang tua/alamat/foto kosong" },
  { target: "kelas_siswa", label: "Mapping Kelas Siswa", adjustmentNote: "Memetakan riwayat kelas per tahun ajaran" },
  { target: "pembayaran", label: "Pembayaran Siswa (SPP & Lain)", adjustmentNote: "Menyatukan SP\u2192SPP, format bulan 001A\u2013012L, kode struk, soft-delete" },
  { target: "pemasukan", label: "Pemasukan Lain", adjustmentNote: "Menambahkan UUID, updated_at, dan antrean sync" },
  { target: "pengeluaran", label: "Pengeluaran", adjustmentNote: "Menambahkan UUID, updated_at, dan antrean sync" },
  { target: "school_profile", label: "Profil Sekolah / Kop", adjustmentNote: "Memperbarui nama, alamat, telepon, kop kwitansi" }
];
function isSiswaFilterActive(filter) {
  if (!filter) return false;
  if (filter.jenjang && filter.jenjang.some((j) => j.trim() !== "")) return true;
  if (filter.angkatan && filter.angkatan.length > 0) return true;
  if (typeof filter.angkatan_min === "number" && Number.isFinite(filter.angkatan_min)) return true;
  if (typeof filter.angkatan_max === "number" && Number.isFinite(filter.angkatan_max)) return true;
  return false;
}
var MAX_RESPONSE_BYTES = 25 * 1024 * 1024;
var MAX_REDIRECTS = 4;
var SAFE_IDENT_RE = /^[a-zA-Z0-9_$-]+$/;
function suggestTargetForTable(tableName) {
  const n = tableName.trim().toLowerCase();
  if (n === "jenjang" || n === "tbl_jenjang" || n === "tb_jenjang" || n === "unit" || n === "kelas" || n === "tbl_kelas" || n === "tb_kelas") return "jenjang";
  if (n === "tahun" || n === "tahun_ajaran" || n === "tapel" || n === "thn_ajaran" || n === "tbl_tahun") return "tahun_ajaran";
  if (n === "jenis_bayar" || n === "jenis_pembayaran" || n === "pos_bayar" || n === "jns_bayar") return "jenis_bayar";
  if (n === "jenis_masuk" || n === "jenis_pemasukan" || n === "jns_masuk" || n === "kat_masuk") return "jenis_masuk";
  if (n === "jenis_keluar" || n === "jenis_pengeluaran" || n === "jns_keluar" || n === "kat_keluar") return "jenis_keluar";
  if (n === "siswa" || n === "tbl_siswa" || n === "tb_siswa" || n === "data_siswa") return "siswa";
  if (n === "kelas_siswa" || n === "riwayat_kelas" || n === "mapping_kelas" || n === "tbl_kelas_siswa") return "kelas_siswa";
  if (n === "pembayaran" || n === "bayar" || n === "stor" || n === "tbl_stor" || n === "tb_stor" || n === "spp" || n === "bayar_spp" || n === "pembayaran_spp" || n === "pembayaran_lain" || n === "transaksi" || n === "transaksi_bayar") {
    return "pembayaran";
  }
  if (n === "pemasukan" || n === "kas_masuk" || n === "uang_masuk" || n === "masuk") return "pemasukan";
  if (n === "pengeluaran" || n === "kas_keluar" || n === "uang_keluar" || n === "keluar") return "pengeluaran";
  if (n === "profil" || n === "profile" || n === "setting" || n === "settings" || n === "sekolah" || n === "school_profile" || n === "instansi") {
    return "school_profile";
  }
  return "skip";
}
function getAdjustmentNote(target) {
  if (target === "skip") return "Tidak diimpor";
  return LEGACY_TARGET_META.find((m) => m.target === target)?.adjustmentNote || "";
}
var EphemeralCookieJar = class {
  constructor() {
    this.cookies = /* @__PURE__ */ new Map();
  }
  capture(res) {
    const anyHeaders = res.headers;
    const setCookies = typeof anyHeaders.getSetCookie === "function" ? anyHeaders.getSetCookie() : res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : [];
    for (const raw of setCookies) {
      const firstPart = raw.split(";")[0]?.trim();
      if (!firstPart) continue;
      const eq = firstPart.indexOf("=");
      if (eq <= 0) continue;
      const name = firstPart.slice(0, eq).trim();
      const val = firstPart.slice(eq + 1).trim();
      if (val === "deleted" || val === "") {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
  }
  header() {
    if (this.cookies.size === 0) return "";
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
};
async function readResponseTextBounded(res, maxBytes = MAX_RESPONSE_BYTES) {
  const reader = res.body?.getReader();
  if (!reader) {
    const txt = await res.text();
    if (Buffer.byteLength(txt, "utf8") > maxBytes) {
      throw new Error("Ukuran respons dari phpMyAdmin melebihi batas aman 25 MB.");
    }
    return txt;
  }
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Ukuran respons dari phpMyAdmin melebihi batas aman 25 MB.");
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}
async function pmaFetch(initialUrl, opts) {
  let currentUrl = initialUrl;
  let method = opts.method || "GET";
  let body = opts.body;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 25e3);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const check = validateSyncEndpointUrl(currentUrl);
      if (!check.ok) {
        throw new Error(check.reason);
      }
      const headers = {
        "User-Agent": "KasSekolah-LegacyMigration/1.0",
        Accept: "text/html,application/xhtml+xml,application/json,text/plain,*/*",
        ...opts.headers || {}
      };
      const cookieHdr = opts.jar.header();
      if (cookieHdr) headers.Cookie = cookieHdr;
      if (opts.basicAuth) headers.Authorization = opts.basicAuth;
      const res = await fetch(check.url.toString(), {
        method,
        headers,
        body: method === "POST" ? body : void 0,
        redirect: "manual",
        signal: controller.signal
      });
      opts.jar.capture(res);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        const nextUrl = new URL(loc, check.url).toString();
        const nextCheck = validateSyncEndpointUrl(nextUrl);
        if (!nextCheck.ok) {
          throw new Error(`Redirect diblokir: ${nextCheck.reason}`);
        }
        currentUrl = nextCheck.url.toString();
        if (res.status === 303 || res.status === 302 && method === "POST") {
          method = "GET";
          body = void 0;
          if (opts.headers) delete opts.headers["Content-Type"];
        }
        continue;
      }
      const text = await readResponseTextBounded(res);
      return { res, finalUrl: currentUrl, text };
    }
    throw new Error("Terlalu banyak redirect dari server phpMyAdmin.");
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Koneksi ke phpMyAdmin melewati batas waktu. Periksa URL atau gunakan unggah file .sql/.json.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
function normalizePmaBaseUrl(raw) {
  const trimmed = raw.trim().replace(/\/+$/, "");
  const check = validateSyncEndpointUrl(trimmed);
  if (!check.ok) {
    throw new Error(check.reason);
  }
  const u = check.url;
  u.pathname = u.pathname.replace(/\/index\.php$/i, "");
  u.search = "";
  u.hash = "";
  return u.toString().replace(/\/+$/, "");
}
function extractHiddenInputs(html) {
  const map = /* @__PURE__ */ new Map();
  const inputRe = /<input\b[^>]*>/gi;
  let m;
  while ((m = inputRe.exec(html)) !== null) {
    const tag = m[0];
    const typeMatch = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(tag);
    if (!typeMatch || typeMatch[1].toLowerCase() !== "hidden") continue;
    const nameMatch = /\bname\s*=\s*["']([^"']+)["']/i.exec(tag);
    const valMatch = /\bvalue\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (nameMatch) {
      map.set(nameMatch[1], decodeHtmlEntities(valMatch ? valMatch[1] : ""));
    }
  }
  return map;
}
function extractPmaToken(html) {
  const hidden = extractHiddenInputs(html);
  const t = hidden.get("token");
  if (t) return t;
  const jsToken = /token["']?\s*[:=]\s*["']([a-zA-Z0-9._-]+)["']/i.exec(html);
  return jsToken ? jsToken[1] : "";
}
function decodeHtmlEntities(str) {
  return str.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ");
}
function isLoginPage(html) {
  return /name\s*=\s*["']pma_username["']/i.test(html) && /id\s*=\s*["']login_form["']|pma_password/i.test(html);
}
function detectPmaVersion(html) {
  if (/route=\//i.test(html) || /phpmyadmin\.net.*5\./i.test(html)) return "phpMyAdmin 5.x";
  if (/db_structure\.php/i.test(html) || /export\.php/i.test(html)) return "phpMyAdmin 4.x";
  return "phpMyAdmin";
}
async function openPmaSession(creds) {
  const baseUrl = normalizePmaBaseUrl(creds.pma_url);
  if (!SAFE_IDENT_RE.test(creds.db_name.trim())) {
    throw new Error("Nama database hanya boleh berisi huruf, angka, underscore (_), atau strip (-).");
  }
  const jar = new EphemeralCookieJar();
  let basicAuth;
  let initial = await pmaFetch(`${baseUrl}/index.php`, { jar, timeoutMs: 2e4 });
  if (initial.res.status === 401) {
    basicAuth = `Basic ${Buffer.from(`${creds.username}:${creds.password || ""}`).toString("base64")}`;
    initial = await pmaFetch(`${baseUrl}/index.php`, { jar, basicAuth, timeoutMs: 2e4 });
    if (initial.res.status === 401) {
      throw new Error("Autentikasi HTTP Basic ditolak oleh phpMyAdmin. Periksa username/password.");
    }
  }
  if (!initial.res.ok) {
    throw new Error(`Tidak dapat mengakses phpMyAdmin (HTTP ${initial.res.status}). Pastikan URL mengarah ke halaman phpMyAdmin.`);
  }
  let token = extractPmaToken(initial.text);
  let html = initial.text;
  if (isLoginPage(html)) {
    const hidden = extractHiddenInputs(html);
    const params = new URLSearchParams();
    for (const [k, v] of hidden.entries()) {
      params.set(k, v);
    }
    params.set("pma_username", creds.username);
    params.set("pma_password", creds.password || "");
    if (!params.has("server")) params.set("server", "1");
    if (token) params.set("token", token);
    params.set("target", "index.php");
    const loginRes = await pmaFetch(`${baseUrl}/index.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      jar,
      basicAuth,
      timeoutMs: 2e4
    });
    html = loginRes.text;
    if (isLoginPage(html)) {
      throw new Error("Login phpMyAdmin gagal. Periksa username, password, atau konfigurasi login (cookie/config).");
    }
    token = extractPmaToken(html) || token;
  }
  const isV5 = /route=\//i.test(html) || /route=\//i.test(initial.text);
  return { baseUrl, jar, token, isV5, basicAuth };
}
function parseTablesFromStructureHtml(html, dbName) {
  const seen = /* @__PURE__ */ new Set();
  const results = [];
  const pushTable = (rawName, rowCount) => {
    const name = decodeHtmlEntities(rawName).trim();
    if (!name || !SAFE_IDENT_RE.test(name)) return;
    if (name.toLowerCase() === dbName.toLowerCase()) return;
    if (seen.has(name)) return;
    seen.add(name);
    const target = suggestTargetForTable(name);
    results.push({
      name,
      row_count: rowCount,
      suggested_target: target,
      selected_default: target !== "skip",
      adjustment_note: getAdjustmentNote(target)
    });
  };
  const trRe = /<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi;
  let trMatch;
  while ((trMatch = trRe.exec(html)) !== null) {
    const attrs = trMatch[1] || "";
    const inner = trMatch[2] || "";
    const nameMatch = /\bvalue\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']selected_tbl\[\]["']/i.exec(inner) || /name\s*=\s*["']selected_tbl\[\]["'][^>]*\bvalue\s*=\s*["']([^"']+)["']/i.exec(inner) || /\btable=([a-zA-Z0-9_$-]+)/i.exec(inner) || /data-filter-row\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (!nameMatch) continue;
    const rawName = decodeURIComponent(nameMatch[1].replace(/\+/g, " "));
    const countMatch = /class\s*=\s*["'][^"']*tbl_rows[^"']*["'][^>]*>\s*(?:~?\s*)?([\d.,\s]+)/i.exec(inner);
    let rowCount = null;
    if (countMatch) {
      const cleaned = countMatch[1].replace(/[^\d]/g, "");
      if (cleaned) rowCount = Number(cleaned);
    }
    pushTable(rawName, rowCount);
  }
  if (results.length === 0) {
    const cbRe = /name\s*=\s*["']selected_tbl\[\]["'][^>]*\bvalue\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = cbRe.exec(html)) !== null) {
      pushTable(m[1], null);
    }
  }
  return results;
}
async function inspectPhpMyAdminTables(creds) {
  const ctx = await openPmaSession(creds);
  const dbEnc = encodeURIComponent(creds.db_name.trim());
  const candidates = ctx.isV5 ? [
    `${ctx.baseUrl}/index.php?route=/database/structure&db=${dbEnc}`,
    `${ctx.baseUrl}/db_structure.php?db=${dbEnc}`
  ] : [
    `${ctx.baseUrl}/db_structure.php?db=${dbEnc}`,
    `${ctx.baseUrl}/index.php?route=/database/structure&db=${dbEnc}`
  ];
  let bestHtml = "";
  let tables = [];
  for (const url of candidates) {
    const resp = await pmaFetch(url, { jar: ctx.jar, basicAuth: ctx.basicAuth, timeoutMs: 25e3 });
    if (!resp.res.ok) continue;
    bestHtml = resp.text;
    const found = parseTablesFromStructureHtml(resp.text, creds.db_name);
    if (found.length > 0) {
      tables = found;
      break;
    }
  }
  if (tables.length === 0) {
    throw new Error(
      `Tidak menemukan tabel di database "${creds.db_name}". Pastikan DB Name benar, user memiliki hak akses, atau gunakan tab "Unggah File Dump (.sql/.json)".`
    );
  }
  return {
    db_name: creds.db_name.trim(),
    pma_version_hint: detectPmaVersion(bestHtml),
    tables
  };
}
async function exportTablesFromPhpMyAdmin(creds, tableNames, onPhase) {
  const validTables = tableNames.filter((t) => SAFE_IDENT_RE.test(t));
  if (validTables.length === 0) {
    throw new Error("Tidak ada nama tabel valid yang dipilih.");
  }
  onPhase?.("Menghubungkan ke server phpMyAdmin...");
  const ctx = await openPmaSession(creds);
  const dbName = creds.db_name.trim();
  const dbEnc = encodeURIComponent(dbName);
  const exportPageUrl = ctx.isV5 ? `${ctx.baseUrl}/index.php?route=/database/export&db=${dbEnc}` : `${ctx.baseUrl}/db_export.php?db=${dbEnc}`;
  const pageResp = await pmaFetch(exportPageUrl, { jar: ctx.jar, basicAuth: ctx.basicAuth, timeoutMs: 25e3 });
  const exportToken = extractPmaToken(pageResp.text) || ctx.token;
  const params = new URLSearchParams();
  params.set("db", dbName);
  params.set("export_type", "database");
  params.set("export_method", "custom");
  params.set("quick_or_custom", "custom");
  params.set("output_format", "astext");
  params.set("what", "sql");
  params.set("compression", "none");
  params.set("sql_include_comments", "0");
  params.set("sql_header_comment", "");
  params.set("sql_structure_or_data", "data");
  params.set("sql_type", "INSERT");
  params.set("sql_insert_syntax", "both");
  params.set("sql_max_query_size", "50000");
  params.set("sql_hex_for_binary", "0");
  params.set("sql_utc_time", "0");
  params.set("charset", "utf-8");
  if (exportToken) params.set("token", exportToken);
  for (const tbl of validTables) {
    params.append("table_select[]", tbl);
    params.append("table_data[]", tbl);
  }
  const postUrl = ctx.isV5 ? `${ctx.baseUrl}/index.php?route=/export` : `${ctx.baseUrl}/export.php`;
  onPhase?.(`Mengunduh ${validTables.length} tabel dari phpMyAdmin (format SQL)...`);
  const expResp = await pmaFetch(postUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
    jar: ctx.jar,
    basicAuth: ctx.basicAuth,
    timeoutMs: 6e4
  });
  const text = expResp.text.trim();
  if (/INSERT\s+INTO/i.test(text)) {
    return { format: "sql", content: text };
  }
  onPhase?.("Format SQL kosong, mencoba unduh dalam format JSON...");
  params.set("what", "json");
  const jsonResp = await pmaFetch(postUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
    jar: ctx.jar,
    basicAuth: ctx.basicAuth,
    timeoutMs: 6e4
  });
  const jsonText = jsonResp.text.trim();
  if (jsonText.startsWith("[") && /"type"\s*:\s*"table"/i.test(jsonText)) {
    return { format: "json", content: jsonText };
  }
  if (text.startsWith("<")) {
    throw new Error(
      "phpMyAdmin mengembalikan halaman HTML bukan data ekspor. Pastikan izin ekspor aktif atau unduh file .sql/.json dari phpMyAdmin lalu unggah di tab File Dump."
    );
  }
  return { format: "sql", content: text };
}
function unescapeSqlString(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length) {
      const next = s[i + 1];
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "	";
      else if (next === "0") out += "\0";
      else if (next === "Z") out += "";
      else out += next;
      i++;
    } else {
      out += ch;
    }
  }
  return out;
}
function parseSqlValueToken(raw) {
  const trimmed = raw.trim();
  if (!trimmed || /^null$/i.test(trimmed)) return null;
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    const inner = trimmed.slice(1, -1).replace(/''/g, "'");
    return unescapeSqlString(inner);
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : trimmed;
  }
  return trimmed;
}
function parseTupleValues(tupleStr) {
  const values = [];
  let i = 0;
  const len = tupleStr.length;
  while (i < len) {
    while (i < len && /\s/.test(tupleStr[i])) i++;
    if (i >= len) break;
    if (tupleStr[i] === "'") {
      const start = i;
      i++;
      while (i < len) {
        if (tupleStr[i] === "\\") {
          i += 2;
          continue;
        }
        if (tupleStr[i] === "'") {
          if (tupleStr[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      values.push(parseSqlValueToken(tupleStr.slice(start, i)));
    } else {
      const start = i;
      while (i < len && tupleStr[i] !== ",") i++;
      values.push(parseSqlValueToken(tupleStr.slice(start, i)));
    }
    while (i < len && tupleStr[i] !== ",") i++;
    if (tupleStr[i] === ",") i++;
  }
  return values;
}
function parseSqlDump(sql) {
  const map = /* @__PURE__ */ new Map();
  let i = 0;
  const len = sql.length;
  const skipWhitespaceAndComments = () => {
    while (i < len) {
      if (/\s/.test(sql[i])) {
        i++;
      } else if (sql[i] === "-" && sql[i + 1] === "-") {
        while (i < len && sql[i] !== "\n") i++;
      } else if (sql[i] === "#") {
        while (i < len && sql[i] !== "\n") i++;
      } else if (sql[i] === "/" && sql[i + 1] === "*") {
        i += 2;
        while (i < len && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
        i += 2;
      } else {
        break;
      }
    }
  };
  while (i < len) {
    skipWhitespaceAndComments();
    if (i >= len) break;
    const insertIdx = sql.slice(i, i + 45).search(/^(?:INSERT\s+(?:LOW_PRIORITY\s+|DELAYED\s+|HIGH_PRIORITY\s+)?(?:IGNORE\s+)?|REPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?)INTO\s+/i);
    if (insertIdx === 0) {
      const headerMatch = /^(?:INSERT\s+(?:LOW_PRIORITY\s+|DELAYED\s+|HIGH_PRIORITY\s+)?(?:IGNORE\s+)?|REPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?)INTO\s+(?:`([^`]+)`|([a-zA-Z0-9_$-]+))(?:\.`?([^`\s(]+)`?)?\s*(?:\(([^)]*)\))?\s*VALUES\s*/i.exec(
        sql.slice(i, i + 8e3)
      );
      if (headerMatch) {
        const tableName = (headerMatch[3] || headerMatch[1] || headerMatch[2] || "").trim();
        const colsRaw = headerMatch[4] || "";
        const cols = colsRaw ? colsRaw.split(",").map((c) => c.trim().replace(/^`|`$/g, "").toLowerCase()) : [];
        i += headerMatch[0].length;
        const targetRows = map.get(tableName) || [];
        if (!map.has(tableName)) map.set(tableName, targetRows);
        while (i < len) {
          skipWhitespaceAndComments();
          if (sql[i] !== "(") break;
          i++;
          const tupleStart = i;
          let inQuote2 = false;
          while (i < len) {
            const ch = sql[i];
            if (inQuote2) {
              if (ch === "\\") {
                i += 2;
                continue;
              }
              if (ch === "'") {
                if (sql[i + 1] === "'") {
                  i += 2;
                  continue;
                }
                inQuote2 = false;
              }
            } else {
              if (ch === "'") inQuote2 = true;
              else if (ch === ")") break;
            }
            i++;
          }
          const tupleContent = sql.slice(tupleStart, i);
          i++;
          const vals = parseTupleValues(tupleContent);
          const row = /* @__PURE__ */ new Map();
          vals.forEach((v, idx) => {
            const colKey = cols[idx] || `col_${idx}`;
            row.set(colKey, v);
          });
          targetRows.push(row);
          skipWhitespaceAndComments();
          if (sql[i] === ",") {
            i++;
            continue;
          }
          if (sql[i] === ";") {
            i++;
            break;
          }
          break;
        }
        continue;
      }
    }
    let inQuote = false;
    while (i < len) {
      const ch = sql[i];
      if (inQuote) {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          inQuote = false;
        }
      } else {
        if (ch === "'") inQuote = true;
        else if (ch === ";") {
          i++;
          break;
        }
      }
      i++;
    }
  }
  return map;
}
function parseJsonDump(rawJson) {
  const map = /* @__PURE__ */ new Map();
  const parsed = JSON.parse(rawJson);
  if (!Array.isArray(parsed)) {
    throw new Error("Format JSON export phpMyAdmin tidak valid (harus berupa array).");
  }
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item;
    if (rec.type === "table" && typeof rec.name === "string" && Array.isArray(rec.data)) {
      const rows = [];
      for (const d of rec.data) {
        if (!d || typeof d !== "object") continue;
        const row = /* @__PURE__ */ new Map();
        for (const [k, v] of Object.entries(d)) {
          if (v === null || v === void 0) row.set(k.toLowerCase(), null);
          else if (typeof v === "number" || typeof v === "string") row.set(k.toLowerCase(), v);
          else row.set(k.toLowerCase(), String(v));
        }
        rows.push(row);
      }
      map.set(rec.name, rows);
    }
  }
  return map;
}
function parseAnyDump(content) {
  const trimmed = content.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    return { format: "json", tables: parseJsonDump(trimmed) };
  }
  return { format: "sql", tables: parseSqlDump(trimmed) };
}
var SISWA_NIS_KEYS = ["nis", "nisn", "id_siswa", "no_induk", "siswa_id", "id_sis"];
var SISWA_NAMA_KEYS = ["nama", "nama_siswa", "nm_siswa", "nama_lengkap"];
var SISWA_JENJANG_KEYS = [
  "id_jenjang",
  "jenjang",
  "unit",
  "kode_jenjang",
  "kd_jenjang",
  "jenjang_id",
  "id_unit",
  "kode_unit",
  "nama_jenjang",
  "id_sekolah",
  "sekolah",
  "jenjang_pendidikan",
  "id_kelas",
  // Struktur lama: field id_kelas pada siswa berisi J01, J02, dst. (relasi ke tabel kelas)
  "tingkat",
  "jurusan"
];
var SISWA_ANGKATAN_KEYS = [
  "angkatan",
  "thn_masuk",
  "tahun_masuk",
  "th_masuk",
  "thn_angkatan",
  "tahun_angkatan",
  "id_angkatan",
  "angkatan_siswa",
  "tahun_ajaran",
  "thn_ajaran",
  "id_tahun",
  "tapel",
  "periode"
];
var SISWA_KELAS_KEYS = [
  "ket_kelas",
  "nama_kelas",
  "kelas",
  "rombel",
  "nama_rombel",
  "kls",
  "kelas_siswa"
];
var KELAS_NAMA_KEYS = [
  "nama_kelas",
  "kelas",
  "ket_kelas",
  "rombel",
  "nama_rombel",
  "kls",
  "kelas_siswa",
  "kode_kelas",
  "kd_kelas",
  "id_kelas"
];
var TAHUN_ID_KEYS = [
  "id_tahun",
  "id_tahun_ajaran",
  "tahun_ajaran",
  "tahun_ajar",
  "tahun_akademik",
  "tahun_pelajaran",
  "th_ajaran",
  "thn_ajaran",
  "th_ajar",
  "thn_ajar",
  "thajaran",
  "id_ta",
  "ta",
  "id_tapel",
  "tapel",
  "id_thn",
  "kode_tahun",
  "kd_tahun",
  "tahun",
  "periode"
];
function getTableRows(parsedMap, tableName) {
  const exact = parsedMap.get(tableName);
  if (exact) return exact;
  const lower = tableName.trim().toLowerCase();
  for (const [k, v] of parsedMap.entries()) {
    if (k.trim().toLowerCase() === lower) return v;
  }
  return void 0;
}
function normalizeNisKey(raw) {
  return raw.trim().slice(0, 30);
}
function parseYearFromAny(raw) {
  if (raw === void 0 || raw === null) return 0;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const n = Math.round(raw);
    if (n > 1990 && n < 2100) return n;
    if (n >= 0 && n <= 99) return 2e3 + n;
    return 0;
  }
  const s = String(raw).trim();
  if (!s || s.toLowerCase() === "null") return 0;
  const y4 = /\b(199\d|20\d{2}|2100)\b/.exec(s);
  if (y4) return Number(y4[1]);
  const th = /^(?:TH)?(\d{2})(\d{2})$/i.exec(s);
  if (th) {
    const startYr = 2e3 + Number(th[1]);
    if (startYr > 1990 && startYr < 2100) return startYr;
  }
  if (/^\d{2}$/.test(s)) {
    const yr = 2e3 + Number(s);
    if (yr > 1990 && yr < 2100) return yr;
  }
  const any4 = /(199\d|20\d{2})/.exec(s);
  if (any4) return Number(any4[1]);
  return 0;
}
function pickYear(row, keys, fallback = 0) {
  for (const k of keys) {
    const yr = parseYearFromAny(row.get(k));
    if (yr > 1990 && yr < 2100) return yr;
  }
  return fallback;
}
function pickStr(row, keys) {
  for (const k of keys) {
    const v = row.get(k);
    if (v !== void 0 && v !== null) {
      const s = String(v).trim();
      if (s !== "" && s.toLowerCase() !== "null") return s;
    }
  }
  return "";
}
function parseLegacyNumber(v) {
  if (v === void 0 || v === null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v) : null;
  const raw = String(v).trim();
  if (!raw || raw.toLowerCase() === "null") return null;
  let s = raw.replace(/rp\.?|idr|\s+/gi, "").replace(/[^\d.,-]/g, "");
  if (!s || s === "-") return null;
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  if (hasDot && hasComma) {
    const lastDot = s.lastIndexOf(".");
    const lastComma = s.lastIndexOf(",");
    if (lastComma > lastDot) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
    const n2 = Number(s);
    return Number.isFinite(n2) ? Math.round(n2) : null;
  }
  if (hasDot) {
    if (/^-?\d+\.\d{1,2}$/.test(s)) {
      const n3 = Number(s);
      return Number.isFinite(n3) ? Math.round(n3) : null;
    }
    s = s.replace(/\./g, "");
    const n2 = Number(s);
    return Number.isFinite(n2) ? Math.round(n2) : null;
  }
  if (hasComma) {
    if (/^-?\d+,\d{1,2}$/.test(s)) {
      const n3 = Number(s.replace(",", "."));
      return Number.isFinite(n3) ? Math.round(n3) : null;
    }
    s = s.replace(/,/g, "");
    const n2 = Number(s);
    return Number.isFinite(n2) ? Math.round(n2) : null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : null;
}
function pickNum(row, keys, fallback = 0) {
  for (const k of keys) {
    const parsed = parseLegacyNumber(row.get(k));
    if (parsed !== null) return parsed;
  }
  return fallback;
}
var KAS_NOMINAL_KEYS = [
  "nominal",
  "jumlah",
  "jml",
  "jlh",
  "nilai",
  "biaya",
  "nominal_masuk",
  "nominal_keluar",
  "jml_masuk",
  "jml_keluar",
  "jumlah_masuk",
  "jumlah_keluar",
  "jumlah_uang",
  "jml_uang",
  "uang",
  "uang_masuk",
  "uang_keluar",
  "besar",
  "besaran",
  "harga",
  "total",
  "total_bayar",
  "total_masuk",
  "total_keluar",
  "tot",
  "sub_total",
  "subtotal",
  "kredit",
  "debet",
  "debit",
  "masuk",
  "keluar",
  "rp",
  "rupiah",
  "nom",
  "nilai_transaksi",
  "biaya_keluar",
  "biaya_masuk",
  "amount",
  "bayar",
  "tarif",
  "dana",
  "anggaran",
  "stor",
  "setor"
];
var KAS_NON_AMOUNT_KEY_RE = /^(?:id|tgl|tanggal|date|waktu|time|ket|keterangan|uraian|desk|nama|jenis|jns|kd|kode|no|user|petugas|created|updated|status|th|tahun|bulan|bln|kat|kategori|pos|nip|nis|nik|hp|telp|flag|tipe|type)/i;
var KAS_AMOUNT_HINT_RE = /(?:nom|jml|jlh|juml|uang|biaya|harga|total|tot\b|nilai|kredit|debet|debit|masuk|keluar|bayar|tarif|rupiah|^rp$|besar|subtotal|sub_total|amount|dana|anggaran|stor|setor)/i;
function pickKasNominal(row, preferredKey) {
  if (preferredKey) {
    const parsed = parseLegacyNumber(row.get(preferredKey));
    if (parsed !== null && parsed > 0) return { value: parsed, key: preferredKey };
  }
  for (const k of KAS_NOMINAL_KEYS) {
    if (!row.has(k)) continue;
    const parsed = parseLegacyNumber(row.get(k));
    if (parsed !== null && parsed > 0) return { value: parsed, key: k };
  }
  for (const [k, v] of row.entries()) {
    if (KAS_NON_AMOUNT_KEY_RE.test(k)) continue;
    if (!KAS_AMOUNT_HINT_RE.test(k)) continue;
    const parsed = parseLegacyNumber(v);
    if (parsed !== null && parsed > 0) return { value: parsed, key: k };
  }
  return { value: 0, key: null };
}
function tryParseDate(raw) {
  const s = raw.trim();
  if (!s || /^0{4}-0{2}-0{2}/.test(s) || /^0{1,2}[/-]0{1,2}[/-]0{4}/.test(s)) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s|$)/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  return null;
}
function normalizeDate(raw) {
  return tryParseDate(raw) || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function pickDate(row, keys) {
  for (const key of keys) {
    const val = pickStr(row, [key]);
    const parsed = tryParseDate(val);
    if (parsed) return parsed;
  }
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function normalizeBulanId(raw) {
  const v = raw.trim().toUpperCase();
  if (!v) return null;
  if (/^0\d{2}[A-L]$/.test(v)) return v;
  const byName = {
    JULI: "001A",
    JUL: "001A",
    AGUSTUS: "002B",
    AGU: "002B",
    AUG: "002B",
    SEPTEMBER: "003C",
    SEP: "003C",
    OKTOBER: "004D",
    OKT: "004D",
    OCT: "004D",
    NOVEMBER: "005E",
    NOV: "005E",
    DESEMBER: "006F",
    DES: "006F",
    DEC: "006F",
    JANUARI: "007G",
    JAN: "007G",
    FEBRUARI: "008H",
    FEB: "008H",
    MARET: "009I",
    MAR: "009I",
    APRIL: "010J",
    APR: "010J",
    MEI: "011K",
    MAY: "011K",
    JUNI: "012L",
    JUN: "012L"
  };
  if (byName[v]) return byName[v];
  const byNum = {
    "1": "007G",
    "01": "007G",
    "2": "008H",
    "02": "008H",
    "3": "009I",
    "03": "009I",
    "4": "010J",
    "04": "010J",
    "5": "011K",
    "05": "011K",
    "6": "012L",
    "06": "012L",
    "7": "001A",
    "07": "001A",
    "8": "002B",
    "08": "002B",
    "9": "003C",
    "09": "003C",
    "10": "004D",
    "11": "005E",
    "12": "006F"
  };
  return byNum[v] || null;
}
function stableId(prefix, rawKey) {
  const hash = crypto7.createHash("sha1").update(`${prefix}:${rawKey}`).digest("hex").slice(0, 16);
  return `leg-${prefix}-${hash}`;
}
function normalizeTahunId(raw, fallbackId) {
  const s = raw.trim();
  if (!s) return fallbackId;
  if (/^TH\d{4}$/i.test(s)) return s.toUpperCase();
  const yr = /(\d{4})\D+(\d{4})/.exec(s);
  if (yr) return `TH${yr[1].slice(2)}${yr[2].slice(2)}`;
  const yr2 = /^(?:TA|TH|THN)?\s*(\d{2})\s*[\/\-]\s*(\d{2})$/i.exec(s);
  if (yr2) {
    const y1 = Number(yr2[1]);
    const y2 = Number(yr2[2]);
    if (y2 === y1 + 1 && y1 >= 10 && y1 <= 99) return `TH${yr2[1]}${yr2[2]}`;
  }
  const yr4Compact = /^(?:TA|TH)(\d{2})(\d{2})$/i.exec(s);
  if (yr4Compact) {
    const y1 = Number(yr4Compact[1]);
    const y2 = Number(yr4Compact[2]);
    if (y2 === y1 + 1 && y1 >= 10 && y1 <= 99) return `TH${yr4Compact[1]}${yr4Compact[2]}`;
  }
  if (/^\d{4}$/.test(s)) {
    const y1 = Number(s.slice(0, 2));
    const y2 = Number(s.slice(2, 4));
    if (y2 === y1 + 1 && y1 >= 10 && y1 <= 99) return `TH${s}`;
  }
  return s.slice(0, 12).toUpperCase().replace(/[^A-Z0-9_-]/g, "");
}
function inferTahunIdFromDate(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return "";
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  if (!Number.isInteger(yr) || yr < 1991 || yr > 2099 || mo < 1 || mo > 12) return "";
  const startYr = mo >= 7 ? yr : yr - 1;
  const endYr = startYr + 1;
  return `TH${String(startYr).slice(2)}${String(endYr).slice(2)}`;
}
function extractSiswaFilterOptions(parsedMap, mappings) {
  const jenjangSet = /* @__PURE__ */ new Set();
  const angkatanSet = /* @__PURE__ */ new Set();
  const tahunAjaranSet = /* @__PURE__ */ new Set();
  const payYearSet = /* @__PURE__ */ new Set();
  const targetSiswaNames = mappings ? mappings.filter((m) => m.target === "siswa").map((m) => m.name) : [...parsedMap.keys()].filter((name) => suggestTargetForTable(name) === "siswa");
  for (const name of targetSiswaNames) {
    const rows = getTableRows(parsedMap, name);
    if (!rows) continue;
    for (const r of rows) {
      const rawJ = pickStr(r, SISWA_JENJANG_KEYS);
      if (rawJ) jenjangSet.add(rawJ);
      const rawA = pickYear(r, SISWA_ANGKATAN_KEYS, 0);
      if (rawA > 1990 && rawA < 2100) angkatanSet.add(rawA);
    }
  }
  const targetTaNames = mappings ? mappings.filter((m) => m.target === "tahun_ajaran").map((m) => m.name) : [...parsedMap.keys()].filter((name) => suggestTargetForTable(name) === "tahun_ajaran");
  for (const name of targetTaNames) {
    const rows = getTableRows(parsedMap, name);
    if (!rows) continue;
    for (const r of rows) {
      const rawId = pickStr(r, ["id_tahun", "kode_tahun", "id", "kode"]);
      const label = pickStr(r, ["tahun", "label", "nama_tahun", "tahun_ajaran", "nama"]) || rawId;
      const id = normalizeTahunId(rawId || label, "");
      if (id) tahunAjaranSet.add(id);
    }
  }
  const targetPayNames = mappings ? mappings.filter((m) => m.target === "pembayaran" || m.target === "kelas_siswa").map((m) => m.name) : [...parsedMap.keys()].filter((name) => {
    const t = suggestTargetForTable(name);
    return t === "pembayaran" || t === "kelas_siswa";
  });
  for (const name of targetPayNames) {
    const rows = getTableRows(parsedMap, name);
    if (!rows) continue;
    const isStorTable = name.toLowerCase().includes("stor");
    const dateKeys = isStorTable ? ["tglupdate", "tgl_update", "tanggal", "tgl_bayar", "tgl", "tgl_transaksi", "created_at"] : ["tanggal", "tgl_bayar", "tgl", "tgl_transaksi", "tglupdate", "tgl_update", "created_at"];
    for (const r of rows) {
      const rawTa = pickStr(r, TAHUN_ID_KEYS);
      if (rawTa) {
        const idTa = normalizeTahunId(rawTa, "");
        if (idTa) tahunAjaranSet.add(idTa);
      }
      const parsedDate = tryParseDate(pickStr(r, dateKeys));
      if (parsedDate) {
        const yr = Number(parsedDate.slice(0, 4));
        if (Number.isInteger(yr) && yr > 1990 && yr < 2100) payYearSet.add(yr);
      }
    }
  }
  return {
    jenjang: [...jenjangSet].sort((a, b) => a.localeCompare(b, "id")),
    angkatan: [...angkatanSet].sort((a, b) => b - a),
    tahun_ajaran: [...tahunAjaranSet].sort((a, b) => b.localeCompare(a, "id")),
    pembayaran_years: [...payYearSet].sort((a, b) => b - a)
  };
}
var yieldEventLoop = () => new Promise((resolve) => setImmediate(resolve));
async function normalizeAndImportTables(parsedMap, mappings, source, actor, enqueueForCloud = false, siswaFilter, onProgress) {
  const db = getDb();
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || "TH2627";
  const summaries = [];
  const warnings = [];
  let totalRead = 0;
  let totalInserted = 0;
  let totalUpdated = 0;
  let totalSkipped = 0;
  const jenjangIdMap = new Map(db.jenjang.map((j) => [j.id.toUpperCase(), j.id]));
  const jenjangNameMap = new Map(db.jenjang.map((j) => [j.nama.toLowerCase(), j.id]));
  const resolveJenjangId = (raw) => {
    const clean = raw.trim();
    if (!clean) return db.jenjang[0]?.id || "J01";
    const upper = clean.toUpperCase();
    if (jenjangIdMap.has(upper)) return jenjangIdMap.get(upper);
    if (/^\d{1,2}$/.test(clean)) {
      const padded = `J${clean.padStart(2, "0")}`;
      if (jenjangIdMap.has(padded)) return jenjangIdMap.get(padded);
    }
    const jNumMatch = /^J0*(\d{1,2})$/i.exec(clean);
    if (jNumMatch) {
      const padded = `J${jNumMatch[1].padStart(2, "0")}`;
      if (jenjangIdMap.has(padded)) return jenjangIdMap.get(padded);
    }
    const lower = clean.toLowerCase();
    const byName = jenjangNameMap.get(lower);
    if (byName) return byName;
    for (const j of db.jenjang) {
      const jNameLower = j.nama.toLowerCase();
      const wordRe = new RegExp(`(^|[^a-z0-9])${lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i");
      if (wordRe.test(jNameLower)) return j.id;
    }
    return upper.slice(0, 10);
  };
  const jenjangNumericKey = (val) => {
    const m = /^j?0*(\d{1,2})$/i.exec(val.trim());
    return m ? `num:${Number(m[1])}` : null;
  };
  const filterActive = isSiswaFilterActive(siswaFilter);
  const filterJenjangRaw = (siswaFilter?.jenjang || []).map((j) => j.trim().toLowerCase()).filter(Boolean);
  const filterJenjangSet = new Set(filterJenjangRaw);
  const filterJenjangNumericSet = /* @__PURE__ */ new Set();
  const filterJenjangResolvedNames = /* @__PURE__ */ new Set();
  for (const fj of filterJenjangRaw) {
    const numKey = jenjangNumericKey(fj);
    if (numKey) filterJenjangNumericSet.add(numKey);
    const matchedDb = db.jenjang.find(
      (j) => j.id.toLowerCase() === fj || j.nama.toLowerCase() === fj || numKey !== null && jenjangNumericKey(j.id) === numKey
    );
    if (matchedDb) {
      filterJenjangSet.add(matchedDb.id.toLowerCase());
      filterJenjangResolvedNames.add(matchedDb.nama.trim().toLowerCase());
      const mNum = jenjangNumericKey(matchedDb.id);
      if (mNum) filterJenjangNumericSet.add(mNum);
    }
  }
  const filterAngkatanSet = new Set(
    (siswaFilter?.angkatan || []).filter((n) => Number.isFinite(n))
  );
  const filterAngkatanMin = typeof siswaFilter?.angkatan_min === "number" && Number.isFinite(siswaFilter.angkatan_min) ? siswaFilter.angkatan_min : null;
  const filterAngkatanMax = typeof siswaFilter?.angkatan_max === "number" && Number.isFinite(siswaFilter.angkatan_max) ? siswaFilter.angkatan_max : null;
  const filterRelated = Boolean(filterActive && siswaFilter?.filter_related);
  const onlyExistingSiswa = Boolean(siswaFilter?.only_existing_siswa);
  const filterIdTahunSet = new Set(
    (siswaFilter?.id_tahun || []).map((t) => normalizeTahunId(t, "").toUpperCase()).filter(Boolean)
  );
  const filterPayYearsSet = new Set(
    (siswaFilter?.pembayaran_years || []).filter((y) => Number.isInteger(y) && y > 1990 && y < 2100)
  );
  const hasSiswaTableSelected = mappings.some((m) => m.target === "siswa");
  const existingSiswaNis = new Set(db.siswa.map((s) => normalizeNisKey(s.nis)));
  const keptSiswaNis = /* @__PURE__ */ new Set();
  const filteredOutSiswaNis = /* @__PURE__ */ new Set();
  const jenjangNameByIdLower = new Map(db.jenjang.map((j) => [j.id.toLowerCase(), j.nama.trim().toLowerCase()]));
  const matchesSiswaFilter = (rawJenjang, resolvedId, angkatan) => {
    if (!filterActive) return true;
    if (filterJenjangSet.size > 0) {
      const rawLower = rawJenjang.trim().toLowerCase();
      const idLower = resolvedId.trim().toLowerCase();
      const resolvedName = jenjangNameByIdLower.get(idLower) || "";
      const rawNum = jenjangNumericKey(rawLower);
      const idNum = jenjangNumericKey(idLower);
      const jenjangMatched = rawLower !== "" && filterJenjangSet.has(rawLower) || idLower !== "" && filterJenjangSet.has(idLower) || resolvedName !== "" && filterJenjangSet.has(resolvedName) || rawNum !== null && filterJenjangNumericSet.has(rawNum) || idNum !== null && filterJenjangNumericSet.has(idNum) || rawLower !== "" && filterJenjangResolvedNames.has(rawLower) || rawLower !== "" && [...filterJenjangResolvedNames].some((fn) => {
        const esc = rawLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`, "i").test(fn);
      }) || resolvedName !== "" && filterJenjangResolvedNames.has(resolvedName);
      if (!jenjangMatched) return false;
    }
    if (filterAngkatanSet.size > 0 && !filterAngkatanSet.has(angkatan)) {
      return false;
    }
    if (filterAngkatanMin !== null && angkatan < filterAngkatanMin) {
      return false;
    }
    if (filterAngkatanMax !== null && angkatan > filterAngkatanMax) {
      return false;
    }
    return true;
  };
  const orderedMappings = [...mappings].sort((a, b) => {
    const rank = (t) => {
      if (t === "jenjang" || t === "tahun_ajaran" || t === "jenis_bayar" || t === "jenis_masuk" || t === "jenis_keluar") return 0;
      if (t === "siswa") return 1;
      if (t === "kelas_siswa" || t === "pembayaran") return 2;
      return 3;
    };
    return rank(a.target) - rank(b.target);
  });
  const activeMappings = orderedMappings.filter((m) => m.target !== "skip");
  const totalTables = activeMappings.length;
  let totalRowsAll = 0;
  for (const m of activeMappings) {
    const tblRows = getTableRows(parsedMap, m.name);
    if (tblRows) totalRowsAll += tblRows.length;
  }
  let doneTables = 0;
  let doneRows = 0;
  const ROW_YIELD_CHUNK = 2e3;
  const SYNC_FLUSH_CHUNK = 2e3;
  const pendingSyncBatch = [];
  let queuedTotal = 0;
  let skippedQueueUnchanged = 0;
  const queueForCloud = (entityType, entityId, payload) => {
    if (!enqueueForCloud) return;
    pendingSyncBatch.push({ entityType, entityId, operation: "upsert", payload });
  };
  const flushSyncBatchIfNeeded = async (force = false) => {
    if (!enqueueForCloud || pendingSyncBatch.length === 0) return;
    if (!force && pendingSyncBatch.length < SYNC_FLUSH_CHUNK) return;
    const toFlush = pendingSyncBatch.splice(0, pendingSyncBatch.length);
    for (let i = 0; i < toFlush.length; i += SYNC_FLUSH_CHUNK) {
      const slice = toFlush.slice(i, i + SYNC_FLUSH_CHUNK);
      enqueueSyncBatch(slice, SYNC_FLUSH_CHUNK);
      queuedTotal += slice.length;
      onProgress?.({
        phase: force ? "saving" : "importing",
        done_rows: doneRows,
        total_rows: totalRowsAll,
        done_tables: doneTables,
        total_tables: totalTables,
        message: `Menyimpan antrean sinkronisasi (${queuedTotal.toLocaleString("id-ID")} baris diproses)...`
      });
      await yieldEventLoop();
    }
  };
  const jenjangIdxMap = /* @__PURE__ */ new Map();
  db.jenjang.forEach((j, i) => jenjangIdxMap.set(j.id.toUpperCase(), i));
  const tahunIdxMap = /* @__PURE__ */ new Map();
  db.tahun_ajaran.forEach((t, i) => tahunIdxMap.set(t.id, i));
  const jenisBayarIdxMap = /* @__PURE__ */ new Map();
  db.jenis_bayar.forEach((j, i) => jenisBayarIdxMap.set(j.id, i));
  for (const item of orderedMappings) {
    if (item.target === "skip") continue;
    const rows = getTableRows(parsedMap, item.name);
    if (!rows) {
      warnings.push(`Tabel "${item.name}" tidak ditemukan dalam hasil ekspor.`);
      doneTables++;
      onProgress?.({
        phase: "importing",
        table: item.name,
        target: item.target,
        status: "done",
        rows: 0,
        done_rows: doneRows,
        total_rows: totalRowsAll,
        done_tables: doneTables,
        total_tables: totalTables,
        message: `Tabel ${item.name} dilewati (tidak ditemukan dalam ekspor)`
      });
      await yieldEventLoop();
      continue;
    }
    onProgress?.({
      phase: "importing",
      table: item.name,
      target: item.target,
      status: "active",
      rows: rows.length,
      done_rows: doneRows,
      total_rows: totalRowsAll,
      done_tables: doneTables,
      total_tables: totalTables,
      message: `Memproses tabel ${item.name} (0/${rows.length.toLocaleString("id-ID")} baris)...`
    });
    await yieldEventLoop();
    const summary = {
      source_table: item.name,
      target: item.target,
      read_count: rows.length,
      inserted: 0,
      updated: 0,
      skipped: 0,
      adjustments: []
    };
    const adjSet = /* @__PURE__ */ new Set();
    const addAdj = (txt) => adjSet.add(txt);
    totalRead += rows.length;
    const tableStartDoneRows = doneRows;
    if (item.target === "jenjang") {
      for (const r of rows) {
        const usedLegacyKelasCols = !pickStr(r, ["id_jenjang", "kode_jenjang"]) && Boolean(pickStr(r, ["id_kelas"]));
        const id = pickStr(r, ["id_jenjang", "kode_jenjang", "id_kelas", "id", "kode"]).toUpperCase().slice(0, 10);
        const nama = pickStr(r, ["nama_jenjang", "jenjang", "kelas", "nama", "ket", "keterangan"]);
        if (!id || !nama) {
          summary.skipped++;
          continue;
        }
        if (usedLegacyKelasCols) addAdj("Memetakan struktur lama id_kelas | kelas ke Jenjang (id | nama)");
        const activeRaw = pickStr(r, ["is_active", "aktif", "status"]);
        const isActive = activeRaw ? !["0", "false", "nonaktif", "tidak"].includes(activeRaw.toLowerCase()) : true;
        if (!activeRaw) addAdj("Menambahkan status is_active = aktif otomatis");
        const idx = jenjangIdxMap.get(id) ?? -1;
        const prev = idx >= 0 ? db.jenjang[idx] : void 0;
        const rawKodeSekolah = pickStr(r, ["kode_sekolah", "kd_sekolah"]);
        const kodeSekolah = rawKodeSekolah ? normalizeKodeSekolah(rawKodeSekolah) : normalizeKodeSekolah(prev?.kode_sekolah);
        const rec = { id, nama, kode_sekolah: kodeSekolah, is_active: isActive };
        let changed = true;
        if (idx >= 0 && prev) {
          changed = prev.nama !== rec.nama || prev.is_active !== rec.is_active || normalizeKodeSekolah(prev.kode_sekolah) !== rec.kode_sekolah;
          db.jenjang[idx] = rec;
          summary.updated++;
        } else {
          jenjangIdxMap.set(id, db.jenjang.length);
          db.jenjang.push(rec);
          summary.inserted++;
        }
        jenjangIdMap.set(id, id);
        jenjangNameMap.set(nama.toLowerCase(), id);
        jenjangNameByIdLower.set(id.toLowerCase(), nama.trim().toLowerCase());
        if (changed) {
          queueForCloud("jenjang", rec.id, rec);
        } else if (enqueueForCloud) {
          skippedQueueUnchanged++;
        }
      }
      doneRows = tableStartDoneRows + rows.length;
    } else if (item.target === "tahun_ajaran") {
      for (const r of rows) {
        const rawId = pickStr(r, ["id_tahun", "kode_tahun", "id", "kode"]);
        const label = pickStr(r, ["tahun", "label", "nama_tahun", "tahun_ajaran", "nama"]) || rawId;
        const id = normalizeTahunId(rawId || label, "");
        if (!id || !label) {
          summary.skipped++;
          continue;
        }
        const statusRaw = pickStr(r, ["is_active", "aktif", "status"]);
        const isActive = ["1", "true", "aktif", "y", "ya"].includes(statusRaw.toLowerCase());
        const idx = tahunIdxMap.get(id) ?? -1;
        const rec = { id, label, is_active: isActive };
        let changed = true;
        if (idx >= 0) {
          const prev = db.tahun_ajaran[idx];
          changed = prev.label !== rec.label || prev.is_active !== rec.is_active;
          db.tahun_ajaran[idx] = rec;
          summary.updated++;
        } else {
          tahunIdxMap.set(id, db.tahun_ajaran.length);
          db.tahun_ajaran.push(rec);
          summary.inserted++;
        }
        if (changed) {
          queueForCloud("tahun_ajaran", rec.id, rec);
        } else if (enqueueForCloud) {
          skippedQueueUnchanged++;
        }
      }
      doneRows = tableStartDoneRows + rows.length;
    } else if (item.target === "jenis_bayar") {
      for (const r of rows) {
        let id = pickStr(r, ["id_jenis", "kode", "id", "jenis", "kd_bayar"]).toUpperCase().slice(0, 10);
        if (!id) {
          summary.skipped++;
          continue;
        }
        if (id === "SP") {
          id = "SPP";
          addAdj("Kode SP lama digabung menjadi SPP");
        }
        const nama = pickStr(r, ["nama_jenis", "nama", "jenis_bayar", "uraian", "ket"]) || id;
        const nominal = pickNum(r, ["nominal_default", "nominal", "biaya", "tarif"], 0);
        const ket = pickStr(r, ["ket", "keterangan", "deskripsi"]);
        const rec = { id, nama, nominal_default: nominal, ket, is_spp: id === "SPP" };
        const idx = jenisBayarIdxMap.get(id) ?? -1;
        let changed = true;
        if (idx >= 0) {
          const prev = db.jenis_bayar[idx];
          changed = prev.nama !== rec.nama || prev.nominal_default !== rec.nominal_default || prev.ket !== rec.ket || prev.is_spp !== rec.is_spp;
          db.jenis_bayar[idx] = { ...prev, ...rec, is_spp: id === "SPP" };
          summary.updated++;
        } else {
          jenisBayarIdxMap.set(id, db.jenis_bayar.length);
          db.jenis_bayar.push(rec);
          summary.inserted++;
        }
        if (changed) {
          queueForCloud("jenis_bayar", rec.id, rec);
        } else if (enqueueForCloud) {
          skippedQueueUnchanged++;
        }
      }
      doneRows = tableStartDoneRows + rows.length;
    } else if (item.target === "jenis_masuk" || item.target === "jenis_keluar") {
      const targetList = item.target === "jenis_masuk" ? db.jenis_masuk : db.jenis_keluar;
      const jenisKasIdxMap = /* @__PURE__ */ new Map();
      targetList.forEach((j, i) => jenisKasIdxMap.set(j.id, i));
      for (const r of rows) {
        const id = pickStr(r, ["id_jenis", "kode", "id", "kd_jenis"]).toUpperCase().slice(0, 10);
        if (!id) {
          summary.skipped++;
          continue;
        }
        const nama = pickStr(r, ["nama_jenis", "nama", "jenis", "uraian"]) || id;
        const nominal = pickNum(r, ["nominal_default", "nominal", "jumlah"], 0);
        const ket = pickStr(r, ["ket", "keterangan"]);
        const rec = { id, nama, nominal_default: nominal, ket };
        const idx = jenisKasIdxMap.get(id) ?? -1;
        let changed = true;
        if (idx >= 0) {
          const prev = targetList[idx];
          changed = prev.nama !== rec.nama || prev.nominal_default !== rec.nominal_default || prev.ket !== rec.ket;
          targetList[idx] = rec;
          summary.updated++;
        } else {
          jenisKasIdxMap.set(id, targetList.length);
          targetList.push(rec);
          summary.inserted++;
        }
        if (changed) {
          queueForCloud(item.target, rec.id, rec);
        } else if (enqueueForCloud) {
          skippedQueueUnchanged++;
        }
      }
      doneRows = tableStartDoneRows + rows.length;
    } else if (item.target === "siswa") {
      addAdj("Kolom orang tua/alamat/foto lama yang tidak digunakan otomatis dirampingkan");
      const siswaIdxMap = /* @__PURE__ */ new Map();
      db.siswa.forEach((s, i) => siswaIdxMap.set(s.nis, i));
      let filteredOutCount = 0;
      let missingKeyCount = 0;
      const seenJenjangSample = /* @__PURE__ */ new Set();
      const seenAngkatanSample = /* @__PURE__ */ new Set();
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const nama = pickStr(r, SISWA_NAMA_KEYS);
        if (!nis || !nama) {
          missingKeyCount++;
          summary.skipped++;
        } else {
          const rawJenjang = pickStr(r, SISWA_JENJANG_KEYS);
          const idJenjang = resolveJenjangId(rawJenjang);
          const kelas = pickStr(r, SISWA_KELAS_KEYS) || "-";
          const sppNominal = pickNum(r, ["spp_nominal", "spp", "nominal_spp", "biaya_spp", "iuran"], 0);
          const rawAngkatanVal = pickStr(r, SISWA_ANGKATAN_KEYS);
          const angkatanParsed = pickYear(r, SISWA_ANGKATAN_KEYS, 0);
          const angkatan = angkatanParsed > 1990 && angkatanParsed < 2100 ? angkatanParsed : (/* @__PURE__ */ new Date()).getFullYear();
          if (seenJenjangSample.size < 8) seenJenjangSample.add(rawJenjang || "(kosong)");
          if (seenAngkatanSample.size < 8) seenAngkatanSample.add(rawAngkatanVal || "(kosong)");
          const trimmedNis = normalizeNisKey(nis);
          if (filterActive && !matchesSiswaFilter(rawJenjang, idJenjang, angkatan)) {
            filteredOutSiswaNis.add(trimmedNis);
            filteredOutCount++;
            summary.skipped++;
          } else {
            keptSiswaNis.add(trimmedNis);
            const ttl = pickStr(r, ["ttl", "tempat_tgl_lahir", "tgl_lahir"]);
            const kelRaw = pickStr(r, ["kelamin", "jk", "jenis_kelamin", "gender"]).toUpperCase();
            const kelamin = kelRaw.startsWith("L") ? "L" : kelRaw.startsWith("P") || kelRaw.startsWith("W") ? "P" : "";
            const createdAt = normalizeDate(pickStr(r, ["created_at", "tgl_daftar", "tgl_input"]));
            const rec = {
              nis: trimmedNis,
              nama: nama.slice(0, 120),
              id_jenjang: idJenjang,
              kelas: kelas.slice(0, 40),
              spp_nominal: sppNominal,
              angkatan,
              ttl: ttl.slice(0, 100),
              kelamin,
              created_at: createdAt,
              updated_at: ts,
              deleted_at: null
            };
            const idx = siswaIdxMap.get(rec.nis) ?? -1;
            let changed = true;
            if (idx >= 0) {
              const prev = db.siswa[idx];
              changed = prev.nama !== rec.nama || prev.id_jenjang !== rec.id_jenjang || prev.kelas !== rec.kelas || prev.spp_nominal !== rec.spp_nominal || prev.angkatan !== rec.angkatan || prev.ttl !== rec.ttl || prev.kelamin !== rec.kelamin || prev.deleted_at !== null;
              db.siswa[idx] = changed ? rec : prev;
              summary.updated++;
            } else {
              siswaIdxMap.set(rec.nis, db.siswa.length);
              db.siswa.push(rec);
              summary.inserted++;
            }
            if (changed) {
              queueForCloud("siswa", rec.nis, rec);
              if (pendingSyncBatch.length >= SYNC_FLUSH_CHUNK) await flushSyncBatchIfNeeded(false);
            } else if (enqueueForCloud) {
              skippedQueueUnchanged++;
            }
          }
        }
        if ((rIdx + 1) % ROW_YIELD_CHUNK === 0) {
          doneRows = tableStartDoneRows + rIdx + 1;
          onProgress?.({
            phase: "importing",
            table: item.name,
            target: item.target,
            status: "active",
            rows: rows.length,
            done_rows: doneRows,
            total_rows: totalRowsAll,
            done_tables: doneTables,
            total_tables: totalTables,
            message: `Memproses ${item.name} (${(rIdx + 1).toLocaleString("id-ID")}/${rows.length.toLocaleString("id-ID")} baris)...`
          });
          await yieldEventLoop();
        }
      }
      doneRows = tableStartDoneRows + rows.length;
      if (missingKeyCount > 0) {
        addAdj(`${missingKeyCount} baris siswa dilewati karena kolom NIS/nama kosong`);
      }
      if (filteredOutCount > 0) {
        addAdj(`${filteredOutCount} siswa dilewati karena tidak sesuai filter Jenjang/Angkatan`);
      }
      if (rows.length > 0 && summary.inserted === 0 && summary.updated === 0) {
        const sampleCols = [...rows[0].keys()].slice(0, 12).join(", ");
        const jSample = [...seenJenjangSample].join(", ") || "-";
        const aSample = [...seenAngkatanSample].join(", ") || "-";
        warnings.push(
          `Tabel "${item.name}": 0 siswa lolos impor. Nilai jenjang terdeteksi: [${jSample}], angkatan: [${aSample}]. Kolom sumber: [${sampleCols}].`
        );
      }
    } else if (item.target === "kelas_siswa") {
      const ksIdxById = /* @__PURE__ */ new Map();
      const ksIdxByNisTa = /* @__PURE__ */ new Map();
      db.kelas_siswa.forEach((k, i) => {
        ksIdxById.set(k.id, i);
        if (!k.deleted_at) {
          ksIdxByNisTa.set(`${k.nis}\0${k.id_tahun}`, i);
        }
      });
      const seenNisTaThisTable = /* @__PURE__ */ new Set();
      const collapsedSample = [];
      let relatedSkipped = 0;
      let missingKeyCount = 0;
      let yearSkipped = 0;
      let inferredTaFromDateCount = 0;
      let fallbackActiveTaCount = 0;
      let collapsedSameNisTaCount = 0;
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const namaKelas = pickStr(r, KELAS_NAMA_KEYS);
        if (!nis || !namaKelas) {
          missingKeyCount++;
          summary.skipped++;
        } else {
          const trimmedNis = normalizeNisKey(nis);
          const blockedByFilterRelated = filterRelated && (filteredOutSiswaNis.has(trimmedNis) || hasSiswaTableSelected && !keptSiswaNis.has(trimmedNis) && !existingSiswaNis.has(trimmedNis));
          const blockedByExistingOnly = onlyExistingSiswa && !existingSiswaNis.has(trimmedNis) && !keptSiswaNis.has(trimmedNis);
          if (blockedByFilterRelated || blockedByExistingOnly) {
            relatedSkipped++;
            summary.skipped++;
          } else {
            const rawDateStr = pickStr(r, ["tgl_upload", "tanggal", "tgl_update", "created_at"]);
            const parsedDate = tryParseDate(rawDateStr);
            const tglUpload = parsedDate || normalizeDate(rawDateStr);
            const rawTa = pickStr(r, TAHUN_ID_KEYS);
            let idTahun = normalizeTahunId(rawTa, "");
            if (!idTahun) {
              const inferredTa = parsedDate ? inferTahunIdFromDate(parsedDate) : "";
              if (inferredTa) {
                idTahun = inferredTa;
                inferredTaFromDateCount++;
              } else {
                idTahun = activeTa;
                fallbackActiveTaCount++;
              }
            }
            if (filterIdTahunSet.size > 0 && !filterIdTahunSet.has(idTahun.toUpperCase())) {
              yearSkipped++;
              summary.skipped++;
            } else {
              const rawId = pickStr(r, ["id"]);
              const nisTaKey = `${trimmedNis}\0${idTahun}`;
              let idx = -1;
              if (rawId && ksIdxById.has(rawId)) {
                const candidateIdx = ksIdxById.get(rawId);
                const candidate = db.kelas_siswa[candidateIdx];
                if (candidate && candidate.nis === trimmedNis && candidate.id_tahun === idTahun) {
                  idx = candidateIdx;
                }
              }
              if (idx < 0) {
                idx = ksIdxByNisTa.get(nisTaKey) ?? -1;
              }
              const deterministicId = stableId("ks", `${trimmedNis}|${idTahun}`);
              const safeId = rawId && (!ksIdxById.has(rawId) || idx === ksIdxById.get(rawId)) ? rawId : deterministicId;
              const rec = {
                id: safeId,
                nis: trimmedNis,
                id_tahun: idTahun,
                nama_kelas: namaKelas.slice(0, 40),
                tgl_upload: tglUpload,
                updated_at: ts,
                deleted_at: null
              };
              let changed = true;
              let finalRec = rec;
              if (idx >= 0) {
                if (seenNisTaThisTable.has(nisTaKey)) {
                  collapsedSameNisTaCount++;
                  if (collapsedSample.length < 3) {
                    collapsedSample.push(`${trimmedNis}/${idTahun}`);
                  }
                }
                const prev = db.kelas_siswa[idx];
                finalRec = { ...rec, id: prev.id };
                changed = prev.nis !== finalRec.nis || prev.id_tahun !== finalRec.id_tahun || prev.nama_kelas !== finalRec.nama_kelas || prev.tgl_upload !== finalRec.tgl_upload || prev.deleted_at !== null;
                db.kelas_siswa[idx] = changed ? finalRec : prev;
                ksIdxByNisTa.set(nisTaKey, idx);
                summary.updated++;
              } else {
                const newIdx = db.kelas_siswa.length;
                ksIdxById.set(rec.id, newIdx);
                ksIdxByNisTa.set(nisTaKey, newIdx);
                db.kelas_siswa.push(rec);
                summary.inserted++;
              }
              seenNisTaThisTable.add(nisTaKey);
              if (changed) {
                queueForCloud("kelas_siswa", finalRec.id, finalRec);
                if (pendingSyncBatch.length >= SYNC_FLUSH_CHUNK) await flushSyncBatchIfNeeded(false);
              } else if (enqueueForCloud) {
                skippedQueueUnchanged++;
              }
            }
          }
        }
        if ((rIdx + 1) % ROW_YIELD_CHUNK === 0) {
          doneRows = tableStartDoneRows + rIdx + 1;
          onProgress?.({
            phase: "importing",
            table: item.name,
            target: item.target,
            status: "active",
            rows: rows.length,
            done_rows: doneRows,
            total_rows: totalRowsAll,
            done_tables: doneTables,
            total_tables: totalTables,
            message: `Memproses ${item.name} (${(rIdx + 1).toLocaleString("id-ID")}/${rows.length.toLocaleString("id-ID")} baris)...`
          });
          await yieldEventLoop();
        }
      }
      doneRows = tableStartDoneRows + rows.length;
      if (inferredTaFromDateCount > 0) {
        addAdj(`${inferredTaFromDateCount} baris memakai Tahun Ajaran yang diturunkan dari tanggal upload`);
      }
      if (missingKeyCount > 0) {
        addAdj(`${missingKeyCount} baris mapping dilewati karena kolom NIS/kelas kosong`);
      }
      if (relatedSkipped > 0) {
        addAdj(`${relatedSkipped} mapping kelas dilewati mengikuti filter siswa`);
      }
      if (yearSkipped > 0) {
        addAdj(`${yearSkipped} mapping kelas dilewati karena di luar filter Tahun Ajaran`);
      }
      if (fallbackActiveTaCount > 0) {
        const sampleCols = rows.length > 0 ? [...rows[0].keys()].slice(0, 12).join(", ") : "-";
        warnings.push(
          `Tabel "${item.name}": ${fallbackActiveTaCount} baris tidak memiliki kolom Tahun Ajaran yang dikenali sehingga jatuh ke TA aktif (${activeTa}). Kolom sumber: [${sampleCols}].`
        );
      }
      if (collapsedSameNisTaCount > 0) {
        warnings.push(
          `Tabel "${item.name}": ${collapsedSameNisTaCount} baris menimpa riwayat kelas lain karena memiliki kombinasi (NIS, Tahun Ajaran) yang sama${collapsedSample.length > 0 ? ` (contoh: ${collapsedSample.join(", ")})` : ""}.`
        );
      }
      if (rows.length > 0 && summary.inserted === 0 && summary.updated === 0) {
        const sampleCols = [...rows[0].keys()].slice(0, 12).join(", ");
        warnings.push(
          `Tabel "${item.name}": 0 mapping kelas lolos impor${relatedSkipped > 0 ? " (semua tersaring filter siswa)" : ""}. Kolom sumber: [${sampleCols}].`
        );
      }
    } else if (item.target === "pembayaran") {
      const siswaByNis = /* @__PURE__ */ new Map();
      for (const s of db.siswa) {
        siswaByNis.set(s.nis, s);
        siswaByNis.set(normalizeNisKey(s.nis), s);
      }
      const PAY_FLUSH_CHUNK = 500;
      const payBatch = [];
      const pendingPayById = /* @__PURE__ */ new Map();
      const pendingPayBySppKey = /* @__PURE__ */ new Map();
      const flushPayBatch = () => {
        if (payBatch.length === 0) return;
        upsertPembayaranBatch(payBatch);
        payBatch.length = 0;
        pendingPayById.clear();
        pendingPayBySppKey.clear();
      };
      const isStorTable = item.name.toLowerCase().includes("stor");
      const dateKeys = isStorTable ? ["tglupdate", "tgl_update", "tanggal", "tgl_bayar", "tgl", "tgl_transaksi", "created_at"] : ["tanggal", "tgl_bayar", "tgl", "tgl_transaksi", "tglupdate", "tgl_update", "created_at"];
      let unifiedSpCount = 0;
      let relatedSkipped = 0;
      let yearSkipped = 0;
      let usedTglUpdate = false;
      let convertedBulan = false;
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const nominal = pickNum(r, ["nominal", "jumlah", "bayar", "total"], 0);
        if (!nis || nominal <= 0) {
          summary.skipped++;
        } else {
          const trimmedNis = normalizeNisKey(nis);
          const blockedByFilterRelated = filterRelated && (filteredOutSiswaNis.has(trimmedNis) || hasSiswaTableSelected && !keptSiswaNis.has(trimmedNis) && !existingSiswaNis.has(trimmedNis));
          const blockedByExistingOnly = onlyExistingSiswa && !existingSiswaNis.has(trimmedNis) && !keptSiswaNis.has(trimmedNis);
          if (blockedByFilterRelated || blockedByExistingOnly) {
            relatedSkipped++;
            summary.skipped++;
          } else {
            const rawTanggalStr = pickStr(r, ["tglupdate", "tgl_update"]);
            if (isStorTable && !usedTglUpdate && rawTanggalStr && tryParseDate(rawTanggalStr)) {
              usedTglUpdate = true;
            }
            const tanggal = pickDate(r, dateKeys);
            const idTahun = normalizeTahunId(pickStr(r, TAHUN_ID_KEYS), activeTa);
            const txYear = Number(tanggal.slice(0, 4));
            const outOfTaFilter = filterIdTahunSet.size > 0 && !filterIdTahunSet.has(idTahun.toUpperCase());
            const outOfYearFilter = filterPayYearsSet.size > 0 && !filterPayYearsSet.has(txYear);
            if (outOfTaFilter || outOfYearFilter) {
              yearSkipped++;
              summary.skipped++;
            } else {
              const siswa = siswaByNis.get(trimmedNis) || siswaByNis.get(nis);
              const rawJenis = pickStr(r, ["jenis", "id_jenis", "kd_bayar", "jenis_bayar", "kode_bayar"]) || (item.name.toLowerCase().includes("spp") ? "SPP" : "LAIN");
              let jenis = rawJenis.trim().toUpperCase();
              if (jenis === "SP") {
                jenis = "SPP";
                unifiedSpCount++;
              }
              const rawBulan = pickStr(r, ["id_bulan", "bulan", "bln"]);
              const idBulan = jenis === "SPP" ? normalizeBulanId(rawBulan) : null;
              if (!convertedBulan && rawBulan && idBulan) convertedBulan = true;
              const idJenjang = resolveJenjangId(
                pickStr(r, ["id_jenjang", "jenjang", "unit", "id_kelas"]) || siswa?.id_jenjang || db.jenjang[0]?.id || "J01"
              );
              const ketKelas = pickStr(r, ["ket_kelas", "kelas", "nama_kelas"]) || siswa?.kelas || "-";
              const rawIdBayar = pickStr(r, ["id_bayar", "id_pembayaran", "id", "id_transaksi"]);
              const idBayar = idBulan && jenis === "SPP" ? `${nis}-${idBulan}-${idTahun}` : rawIdBayar || `${nis}-${jenis}-${tanggal}-${rIdx}`;
              const kodeTransaksi = pickStr(r, ["kode_transaksi", "no_kwitansi", "no_struk", "kode", "no_transaksi"]) || `LEG-${tanggal.replace(/-/g, "")}-${nis}`;
              const keterangan = pickStr(r, ["keterangan", "ket", "catatan", "uraian"]);
              const id = stableId("pay", `${item.name}|${rawIdBayar || idBayar}|${tanggal}|${nominal}|${rIdx}`);
              const rec = {
                id,
                kode_transaksi: kodeTransaksi.slice(0, 40),
                id_bayar: idBayar.slice(0, 80),
                nis: nis.slice(0, 30),
                id_jenjang: idJenjang,
                ket_kelas: ketKelas.slice(0, 40),
                id_tahun: idTahun,
                jenis: jenis.slice(0, 10),
                id_bulan: idBulan,
                nominal,
                tanggal,
                keterangan: keterangan.slice(0, 160),
                user_id: actor.userId,
                updated_at: ts,
                deleted_at: null
              };
              const sppKey = idBulan && jenis === "SPP" ? `${trimmedNis}\0${rec.id_tahun}\0${idBulan}` : null;
              const prev = pendingPayById.get(rec.id) ?? (sppKey ? pendingPayBySppKey.get(sppKey) : void 0) ?? getPembayaranById(rec.id, true) ?? (idBulan && jenis === "SPP" ? findActiveSppDuplicate(rec.nis, rec.id_tahun, idBulan) : null);
              let changed = true;
              let finalRec = rec;
              if (prev) {
                finalRec = { ...rec, id: prev.id };
                changed = prev.kode_transaksi !== finalRec.kode_transaksi || prev.id_jenjang !== finalRec.id_jenjang || prev.ket_kelas !== finalRec.ket_kelas || prev.id_tahun !== finalRec.id_tahun || prev.jenis !== finalRec.jenis || prev.id_bulan !== finalRec.id_bulan || prev.nominal !== finalRec.nominal || prev.tanggal !== finalRec.tanggal || prev.keterangan !== finalRec.keterangan || prev.deleted_at !== null;
                if (changed) {
                  payBatch.push(finalRec);
                  pendingPayById.set(finalRec.id, finalRec);
                  if (sppKey) pendingPayBySppKey.set(sppKey, finalRec);
                }
                summary.updated++;
              } else {
                payBatch.push(rec);
                pendingPayById.set(rec.id, rec);
                if (sppKey) pendingPayBySppKey.set(sppKey, rec);
                summary.inserted++;
              }
              if (payBatch.length >= PAY_FLUSH_CHUNK) flushPayBatch();
              if (changed) {
                queueForCloud("pembayaran", finalRec.id, finalRec);
                if (pendingSyncBatch.length >= SYNC_FLUSH_CHUNK) await flushSyncBatchIfNeeded(false);
              } else if (enqueueForCloud) {
                skippedQueueUnchanged++;
              }
            }
          }
        }
        if ((rIdx + 1) % ROW_YIELD_CHUNK === 0) {
          doneRows = tableStartDoneRows + rIdx + 1;
          onProgress?.({
            phase: "importing",
            table: item.name,
            target: item.target,
            status: "active",
            rows: rows.length,
            done_rows: doneRows,
            total_rows: totalRowsAll,
            done_tables: doneTables,
            total_tables: totalTables,
            message: `Memproses ${item.name} (${(rIdx + 1).toLocaleString("id-ID")}/${rows.length.toLocaleString("id-ID")} baris)...`
          });
          await yieldEventLoop();
        }
      }
      flushPayBatch();
      doneRows = tableStartDoneRows + rows.length;
      if (usedTglUpdate) addAdj("Tanggal transaksi diambil dari kolom tglupdate");
      if (convertedBulan) addAdj("Nama/angka bulan SPP dikonversi ke kode akademik 001A\u2013012L");
      if (unifiedSpCount > 0) {
        addAdj(`${unifiedSpCount} transaksi berkode SP lama disatukan ke kode SPP`);
      }
      if (relatedSkipped > 0) {
        addAdj(`${relatedSkipped} transaksi pembayaran dilewati (tidak cocok data siswa)`);
      }
      if (yearSkipped > 0) {
        addAdj(`${yearSkipped} transaksi pembayaran dilewati (di luar filter Tahun Ajaran / Tahun)`);
      }
    } else if (item.target === "pemasukan" || item.target === "pengeluaran") {
      const kasTarget = item.target;
      const KAS_FLUSH_CHUNK = 500;
      const kasBatch = [];
      const pendingKasById = /* @__PURE__ */ new Map();
      const flushKasBatch = () => {
        if (kasBatch.length === 0) return;
        upsertKasBatch(kasTarget, kasBatch);
        kasBatch.length = 0;
        pendingKasById.clear();
      };
      const defaultKode = kasTarget === "pemasukan" ? "LL" : "PU";
      const jenisKeys = [
        "id_jenis",
        "jenis",
        "jenis_masuk",
        "jenis_keluar",
        "jns_masuk",
        "jns_keluar",
        "jns",
        "kode_jenis",
        "kd_jenis",
        "kd_masuk",
        "kd_keluar",
        "kode_masuk",
        "kode_keluar",
        "kategori",
        "id_kategori",
        "kategori_id",
        "kd_kat",
        "kode_kat",
        "id_pos",
        "pos",
        "kode"
      ];
      const dateKeys = [
        "tanggal",
        "tgl",
        "tgl_masuk",
        "tgl_keluar",
        "tgl_transaksi",
        "tgl_trx",
        "tgl_input",
        "tgl_bayar",
        "tgl_catatan",
        "tglupdate",
        "tgl_update",
        "date",
        "waktu",
        "created_at",
        "timestamp"
      ];
      const ketKeys = [
        "keterangan",
        "ket",
        "ket_masuk",
        "ket_keluar",
        "ket_transaksi",
        "uraian",
        "deskripsi",
        "catatan",
        "rincian",
        "perihal",
        "keperluan",
        "memo",
        "detail",
        "nama",
        "nama_transaksi",
        "nama_masuk",
        "nama_keluar",
        "berita",
        "note",
        "judul",
        "item"
      ];
      const rawIdKeys = [
        "id",
        "id_pemasukan",
        "id_pengeluaran",
        "id_masuk",
        "id_keluar",
        "id_kas",
        "id_trx",
        "id_transaksi",
        "no_bukti",
        "no_kwitansi",
        "no_trx",
        "kode_transaksi",
        "no"
      ];
      let preferredNominalKey;
      const usedNominalCols = /* @__PURE__ */ new Set();
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const pickedNom = pickKasNominal(r, preferredNominalKey);
        const nominal = pickedNom.value;
        if (pickedNom.key) {
          usedNominalCols.add(pickedNom.key);
          if (!preferredNominalKey) preferredNominalKey = pickedNom.key;
        }
        if (nominal <= 0) {
          summary.skipped++;
        } else {
          const idJenis = (pickStr(r, jenisKeys) || defaultKode).toUpperCase().slice(0, 10);
          const tanggal = pickDate(r, dateKeys);
          const keterangan = pickStr(r, ketKeys) || idJenis;
          const rawId = pickStr(r, rawIdKeys);
          const id = stableId(item.target === "pemasukan" ? "in" : "out", `${item.name}|${rawId || rIdx}|${tanggal}|${nominal}|${keterangan}`);
          const rec = {
            id,
            id_jenis: idJenis,
            nominal,
            tanggal,
            keterangan: keterangan.slice(0, 160),
            user_id: actor.userId,
            updated_at: ts,
            deleted_at: null
          };
          const prev = pendingKasById.get(rec.id) ?? getKasById(kasTarget, rec.id, true);
          let changed = true;
          if (prev) {
            changed = prev.id_jenis !== rec.id_jenis || prev.nominal !== rec.nominal || prev.tanggal !== rec.tanggal || prev.keterangan !== rec.keterangan || prev.deleted_at !== null;
            if (changed) {
              kasBatch.push(rec);
              pendingKasById.set(rec.id, rec);
            }
            summary.updated++;
          } else {
            kasBatch.push(rec);
            pendingKasById.set(rec.id, rec);
            summary.inserted++;
          }
          if (kasBatch.length >= KAS_FLUSH_CHUNK) flushKasBatch();
          if (changed) {
            queueForCloud(kasTarget, rec.id, rec);
            if (pendingSyncBatch.length >= SYNC_FLUSH_CHUNK) await flushSyncBatchIfNeeded(false);
          } else if (enqueueForCloud) {
            skippedQueueUnchanged++;
          }
        }
        if ((rIdx + 1) % ROW_YIELD_CHUNK === 0) {
          doneRows = tableStartDoneRows + rIdx + 1;
          onProgress?.({
            phase: "importing",
            table: item.name,
            target: item.target,
            status: "active",
            rows: rows.length,
            done_rows: doneRows,
            total_rows: totalRowsAll,
            done_tables: doneTables,
            total_tables: totalTables,
            message: `Memproses ${item.name} (${(rIdx + 1).toLocaleString("id-ID")}/${rows.length.toLocaleString("id-ID")} baris)...`
          });
          await yieldEventLoop();
        }
      }
      flushKasBatch();
      doneRows = tableStartDoneRows + rows.length;
      if (usedNominalCols.size > 0 && !(usedNominalCols.size === 1 && usedNominalCols.has("nominal"))) {
        addAdj(`Kolom nominal diambil dari "${[...usedNominalCols].join(", ")}"`);
      }
      addAdj("Menambahkan UUID unik, updated_at, dan penanda soft-delete");
      if (rows.length > 0 && summary.inserted === 0 && summary.updated === 0) {
        const sampleCols = [...rows[0].keys()].slice(0, 15).join(", ");
        const sampleVals = [...rows[0].entries()].slice(0, 8).map(([k, v]) => `${k}=${String(v ?? "").slice(0, 24)}`).join(", ");
        warnings.push(
          `Tabel "${item.name}": 0 ${item.target} lolos impor (kolom nominal tidak ditemukan atau <= 0). Kolom sumber: [${sampleCols}]. Contoh baris 1: {${sampleVals}}.`
        );
      }
    } else if (item.target === "school_profile") {
      const first = rows[0];
      if (!first) {
        summary.skipped++;
      } else {
        const nama = pickStr(first, ["nama_sekolah", "nama", "sekolah", "instansi"]);
        const alamat = pickStr(first, ["alamat_singkat", "alamat"]);
        const telp = pickStr(first, ["telepon", "telp", "no_telp", "hp"]);
        const kop = pickStr(first, ["header_kop", "kop", "yayasan", "nama_yayasan"]);
        const footer = pickStr(first, ["footer_kwitansi", "footer", "catatan_kwitansi"]);
        if (nama) db.school_profile.nama_sekolah = nama.slice(0, 120);
        if (alamat) db.school_profile.alamat_singkat = alamat.slice(0, 180);
        if (telp) db.school_profile.telepon = telp.slice(0, 40);
        if (kop) db.school_profile.header_kop = kop.slice(0, 120);
        if (footer) db.school_profile.footer_kwitansi = footer.slice(0, 180);
        db.school_profile.updated_at = ts;
        summary.updated++;
        addAdj("Profil sekolah diperbarui tanpa menimpa logo yayasan yang aktif");
      }
      doneRows = tableStartDoneRows + rows.length;
    }
    summary.adjustments = [...adjSet];
    totalInserted += summary.inserted;
    totalUpdated += summary.updated;
    totalSkipped += summary.skipped;
    summaries.push(summary);
    doneTables++;
    onProgress?.({
      phase: "importing",
      table: item.name,
      target: item.target,
      status: "done",
      rows: rows.length,
      done_rows: doneRows,
      total_rows: totalRowsAll,
      done_tables: doneTables,
      total_tables: totalTables,
      message: `Selesai ${item.name} (+${summary.inserted} baru, ~${summary.updated} perbarui)`
    });
    await yieldEventLoop();
  }
  const kelasSourceSummaries = summaries.filter(
    (s) => (s.target === "siswa" || s.target === "kelas_siswa") && (s.inserted > 0 || s.updated > 0)
  );
  let autoAddedKelas = 0;
  let autoLinkedKelas = 0;
  if (kelasSourceSummaries.length > 0) {
    if (!Array.isArray(db.kelas)) db.kelas = [];
    const byName = /* @__PURE__ */ new Map();
    const usedIds = /* @__PURE__ */ new Set();
    for (const k of db.kelas) {
      usedIds.add(k.id);
      const key = k.nama.trim().toLowerCase();
      if (key && !byName.has(key)) byName.set(key, k);
    }
    const ensureKelas = (rawNama, rawJenjang) => {
      const nama = rawNama.trim().slice(0, 40);
      if (!nama || nama === "-") return;
      const key = nama.toLowerCase();
      const existing = byName.get(key);
      if (existing) {
        if (!existing.id_jenjang && rawJenjang) {
          existing.id_jenjang = rawJenjang;
          queueForCloud("kelas", existing.id, existing);
          autoLinkedKelas++;
        }
        return;
      }
      const baseId = buildKelasId(nama);
      let candidate = baseId;
      let seq = 2;
      while (usedIds.has(candidate)) {
        candidate = `${baseId.slice(0, 16)}-${seq}`;
        seq++;
      }
      usedIds.add(candidate);
      const rec = {
        id: candidate,
        nama,
        id_jenjang: rawJenjang || "",
        is_active: true
      };
      db.kelas.push(rec);
      byName.set(key, rec);
      queueForCloud("kelas", rec.id, rec);
      autoAddedKelas++;
    };
    for (const s of db.siswa) {
      if (s.deleted_at) continue;
      ensureKelas(s.kelas, s.id_jenjang || "");
    }
    for (const ks of db.kelas_siswa) {
      if (ks.deleted_at) continue;
      ensureKelas(ks.nama_kelas, "");
    }
    if (autoAddedKelas > 0 || autoLinkedKelas > 0) {
      const lastTarget = kelasSourceSummaries[kelasSourceSummaries.length - 1];
      const parts = [];
      if (autoAddedKelas > 0) parts.push(`+${autoAddedKelas} kelas baru`);
      if (autoLinkedKelas > 0) parts.push(`${autoLinkedKelas} kelas dilengkapi jenjang`);
      lastTarget.adjustments.push(`Master Data Kelas disinkronkan otomatis (${parts.join(", ")})`);
    }
  }
  await flushSyncBatchIfNeeded(true);
  if (enqueueForCloud && skippedQueueUnchanged > 0) {
    warnings.push(
      `${skippedQueueUnchanged.toLocaleString("id-ID")} baris yang datanya tidak berubah dilewati dari antrean sinkronisasi.`
    );
  }
  onProgress?.({
    phase: "saving",
    done_rows: totalRowsAll,
    total_rows: totalRowsAll,
    done_tables: totalTables,
    total_tables: totalTables,
    message: "Menyimpan perubahan ke database SQLite..."
  });
  await yieldEventLoop();
  const tableSummaryTxt = summaries.map((s) => `${s.source_table}\u2192${s.target} (+${s.inserted}/~${s.updated})`).join(", ");
  const filterNoteParts = [];
  if (filterJenjangSet.size > 0) filterNoteParts.push(`jenjang=${[...filterJenjangSet].join("/")}`);
  if (filterAngkatanSet.size > 0) filterNoteParts.push(`angkatan=${[...filterAngkatanSet].sort().join("/")}`);
  if (filterAngkatanMin !== null) filterNoteParts.push(`min=${filterAngkatanMin}`);
  if (filterAngkatanMax !== null) filterNoteParts.push(`max=${filterAngkatanMax}`);
  if (filterIdTahunSet.size > 0) filterNoteParts.push(`ta=${[...filterIdTahunSet].join("/")}`);
  if (filterPayYearsSet.size > 0) filterNoteParts.push(`tahun_bayar=${[...filterPayYearsSet].sort().join("/")}`);
  if (onlyExistingSiswa) filterNoteParts.push("hanya_siswa_ada");
  const filterSuffix = filterNoteParts.length > 0 ? ` (filter: ${filterNoteParts.join(", ")})` : "";
  writeAudit(
    actor,
    source === "phpmyadmin" ? "LEGACY_PULL" : "LEGACY_IMPORT_DUMP",
    "migrasi",
    `Penarikan data lama (${source}): ${totalInserted} baru, ${totalUpdated} diperbarui, ${totalSkipped} dilewati${filterSuffix} [${tableSummaryTxt || "kosong"}]`
  );
  saveDb();
  return {
    ok: true,
    source,
    total_read: totalRead,
    total_inserted: totalInserted,
    total_updated: totalUpdated,
    total_skipped: totalSkipped,
    tables: summaries,
    warnings
  };
}

// server/routes/maintenanceRoutes.ts
var router8 = Router8();
var archiveActionSchema = z7.object({
  id_tahun: z7.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/),
  run_vacuum: z7.boolean().optional()
});
router8.get("/api/system/db-stats", requireAuth, requireRoles("superadmin"), async (_req, res) => {
  try {
    const db = getDb();
    const pageStats = getAppDbPageStats();
    const queueSize = getQueueDbFileSize();
    const archives = await listArchiveFiles();
    const archiveTotalBytes = archives.reduce((sum, a) => sum + a.size_bytes, 0);
    const payCountByTa = countPembayaranByYear();
    const ksCountByTa = /* @__PURE__ */ new Map();
    for (const k of db.kelas_siswa) {
      ksCountByTa.set(k.id_tahun, (ksCountByTa.get(k.id_tahun) || 0) + 1);
    }
    const taMap = /* @__PURE__ */ new Map();
    for (const t of db.tahun_ajaran) {
      taMap.set(t.id, { id: t.id, label: t.label, is_active: Boolean(t.is_active) });
    }
    for (const id of payCountByTa.keys()) {
      if (!taMap.has(id)) taMap.set(id, { id, label: id, is_active: false });
    }
    for (const id of ksCountByTa.keys()) {
      if (!taMap.has(id)) taMap.set(id, { id, label: id, is_active: false });
    }
    const tahunAjaranSummary = [...taMap.values()].sort((a, b) => parseTahunAjaranRank(b) - parseTahunAjaranRank(a)).map((t) => ({
      ...t,
      pembayaran_count: payCountByTa.get(t.id) || 0,
      kelas_siswa_count: ksCountByTa.get(t.id) || 0
    }));
    res.json({
      db_path: getMainDbPath(),
      ...pageStats,
      queue_db_size_bytes: queueSize,
      archive_dir: getArchiveDir(),
      archive_total_bytes: archiveTotalBytes,
      counts: {
        siswa: db.siswa.filter((s) => !s.deleted_at).length,
        kelas: (db.kelas || []).length,
        kelas_siswa: db.kelas_siswa.length,
        pembayaran: countPembayaran(),
        pemasukan: countKas("pemasukan"),
        pengeluaran: countKas("pengeluaran"),
        audit_logs: countAuditLogs()
      },
      tahun_ajaran_summary: tahunAjaranSummary,
      archives
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Gagal membaca statistik database." });
  }
});
router8.post("/api/system/vacuum", requireAuth, requireRoles("superadmin"), (req, res) => {
  try {
    const main = vacuumAppDb();
    const queue = vacuumQueueDb();
    writeAudit(
      req.auth,
      "VACUUM_DB",
      "sistem",
      `Optimasi SQLite selesai. Utama: ${main.before_bytes} \u2192 ${main.after_bytes} byte; Antrian: ${queue.before_bytes} \u2192 ${queue.after_bytes} byte.`
    );
    saveDb();
    res.json({ ok: true, main, queue });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Gagal mengoptimasi database." });
  }
});
router8.post("/api/system/archive", requireAuth, requireRoles("superadmin"), async (req, res) => {
  const parsed = archiveActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Kode tahun ajaran tidak valid." });
    return;
  }
  const db = getDb();
  const idTahun = parsed.data.id_tahun.toUpperCase();
  const taObj = db.tahun_ajaran.find((t) => t.id.toUpperCase() === idTahun);
  if (taObj?.is_active) {
    res.status(400).json({ error: "Tahun ajaran yang sedang aktif tidak boleh diarsipkan." });
    return;
  }
  const payToArchive = getPembayaranByYear(idTahun);
  const ksToArchive = db.kelas_siswa.filter((k) => k.id_tahun.toUpperCase() === idTahun);
  if (payToArchive.length === 0 && ksToArchive.length === 0) {
    res.status(400).json({ error: `Tidak ada data pembayaran atau riwayat kelas untuk TA ${idTahun}.` });
    return;
  }
  try {
    const label = taObj?.label || idTahun;
    const written = await writeArchiveFile(idTahun, label, payToArchive, ksToArchive);
    if (!fs6.existsSync(written.path) || written.size_bytes === 0) {
      throw new Error("Verifikasi file arsip gagal. Data aktif tidak diubah.");
    }
    deletePembayaranByYear(idTahun);
    db.kelas_siswa = db.kelas_siswa.filter((k) => k.id_tahun.toUpperCase() !== idTahun);
    writeAudit(
      req.auth,
      "ARCHIVE_TA",
      "arsip",
      `Mengarsipkan TA ${idTahun} (${label}): ${payToArchive.length} pembayaran, ${ksToArchive.length} riwayat kelas ke ${path5.basename(written.path)}.`
    );
    saveDb();
    const vacuumResult = parsed.data.run_vacuum !== false ? vacuumAppDb() : null;
    res.json({
      ok: true,
      id_tahun: idTahun,
      label,
      archived_pembayaran: payToArchive.length,
      archived_kelas_siswa: ksToArchive.length,
      archive_size_bytes: written.size_bytes,
      vacuum: vacuumResult
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Gagal mengarsipkan tahun ajaran." });
  }
});
router8.get("/api/system/archive/:id_tahun/preview", requireAuth, requireRoles("superadmin"), async (req, res) => {
  const idTahun = req.params.id_tahun.trim().toUpperCase();
  if (!/^[A-Za-z0-9_-]{2,20}$/.test(idTahun)) {
    res.status(400).json({ error: "Kode tahun ajaran tidak valid." });
    return;
  }
  try {
    const arch = await readArchiveFile(idTahun);
    const totalNominal = arch.pembayaran.filter((p) => !p.deleted_at).reduce((sum, p) => sum + p.nominal, 0);
    res.json({
      id_tahun: arch.id_tahun,
      label: arch.label,
      archived_at: arch.archived_at,
      pembayaran_count: arch.pembayaran.length,
      kelas_siswa_count: arch.kelas_siswa.length,
      total_nominal: totalNominal,
      sample_pembayaran: arch.pembayaran.slice(0, 100)
    });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : "File arsip tidak ditemukan." });
  }
});
router8.post("/api/system/archive/restore", requireAuth, requireRoles("superadmin"), async (req, res) => {
  const parsed = archiveActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Kode tahun ajaran tidak valid." });
    return;
  }
  const idTahun = parsed.data.id_tahun.toUpperCase();
  try {
    const arch = await readArchiveFile(idTahun);
    const db = getDb();
    const restoredPay = insertMissingPembayaran(arch.pembayaran);
    const ksIds = new Set(db.kelas_siswa.map((k) => k.id));
    let restoredKs = 0;
    for (const k of arch.kelas_siswa) {
      if (!ksIds.has(k.id)) {
        db.kelas_siswa.push(k);
        ksIds.add(k.id);
        restoredKs++;
      }
    }
    writeAudit(
      req.auth,
      "RESTORE_ARCHIVE",
      "arsip",
      `Memulihkan arsip TA ${idTahun} (${arch.label}): ${restoredPay} pembayaran, ${restoredKs} riwayat kelas.`
    );
    saveDb();
    deleteArchiveFile(idTahun);
    res.json({
      ok: true,
      id_tahun: idTahun,
      label: arch.label,
      restored_pembayaran: restoredPay,
      restored_kelas_siswa: restoredKs
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Gagal memulihkan arsip." });
  }
});
var legacyCredsSchema = z7.object({
  pma_url: z7.string().min(8).max(400),
  username: z7.string().min(1).max(120),
  password: z7.string().max(200).optional().default(""),
  db_name: z7.string().min(1).max(120)
});
var legacyTargetEnum = z7.enum([
  "skip",
  "jenjang",
  "tahun_ajaran",
  "jenis_bayar",
  "jenis_masuk",
  "jenis_keluar",
  "siswa",
  "kelas_siswa",
  "pembayaran",
  "pemasukan",
  "pengeluaran",
  "school_profile"
]);
var legacyMappingItemSchema = z7.object({
  name: z7.string().min(1).max(120),
  target: legacyTargetEnum
});
var siswaFilterSchema = z7.object({
  jenjang: z7.array(z7.string().trim().max(100)).max(100).nullable().optional(),
  angkatan: z7.array(z7.coerce.number().int().min(1990).max(2100)).max(80).nullable().optional(),
  angkatan_min: z7.coerce.number().int().min(1990).max(2100).nullable().optional(),
  angkatan_max: z7.coerce.number().int().min(1990).max(2100).nullable().optional(),
  filter_related: z7.boolean().optional(),
  id_tahun: z7.array(z7.string().trim().max(20)).max(50).nullable().optional(),
  pembayaran_years: z7.array(z7.coerce.number().int().min(1990).max(2100)).max(50).nullable().optional(),
  only_existing_siswa: z7.boolean().optional()
}).nullable().optional();
var MAX_DUMP_UPLOAD_BYTES = 250 * 1024 * 1024;
var TEMP_DUMP_TTL_MS = 30 * 60 * 1e3;
var TEMP_DUMP_DIR = path5.join(os3.tmpdir(), "kassekolah_dumps");
var tempDumpStore = /* @__PURE__ */ new Map();
function removeTempDump(id) {
  const entry = tempDumpStore.get(id);
  if (!entry) return;
  tempDumpStore.delete(id);
  try {
    if (fs6.existsSync(entry.filePath)) fs6.unlinkSync(entry.filePath);
  } catch {
  }
}
function cleanupExpiredTempDumps() {
  const now = Date.now();
  for (const [id, entry] of tempDumpStore.entries()) {
    if (entry.expiresAt <= now) removeTempDump(id);
  }
}
setInterval(cleanupExpiredTempDumps, 5 * 60 * 1e3).unref?.();
var createIdleLegacyProgress = () => ({
  active: false,
  phase: "idle",
  source: null,
  current_table: null,
  current_target: null,
  done_rows: 0,
  total_rows: 0,
  done_tables: 0,
  total_tables: 0,
  percent: 0,
  started_at: null,
  eta_seconds: null,
  message: "",
  tables: []
});
var legacyProgress = createIdleLegacyProgress();
var legacyImportStartedMs = 0;
function initLegacyProgress(source, activeMappings) {
  legacyImportStartedMs = 0;
  legacyProgress = {
    active: true,
    phase: source === "phpmyadmin" ? "connecting" : "parsing",
    source,
    current_table: null,
    current_target: null,
    done_rows: 0,
    total_rows: 0,
    done_tables: 0,
    total_tables: activeMappings.length,
    percent: source === "phpmyadmin" ? 4 : 8,
    started_at: (/* @__PURE__ */ new Date()).toISOString(),
    eta_seconds: null,
    message: source === "phpmyadmin" ? "Menghubungkan ke server phpMyAdmin..." : "Membaca & menganalisis file dump...",
    tables: activeMappings.map((m) => ({ name: m.name, target: m.target, status: "pending" }))
  };
}
function updateLegacyProgressFromImporter(evt) {
  if (evt.phase === "importing" && legacyImportStartedMs === 0) {
    legacyImportStartedMs = Date.now();
  }
  const totalTables = Math.max(1, evt.total_tables);
  const totalRows = Math.max(0, evt.total_rows);
  const doneRows = Math.min(totalRows || evt.done_rows, Math.max(0, evt.done_rows));
  let etaSec = null;
  if (evt.phase === "importing" && legacyImportStartedMs > 0 && doneRows >= 100 && totalRows > doneRows) {
    const elapsedSec = (Date.now() - legacyImportStartedMs) / 1e3;
    if (elapsedSec > 0.3) {
      const rate = doneRows / elapsedSec;
      if (rate > 0) etaSec = Math.max(1, Math.round((totalRows - doneRows) / rate));
    }
  } else if (evt.phase === "saving") {
    etaSec = 1;
  }
  if (evt.phase === "saving") {
    legacyProgress = {
      ...legacyProgress,
      phase: "saving",
      current_table: null,
      current_target: null,
      done_rows: totalRows,
      total_rows: totalRows,
      done_tables: evt.total_tables,
      total_tables: evt.total_tables,
      percent: 96,
      eta_seconds: etaSec,
      message: evt.message
    };
    return;
  }
  const ratio = totalRows > 0 ? doneRows / totalRows : evt.done_tables / totalTables;
  const pct = Math.min(94, Math.max(18, Math.round(18 + ratio * 76)));
  legacyProgress = {
    ...legacyProgress,
    phase: "importing",
    current_table: evt.status === "active" ? evt.table || null : legacyProgress.current_table,
    current_target: evt.status === "active" ? evt.target || null : legacyProgress.current_target,
    done_rows: doneRows,
    total_rows: totalRows,
    done_tables: evt.done_tables,
    total_tables: evt.total_tables,
    percent: pct,
    eta_seconds: etaSec,
    message: evt.message,
    tables: legacyProgress.tables.map(
      (t) => t.name === evt.table ? {
        ...t,
        status: evt.status === "done" ? "done" : "active",
        rows: typeof evt.rows === "number" ? evt.rows : t.rows
      } : t
    )
  };
}
router8.get("/api/legacy/targets", requireAuth, requireRoles("superadmin"), (_req, res) => {
  res.json(LEGACY_TARGET_META);
});
router8.post("/api/legacy/inspect", requireAuth, requireRoles("superadmin"), async (req, res) => {
  const parsed = legacyCredsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Lengkapi URL phpMyAdmin, username, dan nama database dengan format yang valid." });
    return;
  }
  try {
    const info = await inspectPhpMyAdminTables({
      pma_url: parsed.data.pma_url,
      username: parsed.data.username,
      password: parsed.data.password || "",
      db_name: parsed.data.db_name
    });
    writeAudit(
      req.auth,
      "LEGACY_INSPECT",
      "migrasi",
      `Membaca daftar tabel aplikasi lama (${info.tables.length} tabel ditemukan). Kredensial tidak disimpan.`
    );
    saveDb();
    res.json(info);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Gagal terhubung ke phpMyAdmin." });
  }
});
router8.get("/api/legacy/progress", requireAuth, requireRoles("superadmin"), (_req, res) => {
  res.json(legacyProgress);
});
var legacyPullSchema = legacyCredsSchema.extend({
  mappings: z7.array(legacyMappingItemSchema).min(1),
  enqueue_cloud: z7.boolean().optional().default(false),
  siswa_filter: siswaFilterSchema
});
router8.post("/api/legacy/pull", requireAuth, requireRoles("superadmin"), async (req, res) => {
  if (legacyProgress.active) {
    res.status(409).json({ error: "Proses migrasi lain masih berjalan. Tunggu hingga selesai." });
    return;
  }
  const parsed = legacyPullSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const hint = issue ? ` (${issue.path.join(".") || "input"}: ${issue.message})` : "";
    res.status(400).json({ error: `Parameter penarikan data tidak valid.${hint}` });
    return;
  }
  const activeMappings = parsed.data.mappings.filter((m) => m.target !== "skip");
  if (activeMappings.length === 0) {
    res.status(400).json({ error: "Pilih minimal satu tabel untuk ditarik." });
    return;
  }
  initLegacyProgress("phpmyadmin", activeMappings);
  try {
    const exported = await exportTablesFromPhpMyAdmin(
      {
        pma_url: parsed.data.pma_url,
        username: parsed.data.username,
        password: parsed.data.password || "",
        db_name: parsed.data.db_name
      },
      activeMappings.map((m) => m.name),
      (phaseMsg) => {
        legacyProgress = {
          ...legacyProgress,
          phase: phaseMsg.toLowerCase().includes("unduh") ? "downloading" : "connecting",
          percent: phaseMsg.toLowerCase().includes("unduh") ? 14 : 6,
          message: phaseMsg
        };
      }
    );
    legacyProgress = {
      ...legacyProgress,
      phase: "parsing",
      percent: 22,
      message: "Membaca & memetakan struktur tabel hasil unduhan..."
    };
    await new Promise((resolve) => setImmediate(resolve));
    const { tables } = parseAnyDump(exported.content);
    const result = await normalizeAndImportTables(
      tables,
      activeMappings.map((m) => ({ name: m.name, target: m.target })),
      "phpmyadmin",
      req.auth,
      parsed.data.enqueue_cloud,
      parsed.data.siswa_filter ?? void 0,
      updateLegacyProgressFromImporter
    );
    legacyProgress = {
      ...legacyProgress,
      active: false,
      phase: "done",
      current_table: null,
      current_target: null,
      done_tables: activeMappings.length,
      total_tables: activeMappings.length,
      percent: 100,
      message: `Migrasi selesai: ${result.total_inserted} baru, ${result.total_updated} diperbarui.`,
      tables: legacyProgress.tables.map((t) => ({ ...t, status: "done" }))
    };
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menarik data dari phpMyAdmin.";
    legacyProgress = {
      ...legacyProgress,
      active: false,
      phase: "error",
      current_table: null,
      current_target: null,
      message: msg
    };
    res.status(400).json({ error: msg });
  } finally {
    legacyProgress.active = false;
  }
});
var legacyDumpParseSchema = z7.object({ content: z7.string().min(10) });
router8.post("/api/legacy/upload-dump", requireAuth, requireRoles("superadmin"), (req, res) => {
  cleanupExpiredTempDumps();
  const rawName = String(req.headers["x-file-name"] || "dump.sql");
  let decodedName = rawName;
  try {
    decodedName = decodeURIComponent(rawName);
  } catch {
    decodedName = "dump.sql";
  }
  const safeName = path5.basename(decodedName).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "dump.sql";
  const ext = path5.extname(safeName).toLowerCase();
  if (ext && ext !== ".sql" && ext !== ".json" && ext !== ".txt") {
    res.status(400).json({ error: "Format file harus .sql atau .json." });
    return;
  }
  fs6.mkdirSync(TEMP_DUMP_DIR, { recursive: true });
  const dumpId = crypto8.randomUUID();
  const filePath = path5.join(TEMP_DUMP_DIR, `${dumpId}.dump`);
  const writeStream = fs6.createWriteStream(filePath);
  let received = 0;
  let aborted = false;
  const fail = (status, error) => {
    if (aborted) return;
    aborted = true;
    writeStream.destroy();
    try {
      if (fs6.existsSync(filePath)) fs6.unlinkSync(filePath);
    } catch {
    }
    if (!res.headersSent) res.status(status).json({ error });
  };
  req.on("data", (chunk) => {
    if (aborted) return;
    received += chunk.length;
    if (received > MAX_DUMP_UPLOAD_BYTES) {
      fail(413, "Ukuran file dump maksimal 250 MB.");
      req.destroy();
      return;
    }
    if (!writeStream.write(chunk)) {
      req.pause();
      writeStream.once("drain", () => req.resume());
    }
  });
  req.on("error", (err) => {
    fail(400, err instanceof Error ? err.message : "Gagal menerima file dump.");
  });
  req.on("end", () => {
    if (aborted) return;
    writeStream.end(() => {
      if (received < 10) {
        fail(400, "File dump kosong atau terlalu kecil.");
        return;
      }
      try {
        const content = fs6.readFileSync(filePath, "utf8");
        const { format, tables } = parseAnyDump(content);
        const discovered = [...tables.entries()].map(([name, rows]) => {
          const target = suggestTargetForTable(name);
          return {
            name,
            row_count: rows.length,
            suggested_target: target,
            selected_default: target !== "skip",
            adjustment_note: getAdjustmentNote(target)
          };
        });
        if (discovered.length === 0) {
          fail(400, "Tidak ada perintah INSERT / data tabel yang ditemukan di file tersebut. Pastikan Anda mengekspor Data dari phpMyAdmin.");
          return;
        }
        tempDumpStore.set(dumpId, {
          id: dumpId,
          filePath,
          fileName: safeName,
          sizeBytes: received,
          expiresAt: Date.now() + TEMP_DUMP_TTL_MS
        });
        res.json({
          dump_id: dumpId,
          file_name: safeName,
          size_bytes: received,
          format,
          tables: discovered,
          siswa_filter_options: extractSiswaFilterOptions(tables)
        });
      } catch (err) {
        fail(400, err instanceof Error ? err.message : "Gagal membaca file dump.");
      }
    });
  });
});
router8.delete("/api/legacy/dump/:id", requireAuth, requireRoles("superadmin"), (req, res) => {
  const id = String(req.params.id || "");
  if (/^[a-f0-9-]{36}$/i.test(id)) removeTempDump(id);
  res.json({ ok: true });
});
router8.post(
  "/api/legacy/parse-dump",
  express.json({ limit: "25mb" }),
  requireAuth,
  requireRoles("superadmin"),
  (req, res) => {
    const parsed = legacyDumpParseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Isi file dump .sql / .json kosong atau tidak valid." });
      return;
    }
    try {
      const { format, tables } = parseAnyDump(parsed.data.content);
      const discovered = [...tables.entries()].map(([name, rows]) => {
        const target = suggestTargetForTable(name);
        return {
          name,
          row_count: rows.length,
          suggested_target: target,
          selected_default: target !== "skip",
          adjustment_note: getAdjustmentNote(target)
        };
      });
      if (discovered.length === 0) {
        res.status(400).json({
          error: "Tidak ada perintah INSERT / data tabel yang ditemukan di file tersebut. Pastikan Anda mengekspor Data dari phpMyAdmin."
        });
        return;
      }
      res.json({ format, tables: discovered, siswa_filter_options: extractSiswaFilterOptions(tables) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Gagal membaca file dump." });
    }
  }
);
var legacyDumpImportSchema = z7.object({
  dump_id: z7.string().uuid().optional(),
  content: z7.string().min(10).optional(),
  mappings: z7.array(legacyMappingItemSchema).min(1),
  enqueue_cloud: z7.boolean().optional().default(false),
  siswa_filter: siswaFilterSchema
}).refine((v) => Boolean(v.dump_id || v.content), {
  message: "Harus menyertakan dump_id atau content."
});
router8.post(
  "/api/legacy/import-dump",
  express.json({ limit: "25mb" }),
  requireAuth,
  requireRoles("superadmin"),
  async (req, res) => {
    if (legacyProgress.active) {
      res.status(409).json({ error: "Proses migrasi lain masih berjalan. Tunggu hingga selesai." });
      return;
    }
    cleanupExpiredTempDumps();
    const parsed = legacyDumpImportSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const hint = issue ? ` (${issue.path.join(".") || "input"}: ${issue.message})` : "";
      res.status(400).json({ error: `Parameter impor dump tidak valid.${hint}` });
      return;
    }
    let rawContent = parsed.data.content || "";
    if (parsed.data.dump_id) {
      const entry = tempDumpStore.get(parsed.data.dump_id);
      if (!entry || !fs6.existsSync(entry.filePath)) {
        res.status(404).json({
          error: "File dump sementara tidak ditemukan atau sudah kedaluwarsa. Silakan pilih ulang file dump."
        });
        return;
      }
      entry.expiresAt = Date.now() + TEMP_DUMP_TTL_MS;
      rawContent = fs6.readFileSync(entry.filePath, "utf8");
    }
    const activeMappings = parsed.data.mappings.filter((m) => m.target !== "skip");
    if (activeMappings.length === 0) {
      res.status(400).json({ error: "Pilih minimal satu tabel untuk diimpor." });
      return;
    }
    initLegacyProgress("dump", activeMappings);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      const { tables } = parseAnyDump(rawContent);
      rawContent = "";
      const result = await normalizeAndImportTables(
        tables,
        activeMappings.map((m) => ({ name: m.name, target: m.target })),
        "dump",
        req.auth,
        parsed.data.enqueue_cloud,
        parsed.data.siswa_filter ?? void 0,
        updateLegacyProgressFromImporter
      );
      legacyProgress = {
        ...legacyProgress,
        active: false,
        phase: "done",
        current_table: null,
        current_target: null,
        done_rows: legacyProgress.total_rows,
        done_tables: activeMappings.length,
        total_tables: activeMappings.length,
        percent: 100,
        eta_seconds: 0,
        message: `Migrasi selesai: ${result.total_inserted} baru, ${result.total_updated} diperbarui.`,
        tables: legacyProgress.tables.map((t) => ({ ...t, status: "done" }))
      };
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mengimpor file dump.";
      legacyProgress = {
        ...legacyProgress,
        active: false,
        phase: "error",
        current_table: null,
        current_target: null,
        eta_seconds: null,
        message: msg
      };
      res.status(400).json({ error: msg });
    } finally {
      legacyProgress.active = false;
    }
  }
);
var TRUNCATABLE_TABLES = [
  { key: "pembayaran", group: "transaksi", label: "Pembayaran Siswa (SPP & Lain)", desc: "Seluruh riwayat pembayaran SPP dan pos pembayaran lain." },
  { key: "pemasukan", group: "transaksi", label: "Pemasukan Lain", desc: "Catatan pemasukan non-siswa (kas masuk)." },
  { key: "pengeluaran", group: "transaksi", label: "Pengeluaran", desc: "Catatan belanja operasional & pengeluaran kas." },
  { key: "receipt_seq", group: "transaksi", label: "Nomor Urut Kwitansi", desc: "Reset penghitung nomor struk TRYYYYMMDDXXXX ke awal." },
  { key: "siswa", group: "operasional", label: "Data Siswa", desc: "Seluruh data induk siswa lokal." },
  { key: "kelas_siswa", group: "operasional", label: "Mapping Kelas Siswa", desc: "Riwayat penempatan kelas siswa per tahun ajaran." },
  { key: "sync_queue", group: "sistem", label: "Antrean Sinkronisasi (SQLite)", desc: "Daftar antrean kirim ke server cloud aaPanel (tersimpan di SQLite)." },
  { key: "audit_logs", group: "sistem", label: "Audit Log", desc: "Riwayat aktivitas pengguna di aplikasi." },
  { key: "jenis_bayar", group: "master", label: "Jenis Bayar (Non-SPP)", desc: "Mengosongkan pos lain; kode utama SPP tetap dipertahankan." },
  { key: "jenis_masuk", group: "master", label: "Kategori Pemasukan", desc: "Daftar kode kategori pemasukan lain." },
  { key: "jenis_keluar", group: "master", label: "Kategori Pengeluaran", desc: "Daftar kode kategori pengeluaran." },
  { key: "jenjang", group: "master", label: "Jenjang Pendidikan", desc: "Daftar unit/jenjang pendidikan." },
  { key: "kelas", group: "master", label: "Data Master Kelas", desc: "Daftar nama kelas master." },
  { key: "tahun_ajaran", group: "master", label: "Tahun Ajaran (Non-Aktif)", desc: "Menghapus tahun ajaran non-aktif; tahun ajaran aktif tetap dipertahankan." }
];
var TRUNCATABLE_KEY_SET = new Set(TRUNCATABLE_TABLES.map((t) => t.key));
function getTableCount(key) {
  const db = getDb();
  switch (key) {
    case "pembayaran":
      return countPembayaran();
    case "pemasukan":
      return countKas("pemasukan");
    case "pengeluaran":
      return countKas("pengeluaran");
    case "receipt_seq":
      return Object.keys(db.receipt_seq).length;
    case "siswa":
      return db.siswa.length;
    case "kelas_siswa":
      return db.kelas_siswa.length;
    case "sync_queue":
      return getQueueCounts().total_count;
    case "audit_logs":
      return countAuditLogs();
    case "jenis_bayar":
      return db.jenis_bayar.filter((j) => j.id !== "SPP" && !j.is_spp).length;
    case "jenis_masuk":
      return db.jenis_masuk.length;
    case "jenis_keluar":
      return db.jenis_keluar.length;
    case "jenjang":
      return db.jenjang.length;
    case "kelas":
      return (db.kelas || []).length;
    case "tahun_ajaran":
      return db.tahun_ajaran.filter((t) => !t.is_active).length;
  }
}
router8.get("/api/admin/db-tables", requireAuth, requireRoles("superadmin"), (_req, res) => {
  res.json(TRUNCATABLE_TABLES.map((t) => ({ ...t, count: getTableCount(t.key) })));
});
var truncateSchema = z7.object({
  tables: z7.array(z7.string().min(1).max(40)).min(1),
  confirm_text: z7.string(),
  password: z7.string().min(1).max(200)
});
router8.post("/api/admin/truncate-tables", requireAuth, requireRoles("superadmin"), async (req, res) => {
  const parsed = truncateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Pilih minimal satu tabel dan masukkan password Super Admin." });
    return;
  }
  if (parsed.data.confirm_text.trim().toUpperCase() !== "KOSONGKAN") {
    res.status(400).json({ error: "Ketik persis kata KOSONGKAN untuk mengonfirmasi penghapusan." });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth.userId);
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  let passOk = false;
  if (user && verifyPassword(parsed.data.password, user.password_hash)) {
    passOk = true;
  } else if (envPass && req.auth.username === "superadmin") {
    const a = Buffer.from(parsed.data.password);
    const b = Buffer.from(envPass);
    passOk = a.length === b.length && crypto8.timingSafeEqual(a, b);
  }
  if (!passOk) {
    res.status(403).json({ error: "Password Super Admin tidak sesuai." });
    return;
  }
  const selected = [...new Set(parsed.data.tables)].filter(
    (k) => TRUNCATABLE_KEY_SET.has(k)
  );
  if (selected.length === 0) {
    res.status(400).json({ error: "Tidak ada tabel valid yang dipilih." });
    return;
  }
  const results = [];
  let auditCleared = false;
  for (const key of selected) {
    const meta = TRUNCATABLE_TABLES.find((t) => t.key === key);
    const before = getTableCount(key);
    switch (key) {
      case "pembayaran":
        truncatePembayaran();
        break;
      case "pemasukan":
        truncateKas("pemasukan");
        break;
      case "pengeluaran":
        truncateKas("pengeluaran");
        break;
      case "receipt_seq":
        db.receipt_seq = {};
        break;
      case "siswa":
        db.siswa = [];
        break;
      case "kelas_siswa":
        db.kelas_siswa = [];
        break;
      case "sync_queue":
        clearAllQueue();
        break;
      case "audit_logs":
        truncateAuditLogs();
        auditCleared = true;
        break;
      case "jenis_bayar":
        db.jenis_bayar = db.jenis_bayar.filter((j) => j.id === "SPP" || j.is_spp);
        break;
      case "jenis_masuk":
        db.jenis_masuk = [];
        break;
      case "jenis_keluar":
        db.jenis_keluar = [];
        break;
      case "jenjang":
        db.jenjang = [];
        break;
      case "kelas":
        db.kelas = [];
        break;
      case "tahun_ajaran":
        db.tahun_ajaran = db.tahun_ajaran.filter((t) => t.is_active);
        break;
    }
    results.push({ key, label: meta.label, removed: before });
  }
  const totalRemoved = results.reduce((sum, r) => sum + r.removed, 0);
  const summaryTxt = results.map((r) => `${r.key} (${r.removed})`).join(", ");
  saveDb();
  const remote = await runRemoteTruncate(selected);
  const remoteNote = remote.ok ? remote.skipped ? "aaPanel dilewati" : `aaPanel dikosongkan (${remote.total_removed})` : `aaPanel gagal/dilewati: ${remote.message}`;
  writeAudit(
    req.auth,
    "TRUNCATE_DB",
    "sistem",
    auditCleared ? `Mengosongkan tabel termasuk audit_logs: ${summaryTxt} \xB7 ${remoteNote}` : `Mengosongkan tabel DB: ${summaryTxt} \xB7 ${remoteNote}`
  );
  saveDb();
  res.json({ ok: true, total_removed: totalRemoved, tables: results, remote });
});
var maintenanceRoutes_default = router8;

// server.ts
var PORT = Number(process.env.PORT || 3e3);
var isProduction = process.env.NODE_ENV === "production";
var app = express2();
var defaultJsonParser = express2.json({ limit: "10mb" });
app.use((req, res, next) => {
  if (req.path === "/api/legacy/parse-dump" || req.path === "/api/legacy/import-dump" || req.path === "/api/legacy/upload-dump") {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
app.use(authRoutes_default);
app.use(masterRoutes_default);
app.use(usersAuditRoutes_default);
app.use(siswaRoutes_default);
app.use(kasPembayaranRoutes_default);
app.use(laporanRoutes_default);
app.use(syncRoutes_default);
app.use(maintenanceRoutes_default);
function registerShutdownHandlers() {
  const shutdown = (signal) => {
    console.log(`[${(/* @__PURE__ */ new Date()).toISOString()}] Menerima ${signal}, menutup database SQLite WAL dengan aman...`);
    try {
      closeSyncQueueDb();
      closeAppDb();
    } catch {
    }
    process.exit(0);
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}
async function startServer() {
  const mainDbInfo = await initMainDb();
  if (mainDbInfo.migratedFromJson) {
    console.log(`Migrated main database from kassekolah.db.json into SQLite (${mainDbInfo.dbPath})`);
  }
  const initialQueueDir = getDefaultQueueDir();
  await initSyncQueueDb(initialQueueDir);
  const legacyItems = consumeLegacyJsonQueue();
  if (legacyItems.length > 0) {
    const migrated = migrateLegacyJsonQueue(legacyItems);
    console.log(`Migrated ${migrated} sync queue items from JSON into SQLite (${initialQueueDir})`);
  }
  if (removeLegacyJsonDbFile()) {
    console.log("Removed legacy kassekolah.db.json (all data now stored in SQLite)");
  }
  restartSyncScheduler();
  registerShutdownHandlers();
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const moduleDir = path6.dirname(fileURLToPath(import.meta.url));
    const distCandidates = [
      path6.resolve(moduleDir, "dist"),
      path6.resolve(process.cwd(), "dist")
    ];
    const distDir = distCandidates.find((d) => fs7.existsSync(path6.join(d, "index.html"))) || distCandidates[0];
    app.use(express2.static(distDir));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        res.status(404).json({ error: "Endpoint tidak ditemukan." });
        return;
      }
      res.sendFile(path6.join(distDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(
      `[${(/* @__PURE__ */ new Date()).toISOString()}] KasSekolah server listening on http://127.0.0.1:${PORT} (env=${process.env.NODE_ENV || "development"}, main_db=${mainDbInfo.dbPath}, queue_dir=${initialQueueDir})`
    );
  });
}
void startServer();
