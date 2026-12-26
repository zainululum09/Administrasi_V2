// server.ts
import crypto4 from "crypto";
import "dotenv/config";
import express from "express";
import fs4 from "fs";
import path4 from "path";
import { z } from "zod";
import writeXlsxFile from "write-excel-file/node";

// server/db.ts
import crypto2 from "crypto";
import fs3 from "fs";
import path3 from "path";

// server/security.ts
import crypto from "crypto";
import net from "net";
var SESSION_TTL_MS = 1e3 * 60 * 60 * 12;
var SESSION_COOKIE_NAME = "kassekolah_sid";
var sessions = /* @__PURE__ */ new Map();
var SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString("hex");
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
  return rec;
}
function getSession(token) {
  if (!token) return null;
  const rec = sessions.get(token);
  if (!rec) return null;
  if (Date.now() > rec.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return rec;
}
function deleteSession(token) {
  if (token) sessions.delete(token);
}
function deleteSessionsForUser(userId) {
  for (const [key, val] of sessions.entries()) {
    if (val.userId === userId) sessions.delete(key);
  }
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

// server/appDb.ts
import fs from "fs";
import path from "path";
import initSqlJs from "sql.js";
var APP_DB_FILENAME = "kassekolah.sqlite";
var SQL = null;
var appDb = null;
var activeDbPath = "";
function locateWasmFile() {
  const candidates = [
    path.resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"),
    path.resolve(process.cwd(), "app-bundle/node_modules/sql.js/dist/sql-wasm.wasm")
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return path.resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm");
}
async function ensureSqlEngine() {
  if (SQL) return SQL;
  const wasmPath = locateWasmFile();
  const wasmBinary = fs.existsSync(wasmPath) ? fs.readFileSync(wasmPath) : void 0;
  SQL = await initSqlJs(
    wasmBinary ? {
      wasmBinary: wasmBinary.buffer.slice(
        wasmBinary.byteOffset,
        wasmBinary.byteOffset + wasmBinary.byteLength
      )
    } : void 0
  );
  return SQL;
}
function ensureSchema(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS school_profile (
      id INTEGER PRIMARY KEY,
      app_name TEXT NOT NULL DEFAULT 'KasSekolah',
      nama_sekolah TEXT NOT NULL,
      alamat_singkat TEXT NOT NULL DEFAULT '',
      telepon TEXT NOT NULL DEFAULT '',
      header_kop TEXT NOT NULL DEFAULT '',
      footer_kwitansi TEXT NOT NULL DEFAULT '',
      logo_url TEXT NOT NULL DEFAULT '',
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

    CREATE TABLE IF NOT EXISTS jenjang (
      id TEXT PRIMARY KEY,
      nama TEXT NOT NULL,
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
    CREATE INDEX IF NOT EXISTS idx_ks_nis_tahun ON kelas_siswa (nis, id_tahun);
    CREATE INDEX IF NOT EXISTS idx_pay_nis_tanggal ON pembayaran (nis, tanggal);
    CREATE INDEX IF NOT EXISTS idx_pay_kode ON pembayaran (kode_transaksi);
    CREATE INDEX IF NOT EXISTS idx_pay_tanggal ON pembayaran (tanggal);
    CREATE INDEX IF NOT EXISTS idx_in_tanggal ON pemasukan (tanggal);
    CREATE INDEX IF NOT EXISTS idx_out_tanggal ON pengeluaran (tanggal);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at DESC);
  `);
}
function flushToDisk() {
  if (!appDb || !activeDbPath) return;
  fs.mkdirSync(path.dirname(activeDbPath), { recursive: true });
  const tmpPath = `${activeDbPath}.tmp`;
  const data = appDb.export();
  fs.writeFileSync(tmpPath, Buffer.from(data));
  fs.renameSync(tmpPath, activeDbPath);
}
function getAppDbPath() {
  return activeDbPath;
}
async function openAppDb(dataDir) {
  const resolvedDir = path.resolve(dataDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  activeDbPath = path.join(resolvedDir, APP_DB_FILENAME);
  const sql = await ensureSqlEngine();
  if (appDb) {
    try {
      appDb.close();
    } catch {
    }
    appDb = null;
  }
  const existed = fs.existsSync(activeDbPath);
  if (existed) {
    const fileBuf = fs.readFileSync(activeDbPath);
    try {
      appDb = new sql.Database(new Uint8Array(fileBuf));
    } catch {
      const backupPath = `${activeDbPath}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(activeDbPath, backupPath);
      } catch {
      }
      appDb = new sql.Database();
      ensureSchema(appDb);
      flushToDisk();
      return { exists: false, path: activeDbPath };
    }
  } else {
    appDb = new sql.Database();
  }
  ensureSchema(appDb);
  return { exists: existed, path: activeDbPath };
}
function getRows(db, sql) {
  const res = db.exec(sql);
  return res.length ? res[0].values : [];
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
function hasAppDbData() {
  if (!appDb) return false;
  const metaRows = getRows(appDb, "SELECT key, value FROM app_meta WHERE key = 'version'");
  const profileRows = getRows(appDb, "SELECT id FROM school_profile LIMIT 1");
  return metaRows.length > 0 && profileRows.length > 0;
}
function readSchemaFromSqlite(fallback) {
  if (!appDb) return fallback;
  const db = appDb;
  const meta = /* @__PURE__ */ new Map();
  for (const row of getRows(db, "SELECT key, value FROM app_meta")) {
    meta.set(asStr(row[0]), asStr(row[1]));
  }
  const profileRows = getRows(
    db,
    "SELECT id, app_name, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, updated_at FROM school_profile LIMIT 1"
  );
  const school_profile = profileRows.length ? {
    id: asNum(profileRows[0][0], 1),
    app_name: asStr(profileRows[0][1], "KasSekolah").trim() || "KasSekolah",
    nama_sekolah: asStr(profileRows[0][2], fallback.school_profile.nama_sekolah),
    alamat_singkat: asStr(profileRows[0][3]),
    telepon: asStr(profileRows[0][4]),
    header_kop: asStr(profileRows[0][5]),
    footer_kwitansi: asStr(profileRows[0][6]),
    logo_url: asStr(profileRows[0][7]),
    updated_at: asStr(profileRows[0][8], fallback.school_profile.updated_at)
  } : fallback.school_profile;
  const syncRows = getRows(
    db,
    "SELECT endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir FROM sync_config LIMIT 1"
  );
  const sync_config = syncRows.length ? {
    endpoint_url: asStr(syncRows[0][0]),
    api_token: asStr(syncRows[0][1]),
    interval_mode: asStr(syncRows[0][2], "15m") || "15m",
    auto_sync_enabled: asNum(syncRows[0][3]) === 1,
    offline_simulation: asNum(syncRows[0][4]) === 1,
    last_sync_at: asNullStr(syncRows[0][5]),
    last_pull_at: asNullStr(syncRows[0][6]),
    last_status: asStr(syncRows[0][7], "idle") || "idle",
    last_message: asStr(syncRows[0][8]),
    device_id: asStr(syncRows[0][9], fallback.sync_config.device_id),
    ...syncRows[0][10] != null && String(syncRows[0][10]).trim() ? { queue_db_dir: String(syncRows[0][10]) } : {}
  } : fallback.sync_config;
  const receipt_seq = {};
  for (const row of getRows(db, "SELECT date_key, seq FROM receipt_seq")) {
    receipt_seq[asStr(row[0])] = asNum(row[1]);
  }
  const users = getRows(
    db,
    "SELECT id, username, nama_lengkap, password_hash, role, nis_link, active, updated_at FROM users"
  ).map((r) => ({
    id: asStr(r[0]),
    username: asStr(r[1]),
    nama_lengkap: asStr(r[2]),
    password_hash: asStr(r[3]),
    role: asStr(r[4]),
    nis_link: asNullStr(r[5]),
    active: asNum(r[6], 1) === 1,
    updated_at: asStr(r[7])
  }));
  const jenjang = getRows(db, "SELECT id, nama, is_active FROM jenjang").map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    is_active: asNum(r[2], 1) === 1
  }));
  const tahun_ajaran = getRows(
    db,
    "SELECT id, label, is_active FROM tahun_ajaran"
  ).map((r) => ({
    id: asStr(r[0]),
    label: asStr(r[1]),
    is_active: asNum(r[2], 0) === 1
  }));
  const bulan_akademik = getRows(
    db,
    "SELECT id, urutan, nama FROM bulan_akademik ORDER BY urutan ASC"
  ).map((r) => ({
    id: asStr(r[0]),
    urutan: asNum(r[1]),
    nama: asStr(r[2])
  }));
  const jenis_bayar = getRows(
    db,
    "SELECT id, nama, nominal_default, ket, is_spp FROM jenis_bayar"
  ).map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    nominal_default: asNum(r[2]),
    ket: asStr(r[3]),
    is_spp: asNum(r[4], 0) === 1
  }));
  const jenis_masuk = getRows(
    db,
    "SELECT id, nama, nominal_default, ket FROM jenis_masuk"
  ).map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    nominal_default: asNum(r[2]),
    ket: asStr(r[3])
  }));
  const jenis_keluar = getRows(
    db,
    "SELECT id, nama, nominal_default, ket FROM jenis_keluar"
  ).map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    nominal_default: asNum(r[2]),
    ket: asStr(r[3])
  }));
  const siswa = getRows(
    db,
    "SELECT nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at FROM siswa"
  ).map((r) => ({
    nis: asStr(r[0]),
    nama: asStr(r[1]),
    id_jenjang: asStr(r[2]),
    kelas: asStr(r[3]),
    spp_nominal: asNum(r[4]),
    angkatan: asNum(r[5]),
    ttl: asStr(r[6]),
    kelamin: r[7] === "L" || r[7] === "P" ? r[7] : "",
    created_at: asStr(r[8]),
    updated_at: asStr(r[9]),
    deleted_at: asNullStr(r[10])
  }));
  const kelas_siswa = getRows(
    db,
    "SELECT id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at FROM kelas_siswa"
  ).map((r) => ({
    id: asStr(r[0]),
    nis: asStr(r[1]),
    id_tahun: asStr(r[2]),
    nama_kelas: asStr(r[3]),
    tgl_upload: asStr(r[4]),
    updated_at: asStr(r[5]),
    deleted_at: asNullStr(r[6])
  }));
  const pembayaran = getRows(
    db,
    "SELECT id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pembayaran"
  ).map((r) => ({
    id: asStr(r[0]),
    kode_transaksi: asStr(r[1]),
    id_bayar: asStr(r[2]),
    nis: asStr(r[3]),
    id_jenjang: asStr(r[4]),
    ket_kelas: asStr(r[5]),
    id_tahun: asStr(r[6]),
    jenis: asStr(r[7]),
    id_bulan: asNullStr(r[8]),
    nominal: asNum(r[9]),
    tanggal: asStr(r[10]),
    keterangan: asStr(r[11]),
    user_id: asStr(r[12]),
    updated_at: asStr(r[13]),
    deleted_at: asNullStr(r[14])
  }));
  const pemasukan = getRows(
    db,
    "SELECT id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pemasukan"
  ).map((r) => ({
    id: asStr(r[0]),
    id_jenis: asStr(r[1]),
    nominal: asNum(r[2]),
    tanggal: asStr(r[3]),
    keterangan: asStr(r[4]),
    user_id: asStr(r[5]),
    updated_at: asStr(r[6]),
    deleted_at: asNullStr(r[7])
  }));
  const pengeluaran = getRows(
    db,
    "SELECT id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pengeluaran"
  ).map((r) => ({
    id: asStr(r[0]),
    id_jenis: asStr(r[1]),
    nominal: asNum(r[2]),
    tanggal: asStr(r[3]),
    keterangan: asStr(r[4]),
    user_id: asStr(r[5]),
    updated_at: asStr(r[6]),
    deleted_at: asNullStr(r[7])
  }));
  const audit_logs = getRows(
    db,
    "SELECT id, user_id, username, nama_user, role, aksi, entitas, detail, created_at FROM audit_logs ORDER BY created_at DESC"
  ).map((r) => ({
    id: asStr(r[0]),
    user_id: asStr(r[1]),
    username: asStr(r[2]),
    nama_user: asStr(r[3]),
    role: asStr(r[4]),
    aksi: asStr(r[5]),
    entitas: asStr(r[6]),
    detail: asStr(r[7]),
    created_at: asStr(r[8])
  }));
  return {
    version: asNum(meta.get("version"), 1),
    setup_claimed: meta.get("setup_claimed") === "1" || users.length > 0,
    school_profile,
    users,
    jenjang: jenjang.length > 0 ? jenjang : fallback.jenjang,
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
function writeSchemaToSqlite(schema) {
  if (!appDb) return;
  const db = appDb;
  db.run("BEGIN TRANSACTION");
  try {
    db.run("DELETE FROM app_meta");
    db.run("INSERT INTO app_meta (key, value) VALUES (?, ?)", ["version", String(schema.version ?? 1)]);
    db.run("INSERT INTO app_meta (key, value) VALUES (?, ?)", [
      "setup_claimed",
      schema.setup_claimed ? "1" : "0"
    ]);
    db.run("DELETE FROM school_profile");
    const sp = schema.school_profile;
    db.run(
      `INSERT INTO school_profile
        (id, app_name, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sp.id ?? 1,
        sp.app_name || "KasSekolah",
        sp.nama_sekolah || "",
        sp.alamat_singkat || "",
        sp.telepon || "",
        sp.header_kop || "",
        sp.footer_kwitansi || "",
        sp.logo_url || "",
        sp.updated_at || (/* @__PURE__ */ new Date()).toISOString()
      ]
    );
    db.run("DELETE FROM sync_config");
    const sc = schema.sync_config;
    db.run(
      `INSERT INTO sync_config
        (id, endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
      ]
    );
    db.run("DELETE FROM receipt_seq");
    const seqEntries = Object.entries(schema.receipt_seq || {});
    if (seqEntries.length > 0) {
      const stmt = db.prepare("INSERT INTO receipt_seq (date_key, seq) VALUES (?, ?)");
      for (const [k, v] of seqEntries) {
        stmt.run([k, Number(v) || 0]);
      }
      stmt.free();
    }
    db.run("DELETE FROM users");
    if (schema.users.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO users (id, username, nama_lengkap, password_hash, role, nis_link, active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const u of schema.users) {
        stmt.run([
          u.id,
          u.username,
          u.nama_lengkap,
          u.password_hash,
          u.role,
          u.nis_link ?? null,
          u.active ? 1 : 0,
          u.updated_at || (/* @__PURE__ */ new Date()).toISOString()
        ]);
      }
      stmt.free();
    }
    db.run("DELETE FROM jenjang");
    if (schema.jenjang.length > 0) {
      const stmt = db.prepare("INSERT INTO jenjang (id, nama, is_active) VALUES (?, ?, ?)");
      for (const j of schema.jenjang) {
        stmt.run([j.id, j.nama, j.is_active !== false ? 1 : 0]);
      }
      stmt.free();
    }
    db.run("DELETE FROM tahun_ajaran");
    if (schema.tahun_ajaran.length > 0) {
      const stmt = db.prepare("INSERT INTO tahun_ajaran (id, label, is_active) VALUES (?, ?, ?)");
      for (const t of schema.tahun_ajaran) {
        stmt.run([t.id, t.label, t.is_active ? 1 : 0]);
      }
      stmt.free();
    }
    db.run("DELETE FROM bulan_akademik");
    if (schema.bulan_akademik.length > 0) {
      const stmt = db.prepare("INSERT INTO bulan_akademik (id, urutan, nama) VALUES (?, ?, ?)");
      for (const b of schema.bulan_akademik) {
        stmt.run([b.id, b.urutan, b.nama]);
      }
      stmt.free();
    }
    db.run("DELETE FROM jenis_bayar");
    if (schema.jenis_bayar.length > 0) {
      const stmt = db.prepare(
        "INSERT INTO jenis_bayar (id, nama, nominal_default, ket, is_spp) VALUES (?, ?, ?, ?, ?)"
      );
      for (const j of schema.jenis_bayar) {
        stmt.run([j.id, j.nama, j.nominal_default || 0, j.ket || "", j.is_spp ? 1 : 0]);
      }
      stmt.free();
    }
    db.run("DELETE FROM jenis_masuk");
    if (schema.jenis_masuk.length > 0) {
      const stmt = db.prepare(
        "INSERT INTO jenis_masuk (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)"
      );
      for (const j of schema.jenis_masuk) {
        stmt.run([j.id, j.nama, j.nominal_default || 0, j.ket || ""]);
      }
      stmt.free();
    }
    db.run("DELETE FROM jenis_keluar");
    if (schema.jenis_keluar.length > 0) {
      const stmt = db.prepare(
        "INSERT INTO jenis_keluar (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)"
      );
      for (const j of schema.jenis_keluar) {
        stmt.run([j.id, j.nama, j.nominal_default || 0, j.ket || ""]);
      }
      stmt.free();
    }
    db.run("DELETE FROM siswa");
    if (schema.siswa.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO siswa (nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const s of schema.siswa) {
        stmt.run([
          s.nis,
          s.nama,
          s.id_jenjang,
          s.kelas,
          s.spp_nominal || 0,
          s.angkatan || 0,
          s.ttl || "",
          s.kelamin === "L" || s.kelamin === "P" ? s.kelamin : "",
          s.created_at || (/* @__PURE__ */ new Date()).toISOString(),
          s.updated_at || (/* @__PURE__ */ new Date()).toISOString(),
          s.deleted_at ?? null
        ]);
      }
      stmt.free();
    }
    db.run("DELETE FROM kelas_siswa");
    if (schema.kelas_siswa.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO kelas_siswa (id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const k of schema.kelas_siswa) {
        stmt.run([
          k.id,
          k.nis,
          k.id_tahun,
          k.nama_kelas,
          k.tgl_upload || "",
          k.updated_at || (/* @__PURE__ */ new Date()).toISOString(),
          k.deleted_at ?? null
        ]);
      }
      stmt.free();
    }
    db.run("DELETE FROM pembayaran");
    if (schema.pembayaran.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO pembayaran (id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const p of schema.pembayaran) {
        stmt.run([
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
          p.updated_at || (/* @__PURE__ */ new Date()).toISOString(),
          p.deleted_at ?? null
        ]);
      }
      stmt.free();
    }
    db.run("DELETE FROM pemasukan");
    if (schema.pemasukan.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO pemasukan (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const m of schema.pemasukan) {
        stmt.run([
          m.id,
          m.id_jenis,
          m.nominal || 0,
          m.tanggal,
          m.keterangan || "",
          m.user_id,
          m.updated_at || (/* @__PURE__ */ new Date()).toISOString(),
          m.deleted_at ?? null
        ]);
      }
      stmt.free();
    }
    db.run("DELETE FROM pengeluaran");
    if (schema.pengeluaran.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO pengeluaran (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const o of schema.pengeluaran) {
        stmt.run([
          o.id,
          o.id_jenis,
          o.nominal || 0,
          o.tanggal,
          o.keterangan || "",
          o.user_id,
          o.updated_at || (/* @__PURE__ */ new Date()).toISOString(),
          o.deleted_at ?? null
        ]);
      }
      stmt.free();
    }
    db.run("DELETE FROM audit_logs");
    if (schema.audit_logs.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO audit_logs (id, user_id, username, nama_user, role, aksi, entitas, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const a of schema.audit_logs) {
        stmt.run([
          a.id,
          a.user_id,
          a.username,
          a.nama_user,
          a.role,
          a.aksi,
          a.entitas,
          a.detail,
          a.created_at || (/* @__PURE__ */ new Date()).toISOString()
        ]);
      }
      stmt.free();
    }
    db.run("COMMIT");
  } catch (err) {
    db.run("ROLLBACK");
    throw err;
  }
  flushToDisk();
}

// server/syncQueueDb.ts
import fs2 from "fs";
import path2 from "path";
import initSqlJs2 from "sql.js";
var QUEUE_DB_FILENAME = "sync_queue.sqlite";
var SQL2 = null;
var queueDb = null;
var activeDir = process.env.SQLITE_QUEUE_DIR?.trim() ? path2.resolve(process.env.SQLITE_QUEUE_DIR.trim()) : process.env.DATA_DIR?.trim() ? path2.resolve(process.env.DATA_DIR.trim()) : path2.resolve(process.cwd(), "data");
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
    fs2.mkdirSync(resolved, { recursive: true });
    const probe = path2.join(resolved, `.ks_write_test_${Date.now()}`);
    fs2.writeFileSync(probe, "ok", "utf8");
    fs2.unlinkSync(probe);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Izin ditolak";
    return { ok: false, reason: `Direktori "${resolved}" tidak dapat dibuat atau ditulis (${msg}).` };
  }
  return { ok: true, resolved };
}
function locateWasmFile2() {
  const candidates = [
    path2.resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"),
    path2.resolve(process.cwd(), "app-bundle/node_modules/sql.js/dist/sql-wasm.wasm")
  ];
  for (const c of candidates) {
    if (fs2.existsSync(c)) return c;
  }
  return path2.resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm");
}
async function ensureSqlEngine2() {
  if (SQL2) return SQL2;
  const wasmPath = locateWasmFile2();
  const wasmBinary = fs2.existsSync(wasmPath) ? fs2.readFileSync(wasmPath) : void 0;
  SQL2 = await initSqlJs2(
    wasmBinary ? { wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) } : void 0
  );
  return SQL2;
}
function ensureSchema2(db) {
  db.run(`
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
  `);
}
function persistQueueDb() {
  if (!queueDb) return;
  fs2.mkdirSync(activeDir, { recursive: true });
  const dbPath = path2.join(activeDir, QUEUE_DB_FILENAME);
  const tmpPath = `${dbPath}.tmp`;
  const data = queueDb.export();
  fs2.writeFileSync(tmpPath, Buffer.from(data));
  fs2.renameSync(tmpPath, dbPath);
}
function requireDb() {
  if (!queueDb) {
    throw new Error("Database antrean SQLite belum diinisialisasi.");
  }
  return queueDb;
}
async function initSyncQueueDb(dir) {
  const checked = validateQueueDir(dir);
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  const sql = await ensureSqlEngine2();
  activeDir = checked.resolved;
  const dbPath = path2.join(activeDir, QUEUE_DB_FILENAME);
  if (queueDb) {
    try {
      queueDb.close();
    } catch {
    }
    queueDb = null;
  }
  if (fs2.existsSync(dbPath)) {
    const fileBuf = fs2.readFileSync(dbPath);
    try {
      queueDb = new sql.Database(new Uint8Array(fileBuf));
    } catch {
      const backupPath = `${dbPath}.corrupt-${Date.now()}`;
      try {
        fs2.copyFileSync(dbPath, backupPath);
      } catch {
      }
      queueDb = new sql.Database();
    }
  } else {
    queueDb = new sql.Database();
  }
  ensureSchema2(queueDb);
  persistQueueDb();
}
function readAllRawItems(db) {
  const res = db.exec(
    "SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at FROM sync_queue ORDER BY created_at DESC"
  );
  if (!res.length) return [];
  return res[0].values.map((row) => {
    let payload = {};
    try {
      payload = JSON.parse(String(row[4] || "{}"));
    } catch {
      payload = {};
    }
    return {
      id: String(row[0]),
      entity_type: String(row[1]),
      entity_id: String(row[2]),
      operation: row[3] === "delete" ? "delete" : "upsert",
      payload,
      status: row[5] === "synced" ? "synced" : row[5] === "failed" ? "failed" : "pending",
      attempts: Number(row[6] || 0),
      last_error: row[7] == null ? null : String(row[7]),
      created_at: String(row[8]),
      synced_at: row[9] == null ? null : String(row[9])
    };
  });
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
function pruneSyncedHistory(db, keepSynced = 200) {
  db.run(
    `DELETE FROM sync_queue
     WHERE status = 'synced'
       AND id NOT IN (
         SELECT id FROM sync_queue WHERE status = 'synced' ORDER BY created_at DESC LIMIT ?
       )`,
    [keepSynced]
  );
}
function enqueueQueueItem(item) {
  if (!queueDb) return;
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
  persistQueueDb();
}
function migrateLegacyJsonQueue(items) {
  if (!queueDb || !Array.isArray(items) || items.length === 0) return 0;
  let inserted = 0;
  queueDb.run("BEGIN TRANSACTION");
  try {
    const stmt = queueDb.prepare(
      `INSERT OR IGNORE INTO sync_queue
        (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of items) {
      if (!item || !item.id) continue;
      stmt.run([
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
      ]);
      inserted++;
    }
    stmt.free();
    queueDb.run("COMMIT");
  } catch (err) {
    queueDb.run("ROLLBACK");
    throw err;
  }
  persistQueueDb();
  return inserted;
}
function getQueueCounts() {
  if (!queueDb) {
    return { pending_count: 0, failed_count: 0, synced_count: 0, total_count: 0 };
  }
  const res = queueDb.exec("SELECT status, COUNT(*) FROM sync_queue GROUP BY status");
  let pending_count = 0;
  let failed_count = 0;
  let synced_count = 0;
  if (res.length) {
    for (const row of res[0].values) {
      const status = String(row[0]);
      const count = Number(row[1] || 0);
      if (status === "pending") pending_count = count;
      else if (status === "failed") failed_count = count;
      else if (status === "synced") synced_count = count;
    }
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
  const res = queueDb.exec(
    `SELECT id, entity_type, entity_id, operation, status, attempts, last_error, created_at, synced_at
     FROM sync_queue
     ORDER BY created_at DESC
     LIMIT ${Math.max(1, Math.min(500, Math.floor(limit)))}`
  );
  if (!res.length) return [];
  return res[0].values.map((row) => ({
    id: String(row[0]),
    entity_type: String(row[1]),
    entity_id: String(row[2]),
    operation: row[3] === "delete" ? "delete" : "upsert",
    status: row[4] === "synced" ? "synced" : row[4] === "failed" ? "failed" : "pending",
    attempts: Number(row[5] || 0),
    last_error: row[6] == null ? null : String(row[6]),
    created_at: String(row[7]),
    synced_at: row[8] == null ? null : String(row[8])
  }));
}
function parseStoredQueueRows(res) {
  if (!res.length) return [];
  return res[0].values.map((row) => {
    let payload = {};
    try {
      payload = JSON.parse(String(row[4] || "{}"));
    } catch {
      payload = {};
    }
    return {
      id: String(row[0]),
      entity_type: String(row[1]),
      entity_id: String(row[2]),
      operation: row[3] === "delete" ? "delete" : "upsert",
      payload,
      status: row[5] === "failed" ? "failed" : "pending",
      attempts: Number(row[6] || 0),
      last_error: row[7] == null ? null : String(row[7]),
      created_at: String(row[8]),
      synced_at: row[9] == null ? null : String(row[9])
    };
  });
}
function listAllPendingOrFailedQueue() {
  const db = requireDb();
  const res = db.exec(
    `SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at
     FROM sync_queue
     WHERE status IN ('pending', 'failed')
     ORDER BY created_at ASC`
  );
  return parseStoredQueueRows(res);
}
function markQueueBatchSynced(ids, syncedAt) {
  if (!queueDb || ids.length === 0) return;
  queueDb.run("BEGIN TRANSACTION");
  try {
    const stmt = queueDb.prepare(
      `UPDATE sync_queue
       SET status = 'synced', attempts = attempts + 1, last_error = NULL, synced_at = ?
       WHERE id = ?`
    );
    for (const id of ids) {
      stmt.run([syncedAt, id]);
    }
    stmt.free();
    pruneSyncedHistory(queueDb, 200);
    queueDb.run("COMMIT");
  } catch (err) {
    queueDb.run("ROLLBACK");
    throw err;
  }
  persistQueueDb();
}
function markQueueBatchFailed(ids, errorText) {
  if (!queueDb || ids.length === 0) return;
  const cleanErr = errorText.slice(0, 240);
  queueDb.run("BEGIN TRANSACTION");
  try {
    const stmt = queueDb.prepare(
      `UPDATE sync_queue
       SET status = 'failed', attempts = attempts + 1, last_error = ?
       WHERE id = ?`
    );
    for (const id of ids) {
      stmt.run([cleanErr, id]);
    }
    stmt.free();
    queueDb.run("COMMIT");
  } catch (err) {
    queueDb.run("ROLLBACK");
    throw err;
  }
  persistQueueDb();
}
function markAllActiveQueueSynced(syncedAt) {
  if (!queueDb) return;
  queueDb.run(
    `UPDATE sync_queue
     SET status = 'synced', last_error = NULL, synced_at = ?
     WHERE status IN ('pending', 'failed')`,
    [syncedAt]
  );
  pruneSyncedHistory(queueDb, 200);
  persistQueueDb();
}
function clearAllQueue() {
  if (!queueDb) return 0;
  const before = getQueueCounts().total_count;
  queueDb.run("DELETE FROM sync_queue");
  persistQueueDb();
  return before;
}

// server/db.ts
var DEFAULT_DATA_DIR = process.env.DATA_DIR?.trim() ? path3.resolve(process.env.DATA_DIR.trim()) : path3.resolve(process.cwd(), "data");
var LEGACY_JSON_DB_FILE = path3.join(DEFAULT_DATA_DIR, "kassekolah.db.json");
function getDefaultQueueDir() {
  if (dbInstance?.sync_config.queue_db_dir?.trim()) {
    return path3.resolve(dbInstance.sync_config.queue_db_dir.trim());
  }
  if (process.env.SQLITE_QUEUE_DIR?.trim()) {
    return path3.resolve(process.env.SQLITE_QUEUE_DIR.trim());
  }
  return DEFAULT_DATA_DIR;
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
      nama_sekolah: "Sekolah Terpadu Nusantara",
      alamat_singkat: "Jl. Pendidikan No. 12, Bogor",
      telepon: "0251-8001234",
      header_kop: "YAYASAN PENDIDIKAN NUSANTARA",
      footer_kwitansi: "Simpan struk ini sebagai bukti pembayaran sah.",
      logo_url: "/src/assets/images/logo_yayasan_default_1798185986002.jpg",
      updated_at: ts
    },
    users: [],
    jenjang: [
      { id: "J01", nama: "MI", is_active: true },
      { id: "J02", nama: "SMP", is_active: true },
      { id: "J03", nama: "SMA", is_active: true },
      { id: "J04", nama: "SMK - Bisnis dan Pemasaran", is_active: true },
      { id: "J05", nama: "SMK - Akuntansi dan Keuangan", is_active: true },
      { id: "J06", nama: "SMK - Farmasi", is_active: true }
    ],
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
  if (parsed.school_profile && !parsed.school_profile.app_name?.trim()) {
    parsed.school_profile.app_name = "KasSekolah";
  }
  return parsed;
}
function persist() {
  if (!dbInstance) return;
  writeSchemaToSqlite(dbInstance);
}
async function initMainDb() {
  fs3.mkdirSync(DEFAULT_DATA_DIR, { recursive: true });
  const { path: dbPath } = await openAppDb(DEFAULT_DATA_DIR);
  const fallback = createInitialSchema();
  if (hasAppDbData()) {
    dbInstance = normalizeSchema(readSchemaFromSqlite(fallback));
    return { migratedFromJson: false, dbPath };
  }
  if (fs3.existsSync(LEGACY_JSON_DB_FILE)) {
    try {
      const raw = fs3.readFileSync(LEGACY_JSON_DB_FILE, "utf8");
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
  if (!fs3.existsSync(LEGACY_JSON_DB_FILE)) {
    legacyJsonPendingRemoval = false;
    return false;
  }
  const sqlitePath = getAppDbPath();
  if (!sqlitePath || !fs3.existsSync(sqlitePath) || fs3.statSync(sqlitePath).size === 0) {
    return false;
  }
  fs3.unlinkSync(LEGACY_JSON_DB_FILE);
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
function writeAudit(actor, aksi, entitas, detail) {
  const db = getDb();
  db.audit_logs.unshift({
    id: crypto2.randomUUID(),
    user_id: actor.userId,
    username: actor.username,
    nama_user: actor.namaLengkap,
    role: actor.role,
    aksi,
    entitas,
    detail,
    created_at: nowIso()
  });
  if (db.audit_logs.length > 1e3) {
    db.audit_logs = db.audit_logs.slice(0, 1e3);
  }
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
      db.pembayaran.push(pay);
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
      db.pembayaran.push(pay);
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
      db.pembayaran.push(pay);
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
      db.pembayaran.push(pay);
    }
  });
  const sampleIn = [
    ["KB", 25e4, 1, "Pengembalian sisa dana kegiatan OSIS"],
    ["LL", 65e4, 4, "Sewa kantin periode Desember"],
    ["LL", 3e5, 0, "Donasi operasional perpustakaan"]
  ];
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
    db.pemasukan.push(entry);
    if (daysAgo === 0) enqueueSync("pemasukan", entry.id, "upsert", entry);
  }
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
    db.pengeluaran.push(entry);
    if (daysAgo === 0) enqueueSync("pengeluaran", entry.id, "upsert", entry);
  }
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
      db.school_profile = bundle.school_profile;
      merged++;
    }
  }
  mergeByKey(db.siswa, bundle.siswa, (r) => r.nis);
  mergeByKey(db.kelas_siswa, bundle.kelas_siswa, (r) => r.id);
  mergeByKey(db.pembayaran, bundle.pembayaran, (r) => r.id);
  mergeByKey(db.pemasukan, bundle.pemasukan, (r) => r.id);
  mergeByKey(db.pengeluaran, bundle.pengeluaran, (r) => r.id);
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
  mergeSimple(db.jenjang, bundle.jenjang);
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
var activeSyncMode = null;
var progressDone = 0;
var progressTotal = 0;
var progressMessage = "";
function resetProgress() {
  runningSync = false;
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
    sync_mode: activeSyncMode,
    progress_done: progressDone,
    progress_total: progressTotal,
    progress_message: progressMessage,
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
  const targetItems = listAllPendingOrFailedQueue();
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
    return { ok: false, pushed: 0, failed: targetItems.length, message: validated.reason };
  }
  const token = getEffectiveToken();
  if (!token) {
    cfg.last_status = "error";
    cfg.last_message = "Token sinkronisasi belum diisi.";
    saveDb();
    return { ok: false, pushed: 0, failed: targetItems.length, message: cfg.last_message };
  }
  if (targetItems.length === 0) {
    cfg.last_status = "ok";
    cfg.last_sync_at = (/* @__PURE__ */ new Date()).toISOString();
    cfg.last_message = "Semua data lokal sudah tersinkronisasi.";
    saveDb();
    return { ok: true, pushed: 0, failed: 0, message: cfg.last_message };
  }
  const chunkSize = 20;
  runningSync = true;
  activeSyncMode = "push";
  progressDone = 0;
  progressTotal = targetItems.length;
  progressMessage = `Mengirim 0 dari ${targetItems.length} antrean...`;
  let pushedCount = 0;
  try {
    const pushUrl = new URL(validated.url.toString());
    pushUrl.searchParams.set("action", "push");
    for (let i = 0; i < targetItems.length; i += chunkSize) {
      const chunk = targetItems.slice(i, i + chunkSize);
      progressMessage = `Mengirim ${Math.min(i + chunk.length, targetItems.length)} dari ${targetItems.length} antrean...`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15e3);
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
        const remaining = targetItems.slice(i);
        markQueueBatchFailed(
          remaining.map((q) => q.id),
          `HTTP ${res.status}: ${errText || "Server menolak permintaan"}`
        );
        cfg.last_status = "error";
        cfg.last_message = `Sinkronisasi gagal (HTTP ${res.status}). Antrean tetap disimpan di SQLite lokal.`;
        saveDb();
        return { ok: false, pushed: pushedCount, failed: remaining.length, message: cfg.last_message };
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      markQueueBatchSynced(
        chunk.map((q) => q.id),
        now
      );
      pushedCount += chunk.length;
      progressDone = pushedCount;
      cfg.last_sync_at = now;
      saveDb();
    }
    cfg.last_status = "ok";
    cfg.last_message = `Berhasil mengirim ${pushedCount} perubahan ke server aaPanel.`;
    saveDb();
    return { ok: true, pushed: pushedCount, failed: 0, message: cfg.last_message };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Koneksi gagal";
    const remaining = targetItems.slice(pushedCount);
    markQueueBatchFailed(
      remaining.map((q) => q.id),
      msg
    );
    cfg.last_status = "offline";
    cfg.last_message = `Server tidak terjangkau (${msg}). Transaksi tetap aman di SQLite lokal.`;
    saveDb();
    return { ok: false, pushed: pushedCount, failed: remaining.length, message: cfg.last_message };
  } finally {
    resetProgress();
  }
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
  runningSync = true;
  activeSyncMode = mode;
  progressDone = 0;
  progressTotal = 0;
  progressMessage = mode === "restore" ? "Mengunduh seluruh data backup dari server..." : "Mengambil pembaruan terbaru dari server...";
  try {
    const pullUrl = new URL(validated.url.toString());
    pullUrl.searchParams.set("action", mode);
    if (mode === "pull" && cfg.last_pull_at) {
      pullUrl.searchParams.set("since", cfg.last_pull_at);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2e4);
    const res = await fetch(pullUrl.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Sync-Token": token
      },
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!res.ok) {
      const errText = (await res.text().catch(() => "")).slice(0, 200);
      return {
        ok: false,
        merged: 0,
        message: `Server mengembalikan HTTP ${res.status}${errText ? `: ${errText}` : "."}`
      };
    }
    const json = await res.json();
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
  const items = [];
  items.push({ id: `snap-prof`, entity_type: "school_profile", entity_id: "1", operation: "upsert", payload: db.school_profile });
  for (const r of db.jenjang) items.push({ id: `snap-j-${r.id}`, entity_type: "jenjang", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.tahun_ajaran) items.push({ id: `snap-t-${r.id}`, entity_type: "tahun_ajaran", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.jenis_bayar) items.push({ id: `snap-jb-${r.id}`, entity_type: "jenis_bayar", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.jenis_masuk) items.push({ id: `snap-jm-${r.id}`, entity_type: "jenis_masuk", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.jenis_keluar) items.push({ id: `snap-jk-${r.id}`, entity_type: "jenis_keluar", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.siswa) items.push({ id: `snap-s-${r.nis}`, entity_type: "siswa", entity_id: r.nis, operation: "upsert", payload: r });
  for (const r of db.kelas_siswa) items.push({ id: `snap-ks-${r.id}`, entity_type: "kelas_siswa", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.pembayaran) items.push({ id: `snap-p-${r.id}`, entity_type: "pembayaran", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.pemasukan) items.push({ id: `snap-in-${r.id}`, entity_type: "pemasukan", entity_id: r.id, operation: "upsert", payload: r });
  for (const r of db.pengeluaran) items.push({ id: `snap-out-${r.id}`, entity_type: "pengeluaran", entity_id: r.id, operation: "upsert", payload: r });
  runningSync = true;
  activeSyncMode = "snapshot";
  progressDone = 0;
  progressTotal = items.length;
  progressMessage = `Menyiapkan backup penuh (${items.length} data)...`;
  try {
    const pushUrl = new URL(validated.url.toString());
    pushUrl.searchParams.set("action", "push");
    const chunkSize = 50;
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize);
      progressMessage = `Mengirim backup ${Math.min(i + chunk.length, items.length)} dari ${items.length} data...`;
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
          items: chunk
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (!res.ok) {
        const errText = (await res.text().catch(() => "")).slice(0, 200);
        return {
          ok: false,
          pushed: i,
          message: `Backup penuh terhenti pada HTTP ${res.status}${errText ? `: ${errText}` : "."}`
        };
      }
      progressDone = Math.min(i + chunk.length, items.length);
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    markAllActiveQueueSynced(now);
    cfg.last_sync_at = now;
    cfg.last_status = "ok";
    cfg.last_message = `Backup penuh selesai: ${items.length} record diamankan ke aaPanel.`;
    saveDb();
    return { ok: true, pushed: items.length, message: cfg.last_message };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Koneksi gagal";
    return { ok: false, pushed: 0, message: `Backup penuh gagal: ${msg}` };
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

// server/legacyImporter.ts
import crypto3 from "crypto";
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
async function exportTablesFromPhpMyAdmin(creds, tableNames) {
  const validTables = tableNames.filter((t) => SAFE_IDENT_RE.test(t));
  if (validTables.length === 0) {
    throw new Error("Tidak ada nama tabel valid yang dipilih.");
  }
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
function pickNum(row, keys, fallback = 0) {
  for (const k of keys) {
    const v = row.get(k);
    if (v !== void 0 && v !== null) {
      if (typeof v === "number" && Number.isFinite(v)) return Math.round(v);
      const cleaned = String(v).replace(/[^\d-]/g, "");
      if (cleaned) {
        const n = Number(cleaned);
        if (Number.isFinite(n)) return Math.round(n);
      }
    }
  }
  return fallback;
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
  const hash = crypto3.createHash("sha1").update(`${prefix}:${rawKey}`).digest("hex").slice(0, 16);
  return `leg-${prefix}-${hash}`;
}
function normalizeTahunId(raw, fallbackId) {
  const s = raw.trim();
  if (!s) return fallbackId;
  if (/^TH\d{4}$/i.test(s)) return s.toUpperCase();
  const yr = /(\d{4})\D+(\d{4})/.exec(s);
  if (yr) return `TH${yr[1].slice(2)}${yr[2].slice(2)}`;
  return s.slice(0, 12).toUpperCase().replace(/[^A-Z0-9_-]/g, "");
}
function extractSiswaFilterOptions(parsedMap, mappings) {
  const jenjangSet = /* @__PURE__ */ new Set();
  const angkatanSet = /* @__PURE__ */ new Set();
  const targetNames = mappings ? mappings.filter((m) => m.target === "siswa").map((m) => m.name) : [...parsedMap.keys()].filter((name) => suggestTargetForTable(name) === "siswa");
  for (const name of targetNames) {
    const rows = getTableRows(parsedMap, name);
    if (!rows) continue;
    for (const r of rows) {
      const rawJ = pickStr(r, SISWA_JENJANG_KEYS);
      if (rawJ) jenjangSet.add(rawJ);
      const rawA = pickYear(r, SISWA_ANGKATAN_KEYS, 0);
      if (rawA > 1990 && rawA < 2100) angkatanSet.add(rawA);
    }
  }
  return {
    jenjang: [...jenjangSet].sort((a, b) => a.localeCompare(b, "id")),
    angkatan: [...angkatanSet].sort((a, b) => b - a)
  };
}
function normalizeAndImportTables(parsedMap, mappings, source, actor, enqueueForCloud = false, siswaFilter) {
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
  const hasSiswaTableSelected = mappings.some((m) => m.target === "siswa");
  const existingSiswaNis = new Set(db.siswa.map((s) => normalizeNisKey(s.nis)));
  const keptSiswaNis = /* @__PURE__ */ new Set();
  const filteredOutSiswaNis = /* @__PURE__ */ new Set();
  const matchesSiswaFilter = (rawJenjang, resolvedId, angkatan) => {
    if (!filterActive) return true;
    if (filterJenjangSet.size > 0) {
      const rawLower = rawJenjang.trim().toLowerCase();
      const idLower = resolvedId.trim().toLowerCase();
      const resolvedName = (db.jenjang.find((j) => j.id.toLowerCase() === idLower)?.nama || "").trim().toLowerCase();
      const rawNum = jenjangNumericKey(rawLower);
      const idNum = jenjangNumericKey(idLower);
      const jenjangMatched = rawLower !== "" && filterJenjangSet.has(rawLower) || idLower !== "" && filterJenjangSet.has(idLower) || resolvedName !== "" && filterJenjangSet.has(resolvedName) || rawNum !== null && filterJenjangNumericSet.has(rawNum) || idNum !== null && filterJenjangNumericSet.has(idNum) || rawLower !== "" && filterJenjangResolvedNames.has(rawLower) || rawLower !== "" && [...filterJenjangResolvedNames].some((fn) => {
        const esc = rawLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`, "i").test(fn);
      }) || resolvedName !== "" && [...filterJenjangResolvedNames].some((fn) => fn === resolvedName);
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
  for (const item of orderedMappings) {
    if (item.target === "skip") continue;
    const rows = getTableRows(parsedMap, item.name);
    if (!rows) {
      warnings.push(`Tabel "${item.name}" tidak ditemukan dalam hasil ekspor.`);
      continue;
    }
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
        const idx = db.jenjang.findIndex((j) => j.id.toUpperCase() === id);
        const rec = { id, nama, is_active: isActive };
        if (idx >= 0) {
          db.jenjang[idx] = rec;
          summary.updated++;
        } else {
          db.jenjang.push(rec);
          summary.inserted++;
        }
        jenjangIdMap.set(id, id);
        jenjangNameMap.set(nama.toLowerCase(), id);
        if (enqueueForCloud) enqueueSync("jenjang", rec.id, "upsert", rec);
      }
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
        const idx = db.tahun_ajaran.findIndex((t) => t.id === id);
        const rec = { id, label, is_active: isActive };
        if (idx >= 0) {
          db.tahun_ajaran[idx] = rec;
          summary.updated++;
        } else {
          db.tahun_ajaran.push(rec);
          summary.inserted++;
        }
        if (enqueueForCloud) enqueueSync("tahun_ajaran", rec.id, "upsert", rec);
      }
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
        const idx = db.jenis_bayar.findIndex((j) => j.id === id);
        if (idx >= 0) {
          db.jenis_bayar[idx] = { ...db.jenis_bayar[idx], ...rec, is_spp: id === "SPP" };
          summary.updated++;
        } else {
          db.jenis_bayar.push(rec);
          summary.inserted++;
        }
        if (enqueueForCloud) enqueueSync("jenis_bayar", rec.id, "upsert", rec);
      }
    } else if (item.target === "jenis_masuk" || item.target === "jenis_keluar") {
      const targetList = item.target === "jenis_masuk" ? db.jenis_masuk : db.jenis_keluar;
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
        const idx = targetList.findIndex((j) => j.id === id);
        if (idx >= 0) {
          targetList[idx] = rec;
          summary.updated++;
        } else {
          targetList.push(rec);
          summary.inserted++;
        }
        if (enqueueForCloud) enqueueSync(item.target, rec.id, "upsert", rec);
      }
    } else if (item.target === "siswa") {
      addAdj("Kolom orang tua/alamat/foto lama yang tidak digunakan otomatis dirampingkan");
      let filteredOutCount = 0;
      let missingKeyCount = 0;
      const seenJenjangSample = /* @__PURE__ */ new Set();
      const seenAngkatanSample = /* @__PURE__ */ new Set();
      for (const r of rows) {
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const nama = pickStr(r, SISWA_NAMA_KEYS);
        if (!nis || !nama) {
          missingKeyCount++;
          summary.skipped++;
          continue;
        }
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
          continue;
        }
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
        const idx = db.siswa.findIndex((s) => s.nis === rec.nis);
        if (idx >= 0) {
          db.siswa[idx] = rec;
          summary.updated++;
        } else {
          db.siswa.push(rec);
          summary.inserted++;
        }
        if (enqueueForCloud) enqueueSync("siswa", rec.nis, "upsert", rec);
      }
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
      let relatedSkipped = 0;
      let missingKeyCount = 0;
      for (const r of rows) {
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const namaKelas = pickStr(r, KELAS_NAMA_KEYS);
        if (!nis || !namaKelas) {
          missingKeyCount++;
          summary.skipped++;
          continue;
        }
        const trimmedNis = normalizeNisKey(nis);
        if (filterRelated && (filteredOutSiswaNis.has(trimmedNis) || hasSiswaTableSelected && !keptSiswaNis.has(trimmedNis) && !existingSiswaNis.has(trimmedNis))) {
          relatedSkipped++;
          summary.skipped++;
          continue;
        }
        const idTahun = normalizeTahunId(pickStr(r, ["id_tahun", "tahun", "tapel", "tahun_ajaran"]), activeTa);
        const tglUpload = normalizeDate(pickStr(r, ["tgl_upload", "tanggal", "created_at"]));
        const id = pickStr(r, ["id"]) || stableId("ks", `${trimmedNis}|${idTahun}`);
        const rec = {
          id,
          nis: trimmedNis,
          id_tahun: idTahun,
          nama_kelas: namaKelas.slice(0, 40),
          tgl_upload: tglUpload,
          updated_at: ts,
          deleted_at: null
        };
        const idx = db.kelas_siswa.findIndex((k) => k.id === rec.id || k.nis === rec.nis && k.id_tahun === rec.id_tahun && !k.deleted_at);
        if (idx >= 0) {
          db.kelas_siswa[idx] = { ...rec, id: db.kelas_siswa[idx].id };
          summary.updated++;
        } else {
          db.kelas_siswa.push(rec);
          summary.inserted++;
        }
        if (enqueueForCloud) enqueueSync("kelas_siswa", rec.id, "upsert", rec);
      }
      if (missingKeyCount > 0) {
        addAdj(`${missingKeyCount} baris mapping dilewati karena kolom NIS/kelas kosong`);
      }
      if (relatedSkipped > 0) {
        addAdj(`${relatedSkipped} mapping kelas dilewati mengikuti filter siswa`);
      }
      if (rows.length > 0 && summary.inserted === 0 && summary.updated === 0) {
        const sampleCols = [...rows[0].keys()].slice(0, 12).join(", ");
        warnings.push(
          `Tabel "${item.name}": 0 mapping kelas lolos impor${relatedSkipped > 0 ? " (semua tersaring filter siswa)" : ""}. Kolom sumber: [${sampleCols}].`
        );
      }
    } else if (item.target === "pembayaran") {
      const siswaByNis = new Map(db.siswa.map((s) => [s.nis, s]));
      let unifiedSpCount = 0;
      let relatedSkipped = 0;
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const nis = pickStr(r, SISWA_NIS_KEYS);
        const nominal = pickNum(r, ["nominal", "jumlah", "bayar", "total"], 0);
        if (!nis || nominal <= 0) {
          summary.skipped++;
          continue;
        }
        const trimmedNis = normalizeNisKey(nis);
        if (filterRelated && (filteredOutSiswaNis.has(trimmedNis) || hasSiswaTableSelected && !keptSiswaNis.has(trimmedNis) && !existingSiswaNis.has(trimmedNis))) {
          relatedSkipped++;
          summary.skipped++;
          continue;
        }
        const siswa = siswaByNis.get(trimmedNis) || siswaByNis.get(nis);
        const rawJenis = pickStr(r, ["jenis", "id_jenis", "kd_bayar", "jenis_bayar", "kode_bayar"]) || (item.name.toLowerCase().includes("spp") ? "SPP" : "LAIN");
        let jenis = rawJenis.trim().toUpperCase();
        if (jenis === "SP") {
          jenis = "SPP";
          unifiedSpCount++;
        }
        const isStorTable = item.name.toLowerCase().includes("stor");
        const dateKeys = isStorTable ? ["tglupdate", "tgl_update", "tanggal", "tgl_bayar", "tgl", "tgl_transaksi", "created_at"] : ["tanggal", "tgl_bayar", "tgl", "tgl_transaksi", "tglupdate", "tgl_update", "created_at"];
        const tanggal = pickDate(r, dateKeys);
        if (isStorTable && tryParseDate(pickStr(r, ["tglupdate", "tgl_update"]))) {
          addAdj("Tanggal transaksi diambil dari kolom tglupdate");
        }
        const idTahun = normalizeTahunId(pickStr(r, ["id_tahun", "tahun", "tapel", "tahun_ajaran"]), activeTa);
        const rawBulan = pickStr(r, ["id_bulan", "bulan", "bln"]);
        const idBulan = jenis === "SPP" ? normalizeBulanId(rawBulan) : null;
        if (rawBulan && idBulan) addAdj("Nama/angka bulan SPP dikonversi ke kode akademik 001A\u2013012L");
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
        const existingIdx = db.pembayaran.findIndex(
          (p) => p.id === rec.id || idBulan && jenis === "SPP" && !p.deleted_at && p.nis === rec.nis && p.id_tahun === rec.id_tahun && p.jenis === "SPP" && p.id_bulan === rec.id_bulan
        );
        if (existingIdx >= 0) {
          db.pembayaran[existingIdx] = { ...rec, id: db.pembayaran[existingIdx].id };
          summary.updated++;
        } else {
          db.pembayaran.push(rec);
          summary.inserted++;
        }
        if (enqueueForCloud) enqueueSync("pembayaran", rec.id, "upsert", rec);
      }
      if (unifiedSpCount > 0) {
        addAdj(`${unifiedSpCount} transaksi berkode SP lama disatukan ke kode SPP`);
      }
      if (relatedSkipped > 0) {
        addAdj(`${relatedSkipped} transaksi pembayaran dilewati mengikuti filter siswa`);
      }
    } else if (item.target === "pemasukan" || item.target === "pengeluaran") {
      const list = item.target === "pemasukan" ? db.pemasukan : db.pengeluaran;
      const defaultKode = item.target === "pemasukan" ? "LL" : "PU";
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const r = rows[rIdx];
        const nominal = pickNum(r, ["nominal", "jumlah", "nilai", "biaya"], 0);
        if (nominal <= 0) {
          summary.skipped++;
          continue;
        }
        const idJenis = (pickStr(r, ["id_jenis", "jenis", "kode", "kategori", "kd_jenis"]) || defaultKode).toUpperCase().slice(0, 10);
        const tanggal = pickDate(r, ["tanggal", "tgl", "tgl_transaksi", "tglupdate", "tgl_update", "created_at"]);
        const keterangan = pickStr(r, ["keterangan", "ket", "uraian", "deskripsi", "catatan"]) || idJenis;
        const rawId = pickStr(r, ["id", "id_pemasukan", "id_pengeluaran", "id_kas", "no"]);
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
        const idx = list.findIndex((x) => x.id === rec.id);
        if (idx >= 0) {
          list[idx] = rec;
          summary.updated++;
        } else {
          list.push(rec);
          summary.inserted++;
        }
        if (enqueueForCloud) enqueueSync(item.target, rec.id, "upsert", rec);
      }
      addAdj("Menambahkan UUID unik, updated_at, dan penanda soft-delete");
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
    }
    summary.adjustments = [...adjSet];
    totalInserted += summary.inserted;
    totalUpdated += summary.updated;
    totalSkipped += summary.skipped;
    summaries.push(summary);
  }
  const tableSummaryTxt = summaries.map((s) => `${s.source_table}\u2192${s.target} (+${s.inserted}/~${s.updated})`).join(", ");
  const filterNoteParts = [];
  if (filterJenjangSet.size > 0) filterNoteParts.push(`jenjang=${[...filterJenjangSet].join("/")}`);
  if (filterAngkatanSet.size > 0) filterNoteParts.push(`angkatan=${[...filterAngkatanSet].sort().join("/")}`);
  if (filterAngkatanMin !== null) filterNoteParts.push(`min=${filterAngkatanMin}`);
  if (filterAngkatanMax !== null) filterNoteParts.push(`max=${filterAngkatanMax}`);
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

