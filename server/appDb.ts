import fs from 'fs';
import path from 'path';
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
  PrintSettings,
  SchoolProfile,
  Siswa,
  TahunAjaran,
  UserRole,
} from '../src/types';
import type { DatabaseSchema, InternalSyncConfig, StoredUser } from './db';
import { getSqliteDiskSize, openSqliteFile, openSqliteWithRecovery, type SqliteHandle, type SqlParam } from './sqliteDriver';

export const APP_DB_FILENAME = 'kassekolah.sqlite';
const ARCHIVE_DIR_NAME = 'archives';
const TA_ID_PATTERN = /^[A-Za-z0-9_-]{2,20}$/;

let appDb: SqliteHandle | null = null;
let activeDbPath = '';

// Lightweight signature caches for incremental SQLite row updates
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

function fastSig(vals: ReadonlyArray<SqlParam>): string {
  let out = '';
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null || v === undefined) {
      out += '\u0001\u0000';
    } else if (typeof v === 'number') {
      out += `${v}\u0000`;
    } else {
      const s = String(v);
      out += `${s.length}:${s}\u0000`;
    }
  }
  return out;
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

function ensureColumnExists(db: SqliteHandle, table: string, column: string, ddl: string): void {
  const cols = db.all(`PRAGMA table_info(${table})`);
  const exists = cols.some((c) => asStr(c.name) === column);
  if (!exists) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

function ensureSchema(db: SqliteHandle): void {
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

  // Backward-compatible column upgrades for existing .sqlite files
  ensureColumnExists(db, 'school_profile', 'print_settings_json', 'print_settings_json TEXT');
  ensureColumnExists(db, 'school_profile', 'kode_sekolah', "kode_sekolah TEXT NOT NULL DEFAULT '0000'");
  ensureColumnExists(db, 'jenjang', 'kode_sekolah', "kode_sekolah TEXT NOT NULL DEFAULT '0000'");
}

export function getAppDbHandle(): SqliteHandle | null {
  return appDb;
}

export function getAppDbPath(): string {
  return activeDbPath;
}

export function getAppDbFileSize(): number {
  return getSqliteDiskSize(activeDbPath);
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

  if (appDb) {
    try {
      appDb.close();
    } catch {
      // ignore close error
    }
    appDb = null;
  }

  const { handle, existed } = openSqliteWithRecovery(activeDbPath);
  appDb = handle;
  ensureSchema(appDb);
  return { exists: existed, path: activeDbPath };
}

export function closeAppDb(): void {
  if (!appDb) return;
  try {
    appDb.close();
  } catch {
    // ignore close error
  }
  appDb = null;
  resetSnapshots();
}

export function hasAppDbData(): boolean {
  if (!appDb) return false;
  const metaRow = appDb.get("SELECT value FROM app_meta WHERE key = 'version'");
  const profileRow = appDb.get('SELECT id FROM school_profile LIMIT 1');
  return Boolean(metaRow && profileRow);
}

function primeSnapshot(table: string, entries: Array<[string, string]>): void {
  const map = new Map<string, string>();
  for (const [k, sig] of entries) {
    map.set(k, sig);
  }
  tableRowSnapshots.set(table, map);
}

function diffAndSyncTable<T>(
  db: SqliteHandle,
  table: string,
  pkCol: string,
  rows: T[],
  keyOf: (row: T) => string,
  valuesOf: (row: T) => SqlParam[],
  upsertSql: string,
  forceFull: boolean
): boolean {
  const prevMap = tableRowSnapshots.get(table);
  const nextMap = new Map<string, string>();
  const toUpsert: SqlParam[][] = [];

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

function parsePrintSettings(raw: unknown): PrintSettings | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    return JSON.parse(raw) as PrintSettings;
  } catch {
    return undefined;
  }
}

