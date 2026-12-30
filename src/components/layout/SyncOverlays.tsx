import { createPortal } from 'react-dom';
import { Loader2, Maximize2, Minus, Pause, Play, ShieldAlert, X } from 'lucide-react';
import { formatEta } from '../../lib/api';
import type { SyncStatus } from '../../types';
import type { SettingsTab } from '../SettingsView';
import type { PageId } from './AppSidebar';

export interface LegacyBgProgress {
  active: boolean;
  phase?: string;
  current_table?: string | null;
  done_rows?: number;
  total_rows?: number;
  done_tables?: number;
  total_tables?: number;
  percent: number;
  eta_seconds?: number | null;
  message?: string;
}

interface SyncOverlaysProps {
  canViewSync: boolean;
  isSuperAdmin: boolean;
  isActivelySyncing: boolean;
  isHeavySyncMode: boolean;
  isSyncPaused: boolean;
  canPauseSync: boolean;
  syncStatus: SyncStatus | null;
  syncModeLabel: string;
  syncEtaText: string;
  progressDone: number;
  progressTotal: number;
  progressPct: number;
  pendingTotal: number;
  heavySyncModalMode: 'open' | 'minimized' | 'closed';
  legacyBgProgress: LegacyBgProgress | null;
  legacyBgDismissed: boolean;
  activePage: PageId;
  settingsTab: SettingsTab;
  onChangeHeavySyncModalMode: (mode: 'open' | 'minimized' | 'closed') => void;
  onToggleSyncPause: () => void;
  onDismissLegacyBg: () => void;
  onOpenMigrasiSettings: () => void;
}

