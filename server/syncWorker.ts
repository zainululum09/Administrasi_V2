import type { IntervalMode, SyncStatus } from '../src/types';
import { applyRemoteRecords, getDb, saveDb } from './db';
import { validateSyncEndpointUrl } from './security';
import {
  compactQueueIfNeeded,
  flushQueueDb,
  getQueueCounts,
  getQueueDbDir,
  getQueueDbPath,
  listPendingOrFailedQueue,
  listRecentQueue,
  markAllActiveQueueSynced,
  markQueueBatchFailed,
  markQueueBatchSynced,
} from './syncQueueDb';

const INTERVAL_MS: Record<IntervalMode, number | null> = {
  manual: null,
  '1m': 60 * 1000,
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '3d': 3 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

let timerHandle: NodeJS.Timeout | null = null;
let runningSync = false;
let activeSyncMode: 'push' | 'snapshot' | 'pull' | 'restore' | null = null;
let progressDone = 0;
let progressTotal = 0;
let progressMessage = '';

function resetProgress(): void {
  runningSync = false;
  activeSyncMode = null;
  progressDone = 0;
  progressTotal = 0;
  progressMessage = '';
}

export function getSyncStatusPublic(): SyncStatus {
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
    queue_engine: 'sqlite',
    queue_db_dir: getQueueDbDir(),
    queue_db_path: getQueueDbPath(),
    recent_queue: listRecentQueue(50),
  };
}

function getEffectiveToken(): string {
  const db = getDb();
  return (db.sync_config.api_token || process.env.SYNC_API_TOKEN?.trim() || '').trim();
}

