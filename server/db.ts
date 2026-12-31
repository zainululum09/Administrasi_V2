import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  DEFAULT_PRINT_SETTINGS,
  type AuditLog,
  type BulanAkademik,
  type IntervalMode,
  type Jenjang,
  type JenisBayar,
  type JenisKas,
  type KasEntry,
  type Kelas,
  type KelasSiswa,
  type Pembayaran,
  type SchoolProfile,
  type Siswa,
  type SyncQueueItem,
  type TahunAjaran,
  type UserAccount,
  type UserRole,
} from '../src/types';
import { hashPassword } from './security';
import {
  getAppDbPath,
  hasAppDbData,
  openAppDb,
  readSchemaFromSqlite,
  writeSchemaToSqlite,
} from './appDb';
import {
  QUEUE_BATCH_SIZE,
  enqueueQueueItem,
  enqueueQueueItemsBatch,
  getQueueDbDir,
  type StoredSyncQueueItem,
} from './syncQueueDb';
import {
  insertAuditLog,
  mergeKasBatch,
  mergePembayaranBatch,
  upsertKasBatch,
  upsertPembayaranBatch,
} from './txRepo';

export type { StoredSyncQueueItem };

export interface StoredUser extends UserAccount {
  password_hash: string;
}

export interface InternalSyncConfig {
  endpoint_url: string;
  api_token: string; // server-only, never exposed directly to client GET
  interval_mode: IntervalMode;
  auto_sync_enabled: boolean;
  offline_simulation: boolean;
  last_sync_at: string | null;
  last_pull_at: string | null;
  last_status: 'idle' | 'ok' | 'error' | 'offline';
  last_message: string;
  device_id: string;
  queue_db_dir?: string;
}

export interface DatabaseSchema {
  version: number;
  setup_claimed: boolean;
  school_profile: SchoolProfile;
  users: StoredUser[];
  jenjang: Jenjang[];
  kelas: Kelas[];
  tahun_ajaran: TahunAjaran[];
  bulan_akademik: BulanAkademik[];
  jenis_bayar: JenisBayar[];
  jenis_masuk: JenisKas[];
  jenis_keluar: JenisKas[];
  siswa: Siswa[];
  kelas_siswa: KelasSiswa[];
  pembayaran: Pembayaran[];
  pemasukan: KasEntry[];
  pengeluaran: KasEntry[];
  audit_logs: AuditLog[];
  sync_config: InternalSyncConfig;
  receipt_seq: Record<string, number>;
}

function resolveExternalDefaultDataDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'KasSekolah', 'data');
  }
  return path.join(os.homedir(), '.kassekolah', 'data');
}

const LEGACY_APP_DATA_DIR = path.resolve(process.cwd(), 'data');
// Pointer file moved OUT of data/ so the app does not need to create a data/ folder inside the app directory
const DATA_DIR_POINTER_FILE = process.env.DATA_DIR_CONFIG_FILE?.trim()
  ? path.resolve(process.env.DATA_DIR_CONFIG_FILE.trim())
  : path.resolve(process.cwd(), '.kassekolah_data_dir');
const INSTALLER_CFG_FILE = path.resolve(process.cwd(), 'queue-dir.cfg');
const LEGACY_POINTER_FILE = path.join(LEGACY_APP_DATA_DIR, '.active_data_dir');
const DEFAULT_DATA_DIR = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : resolveExternalDefaultDataDir();
const LEGACY_JSON_DB_FILE = path.join(LEGACY_APP_DATA_DIR, 'kassekolah.db.json');

let activeDataDir = DEFAULT_DATA_DIR;

function readSavedDataDirPointer(): string | null {
  if (process.env.DATA_DIR?.trim()) return null;
  const candidates = [DATA_DIR_POINTER_FILE, INSTALLER_CFG_FILE, LEGACY_POINTER_FILE];
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, 'utf8').trim();
      if (!raw || raw.includes('\0')) continue;
      return path.resolve(raw);
    } catch {
      // ignore pointer read errors and try next candidate
    }
  }
  // Keep backwards compatibility if a dev workspace already has data/kassekolah.sqlite
  if (fs.existsSync(path.join(LEGACY_APP_DATA_DIR, 'kassekolah.sqlite'))) {
    return LEGACY_APP_DATA_DIR;
  }
  return null;
}

export function getDataDir(): string {
  return activeDataDir;
}

export function getMainDbPath(): string {
  return getAppDbPath() || path.join(activeDataDir, 'kassekolah.sqlite');
}

export function getDefaultQueueDir(): string {
  if (dbInstance?.sync_config.queue_db_dir?.trim()) {
    return path.resolve(dbInstance.sync_config.queue_db_dir.trim());
  }
  if (process.env.SQLITE_QUEUE_DIR?.trim()) {
    return path.resolve(process.env.SQLITE_QUEUE_DIR.trim());
  }
  return activeDataDir;
}