export function SyncOverlays({
  canViewSync,
  isSuperAdmin,
  isActivelySyncing,
  isHeavySyncMode,
  isSyncPaused,
  canPauseSync,
  syncStatus,
  syncModeLabel,
  syncEtaText,
  progressDone,
  progressTotal,
  progressPct,
  pendingTotal,
  heavySyncModalMode,
  legacyBgProgress,
  legacyBgDismissed,
  activePage,
  settingsTab,
  onChangeHeavySyncModalMode,
  onToggleSyncPause,
  onDismissLegacyBg,
  onOpenMigrasiSettings,
}: SyncOverlaysProps) {
  if (typeof document === 'undefined') return null;

  return (
    <>
      {/* Minimizable/closable warning modal overlay for heavy manual sync (snapshot / restore) */}
      {canViewSync &&
        isActivelySyncing &&
        isHeavySyncMode &&
        heavySyncModalMode === 'open' &&
        createPortal(
          <div
            className="no-print ks-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="heavy-sync-modal-title"
            onClick={() => onChangeHeavySyncModalMode('closed')}
          >
            <div
              className="ks-modal-enter w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="border-b border-slate-100 bg-amber-50/80 px-5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-sm">
                      {isSyncPaused ? <Pause className="h-5 w-5" /> : <Loader2 className="h-5 w-5 animate-spin" />}
                    </div>
                    <div className="min-w-0">
                      <h3 id="heavy-sync-modal-title" className="text-sm font-bold text-slate-900">
                        {isSyncPaused
                          ? 'Sinkronisasi Penuh Dijeda'
                          : syncStatus?.sync_mode === 'snapshot'
                            ? 'Upload Ulang Snapshot Berjalan'
                            : 'Pemulihan Data dari Cloud Berjalan'}
                      </h3>
                      <p className="text-xs text-slate-600">
                        Proses sinkronisasi penuh ke server aaPanel
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onChangeHeavySyncModalMode('minimized')}
                      title="Minimize ke kartu kecil di pojok kanan bawah"
                      aria-label="Minimize jendela sinkronisasi"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-amber-200/70 hover:text-slate-800"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeHeavySyncModalMode('closed')}
                      title="Tutup jendela (proses tetap berjalan)"
                      aria-label="Tutup jendela sinkronisasi"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-amber-200/70 hover:text-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
              <div className="space-y-4 p-5">
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-950">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <div className="font-bold">
                      {isSyncPaused ? 'Proses sedang dijeda sementara' : 'Jangan tutup browser atau matikan komputer!'}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900/90">
                      {isSyncPaused
                        ? 'Klik tombol Lanjutkan di bawah untuk meneruskan sisa pengiriman dari posisi terakhir.'
                        : 'Anda boleh menutup atau me-minimize jendela ini — sinkronisasi tetap berjalan aman di latar belakang sampai selesai.'}
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-slate-700">
                      {syncStatus?.progress_message || 'Menyinkronkan seluruh data...'}
                    </span>
                    <span className="shrink-0 font-mono font-bold tabular-nums text-indigo-700">
                      {progressTotal > 0 ? `${progressPct}%` : '...'}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                    {progressTotal > 0 ? (
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isSyncPaused ? 'bg-amber-500' : 'bg-gradient-to-r from-amber-500 to-indigo-600'
                        }`}
                        style={{ width: `${Math.max(8, progressPct)}%` }}
                      />
                    ) : (
                      <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-amber-500 to-indigo-600" />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                    <span>
                      Progres:{' '}
                      <strong className="text-slate-800">
                        {progressTotal > 0
                          ? `${progressDone.toLocaleString('id-ID')}/${progressTotal.toLocaleString('id-ID')}`
                          : 'Memproses...'}
                      </strong>
                    </span>
                    <span>
                      {syncEtaText ? `${syncEtaText} · ` : ''}Sisa antrean: {pendingTotal.toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <span className="text-[11px] text-slate-500">
                    Menutup jendela tidak membatalkan proses.
                  </span>
                  {canPauseSync && (
                    <button
                      type="button"
                      onClick={onToggleSyncPause}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                        isSyncPaused
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {isSyncPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                      {isSyncPaused ? 'Lanjutkan' : 'Jeda'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Floating minimized progress widget for heavy manual sync */}
      {canViewSync &&
        isActivelySyncing &&
        isHeavySyncMode &&
        heavySyncModalMode === 'minimized' &&
        createPortal(
          <div
            className="no-print fixed right-4 bottom-4 z-50 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-amber-300 bg-white shadow-xl"
            role="status"
            aria-live="polite"
          >
            <div className="space-y-2.5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white">
                    {isSyncPaused ? <Pause className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900">
                      {isSyncPaused ? 'Sync Dijeda' : syncModeLabel}
                    </div>
                    <div className="truncate text-[10px] text-slate-500">
                      {syncStatus?.progress_message || 'Berjalan di latar belakang...'}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {canPauseSync && (
                    <button
                      type="button"
                      onClick={onToggleSyncPause}
                      title={isSyncPaused ? 'Lanjutkan sinkronisasi' : 'Jeda sinkronisasi'}
                      aria-label={isSyncPaused ? 'Lanjutkan sinkronisasi' : 'Jeda sinkronisasi'}
                      className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                        isSyncPaused
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      {isSyncPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onChangeHeavySyncModalMode('open')}
                    title="Perbesar jendela sinkronisasi"
                    aria-label="Perbesar jendela sinkronisasi"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeHeavySyncModalMode('closed')}
                    title="Tutup kartu progres (proses tetap berjalan)"
                    aria-label="Tutup kartu progres sinkronisasi"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  {progressTotal > 0 ? (
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isSyncPaused ? 'bg-amber-500' : 'bg-gradient-to-r from-amber-500 to-indigo-600'
                      }`}
                      style={{ width: `${Math.max(8, progressPct)}%` }}
                    />
                  ) : (
                    <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-amber-500 to-indigo-600" />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 tabular-nums">
                  <span>
                    {progressTotal > 0
                      ? `${progressDone.toLocaleString('id-ID')}/${progressTotal.toLocaleString('id-ID')} (${progressPct}%)`
                      : 'Memproses...'}
                  </span>
                  <span className="font-medium text-amber-800">
                    {syncEtaText || `Sisa ${pendingTotal.toLocaleString('id-ID')}`}
                  </span>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Floating background migration widget when superadmin leaves Pengaturan -> Migrasi Data Lama */}
      {isSuperAdmin &&
        legacyBgProgress?.active &&
        !legacyBgDismissed &&
        !(activePage === 'settings' && settingsTab === 'migrasi') &&
        createPortal(
          <div
            className={`no-print fixed right-4 z-[60] w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-indigo-300 bg-white shadow-xl ${
              canViewSync && isActivelySyncing && isHeavySyncMode && heavySyncModalMode === 'minimized'
                ? 'bottom-32'
                : 'bottom-4'
            }`}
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
                      {legacyBgProgress.message || legacyBgProgress.current_table || 'Memproses tabel...'}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={onOpenMigrasiSettings}
                    title="Buka jendela migrasi"
                    aria-label="Buka jendela migrasi"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 transition-colors hover:bg-indigo-100"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onDismissLegacyBg}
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
                  {legacyBgProgress.percent > 0 ? (
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500 transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(4, legacyBgProgress.percent))}%` }}
                    />
                  ) : (
                    <div className="ks-progress-indeterminate h-full rounded-full bg-gradient-to-r from-indigo-600 to-teal-500" />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 tabular-nums">
                  <span>
                    {typeof legacyBgProgress.total_rows === 'number' && legacyBgProgress.total_rows > 0
                      ? `${(legacyBgProgress.done_rows ?? 0).toLocaleString('id-ID')}/${legacyBgProgress.total_rows.toLocaleString('id-ID')} (${legacyBgProgress.percent}%)`
                      : `Tabel ${legacyBgProgress.done_tables ?? 0}/${legacyBgProgress.total_tables ?? 0} (${legacyBgProgress.percent}%)`}
                  </span>
                  {legacyBgProgress.eta_seconds != null && (
                    <span className="font-medium text-indigo-700">
                      {formatEta(legacyBgProgress.eta_seconds)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
