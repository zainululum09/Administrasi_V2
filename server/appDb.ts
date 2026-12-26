import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js';
import type {
  ArchiveInfo,
  AuditLog,
  BulanAkademik,
  IntervalMode,
  Jenjang,
  JenisBayar,
  JenisKas,
  KasEntry,
  Kelas,
  KelasSiswa,
  Pembayaran,
  SchoolProfile,
  Siswa,
  TahunAjaran,
  UserRole,
} from '../src/types';
import type { DatabaseSchema, InternalSyncConfig, StoredUser } from './db';

export const APP_DB_FILENAME = 'kassekolah.sqlite';
const ARCHIVE_DIR_NAME = 'archives';
const TA_ID_PATTERN = /^[A-Za-z0-9_-]{2,20}$/;

let SQL: SqlJsStatic | null = null;
let appDb: SqlJsDatabase | null = null;
let activeDbPath = '';

// Snapshot caches for incremental diff-based SQLite writes
let lastMetaSig = '';
let lastProfileSig = '';
let lastSyncConfigSig = '';
const tableRowSnapshots = new Map<string, Map<string, string>>();

function resetSnapshots(): void {
  lastMetaSig = '';
  lastProfileSig = '';
  lastSyncConfigSig = '';
  tableRowSnapshots.clear();
}