function nowIso(): string {
  return new Date().toISOString();
}

function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftDays(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function createInitialSchema(): DatabaseSchema {
  const ts = nowIso();
  return {
    version: 1,
    setup_claimed: false,
    school_profile: {
      id: 1,
      app_name: 'KasSekolah',
      kode_sekolah: '0000',
      nama_sekolah: 'Sekolah Terpadu Nusantara',
      alamat_singkat: 'Jl. Pendidikan No. 12, Bogor',
      telepon: '0251-8001234',
      header_kop: 'YAYASAN PENDIDIKAN NUSANTARA',
      footer_kwitansi: 'Simpan struk ini sebagai bukti pembayaran sah.',
      logo_url: '/src/assets/images/logo_yayasan_default_1798185986002.jpg',
      print_settings: {
        thermal: { ...DEFAULT_PRINT_SETTINGS.thermal },
        a4: { ...DEFAULT_PRINT_SETTINGS.a4 },
      },
      updated_at: ts,
    },
    users: [],
    jenjang: [
      { id: 'J01', nama: 'MI', kode_sekolah: '0000', is_active: true },
      { id: 'J02', nama: 'SMP', kode_sekolah: '0000', is_active: true },
      { id: 'J03', nama: 'SMA', kode_sekolah: '0000', is_active: true },
      { id: 'J04', nama: 'SMK - Bisnis dan Pemasaran', kode_sekolah: '0000', is_active: true },
      { id: 'J05', nama: 'SMK - Akuntansi dan Keuangan', kode_sekolah: '0000', is_active: true },
      { id: 'J06', nama: 'SMK - Farmasi', kode_sekolah: '0000', is_active: true },
    ],
    kelas: [],
    tahun_ajaran: [
      { id: 'TH2425', label: '2024 - 2025', is_active: false },
      { id: 'TH2526', label: '2025 - 2026', is_active: false },
      { id: 'TH2627', label: '2026 - 2027', is_active: true },
    ],
    bulan_akademik: [
      { id: '001A', urutan: 1, nama: 'Juli' },
      { id: '002B', urutan: 2, nama: 'Agustus' },
      { id: '003C', urutan: 3, nama: 'September' },
      { id: '004D', urutan: 4, nama: 'Oktober' },
      { id: '005E', urutan: 5, nama: 'November' },
      { id: '006F', urutan: 6, nama: 'Desember' },
      { id: '007G', urutan: 7, nama: 'Januari' },
      { id: '008H', urutan: 8, nama: 'Februari' },
      { id: '009I', urutan: 9, nama: 'Maret' },
      { id: '010J', urutan: 10, nama: 'April' },
      { id: '011K', urutan: 11, nama: 'Mei' },
      { id: '012L', urutan: 12, nama: 'Juni' },
    ],
    // Normalisasi: kode SP lama dan SPP disatukan menjadi satu kode SPP
    jenis_bayar: [
      { id: 'SPP', nama: 'SPP Bulanan', nominal_default: 0, ket: 'Iuran bulanan (gabungan kode SPP/SP)', is_spp: true },
      { id: 'SS', nama: 'SPP Santri', nominal_default: 250000, ket: 'Iuran bulanan asrama/santri', is_spp: false },
      { id: 'UP', nama: 'DSP / Gedung', nominal_default: 750000, ket: 'Dana Sumbangan Pendidikan', is_spp: false },
      { id: 'DU', nama: 'Daftar Ulang', nominal_default: 350000, ket: 'Registrasi tahun ajaran baru', is_spp: false },
      { id: 'PS', nama: 'PAS / ASAS', nominal_default: 135000, ket: 'Penilaian Akhir Semester', is_spp: false },
      { id: 'PT', nama: 'PTS / ASTS', nominal_default: 95000, ket: 'Penilaian Tengah Semester', is_spp: false },
      { id: 'UK', nama: 'PAT / ASAT', nominal_default: 150000, ket: 'Penilaian Akhir Tahun', is_spp: false },
      { id: 'RP', nama: 'Sampul & Raport', nominal_default: 57000, ket: 'Pengadaan raport', is_spp: false },
      { id: 'SR', nama: 'Seragam', nominal_default: 450000, ket: 'Paket seragam sekolah', is_spp: false },
      { id: 'BK', nama: 'Buku Paket', nominal_default: 280000, ket: 'Buku ajar / LKS', is_spp: false },
      { id: 'PL', nama: 'PKL / Prakerin', nominal_default: 900000, ket: 'Biaya Praktik Kerja Lapangan SMK', is_spp: false },
      { id: 'PK', nama: 'Praktikum', nominal_default: 200000, ket: 'Bahan praktik laboratorium', is_spp: false },
      { id: 'KA', nama: 'Kegiatan Akhir Tahun', nominal_default: 300000, ket: 'KAT / pelepasan', is_spp: false },
      { id: 'KK', nama: 'Kenaikan Kelas', nominal_default: 150000, ket: 'Administrasi kenaikan kelas', is_spp: false },
      { id: 'MH', nama: 'Manasik Haji', nominal_default: 175000, ket: 'Kegiatan keagamaan', is_spp: false },
      { id: 'ST', nama: 'Study Tour', nominal_default: 850000, ket: 'Kunjungan edukatif', is_spp: false },
      { id: 'AP', nama: 'Administrasi Pindahan', nominal_default: 250000, ket: 'Biaya mutasi siswa masuk', is_spp: false },
    ],
    jenis_masuk: [
      { id: 'KB', nama: 'Kembalian', nominal_default: 0, ket: 'Pengembalian dana/kasbon' },
      { id: 'LL', nama: 'Lain-Lain', nominal_default: 0, ket: 'Pemasukan non-siswa lainnya' },
    ],
    jenis_keluar: [
      { id: 'PU', nama: 'Pengeluaran Umum', nominal_default: 0, ket: 'Operasional harian kantor' },
      { id: 'KB', nama: 'Kasbon', nominal_default: 0, ket: 'Pinjaman sementara pegawai' },
      { id: 'P2', nama: 'PPDB', nominal_default: 0, ket: 'Penerimaan Peserta Didik Baru' },
      { id: 'MI', nama: 'Unit MI', nominal_default: 0, ket: 'Belanja operasional MI' },
      { id: 'MP', nama: 'Unit SMP', nominal_default: 0, ket: 'Belanja operasional SMP' },
      { id: 'MA', nama: 'Unit SMA', nominal_default: 0, ket: 'Belanja operasional SMA' },
      { id: 'MK', nama: 'Unit SMK', nominal_default: 0, ket: 'Belanja operasional SMK' },
    ],
    siswa: [],
    kelas_siswa: [],
    pembayaran: [],
    pemasukan: [],
    pengeluaran: [],
    audit_logs: [],
    sync_config: {
      endpoint_url: '',
      api_token: process.env.SYNC_API_TOKEN?.trim() || '',
      interval_mode: '15m',
      auto_sync_enabled: false,
      offline_simulation: false,
      last_sync_at: null,
      last_pull_at: null,
      last_status: 'idle',
      last_message: 'Belum terhubung ke endpoint PHP aaPanel.',
      device_id: `PC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    },
    receipt_seq: {},
  };
}

let dbInstance: DatabaseSchema | null = null;
let legacyJsonQueueBuffer: StoredSyncQueueItem[] = [];
let legacyJsonPendingRemoval = false;

export function consumeLegacyJsonQueue(): StoredSyncQueueItem[] {
  const items = legacyJsonQueueBuffer;
  legacyJsonQueueBuffer = [];
  return items;
}

function normalizeSchema(parsed: DatabaseSchema): DatabaseSchema {
  // Ensure env SYNC_API_TOKEN overrides blank saved token
  if (!parsed.sync_config.api_token && process.env.SYNC_API_TOKEN?.trim()) {
    parsed.sync_config.api_token = process.env.SYNC_API_TOKEN.trim();
  }
  // Normalize legacy jenjang entries without is_active
  if (Array.isArray(parsed.jenjang)) {
    parsed.jenjang = parsed.jenjang.map((j) => ({
      ...j,
      is_active: j.is_active !== false,
    }));
  }
  // Ensure at least one tahun_ajaran is active as default for transactions
  if (Array.isArray(parsed.tahun_ajaran) && parsed.tahun_ajaran.length > 0) {
    if (!parsed.tahun_ajaran.some((t) => t.is_active)) {
      parsed.tahun_ajaran[parsed.tahun_ajaran.length - 1].is_active = true;
    }
  }
  // Ensure app_name & print_settings default cleanly for existing DB files
  if (parsed.school_profile) {
    if (!parsed.school_profile.app_name?.trim()) {
      parsed.school_profile.app_name = 'KasSekolah';
    }
    parsed.school_profile.print_settings = {
      thermal: {
        ...DEFAULT_PRINT_SETTINGS.thermal,
        ...(parsed.school_profile.print_settings?.thermal || {}),
      },
      a4: {
        ...DEFAULT_PRINT_SETTINGS.a4,
        ...(parsed.school_profile.print_settings?.a4 || {}),
      },
    };
  }
  // Ensure kelas master array exists & seed from existing siswa/kelas_siswa if empty
  if (!Array.isArray(parsed.kelas)) {
    parsed.kelas = [];
  } else {
    parsed.kelas = parsed.kelas.map((k) => ({
      ...k,
      id_jenjang: k.id_jenjang || '',
      is_active: k.is_active !== false,
    }));
  }
  if (parsed.kelas.length === 0) {
    const seen = new Map<string, string>();
    for (const s of parsed.siswa || []) {
      if (s.deleted_at) continue;
      const nm = (s.kelas || '').trim();
      if (!nm) continue;
      const key = nm.toLowerCase();
      if (!seen.has(key)) seen.set(key, s.id_jenjang || '');
    }
    for (const ks of parsed.kelas_siswa || []) {
      if (ks.deleted_at) continue;
      const nm = (ks.nama_kelas || '').trim();
      if (!nm) continue;
      const key = nm.toLowerCase();
      if (!seen.has(key)) seen.set(key, '');
    }
    const usedIds = new Set<string>();
    const seeded: Kelas[] = [];
    const sortedEntries = [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    for (const [lowerKey, idJenjang] of sortedEntries) {
      const original =
        (parsed.siswa || []).find((s) => !s.deleted_at && s.kelas.trim().toLowerCase() === lowerKey)?.kelas.trim() ||
        (parsed.kelas_siswa || []).find((k) => !k.deleted_at && k.nama_kelas.trim().toLowerCase() === lowerKey)?.nama_kelas.trim() ||
        lowerKey.toUpperCase();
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
        is_active: true,
      });
    }
    parsed.kelas = seeded;
  }
  return parsed;
}

export function buildKelasId(nama: string): string {
  const cleaned = nama
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16);
  return cleaned ? `K-${cleaned}` : `K-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function persist(): void {
  if (!dbInstance) return;
  writeSchemaToSqlite(dbInstance);
}

export async function reconfigureMainDbDir(newDir: string): Promise<{ ok: true; dir: string; path: string } | { ok: false; error: string }> {
  const trimmed = String(newDir || '').trim();
  if (!trimmed || trimmed.includes('\0')) {
    return { ok: false, error: 'Direktori database SQLite tidak valid.' };
  }
  const resolved = path.resolve(trimmed);
  try {
    fs.mkdirSync(resolved, { recursive: true });
    const probe = path.join(resolved, `.ks_main_probe_${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Izin ditolak';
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
      fs.mkdirSync(path.dirname(DATA_DIR_POINTER_FILE), { recursive: true });
      fs.writeFileSync(DATA_DIR_POINTER_FILE, resolved, 'utf8');
    } else if (fs.existsSync(DATA_DIR_POINTER_FILE)) {
      fs.unlinkSync(DATA_DIR_POINTER_FILE);
    }
  }
  return { ok: true, dir: resolved, path: newPath };
}

export async function initMainDb(): Promise<{
  migratedFromJson: boolean;
  dbPath: string;
}> {
  const savedDir = readSavedDataDirPointer();
  activeDataDir = savedDir || DEFAULT_DATA_DIR;
  fs.mkdirSync(activeDataDir, { recursive: true });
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

  // One-time migration from legacy kassekolah.db.json into SQLite
  if (fs.existsSync(LEGACY_JSON_DB_FILE)) {
    try {
      const raw = fs.readFileSync(LEGACY_JSON_DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as DatabaseSchema & { sync_queue?: StoredSyncQueueItem[] };
      if (Array.isArray(parsed.sync_queue) && parsed.sync_queue.length > 0) {
        legacyJsonQueueBuffer = parsed.sync_queue;
      }
      delete parsed.sync_queue;
      dbInstance = normalizeSchema(parsed);
      persist();
      legacyJsonPendingRemoval = true;
      return { migratedFromJson: true, dbPath };
    } catch {
      // Fallback to fresh schema if legacy JSON is corrupt
    }
  }

  dbInstance = fallback;
  persist();
  return { migratedFromJson: false, dbPath };
}

export function removeLegacyJsonDbFile(): boolean {
  if (!legacyJsonPendingRemoval) return false;
  if (!fs.existsSync(LEGACY_JSON_DB_FILE)) {
    legacyJsonPendingRemoval = false;
    return false;
  }
  const sqlitePath = getAppDbPath();
  if (!sqlitePath || !fs.existsSync(sqlitePath) || fs.statSync(sqlitePath).size === 0) {
    return false;
  }
  fs.unlinkSync(LEGACY_JSON_DB_FILE);
  legacyJsonPendingRemoval = false;
  return true;
}

export function getDb(): DatabaseSchema {
  if (!dbInstance) {
    throw new Error('Database SQLite utama belum diinisialisasi. Panggil initMainDb() saat startup.');
  }
  return dbInstance;
}

export function saveDb(): void {
  persist();
}

export function nextReceiptCode(tanggal: string): string {
  const db = getDb();
  const compactDate = tanggal.replace(/-/g, '');
  const seq = (db.receipt_seq[compactDate] || 0) + 1;
  db.receipt_seq[compactDate] = seq;
  return `TR${compactDate}${String(seq).padStart(4, '0')}`;
}

export function enqueueSync(
  entityType: string,
  entityId: string,
  operation: 'upsert' | 'delete',
  payload: Record<string, unknown>
): void {
  const item: StoredSyncQueueItem = {
    id: crypto.randomUUID(),
    entity_type: entityType,
    entity_id: entityId,
    operation,
    payload,
    status: 'pending',
    attempts: 0,
    last_error: null,
    created_at: nowIso(),
    synced_at: null,
  };
  // Write directly to SQLite queue database (never to JSON)
  enqueueQueueItem(item);
}

export interface SyncBatchEntry {
  entityType: string;
  entityId: string;
  operation: 'upsert' | 'delete';
  payload: Record<string, unknown>;
}

export function enqueueSyncBatch(
  entries: SyncBatchEntry[],
  batchSize = QUEUE_BATCH_SIZE,
  onBatchFlushed?: (done: number, total: number) => void
): number {
  if (!entries.length) return 0;
  const ts = nowIso();
  const items: StoredSyncQueueItem[] = entries.map((e) => ({
    id: crypto.randomUUID(),
    entity_type: e.entityType,
    entity_id: e.entityId,
    operation: e.operation,
    payload: e.payload,
    status: 'pending',
    attempts: 0,
    last_error: null,
    created_at: ts,
    synced_at: null,
  }));
  return enqueueQueueItemsBatch(items, batchSize, onBatchFlushed);
}

export function getActiveQueueDbDir(): string {
  return getQueueDbDir();
}

export function writeAudit(
  actor: { userId: string; username: string; namaLengkap: string; role: UserRole },
  aksi: string,
  entitas: string,
  detail: string
): void {
  insertAuditLog(
    {
      id: crypto.randomUUID(),
      user_id: actor.userId,
      username: actor.username,
      nama_user: actor.namaLengkap,
      role: actor.role,
      aksi,
      entitas,
      detail,
      created_at: nowIso(),
    },
    1000
  );
}

export function seedSyntheticDemoData(actor: {
  userId: string;
  username: string;
  namaLengkap: string;
  role: UserRole;
}): void {
  const db = getDb();
  if (db.siswa.length > 0) return;

  const ts = nowIso();
  const sampleStudents: Array<{
    nis: string;
    nama: string;
    id_jenjang: string;
    kelas: string;
    spp: number;
    angkatan: number;
    kelamin: 'L' | 'P';
    ttl: string;
  }> = [
    { nis: '262701001', nama: 'Ahmad Fauzi Pratama', id_jenjang: 'J01', kelas: '6 A', spp: 120000, angkatan: 2021, kelamin: 'L', ttl: 'Bogor, 14 Mei 2015' },
    { nis: '262701002', nama: 'Nadia Putri Rahma', id_jenjang: 'J01', kelas: '5 B', spp: 120000, angkatan: 2022, kelamin: 'P', ttl: 'Bogor, 03 Agu 2016' },
    { nis: '262707101', nama: 'Rafi Akbar Maulana', id_jenjang: 'J02', kelas: '7 A', spp: 185000, angkatan: 2026, kelamin: 'L', ttl: 'Depok, 21 Jan 2014' },
    { nis: '262707102', nama: 'Siti Aisyah Kartika', id_jenjang: 'J02', kelas: '7 B', spp: 185000, angkatan: 2026, kelamin: 'P', ttl: 'Bogor, 09 Mar 2014' },
    { nis: '252607201', nama: 'Dimas Saputra Wijaya', id_jenjang: 'J02', kelas: '8 A', spp: 185000, angkatan: 2025, kelamin: 'L', ttl: 'Bogor, 12 Des 2013' },
    { nis: '252607202', nama: 'Citra Maharani Dewi', id_jenjang: 'J02', kelas: '8 C', spp: 135000, angkatan: 2025, kelamin: 'P', ttl: 'Bekasi, 27 Sep 2013' },
    { nis: '242507301', nama: 'Bagas Kurniawan', id_jenjang: 'J02', kelas: '9 A', spp: 185000, angkatan: 2024, kelamin: 'L', ttl: 'Bogor, 05 Feb 2012' },
    { nis: '242507302', nama: 'Aulia Azzahra', id_jenjang: 'J02', kelas: '9 D', spp: 185000, angkatan: 2024, kelamin: 'P', ttl: 'Jakarta, 19 Jun 2012' },
    { nis: '262704101', nama: 'Fajar Ramadhan', id_jenjang: 'J03', kelas: '10 SMA', spp: 225000, angkatan: 2026, kelamin: 'L', ttl: 'Bogor, 08 Jul 2011' },
    { nis: '252604201', nama: 'Intan Permatasari', id_jenjang: 'J03', kelas: '11 SMA', spp: 225000, angkatan: 2025, kelamin: 'P', ttl: 'Sukabumi, 16 Nov 2010' },
    { nis: '242504301', nama: 'Gilang Prasetyo', id_jenjang: 'J03', kelas: '12 SMA', spp: 225000, angkatan: 2024, kelamin: 'L', ttl: 'Bogor, 22 Apr 2009' },
    { nis: '262710101', nama: 'Hendra Gunawan', id_jenjang: 'J04', kelas: '10 BDR 1', spp: 195000, angkatan: 2026, kelamin: 'L', ttl: 'Bogor, 30 Okt 2010' },
    { nis: '252610201', nama: 'Laila Nuraini', id_jenjang: 'J04', kelas: '11 BDR 2', spp: 195000, angkatan: 2025, kelamin: 'P', ttl: 'Bogor, 11 Jan 2010' },
    { nis: '242510301', nama: 'Rizky Hidayatullah', id_jenjang: 'J04', kelas: '12 BDR 1', spp: 195000, angkatan: 2024, kelamin: 'L', ttl: 'Depok, 04 Mei 2009' },
    { nis: '252610401', nama: 'Putri Wulandari', id_jenjang: 'J05', kelas: '11 AK', spp: 195000, angkatan: 2025, kelamin: 'P', ttl: 'Bogor, 25 Agu 2009' },
    { nis: '242510501', nama: 'Salsa Amelia', id_jenjang: 'J05', kelas: '12 AK', spp: 195000, angkatan: 2024, kelamin: 'P', ttl: 'Bogor, 02 Des 2008' },
    { nis: '252610601', nama: 'Dewi Anggraini', id_jenjang: 'J06', kelas: '11 FAR', spp: 380000, angkatan: 2025, kelamin: 'P', ttl: 'Jakarta, 17 Mar 2010' },
    { nis: '242510701', nama: 'Farhan Alfarizi', id_jenjang: 'J06', kelas: '12 FAR', spp: 380000, angkatan: 2024, kelamin: 'L', ttl: 'Bogor, 13 Jul 2009' },
  ];

  for (const s of sampleStudents) {
    const rec: Siswa = {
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
      deleted_at: null,
    };
    db.siswa.push(rec);
    const ks: KelasSiswa = {
      id: crypto.randomUUID(),
      nis: s.nis,
      id_tahun: 'TH2627',
      nama_kelas: s.kelas,
      tgl_upload: shiftDays(90),
      updated_at: ts,
      deleted_at: null,
    };
    db.kelas_siswa.push(ks);
    enqueueSync('siswa', rec.nis, 'upsert', rec as unknown as Record<string, unknown>);
  }

  // Create synthetic SPP & other payments across the last 7 days
  const months = db.bulan_akademik.slice(0, 6); // Juli - Desember
  const seededPays: Pembayaran[] = [];
  sampleStudents.forEach((s, idx) => {
    const paidMonths = idx % 3 === 0 ? 6 : idx % 3 === 1 ? 5 : 4;
    const payDate = idx < 5 ? todayStr() : shiftDays((idx % 6) + 1);
    const kode = nextReceiptCode(payDate);

    // Log last 1-2 months in current week, earlier ones backdated
    for (let mIdx = 0; mIdx < paidMonths; mIdx++) {
      const m = months[mIdx];
      const tgl = mIdx >= paidMonths - 2 ? payDate : shiftDays(35 + (6 - mIdx) * 15);
      const id = crypto.randomUUID();
      const pay: Pembayaran = {
        id,
        kode_transaksi: mIdx >= paidMonths - 2 ? kode : `KW-HIST-${s.nis}-${m.id}`,
        id_bayar: `${s.nis}-${m.id}-TH2627`,
        nis: s.nis,
        id_jenjang: s.id_jenjang,
        ket_kelas: s.kelas,
        id_tahun: 'TH2627',
        jenis: 'SPP',
        id_bulan: m.id,
        nominal: s.spp,
        tanggal: tgl,
        keterangan: `SPP ${m.nama} (TA 2026 - 2027)`,
        user_id: actor.userId,
        updated_at: ts,
        deleted_at: null,
      };
      seededPays.push(pay);
      if (tgl === todayStr()) {
        enqueueSync('pembayaran', pay.id, 'upsert', pay as unknown as Record<string, unknown>);
      }
    }

    // Add non-SPP payments for realistic mix
    if (idx % 2 === 0) {
      const id = crypto.randomUUID();
      const pay: Pembayaran = {
        id,
        kode_transaksi: kode,
        id_bayar: `${s.nis}-PS-1`,
        nis: s.nis,
        id_jenjang: s.id_jenjang,
        ket_kelas: s.kelas,
        id_tahun: 'TH2627',
        jenis: 'PS',
        id_bulan: null,
        nominal: s.id_jenjang === 'J06' ? 205000 : 135000,
        tanggal: payDate,
        keterangan: 'PAS / ASAS Semester 1',
        user_id: actor.userId,
        updated_at: ts,
        deleted_at: null,
      };
      seededPays.push(pay);
    }

    if (idx % 4 === 1) {
      const id = crypto.randomUUID();
      const isPkl = s.id_jenjang === 'J04' || s.id_jenjang === 'J05' || s.id_jenjang === 'J06';
      const jenisCode = isPkl ? 'PL' : 'UP';
      const pay: Pembayaran = {
        id,
        kode_transaksi: kode,
        id_bayar: `${s.nis}-${jenisCode}-1`,
        nis: s.nis,
        id_jenjang: s.id_jenjang,
        ket_kelas: s.kelas,
        id_tahun: 'TH2627',
        jenis: jenisCode,
        id_bulan: null,
        nominal: isPkl ? 500000 : 350000,
        tanggal: payDate,
        keterangan: isPkl ? 'Cicilan Biaya PKL' : 'Cicilan DSP / Gedung',
        user_id: actor.userId,
        updated_at: ts,
        deleted_at: null,
      };
      seededPays.push(pay);
    }

    if (idx % 5 === 0) {
      const id = crypto.randomUUID();
      const pay: Pembayaran = {
        id,
        kode_transaksi: kode,
        id_bayar: `${s.nis}-RP-1`,
        nis: s.nis,
        id_jenjang: s.id_jenjang,
        ket_kelas: s.kelas,
        id_tahun: 'TH2627',
        jenis: 'RP',
        id_bulan: null,
        nominal: 57000,
        tanggal: payDate,
        keterangan: 'Sampul & Raport',
        user_id: actor.userId,
        updated_at: ts,
        deleted_at: null,
      };
      seededPays.push(pay);
    }
  });
  upsertPembayaranBatch(seededPays);

  // Synthetic Pemasukan & Pengeluaran
  const sampleIn: Array<[string, number, number, string]> = [
    ['KB', 250000, 1, 'Pengembalian sisa dana kegiatan OSIS'],
    ['LL', 650000, 4, 'Sewa kantin periode Desember'],
    ['LL', 300000, 0, 'Donasi operasional perpustakaan'],
  ];
  const seededIn: KasEntry[] = [];
  for (const [id_jenis, nominal, daysAgo, keterangan] of sampleIn) {
    const entry: KasEntry = {
      id: crypto.randomUUID(),
      id_jenis,
      nominal,
      tanggal: shiftDays(daysAgo),
      keterangan,
      user_id: actor.userId,
      updated_at: ts,
      deleted_at: null,
    };
    seededIn.push(entry);
    if (daysAgo === 0) enqueueSync('pemasukan', entry.id, 'upsert', entry as unknown as Record<string, unknown>);
  }
  upsertKasBatch('pemasukan', seededIn);

  const sampleOut: Array<[string, number, number, string]> = [
    ['PU', 320000, 0, 'Pembelian kertas HVS & thermal 80mm'],
    ['MP', 450000, 0, 'Honor pengawas tambahan SMP'],
    ['MK', 625000, 1, 'Bahan praktikum lab farmasi'],
    ['PU', 275000, 2, 'Pembayaran listrik & internet kantor'],
    ['KB', 500000, 3, 'Kasbon sementara operasional kegiatan'],
    ['MA', 380000, 4, 'Perawatan proyektor kelas SMA'],
    ['P2', 410000, 5, 'Cetak brosur sosialisasi PPDB'],
    ['MI', 220000, 6, 'Perlengkapan kebersihan unit MI'],
  ];
  const seededOut: KasEntry[] = [];
  for (const [id_jenis, nominal, daysAgo, keterangan] of sampleOut) {
    const entry: KasEntry = {
      id: crypto.randomUUID(),
      id_jenis,
      nominal,
      tanggal: shiftDays(daysAgo),
      keterangan,
      user_id: actor.userId,
      updated_at: ts,
      deleted_at: null,
    };
    seededOut.push(entry);
    if (daysAgo === 0) enqueueSync('pengeluaran', entry.id, 'upsert', entry as unknown as Record<string, unknown>);
  }
  upsertKasBatch('pengeluaran', seededOut);

  writeAudit(actor, 'SEED_DEMO', 'sistem', `Memuat ${sampleStudents.length} data siswa contoh & transaksi simulasi.`);
  saveDb();
}

export function applyRemoteRecords(bundle: {
  school_profile?: SchoolProfile;
  siswa?: Siswa[];
  kelas_siswa?: KelasSiswa[];
  pembayaran?: Pembayaran[];
  pemasukan?: KasEntry[];
  pengeluaran?: KasEntry[];
  jenis_bayar?: JenisBayar[];
  jenis_masuk?: JenisKas[];
  jenis_keluar?: JenisKas[];
  jenjang?: Jenjang[];
  kelas?: Kelas[];
  tahun_ajaran?: TahunAjaran[];
}): number {
  const db = getDb();
  let merged = 0;

  const mergeByKey = <T extends { updated_at?: string }>(
    target: T[],
    incoming: T[] | undefined,
    keyFn: (item: T) => string
  ) => {
    if (!Array.isArray(incoming)) return;
    const indexMap = new Map<string, number>();
    target.forEach((item, idx) => indexMap.set(keyFn(item), idx));
    for (const row of incoming) {
      const k = keyFn(row);
      const existingIdx = indexMap.get(k);
      if (existingIdx === undefined) {
        target.push(row);
        indexMap.set(k, target.length - 1);
        merged++;
      } else {
        const localTime = Date.parse(target[existingIdx].updated_at || '1970-01-01');
        const remoteTime = Date.parse(row.updated_at || '1970-01-01');
        if (remoteTime >= localTime) {
          target[existingIdx] = row;
          merged++;
        }
      }
    }
  };

  if (bundle.school_profile) {
    const localTime = Date.parse(db.school_profile.updated_at || '1970-01-01');
    const remoteTime = Date.parse(bundle.school_profile.updated_at || '1970-01-01');
    if (remoteTime >= localTime) {
      const incoming = bundle.school_profile;
      db.school_profile = {
        ...db.school_profile,
        ...incoming,
        app_name: incoming.app_name?.trim() || db.school_profile.app_name || 'KasSekolah',
        kode_sekolah: incoming.kode_sekolah?.trim() || db.school_profile.kode_sekolah || '0000',
        print_settings: incoming.print_settings || db.school_profile.print_settings,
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
    merged += mergeKasBatch('pemasukan', bundle.pemasukan);
  }
  if (Array.isArray(bundle.pengeluaran) && bundle.pengeluaran.length > 0) {
    merged += mergeKasBatch('pengeluaran', bundle.pengeluaran);
  }

  const mergeSimple = <T extends { id: string }>(target: T[], incoming: T[] | undefined) => {
    if (!Array.isArray(incoming)) return;
    const map = new Map<string, number>();
    target.forEach((r, i) => map.set(r.id, i));
    for (const row of incoming) {
      const idx = map.get(row.id);
      if (idx === undefined) {
        target.push(row);
        merged++;
      } else {
        target[idx] = row;
      }
    }
  };

  if (Array.isArray(bundle.jenjang)) {
    const jenjangMap = new Map<string, number>();
    db.jenjang.forEach((r, i) => jenjangMap.set(r.id, i));
    for (const row of bundle.jenjang) {
      const idx = jenjangMap.get(row.id);
      if (idx === undefined) {
        db.jenjang.push({
          ...row,
          kode_sekolah:
            typeof row.kode_sekolah === 'string' && row.kode_sekolah.trim()
              ? row.kode_sekolah.trim()
              : '0000',
        });
        jenjangMap.set(row.id, db.jenjang.length - 1);
        merged++;
      } else {
        const prev = db.jenjang[idx];
        db.jenjang[idx] = {
          ...prev,
          ...row,
          kode_sekolah:
            typeof row.kode_sekolah === 'string' && row.kode_sekolah.trim()
              ? row.kode_sekolah.trim()
              : prev.kode_sekolah || '0000',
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

export function getPublicUser(u: StoredUser): UserAccount {
  return {
    id: u.id,
    username: u.username,
    nama_lengkap: u.nama_lengkap,
    role: u.role,
    nis_link: u.nis_link,
    active: u.active,
    updated_at: u.updated_at,
  };
}

export function createUserRecord(input: {
  username: string;
  nama_lengkap: string;
  password: string;
  role: UserRole;
  nis_link?: string | null;
}): StoredUser {
  const rec: StoredUser = {
    id: crypto.randomUUID(),
    username: input.username.trim().toLowerCase(),
    nama_lengkap: input.nama_lengkap.trim(),
    password_hash: hashPassword(input.password),
    role: input.role,
    nis_link: input.nis_link?.trim() || null,
    active: true,
    updated_at: nowIso(),
  };
  return rec;
}