export async function runPushSync(): Promise<{
  ok: boolean;
  pushed: number;
  failed: number;
  message: string;
}> {
  if (runningSync) {
    return { ok: false, pushed: 0, failed: 0, message: 'Proses sinkronisasi sedang berjalan.' };
  }
  const db = getDb();
  const cfg = db.sync_config;

  if (cfg.offline_simulation) {
    cfg.last_status = 'offline';
    cfg.last_message = 'Mode Offline aktif — transaksi disimpan aman di antrean SQLite lokal.';
    saveDb();
    return { ok: false, pushed: 0, failed: 0, message: cfg.last_message };
  }

  const counts = getQueueCounts();
  const initialTotal = counts.pending_count + counts.failed_count;
  if (!cfg.endpoint_url) {
    cfg.last_status = 'idle';
    cfg.last_message = 'URL endpoint PHP aaPanel belum dikonfigurasi.';
    saveDb();
    return { ok: false, pushed: 0, failed: 0, message: cfg.last_message };
  }

  const validated = validateSyncEndpointUrl(cfg.endpoint_url);
  if (!validated.ok) {
    cfg.last_status = 'error';
    cfg.last_message = validated.reason;
    saveDb();
    return { ok: false, pushed: 0, failed: initialTotal, message: validated.reason };
  }

  const token = getEffectiveToken();
  if (!token) {
    cfg.last_status = 'error';
    cfg.last_message = 'Token sinkronisasi belum diisi.';
    saveDb();
    return { ok: false, pushed: 0, failed: initialTotal, message: cfg.last_message };
  }

  if (initialTotal === 0) {
    cfg.last_status = 'ok';
    cfg.last_sync_at = new Date().toISOString();
    cfg.last_message = 'Semua data lokal sudah tersinkronisasi.';
    saveDb();
    return { ok: true, pushed: 0, failed: 0, message: cfg.last_message };
  }

  const fetchBatchSize = 200;
  const chunkSize = 50;
  const flushEvery = 500;
  runningSync = true;
  activeSyncMode = 'push';
  progressDone = 0;
  progressTotal = initialTotal;
  progressMessage = `Mengirim 0 dari ${initialTotal.toLocaleString('id-ID')} antrean...`;

  let pushedCount = 0;
  let dirtySinceFlush = 0;
  let currentChunkIds: string[] = [];

  try {
    const pushUrl = new URL(validated.url.toString());
    pushUrl.searchParams.set('action', 'push');

    while (true) {
      const batch = listPendingOrFailedQueue(fetchBatchSize);
      if (batch.length === 0) break;

      for (let i = 0; i < batch.length; i += chunkSize) {
        const chunk = batch.slice(i, i + chunkSize);
        currentChunkIds = chunk.map((q) => q.id);
        const displayDone = Math.min(pushedCount + chunk.length, Math.max(progressTotal, pushedCount + chunk.length));
        if (pushedCount + chunk.length > progressTotal) {
          progressTotal = pushedCount + chunk.length;
        }
        progressMessage = `Mengirim ${displayDone.toLocaleString('id-ID')} dari ${progressTotal.toLocaleString('id-ID')} antrean...`;

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20000);
        const res = await fetch(pushUrl.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Sync-Token': token,
          },
          body: JSON.stringify({
            device_id: cfg.device_id,
            sent_at: new Date().toISOString(),
            items: chunk.map((q) => ({
              id: q.id,
              entity_type: q.entity_type,
              entity_id: q.entity_id,
              operation: q.operation,
              payload: q.payload,
              created_at: q.created_at,
            })),
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (!res.ok) {
          const errText = (await res.text().catch(() => '')).slice(0, 200);
          try {
            // Only mark the failed chunk to avoid rewriting tens of thousands of rows inside SQLite
            markQueueBatchFailed(
              currentChunkIds,
              `HTTP ${res.status}: ${errText || 'Server menolak permintaan'}`,
              true
            );
            dirtySinceFlush = 0;
          } catch (writeErr) {
            console.warn('[syncWorker] Gagal menyimpan status failed ke sync_queue:', writeErr);
          }
          const remainingCount = Math.max(currentChunkIds.length, initialTotal - pushedCount);
          cfg.last_status = 'error';
          cfg.last_message = `Sinkronisasi gagal (HTTP ${res.status}). Antrean tetap disimpan di SQLite lokal.`;
          saveDb();
          return { ok: false, pushed: pushedCount, failed: remainingCount, message: cfg.last_message };
        }

        const now = new Date().toISOString();
        markQueueBatchSynced(currentChunkIds, now, false);
        currentChunkIds = [];
        pushedCount += chunk.length;
        dirtySinceFlush += chunk.length;
        progressDone = pushedCount;
        cfg.last_sync_at = now;

        if (dirtySinceFlush >= flushEvery) {
          progressMessage = `Menyimpan progres (${pushedCount.toLocaleString('id-ID')} terkirim)...`;
          flushQueueDb();
          saveDb();
          dirtySinceFlush = 0;
        }
      }
    }

    if (dirtySinceFlush > 0) {
      flushQueueDb();
      dirtySinceFlush = 0;
    }

    cfg.last_status = 'ok';
    cfg.last_message = `Berhasil mengirim ${pushedCount.toLocaleString('id-ID')} perubahan ke server aaPanel.`;
    saveDb();
    return { ok: true, pushed: pushedCount, failed: 0, message: cfg.last_message };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Koneksi gagal';
    if (currentChunkIds.length > 0) {
      try {
        markQueueBatchFailed(currentChunkIds, msg, false);
        dirtySinceFlush += currentChunkIds.length;
      } catch {
        // ignore secondary error so original network message is preserved
      }
    }
    if (dirtySinceFlush > 0) {
      try {
        flushQueueDb();
        dirtySinceFlush = 0;
      } catch (flushErr) {
        console.warn('[syncWorker] Gagal flush sync_queue saat error:', flushErr);
      }
    }
    const remainingCount = Math.max(1, initialTotal - pushedCount);
    cfg.last_status = 'offline';
    cfg.last_message = `Sinkronisasi terhenti (${msg}). Transaksi tetap aman di SQLite lokal.`;
    try {
      saveDb();
    } catch {
      // ignore
    }
    return { ok: false, pushed: pushedCount, failed: remainingCount, message: cfg.last_message };
  } finally {
    if (dirtySinceFlush > 0) {
      try {
        flushQueueDb();
      } catch {
        // ignore
      }
    }
    if (pushedCount >= 200) {
      try {
        compactQueueIfNeeded(32);
      } catch (compactErr) {
        console.warn('[syncWorker] Compact sync_queue dilewati:', compactErr);
      }
    }
    resetProgress();
  }
}

export async function runPullOrRestore(mode: 'pull' | 'restore'): Promise<{
  ok: boolean;
  merged: number;
  message: string;
}> {
  if (runningSync) {
    return { ok: false, merged: 0, message: 'Proses sinkronisasi lain sedang berjalan.' };
  }
  const db = getDb();
  const cfg = db.sync_config;

  if (cfg.offline_simulation) {
    return { ok: false, merged: 0, message: 'Nonaktifkan Mode Offline terlebih dahulu untuk menarik data.' };
  }
  const validated = validateSyncEndpointUrl(cfg.endpoint_url);
  if (!validated.ok) {
    return { ok: false, merged: 0, message: validated.reason };
  }
  const token = getEffectiveToken();
  if (!token) {
    return { ok: false, merged: 0, message: 'Token sinkronisasi belum diisi.' };
  }

  runningSync = true;
  activeSyncMode = mode;
  progressDone = 0;
  progressTotal = 0;
  progressMessage =
    mode === 'restore'
      ? 'Mengunduh seluruh data backup dari server...'
      : 'Mengambil pembaruan terbaru dari server...';

  try {
    const pullUrl = new URL(validated.url.toString());
    pullUrl.searchParams.set('action', mode);
    if (mode === 'pull' && cfg.last_pull_at) {
      pullUrl.searchParams.set('since', cfg.last_pull_at);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    const res = await fetch(pullUrl.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Sync-Token': token,
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      const errText = (await res.text().catch(() => '')).slice(0, 200);
      return {
        ok: false,
        merged: 0,
        message: `Server mengembalikan HTTP ${res.status}${errText ? `: ${errText}` : '.'}`,
      };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      server_time?: string;
      data?: Parameters<typeof applyRemoteRecords>[0];
    };
    if (!json.data) {
      return { ok: false, merged: 0, message: 'Format respons server PHP tidak valid (field data kosong).' };
    }
    progressMessage = 'Menggabungkan data ke database lokal...';
    const merged = applyRemoteRecords(json.data);
    cfg.last_pull_at = json.server_time || new Date().toISOString();
    cfg.last_status = 'ok';
    cfg.last_message =
      mode === 'restore'
        ? `Restore selesai: ${merged} data dipulihkan dari cloud aaPanel.`
        : `Tarik pembaruan selesai: ${merged} data digabungkan.`;
    saveDb();
    return { ok: true, merged, message: cfg.last_message };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Koneksi gagal';
    return { ok: false, merged: 0, message: `Gagal menghubungi server PHP: ${msg}` };
  } finally {
    resetProgress();
  }
}

export async function runFullSnapshotPush(): Promise<{ ok: boolean; pushed: number; message: string }> {
  if (runningSync) {
    return { ok: false, pushed: 0, message: 'Proses sinkronisasi lain sedang berjalan.' };
  }
  const db = getDb();
  const cfg = db.sync_config;
  if (cfg.offline_simulation) {
    return { ok: false, pushed: 0, message: 'Mode Offline aktif. Matikan simulasi offline untuk backup penuh.' };
  }
  const validated = validateSyncEndpointUrl(cfg.endpoint_url);
  if (!validated.ok) return { ok: false, pushed: 0, message: validated.reason };
  const token = getEffectiveToken();
  if (!token) return { ok: false, pushed: 0, message: 'Token sinkronisasi belum diisi.' };

  const items: Array<{ id: string; entity_type: string; entity_id: string; operation: 'upsert'; payload: unknown }> = [];
  items.push({ id: `snap-prof`, entity_type: 'school_profile', entity_id: '1', operation: 'upsert', payload: db.school_profile });
  for (const r of db.jenjang) items.push({ id: `snap-j-${r.id}`, entity_type: 'jenjang', entity_id: r.id, operation: 'upsert', payload: r });
  for (const r of db.tahun_ajaran) items.push({ id: `snap-t-${r.id}`, entity_type: 'tahun_ajaran', entity_id: r.id, operation: 'upsert', payload: r });
  for (const r of db.jenis_bayar) items.push({ id: `snap-jb-${r.id}`, entity_type: 'jenis_bayar', entity_id: r.id, operation: 'upsert', payload: r });
  for (const r of db.jenis_masuk) items.push({ id: `snap-jm-${r.id}`, entity_type: 'jenis_masuk', entity_id: r.id, operation: 'upsert', payload: r });
  for (const r of db.jenis_keluar) items.push({ id: `snap-jk-${r.id}`, entity_type: 'jenis_keluar', entity_id: r.id, operation: 'upsert', payload: r });
  for (const r of db.siswa) items.push({ id: `snap-s-${r.nis}`, entity_type: 'siswa', entity_id: r.nis, operation: 'upsert', payload: r });
  for (const r of db.kelas_siswa) items.push({ id: `snap-ks-${r.id}`, entity_type: 'kelas_siswa', entity_id: r.id, operation: 'upsert', payload: r });
  for (const r of db.pembayaran) items.push({ id: `snap-p-${r.id}`, entity_type: 'pembayaran', entity_id: r.id, operation: 'upsert', payload: r });
  for (const r of db.pemasukan) items.push({ id: `snap-in-${r.id}`, entity_type: 'pemasukan', entity_id: r.id, operation: 'upsert', payload: r });
  for (const r of db.pengeluaran) items.push({ id: `snap-out-${r.id}`, entity_type: 'pengeluaran', entity_id: r.id, operation: 'upsert', payload: r });

  runningSync = true;
  activeSyncMode = 'snapshot';
  progressDone = 0;
  progressTotal = items.length;
  progressMessage = `Menyiapkan backup penuh (${items.length} data)...`;

  try {
    const pushUrl = new URL(validated.url.toString());
    pushUrl.searchParams.set('action', 'push');

    const chunkSize = 50;
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize);
      progressMessage = `Mengirim backup ${Math.min(i + chunk.length, items.length)} dari ${items.length} data...`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      const res = await fetch(pushUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Sync-Token': token,
        },
        body: JSON.stringify({
          device_id: cfg.device_id,
          sent_at: new Date().toISOString(),
          items: chunk,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) {
        const errText = (await res.text().catch(() => '')).slice(0, 200);
        return {
          ok: false,
          pushed: i,
          message: `Backup penuh terhenti pada HTTP ${res.status}${errText ? `: ${errText}` : '.'}`,
        };
      }
      progressDone = Math.min(i + chunk.length, items.length);
    }

    const now = new Date().toISOString();
    markAllActiveQueueSynced(now);
    cfg.last_sync_at = now;
    cfg.last_status = 'ok';
    cfg.last_message = `Backup penuh selesai: ${items.length} record diamankan ke aaPanel.`;
    saveDb();
    return { ok: true, pushed: items.length, message: cfg.last_message };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Koneksi gagal';
    return { ok: false, pushed: 0, message: `Backup penuh gagal: ${msg}` };
  } finally {
    resetProgress();
  }
}

export const REMOTE_TRUNCATABLE_TABLES = new Set<string>([
  'pembayaran',
  'pemasukan',
  'pengeluaran',
  'siswa',
  'kelas_siswa',
  'jenis_bayar',
  'jenis_masuk',
  'jenis_keluar',
  'jenjang',
  'tahun_ajaran',
]);

export interface RemoteTruncateResult {
  ok: boolean;
  skipped: boolean;
  total_removed: number;
  truncated: Array<{ table: string; removed: number }>;
  message: string;
}

export async function runRemoteTruncate(tables: string[]): Promise<RemoteTruncateResult> {
  const remoteTables = [...new Set(tables)].filter((t) => REMOTE_TRUNCATABLE_TABLES.has(t));
  if (remoteTables.length === 0) {
    return {
      ok: true,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: 'Tidak ada tabel server aaPanel yang dipilih (hanya tabel lokal PC).',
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
      message: 'Mode Offline aktif — database aaPanel belum ikut dikosongkan.',
    };
  }

  if (!cfg.endpoint_url) {
    return {
      ok: false,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: 'URL endpoint aaPanel belum dikonfigurasi — hanya database lokal yang dikosongkan.',
    };
  }

  const validated = validateSyncEndpointUrl(cfg.endpoint_url);
  if (!validated.ok) {
    return {
      ok: false,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: `${validated.reason} — database aaPanel belum dikosongkan.`,
    };
  }

  const token = getEffectiveToken();
  if (!token) {
    return {
      ok: false,
      skipped: true,
      total_removed: 0,
      truncated: [],
      message: 'Token sinkronisasi belum diisi — database aaPanel belum dikosongkan.',
    };
  }

  try {
    const truncateUrl = new URL(validated.url.toString());
    truncateUrl.searchParams.set('action', 'truncate');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    const res = await fetch(truncateUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Sync-Token': token,
      },
      body: JSON.stringify({
        device_id: cfg.device_id,
        requested_at: new Date().toISOString(),
        tables: remoteTables,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      const errText = (await res.text().catch(() => '')).slice(0, 220);
      const hint =
        res.status === 400 && /aksi tidak dikenali/i.test(errText)
          ? ' Perbarui file api_sync.php di server aaPanel.'
          : '';
      return {
        ok: false,
        skipped: false,
        total_removed: 0,
        truncated: [],
        message: `Server aaPanel mengembalikan HTTP ${res.status}${errText ? `: ${errText}` : '.'}${hint}`,
      };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      error?: string;
      total_removed?: number;
      truncated?: Array<{ table: string; removed: number }>;
    };

    if (!json.ok) {
      return {
        ok: false,
        skipped: false,
        total_removed: 0,
        truncated: [],
        message: json.error || 'Server aaPanel gagal mengosongkan tabel.',
      };
    }

    const truncated = Array.isArray(json.truncated) ? json.truncated : [];
    const totalRemoved =
      typeof json.total_removed === 'number'
        ? json.total_removed
        : truncated.reduce((sum, item) => sum + (Number(item.removed) || 0), 0);

    return {
      ok: true,
      skipped: false,
      total_removed: totalRemoved,
      truncated,
      message: `Database aaPanel ikut dikosongkan (${totalRemoved.toLocaleString('id-ID')} baris dari ${truncated.length} tabel).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Koneksi gagal';
    return {
      ok: false,
      skipped: false,
      total_removed: 0,
      truncated: [],
      message: `Gagal menghubungi server aaPanel untuk mengosongkan tabel (${msg}).`,
    };
  }
}

export function restartSyncScheduler(): void {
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
