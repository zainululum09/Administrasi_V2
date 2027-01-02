export type UserRole =
  | 'superadmin'
  | 'admin'
  | 'bendahara'
  | 'kepsek'
  | 'ttusaha'
  | 'siswa';

export type IntervalMode =
  | 'manual'
  | '1m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '6h'
  | '1d'
  | '3d'
  | '7d';

export interface ThermalPrintSettings {
  paper_width_mm: number;
  content_width_mm: number;
  margin_top_mm: number;
  margin_right_mm: number;
  margin_bottom_mm: number;
  margin_left_mm: number;
  font_size_px: number;
  show_logo: boolean;
  show_footer: boolean;
}

export interface A4PrintSettings {
  paper_size: 'A4' | 'F4' | 'Letter';
  orientation: 'portrait' | 'landscape';
  margin_top_mm: number;
  margin_right_mm: number;
  margin_bottom_mm: number;
  margin_left_mm: number;
  font_size_px: number;
  show_logo: boolean;
  show_kop: boolean;
}

export interface PrintSettings {
  thermal: ThermalPrintSettings;
  a4: A4PrintSettings;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  thermal: {
    paper_width_mm: 80,
    content_width_mm: 74,
    margin_top_mm: 2,
    margin_right_mm: 2,
    margin_bottom_mm: 2,
    margin_left_mm: 2,
    font_size_px: 11.5,
    show_logo: true,
    show_footer: true,
  },
  a4: {
    paper_size: 'A4',
    orientation: 'portrait',
    margin_top_mm: 12,
    margin_right_mm: 12,
    margin_bottom_mm: 12,
    margin_left_mm: 12,
    font_size_px: 11,
    show_logo: true,
    show_kop: true,
  },
};

export interface SchoolProfile {
  id: number;
  app_name?: string;
  kode_sekolah?: string;
  nama_sekolah: string;
  alamat_singkat: string;
  telepon: string;
  header_kop: string;
  footer_kwitansi: string;
  logo_url?: string;
  print_settings?: PrintSettings;
  updated_at: string;
}

export interface LastTransactionSummary {
  kode_transaksi: string;
  tanggal: string;
  nis: string;
  siswa_nama: string;
  kelas: string;
  jenjang: string;
  ringkasan: string;
  item_count: number;
  total: number;
  kasir: string;
}

export interface UserAccount {
  id: string;
  username: string;
  nama_lengkap: string;
  role: UserRole;
  nis_link: string | null;
  active: boolean;
  updated_at: string;
}

export interface Jenjang {
  id: string;
  nama: string;
  kode_sekolah?: string;
  is_active?: boolean;
}

export interface Kelas {
  id: string;
  nama: string;
  id_jenjang?: string;
  is_active?: boolean;
}

export interface TahunAjaran {
  id: string;
  label: string;
  is_active: boolean;
}

export interface BulanAkademik {
  id: string;
  urutan: number;
  nama: string;
}

export interface JenisBayar {
  id: string;
  nama: string;
  nominal_default: number;
  ket: string;
  is_spp: boolean;
}

export interface JenisKas {
  id: string;
  nama: string;
  nominal_default: number;
  ket: string;
}

