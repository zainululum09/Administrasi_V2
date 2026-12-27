import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Database,
  FileCode2,
  Filter,
  Loader2,
  Maximize2,
  Minus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { IS_PROD, apiFetch, formatEta, getAuthToken } from '../lib/api';
import { confirmDialog, notifyError, notifySuccess, notifyWarning } from '../lib/alerts';
import type { Jenjang } from '../types';

type LegacyTargetTable =
  | 'skip'
  | 'jenjang'
  | 'tahun_ajaran'
  | 'jenis_bayar'
  | 'jenis_masuk'
  | 'jenis_keluar'
  | 'siswa'
  | 'kelas_siswa'
  | 'pembayaran'
  | 'pemasukan'
  | 'pengeluaran'
  | 'school_profile';

interface DiscoveredTable {
  name: string;
  row_count: number | null;
  suggested_target: LegacyTargetTable;
  selected_default: boolean;
  adjustment_note: string;
}

interface TableRowState {
  name: string;
  row_count: number | null;
  checked: boolean;
  target: LegacyTargetTable;
  adjustment_note: string;
}

interface LegacyImportTableSummary {
  source_table: string;
  target: Exclude<LegacyTargetTable, 'skip'>;
  read_count: number;
  inserted: number;
  updated: number;
  skipped: number;
  adjustments: string[];
}

interface LegacyImportResult {
  ok: boolean;
  source: 'phpmyadmin' | 'dump';
  total_read: number;
  total_inserted: number;
  total_updated: number;
  total_skipped: number;
  tables: LegacyImportTableSummary[];
  warnings: string[];
}

const TARGET_OPTIONS: Array<{ value: LegacyTargetTable; label: string; note: string }> = [
  { value: 'skip', label: 'Abaikan (jangan tarik)', note: 'Tidak diimpor' },
  { value: 'jenjang', label: 'Jenjang Pendidikan', note: 'Menambahkan status is_active = aktif otomatis' },
  { value: 'tahun_ajaran', label: 'Tahun Ajaran', note: 'Menyesuaikan kode, label, dan status aktif' },
  { value: 'jenis_bayar', label: 'Jenis Bayar', note: 'Menggabungkan kode lama SP menjadi SPP tunggal' },
  { value: 'jenis_masuk', label: 'Kategori Pemasukan', note: 'Menyelaraskan kode & nominal default' },
  { value: 'jenis_keluar', label: 'Kategori Pengeluaran', note: 'Menyelaraskan kode & nominal default' },
  { value: 'siswa', label: 'Data Siswa', note: 'Merampingkan kolom orang tua/alamat/foto kosong' },
  { value: 'kelas_siswa', label: 'Mapping Kelas Siswa', note: 'Memetakan riwayat kelas per tahun ajaran' },
  { value: 'pembayaran', label: 'Pembayaran Siswa (SPP & Lain)', note: 'SP→SPP, format bulan 001A–012L, kode struk' },
  { value: 'pemasukan', label: 'Pemasukan Lain', note: 'Menambahkan UUID, updated_at, dan penanda hapus aman' },
  { value: 'pengeluaran', label: 'Pengeluaran', note: 'Menambahkan UUID, updated_at, dan penanda hapus aman' },
  { value: 'school_profile', label: 'Profil Sekolah / Kop', note: 'Memperbarui nama, alamat, telepon, kop kwitansi' },
];

const TARGET_LABEL_MAP = new Map<string, string>(TARGET_OPTIONS.map((t) => [t.value, t.label]));
const TARGET_NOTE_MAP = new Map<string, string>(TARGET_OPTIONS.map((t) => [t.value, t.note]));

interface LegacyProgressTableItem {
  name: string;
  target: string;
  status: 'pending' | 'active' | 'done';
  rows?: number;
}

interface LegacyProgressResponse {
  active: boolean;
  phase: 'idle' | 'connecting' | 'downloading' | 'parsing' | 'importing' | 'saving' | 'done' | 'error';
  source: 'phpmyadmin' | 'dump' | null;
  current_table: string | null;
  current_target: string | null;
  done_rows?: number;
  total_rows?: number;
  done_tables: number;
  total_tables: number;
  percent: number;
  started_at: string | null;
  eta_seconds?: number | null;
  message: string;
  tables: LegacyProgressTableItem[];
}

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface LegacyMigrationPanelProps {
  onImported: () => void;
  jenjangList?: Jenjang[];
  onImportingChange?: (busy: boolean) => void;
}