export function readSchemaFromSqlite(fallback: DatabaseSchema): DatabaseSchema {
  if (!appDb) return fallback;
  const db = appDb;
  resetSnapshots();

  const meta = new Map<string, string>();
  for (const row of db.all('SELECT key, value FROM app_meta')) {
    meta.set(asStr(row.key), asStr(row.value));
  }

  const profileRow = db.get(
    'SELECT id, app_name, kode_sekolah, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, print_settings_json, updated_at FROM school_profile LIMIT 1'
  );
  const parsedPrintSettings = profileRow ? parsePrintSettings(profileRow.print_settings_json) : undefined;
  const school_profile: SchoolProfile = profileRow
    ? {
        id: asNum(profileRow.id, 1),
        app_name: asStr(profileRow.app_name, 'KasSekolah').trim() || 'KasSekolah',
        kode_sekolah: asStr(profileRow.kode_sekolah, '0000').trim() || '0000',
        nama_sekolah: asStr(profileRow.nama_sekolah, fallback.school_profile.nama_sekolah),
        alamat_singkat: asStr(profileRow.alamat_singkat),
        telepon: asStr(profileRow.telepon),
        header_kop: asStr(profileRow.header_kop),
        footer_kwitansi: asStr(profileRow.footer_kwitansi),
        logo_url: asStr(profileRow.logo_url),
        print_settings: parsedPrintSettings || fallback.school_profile.print_settings,
        updated_at: asStr(profileRow.updated_at, fallback.school_profile.updated_at),
      }
    : fallback.school_profile;

  const syncRow = db.get(
    'SELECT endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir FROM sync_config LIMIT 1'
  );
  const sync_config: InternalSyncConfig = syncRow
    ? {
        endpoint_url: asStr(syncRow.endpoint_url),
        api_token: asStr(syncRow.api_token),
        interval_mode: (asStr(syncRow.interval_mode, '15m') as IntervalMode) || '15m',
        auto_sync_enabled: asNum(syncRow.auto_sync_enabled) === 1,
        offline_simulation: asNum(syncRow.offline_simulation) === 1,
        last_sync_at: asNullStr(syncRow.last_sync_at),
        last_pull_at: asNullStr(syncRow.last_pull_at),
        last_status: (asStr(syncRow.last_status, 'idle') as InternalSyncConfig['last_status']) || 'idle',
        last_message: asStr(syncRow.last_message),
        device_id: asStr(syncRow.device_id, fallback.sync_config.device_id),
        ...(syncRow.queue_db_dir != null && String(syncRow.queue_db_dir).trim()
          ? { queue_db_dir: String(syncRow.queue_db_dir) }
          : {}),
      }
    : fallback.sync_config;

  const receipt_seq: Record<string, number> = {};
  const receiptSeqSnap: Array<[string, string]> = [];
  for (const row of db.all('SELECT date_key, seq FROM receipt_seq')) {
    const k = asStr(row.date_key);
    const v = asNum(row.seq);
    receipt_seq[k] = v;
    receiptSeqSnap.push([k, fastSig([k, v])]);
  }
  primeSnapshot('receipt_seq', receiptSeqSnap);

  const users: StoredUser[] = db
    .all('SELECT id, username, nama_lengkap, password_hash, role, nis_link, active, updated_at FROM users')
    .map((r) => ({
      id: asStr(r.id),
      username: asStr(r.username),
      nama_lengkap: asStr(r.nama_lengkap),
      password_hash: asStr(r.password_hash),
      role: asStr(r.role) as UserRole,
      nis_link: asNullStr(r.nis_link),
      active: asNum(r.active, 1) === 1,
      updated_at: asStr(r.updated_at),
    }));
  primeSnapshot(
    'users',
    users.map((u) => [
      u.id,
      fastSig([u.id, u.username, u.nama_lengkap, u.password_hash, u.role, u.nis_link ?? null, u.active ? 1 : 0, u.updated_at || '']),
    ])
  );

  const jenjang: Jenjang[] = db
    .all('SELECT id, nama, kode_sekolah, is_active FROM jenjang')
    .map((r) => ({
      id: asStr(r.id),
      nama: asStr(r.nama),
      kode_sekolah: asStr(r.kode_sekolah, '0000').trim() || '0000',
      is_active: asNum(r.is_active, 1) === 1,
    }));
  primeSnapshot(
    'jenjang',
    jenjang.map((j) => [j.id, fastSig([j.id, j.nama, j.kode_sekolah || '0000', j.is_active !== false ? 1 : 0])])
  );

  const kelas: Kelas[] = db
    .all('SELECT id, nama, id_jenjang, is_active FROM kelas ORDER BY nama ASC')
    .map((r) => ({
      id: asStr(r.id),
      nama: asStr(r.nama),
      id_jenjang: asStr(r.id_jenjang),
      is_active: asNum(r.is_active, 1) === 1,
    }));
  primeSnapshot('kelas', kelas.map((k) => [k.id, fastSig([k.id, k.nama, k.id_jenjang || '', k.is_active !== false ? 1 : 0])]));

  const tahun_ajaran: TahunAjaran[] = db
    .all('SELECT id, label, is_active FROM tahun_ajaran')
    .map((r) => ({
      id: asStr(r.id),
      label: asStr(r.label),
      is_active: asNum(r.is_active, 0) === 1,
    }));
  primeSnapshot('tahun_ajaran', tahun_ajaran.map((t) => [t.id, fastSig([t.id, t.label, t.is_active ? 1 : 0])]));

  const bulan_akademik: BulanAkademik[] = db
    .all('SELECT id, urutan, nama FROM bulan_akademik ORDER BY urutan ASC')
    .map((r) => ({
      id: asStr(r.id),
      urutan: asNum(r.urutan),
      nama: asStr(r.nama),
    }));
  primeSnapshot('bulan_akademik', bulan_akademik.map((b) => [b.id, fastSig([b.id, b.urutan, b.nama])]));

  const jenis_bayar: JenisBayar[] = db
    .all('SELECT id, nama, nominal_default, ket, is_spp FROM jenis_bayar')
    .map((r) => ({
      id: asStr(r.id),
      nama: asStr(r.nama),
      nominal_default: asNum(r.nominal_default),
      ket: asStr(r.ket),
      is_spp: asNum(r.is_spp, 0) === 1,
    }));
  primeSnapshot(
    'jenis_bayar',
    jenis_bayar.map((j) => [j.id, fastSig([j.id, j.nama, j.nominal_default || 0, j.ket || '', j.is_spp ? 1 : 0])])
  );

  const jenis_masuk: JenisKas[] = db
    .all('SELECT id, nama, nominal_default, ket FROM jenis_masuk')
    .map((r) => ({
      id: asStr(r.id),
      nama: asStr(r.nama),
      nominal_default: asNum(r.nominal_default),
      ket: asStr(r.ket),
    }));
  primeSnapshot('jenis_masuk', jenis_masuk.map((j) => [j.id, fastSig([j.id, j.nama, j.nominal_default || 0, j.ket || ''])]));

  const jenis_keluar: JenisKas[] = db
    .all('SELECT id, nama, nominal_default, ket FROM jenis_keluar')
    .map((r) => ({
      id: asStr(r.id),
      nama: asStr(r.nama),
      nominal_default: asNum(r.nominal_default),
      ket: asStr(r.ket),
    }));
  primeSnapshot('jenis_keluar', jenis_keluar.map((j) => [j.id, fastSig([j.id, j.nama, j.nominal_default || 0, j.ket || ''])]));

  const siswa: Siswa[] = db
    .all('SELECT nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at FROM siswa')
    .map((r) => ({
      nis: asStr(r.nis),
      nama: asStr(r.nama),
      id_jenjang: asStr(r.id_jenjang),
      kelas: asStr(r.kelas),
      spp_nominal: asNum(r.spp_nominal),
      angkatan: asNum(r.angkatan),
      ttl: asStr(r.ttl),
      kelamin: r.kelamin === 'L' || r.kelamin === 'P' ? r.kelamin : '',
      created_at: asStr(r.created_at),
      updated_at: asStr(r.updated_at),
      deleted_at: asNullStr(r.deleted_at),
    }));
  primeSnapshot(
    'siswa',
    siswa.map((s) => [
      s.nis,
      fastSig([
        s.nis, s.nama, s.id_jenjang, s.kelas, s.spp_nominal || 0, s.angkatan || 0,
        s.ttl || '', s.kelamin === 'L' || s.kelamin === 'P' ? s.kelamin : '',
        s.created_at || '', s.updated_at || '', s.deleted_at ?? null,
      ]),
    ])
  );

  const kelas_siswa: KelasSiswa[] = db
    .all('SELECT id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at FROM kelas_siswa')
    .map((r) => ({
      id: asStr(r.id),
      nis: asStr(r.nis),
      id_tahun: asStr(r.id_tahun),
      nama_kelas: asStr(r.nama_kelas),
      tgl_upload: asStr(r.tgl_upload),
      updated_at: asStr(r.updated_at),
      deleted_at: asNullStr(r.deleted_at),
    }));
  primeSnapshot(
    'kelas_siswa',
    kelas_siswa.map((k) => [
      k.id,
      fastSig([k.id, k.nis, k.id_tahun, k.nama_kelas, k.tgl_upload || '', k.updated_at || '', k.deleted_at ?? null]),
    ])
  );

  // High-volume transaction tables (pembayaran, pemasukan, pengeluaran, audit_logs)
  // are queried on-demand from SQLite via server/txRepo.ts to keep RAM flat & startup instant.
  const pembayaran: Pembayaran[] = [];
  const pemasukan: KasEntry[] = [];
  const pengeluaran: KasEntry[] = [];
  const audit_logs: AuditLog[] = [];

  const metaVersion = asNum(meta.get('version'), 1);
  const setupClaimed = meta.get('setup_claimed') === '1' || users.length > 0;
  lastMetaSig = fastSig([String(metaVersion), setupClaimed ? '1' : '0']);
  lastProfileSig = fastSig([
    school_profile.id ?? 1,
    school_profile.app_name || 'KasSekolah',
    school_profile.kode_sekolah || '0000',
    school_profile.nama_sekolah || '',
    school_profile.alamat_singkat || '',
    school_profile.telepon || '',
    school_profile.header_kop || '',
    school_profile.footer_kwitansi || '',
    school_profile.logo_url || '',
    school_profile.print_settings ? JSON.stringify(school_profile.print_settings) : null,
    school_profile.updated_at || '',
  ]);
  lastSyncConfigSig = fastSig([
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

  try {
    db.transaction(() => {
      // 1. app_meta
      const metaVals: SqlParam[] = [String(schema.version ?? 1), schema.setup_claimed ? '1' : '0'];
      const metaSig = fastSig(metaVals);
      if (forceFull || metaSig !== lastMetaSig) {
        db.run('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', ['version', metaVals[0]]);
        db.run('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', ['setup_claimed', metaVals[1]]);
        lastMetaSig = metaSig;
      }

      // 2. school_profile (including print_settings_json!)
      const sp = schema.school_profile;
      const printJson = sp.print_settings ? JSON.stringify(sp.print_settings) : null;
      const profileVals: SqlParam[] = [
        sp.id ?? 1,
        sp.app_name || 'KasSekolah',
        sp.kode_sekolah || '0000',
        sp.nama_sekolah || '',
        sp.alamat_singkat || '',
        sp.telepon || '',
        sp.header_kop || '',
        sp.footer_kwitansi || '',
        sp.logo_url || '',
        printJson,
        sp.updated_at || fallbackTs,
      ];
      const profileSig = fastSig(profileVals);
      if (forceFull || profileSig !== lastProfileSig) {
        db.run('DELETE FROM school_profile');
        db.run(
          `INSERT INTO school_profile
            (id, app_name, kode_sekolah, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, print_settings_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          profileVals
        );
        lastProfileSig = profileSig;
      }

      // 3. sync_config
      const sc = schema.sync_config;
      const syncVals: SqlParam[] = [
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
      const syncSig = fastSig(syncVals);
      if (forceFull || syncSig !== lastSyncConfigSig) {
        db.run('DELETE FROM sync_config');
        db.run(
          `INSERT INTO sync_config
            (id, endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          syncVals
        );
        lastSyncConfigSig = syncSig;
      }

      // 4. Incremental row-level diffing directly to native WAL SQLite
      diffAndSyncTable(
        db, 'receipt_seq', 'date_key',
        Object.entries(schema.receipt_seq || {}),
        ([k]) => k,
        ([k, v]) => [k, Number(v) || 0],
        'INSERT OR REPLACE INTO receipt_seq (date_key, seq) VALUES (?, ?)',
        forceFull
      );

      diffAndSyncTable(
        db, 'users', 'id', schema.users, (u) => u.id,
        (u) => [u.id, u.username, u.nama_lengkap, u.password_hash, u.role, u.nis_link ?? null, u.active ? 1 : 0, u.updated_at || fallbackTs],
        `INSERT OR REPLACE INTO users (id, username, nama_lengkap, password_hash, role, nis_link, active, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      );

      diffAndSyncTable(
        db, 'jenjang', 'id', schema.jenjang, (j) => j.id,
        (j) => [j.id, j.nama, j.kode_sekolah || '0000', j.is_active !== false ? 1 : 0],
        'INSERT OR REPLACE INTO jenjang (id, nama, kode_sekolah, is_active) VALUES (?, ?, ?, ?)',
        forceFull
      );

      diffAndSyncTable(
        db, 'kelas', 'id', schema.kelas || [], (k) => k.id,
        (k) => [k.id, k.nama, k.id_jenjang || '', k.is_active !== false ? 1 : 0],
        'INSERT OR REPLACE INTO kelas (id, nama, id_jenjang, is_active) VALUES (?, ?, ?, ?)',
        forceFull
      );

      diffAndSyncTable(
        db, 'tahun_ajaran', 'id', schema.tahun_ajaran, (t) => t.id,
        (t) => [t.id, t.label, t.is_active ? 1 : 0],
        'INSERT OR REPLACE INTO tahun_ajaran (id, label, is_active) VALUES (?, ?, ?)',
        forceFull
      );

      diffAndSyncTable(
        db, 'bulan_akademik', 'id', schema.bulan_akademik, (b) => b.id,
        (b) => [b.id, b.urutan, b.nama],
        'INSERT OR REPLACE INTO bulan_akademik (id, urutan, nama) VALUES (?, ?, ?)',
        forceFull
      );

      diffAndSyncTable(
        db, 'jenis_bayar', 'id', schema.jenis_bayar, (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || '', j.is_spp ? 1 : 0],
        'INSERT OR REPLACE INTO jenis_bayar (id, nama, nominal_default, ket, is_spp) VALUES (?, ?, ?, ?, ?)',
        forceFull
      );

      diffAndSyncTable(
        db, 'jenis_masuk', 'id', schema.jenis_masuk, (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || ''],
        'INSERT OR REPLACE INTO jenis_masuk (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)',
        forceFull
      );

      diffAndSyncTable(
        db, 'jenis_keluar', 'id', schema.jenis_keluar, (j) => j.id,
        (j) => [j.id, j.nama, j.nominal_default || 0, j.ket || ''],
        'INSERT OR REPLACE INTO jenis_keluar (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)',
        forceFull
      );

      diffAndSyncTable(
        db, 'siswa', 'nis', schema.siswa, (s) => s.nis,
        (s) => [
          s.nis, s.nama, s.id_jenjang, s.kelas, s.spp_nominal || 0, s.angkatan || 0,
          s.ttl || '', s.kelamin === 'L' || s.kelamin === 'P' ? s.kelamin : '',
          s.created_at || fallbackTs, s.updated_at || fallbackTs, s.deleted_at ?? null,
        ],
        `INSERT OR REPLACE INTO siswa (nis, nama, id_jenjang, kelas, spp_nominal, angkatan, ttl, kelamin, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      );

      diffAndSyncTable(
        db, 'kelas_siswa', 'id', schema.kelas_siswa, (k) => k.id,
        (k) => [k.id, k.nis, k.id_tahun, k.nama_kelas, k.tgl_upload || '', k.updated_at || fallbackTs, k.deleted_at ?? null],
        `INSERT OR REPLACE INTO kelas_siswa (id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        forceFull
      );

      // High-volume transaction tables are persisted directly via server/txRepo.ts.
      // Only write them here when forceFull is explicitly requested with non-empty arrays (legacy migration/seed).
      if (forceFull) {
        if (schema.pembayaran.length > 0) {
          const stmt = db.prepare(
            `INSERT OR REPLACE INTO pembayaran (id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const p of schema.pembayaran) {
            stmt.run(
              p.id, p.kode_transaksi, p.id_bayar, p.nis, p.id_jenjang, p.ket_kelas,
              p.id_tahun, p.jenis, p.id_bulan ?? null, p.nominal || 0, p.tanggal,
              p.keterangan || '', p.user_id, p.updated_at || fallbackTs, p.deleted_at ?? null
            );
          }
        }
        if (schema.pemasukan.length > 0) {
          const stmt = db.prepare(
            `INSERT OR REPLACE INTO pemasukan (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const m of schema.pemasukan) {
            stmt.run(m.id, m.id_jenis, m.nominal || 0, m.tanggal, m.keterangan || '', m.user_id, m.updated_at || fallbackTs, m.deleted_at ?? null);
          }
        }
        if (schema.pengeluaran.length > 0) {
          const stmt = db.prepare(
            `INSERT OR REPLACE INTO pengeluaran (id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const o of schema.pengeluaran) {
            stmt.run(o.id, o.id_jenis, o.nominal || 0, o.tanggal, o.keterangan || '', o.user_id, o.updated_at || fallbackTs, o.deleted_at ?? null);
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
  const pageCount = appDb.scalarNumber('PRAGMA page_count');
  const pageSize = appDb.scalarNumber('PRAGMA page_size') || 4096;
  const freelistCount = appDb.scalarNumber('PRAGMA freelist_count');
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
  appDb.exec('VACUUM;');
  appDb.checkpoint('TRUNCATE');
  const after = getAppDbFileSize();
  return { before_bytes: before, after_bytes: after, saved_bytes: Math.max(0, before - after) };
}

// ---------- Persistent Session Storage Helpers ----------

export interface PersistedSessionRow {
  token: string;
  userId: string;
  username: string;
  namaLengkap: string;
  role: UserRole;
  nisLink: string | null;
  createdAt: number;
  expiresAt: number;
}

export function upsertSessionRow(rec: PersistedSessionRow): void {
  if (!appDb) return;
  try {
    appDb.run(
      `INSERT OR REPLACE INTO sessions (token, user_id, username, nama_lengkap, role, nis_link, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [rec.token, rec.userId, rec.username, rec.namaLengkap, rec.role, rec.nisLink, rec.createdAt, rec.expiresAt]
    );
  } catch {
    // ignore transient session persist errors
  }
}

export function readSessionRow(token: string): PersistedSessionRow | null {
  if (!appDb) return null;
  try {
    const r = appDb.get(
      'SELECT token, user_id, username, nama_lengkap, role, nis_link, created_at, expires_at FROM sessions WHERE token = ?',
      [token]
    );
    if (!r) return null;
    return {
      token: asStr(r.token),
      userId: asStr(r.user_id),
      username: asStr(r.username),
      namaLengkap: asStr(r.nama_lengkap),
      role: asStr(r.role) as UserRole,
      nisLink: asNullStr(r.nis_link),
      createdAt: asNum(r.created_at),
      expiresAt: asNum(r.expires_at),
    };
  } catch {
    return null;
  }
}

export function deleteSessionRow(token: string): void {
  if (!appDb) return;
  try {
    appDb.run('DELETE FROM sessions WHERE token = ?', [token]);
  } catch {
    // ignore
  }
}

export function deleteSessionRowsForUser(userId: string): void {
  if (!appDb) return;
  try {
    appDb.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
  } catch {
    // ignore
  }
}

export function updateSessionRowsForUser(
  userId: string,
  fields: { username: string; namaLengkap: string; role: UserRole; nisLink: string | null }
): void {
  if (!appDb) return;
  try {
    appDb.run(
      'UPDATE sessions SET username = ?, nama_lengkap = ?, role = ?, nis_link = ? WHERE user_id = ?',
      [fields.username, fields.namaLengkap, fields.role, fields.nisLink, userId]
    );
  } catch {
    // ignore
  }
}

export function pruneExpiredSessionRows(nowMs: number): number {
  if (!appDb) return 0;
  try {
    return appDb.run('DELETE FROM sessions WHERE expires_at <= ?', [nowMs]).changes;
  } catch {
    return 0;
  }
}

// ---------- Archive Engine (per Tahun Ajaran native SQLite file) ----------

function ensureArchiveSchema(adb: SqliteHandle): void {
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

export async function listArchiveFiles(): Promise<ArchiveInfo[]> {
  const dir = getArchiveDir();
  if (!fs.existsSync(dir)) return [];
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
      const adb = openSqliteFile(fullPath);
      try {
        for (const r of adb.all('SELECT key, value FROM archive_meta')) {
          const k = asStr(r.key);
          const v = asStr(r.value);
          if (k === 'label' && v) label = v;
          if (k === 'archived_at' && v) archivedAt = v;
        }
        payCount = adb.scalarNumber('SELECT COUNT(*) FROM pembayaran');
        ksCount = adb.scalarNumber('SELECT COUNT(*) FROM kelas_siswa');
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
  const cleanId = idTahun.trim().toUpperCase();
  const filePath = resolveArchiveFilePath(cleanId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  const archivedAt = new Date().toISOString();
  const adb = openSqliteFile(filePath);
  try {
    ensureArchiveSchema(adb);
    adb.transaction(() => {
      adb.run('INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)', ['id_tahun', cleanId]);
      adb.run('INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)', ['label', label]);
      adb.run('INSERT OR REPLACE INTO archive_meta (key, value) VALUES (?, ?)', ['archived_at', archivedAt]);

      if (pembayaranRows.length > 0) {
        const stmt = adb.prepare(
          `INSERT OR REPLACE INTO pembayaran (id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const p of pembayaranRows) {
          stmt.run(
            p.id, p.kode_transaksi, p.id_bayar, p.nis, p.id_jenjang, p.ket_kelas,
            p.id_tahun, p.jenis, p.id_bulan ?? null, p.nominal || 0, p.tanggal,
            p.keterangan || '', p.user_id, p.updated_at || archivedAt, p.deleted_at ?? null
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
            k.id, k.nis, k.id_tahun, k.nama_kelas, k.tgl_upload || '',
            k.updated_at || archivedAt, k.deleted_at ?? null
          );
        }
      }
    });
    adb.exec('VACUUM;');
    adb.checkpoint('TRUNCATE');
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
  const adb = openSqliteFile(filePath);
  try {
    ensureArchiveSchema(adb);
    let label = cleanId;
    let archived_at = '';
    for (const r of adb.all('SELECT key, value FROM archive_meta')) {
      const k = asStr(r.key);
      const v = asStr(r.value);
      if (k === 'label' && v) label = v;
      if (k === 'archived_at' && v) archived_at = v;
    }

    const pembayaran: Pembayaran[] = adb
      .all('SELECT id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at FROM pembayaran')
      .map((r) => ({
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
        deleted_at: asNullStr(r.deleted_at),
      }));

    const kelas_siswa: KelasSiswa[] = adb
      .all('SELECT id, nis, id_tahun, nama_kelas, tgl_upload, updated_at, deleted_at FROM kelas_siswa')
      .map((r) => ({
        id: asStr(r.id),
        nis: asStr(r.nis),
        id_tahun: asStr(r.id_tahun),
        nama_kelas: asStr(r.nama_kelas),
        tgl_upload: asStr(r.tgl_upload),
        updated_at: asStr(r.updated_at),
        deleted_at: asNullStr(r.deleted_at),
      }));

    return { id_tahun: cleanId, label, archived_at, pembayaran, kelas_siswa };
  } finally {
    adb.close();
  }
}

export function deleteArchiveFile(idTahun: string): boolean {
  const filePath = resolveArchiveFilePath(idTahun);
  if (!fs.existsSync(filePath)) return false;
  for (const suffix of ['', '-wal', '-shm']) {
    const candidate = `${filePath}${suffix}`;
    if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
  }
  return true;
}