export interface Siswa {
  nis: string;
  nama: string;
  id_jenjang: string;
  kelas: string;
  spp_nominal: number;
  angkatan: number;
  ttl: string;
  kelamin: '' | 'L' | 'P';
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface KelasSiswa {
  id: string;
  nis: string;
  id_tahun: string;
  nama_kelas: string;
  tgl_upload: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface KelasHistoryItem {
  id: string;
  id_tahun: string;
  tahun_label: string;
  nama_kelas: string;
  tgl_upload: string;
  updated_at: string;
}

export interface Pembayaran {
  id: string;
  kode_transaksi: string;
  id_bayar: string;
  nis: string;
  id_jenjang: string;
  ket_kelas: string;
  id_tahun: string;
  jenis: string;
  id_bulan: string | null;
  nominal: number;
  tanggal: string;
  keterangan: string;
  user_id: string;
  user_nama?: string;
  siswa_nama?: string;
  jenis_nama?: string;
  bulan_nama?: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface KasEntry {
  id: string;
  id_jenis: string;
  jenis_nama?: string;
  nominal: number;
  tanggal: string;
  keterangan: string;
  user_id: string;
  user_nama?: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface AuditLog {
  id: string;
  user_id: string;
  username: string;
  nama_user: string;
  role: UserRole;
  aksi: string;
  entitas: string;
  detail: string;
  created_at: string;
}

export interface SyncQueueItem {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: 'upsert' | 'delete';
  status: 'pending' | 'synced' | 'failed';
  attempts: number;
  last_error: string | null;
  created_at: string;
  synced_at: string | null;
}

export interface SyncStatus {
  endpoint_url: string;
  has_token: boolean;
  interval_mode: IntervalMode;
  auto_sync_enabled: boolean;
  offline_simulation: boolean;
  last_sync_at: string | null;
  last_pull_at: string | null;
  last_status: 'idle' | 'ok' | 'error' | 'offline';
  last_message: string;
  device_id: string;
  pending_count: number;
  failed_count: number;
  synced_count: number;
  is_syncing?: boolean;
  is_paused?: boolean;
  sync_mode?: 'push' | 'snapshot' | 'pull' | 'restore' | null;
  progress_done?: number;
  progress_total?: number;
  progress_message?: string;
  eta_seconds?: number | null;
  queue_engine?: 'sqlite';
  queue_db_dir?: string;
  queue_db_path?: string;
  recent_queue: SyncQueueItem[];
}

export interface ArchiveInfo {
  id_tahun: string;
  label: string;
  filename: string;
  size_bytes: number;
  pembayaran_count: number;
  kelas_siswa_count: number;
  archived_at: string;
}

export interface TahunAjaranSummary {
  id: string;
  label: string;
  is_active: boolean;
  pembayaran_count: number;
  kelas_siswa_count: number;
}

export interface DbStats {
  db_path: string;
  file_size_bytes: number;
  queue_db_size_bytes: number;
  archive_dir: string;
  archive_total_bytes: number;
  page_count: number;
  page_size: number;
  freelist_count: number;
  reclaimable_bytes: number;
  counts: {
    siswa: number;
    kelas: number;
    kelas_siswa: number;
    pembayaran: number;
    pemasukan: number;
    pengeluaran: number;
    audit_logs: number;
  };
  tahun_ajaran_summary: TahunAjaranSummary[];
  archives: ArchiveInfo[];
}

export interface MasterData {
  profile: SchoolProfile;
  jenjang: Jenjang[];
  kelas: Kelas[];
  tahun_ajaran: TahunAjaran[];
  bulan_akademik: BulanAkademik[];
  jenis_bayar: JenisBayar[];
  jenis_masuk: JenisKas[];
  jenis_keluar: JenisKas[];
}

export interface ReceiptData {
  kode_transaksi: string;
  tanggal: string;
  kasir: string;
  nis: string;
  nama_siswa: string;
  jenjang: string;
  kelas: string;
  semester?: string;
  tahun_ajaran: string;
  items: Array<{
    label: string;
    keterangan: string;
    nominal: number;
    is_spp?: boolean;
    tahun_ajaran?: string;
    semester?: string;
  }>;
  total: number;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  superadmin: 'Super Admin',
  admin: 'Admin',
  bendahara: 'Bendahara',
  kepsek: 'Kepala Sekolah',
  ttusaha: 'Tata Usaha',
  siswa: 'Siswa',
};

export const INTERVAL_LABELS: Record<IntervalMode, string> = {
  manual: 'Manual saja',
  '1m': 'Setiap 1 menit',
  '5m': 'Setiap 5 menit',
  '15m': 'Setiap 15 menit',
  '30m': 'Setiap 30 menit',
  '1h': 'Setiap 1 jam',
  '6h': 'Setiap 6 jam',
  '1d': 'Setiap 1 hari',
  '3d': 'Setiap 3 hari',
  '7d': 'Setiap 7 hari',
};