export function LegacyMigrationPanel({
  onImported,
  jenjangList = [],
  onImportingChange,
}: LegacyMigrationPanelProps) {
  const [mode, setMode] = useState<'phpmyadmin' | 'dump'>('phpmyadmin');

  // Transient phpMyAdmin credentials (held only in React state, never persisted!)
  const [pmaUrl, setPmaUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [dbName, setDbName] = useState('');

  // Dump file upload (streamed to server temp file, up to 250 MB)
  const [dumpFileName, setDumpFileName] = useState('');
  const [dumpId, setDumpId] = useState('');
  const [dumpSizeBytes, setDumpSizeBytes] = useState(0);

  const [tableRows, setTableRows] = useState<TableRowState[]>([]);
  const [pmaHint, setPmaHint] = useState('');
  const [enqueueCloud, setEnqueueCloud] = useState(false);

  // Filter penarikan data siswa (jenjang & angkatan) & pembayaran (tahun & siswa ada)
  const [filterJenjang, setFilterJenjang] = useState<string[]>([]);
  const [filterAngkatanList, setFilterAngkatanList] = useState<number[]>([]);
  const [filterAngkatanMin, setFilterAngkatanMin] = useState('');
  const [filterAngkatanMax, setFilterAngkatanMax] = useState('');
  const [filterRelated, setFilterRelated] = useState(true);
  const [filterTahunAjaran, setFilterTahunAjaran] = useState<string[]>([]);
  const [filterPayYears, setFilterPayYears] = useState<number[]>([]);
  const [onlyExistingSiswa, setOnlyExistingSiswa] = useState(true);
  const [dumpSiswaOptions, setDumpSiswaOptions] = useState<{
    jenjang: string[];
    angkatan: number[];
    tahun_ajaran: string[];
    pembayaran_years: number[];
  }>({
    jenjang: [],
    angkatan: [],
    tahun_ajaran: [],
    pembayaran_years: [],
  });

  const [inspecting, setInspecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [modalView, setModalView] = useState<'open' | 'minimized' | 'closed'>('open');
  const importingRef = useRef(false);
  const detachedRunRef = useRef(false);
  const [progress, setProgress] = useState<LegacyProgressResponse | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LegacyImportResult | null>(null);

  useEffect(() => {
    importingRef.current = importing;
  }, [importing]);

  // Notify parent App when migration/inspection is active
  useEffect(() => {
    onImportingChange?.(importing || inspecting);
  }, [importing, inspecting, onImportingChange]);

  useEffect(() => {
    return () => {
      onImportingChange?.(false);
    };
  }, [onImportingChange]);

  // Warn user before closing/refreshing tab during inspection or migration
  useEffect(() => {
    if (!importing && !inspecting) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [importing, inspecting]);

  // Reattach to an ongoing server-side migration if the user navigated away and returned
  useEffect(() => {
    let cancelled = false;
    const checkOngoing = async () => {
      try {
        const res = await apiFetch<LegacyProgressResponse>('/api/legacy/progress');
        if (!cancelled && res.active) {
          detachedRunRef.current = true;
          setProgress(res);
          setImporting(true);
          setModalView('open');
          if (res.started_at) {
            const startedMs = new Date(res.started_at).getTime();
            if (Number.isFinite(startedMs)) {
              setElapsedSec(Math.max(0, Math.floor((Date.now() - startedMs) / 1000)));
            }
          }
        }
      } catch {
        // ignore mount probe error
      }
    };
    void checkOngoing();
    return () => {
      cancelled = true;
    };
  }, []);

  // Allow Escape key to close the migration modal without canceling
  useEffect(() => {
    if (!importing || modalView !== 'open') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModalView('closed');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [importing, modalView]);

  // Poll real server progress & tick elapsed timer while importing
  useEffect(() => {
    if (!importing) return;
    if (!detachedRunRef.current) {
      setElapsedSec(0);
    }
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);

    let cancelled = false;
    const fetchProgress = async () => {
      try {
        const res = await apiFetch<LegacyProgressResponse>('/api/legacy/progress');
        if (cancelled) return;
        setProgress(res);
        if (detachedRunRef.current && !res.active) {
          detachedRunRef.current = false;
          setImporting(false);
          setModalView('open');
          if (res.phase === 'error') {
            const msg = res.message || 'Proses migrasi gagal.';
            setError(msg);
            notifyError(msg);
          } else {
            notifySuccess('Proses migrasi selesai.');
            onImported();
          }
        }
      } catch {
        // ignore transient poll hiccup while server is busy parsing
      }
    };
    void fetchProgress();
    const poller = window.setInterval(() => {
      void fetchProgress();
    }, 700);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearInterval(poller);
    };
  }, [importing, onImported]);

  const applyDiscoveredTables = (tables: DiscoveredTable[]) => {
    setTableRows(
      tables.map((t) => ({
        name: t.name,
        row_count: t.row_count,
        checked: t.selected_default,
        target: t.suggested_target,
        adjustment_note: t.adjustment_note || TARGET_NOTE_MAP.get(t.suggested_target) || '',
      }))
    );
  };

  const releaseTempDump = (idToDelete: string) => {
    if (!idToDelete) return;
    void apiFetch(`/api/legacy/dump/${idToDelete}`, { method: 'DELETE' }).catch(() => {
      // ignore cleanup error
    });
  };

  useEffect(() => {
    return () => {
      if (dumpId && !importingRef.current) {
        releaseTempDump(dumpId);
      }
    };
  }, [dumpId]);

  const resetSiswaFilters = () => {
    setFilterJenjang([]);
    setFilterAngkatanList([]);
    setFilterAngkatanMin('');
    setFilterAngkatanMax('');
    setFilterRelated(true);
    setFilterTahunAjaran([]);
    setFilterPayYears([]);
    setOnlyExistingSiswa(true);
    setDumpSiswaOptions({ jenjang: [], angkatan: [], tahun_ajaran: [], pembayaran_years: [] });
  };

  const resetAll = () => {
    if (dumpId) releaseTempDump(dumpId);
    setPmaUrl('');
    setUsername('');
    setPassword('');
    setDbName('');
    setDumpFileName('');
    setDumpId('');
    setDumpSizeBytes(0);
    setTableRows([]);
    setPmaHint('');
    resetSiswaFilters();
    setError(null);
    setResult(null);
  };

  const handleInspectPma = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);
    setTableRows([]);
    setInspecting(true);
    try {
      const res = await apiFetch<{
        db_name: string;
        pma_version_hint: string;
        tables: DiscoveredTable[];
      }>('/api/legacy/inspect', {
        method: 'POST',
        body: JSON.stringify({
          pma_url: pmaUrl.trim(),
          username: username.trim(),
          password,
          db_name: dbName.trim(),
        }),
      });
      setPmaHint(`${res.pma_version_hint} · DB "${res.db_name}"`);
      setDumpSiswaOptions({ jenjang: [], angkatan: [], tahun_ajaran: [], pembayaran_years: [] });
      applyDiscoveredTables(res.tables);
      notifySuccess(`Ditemukan ${res.tables.length} tabel dari database "${res.db_name}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal terhubung ke phpMyAdmin.';
      setError(msg);
      notifyError(msg);
    } finally {
      setInspecting(false);
    }
  };

  const handleDumpFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setResult(null);
    setTableRows([]);
    resetSiswaFilters();

    const maxBytes = 250 * 1024 * 1024;
    if (file.size > maxBytes) {
      const msg = 'Ukuran file dump maksimal 250 MB.';
      setError(msg);
      notifyError(msg);
      return;
    }

    if (dumpId) {
      releaseTempDump(dumpId);
      setDumpId('');
    }

    setInspecting(true);
    try {
      const headers = new Headers();
      const token = getAuthToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      headers.set('Content-Type', 'application/octet-stream');
      headers.set('X-File-Name', encodeURIComponent(file.name));

      const response = await fetch('/api/legacy/upload-dump', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: file,
      });
      const text = await response.text();
      let payload: unknown = null;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        payload = null;
      }
      if (!response.ok || !payload || typeof payload !== 'object') {
        const errMsg =
          (payload && typeof payload === 'object' && 'error' in payload && typeof (payload as { error?: string }).error === 'string'
            ? (payload as { error: string }).error
            : null) || `Gagal mengunggah file dump (HTTP ${response.status}).`;
        throw new Error(errMsg);
      }

      const res = payload as {
        dump_id: string;
        file_name: string;
        size_bytes: number;
        format: 'sql' | 'json';
        tables: DiscoveredTable[];
        siswa_filter_options?: {
          jenjang: string[];
          angkatan: number[];
          tahun_ajaran: string[];
          pembayaran_years: number[];
        };
      };
      setDumpFileName(file.name);
      setDumpId(res.dump_id);
      setDumpSizeBytes(res.size_bytes || file.size);
      const mbLabel = ((res.size_bytes || file.size) / (1024 * 1024)).toFixed(1);
      setPmaHint(`File ${res.format.toUpperCase()} (${mbLabel} MB) · ${file.name}`);
      if (res.siswa_filter_options) {
        setDumpSiswaOptions({
          jenjang: res.siswa_filter_options.jenjang || [],
          angkatan: res.siswa_filter_options.angkatan || [],
          tahun_ajaran: res.siswa_filter_options.tahun_ajaran || [],
          pembayaran_years: res.siswa_filter_options.pembayaran_years || [],
        });
      }
      applyDiscoveredTables(res.tables);
      notifySuccess(`File "${file.name}" (${mbLabel} MB) terbaca (${res.tables.length} tabel).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca file dump.';
      setError(msg);
      notifyError(msg);
    } finally {
      setInspecting(false);
    }
  };

  const toggleAll = (checked: boolean) => {
    setTableRows((prev) =>
      prev.map((row) => ({
        ...row,
        checked: checked ? row.target !== 'skip' : false,
      }))
    );
  };

  const selectedMappings = tableRows.filter((r) => r.checked && r.target !== 'skip');
  const hasSiswaSelected = selectedMappings.some((r) => r.target === 'siswa');
  const hasPayOrKelasSelected = selectedMappings.some(
    (r) => r.target === 'pembayaran' || r.target === 'kelas_siswa'
  );

  // Union of configured Jenjang + any raw values found inside uploaded dump
  const jenjangOptions: Array<{ key: string; label: string }> = (() => {
    const map = new Map<string, string>();
    for (const j of jenjangList) {
      map.set(j.id.toLowerCase(), `${j.id} — ${j.nama}`);
    }
    for (const raw of dumpSiswaOptions.jenjang) {
      const lower = raw.toLowerCase();
      if (map.has(lower)) continue;
      const matchByName = jenjangList.find((j) => j.nama.toLowerCase() === lower);
      if (matchByName) continue;
      map.set(lower, raw);
    }
    return [...map.entries()].map(([key, label]) => ({ key, label }));
  })();

  const toggleFilterJenjang = (key: string) => {
    setFilterJenjang((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const toggleFilterAngkatan = (year: number) => {
    setFilterAngkatanList((prev) =>
      prev.includes(year) ? prev.filter((item) => item !== year) : [...prev, year]
    );
  };

  const toggleFilterTa = (idTa: string) => {
    setFilterTahunAjaran((prev) =>
      prev.includes(idTa) ? prev.filter((item) => item !== idTa) : [...prev, idTa]
    );
  };

  const toggleFilterPayYear = (yr: number) => {
    setFilterPayYears((prev) =>
      prev.includes(yr) ? prev.filter((item) => item !== yr) : [...prev, yr]
    );
  };

  const buildSiswaFilterPayload = () => {
    const minVal = filterAngkatanMin.trim() ? Number(filterAngkatanMin.trim()) : null;
    const maxVal = filterAngkatanMax.trim() ? Number(filterAngkatanMax.trim()) : null;
    const hasMin = minVal !== null && Number.isFinite(minVal) && minVal >= 1990 && minVal <= 2100;
    const hasMax = maxVal !== null && Number.isFinite(maxVal) && maxVal >= 1990 && maxVal <= 2100;
    const hasSiswaCriteria =
      hasSiswaSelected &&
      (filterJenjang.length > 0 || filterAngkatanList.length > 0 || hasMin || hasMax);
    const hasPayCriteria =
      hasPayOrKelasSelected &&
      (filterTahunAjaran.length > 0 || filterPayYears.length > 0 || onlyExistingSiswa);

    if (!hasSiswaCriteria && !hasPayCriteria) return undefined;

    return {
      jenjang: hasSiswaCriteria && filterJenjang.length > 0 ? filterJenjang : undefined,
      angkatan: hasSiswaCriteria && filterAngkatanList.length > 0 ? filterAngkatanList : undefined,
      angkatan_min: hasSiswaCriteria && hasMin ? minVal : null,
      angkatan_max: hasSiswaCriteria && hasMax ? maxVal : null,
      filter_related: hasSiswaCriteria ? filterRelated : undefined,
      id_tahun: hasPayOrKelasSelected && filterTahunAjaran.length > 0 ? filterTahunAjaran : undefined,
      pembayaran_years: hasPayOrKelasSelected && filterPayYears.length > 0 ? filterPayYears : undefined,
      only_existing_siswa: hasPayOrKelasSelected ? onlyExistingSiswa : undefined,
    };
  };

  const activeFilterCount =
    filterJenjang.length +
    filterAngkatanList.length +
    (filterAngkatanMin.trim() ? 1 : 0) +
    (filterAngkatanMax.trim() ? 1 : 0) +
    filterTahunAjaran.length +
    filterPayYears.length;

  const handleExecuteImport = async () => {
    if (selectedMappings.length === 0) {
      const msg = 'Centang minimal satu tabel dengan tujuan penyesuaian yang valid.';
      setError(msg);
      notifyError(msg);
      return;
    }

    const siswaFilterPayload = buildSiswaFilterPayload();
    if (filterAngkatanMin.trim()) {
      const n = Number(filterAngkatanMin.trim());
      if (!Number.isInteger(n) || n < 1990 || n > 2100) {
        const msg = 'Tahun "Angkatan Dari" harus antara 1990 hingga 2100.';
        setError(msg);
        notifyError(msg);
        return;
      }
    }
    if (filterAngkatanMax.trim()) {
      const n = Number(filterAngkatanMax.trim());
      if (!Number.isInteger(n) || n < 1990 || n > 2100) {
        const msg = 'Tahun "Angkatan Sampai" harus antara 1990 hingga 2100.';
        setError(msg);
        notifyError(msg);
        return;
      }
    }

    if (filterAngkatanMin.trim() && filterAngkatanMax.trim()) {
      const minN = Number(filterAngkatanMin.trim());
      const maxN = Number(filterAngkatanMax.trim());
      if (minN > maxN) {
        const msg = 'Tahun "Angkatan Dari" tidak boleh lebih besar dari "Angkatan Sampai".';
        setError(msg);
        notifyError(msg);
        return;
      }
    }

    const filterHint = siswaFilterPayload
      ? ' Filter jenjang & angkatan siswa akan diterapkan.'
      : '';
    const ok = await confirmDialog({
      title: 'Tarik & Sesuaikan Data Lama?',
      text: `${selectedMappings.length} tabel terpilih akan diselaraskan ke database KasSekolah saat ini.${filterHint}`,
      confirmText: 'Ya, Tarik Data',
      cancelText: 'Batal',
    });
    if (!ok) return;

    setError(null);
    setResult(null);
    setProgress({
      active: true,
      phase: mode === 'phpmyadmin' ? 'connecting' : 'parsing',
      source: mode,
      current_table: null,
      current_target: null,
      done_tables: 0,
      total_tables: selectedMappings.length,
      percent: mode === 'phpmyadmin' ? 5 : 10,
      started_at: new Date().toISOString(),
      message:
        mode === 'phpmyadmin'
          ? 'Menghubungkan ke server phpMyAdmin...'
          : 'Mengirim & membaca file dump...',
      tables: selectedMappings.map((r) => ({
        name: r.name,
        target: r.target,
        status: 'pending',
        rows: r.row_count ?? undefined,
      })),
    });
    detachedRunRef.current = false;
    setModalView('open');
    setImporting(true);
    try {
      const mappings = selectedMappings.map((r) => ({ name: r.name, target: r.target }));
      let res: LegacyImportResult;
      if (mode === 'phpmyadmin') {
        res = await apiFetch<LegacyImportResult>('/api/legacy/pull', {
          method: 'POST',
          body: JSON.stringify({
            pma_url: pmaUrl.trim(),
            username: username.trim(),
            password,
            db_name: dbName.trim(),
            mappings,
            enqueue_cloud: enqueueCloud,
            siswa_filter: siswaFilterPayload,
          }),
        });
        // Clear sensitive password immediately after one-time pull
        setPassword('');
      } else {
        if (!dumpId) {
          throw new Error('File dump belum diunggah atau sudah kedaluwarsa. Pilih ulang file dump.');
        }
        res = await apiFetch<LegacyImportResult>('/api/legacy/import-dump', {
          method: 'POST',
          body: JSON.stringify({
            dump_id: dumpId,
            mappings,
            enqueue_cloud: enqueueCloud,
            siswa_filter: siswaFilterPayload,
          }),
        });
      }
      setResult(res);
      if (res.total_read > 0 && res.total_inserted === 0 && res.total_updated === 0) {
        notifyWarning(
          'Tidak ada data yang masuk',
          res.warnings[0] || 'Seluruh baris terlewati oleh filter atau struktur kolom tidak cocok.'
        );
      } else {
        notifySuccess(`Migrasi selesai: ${res.total_inserted} baru, ${res.total_updated} diperbarui.`);
      }
      onImported();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Proses penarikan data gagal.';
      setError(msg);
      notifyError(msg);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="ks-page-enter space-y-5">
      {/* Privacy & One-Time Notice */}
      <div className="flex items-start gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-900">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700" />
        <div className="space-y-1">
          <div className="font-semibold">Khusus Super Admin · Koneksi Sekali Pakai (Tidak Disimpan)</div>
          <p className="text-indigo-800/90">
            URL phpMyAdmin, username, password, dan nama database hanya diproses di memori selama sesi penarikan ini.
            Tidak ada kredensial target yang ditulis ke database maupun log audit.
          </p>
        </div>
      </div>

      {/* Mode Switcher */}
      {importing && modalView === 'closed' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-2.5 text-xs text-indigo-950">
          <div className="flex min-w-0 items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600" />
            <span className="truncate font-medium">
              Migrasi sedang berjalan di latar belakang ({progress?.percent ?? 0}%).
            </span>
          </div>
          <button
            type="button"
            onClick={() => setModalView('open')}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
          >
            <Maximize2 className="h-3 w-3" />
            Lihat Progres
          </button>
        </div>
      )}

      <div className="inline-flex flex-wrap rounded-xl bg-slate-200/70 p-1">
        <button
          type="button"
          onClick={() => {
            setMode('phpmyadmin');
            setTableRows([]);
            resetSiswaFilters();
            setError(null);
            setResult(null);
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ${
            mode === 'phpmyadmin' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Database className="h-3.5 w-3.5" />
          Tarik Langsung phpMyAdmin
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('dump');
            setTableRows([]);
            resetSiswaFilters();
            setError(null);
            setResult(null);
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 ${
            mode === 'dump' ? 'bg-white text-indigo-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileCode2 className="h-3.5 w-3.5" />
          Unggah File Dump (.sql / .json)
        </button>
      </div>

      {/* Source Form */}
      {mode === 'phpmyadmin' ? (
        <form onSubmit={handleInspectPma} className="ks-card space-y-4 p-5">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">URL phpMyAdmin</label>
              <input
                type="url"
                required
                autoComplete="off"
                value={pmaUrl}
                onChange={(e) => setPmaUrl(e.target.value)}
                placeholder="Contoh: https://server-lama.sch.id/phpmyadmin atau http://127.0.0.1/phpmyadmin"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Username MySQL / phpMyAdmin</label>
              <input
                type="text"
                required
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Contoh: root"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Password <span className="font-normal text-slate-400">(boleh dikosongkan)</span>
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Kosongkan jika tanpa password"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">Nama Database (DB Name)</label>
              <input
                type="text"
                required
                autoComplete="off"
                value={dbName}
                onChange={(e) => setDbName(e.target.value)}
                placeholder="Contoh: administrasi_sekolah"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {!IS_PROD && (
            <p className="text-[11px] text-slate-500">
              Catatan: Untuk koneksi langsung ke <code>localhost</code> / IP lokal XAMPP, jalankan KasSekolah secara lokal dengan{' '}
              <code>ALLOW_LOCAL_SYNC_TARGET=true</code> di file <code>.env</code>. Jika server phpMyAdmin berada di balik firewall,
              gunakan tab <strong>Unggah File Dump (.sql / .json)</strong>.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={inspecting || importing}
              className="ks-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-60"
            >
              {inspecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {inspecting ? 'Menghubungkan...' : 'Cek & Ambil Daftar Tabel'}
            </button>
            <button
              type="button"
              onClick={resetAll}
              className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Bersihkan Form
            </button>
          </div>
        </form>
      ) : (
        <div className="ks-card space-y-3 p-5">
          <div className="text-xs text-slate-600">
            Di phpMyAdmin lama, buka database → tab <strong>Export</strong> → pilih format <strong>SQL</strong> atau{' '}
            <strong>JSON</strong> (pastikan opsi <strong>Data</strong> aktif) → unduh lalu pilih file di bawah.
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-indigo-600 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100">
              {inspecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {inspecting ? 'Mengunggah & membaca file...' : 'Pilih File .sql atau .json (maks. 250 MB)'}
              <input
                type="file"
                accept=".sql,.json,text/plain,application/json"
                onChange={handleDumpFileChange}
                className="hidden"
              />
            </label>
            {dumpFileName && (
              <span className="font-mono text-xs text-slate-600">
                {dumpFileName}
                {dumpSizeBytes > 0 ? ` (${(dumpSizeBytes / (1024 * 1024)).toFixed(1)} MB)` : ''}
              </span>
            )}
            {(dumpFileName || tableRows.length > 0) && (
              <button
                type="button"
                onClick={resetAll}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Bersihkan
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="ks-page-enter flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Checklist Tabel & Mapping Penyesuaian */}
      {tableRows.length > 0 && (
        <div className="ks-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3">
            <div>
              <div className="text-sm font-semibold text-slate-900">
                Checklist Tabel &amp; Penyesuaian Struktur
              </div>
              <div className="text-[11px] text-slate-500">
                {pmaHint} · {tableRows.length} tabel terdeteksi ·{' '}
                <strong className="text-indigo-700">{selectedMappings.length} dipilih</strong>
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => toggleAll(true)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
              >
                Centang yang Dikenali
              </button>
              <button
                type="button"
                onClick={() => toggleAll(false)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-600 hover:bg-slate-50"
              >
                Kosongkan
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                <tr>
                  <th className="w-10 px-4 py-2.5 text-center">Pilih</th>
                  <th className="px-4 py-2.5">Tabel Lama</th>
                  <th className="px-4 py-2.5 text-right">Baris</th>
                  <th className="px-4 py-2.5">Tujuan di KasSekolah</th>
                  <th className="px-4 py-2.5">Penyesuaian Otomatis</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tableRows.map((row, idx) => (
                  <tr
                    key={row.name}
                    className={`transition-colors hover:bg-indigo-50/30 ${
                      row.checked && row.target !== 'skip' ? 'bg-indigo-50/20' : ''
                    }`}
                  >
                    <td className="px-4 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={row.checked}
                        disabled={row.target === 'skip'}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setTableRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, checked } : r))
                          );
                        }}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                      />
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{row.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {row.row_count === null ? '-' : row.row_count.toLocaleString('id-ID')}
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        value={row.target}
                        onChange={(e) => {
                          const nextTarget = e.target.value as LegacyTargetTable;
                          setTableRows((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? {
                                    ...r,
                                    target: nextTarget,
                                    checked: nextTarget !== 'skip',
                                    adjustment_note: TARGET_NOTE_MAP.get(nextTarget) || '',
                                  }
                                : r
                            )
                          );
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                      >
                        {TARGET_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">
                      {row.adjustment_note || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {hasSiswaSelected && (
            <div className="space-y-4 border-t border-indigo-100 bg-indigo-50/40 px-4 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-indigo-700" />
                  <div>
                    <div className="text-xs font-semibold text-indigo-950">
                      Filter Penarikan Data Siswa (Opsional)
                    </div>
                    <div className="text-[11px] text-indigo-800/80">
                      Kosongkan pilihan jika ingin menarik seluruh jenjang dan angkatan siswa.
                    </div>
                  </div>
                </div>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterJenjang([]);
                      setFilterAngkatanList([]);
                      setFilterAngkatanMin('');
                      setFilterAngkatanMax('');
                    }}
                    className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50"
                  >
                    Reset Filter ({activeFilterCount})
                  </button>
                )}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                {/* Filter Jenjang */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Jenjang Pendidikan
                  </div>
                  {jenjangOptions.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {jenjangOptions.map((opt) => {
                        const checked = filterJenjang.includes(opt.key);
                        return (
                          <label
                            key={opt.key}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                              checked
                                ? 'border-indigo-500 bg-indigo-100/80 font-semibold text-indigo-900'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleFilterJenjang(opt.key)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <span>{opt.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Belum ada daftar jenjang. Semua jenjang akan ditarik.
                    </p>
                  )}
                </div>

                {/* Filter Angkatan */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Angkatan / Tahun Masuk
                  </div>
                  {dumpSiswaOptions.angkatan.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {dumpSiswaOptions.angkatan.map((yr) => {
                        const checked = filterAngkatanList.includes(yr);
                        return (
                          <label
                            key={yr}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-xs tabular-nums transition-colors ${
                              checked
                                ? 'border-teal-500 bg-teal-50 font-semibold text-teal-900'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleFilterAngkatan(yr)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                            />
                            <span>{yr}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      min={1990}
                      max={2100}
                      value={filterAngkatanMin}
                      onChange={(e) => setFilterAngkatanMin(e.target.value)}
                      placeholder="Dari tahun (mis. 2023)"
                      className="w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                    />
                    <span className="text-xs text-slate-400">s/d</span>
                    <input
                      type="number"
                      min={1990}
                      max={2100}
                      value={filterAngkatanMax}
                      onChange={(e) => setFilterAngkatanMax(e.target.value)}
                      placeholder="Sampai (mis. 2026)"
                      className="w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={filterRelated}
                  onChange={(e) => setFilterRelated(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Saring juga Mapping Kelas &amp; Pembayaran agar hanya untuk siswa yang lolos filter
              </label>
            </div>
          )}

          {hasPayOrKelasSelected && (
            <div className="space-y-3 border-t border-teal-100 bg-teal-50/40 px-4 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-teal-700" />
                  <div>
                    <div className="text-xs font-semibold text-teal-950">
                      Filter Tahun &amp; Validasi Siswa untuk Pembayaran / Mapping Kelas
                    </div>
                    <div className="text-[11px] text-teal-800/80">
                      Cegah transaksi yatim dan batasi penarikan tabel <code>stor</code> / pembayaran hanya pada tahun yang dibutuhkan.
                    </div>
                  </div>
                </div>
                {(filterTahunAjaran.length > 0 || filterPayYears.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterTahunAjaran([]);
                      setFilterPayYears([]);
                    }}
                    className="rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-50"
                  >
                    Reset Tahun ({filterTahunAjaran.length + filterPayYears.length})
                  </button>
                )}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={onlyExistingSiswa}
                  onChange={(e) => setOnlyExistingSiswa(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                Hanya impor pembayaran &amp; mapping kelas milik siswa yang ada di database / lolos filter siswa
              </label>

              <div className="grid gap-4 md:grid-cols-2">
                {dumpSiswaOptions.tahun_ajaran.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      Tahun Ajaran (Opsional)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {dumpSiswaOptions.tahun_ajaran.map((ta) => {
                        const checked = filterTahunAjaran.includes(ta);
                        return (
                          <label
                            key={ta}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs transition-colors ${
                              checked
                                ? 'border-teal-600 bg-teal-100/80 font-semibold text-teal-950'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleFilterTa(ta)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600"
                            />
                            <span>{ta}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {dumpSiswaOptions.pembayaran_years.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      Tahun Transaksi / tglupdate (Opsional)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {dumpSiswaOptions.pembayaran_years.map((yr) => {
                        const checked = filterPayYears.includes(yr);
                        return (
                          <label
                            key={yr}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs tabular-nums transition-colors ${
                              checked
                                ? 'border-indigo-500 bg-indigo-100/80 font-semibold text-indigo-950'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleFilterPayYear(yr)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                            />
                            <span>{yr}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="space-y-0.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={enqueueCloud}
                  onChange={(e) => setEnqueueCloud(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Masukkan hasil migrasi ke antrean sinkronisasi cloud aaPanel
              </label>
              <p className="pl-6 text-[11px] text-slate-500">
                Untuk migrasi awal ribuan baris, disarankan <strong>tidak dicentang</strong> lalu gunakan{' '}
                <strong>Backup Penuh ke Cloud</strong> agar <code>sync_queue.sqlite</code> tetap ringan.
              </p>
            </div>

            <button
              type="button"
              disabled={importing || selectedMappings.length === 0}
              onClick={() => void handleExecuteImport()}
              className="ks-btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
              {importing
                ? 'Menarik & Menyesuaikan...'
                : `Tarik & Sesuaikan (${selectedMappings.length} Tabel)`}
            </button>
          </div>
        </div>
      )}

      {/* Result Summary */}
      {result && (
        <div className="ks-card ks-page-enter space-y-4 p-5">
          <div className="flex items-start gap-3">
            {result.total_read > 0 && result.total_inserted === 0 && result.total_updated === 0 ? (
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            )}
            <div>
              <div className="text-sm font-bold text-slate-900">
                {result.total_read > 0 && result.total_inserted === 0 && result.total_updated === 0
                  ? 'Tidak Ada Baris yang Lolos Filter / Struktur'
                  : 'Penarikan & Penyesuaian Data Selesai'}
              </div>
              <p className="mt-0.5 text-xs text-slate-600">
                Total dibaca <strong className="tabular-nums">{result.total_read}</strong> baris ·{' '}
                <strong className="text-emerald-700 tabular-nums">{result.total_inserted} baru</strong> ·{' '}
                <strong className="text-indigo-700 tabular-nums">{result.total_updated} diperbarui</strong> ·{' '}
                <strong className="text-slate-600 tabular-nums">{result.total_skipped} dilewati</strong>.
                {mode === 'phpmyadmin' && ' Password phpMyAdmin telah dikosongkan dari memori.'}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                <tr>
                  <th className="px-3.5 py-2">Tabel Sumber</th>
                  <th className="px-3.5 py-2">Target Baru</th>
                  <th className="px-3.5 py-2 text-right">Baru</th>
                  <th className="px-3.5 py-2 text-right">Perbarui</th>
                  <th className="px-3.5 py-2 text-right">Lewat</th>
                  <th className="px-3.5 py-2">Catatan Penyesuaian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.tables.map((t) => (
                  <tr key={t.source_table}>
                    <td className="px-3.5 py-2 font-mono font-semibold text-slate-800">{t.source_table}</td>
                    <td className="px-3.5 py-2 text-slate-700">{TARGET_LABEL_MAP.get(t.target) || t.target}</td>
                    <td className="px-3.5 py-2 text-right font-mono tabular-nums text-emerald-700">{t.inserted}</td>
                    <td className="px-3.5 py-2 text-right font-mono tabular-nums text-indigo-700">{t.updated}</td>
                    <td className="px-3.5 py-2 text-right font-mono tabular-nums text-slate-500">{t.skipped}</td>
                    <td className="px-3.5 py-2 text-[11px] text-slate-600">
                      {t.adjustments.length > 0 ? t.adjustments.join('; ') : 'Struktur cocok langsung'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {result.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
              {result.warnings.join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* Minimizable/closable Migration Progress Overlay Modal */}
      {importing &&
        modalView === 'open' &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="no-print ks-backdrop-enter fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="migration-modal-title"
            onClick={() => setModalView('closed')}
          >
            <div
              className="ks-modal-enter w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="border-b border-slate-100 bg-indigo-50/70 px-5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
                      <Loader2 className="h-5 w-5 animate-spin" />
                    </div>
                    <div className="min-w-0">
                      <h3 id="migration-modal-title" className="text-sm font-bold text-slate-900">
                        Proses Migrasi Sedang Berjalan
                      </h3>
                      <p className="text-xs text-slate-600">
                        {(progress?.source || mode) === 'phpmyadmin'
                          ? 'Menarik & menyesuaikan data langsung dari phpMyAdmin'
                          : 'Membaca & menyesuaikan data dari file dump'}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setModalView('minimized')}
                      title="Minimize ke kartu kecil di pojok kanan bawah"
                      aria-label="Minimize jendela migrasi"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-indigo-200/70 hover:text-slate-800"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalView('closed')}
                      title="Tutup jendela (proses tetap berjalan)"
                      aria-label="Tutup jendela migrasi"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-indigo-200/70 hover:text-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-4 p-5">
                {/* Warning Alert */}
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-950">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <div className="font-bold">Jangan tutup browser atau matikan komputer!</div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900/90">
                      Anda boleh menutup atau me-minimize jendela ini — proses migrasi tetap berjalan aman di latar
                      belakang sampai selesai. Jangan refresh halaman atau menutup tab browser.
                    </p>
                  </div>
                </div>

                {/* Progress Bar & Stats */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-slate-700">
                      {progress?.message || 'Menyiapkan proses migrasi...'}
                    </span>
                    <span className="shrink-0 font-mono font-bold tabular-nums text-indigo-700">
                      {progress && progress.percent > 0 ? `${progress.percent}%` : '...'}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                    {progress && progress.percent > 0 && progress.phase !== 'connecting' && progress.phase !== 'downloading' ? (
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500 transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                      />
                    ) : (
                      <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500" />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="tabular-nums">
                      {typeof progress?.total_rows === 'number' && progress.total_rows > 0 ? (
                        <>
                          Baris:{' '}
                          <strong className="text-slate-800">
                            {(progress.done_rows ?? 0).toLocaleString('id-ID')} /{' '}
                            {progress.total_rows.toLocaleString('id-ID')}
                          </strong>
                          {' · '}
                        </>
                      ) : null}
                      Tabel:{' '}
                      <strong className="text-slate-800">
                        {progress?.done_tables ?? 0} / {progress?.total_tables || selectedMappings.length}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-2 font-mono tabular-nums">
                      {progress?.eta_seconds != null && (
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-indigo-700">
                          {formatEta(progress.eta_seconds)}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatElapsed(elapsedSec)}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Table Checklist */}
                <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                  {(progress?.tables && progress.tables.length > 0
                    ? progress.tables
                    : selectedMappings.map((r) => ({
                        name: r.name,
                        target: r.target,
                        status: 'pending' as const,
                        rows: r.row_count ?? undefined,
                      }))
                  ).map((tbl) => (
                    <div
                      key={tbl.name}
                      className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
                        tbl.status === 'active'
                          ? 'bg-indigo-100/80 font-semibold text-indigo-950'
                          : tbl.status === 'done'
                            ? 'bg-white text-slate-700'
                            : 'text-slate-500'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {tbl.status === 'done' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        ) : tbl.status === 'active' ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600" />
                        ) : (
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-slate-300 bg-white" />
                        )}
                        <span className="truncate font-mono">{tbl.name}</span>
                        <span className="hidden truncate text-[10px] text-slate-400 sm:inline">
                          → {TARGET_LABEL_MAP.get(tbl.target) || tbl.target}
                        </span>
                      </div>
                      <span className="shrink-0 text-[10px] font-medium tabular-nums">
                        {tbl.status === 'done'
                          ? 'Selesai'
                          : tbl.status === 'active'
                            ? 'Diproses...'
                            : typeof tbl.rows === 'number'
                              ? `${tbl.rows.toLocaleString('id-ID')} baris`
                              : 'Menunggu'}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="border-t border-slate-100 pt-3">
                  <span className="text-[11px] text-slate-500">
                    Menutup atau me-minimize jendela tidak membatalkan migrasi.
                  </span>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Floating minimized Migration progress widget */}
      {importing &&
        modalView === 'minimized' &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="no-print fixed right-4 bottom-4 z-[60] w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-indigo-300 bg-white shadow-xl"
            role="status"
            aria-live="polite"
          >
            <div className="space-y-2.5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900">
                      Migrasi Data Berjalan
                    </div>
                    <div className="truncate text-[10px] text-slate-500">
                      {progress?.message || progress?.current_table || 'Menyiapkan proses...'}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setModalView('open')}
                    title="Perbesar jendela migrasi"
                    aria-label="Perbesar jendela migrasi"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 transition-colors hover:bg-indigo-100"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalView('closed')}
                    title="Tutup kartu progres (proses tetap berjalan)"
                    aria-label="Tutup kartu progres migrasi"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  {progress && progress.percent > 0 && progress.phase !== 'connecting' && progress.phase !== 'downloading' ? (
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500 transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(4, progress.percent))}%` }}
                    />
                  ) : (
                    <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500" />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 tabular-nums">
                  <span>
                    {typeof progress?.total_rows === 'number' && progress.total_rows > 0
                      ? `${(progress.done_rows ?? 0).toLocaleString('id-ID')}/${progress.total_rows.toLocaleString('id-ID')} (${progress.percent}%)`
                      : `Tabel ${progress?.done_tables ?? 0}/${progress?.total_tables || selectedMappings.length} (${progress?.percent ?? 0}%)`}
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    {progress?.eta_seconds != null && (
                      <span className="font-sans font-medium text-indigo-700">
                        {formatEta(progress.eta_seconds)}
                      </span>
                    )}
                    <span>{formatElapsed(elapsedSec)}</span>
                  </span>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
