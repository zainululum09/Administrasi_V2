import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js';
import type {
  AuditLog,
  BulanAkademik,
  IntervalMode,
  Jenjang,
  JenisBayar,
  JenisKas,
  KasEntry,
  KelasSiswa,
  Pembayaran,
  SchoolProfile,
  Siswa,
  TahunAjaran,
  UserRole,
} from '../src/types';
import type { DatabaseSchema, InternalSyncConfig, StoredUser } from './db';

export const APP_DB_FILENAME = 'kassekolah.sqlite';

let SQL: SqlJsStatic | null = null;
let appDb: SqlJsDatabase | null = null;
let activeDbPath = '';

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

export async function openAppDb(dataDir: string): Promise<{ exists: boolean; path: string }> {
  const resolvedDir = path.resolve(dataDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  activeDbPath = path.join(resolvedDir, APP_DB_FILENAME);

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

export function readSchemaFromSqlite(fallback: DatabaseSchema): DatabaseSchema {
  if (!appDb) return fallback;
  const db = appDb;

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
  for (const row of getRows(db, 'SELECT date_key, seq FROM receipt_seq')) {
    receipt_seq[asStr(row[0])] = asNum(row[1]);
  }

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

  const jenjang: Jenjang[] = getRows(db, 'SELECT id, nama, is_active FROM jenjang').map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    is_active: asNum(r[2], 1) === 1,
  }));

  const tahun_ajaran: TahunAjaran[] = getRows(
    db,
    'SELECT id, label, is_active FROM tahun_ajaran'
  ).map((r) => ({
    id: asStr(r[0]),
    label: asStr(r[1]),
    is_active: asNum(r[2], 0) === 1,
  }));

  const bulan_akademik: BulanAkademik[] = getRows(
    db,
    'SELECT id, urutan, nama FROM bulan_akademik ORDER BY urutan ASC'
  ).map((r) => ({
    id: asStr(r[0]),
    urutan: asNum(r[1]),
    nama: asStr(r[2]),
  }));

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

  const jenis_masuk: JenisKas[] = getRows(
    db,
    'SELECT id, nama, nominal_default, ket FROM jenis_masuk'
  ).map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    nominal_default: asNum(r[2]),
    ket: asStr(r[3]),
  }));

  const jenis_keluar: JenisKas[] = getRows(
    db,
    'SELECT id, nama, nominal_default, ket FROM jenis_keluar'
  ).map((r) => ({
    id: asStr(r[0]),
    nama: asStr(r[1]),
    nominal_default: asNum(r[2]),
    ket: asStr(r[3]),
  }));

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

  return {
    version: asNum(meta.get('version'), 1),
    setup_claimed: meta.get('setup_claimed') === '1' || users.length > 0,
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
    receipt_seq,
  };
}

