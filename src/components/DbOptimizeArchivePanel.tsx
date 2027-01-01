import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  Database,
  Eye,
  HardDrive,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { confirmDialog, notifyError, notifySuccess } from '../lib/alerts';
import { apiFetch, formatRupiah, formatTanggal, formatWaktu } from '../lib/api';
import type { DbStats, Pembayaran } from '../types';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface ArchivePreviewData {
  id_tahun: string;
  label: string;
  archived_at: string;
  pembayaran_count: number;
  kelas_siswa_count: number;
  total_nominal: number;
  sample_pembayaran: Pembayaran[];
}

interface DbOptimizeArchivePanelProps {
  onChanged?: () => void;
}

export function DbOptimizeArchivePanel({ onChanged }: DbOptimizeArchivePanelProps) {
  const [stats, setStats] = useState<DbStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [preview, setPreview] = useState<ArchivePreviewData | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<DbStats>('/api/system/db-stats');
      setStats(data);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat statistik database.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleVacuum = async () => {
    const ok = await confirmDialog({
      title: 'Optimasi Database SQLite?',
      text: 'Proses VACUUM akan merapikan dan mengecilkan ukuran fisik file kassekolah.sqlite & sync_queue.sqlite tanpa menghapus data aktif.',
      confirmText: 'Ya, Optimasi',
    });
    if (!ok) return;
    setBusyKey('vacuum');
    setMsg(null);
    try {
      const res = await apiFetch<{
        main: { before_bytes: number; after_bytes: number; saved_bytes: number };
        queue: { before_bytes: number; after_bytes: number; saved_bytes: number };
      }>('/api/system/vacuum', { method: 'POST' });
      const totalSaved = res.main.saved_bytes + res.queue.saved_bytes;
      const text = `Optimasi selesai. Utama: ${formatBytes(res.main.before_bytes)} → ${formatBytes(res.main.after_bytes)}, Antrian: ${formatBytes(res.queue.before_bytes)} → ${formatBytes(res.queue.after_bytes)}${totalSaved > 0 ? ` (hemat ${formatBytes(totalSaved)})` : ' (sudah optimal)'}.`;
      setMsg({ type: 'ok', text });
      notifySuccess('Database berhasil dioptimasi', totalSaved > 0 ? `Hemat ${formatBytes(totalSaved)}` : 'Sudah optimal');
      await loadStats();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengoptimasi database.';
      setMsg({ type: 'err', text });
      notifyError('Optimasi gagal', text);
    } finally {
      setBusyKey(null);
    }
  };

  const handleArchiveTa = async (idTahun: string, label: string, payCount: number, ksCount: number) => {
    const ok = await confirmDialog({
      title: `Arsipkan TA ${label}?`,
      text: `${payCount} pembayaran & ${ksCount} riwayat kelas untuk TA ${idTahun} akan dipindahkan ke file arsip terpisah (archive_${idTahun}.sqlite) dan ruang DB utama dirampingkan otomatis. Arsip tetap bisa dilihat & dipulihkan kapan saja.`,
      confirmText: 'Ya, Arsipkan',
    });
    if (!ok) return;
    setBusyKey(`arch-${idTahun}`);
    setMsg(null);
    try {
      const res = await apiFetch<{
        archived_pembayaran: number;
        archived_kelas_siswa: number;
        archive_size_bytes: number;
        vacuum?: { saved_bytes: number } | null;
      }>('/api/system/archive', {
        method: 'POST',
        body: JSON.stringify({ id_tahun: idTahun, run_vacuum: true }),
      });
      const text = `TA ${label} (${idTahun}) diarsipkan: ${res.archived_pembayaran} pembayaran & ${res.archived_kelas_siswa} riwayat kelas dipindahkan ke file arsip (${formatBytes(res.archive_size_bytes)}).`;
      setMsg({ type: 'ok', text });
      notifySuccess('Arsip tahun ajaran selesai', text);
      await loadStats();
      onChanged?.();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal mengarsipkan tahun ajaran.';
      setMsg({ type: 'err', text });
      notifyError('Arsip gagal', text);
    } finally {
      setBusyKey(null);
    }
  };

  const handlePreviewArchive = async (idTahun: string) => {
    setBusyKey(`prev-${idTahun}`);
    try {
      const data = await apiFetch<ArchivePreviewData>(
        `/api/system/archive/${encodeURIComponent(idTahun)}/preview`
      );
      setPreview(data);
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal membaca isi arsip.';
      notifyError('Gagal membuka arsip', text);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestoreArchive = async (idTahun: string, label: string) => {
    const ok = await confirmDialog({
      title: `Pulihkan Arsip TA ${label}?`,
      text: `Data pembayaran & riwayat kelas dari file archive_${idTahun}.sqlite akan dikembalikan ke database aktif.`,
      confirmText: 'Ya, Pulihkan',
    });
    if (!ok) return;
    setBusyKey(`rest-${idTahun}`);
    setMsg(null);
    try {
      const res = await apiFetch<{
        restored_pembayaran: number;
        restored_kelas_siswa: number;
      }>('/api/system/archive/restore', {
        method: 'POST',
        body: JSON.stringify({ id_tahun: idTahun }),
      });
      const text = `Arsip TA ${label} dipulihkan: ${res.restored_pembayaran} pembayaran & ${res.restored_kelas_siswa} riwayat kelas kembali ke database aktif.`;
      setMsg({ type: 'ok', text });
      notifySuccess('Arsip berhasil dipulihkan', text);
      await loadStats();
      onChanged?.();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal memulihkan arsip.';
      setMsg({ type: 'err', text });
      notifyError('Pemulihan gagal', text);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="ks-page-enter space-y-5">
      {msg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            msg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Database Size & VACUUM Card */}
      <div className="ks-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Database className="h-4 w-4 text-indigo-700" />
              Ukuran & Optimasi Database SQLite
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Penyimpanan sudah menggunakan penulisan <strong>incremental</strong> (hanya baris yang berubah yang ditulis ke SQLite). Jalankan VACUUM berkala setelah menghapus atau mengarsipkan data.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading || busyKey !== null}
              onClick={() => void loadStats()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Segarkan
            </button>
            <button
              type="button"
              disabled={loading || busyKey !== null}
              onClick={() => void handleVacuum()}
              className="ks-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {busyKey === 'vacuum' ? 'Mengoptimasi...' : 'Optimasi Database (VACUUM)'}
            </button>
          </div>
        </div>

        {stats ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <HardDrive className="h-3.5 w-3.5 text-indigo-600" />
                  Database Utama
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {formatBytes(stats.file_size_bytes)}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-slate-500" title={stats.db_path}>
                  kassekolah.sqlite
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-medium text-slate-500">Database Antrian Sync</div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {formatBytes(stats.queue_db_size_bytes)}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">sync_queue.sqlite</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-medium text-slate-500">Total File Arsip</div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {formatBytes(stats.archive_total_bytes)}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  {stats.archives.length} file arsip TA
                </div>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                <div className="text-[11px] font-medium text-amber-800">Ruang Kosong (Freelist)</div>
                <div className="mt-1 font-mono text-lg font-bold text-amber-900 tabular-nums">
                  {formatBytes(stats.reclaimable_bytes)}
                </div>
                <div className="mt-0.5 text-[10px] text-amber-700">
                  {stats.freelist_count} halaman bisa dirampingkan
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-600">
              <span className="rounded-md bg-slate-100 px-2.5 py-1">
                Siswa: <strong className="font-mono text-slate-900">{stats.counts.siswa}</strong>
              </span>
              <span className="rounded-md bg-slate-100 px-2.5 py-1">
                Master Kelas: <strong className="font-mono text-slate-900">{stats.counts.kelas}</strong>
              </span>
              <span className="rounded-md bg-slate-100 px-2.5 py-1">
                Riwayat Kelas: <strong className="font-mono text-slate-900">{stats.counts.kelas_siswa}</strong>
              </span>
              <span className="rounded-md bg-slate-100 px-2.5 py-1">
                Pembayaran: <strong className="font-mono text-slate-900">{stats.counts.pembayaran}</strong>
              </span>
              <span className="rounded-md bg-slate-100 px-2.5 py-1">
                Kas Masuk: <strong className="font-mono text-slate-900">{stats.counts.pemasukan}</strong>
              </span>
              <span className="rounded-md bg-slate-100 px-2.5 py-1">
                Kas Keluar: <strong className="font-mono text-slate-900">{stats.counts.pengeluaran}</strong>
              </span>
              <span className="rounded-md bg-slate-100 px-2.5 py-1">
                Audit Log: <strong className="font-mono text-slate-900">{stats.counts.audit_logs}</strong>
              </span>
            </div>
          </>
        ) : (
          <div className="py-6 text-center text-xs text-slate-500">Memuat statistik database...</div>
        )}
      </div>

      {/* Archive per Tahun Ajaran */}
      <div className="ks-card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Archive className="h-4 w-4 text-teal-700" />
            Arsip Tahun Ajaran Lama
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Pindahkan data pembayaran & riwayat kelas tahun ajaran lama (non-aktif) ke file arsip SQLite terpisah agar database kasir tetap ringan dan cepat.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Kode TA</th>
                <th className="px-4 py-2.5">Label</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Pembayaran</th>
                <th className="px-4 py-2.5 text-right">Riwayat Kelas</th>
                <th className="px-4 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!stats || stats.tahun_ajaran_summary.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    Belum ada data tahun ajaran.
                  </td>
                </tr>
              ) : (
                stats.tahun_ajaran_summary.map((t) => {
                  const hasRows = t.pembayaran_count > 0 || t.kelas_siswa_count > 0;
                  return (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">{t.id}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{t.label}</td>
                      <td className="px-4 py-2.5">
                        {t.is_active ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
                            Aktif
                          </span>
                        ) : (
                          <span className="text-slate-500">Tutup / Lama</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {t.pembayaran_count}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {t.kelas_siswa_count}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {t.is_active ? (
                          <span className="text-[11px] text-slate-400">Tidak bisa diarsipkan</span>
                        ) : !hasRows ? (
                          <span className="text-[11px] text-slate-400">Kosong / sudah diarsipkan</span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleArchiveTa(t.id, t.label, t.pembayaran_count, t.kelas_siswa_count)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-[11px] font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:opacity-50"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            {busyKey === `arch-${t.id}` ? 'Mengarsipkan...' : 'Arsipkan TA'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stored Archive Files */}
      <div className="ks-card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-bold text-slate-900">Daftar File Arsip Tersimpan</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Lokasi: <span className="font-mono text-slate-700">{stats?.archive_dir || 'data/archives'}</span>
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
              <tr>
                <th className="px-4 py-2.5">File Arsip</th>
                <th className="px-4 py-2.5">Tahun Ajaran</th>
                <th className="px-4 py-2.5 text-right">Pembayaran</th>
                <th className="px-4 py-2.5 text-right">Riwayat Kelas</th>
                <th className="px-4 py-2.5 text-right">Ukuran</th>
                <th className="px-4 py-2.5">Diarsipkan</th>
                <th className="px-4 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!stats || stats.archives.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    Belum ada file arsip tahun ajaran yang tersimpan.
                  </td>
                </tr>
              ) : (
                stats.archives.map((a) => (
                  <tr key={a.id_tahun} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-slate-800">{a.filename}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {a.label} <span className="font-mono text-slate-400">({a.id_tahun})</span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{a.pembayaran_count}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{a.kelas_siswa_count}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatBytes(a.size_bytes)}</td>
                    <td className="px-4 py-2.5 text-slate-500">{formatWaktu(a.archived_at)}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handlePreviewArchive(a.id_tahun)}
                        className="mr-1.5 inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Eye className="h-3 w-3" />
                        Lihat
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleRestoreArchive(a.id_tahun, a.label)}
                        className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50"
                      >
                        <ArchiveRestore className="h-3 w-3" />
                        Pulihkan
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Preview Modal */}
      {preview &&
        createPortal(
          <div
            className="ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-[2px]"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPreview(null);
            }}
          >
            <div className="ks-modal-enter my-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <div
                data-ks-brand="true"
                className="ks-modal-header flex items-center justify-between px-5 py-3.5"
              >
                <div>
                  <h3 className="ks-modal-header-title text-sm font-bold">
                    Pratinjau Arsip TA {preview.label} ({preview.id_tahun})
                  </h3>
                  <p className="ks-modal-header-subtitle text-xs">
                    {preview.pembayaran_count} pembayaran ({formatRupiah(preview.total_nominal)}) ·{' '}
                    {preview.kelas_siswa_count} riwayat kelas
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="ks-modal-header-btn rounded-lg p-1.5"
                  aria-label="Tutup"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="max-h-[60vh] overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Tanggal</th>
                      <th className="px-3 py-2">Struk</th>
                      <th className="px-3 py-2">NIS</th>
                      <th className="px-3 py-2">Kelas</th>
                      <th className="px-3 py-2">Jenis</th>
                      <th className="px-3 py-2 text-right">Nominal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.sample_pembayaran.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                          Tidak ada baris pembayaran dalam arsip ini.
                        </td>
                      </tr>
                    ) : (
                      preview.sample_pembayaran.map((p) => (
                        <tr key={p.id}>
                          <td className="px-3 py-1.5 tabular-nums text-slate-600">{formatTanggal(p.tanggal)}</td>
                          <td className="px-3 py-1.5 font-mono text-slate-700">{p.kode_transaksi}</td>
                          <td className="px-3 py-1.5 font-mono text-slate-700">{p.nis}</td>
                          <td className="px-3 py-1.5 text-slate-700">{p.ket_kelas}</td>
                          <td className="px-3 py-1.5 font-mono text-indigo-700">{p.jenis}</td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold">
                            {formatRupiah(p.nominal)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {preview.pembayaran_count > 100 && (
                <div className="border-t border-slate-100 px-5 py-2.5 text-[11px] text-slate-500">
                  Menampilkan 100 transaksi terbaru dari {preview.pembayaran_count} transaksi tersimpan.
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