function locateWasmFile(): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(moduleDir, 'node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(moduleDir, '../node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
    path.resolve(process.cwd(), 'app-bundle/node_modules/sql.js/dist/sql-wasm.wasm'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
}

async function ensureSqlEngine(): Promise<SqlJsStatic> {
  if (SQL) return SQL;
  const wasmPath = locateWasmFile();
  const wasmBinary = fs.existsSync(wasmPath) ? fs.readFileSync(wasmPath) : undefined;
  SQL = await initSqlJs(
    wasmBinary
      ? {
          wasmBinary: wasmBinary.buffer.slice(
            wasmBinary.byteOffset,
            wasmBinary.byteOffset + wasmBinary.byteLength
          ),
        }
      : undefined
  );
  return SQL;
}

function ensureSchema(db: SqlJsDatabase): void {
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
    CREATE INDEX IF NOT EXISTS idx_ks_nis_tahun ON kelas_siswa (nis, id_tahun);
    CREATE INDEX IF NOT EXISTS idx_pay_nis_tanggal ON pembayaran (nis, tanggal);
    CREATE INDEX IF NOT EXISTS idx_pay_kode ON pembayaran (kode_transaksi);
    CREATE INDEX IF NOT EXISTS idx_pay_tanggal ON pembayaran (tanggal);
    CREATE INDEX IF NOT EXISTS idx_pay_tahun ON pembayaran (id_tahun);
    CREATE INDEX IF NOT EXISTS idx_in_tanggal ON pemasukan (tanggal);
    CREATE INDEX IF NOT EXISTS idx_out_tanggal ON pengeluaran (tanggal);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at DESC);
  `);
}

function flushToDisk(): void {
  if (!appDb || !activeDbPath) return;
  fs.mkdirSync(path.dirname(activeDbPath), { recursive: true });
  const tmpPath = `${activeDbPath}.tmp`;
  const data = appDb.export();
  fs.writeFileSync(tmpPath, Buffer.from(data));
  fs.renameSync(tmpPath, activeDbPath);
}

export function getAppDbPath(): string {
  return activeDbPath;
}

export function getAppDbFileSize(): number {
  if (!activeDbPath) return 0;
  try {
    return fs.existsSync(activeDbPath) ? fs.statSync(activeDbPath).size : 0;
  } catch {
    return 0;
  }
}

export function getArchiveDir(): string {
  const baseDir = activeDbPath ? path.dirname(activeDbPath) : path.resolve(process.cwd(), 'data');
  return path.join(baseDir, ARCHIVE_DIR_NAME);
}

function resolveArchiveFilePath(idTahun: string): string {
  const clean = idTahun.trim().toUpperCase();
  if (!TA_ID_PATTERN.test(clean)) {
    throw new Error('Kode tahun ajaran arsip tidak valid.');
  }
  const archiveDir = path.resolve(getArchiveDir());
  const resolved = path.resolve(archiveDir, `archive_${clean}.sqlite`);
  if (!resolved.startsWith(archiveDir + path.sep)) {
    throw new Error('Lokasi file arsip tidak valid.');
  }
  return resolved;
}

export async function openAppDb(dataDir: string): Promise<{ exists: boolean; path: string }> {
  const resolvedDir = path.resolve(dataDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  activeDbPath = path.join(resolvedDir, APP_DB_FILENAME);
  resetSnapshots();

  const sql = await ensureSqlEngine();
  if (appDb) {
    try {
      appDb.close();
    } catch {
      // ignore close error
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
        // ignore backup error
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

function getRows(db: SqlJsDatabase, sql: string): unknown[][] {
  const res = db.exec(sql);
  return res.length ? res[0].values : [];
}

function getSingleNum(db: SqlJsDatabase, pragmaSql: string): number {
  const rows = getRows(db, pragmaSql);
  if (!rows.length || !rows[0].length) return 0;
  return asNum(rows[0][0], 0);
}

function asStr(v: unknown, fallback = ''): string {
  return v == null ? fallback : String(v);
}

function asNullStr(v: unknown): string | null {
  return v == null ? null : String(v);
}

function asNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function hasAppDbData(): boolean {
  if (!appDb) return false;
  const metaRows = getRows(appDb, "SELECT key, value FROM app_meta WHERE key = 'version'");
  const profileRows = getRows(appDb, 'SELECT id FROM school_profile LIMIT 1');
  return metaRows.length > 0 && profileRows.length > 0;
}

function primeSnapshot(table: string, entries: Array<[string, string]>): void {
  const map = new Map<string, string>();
  for (const [k, sig] of entries) {
    map.set(k, sig);
  }
  tableRowSnapshots.set(table, map);
}

function diffAndSyncTable<T>(
  db: SqlJsDatabase,
  table: string,
  pkCol: string,
  rows: T[],
  keyOf: (row: T) => string,
  valuesOf: (row: T) => Array<string | number | null>,
  upsertSql: string,
  forceFull: boolean
): boolean {
  const prevMap = tableRowSnapshots.get(table);
  const nextMap = new Map<string, string>();
  const toUpsert: Array<Array<string | number | null>> = [];

  for (const row of rows) {
    const k = keyOf(row);
    const vals = valuesOf(row);
    const sig = JSON.stringify(vals);
    nextMap.set(k, sig);
    if (forceFull || !prevMap || prevMap.get(k) !== sig) {
      toUpsert.push(vals);
    }
  }

  const toDelete: string[] = [];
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
    // Full table sync when snapshot isn't primed yet
    db.run(`DELETE FROM ${table}`);
    if (toUpsert.length > 0) {
      const stmt = db.prepare(upsertSql);
      for (const vals of toUpsert) {
        stmt.run(vals);
      }
      stmt.free();
    }
  } else {
    if (toDelete.length > 0) {
      const delStmt = db.prepare(`DELETE FROM ${table} WHERE ${pkCol} = ?`);
      for (const k of toDelete) {
        delStmt.run([k]);
      }
      delStmt.free();
    }
    if (toUpsert.length > 0) {
      const upsertStmt = db.prepare(upsertSql);
      for (const vals of toUpsert) {
        upsertStmt.run(vals);
      }
      upsertStmt.free();
    }
  }

  tableRowSnapshots.set(table, nextMap);
  return true;
}

export function readSchemaFromSqlite(fallback: DatabaseSchema): DatabaseSchema {
  if (!appDb) return fallback;
  const db = appDb;
  resetSnapshots();

  const meta = new Map<string, string>();
  for (const row of getRows(db, 'SELECT key, value FROM app_meta')) {
    meta.set(asStr(row[0]), asStr(row[1]));
  }

  const profileRows = getRows(
    db,
    'SELECT id, app_name, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, updated_at FROM school_profile LIMIT 1'
  );
  const school_profile: SchoolProfile = profileRows.length
    ? {
        id: asNum(profileRows[0][0], 1),
        app_name: asStr(profileRows[0][1], 'KasSekolah').trim() || 'KasSekolah',
        nama_sekolah: asStr(profileRows[0][2], fallback.school_profile.nama_sekolah),
        alamat_singkat: asStr(profileRows[0][3]),
        telepon: asStr(profileRows[0][4]),
        header_kop: asStr(profileRows[0][5]),
        footer_kwitansi: asStr(profileRows[0][6]),
        logo_url: asStr(profileRows[0][7]),
        updated_at: asStr(profileRows[0][8], fallback.school_profile.updated_at),
      }
    : fallback.school_profile;

  const syncRows = getRows(
    db,
    'SELECT endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir FROM sync_config LIMIT 1'
  );
  const sync_config: InternalSyncConfig = syncRows.length
    ? {
        endpoint_url: asStr(syncRows[0][0]),
        api_token: asStr(syncRows[0][1]),
        interval_mode: (asStr(syncRows[0][2], '15m') as IntervalMode) || '15m',
        auto_sync_enabled: asNum(syncRows[0][3]) === 1,
        offline_simulation: asNum(syncRows[0][4]) === 1,
        last_sync_at: asNullStr(syncRows[0][5]),
        last_pull_at: asNullStr(syncRows[0][6]),
        last_status: (asStr(syncRows[0][7], 'idle') as InternalSyncConfig['last_status']) || 'idle',
        last_message: asStr(syncRows[0][8]),
        device_id: asStr(syncRows[0][9], fallback.sync_config.device_id),
        ...(syncRows[0][10] != null && String(syncRows[0][10]).trim()
          ? { queue_db_dir: String(syncRows[0][10]) }
          : {}),
      }
    : fallback.sync_config;

  const receipt_seq: Record<string, number> = {};
  const receiptSeqSnap: Array<[string, string]> = [];
  for (const row of getRows(db, 'SELECT date_key, seq FROM receipt_seq')) {
    const k = asStr(row[0]);
    const v = asNum(row[1]);
    receipt_seq[k] = v;
    receiptSeqSnap.push([k, JSON.stringify([k, v])]);
  }
  primeSnapshot('receipt_seq', receiptSeqSnap);

  const users: StoredUser[] = getRows(
    db,
    'SELECT id, username, nama_lengkap, password_hash, role, nis_link, active, updated_at FROM users'
  ).map((r) => ({
    id: asStr(r[0]),
    username: asStr(r[1]),
    nama_lengkap: asStr(r[2]),
    password_hash: asStr(r[3]),
    role: asStr(r[4]) as UserRole,
    nis_link: asNullStr(r[5]),
    active: asNum(r[6], 1) === 1,
    updated_at: asStr(r[7]),
  }));
  primeSnapshot(
    'users',
    users.map((u) => [
      u.id,
      JSON.stringify([u.id, u.username, u.nama_lengkap, u.password_hash, u.role, u.nis_link ?? null, u.active ? 1 : 0, u.updated_at || '']),
    ])
  );

  const jenjang: Jenjang[] = getRows(db, 'SELECT id, nama, is_active FROM jenjang').map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    is_active: asNum(r[2], 1) === 1,
  }));
  primeSnapshot('jenjang', jenjang.map((j) => [j.id, JSON.stringify([j.id, j.nama, j.is_active !== false ? 1 : 0])]));

  const kelas: Kelas[] = getRows(db, 'SELECT id, nama, id_jenjang, is_active FROM kelas ORDER BY nama ASC').map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    id_jenjang: asStr(r[2]),
    is_active: asNum(r[3], 1) === 1,
  }));
  primeSnapshot('kelas', kelas.map((k) => [k.id, JSON.stringify([k.id, k.nama, k.id_jenjang || '', k.is_active !== false ? 1 : 0])]));

  const tahun_ajaran: TahunAjaran[] = getRows(
    db,
    'SELECT id, label, is_active FROM tahun_ajaran'
  ).map((r) => ({
    id: asStr(r[0]),
    label: asStr(r[1]),
    is_active: asNum(r[2], 0) === 1,
  }));
  primeSnapshot('tahun_ajaran', tahun_ajaran.map((t) => [t.id, JSON.stringify([t.id, t.label, t.is_active ? 1 : 0])]));

  const bulan_akademik: BulanAkademik[] = getRows(
    db,
    'SELECT id, urutan, nama FROM bulan_akademik ORDER BY urutan ASC'
  ).map((r) => ({
    id: asStr(r[0]),
    urutan: asNum(r[1]),
    nama: asStr(r[2]),
  }));
  primeSnapshot('bulan_akademik', bulan_akademik.map((b) => [b.id, JSON.stringify([b.id, b.urutan, b.nama])]));

  const jenis_bayar: JenisBayar[] = getRows(
    db,
    'SELECT id, nama, nominal_default, ket, is_spp FROM jenis_bayar'
  ).map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    nominal_default: asNum(r[2]),
    ket: asStr(r[3]),
    is_spp: asNum(r[4], 0) === 1,
  }));
  primeSnapshot(
    'jenis_bayar',
    jenis_bayar.map((j) => [j.id, JSON.stringify([j.id, j.nama, j.nominal_default || 0, j.ket || '', j.is_spp ? 1 : 0])])
  );

  const jenis_masuk: JenisKas[] = getRows(
    db,
    'SELECT id, nama, nominal_default, ket FROM jenis_masuk'
  ).map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    nominal_default: asNum(r[2]),
    ket: asStr(r[3]),
  }));
  primeSnapshot('jenis_masuk', jenis_masuk.map((j) => [j.id, JSON.stringify([j.id, j.nama, j.nominal_default || 0, j.ket || ''])]));

  const jenis_keluar: JenisKas[] = getRows(
    db,
    'SELECT id, nama, nominal_default, ket FROM jenis_keluar'
  ).map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    nominal_default: asNum(r[2]),
    ket: asStr(r[3]),
  }));
  primeSnapshot('jenis_keluar', jenis_keluar.map((j) => [j.id, JSON.stringify([j.id, j.nama, j.nominal_default || 0, j.ket || ''])]));

  const siswa: Siswa[] = getRows(
    db,
    'SELECT nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at FROM siswa'
  ).map((r) => ({
    nis: asStr(r[0]),
    nama: asStr(r[1]),
    id_jenjang: asStr(r[2]),
    kelas: asStr(r[3]),
    spp_nominal: asNum(r[4]),
    angkatan: asNum(r[5]),
    ttl: asStr(r[6]),
    kelamin: r[7] === 'L' || r[7] === 'P' ? r[7] : '',
    created_at: asStr(r[8]),
    updated_at: asStr(r[9]),
    deleted_at: asNullStr(r[10]),
  }));
  primeSnapshot(
    'siswa',
    siswa.map((s) => [
      s.nis,
      JSON.stringify([
        s.nis, s.nama, s.id_jenjang, s.kelas, s.spp_nominal || 0, s.angkatan || 0,
        s.ttl || '', s.kelamin === 'L' || s.kelamin === 'P' ? s.kelamin : '',
        s.created_at || '', s.updated_at || '', s.deleted_at ?? null,
      ]),
    ])
  );

  const kelas_siswa: KelasSiswa[] = getRows(
    db,
    'SELECT id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at FROM kelas_siswa'
  ).map((r) => ({
    id: asStr(r[0]),
    nis: asStr(r[1]),
    id_tahun: asStr(r[2]),
    nama_kelas: asStr(r[3]),
    tgl_upload: asStr(r[4]),
    updated_at: asStr(r[5]),
    deleted_at: asNullStr(r[6]),
  }));
  primeSnapshot(
    'kelas_siswa',
    kelas_siswa.map((k) => [
      k.id,
      JSON.stringify([k.id, k.nis, k.id_tahun, k.nama_kelas, k.tgl_upload || '', k.updated_at || '', k.deleted_at ?? null]),
    ])
  );

  const pembayaran: Pembayaran[] = getRows(
    db,
    'SELECT id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pembayaran'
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
    deleted_at: asNullStr(r[14]),
  }));
  primeSnapshot(
    'pembayaran',
    pembayaran.map((p) => [
      p.id,
      JSON.stringify([
        p.id, p.kode_transaksi, p.id_bayar, p.nis, p.id_jenjang, p.ket_kelas,
        p.id_tahun, p.jenis, p.id_bulan ?? null, p.nominal || 0, p.tanggal,
        p.keterangan || '', p.user_id, p.updated_at || '', p.deleted_at ?? null,
      ]),
    ])
  );

  const pemasukan: KasEntry[] = getRows(
    db,
    'SELECT id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pemasukan'
  ).map((r) => ({
    id: asStr(r[0]),
    id_jenis: asStr(r[1]),
    nominal: asNum(r[2]),
    tanggal: asStr(r[3]),
    keterangan: asStr(r[4]),
    user_id: asStr(r[5]),
    updated_at: asStr(r[6]),
    deleted_at: asNullStr(r[7]),
  }));
  primeSnapshot(
    'pemasukan',
    pemasukan.map((m) => [
      m.id,
      JSON.stringify([m.id, m.id_jenis, m.nominal || 0, m.tanggal, m.keterangan || '', m.user_id, m.updated_at || '', m.deleted_at ?? null]),
    ])
  );

  const pengeluaran: KasEntry[] = getRows(
    db,
    'SELECT id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pengeluaran'
  ).map((r) => ({
    id: asStr(r[0]),
    id_jenis: asStr(r[1]),
    nominal: asNum(r[2]),
    tanggal: asStr(r[3]),
    keterangan: asStr(r[4]),
    user_id: asStr(r[5]),
    updated_at: asStr(r[6]),
    deleted_at: asNullStr(r[7]),
  }));
  primeSnapshot(
    'pengeluaran',
    pengeluaran.map((o) => [
      o.id,
      JSON.stringify([o.id, o.id_jenis, o.nominal || 0, o.tanggal, o.keterangan || '', o.user_id, o.updated_at || '', o.deleted_at ?? null]),
    ])
  );

  const audit_logs: AuditLog[] = getRows(
    db,
    'SELECT id, user_id, username, nama_user, role, aksi, entitas, detail, created_at FROM audit_logs ORDER BY created_at DESC'
  ).map((r) => ({
    id: asStr(r[0]),
    user_id: asStr(r[1]),
    username: asStr(r[2]),
    nama_user: asStr(r[3]),
    role: asStr(r[4]) as UserRole,
    aksi: asStr(r[5]),
    entitas: asStr(r[6]),
    detail: asStr(r[7]),
    created_at: asStr(r[8]),
  }));
  primeSnapshot(
    'audit_logs',
    audit_logs.map((a) => [
      a.id,
      JSON.stringify([a.id, a.user_id, a.username, a.nama_user, a.role, a.aksi, a.entitas, a.detail, a.created_at || '']),
    ])
  );

  // Prime singleton signatures
  const metaVersion = asNum(meta.get('version'), 1);
  const setupClaimed = meta.get('setup_claimed') === '1' || users.length > 0;
  lastMetaSig = JSON.stringify([String(metaVersion), setupClaimed ? '1' : '0']);
  lastProfileSig = JSON.stringify([
    school_profile.id ?? 1,
    school_profile.app_name || 'KasSekolah',
    school_profile.nama_sekolah || '',
    school_profile.alamat_singkat || '',
    school_profile.telepon || '',
    school_profile.header_kop || '',
    school_profile.footer_kwitansi || '',
    school_profile.logo_url || '',
    school_profile.updated_at || '',
  ]);
  lastSyncConfigSig = JSON.stringify([
    sync_config.endpoint_url || '',
    sync_config.api_token || '',
    sync_config.interval_mode || '15m',
    sync_config.auto_sync_enabled ? 1 : 0,
    sync_config.offline_simulation ? 1 : 0,
    sync_config.last_sync_at ?? null,
    sync_config.last_pull_at ?? null,
    sync_config.last_status || 'idle',
    sync_config.last_message || '',
    sync_config.device_id || '',
    sync_config.queue_db_dir ?? null,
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
    receipt_seq,
  };
}

export function writeSchemaToSqlite(schema: DatabaseSchema, forceFull = false): void {
  if (!appDb) return;
  const db = appDb;
  const fallbackTs = new Date().toISOString();

  let anyChanged = false;
  db.run('BEGIN TRANSACTION');
  try {
    // 1. app_meta (singleton)
    const metaVals = [String(schema.version ?? 1), schema.setup_claimed ? '1' : '0'];
    const metaSig = JSON.stringify(metaVals);
    if (forceFull || metaSig !== lastMetaSig) {
      db.run('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', ['version', metaVals[0]]);
      db.run('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', ['setup_claimed', metaVals[1]]);
      lastMetaSig = metaSig;
      anyChanged = true;
    }

    // 2. school_profile (singleton)
    const sp = schema.school_profile;
    const profileVals: Array<string | number> = [
      sp.id ?? 1,
      sp.app_name || 'KasSekolah',
      sp.nama_sekolah || '',
      sp.alamat_singkat || '',
      sp.telepon || '',
      sp.header_kop || '',
      sp.footer_kwitansi || '',
      sp.logo_url || '',
      sp.updated_at || fallbackTs,
    ];
    const profileSig = JSON.stringify(profileVals);
    if (forceFull || profileSig !== lastProfileSig) {
      db.run('DELETE FROM school_profile');
      db.run(
        `INSERT INTO school_profile
          (id, app_name, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        profileVals
      );
      lastProfileSig = profileSig;
      anyChanged = true;
    }

    // 3. sync_config (singleton)
    const sc = schema.sync_config;
    const syncVals: Array<string | number | null> = [
      sc.endpoint_url || '',
      sc.api_token || '',
      sc.interval_mode || '15m',
      sc.auto_sync_enabled ? 1 : 0,
      sc.offline_simulation ? 1 : 0,
      sc.last_sync_at ?? null,
      sc.last_pull_at ?? null,
      sc.last_status || 'idle',
      sc.last_message || '',
      sc.device_id || '',
      sc.queue_db_dir ?? null,
    ];
    const syncSig = JSON.stringify(syncVals);
    if (forceFull || syncSig !== lastSyncConfigSig) {
      db.run('DELETE FROM sync_config');
      db.run(
        `INSERT INTO sync_config
          (id, endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        syncVals
      );
      lastSyncConfigSig = syncSig;
      anyChanged = true;
    }

    // 4. Incremental row-level diffing for all relational tables
    const seqEntries = Object.entries(schema.receipt_seq || {});
    if (
      diffAndSyncTable(
        db,
        'receipt_seq',
        'date_key',
        seqEntries,
        ([k]) => k,
        ([k, v]) => [k, Number(v) || 0],
        'INSERT OR REPLACE INTO receipt_seq (date_key, seq) VALUES (?, ?)',
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'users',
        'id',
        schema.users,
        (u) => u.id,
        (u) => [
          u.id,
          u.username,
          u.nama_lengkap,
          u.password_hash,
          u.role,
          u.nis_link ?? null,
          u.active ? 1 : 0,
          u.updated_at || fallbackTs,
        ],
        `INSERT OR REPLACE INTO users (id, username, nama_lengkap, password_hash, role, nis_link, active, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'jenjang',
        'id',
        schema.jenjang,
        (j) => j.id,
        (j) => [j.id, j.nama, j.is_active !== false ? 1 : 0],
        'INSERT OR REPLACE INTO jenjang (id, nama, is_active) VALUES (?, ?, ?)',
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'kelas',
        'id',
        schema.kelas || [],
        (k) => k.id,
        (k) => [k.id, k.nama, k.id_jenjang || '', k.is_active !== false ? 1 : 0],
        'INSERT OR REPLACE INTO kelas (id, nama, id_jenjang, is_active) VALUES (?, ?, ?, ?)',
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'tahun_ajaran',
        'id',
        schema.tahun_ajaran,
        (t) => t.id,
        (t) => [t.id, t.label, t.is_active ? 1 : 0],
        'INSERT OR REPLACE INTO tahun_ajaran (id, label, is_active) VALUES (?, ?, ?)',
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'bulan_akademik',
        'id',
        schema.bulan_akademik,
        (b) => b.id,
        (b) => [b.id, b.urutan, b.nama],
        'INSERT OR REPLACE INTO bulan_akademik (id, urutan, nama) VALUES (?, ?, ?)',
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'jenis_bayar',
        'id',
        schema.jenis_bayar,
        (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || '', j.is_spp ? 1 : 0],
        'INSERT OR REPLACE INTO jenis_bayar (id, nama, nominal_default, ket, is_spp) VALUES (?, ?, ?, ?, ?)',
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'jenis_masuk',
        'id',
        schema.jenis_masuk,
        (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || ''],
        'INSERT OR REPLACE INTO jenis_masuk (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)',
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'jenis_keluar',
        'id',
        schema.jenis_keluar,
        (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || ''],
        'INSERT OR REPLACE INTO jenis_keluar (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)',
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'siswa',
        'nis',
        schema.siswa,
        (s) => s.nis,
        (s) => [
          s.nis,
          s.nama,
          s.id_jenjang,
          s.kelas,
          s.spp_nominal || 0,
          s.angkatan || 0,
          s.ttl || '',
          s.kelamin === 'L' || s.kelamin === 'P' ? s.kelamin : '',
          s.created_at || fallbackTs,
          s.updated_at || fallbackTs,
          s.deleted_at ?? null,
        ],
        `INSERT OR REPLACE INTO siswa (nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'kelas_siswa',
        'id',
        schema.kelas_siswa,
        (k) => k.id,
        (k) => [
          k.id,
          k.nis,
          k.id_tahun,
          k.nama_kelas,
          k.tgl_upload || '',
          k.updated_at || fallbackTs,
          k.deleted_at ?? null,
        ],
        `INSERT OR REPLACE INTO kelas_siswa (id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'pembayaran',
        'id',
        schema.pembayaran,
        (p) => p.id,
        (p) => [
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
          p.keterangan || '',
          p.user_id,
          p.updated_at || fallbackTs,
          p.deleted_at ?? null,
        ],
        `INSERT OR REPLACE INTO pembayaran (id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'pemasukan',
        'id',
        schema.pemasukan,
        (m) => m.id,
        (m) => [
          m.id,
          m.id_jenis,
          m.nominal || 0,
          m.tanggal,
          m.keterangan || '',
          m.user_id,
          m.updated_at || fallbackTs,
          m.deleted_at ?? null,
        ],
        `INSERT OR REPLACE INTO pemasukan (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'pengeluaran',
        'id',
        schema.pengeluaran,
        (o) => o.id,
        (o) => [
          o.id,
          o.id_jenis,
          o.nominal || 0,
          o.tanggal,
          o.keterangan || '',
          o.user_id,
          o.updated_at || fallbackTs,
          o.deleted_at ?? null,
        ],
        `INSERT OR REPLACE INTO pengeluaran (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      )
    ) {
      anyChanged = true;
    }

    if (
      diffAndSyncTable(
        db,
        'audit_logs',
        'id',
        schema.audit_logs,
        (a) => a.id,
        (a) => [
          a.id,
          a.user_id,
          a.username,
          a.nama_user,
          a.role,
          a.aksi,
          a.entitas,
          a.detail,
          a.created_at || fallbackTs,
        ],
        `INSERT OR REPLACE INTO audit_logs (id, user_id, username, nama_user, role, aksi, entitas, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      )
    ) {
      anyChanged = true;
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    resetSnapshots();
    throw err;
  }

  if (anyChanged) {
    flushToDisk();
  }
}

export function getAppDbPageStats(): {
  file_size_bytes: number;
  page_count: number;
  page_size: number;
  freelist_count: number;
  reclaimable_bytes: number;
} {
  const fileSize = getAppDbFileSize();
  if (!appDb) {
    return {
      file_size_bytes: fileSize,
      page_count: 0,
      page_size: 4096,
      freelist_count: 0,
      reclaimable_bytes: 0,
    };
  }
  const pageCount = getSingleNum(appDb, 'PRAGMA page_count');
  const pageSize = getSingleNum(appDb, 'PRAGMA page_size') || 4096;
  const freelistCount = getSingleNum(appDb, 'PRAGMA freelist_count');
  return {
    file_size_bytes: fileSize,
    page_count: pageCount,
    page_size: pageSize,
    freelist_count: freelistCount,
    reclaimable_bytes: freelistCount * pageSize,
  };
}

export function vacuumAppDb(): { before_bytes: number; after_bytes: number; saved_bytes: number } {
  const before = getAppDbFileSize();
  if (!appDb || !activeDbPath) {
    return { before_bytes: before, after_bytes: before, saved_bytes: 0 };
  }
  appDb.run('VACUUM');
  flushToDisk();
  const after = getAppDbFileSize();
  return { before_bytes: before, after_bytes: after, saved_bytes: Math.max(0, before - after) };
}

// ---------- Archive Engine (per Tahun Ajaran SQLite file) ----------

function ensureArchiveSchema(adb: SqlJsDatabase): void {
  adb.run(`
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

export async function listArchiveFiles(): Promise<ArchiveInfo[]> {
  const dir = getArchiveDir();
  if (!fs.existsSync(dir)) return [];
  const sql = await ensureSqlEngine();
  const entries = fs.readdirSync(dir).filter((f) => /^archive_[A-Za-z0-9_-]{2,20}\.sqlite$/.test(f));
  const list: ArchiveInfo[] = [];

  for (const filename of entries) {
    const fullPath = path.resolve(dir, filename);
    if (!fullPath.startsWith(path.resolve(dir) + path.sep)) continue;
    let statSize = 0;
    let mtimeIso = '';
    try {
      const st = fs.statSync(fullPath);
      statSize = st.size;
      mtimeIso = st.mtime.toISOString();
    } catch {
      continue;
    }

    const matchId = filename.replace(/^archive_/, '').replace(/\.sqlite$/, '');
    let label = matchId;
    let archivedAt = mtimeIso;
    let payCount = 0;
    let ksCount = 0;

    try {
      const buf = fs.readFileSync(fullPath);
      const adb = new sql.Database(new Uint8Array(buf));
      try {
        for (const r of getRows(adb, 'SELECT key, value FROM archive_meta')) {
          const k = asStr(r[0]);
          const v = asStr(r[1]);
          if (k === 'label' && v) label = v;
          if (k === 'archived_at' && v) archivedAt = v;
        }
        payCount = getSingleNum(adb, 'SELECT COUNT(*) FROM pembayaran');
        ksCount = getSingleNum(adb, 'SELECT COUNT(*) FROM kelas_siswa');
      } finally {
        adb.close();
      }
    } catch {
      // skip unreadable archive
      continue;
    }

    list.push({
      id_tahun: matchId,
      label,
      filename,
      size_bytes: statSize,
      pembayaran_count: payCount,
      kelas_siswa_count: ksCount,
      archived_at: archivedAt,
    });
  }

  return list.sort((a, b) => b.id_tahun.localeCompare(a.id_tahun));
}

export async function writeArchiveFile(
  idTahun: string,
  label: string,
  pembayaranRows: Pembayaran[],
  kelasSiswaRows: KelasSiswa[]
): Promise<{ path: string; size_bytes: number; archived_at: string }> {
  const sql = await ensureSqlEngine();
  const cleanId = idTahun.trim().toUpperCase();
  const filePath = resolveArchiveFilePath(cleanId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  const archivedAt = new Date().toISOString();
  let adb: SqlJsDatabase;
  if (fs.existsSync(filePath)) {
    const existingBuf = fs.readFileSync(filePath);
    adb = new sql.Database(new Uint8Array(existingBuf));
  } else {
    adb = new sql.Database();
  }

  try {
    ensureArchiveSchema(adb);
    adb.run('BEGIN TRANSACTION');
    adb.run('INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)', ['id_tahun', cleanId]);
    adb.run('INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)', ['label', label]);
    adb.run('INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)', ['archived_at', archivedAt]);

    if (pembayaranRows.length > 0) {
      const stmt = adb.prepare(
        `INSERT OR REPLACE INTO pembayaran (id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const p of pembayaranRows) {
        stmt.run([
          p.id, p.kode_transaksi, p.id_bayar, p.nis, p.id_jenjang, p.ket_kelas,
          p.id_tahun, p.jenis, p.id_bulan ?? null, p.nominal || 0, p.tanggal,
          p.keterangan || '', p.user_id, p.updated_at || archivedAt, p.deleted_at ?? null,
        ]);
      }
      stmt.free();
    }

    if (kelasSiswaRows.length > 0) {
      const stmt = adb.prepare(
        `INSERT OR REPLACE INTO kelas_siswa (id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const k of kelasSiswaRows) {
        stmt.run([
          k.id, k.nis, k.id_tahun, k.nama_kelas, k.tgl_upload || '',
          k.updated_at || archivedAt, k.deleted_at ?? null,
        ]);
      }
      stmt.free();
    }

    adb.run('COMMIT');
    adb.run('VACUUM');
    const tmpPath = `${filePath}.tmp`;
    const exported = adb.export();
    fs.writeFileSync(tmpPath, Buffer.from(exported));
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      adb.run('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    adb.close();
  }

  const sizeBytes = fs.statSync(filePath).size;
  return { path: filePath, size_bytes: sizeBytes, archived_at: archivedAt };
}

export async function readArchiveFile(idTahun: string): Promise<{
  id_tahun: string;
  label: string;
  archived_at: string;
  pembayaran: Pembayaran[];
  kelas_siswa: KelasSiswa[];
}> {
  const cleanId = idTahun.trim().toUpperCase();
  const filePath = resolveArchiveFilePath(cleanId);
  if (!fs.existsSync(filePath)) {
    throw new Error(`File arsip untuk tahun ajaran ${cleanId} tidak ditemukan.`);
  }
  const sql = await ensureSqlEngine();
  const buf = fs.readFileSync(filePath);
  const adb = new sql.Database(new Uint8Array(buf));
  try {
    let label = cleanId;
    let archivedAt = '';
    for (const r of getRows(adb, 'SELECT key, value FROM archive_meta')) {
      const k = asStr(r[0]);
      const v = asStr(r[1]);
      if (k === 'label' && v) label = v;
      if (k === 'archived_at' && v) archivedAt = v;
    }

    const pembayaran: Pembayaran[] = getRows(
      adb,
      'SELECT id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pembayaran ORDER BY tanggal DESC'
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
      deleted_at: asNullStr(r[14]),
    }));

    const kelas_siswa: KelasSiswa[] = getRows(
      adb,
      'SELECT id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at FROM kelas_siswa'
    ).map((r) => ({
      id: asStr(r[0]),
      nis: asStr(r[1]),
      id_tahun: asStr(r[2]),
      nama_kelas: asStr(r[3]),
      tgl_upload: asStr(r[4]),
      updated_at: asStr(r[5]),
      deleted_at: asNullStr(r[6]),
    }));

    return { id_tahun: cleanId, label, archived_at: archivedAt, pembayaran, kelas_siswa };
  } finally {
    adb.close();
  }
}

export function deleteArchiveFile(idTahun: string): boolean {
  const filePath = resolveArchiveFilePath(idTahun);
  if (!fs.existsSync(filePath)) return false;
  fs.unlinkSync(filePath);
  return true;
}