// server.ts
var PORT = Number(process.env.PORT || 3e3);
var isProduction = process.env.NODE_ENV === "production";
var app = express();
var defaultJsonParser = express.json({ limit: "10mb" });
app.use((req, res, next) => {
  if (req.path === "/api/legacy/parse-dump" || req.path === "/api/legacy/import-dump") {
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
    ...secure ? ["Secure"] : []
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
    ...secure ? ["Secure"] : []
  ];
  res.setHeader("Set-Cookie", attrs.join("; "));
}
function extractRequestToken(req) {
  return parseBearerToken(req.headers.authorization) || parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
}
function requireAuth(req, res, next) {
  const token = extractRequestToken(req);
  const sess = getSession(token);
  if (!sess) {
    res.status(401).json({ error: "Sesi tidak valid atau telah berakhir. Silakan masuk kembali." });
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
  const items = rows.map((r) => ({
    label: r.jenis === "SPP" && r.id_bulan ? `SPP ${bulanMap.get(r.id_bulan) || r.id_bulan}` : jenisMap.get(r.jenis) || r.jenis,
    keterangan: r.keterangan || "",
    nominal: r.nominal
  }));
  return {
    kode_transaksi: formatReceiptCode(kodeOverride || first.kode_transaksi, first.tanggal),
    tanggal: first.tanggal,
    kasir: user?.nama_lengkap || "Petugas",
    nis: first.nis,
    nama_siswa: siswa?.nama || first.nis,
    jenjang: jenjang?.nama || first.id_jenjang,
    kelas: first.ket_kelas || siswa?.kelas || "-",
    semester: deriveSemester(rows, bulanUrutanMap),
    tahun_ajaran: tahun?.label || first.id_tahun,
    items,
    total: items.reduce((sum, i) => sum + i.nominal, 0)
  };
}
function buildReceiptFromCode(kodeTransaksi) {
  const db = getDb();
  const rows = db.pembayaran.filter((p) => !p.deleted_at && p.kode_transaksi === kodeTransaksi);
  return buildReceiptFromRows(rows);
}
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, time: (/* @__PURE__ */ new Date()).toISOString() });
});
app.get("/api/auth/status", (_req, res) => {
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
var setupSchema = z.object({
  nama_sekolah: z.string().min(3).max(100),
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z.string().min(2).max(60),
  password: z.string().min(6).max(100),
  sqlite_dir: z.string().max(400).optional(),
  load_demo_data: z.boolean().optional()
});
app.post("/api/auth/setup", async (req, res) => {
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
    const moved = await reconfigureQueueDbDir(sqlite_dir.trim());
    if (!moved.ok) {
      res.status(400).json({ error: moved.error || "Direktori SQLite tidak valid." });
      return;
    }
    db.sync_config.queue_db_dir = moved.dir;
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
    `Inisialisasi sekolah "${nama_sekolah.trim()}" oleh ${username} (SQLite queue: ${db.sync_config.queue_db_dir}).`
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
var loginSchema = z.object({
  username: z.string().min(1).max(60),
  password: z.string().min(1).max(120)
});
app.post("/api/auth/login", (req, res) => {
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
    if (a.length === b.length && crypto4.timingSafeEqual(a, b)) {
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
app.post("/api/auth/logout", (req, res) => {
  const token = extractRequestToken(req);
  deleteSession(token);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});
app.get("/api/auth/me", requireAuth, (req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth.userId);
  if (!user || !user.active) {
    res.status(401).json({ error: "Akun tidak ditemukan atau nonaktif." });
    return;
  }
  res.json({ user: getPublicUser(user) });
});
var changePasswordSchema = z.object({
  old_password: z.string().min(1),
  new_password: z.string().min(6).max(100)
});
app.post("/api/auth/change-password", requireAuth, (req, res) => {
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
app.get("/api/master", requireAuth, (_req, res) => {
  const db = getDb();
  res.json({
    profile: db.school_profile,
    jenjang: db.jenjang,
    tahun_ajaran: db.tahun_ajaran,
    bulan_akademik: db.bulan_akademik,
    jenis_bayar: db.jenis_bayar,
    jenis_masuk: db.jenis_masuk,
    jenis_keluar: db.jenis_keluar
  });
});
var profileSchema = z.object({
  app_name: z.string().trim().min(2).max(50).optional(),
  nama_sekolah: z.string().min(2).max(100),
  alamat_singkat: z.string().max(160),
  telepon: z.string().max(40),
  header_kop: z.string().max(120),
  footer_kwitansi: z.string().max(160),
  logo_url: z.string().max(75e4).optional()
});
function isSafeLogoUrl(url) {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  return trimmed.startsWith("/src/assets/") || trimmed.startsWith("data:image/png;base64,") || trimmed.startsWith("data:image/jpeg;base64,") || trimmed.startsWith("data:image/webp;base64,");
}
app.put("/api/master/profile", requireAuth, requireRoles("superadmin"), (req, res) => {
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
    logo_url: parsed.data.logo_url !== void 0 ? parsed.data.logo_url.trim() : db.school_profile.logo_url,
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
  enqueueSync("school_profile", "1", "upsert", db.school_profile);
  writeAudit(req.auth, "UPDATE", "profil", "Memperbarui nama aplikasi, profil, logo, & kop kwitansi sekolah.");
  saveDb();
  res.json(db.school_profile);
});
var simpleMasterSchema = z.object({
  id: z.string().min(1).max(12).regex(/^[a-zA-Z0-9_-]+$/),
  nama: z.string().min(1).max(80),
  nominal_default: z.number().int().min(0).optional(),
  ket: z.string().max(120).optional(),
  is_spp: z.boolean().optional()
});
app.post("/api/master/:type", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const type = req.params.type;
  const db = getDb();
  if (type === "jenjang") {
    const parsed = z.object({
      id: z.string().min(2).max(10),
      nama: z.string().min(1).max(60),
      is_active: z.boolean().optional()
    }).safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Data jenjang tidak valid." });
    const id = parsed.data.id.trim().toUpperCase();
    const idx = db.jenjang.findIndex((j) => j.id === id);
    const existingActive = idx >= 0 ? db.jenjang[idx].is_active !== false : true;
    const rec = {
      id,
      nama: parsed.data.nama.trim(),
      is_active: parsed.data.is_active !== void 0 ? parsed.data.is_active : existingActive
    };
    if (idx >= 0) db.jenjang[idx] = rec;
    else db.jenjang.push(rec);
    enqueueSync("jenjang", rec.id, "upsert", rec);
    writeAudit(req.auth, idx >= 0 ? "UPDATE" : "CREATE", "jenjang", `${rec.id} - ${rec.nama} (${rec.is_active ? "Aktif" : "Nonaktif"})`);
    saveDb();
    return void res.json(rec);
  }
  if (type === "tahun_ajaran") {
    const parsed = z.object({ id: z.string().min(3).max(12), label: z.string().min(4).max(30), is_active: z.boolean().optional() }).safeParse(req.body);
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
        if (t.id !== rec.id) t.is_active = false;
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
app.patch("/api/master/jenjang/:id/toggle", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = db.jenjang.find((j) => j.id === id);
  if (!target) {
    res.status(404).json({ error: "Jenjang tidak ditemukan." });
    return;
  }
  const parsed = z.object({ is_active: z.boolean().optional() }).safeParse(req.body || {});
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
app.patch("/api/master/tahun_ajaran/:id/activate", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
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
app.delete("/api/master/:type/:id", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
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
  const allowed = ["jenjang", "tahun_ajaran", "jenis_bayar", "jenis_masuk", "jenis_keluar"];
  if (!allowed.includes(type)) {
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
  writeAudit(req.auth, "DELETE", type, `Menghapus kode ${id}`);
  saveDb();
  res.json({ ok: true });
});
app.get("/api/users", requireAuth, requireRoles("superadmin", "admin"), (_req, res) => {
  const db = getDb();
  res.json(db.users.map(getPublicUser));
});
var createUserSchema = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z.string().min(2).max(60),
  password: z.string().min(6).max(100),
  role: z.enum(["superadmin", "admin", "bendahara", "kepsek", "ttusaha", "siswa"]),
  nis_link: z.string().max(30).nullable().optional()
});
app.post("/api/users", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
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
app.delete("/api/users/:id", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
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
app.get("/api/dashboard", requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth.role === "siswa") {
    const nis = req.auth.nisLink;
    const student = nis ? db.siswa.find((s) => s.nis === nis && !s.deleted_at) : void 0;
    const pays = nis ? enrichPembayaran(
      db.pembayaran.filter((p) => !p.deleted_at && p.nis === nis).sort((a, b) => b.tanggal.localeCompare(a.tanggal))
    ) : [];
    res.json({ student: student || null, payments: pays });
    return;
  }
  const today = /* @__PURE__ */ new Date();
  const todayStr2 = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(
    today.getDate()
  ).padStart(2, "0")}`;
  const monthPrefix = todayStr2.slice(0, 7);
  const activeSiswa = db.siswa.filter((s) => !s.deleted_at);
  const activePays = db.pembayaran.filter((p) => !p.deleted_at);
  const activeIn = db.pemasukan.filter((p) => !p.deleted_at);
  const activeOut = db.pengeluaran.filter((p) => !p.deleted_at);
  const bayarHariIni = activePays.filter((p) => p.tanggal === todayStr2).reduce((s, p) => s + p.nominal, 0);
  const masukLainHariIni = activeIn.filter((p) => p.tanggal === todayStr2).reduce((s, p) => s + p.nominal, 0);
  const keluarHariIni = activeOut.filter((p) => p.tanggal === todayStr2).reduce((s, p) => s + p.nominal, 0);
  const trxHariIni = activePays.filter((p) => p.tanggal === todayStr2).length;
  const bayarBulanIni = activePays.filter((p) => p.tanggal.startsWith(monthPrefix)).reduce((s, p) => s + p.nominal, 0);
  const masukLainBulanIni = activeIn.filter((p) => p.tanggal.startsWith(monthPrefix)).reduce((s, p) => s + p.nominal, 0);
  const keluarBulanIni = activeOut.filter((p) => p.tanggal.startsWith(monthPrefix)).reduce((s, p) => s + p.nominal, 0);
  const trend = [];
  for (let i = 6; i >= 0; i--) {
    const d = /* @__PURE__ */ new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const label = d.toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
    const masuk = activePays.filter((p) => p.tanggal === key).reduce((s, p) => s + p.nominal, 0) + activeIn.filter((p) => p.tanggal === key).reduce((s, p) => s + p.nominal, 0);
    const keluar = activeOut.filter((p) => p.tanggal === key).reduce((s, p) => s + p.nominal, 0);
    trend.push({ tanggal: key, label, masuk, keluar });
  }
  const byJenjang = db.jenjang.map((j) => ({
    id: j.id,
    nama: j.nama,
    is_active: j.is_active !== false,
    siswa_count: activeSiswa.filter((s) => s.id_jenjang === j.id).length,
    total_bayar: activePays.filter((p) => p.id_jenjang === j.id).reduce((s, p) => s + p.nominal, 0)
  })).filter((j) => j.is_active || j.siswa_count > 0 || j.total_bayar > 0);
  const recentPayments = enrichPembayaran(
    [...activePays].sort((a, b) => (b.tanggal + b.updated_at).localeCompare(a.tanggal + a.updated_at)).slice(0, 8)
  );
  res.json({
    today: todayStr2,
    summary: {
      total_siswa: activeSiswa.length,
      masuk_hari_ini: bayarHariIni + masukLainHariIni,
      keluar_hari_ini: keluarHariIni,
      trx_hari_ini: trxHariIni,
      masuk_bulan_ini: bayarBulanIni + masukLainBulanIni,
      keluar_bulan_ini: keluarBulanIni,
      saldo_bulan_ini: bayarBulanIni + masukLainBulanIni - keluarBulanIni
    },
    trend,
    by_jenjang: byJenjang,
    recent_payments: recentPayments,
    sync_pending: (() => {
      const counts = getQueueCounts();
      return counts.pending_count + counts.failed_count;
    })()
  });
});
app.get("/api/siswa", requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth.role === "siswa") {
    const s = db.siswa.find((x) => x.nis === req.auth.nisLink && !x.deleted_at);
    res.json(s ? [s] : []);
    return;
  }
  const q = String(req.query.q || "").trim().toLowerCase();
  const jenjang = String(req.query.jenjang || "").trim();
  const kelas = String(req.query.kelas || "").trim();
  let list = db.siswa.filter((s) => !s.deleted_at);
  if (jenjang && jenjang !== "ALL") list = list.filter((s) => s.id_jenjang === jenjang);
  if (kelas && kelas !== "ALL") list = list.filter((s) => s.kelas === kelas);
  if (q) {
    list = list.filter(
      (s) => s.nis.toLowerCase().includes(q) || s.nama.toLowerCase().includes(q) || s.kelas.toLowerCase().includes(q)
    );
  }
  list.sort((a, b) => a.nama.localeCompare(b.nama));
  res.json(list);
});
app.get("/api/siswa/:nis", requireAuth, (req, res) => {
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
  const payments = enrichPembayaran(
    db.pembayaran.filter((p) => !p.deleted_at && p.nis === nis).sort((a, b) => b.tanggal.localeCompare(a.tanggal))
  );
  const sppPaidMonths = payments.filter((p) => p.jenis === "SPP" && p.id_tahun === tahun && p.id_bulan).map((p) => p.id_bulan);
  res.json({
    siswa,
    tahun_ajaran: tahun,
    spp_paid_months: [...new Set(sppPaidMonths)],
    payments
  });
});
var siswaSchema = z.object({
  nis: z.string().min(2).max(30),
  nama: z.string().min(2).max(100),
  id_jenjang: z.string().min(1).max(10),
  kelas: z.string().min(1).max(30),
  spp_nominal: z.number().int().min(0),
  angkatan: z.number().int().min(2e3).max(2100),
  ttl: z.string().max(100).optional(),
  kelamin: z.enum(["", "L", "P"]).optional()
});
app.post("/api/siswa", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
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
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  const rec = {
    nis,
    nama: parsed.data.nama.trim(),
    id_jenjang: parsed.data.id_jenjang.trim(),
    kelas: parsed.data.kelas.trim(),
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
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || "TH2627";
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
  writeAudit(req.auth, "CREATE", "siswa", `Menambahkan siswa ${rec.nis} - ${rec.nama} (${rec.kelas}).`);
  saveDb();
  res.status(201).json(rec);
});
app.put("/api/siswa/:nis", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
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
  Object.assign(rec, {
    nama: parsed.data.nama.trim(),
    id_jenjang: parsed.data.id_jenjang.trim(),
    kelas: parsed.data.kelas.trim(),
    spp_nominal: parsed.data.spp_nominal,
    angkatan: parsed.data.angkatan,
    ttl: parsed.data.ttl?.trim() || "",
    kelamin: parsed.data.kelamin || "",
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  });
  enqueueSync("siswa", rec.nis, "upsert", rec);
  writeAudit(req.auth, "UPDATE", "siswa", `Memperbarui siswa ${rec.nis} - ${rec.nama}.`);
  saveDb();
  res.json(rec);
});
app.delete("/api/siswa/:nis", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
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
var mappingSchema = z.object({
  id_tahun: z.string().min(2).max(12),
  nama_kelas_baru: z.string().min(1).max(30),
  id_jenjang_baru: z.string().min(1).max(10).optional(),
  nis_list: z.array(z.string().min(1)).min(1)
});
app.post("/api/siswa/mapping", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const parsed = mappingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Data mapping kelas tidak valid." });
    return;
  }
  const db = getDb();
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  let updated = 0;
  for (const nis of parsed.data.nis_list) {
    const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
    if (!siswa) continue;
    siswa.kelas = parsed.data.nama_kelas_baru.trim();
    if (parsed.data.id_jenjang_baru) siswa.id_jenjang = parsed.data.id_jenjang_baru;
    siswa.updated_at = ts;
    enqueueSync("siswa", siswa.nis, "upsert", siswa);
    const ks = {
      id: crypto4.randomUUID(),
      nis,
      id_tahun: parsed.data.id_tahun,
      nama_kelas: parsed.data.nama_kelas_baru.trim(),
      tgl_upload: today,
      updated_at: ts,
      deleted_at: null
    };
    db.kelas_siswa.push(ks);
    enqueueSync("kelas_siswa", ks.id, "upsert", ks);
    updated++;
  }
  writeAudit(
    req.auth,
    "MAPPING_KELAS",
    "kelas_siswa",
    `Memindahkan ${updated} siswa ke kelas "${parsed.data.nama_kelas_baru}" (${parsed.data.id_tahun}).`
  );
  saveDb();
  res.json({ ok: true, updated });
});
var XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
function xlsHeader(labels) {
  return labels.map((v) => ({
    value: v,
    type: String,
    fontWeight: "bold",
    backgroundColor: "#E0E7FF"
  }));
}
function buildReferenceSheet() {
  const db = getDb();
  const rows = [
    xlsHeader(["Jenis Referensi", "Kode", "Nama / Label", "Status"])
  ];
  for (const j of db.jenjang) {
    rows.push(["Jenjang", j.id, j.nama, j.is_active !== false ? "Aktif" : "Nonaktif"]);
  }
  for (const t of db.tahun_ajaran) {
    rows.push(["Tahun Ajaran", t.id, t.label, t.is_active ? "Aktif" : "Arsip"]);
  }
  return rows;
}
app.get("/api/siswa/export/xlsx", requireAuth, requireRoles("superadmin", "admin", "ttusaha", "kepsek", "bendahara"), async (_req, res) => {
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
    const buffer = await writeXlsxFile(data, {
      sheet: "Data Siswa",
      columns: [
        { width: 15 },
        { width: 28 },
        { width: 14 },
        { width: 24 },
        { width: 14 },
        { width: 15 },
        { width: 11 },
        { width: 6 },
        { width: 24 }
      ]
    }).toBuffer();
    res.setHeader("Content-Type", XLSX_MIME);
    res.setHeader("Content-Disposition", 'attachment; filename="data-siswa-kassekolah.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Gagal membuat file Excel data siswa." });
  }
});
app.get("/api/siswa/template/siswa", requireAuth, requireRoles("superadmin", "admin", "ttusaha", "kepsek", "bendahara"), async (_req, res) => {
  try {
    const db = getDb();
    const activeJenjang = db.jenjang.filter((j) => j.is_active !== false);
    const j1 = activeJenjang[0]?.id || db.jenjang[0]?.id || "J02";
    const j2 = activeJenjang[1]?.id || j1;
    const year = (/* @__PURE__ */ new Date()).getFullYear();
    const sheet1 = [
      xlsHeader(["nis", "nama", "id_jenjang", "kelas", "spp_nominal", "angkatan", "kelamin", "ttl"]),
      [{ value: `${String(year).slice(-2)}001`, type: String }, { value: "Contoh Siswa Satu", type: String }, { value: j1, type: String }, { value: "7 A", type: String }, { value: 185e3, type: Number }, { value: year, type: Number }, { value: "L", type: String }, { value: "Bogor, 12 Mei 2013", type: String }],
      [{ value: `${String(year).slice(-2)}002`, type: String }, { value: "Contoh Siswa Dua", type: String }, { value: j2, type: String }, { value: "10 IPA 1", type: String }, { value: 25e4, type: Number }, { value: year, type: Number }, { value: "P", type: String }, { value: "Jakarta, 04 Agustus 2010", type: String }]
    ];
    const buffer = await writeXlsxFile([
      {
        sheet: "Data Siswa",
        data: sheet1,
        columns: [
          { width: 15 },
          { width: 26 },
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
        columns: [{ width: 16 }, { width: 12 }, { width: 32 }, { width: 12 }]
      }
    ]).toBuffer();
    res.setHeader("Content-Type", XLSX_MIME);
    res.setHeader("Content-Disposition", 'attachment; filename="template-data-siswa.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Gagal membuat template Excel data siswa." });
  }
});
app.get("/api/siswa/template/kelas", requireAuth, requireRoles("superadmin", "admin", "ttusaha", "kepsek", "bendahara"), async (_req, res) => {
  try {
    const db = getDb();
    const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || db.tahun_ajaran[0]?.id || "TH2627";
    const activeSiswa = db.siswa.filter((s) => !s.deleted_at).slice(0, 3);
    const defaultJenjang = db.jenjang.find((j) => j.is_active !== false)?.id || "J02";
    const sampleRows = activeSiswa.length > 0 ? activeSiswa.map((s) => [
      { value: s.nis, type: String },
      { value: activeTa, type: String },
      { value: s.kelas, type: String },
      { value: s.id_jenjang, type: String }
    ]) : [
      [{ value: "26001", type: String }, { value: activeTa, type: String }, { value: "8 A", type: String }, { value: defaultJenjang, type: String }],
      [{ value: "26002", type: String }, { value: activeTa, type: String }, { value: "11 IPA 1", type: String }, { value: defaultJenjang, type: String }]
    ];
    const buffer = await writeXlsxFile([
      {
        sheet: "Mapping Kelas",
        data: [xlsHeader(["nis", "id_tahun", "nama_kelas_baru", "id_jenjang_baru"]), ...sampleRows],
        columns: [{ width: 16 }, { width: 13 }, { width: 20 }, { width: 18 }]
      },
      {
        sheet: "Referensi Kode",
        data: buildReferenceSheet(),
        columns: [{ width: 16 }, { width: 12 }, { width: 32 }, { width: 12 }]
      }
    ]).toBuffer();
    res.setHeader("Content-Type", XLSX_MIME);
    res.setHeader("Content-Disposition", 'attachment; filename="template-mapping-kelas.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Gagal membuat template Excel mapping kelas." });
  }
});
var importMappingSchema = z.object({
  rows: z.array(
    z.object({
      nis: z.string().min(1).max(30),
      id_tahun: z.string().min(2).max(12),
      nama_kelas_baru: z.string().min(1).max(30),
      id_jenjang_baru: z.string().max(10).optional()
    })
  ).min(1).max(500)
});
app.post("/api/siswa/mapping/import", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const parsed = importMappingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Format baris CSV mapping kelas tidak valid." });
    return;
  }
  const db = getDb();
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  let updated = 0;
  let skipped = 0;
  for (const row of parsed.data.rows) {
    const nis = row.nis.trim();
    const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
    if (!siswa) {
      skipped++;
      continue;
    }
    siswa.kelas = row.nama_kelas_baru.trim();
    if (row.id_jenjang_baru && row.id_jenjang_baru.trim()) {
      siswa.id_jenjang = row.id_jenjang_baru.trim().toUpperCase();
    }
    siswa.updated_at = ts;
    enqueueSync("siswa", siswa.nis, "upsert", siswa);
    const ks = {
      id: crypto4.randomUUID(),
      nis,
      id_tahun: row.id_tahun.trim().toUpperCase(),
      nama_kelas: siswa.kelas,
      tgl_upload: today,
      updated_at: ts,
      deleted_at: null
    };
    db.kelas_siswa.push(ks);
    enqueueSync("kelas_siswa", ks.id, "upsert", ks);
    updated++;
  }
  writeAudit(
    req.auth,
    "IMPORT_MAPPING_KELAS",
    "kelas_siswa",
    `Impor CSV mapping kelas: ${updated} siswa diperbarui, ${skipped} NIS tidak ditemukan.`
  );
  saveDb();
  res.json({ ok: true, updated, skipped });
});
var importSiswaSchema = z.object({
  rows: z.array(siswaSchema).min(1).max(500)
});
app.post("/api/siswa/import", requireAuth, requireRoles("superadmin", "admin", "ttusaha"), (req, res) => {
  const parsed = importSiswaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Format baris impor tidak valid." });
    return;
  }
  const db = getDb();
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const today = ts.slice(0, 10);
  let inserted = 0;
  let updated = 0;
  for (const row of parsed.data.rows) {
    const nis = row.nis.trim();
    const existing = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
    if (existing) {
      Object.assign(existing, {
        nama: row.nama.trim(),
        id_jenjang: row.id_jenjang.trim(),
        kelas: row.kelas.trim(),
        spp_nominal: row.spp_nominal,
        angkatan: row.angkatan,
        ttl: row.ttl?.trim() || existing.ttl,
        kelamin: row.kelamin ?? existing.kelamin,
        updated_at: ts
      });
      enqueueSync("siswa", nis, "upsert", existing);
      updated++;
    } else {
      const rec = {
        nis,
        nama: row.nama.trim(),
        id_jenjang: row.id_jenjang.trim(),
        kelas: row.kelas.trim(),
        spp_nominal: row.spp_nominal,
        angkatan: row.angkatan,
        ttl: row.ttl?.trim() || "",
        kelamin: row.kelamin || "",
        created_at: today,
        updated_at: ts,
        deleted_at: null
      };
      db.siswa.push(rec);
      enqueueSync("siswa", nis, "upsert", rec);
      inserted++;
    }
  }
  writeAudit(req.auth, "IMPORT_SISWA", "siswa", `Impor massal: ${inserted} baru, ${updated} diperbarui.`);
  saveDb();
  res.json({ ok: true, inserted, updated });
});
app.get("/api/pembayaran", requireAuth, (req, res) => {
  const db = getDb();
  let rows = db.pembayaran.filter((p) => !p.deleted_at);
  if (req.auth.role === "siswa") {
    rows = rows.filter((p) => p.nis === req.auth.nisLink);
  } else {
    const start = String(req.query.start || "");
    const end = String(req.query.end || "");
    const jenis = String(req.query.jenis || "");
    const jenjang = String(req.query.jenjang || "");
    const q = String(req.query.q || "").trim().toLowerCase();
    if (start) rows = rows.filter((p) => p.tanggal >= start);
    if (end) rows = rows.filter((p) => p.tanggal <= end);
    if (jenis && jenis !== "ALL") rows = rows.filter((p) => p.jenis === jenis);
    if (jenjang && jenjang !== "ALL") rows = rows.filter((p) => p.id_jenjang === jenjang);
    if (q) {
      const sMap = new Map(db.siswa.map((s) => [s.nis, s.nama.toLowerCase()]));
      rows = rows.filter(
        (p) => p.nis.toLowerCase().includes(q) || p.kode_transaksi.toLowerCase().includes(q) || (sMap.get(p.nis) || "").includes(q) || p.keterangan.toLowerCase().includes(q)
      );
    }
  }
  rows.sort((a, b) => (b.tanggal + b.updated_at).localeCompare(a.tanggal + a.updated_at));
  res.json(enrichPembayaran(rows.slice(0, 300)));
});
var paySchema = z.object({
  nis: z.string().min(1).max(30),
  id_tahun: z.string().min(1).max(12),
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(
    z.object({
      jenis: z.string().min(1).max(10),
      id_bulan: z.string().nullable().optional(),
      nominal: z.number().int().positive(),
      keterangan: z.string().max(150).optional()
    })
  ).min(1)
});
app.post("/api/pembayaran", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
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
  const ts = (/* @__PURE__ */ new Date()).toISOString();
  const kodeTransaksi = nextReceiptCode(parsed.data.tanggal);
  const created = [];
  for (const item of parsed.data.items) {
    const normalizedJenis = item.jenis.trim().toUpperCase() === "SP" ? "SPP" : item.jenis.trim().toUpperCase();
    const idBulan = normalizedJenis === "SPP" ? item.id_bulan || null : null;
    if (normalizedJenis === "SPP" && idBulan) {
      const duplicate = db.pembayaran.find(
        (p) => !p.deleted_at && p.nis === siswa.nis && p.id_tahun === parsed.data.id_tahun && p.jenis === "SPP" && p.id_bulan === idBulan
      );
      if (duplicate) {
        const bName = db.bulan_akademik.find((b) => b.id === idBulan)?.nama || idBulan;
        res.status(409).json({ error: `SPP bulan ${bName} untuk tahun ajaran ini sudah dibayar.` });
        return;
      }
    }
    const pay = {
      id: crypto4.randomUUID(),
      kode_transaksi: kodeTransaksi,
      id_bayar: idBulan ? `${siswa.nis}-${idBulan}-${parsed.data.id_tahun}` : `${siswa.nis}-${normalizedJenis}-${Date.now().toString(36).slice(-4)}`,
      nis: siswa.nis,
      id_jenjang: siswa.id_jenjang,
      ket_kelas: siswa.kelas,
      id_tahun: parsed.data.id_tahun,
      jenis: normalizedJenis,
      id_bulan: idBulan,
      nominal: item.nominal,
      tanggal: parsed.data.tanggal,
      keterangan: item.keterangan?.trim() || "",
      user_id: req.auth.userId,
      updated_at: ts,
      deleted_at: null
    };
    db.pembayaran.push(pay);
    enqueueSync("pembayaran", pay.id, "upsert", pay);
    created.push(pay);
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
app.get("/api/pembayaran/last", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 30);
  const db = getDb();
  const siswaMap = new Map(db.siswa.map((s) => [s.nis, s.nama]));
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));
  const groups = /* @__PURE__ */ new Map();
  const active = db.pembayaran.filter((p) => !p.deleted_at).sort((a, b) => (b.tanggal + b.updated_at).localeCompare(a.tanggal + a.updated_at));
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
    const lbl = p.jenis === "SPP" && p.id_bulan ? `SPP ${bulanMap.get(p.id_bulan) || p.id_bulan}` : jenisMap.get(p.jenis) || p.jenis;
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
app.get("/api/pembayaran/receipt/:kode", requireAuth, (req, res) => {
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
app.get("/api/pembayaran/receipt-day/:nis/:tanggal", requireAuth, (req, res) => {
  const nis = req.params.nis.trim();
  const tanggal = req.params.tanggal.trim().slice(0, 10);
  if (req.auth.role === "siswa" && nis !== req.auth.nisLink) {
    res.status(403).json({ error: "Tidak memiliki akses ke kwitansi siswa lain." });
    return;
  }
  const db = getDb();
  const rows = db.pembayaran.filter((p) => !p.deleted_at && p.nis === nis && p.tanggal === tanggal).sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  const receipt = buildReceiptFromRows(rows);
  if (!receipt) {
    res.status(404).json({ error: "Tidak ada transaksi siswa pada tanggal tersebut." });
    return;
  }
  res.json(receipt);
});
app.get("/api/pembayaran/receipt-item/:id", requireAuth, (req, res) => {
  const db = getDb();
  const row = db.pembayaran.find((p) => !p.deleted_at && p.id === req.params.id.trim());
  if (!row) {
    res.status(404).json({ error: "Item transaksi tidak ditemukan." });
    return;
  }
  if (req.auth.role === "siswa" && row.nis !== req.auth.nisLink) {
    res.status(403).json({ error: "Tidak memiliki akses ke transaksi siswa lain." });
    return;
  }
  const receipt = buildReceiptFromRows([row]);
  res.json(receipt);
});
app.delete("/api/pembayaran/:id", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const db = getDb();
  const row = db.pembayaran.find((p) => p.id === req.params.id && !p.deleted_at);
  if (!row) {
    res.status(404).json({ error: "Transaksi tidak ditemukan." });
    return;
  }
  row.deleted_at = (/* @__PURE__ */ new Date()).toISOString();
  row.updated_at = row.deleted_at;
  enqueueSync("pembayaran", row.id, "delete", row);
  writeAudit(req.auth, "DELETE", "pembayaran", `Membatalkan ${row.kode_transaksi} (${row.jenis}) Rp ${row.nominal}`);
  saveDb();
  res.json({ ok: true });
});
var kasSchema = z.object({
  id_jenis: z.string().min(1).max(10),
  nominal: z.number().int().positive(),
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  keterangan: z.string().min(1).max(160)
});
app.get("/api/kas/:kind", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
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
  let rows = db[kind].filter((r) => !r.deleted_at);
  if (start) rows = rows.filter((r) => r.tanggal >= start);
  if (end) rows = rows.filter((r) => r.tanggal <= end);
  rows.sort((a, b) => (b.tanggal + b.updated_at).localeCompare(a.tanggal + a.updated_at));
  res.json(
    rows.map((r) => ({
      ...r,
      jenis_nama: jenisMap.get(r.id_jenis) || r.id_jenis,
      user_nama: userMap.get(r.user_id) || "Petugas"
    }))
  );
});
app.post("/api/kas/:kind", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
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
  const db = getDb();
  const entry = {
    id: crypto4.randomUUID(),
    id_jenis: parsed.data.id_jenis.trim().toUpperCase(),
    nominal: parsed.data.nominal,
    tanggal: parsed.data.tanggal,
    keterangan: parsed.data.keterangan.trim(),
    user_id: req.auth.userId,
    updated_at: (/* @__PURE__ */ new Date()).toISOString(),
    deleted_at: null
  };
  db[kind].push(entry);
  enqueueSync(kind, entry.id, "upsert", entry);
  writeAudit(req.auth, "CREATE", kind, `${entry.id_jenis} \xB7 ${entry.keterangan} \xB7 Rp ${entry.nominal.toLocaleString("id-ID")}`);
  saveDb();
  res.status(201).json(entry);
});
app.delete("/api/kas/:kind/:id", requireAuth, requireRoles("superadmin", "admin", "bendahara"), (req, res) => {
  const kind = req.params.kind;
  if (kind !== "pemasukan" && kind !== "pengeluaran") {
    res.status(404).json({ error: "Jenis kas tidak dikenali." });
    return;
  }
  const db = getDb();
  const row = db[kind].find((r) => r.id === req.params.id && !r.deleted_at);
  if (!row) {
    res.status(404).json({ error: "Data kas tidak ditemukan." });
    return;
  }
  row.deleted_at = (/* @__PURE__ */ new Date()).toISOString();
  row.updated_at = row.deleted_at;
  enqueueSync(kind, row.id, "delete", row);
  writeAudit(req.auth, "DELETE", kind, `Menghapus ${row.keterangan} (Rp ${row.nominal})`);
  saveDb();
  res.json({ ok: true });
});
app.get("/api/laporan", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const start = String(req.query.start || today);
  const end = String(req.query.end || start);
  const jenjang = String(req.query.jenjang || "ALL");
  const jenis = String(req.query.jenis || "ALL");
  let pays = db.pembayaran.filter((p) => !p.deleted_at && p.tanggal >= start && p.tanggal <= end);
  if (jenjang !== "ALL") pays = pays.filter((p) => p.id_jenjang === jenjang);
  if (jenis !== "ALL") pays = pays.filter((p) => p.jenis === jenis);
  const masukLain = jenjang === "ALL" && jenis === "ALL" ? db.pemasukan.filter((p) => !p.deleted_at && p.tanggal >= start && p.tanggal <= end) : [];
  const keluar = jenjang === "ALL" && jenis === "ALL" ? db.pengeluaran.filter((p) => !p.deleted_at && p.tanggal >= start && p.tanggal <= end) : [];
  const jenisBayarMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const jenisMasukMap = new Map(db.jenis_masuk.map((j) => [j.id, j.nama]));
  const jenisKeluarMap = new Map(db.jenis_keluar.map((j) => [j.id, j.nama]));
  const rekapPosMap = /* @__PURE__ */ new Map();
  for (const p of pays) {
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
  const totalBayar = pays.reduce((s, p) => s + p.nominal, 0);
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
app.get("/api/laporan/siswa", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek", "ttusaha"), (req, res) => {
  const db = getDb();
  const angkatan = String(req.query.angkatan || "ALL");
  const jenjang = String(req.query.jenjang || "ALL");
  const kelas = String(req.query.kelas || "ALL");
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  let list = db.siswa.filter((s) => !s.deleted_at);
  if (angkatan !== "ALL") list = list.filter((s) => String(s.angkatan) === angkatan);
  if (jenjang !== "ALL") list = list.filter((s) => s.id_jenjang === jenjang);
  if (kelas !== "ALL") list = list.filter((s) => s.kelas === kelas);
  list.sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));
  const angkatanOptions = [...new Set(db.siswa.filter((s) => !s.deleted_at).map((s) => s.angkatan))].sort((a, b) => b - a);
  const kelasOptions = [...new Set(db.siswa.filter((s) => !s.deleted_at).map((s) => s.kelas))].sort();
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
app.get("/api/laporan/spp", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || "kelas");
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || "TH2627";
  const tahun = String(req.query.tahun || activeTa);
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const tahunLabel = db.tahun_ajaran.find((t) => t.id === tahun)?.label || tahun;
  const kelasOptions = [...new Set(db.siswa.filter((s) => !s.deleted_at).map((s) => s.kelas))].sort();
  if (mode === "nis") {
    const nis = String(req.query.nis || "").trim();
    const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at) || null;
    const pays2 = siswa ? db.pembayaran.filter((p) => !p.deleted_at && p.nis === nis && p.id_tahun === tahun && p.jenis === "SPP") : [];
    const byBulan = new Map(pays2.map((p) => [p.id_bulan, p]));
    const rows2 = db.bulan_akademik.map((b) => {
      const p = byBulan.get(b.id);
      return {
        id_bulan: b.id,
        bulan: b.nama,
        lunas: Boolean(p),
        tanggal: p?.tanggal || null,
        kode_transaksi: p?.kode_transaksi || null,
        nominal: p?.nominal || 0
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
      total: rows2.reduce((s, r) => s + r.nominal, 0)
    });
    return;
  }
  if (mode === "tanggal") {
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const rows2 = enrichPembayaran(
      db.pembayaran.filter((p) => !p.deleted_at && p.jenis === "SPP" && p.tanggal >= start && p.tanggal <= end).sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    );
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
  let students = db.siswa.filter((s) => !s.deleted_at);
  if (kelas !== "ALL") students = students.filter((s) => s.kelas === kelas);
  students.sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));
  const pays = db.pembayaran.filter((p) => !p.deleted_at && p.id_tahun === tahun && p.jenis === "SPP");
  const payIndex = /* @__PURE__ */ new Map();
  for (const p of pays) {
    if (p.id_bulan) payIndex.set(`${p.nis}:${p.id_bulan}`, p.nominal);
  }
  const rows = students.map((s) => {
    const bulanStatus = {};
    let total = 0;
    let lunasCount = 0;
    for (const b of db.bulan_akademik) {
      const val = payIndex.get(`${s.nis}:${b.id}`) || 0;
      bulanStatus[b.id] = val;
      if (val > 0) {
        total += val;
        lunasCount += 1;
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
app.get("/api/laporan/lain", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || "tanggal");
  const jenis = String(req.query.jenis || "ALL");
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || "TH2627";
  const tahun = String(req.query.tahun || activeTa);
  const kelasOptions = [...new Set(db.siswa.filter((s) => !s.deleted_at).map((s) => s.kelas))].sort();
  let rows = db.pembayaran.filter((p) => !p.deleted_at && p.jenis !== "SPP");
  if (jenis !== "ALL") rows = rows.filter((p) => p.jenis === jenis);
  if (mode === "nis") {
    const nis = String(req.query.nis || "").trim();
    rows = nis ? rows.filter((p) => p.nis === nis) : [];
  } else if (mode === "kelas") {
    const kelas = String(req.query.kelas || "ALL");
    rows = rows.filter((p) => p.id_tahun === tahun);
    if (kelas !== "ALL") rows = rows.filter((p) => p.ket_kelas === kelas);
  } else {
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const jenjang = String(req.query.jenjang || "ALL");
    rows = rows.filter((p) => p.tanggal >= start && p.tanggal <= end);
    if (jenjang !== "ALL") rows = rows.filter((p) => p.id_jenjang === jenjang);
  }
  rows.sort((a, b) => a.tanggal.localeCompare(b.tanggal));
  const enriched = enrichPembayaran(rows);
  res.json({
    mode,
    profile: db.school_profile,
    kelas_options: kelasOptions,
    rows: enriched,
    total: enriched.reduce((s, r) => s + r.nominal, 0)
  });
});
app.get("/api/laporan/keseluruhan", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || "total_harian");
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const tanggal = String(req.query.tanggal || today);
  const start = mode === "total_harian" || mode === "transaksi_harian" ? tanggal : String(req.query.start || today);
  const end = mode === "total_harian" || mode === "transaksi_harian" ? tanggal : String(req.query.end || start);
  const jenjangFilter = String(req.query.jenjang || "ALL");
  const bulan = String(req.query.bulan || today.slice(5, 7)).padStart(2, "0");
  const tahunKalender = String(req.query.tahun || today.slice(0, 4));
  const filterStart = mode === "bulanan" ? `${tahunKalender}-${bulan}-01` : start;
  const filterEnd = mode === "bulanan" ? `${tahunKalender}-${bulan}-31` : end;
  let pays = db.pembayaran.filter((p) => !p.deleted_at && p.tanggal >= filterStart && p.tanggal <= filterEnd);
  if (mode === "bulanan" && jenjangFilter !== "ALL") {
    pays = pays.filter((p) => p.id_jenjang === jenjangFilter);
  }
  const masukLain = mode === "bulanan" && jenjangFilter !== "ALL" ? [] : db.pemasukan.filter((p) => !p.deleted_at && p.tanggal >= filterStart && p.tanggal <= filterEnd);
  const keluar = mode === "bulanan" && jenjangFilter !== "ALL" ? [] : db.pengeluaran.filter((p) => !p.deleted_at && p.tanggal >= filterStart && p.tanggal <= filterEnd);
  const jenisBayarMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const jenisMasukMap = new Map(db.jenis_masuk.map((j) => [j.id, j.nama]));
  const jenisKeluarMap = new Map(db.jenis_keluar.map((j) => [j.id, j.nama]));
  const byJenjang = db.jenjang.filter((j) => {
    if (mode === "bulanan" && jenjangFilter !== "ALL" && j.id !== jenjangFilter) return false;
    const hasData = pays.some((p) => p.id_jenjang === j.id);
    return j.is_active !== false || hasData;
  }).map((j) => {
    const jPays = enrichPembayaran(
      pays.filter((p) => p.id_jenjang === j.id).sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    );
    const posMap = /* @__PURE__ */ new Map();
    for (const p of jPays) {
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
      subtotal: jPays.reduce((s, p) => s + p.nominal, 0),
      rekap_pos: rekapPos,
      items: jPays
    };
  });
  const masukLainMap = /* @__PURE__ */ new Map();
  for (const m of masukLain) {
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
  const totalBayar = pays.reduce((s, p) => s + p.nominal, 0);
  const totalMasukLain = masukLain.reduce((s, p) => s + p.nominal, 0);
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
app.get("/api/laporan/kas", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (req, res) => {
  const db = getDb();
  const kind = req.query.kind === "pemasukan" ? "pemasukan" : "pengeluaran";
  const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const start = String(req.query.start || today);
  const end = String(req.query.end || start);
  const jenis = String(req.query.jenis || "ALL");
  const jenisMap = new Map(
    (kind === "pemasukan" ? db.jenis_masuk : db.jenis_keluar).map((j) => [j.id, j.nama])
  );
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));
  let rows = db[kind].filter((r) => !r.deleted_at && r.tanggal >= start && r.tanggal <= end);
  if (jenis !== "ALL") rows = rows.filter((r) => r.id_jenis === jenis);
  rows.sort((a, b) => a.tanggal.localeCompare(b.tanggal));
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
app.get("/api/laporan/export/xlsx", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), async (req, res) => {
  try {
    const db = getDb();
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const pays = enrichPembayaran(
      db.pembayaran.filter((p) => !p.deleted_at && p.tanggal >= start && p.tanggal <= end).sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    );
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
    const buffer = await writeXlsxFile(data, {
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
app.get("/api/audit", requireAuth, requireRoles("superadmin", "admin", "kepsek"), (req, res) => {
  const db = getDb();
  const start = String(req.query.start || "");
  const end = String(req.query.end || "");
  let logs = db.audit_logs;
  if (start) logs = logs.filter((l) => l.created_at.slice(0, 10) >= start);
  if (end) logs = logs.filter((l) => l.created_at.slice(0, 10) <= end);
  res.json(logs.slice(0, 1e3));
});
app.delete("/api/audit/prune", requireAuth, requireRoles("superadmin"), (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 90, 7), 730);
  const cutoff = Date.now() - days * 86400 * 1e3;
  const db = getDb();
  const before = db.audit_logs.length;
  db.audit_logs = db.audit_logs.filter((l) => new Date(l.created_at).getTime() >= cutoff);
  const removed = before - db.audit_logs.length;
  writeAudit(
    req.auth,
    "PRUNE_AUDIT",
    "audit_logs",
    `Membersihkan ${removed} log audit yang lebih lama dari ${days} hari.`
  );
  saveDb();
  res.json({ ok: true, removed, remaining: db.audit_logs.length });
});
app.get("/api/sync/status", requireAuth, requireRoles("superadmin", "admin", "bendahara", "kepsek"), (_req, res) => {
  res.json(getSyncStatusPublic());
});
var syncConfigSchema = z.object({
  endpoint_url: z.string().max(300),
  api_token: z.string().max(200).optional(),
  interval_mode: z.enum(["manual", "1m", "5m", "15m", "30m", "1h", "6h", "1d", "3d", "7d"]),
  auto_sync_enabled: z.boolean(),
  offline_simulation: z.boolean()
});
app.put("/api/sync/config", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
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
app.post("/api/sync/push", requireAuth, requireRoles("superadmin", "admin", "bendahara"), async (_req, res) => {
  const result = await runPushSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});
app.post("/api/sync/snapshot", requireAuth, requireRoles("superadmin", "admin"), async (_req, res) => {
  const result = await runFullSnapshotPush();
  res.json({ ...result, status: getSyncStatusPublic() });
});
app.post("/api/sync/pull", requireAuth, requireRoles("superadmin", "admin"), async (req, res) => {
  const mode = req.body?.mode === "restore" ? "restore" : "pull";
  const result = await runPullOrRestore(mode);
  if (result.ok) {
    writeAudit(req.auth, mode === "restore" ? "RESTORE_CLOUD" : "PULL_CLOUD", "sinkronisasi", result.message);
    saveDb();
  }
  res.json({ ...result, status: getSyncStatusPublic() });
});
app.get("/api/sync/backup-local", requireAuth, requireRoles("superadmin", "admin"), (_req, res) => {
  const db = getDb();
  const safeExport = {
    version: db.version,
    exported_at: (/* @__PURE__ */ new Date()).toISOString(),
    school_profile: db.school_profile,
    jenjang: db.jenjang,
    tahun_ajaran: db.tahun_ajaran,
    bulan_akademik: db.bulan_akademik,
    jenis_bayar: db.jenis_bayar,
    jenis_masuk: db.jenis_masuk,
    jenis_keluar: db.jenis_keluar,
    siswa: db.siswa,
    kelas_siswa: db.kelas_siswa,
    pembayaran: db.pembayaran,
    pemasukan: db.pemasukan,
    pengeluaran: db.pengeluaran
  };
  const dateStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename="backup-kassekolah-${dateStr}.json"`);
  res.send(JSON.stringify(safeExport, null, 2));
});
var SYNC_BUNDLE_FILES = {
  "api_sync.php": "api_sync.php",
  "config.example.php": "config.example.php",
  "schema_mysql.sql": "schema_mysql.sql",
  "README_AAPANEL.md": "README_AAPANEL.md"
};
app.get("/api/sync/bundle/:file", requireAuth, requireRoles("superadmin", "admin"), (req, res) => {
  const allowed = SYNC_BUNDLE_FILES[req.params.file];
  if (!allowed) {
    res.status(404).json({ error: "File tidak tersedia." });
    return;
  }
  const baseDir = path4.resolve(process.cwd(), "sync-aapanel");
  const fullPath = path4.resolve(baseDir, allowed);
  if (!fullPath.startsWith(baseDir + path4.sep) || !fs4.existsSync(fullPath)) {
    res.status(404).json({ error: "File belum ditemukan di server." });
    return;
  }
  res.setHeader("Content-Disposition", `attachment; filename="${allowed}"`);
  res.sendFile(fullPath);
});
var legacyCredsSchema = z.object({
  pma_url: z.string().min(8).max(400),
  username: z.string().min(1).max(120),
  password: z.string().max(200).optional().default(""),
  db_name: z.string().min(1).max(120)
});
var legacyTargetEnum = z.enum([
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
var legacyMappingItemSchema = z.object({
  name: z.string().min(1).max(120),
  target: legacyTargetEnum
});
app.get("/api/legacy/targets", requireAuth, requireRoles("superadmin"), (_req, res) => {
  res.json(LEGACY_TARGET_META);
});
app.post("/api/legacy/inspect", requireAuth, requireRoles("superadmin"), async (req, res) => {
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
    res.status(400).json({
      error: err instanceof Error ? err.message : "Gagal terhubung ke phpMyAdmin."
    });
  }
});
var siswaFilterSchema = z.object({
  jenjang: z.array(z.string().trim().max(100)).max(100).nullable().optional(),
  angkatan: z.array(z.coerce.number().int().min(1990).max(2100)).max(80).nullable().optional(),
  angkatan_min: z.coerce.number().int().min(1990).max(2100).nullable().optional(),
  angkatan_max: z.coerce.number().int().min(1990).max(2100).nullable().optional(),
  filter_related: z.boolean().optional()
}).nullable().optional();
var legacyPullSchema = legacyCredsSchema.extend({
  mappings: z.array(legacyMappingItemSchema).min(1),
  enqueue_cloud: z.boolean().optional().default(false),
  siswa_filter: siswaFilterSchema
});
app.post("/api/legacy/pull", requireAuth, requireRoles("superadmin"), async (req, res) => {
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
  try {
    const exported = await exportTablesFromPhpMyAdmin(
      {
        pma_url: parsed.data.pma_url,
        username: parsed.data.username,
        password: parsed.data.password || "",
        db_name: parsed.data.db_name
      },
      activeMappings.map((m) => m.name)
    );
    const { tables } = parseAnyDump(exported.content);
    const result = normalizeAndImportTables(
      tables,
      activeMappings.map((m) => ({ name: m.name, target: m.target })),
      "phpmyadmin",
      req.auth,
      parsed.data.enqueue_cloud,
      parsed.data.siswa_filter ?? void 0
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Gagal menarik data dari phpMyAdmin."
    });
  }
});
var legacyDumpParseSchema = z.object({
  content: z.string().min(10)
});
app.post(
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
      const siswaFilterOptions = extractSiswaFilterOptions(tables);
      res.json({ format, tables: discovered, siswa_filter_options: siswaFilterOptions });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Gagal membaca file dump."
      });
    }
  }
);
var legacyDumpImportSchema = z.object({
  content: z.string().min(10),
  mappings: z.array(legacyMappingItemSchema).min(1),
  enqueue_cloud: z.boolean().optional().default(false),
  siswa_filter: siswaFilterSchema
});
app.post(
  "/api/legacy/import-dump",
  express.json({ limit: "25mb" }),
  requireAuth,
  requireRoles("superadmin"),
  (req, res) => {
    const parsed = legacyDumpImportSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const hint = issue ? ` (${issue.path.join(".") || "input"}: ${issue.message})` : "";
      res.status(400).json({ error: `Parameter impor dump tidak valid.${hint}` });
      return;
    }
    const activeMappings = parsed.data.mappings.filter((m) => m.target !== "skip");
    if (activeMappings.length === 0) {
      res.status(400).json({ error: "Pilih minimal satu tabel untuk diimpor." });
      return;
    }
    try {
      const { tables } = parseAnyDump(parsed.data.content);
      const result = normalizeAndImportTables(
        tables,
        activeMappings.map((m) => ({ name: m.name, target: m.target })),
        "dump",
        req.auth,
        parsed.data.enqueue_cloud,
        parsed.data.siswa_filter ?? void 0
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Gagal mengimpor file dump."
      });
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
  { key: "tahun_ajaran", group: "master", label: "Tahun Ajaran (Non-Aktif)", desc: "Menghapus tahun ajaran non-aktif; tahun ajaran aktif tetap dipertahankan." }
];
var TRUNCATABLE_KEY_SET = new Set(TRUNCATABLE_TABLES.map((t) => t.key));
function getTableCount(key) {
  const db = getDb();
  switch (key) {
    case "pembayaran":
      return db.pembayaran.length;
    case "pemasukan":
      return db.pemasukan.length;
    case "pengeluaran":
      return db.pengeluaran.length;
    case "receipt_seq":
      return Object.keys(db.receipt_seq).length;
    case "siswa":
      return db.siswa.length;
    case "kelas_siswa":
      return db.kelas_siswa.length;
    case "sync_queue":
      return getQueueCounts().total_count;
    case "audit_logs":
      return db.audit_logs.length;
    case "jenis_bayar":
      return db.jenis_bayar.filter((j) => j.id !== "SPP" && !j.is_spp).length;
    case "jenis_masuk":
      return db.jenis_masuk.length;
    case "jenis_keluar":
      return db.jenis_keluar.length;
    case "jenjang":
      return db.jenjang.length;
    case "tahun_ajaran":
      return db.tahun_ajaran.filter((t) => !t.is_active).length;
  }
}
app.get("/api/admin/db-tables", requireAuth, requireRoles("superadmin"), (_req, res) => {
  res.json(
    TRUNCATABLE_TABLES.map((t) => ({
      ...t,
      count: getTableCount(t.key)
    }))
  );
});
var truncateSchema = z.object({
  tables: z.array(z.string().min(1).max(40)).min(1),
  confirm_text: z.string(),
  password: z.string().min(1).max(200)
});
app.post("/api/admin/truncate-tables", requireAuth, requireRoles("superadmin"), async (req, res) => {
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
    passOk = a.length === b.length && crypto4.timingSafeEqual(a, b);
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
        db.pembayaran = [];
        break;
      case "pemasukan":
        db.pemasukan = [];
        break;
      case "pengeluaran":
        db.pengeluaran = [];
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
        db.audit_logs = [];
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
  res.json({
    ok: true,
    total_removed: totalRemoved,
    tables: results,
    remote
  });
});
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
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path4.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        res.status(404).json({ error: "Endpoint tidak ditemukan." });
        return;
      }
      res.sendFile(path4.join(distDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`KasSekolah server listening on http://0.0.0.0:${PORT}`);
  });
}
void startServer();
