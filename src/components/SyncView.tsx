import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { confirmDialog, notifyError, notifySuccess } from '../lib/alerts';
import { IS_PROD, apiDownload, apiFetch, formatEta, formatWaktu } from '../lib/api';
import { INTERVAL_LABELS, type IntervalMode, type SyncStatus } from '../types';

interface SyncViewProps {
  canConfigure: boolean;
  onStatusChange: (status: SyncStatus) => void;
  onOpenSyncModal?: () => void;
}

export function SyncView({ canConfigure, onStatusChange, onOpenSyncModal }: SyncViewProps) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [endpointUrl, setEndpointUrl] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [generatedTokenHint, setGeneratedTokenHint] = useState(false);
  const [intervalMode, setIntervalMode] = useState<IntervalMode>('15m');
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [offlineSim, setOfflineSim] = useState(false);
  const [busy, setBusy] = useState(false);
  const [initializedForm, setInitializedForm] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const fetchStatusSilent = useCallback(async (syncFormFields = false) => {
    try {
      const res = await apiFetch<SyncStatus>('/api/sync/status');
      setStatus(res);
      if (syncFormFields) {
        setEndpointUrl(res.endpoint_url);
        setIntervalMode(res.interval_mode);
        setAutoEnabled(res.auto_sync_enabled);
        setOfflineSim(res.offline_simulation);
        setInitializedForm(true);
      }
      onStatusChangeRef.current(res);
    } catch (err) {
      if (syncFormFields) {
        setMsg({ type: 'err', text: err instanceof Error ? err.message : 'Gagal memuat status sinkronisasi.' });
      }
    }
  }, []);

  useEffect(() => {
    void fetchStatusSilent(true);
  }, [fetchStatusSilent]);

  const isSyncingLive = Boolean(busy || status?.is_syncing);

  // Live polling: every 1s while syncing, every 5s while idle on SyncView
  useEffect(() => {
    const intervalMs = isSyncingLive ? 1000 : 5000;
    const handle = setInterval(() => {
      void fetchStatusSilent(!initializedForm);
    }, intervalMs);
    return () => clearInterval(handle);
  }, [isSyncingLive, initializedForm, fetchStatusSilent]);

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<SyncStatus>('/api/sync/config', {
        method: 'PUT',
        body: JSON.stringify({
          endpoint_url: endpointUrl,
          api_token: apiToken || undefined,
          interval_mode: intervalMode,
          auto_sync_enabled: autoEnabled,
          offline_simulation: offlineSim,
        }),
      });
      setStatus(res);
      setApiToken('');
      setShowToken(false);
      setGeneratedTokenHint(false);
      onStatusChange(res);
      setMsg({ type: 'ok', text: 'Pengaturan sinkronisasi berhasil disimpan.' });
      notifySuccess('Pengaturan sinkronisasi disimpan');
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.';
      setMsg({ type: 'err', text });
      notifyError('Gagal menyimpan pengaturan', text);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateToken = async () => {
    if (status?.has_token) {
      const ok = await confirmDialog({
        title: 'Buat Token Sinkronisasi Baru?',
        text: 'Jika disimpan, Anda juga harus memperbarui token yang sama di file config.php server aaPanel agar sinkronisasi tetap berjalan.',
        confirmText: 'Ya, Generate Token',
        cancelText: 'Batal',
      });
      if (!ok) return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; token: string }>('/api/sync/generate-token', {
        method: 'POST',
      });
      setApiToken(res.token);
      setShowToken(true);
      setGeneratedTokenHint(true);
      setMsg({
        type: 'ok',
        text: 'Token baru dibuat. Salin token ini ke config.php server aaPanel, lalu klik Simpan Pengaturan.',
      });
      notifySuccess('Token dibuat', 'Salin ke config.php aaPanel lalu klik Simpan Pengaturan.');
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Gagal membuat token sinkronisasi.';
      setMsg({ type: 'err', text });
      notifyError('Gagal membuat token', text);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyToken = async () => {
    if (!apiToken) return;
    try {
      await navigator.clipboard.writeText(apiToken);
      notifySuccess('Token disalin ke clipboard');
    } catch {
      notifyError('Gagal menyalin otomatis', 'Blok teks token lalu tekan Ctrl+C.');
    }
  };

  const runAction = async (path: string, body?: object, confirmText?: string) => {
    if (confirmText) {
      const ok = await confirmDialog({
        title: 'Konfirmasi Sinkronisasi',
        text: confirmText,
        confirmText: 'Ya, Jalankan',
      });
      if (!ok) return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string; status: SyncStatus }>(path, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      setStatus(res.status);
      onStatusChange(res.status);
      setMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
      if (res.ok) notifySuccess('Sinkronisasi berhasil', res.message);
      else notifyError('Sinkronisasi gagal', res.message);
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Operasi gagal.';
      setMsg({ type: 'err', text });
      notifyError('Operasi gagal', text);
    } finally {
      setBusy(false);
      void fetchStatusSilent(false);
    }
  };

  const bundleFiles = [
    { file: 'api_sync.php', label: 'api_sync.php', desc: 'Endpoint PHP penerima push/pull/restore' },
    { file: 'config.example.php', label: 'config.example.php', desc: 'Template kredensial MySQL & token' },
    { file: 'schema_mysql.sql', label: 'schema_mysql.sql', desc: 'Struktur tabel MySQL untuk aaPanel' },
    { file: 'README_AAPANEL.md', label: 'README_AAPANEL.md', desc: 'Panduan instalasi localhost & aaPanel' },
  ];

  const canPauseMode = status?.sync_mode === 'push' || status?.sync_mode === 'snapshot';
  const isPaused = Boolean(status?.is_paused);
  const [pauseBusy, setPauseBusy] = useState(false);

  const handleTogglePause = async () => {
    setPauseBusy(true);
    try {
      const endpoint = isPaused ? '/api/sync/resume' : '/api/sync/pause';
      const res = await apiFetch<{ ok: boolean; message: string; status: SyncStatus }>(endpoint, {
        method: 'POST',
      });
      setStatus(res.status);
      onStatusChange(res.status);
      if (res.ok) notifySuccess(isPaused ? 'Sinkronisasi dilanjutkan' : 'Sinkronisasi dijeda');
      else notifyError(res.message);
    } catch (err) {
      notifyError('Gagal mengubah status jeda', err instanceof Error ? err.message : undefined);
    } finally {
      setPauseBusy(false);
    }
  };

  const progressDone = status?.progress_done ?? 0;
  const progressTotal = status?.progress_total ?? 0;
  const progressPct = progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0;
  const etaText = isPaused ? 'Dijeda' : formatEta(status?.eta_seconds);
  const syncModeLabel =
    status?.sync_mode === 'snapshot'
      ? 'Backup penuh ke cloud'
      : status?.sync_mode === 'pull'
        ? 'Menarik pembaruan'
        : status?.sync_mode === 'restore'
          ? 'Memulihkan data dari cloud'
          : 'Mengirim antrean sinkronisasi';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Sinkronisasi Cloud & Backup
          </h1>
          {!IS_PROD && (
            <p className="mt-0.5 text-sm text-slate-500">
              Transaksi disimpan lokal terlebih dahulu, lalu disinkronkan di latar belakang saat online. Mendukung restore saat pindah komputer.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void apiDownload('/api/sync/backup-local', `backup-kassekolah-${new Date().toISOString().slice(0, 10)}.json`)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          <HardDrive className="h-3.5 w-3.5" />
          Unduh Backup JSON Lokal
        </button>
      </div>

      {/* Status strip */}
      {status && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-medium text-slate-500">Status Koneksi</div>
            <div className="mt-2 flex items-center gap-2 text-base font-bold text-slate-900">
              {isSyncingLive ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  <span className="text-indigo-700">Menyinkronkan...</span>
                </>
              ) : status.offline_simulation || status.last_status === 'offline' ? (
                <>
                  <WifiOff className="h-4 w-4 text-amber-600" />
                  <span className="text-amber-700">Offline</span>
                </>
              ) : (
                <>
                  <Wifi className="h-4 w-4 text-emerald-600" />
                  <span className="text-emerald-700">Online</span>
                </>
              )}
            </div>
            <div className="mt-1 text-xs text-slate-500">ID Perangkat: {status.device_id}</div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-medium text-slate-500">Antrean Menunggu</div>
            <div className="mt-2 flex items-center gap-2 font-mono text-2xl font-bold text-amber-700 tabular-nums">
              {status.pending_count}
              {isSyncingLive && <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              Gagal: {status.failed_count} · Terkirim: {status.synced_count}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-medium text-slate-500">Backup Terakhir (Push)</div>
            <div className="mt-2 text-sm font-semibold text-slate-900 tabular-nums">
              {formatWaktu(status.last_sync_at)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Jadwal: {status.auto_sync_enabled ? INTERVAL_LABELS[status.interval_mode] : 'Nonaktif'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-medium text-slate-500">Restore / Tarik Terakhir</div>
            <div className="mt-2 text-sm font-semibold text-slate-900 tabular-nums">
              {formatWaktu(status.last_pull_at)}
            </div>
            <div className="mt-1 truncate text-xs text-slate-500">{status.last_message}</div>
          </div>
        </div>
      )}

      {/* Live Progress Bar */}
      {isSyncingLive && (
        <div
          className={`ks-page-enter rounded-xl border p-4 ${
            isPaused ? 'border-amber-300 bg-amber-50/80' : 'border-indigo-200 bg-indigo-50/70'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
            <div className={`flex items-center gap-2 ${isPaused ? 'text-amber-900' : 'text-indigo-900'}`}>
              {isPaused ? (
                <Pause className="h-4 w-4 text-amber-600" />
              ) : (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              )}
              <span>{status?.progress_message || `${syncModeLabel}...`}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {progressTotal > 0 && (
                <span className={`font-mono tabular-nums ${isPaused ? 'text-amber-800' : 'text-indigo-700'}`}>
                  {progressDone.toLocaleString('id-ID')} / {progressTotal.toLocaleString('id-ID')} ({progressPct}%)
                </span>
              )}
              {etaText && (
                <span className="rounded-md bg-white/80 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200">
                  {etaText}
                </span>
              )}
              {canPauseMode && (
                <button
                  type="button"
                  disabled={pauseBusy}
                  onClick={() => void handleTogglePause()}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
                    isPaused
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                      : 'border border-amber-400 bg-white text-amber-900 hover:bg-amber-100'
                  }`}
                >
                  {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                  {isPaused ? 'Lanjutkan' : 'Jeda'}
                </button>
              )}
              {onOpenSyncModal && (
                <button
                  type="button"
                  onClick={onOpenSyncModal}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
                >
                  <Maximize2 className="h-3 w-3" />
                  Tampilkan Jendela
                </button>
              )}
            </div>
          </div>
          <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-indigo-100">
            {progressTotal > 0 ? (
              <div
                className={`h-full rounded-full transition-all duration-300 ease-out ${
                  isPaused ? 'bg-amber-500' : 'bg-gradient-to-r from-indigo-600 to-teal-500'
                }`}
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            ) : (
              <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500" />
            )}
          </div>
          {!isPaused && (
            <p className="mt-2 text-[11px] text-indigo-900/80">
              Jangan tutup browser atau matikan komputer sampai sinkronisasi selesai.
            </p>
          )}
        </div>
      )}

      {msg && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            msg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {msg.text}
        </div>
      )}

      {status && status.pending_count + status.failed_count >= 2000 && canConfigure && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <div className="font-semibold">
            Antrean sinkronisasi sangat besar ({(status.pending_count + status.failed_count).toLocaleString('id-ID')} baris)
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900">
            Untuk hasil lebih cepat dan langsung mengecilkan ukuran <code>sync_queue.sqlite</code>, disarankan klik{' '}
            <strong>Backup Penuh ke Cloud</strong> (membaca langsung dari database utama <code>kassekolah.sqlite</code> lalu
            merapikan &amp; <code>VACUUM</code> file antrean secara otomatis setelah selesai).
          </p>
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={isSyncingLive}
          onClick={() => void runAction('/api/sync/push')}
          className="ks-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isSyncingLive ? 'animate-spin' : ''}`} />
          Sync Antrean Sekarang
        </button>
        {canConfigure && (
          <>
            <button
              type="button"
              disabled={isSyncingLive}
              onClick={() =>
                void runAction(
                  '/api/sync/snapshot',
                  undefined,
                  'Kirim seluruh data lokal saat ini ke server aaPanel sebagai backup penuh?'
                )
              }
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              Backup Penuh ke Cloud
            </button>
            <button
              type="button"
              disabled={isSyncingLive}
              onClick={() => void runAction('/api/sync/pull', { mode: 'pull' })}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <CloudDownload className="h-3.5 w-3.5" />
              Tarik Pembaruan
            </button>
            <button
              type="button"
              disabled={isSyncingLive}
              onClick={() =>
                void runAction(
                  '/api/sync/pull',
                  { mode: 'restore' },
                  'Restore seluruh data dari server aaPanel ke komputer ini? Data dengan timestamp lebih baru akan diperbarui.'
                )
              }
              className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              <CloudDownload className="h-3.5 w-3.5" />
              Restore dari Cloud (Ganti PC)
            </button>
          </>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Config Form */}
        {canConfigure && (
          <form
            onSubmit={handleSaveConfig}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Konfigurasi Endpoint PHP</h2>
              {!IS_PROD && (
                <p className="text-xs text-slate-500">
                  Arahkan ke `api_sync.php` di server aaPanel (HTTPS) atau localhost PHP untuk uji coba.
                </p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">URL Endpoint PHP</label>
              <input
                type="url"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://sync.sekolahanda.sch.id/api_sync.php"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
              />
            </div>

            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700">
                  Token API {status?.has_token ? '(Sudah tersimpan)' : ''}
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGenerateToken()}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 disabled:opacity-50"
                >
                  <KeyRound className="h-3 w-3" />
                  Generate Token
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={apiToken}
                  onChange={(e) => {
                    setApiToken(e.target.value);
                    setGeneratedTokenHint(false);
                  }}
                  placeholder={status?.has_token ? '••••••••••••••' : 'Masukkan atau generate token API'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  title={showToken ? 'Sembunyikan token' : 'Tampilkan token'}
                  aria-label={showToken ? 'Sembunyikan token' : 'Tampilkan token'}
                  className="shrink-0 rounded-lg border border-slate-300 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-50"
                >
                  {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
                {apiToken && (
                  <button
                    type="button"
                    onClick={() => void handleCopyToken()}
                    title="Salin token"
                    aria-label="Salin token"
                    className="shrink-0 rounded-lg border border-slate-300 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {generatedTokenHint && (
                <p className="mt-1 text-[11px] text-amber-700">
                  Klik <strong>Salin</strong> untuk menempel token ini ke <code>config.php</code> di server aaPanel, lalu klik <strong>Simpan Pengaturan</strong>.
                </p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Frekuensi Sinkronisasi Latar Belakang
              </label>
              <select
                value={intervalMode}
                onChange={(e) => setIntervalMode(e.target.value as IntervalMode)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {(Object.keys(INTERVAL_LABELS) as IntervalMode[]).map((k) => (
                  <option key={k} value={k}>
                    {INTERVAL_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={autoEnabled}
                onChange={(e) => setAutoEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-blue-700"
              />
              Aktifkan sinkronisasi otomatis di latar belakang saat online
            </label>

            {!IS_PROD && (
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900">
                <input
                  type="checkbox"
                  checked={offlineSim}
                  onChange={(e) => setOfflineSim(e.target.checked)}
                  className="h-4 w-4 rounded border-amber-400 accent-amber-600"
                />
                Mode Offline (Simulasi) — tahan semua transaksi di antrean lokal untuk pengujian
              </label>
            )}

            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Simpan Pengaturan
            </button>
          </form>
        )}

        {/* Download PHP Bundle */}
        <div className={`rounded-xl border border-slate-200 bg-white p-5 ${canConfigure ? 'lg:col-span-6' : 'lg:col-span-12'}`}>
          <h2 className="text-sm font-semibold text-slate-900">Paket Backend PHP Siap Pasang</h2>
          {!IS_PROD && (
            <p className="mt-0.5 text-xs text-slate-500">
              Unduh file berikut untuk dipasang di localhost (XAMPP/Laragon/PHP CLI) atau server aaPanel.
            </p>
          )}
          <div className="mt-4 divide-y divide-slate-100">
            {bundleFiles.map((f) => (
              <div key={f.file} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-slate-900">{f.label}</div>
                  {!IS_PROD && <div className="text-xs text-slate-500">{f.desc}</div>}
                </div>
                {canConfigure && (
                  <button
                    type="button"
                    onClick={() => void apiDownload(`/api/sync/bundle/${f.file}`, f.file)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Unduh
                  </button>
                )}
              </div>
            ))}
          </div>
          {!IS_PROD && (
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
              <strong>Installer Windows (Mode Browser):</strong> Konfigurasi installer Inno Setup tersedia di folder{' '}
              <span className="font-mono">packaging/windows/</span>. Jalankan{' '}
              <span className="font-mono">build-windows.bat</span> di Windows untuk menghasilkan{' '}
              <span className="font-mono">KasSekolah-Setup-2.0.0.exe</span> (auto-start server & buka lewat browser).
            </div>
          )}
        </div>
      </div>

      {/* Queue History Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Antrean Sinkronisasi Terbaru</h2>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-600">
              SQLite
            </span>
            {isSyncingLive ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                <Loader2 className="h-3 w-3 animate-spin" />
                Live Update
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                Live
              </span>
            )}
            {status?.queue_db_path && (
              <span className="hidden max-w-[320px] truncate font-mono text-[10px] text-slate-400 sm:inline" title={status.queue_db_path}>
                {status.queue_db_path}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void fetchStatusSilent(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-xs transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
          >
            <RefreshCw className={`h-3 w-3 ${isSyncingLive ? 'animate-spin' : ''}`} />
            Segarkan
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Waktu</th>
                <th className="px-4 py-2.5">Entitas</th>
                <th className="px-4 py-2.5">Aksi</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!status || status.recent_queue.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Antrean sinkronisasi masih kosong.
                  </td>
                </tr>
              ) : (
                status.recent_queue.map((q) => {
                  const rowProcessing = isSyncingLive && q.status !== 'synced';
                  return (
                    <tr key={q.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-2 tabular-nums text-slate-600">
                        {formatWaktu(q.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-slate-800">
                        {q.entity_type} · {q.entity_id.slice(0, 12)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-slate-600">{q.operation}</td>
                      <td className="whitespace-nowrap px-4 py-2 font-semibold">
                        {rowProcessing ? (
                          <span className="inline-flex items-center gap-1.5 text-indigo-700">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Memproses...
                          </span>
                        ) : (
                          <span
                            className={
                              q.status === 'synced'
                                ? 'text-emerald-700'
                                : q.status === 'failed'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }
                          >
                            {q.status === 'synced' ? 'Terkirim' : q.status === 'failed' ? 'Gagal' : 'Menunggu'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-slate-500">
                        {q.last_error || (q.synced_at ? `Tersinkron ${formatWaktu(q.synced_at)}` : 'Siap dikirim saat online')}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