export function writeSchemaToSqlite(schema: DatabaseSchema): void {
  if (!appDb) return;
  const db = appDb;

  db.run('BEGIN TRANSACTION');
  try {
    // meta
    db.run('DELETE FROM app_meta');
    db.run('INSERT INTO app_meta (key, value) VALUES (?, ?)', ['version', String(schema.version ?? 1)]);
    db.run('INSERT INTO app_meta (key, value) VALUES (?, ?)', [
      'setup_claimed',
      schema.setup_claimed ? '1' : '0',
    ]);

    // school_profile
    db.run('DELETE FROM school_profile');
    const sp = schema.school_profile;
    db.run(
      `INSERT INTO school_profile
        (id, app_name, nama_sekolah, alamat_singkat, telepon, header_kop, footer_kwitansi, logo_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sp.id ?? 1,
        sp.app_name || 'KasSekolah',
        sp.nama_sekolah || '',
        sp.alamat_singkat || '',
        sp.telepon || '',
        sp.header_kop || '',
        sp.footer_kwitansi || '',
        sp.logo_url || '',
        sp.updated_at || new Date().toISOString(),
      ]
    );

    // sync_config
    db.run('DELETE FROM sync_config');
    const sc = schema.sync_config;
    db.run(
      `INSERT INTO sync_config
        (id, endpoint_url, api_token, interval_mode, auto_sync_enabled, offline_simulation, last_sync_at, last_pull_at, last_status, last_message, device_id, queue_db_dir)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
      ]
    );

    // receipt_seq
    db.run('DELETE FROM receipt_seq');
    const seqEntries = Object.entries(schema.receipt_seq || {});
    if (seqEntries.length > 0) {
      const stmt = db.prepare('INSERT INTO receipt_seq (date_key, seq) VALUES (?, ?)');
      for (const [k, v] of seqEntries) {
        stmt.run([k, Number(v) || 0]);
      }
      stmt.free();
    }

    // users
    db.run('DELETE FROM users');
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
          u.updated_at || new Date().toISOString(),
        ]);
      }
      stmt.free();
    }

    // jenjang
    db.run('DELETE FROM jenjang');
    if (schema.jenjang.length > 0) {
      const stmt = db.prepare('INSERT INTO jenjang (id, nama, is_active) VALUES (?, ?, ?)');
      for (const j of schema.jenjang) {
        stmt.run([j.id, j.nama, j.is_active !== false ? 1 : 0]);
      }
      stmt.free();
    }

    // tahun_ajaran
    db.run('DELETE FROM tahun_ajaran');
    if (schema.tahun_ajaran.length > 0) {
      const stmt = db.prepare('INSERT INTO tahun_ajaran (id, label, is_active) VALUES (?, ?, ?)');
      for (const t of schema.tahun_ajaran) {
        stmt.run([t.id, t.label, t.is_active ? 1 : 0]);
      }
      stmt.free();
    }

    // bulan_akademik
    db.run('DELETE FROM bulan_akademik');
    if (schema.bulan_akademik.length > 0) {
      const stmt = db.prepare('INSERT INTO bulan_akademik (id, urutan, nama) VALUES (?, ?, ?)');
      for (const b of schema.bulan_akademik) {
        stmt.run([b.id, b.urutan, b.nama]);
      }
      stmt.free();
    }

    // jenis_bayar
    db.run('DELETE FROM jenis_bayar');
    if (schema.jenis_bayar.length > 0) {
      const stmt = db.prepare(
        'INSERT INTO jenis_bayar (id, nama, nominal_default, ket, is_spp) VALUES (?, ?, ?, ?, ?)'
      );
      for (const j of schema.jenis_bayar) {
        stmt.run([j.id, j.nama, j.nominal_default || 0, j.ket || '', j.is_spp ? 1 : 0]);
      }
      stmt.free();
    }

    // jenis_masuk
    db.run('DELETE FROM jenis_masuk');
    if (schema.jenis_masuk.length > 0) {
      const stmt = db.prepare(
        'INSERT INTO jenis_masuk (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)'
      );
      for (const j of schema.jenis_masuk) {
        stmt.run([j.id, j.nama, j.nominal_default || 0, j.ket || '']);
      }
      stmt.free();
    }

    // jenis_keluar
    db.run('DELETE FROM jenis_keluar');
    if (schema.jenis_keluar.length > 0) {
      const stmt = db.prepare(
        'INSERT INTO jenis_keluar (id, nama, nominal_default, ket) VALUES (?, ?, ?, ?)'
      );
      for (const j of schema.jenis_keluar) {
        stmt.run([j.id, j.nama, j.nominal_default || 0, j.ket || '']);
      }
      stmt.free();
    }

    // siswa
    db.run('DELETE FROM siswa');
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
          s.ttl || '',
          s.kelamin === 'L' || s.kelamin === 'P' ? s.kelamin : '',
          s.created_at || new Date().toISOString(),
          s.updated_at || new Date().toISOString(),
          s.deleted_at ?? null,
        ]);
      }
      stmt.free();
    }

    // kelas_siswa
    db.run('DELETE FROM kelas_siswa');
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
          k.tgl_upload || '',
          k.updated_at || new Date().toISOString(),
          k.deleted_at ?? null,
        ]);
      }
      stmt.free();
    }

    // pembayaran
    db.run('DELETE FROM pembayaran');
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
          p.keterangan || '',
          p.user_id,
          p.updated_at || new Date().toISOString(),
          p.deleted_at ?? null,
        ]);
      }
      stmt.free();
    }

    // pemasukan
    db.run('DELETE FROM pemasukan');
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
          m.keterangan || '',
          m.user_id,
          m.updated_at || new Date().toISOString(),
          m.deleted_at ?? null,
        ]);
      }
      stmt.free();
    }

    // pengeluaran
    db.run('DELETE FROM pengeluaran');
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
          o.keterangan || '',
          o.user_id,
          o.updated_at || new Date().toISOString(),
          o.deleted_at ?? null,
        ]);
      }
      stmt.free();
    }

    // audit_logs
    db.run('DELETE FROM audit_logs');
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
          a.created_at || new Date().toISOString(),
        ]);
      }
      stmt.free();
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  flushToDisk();
}
