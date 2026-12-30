import fs from 'fs';
import os from 'os';
import path from 'path';
import type { SyncQueueItem } from '../src/types';
import { getSqliteDiskSize, openSqliteWithRecovery, type SqliteHandle } from './sqliteDriver';

export const QUEUE_BATCH_SIZE = 2000;

export interface StoredSyncQueueItem extends SyncQueueItem {
  payload: Record<string, unknown>;
}

const QUEUE_DB_FILENAME = 'sync_queue.sqlite';

function resolveDefaultQueueBaseDir(): string {
  if (process.env.SQLITE_QUEUE_DIR?.trim()) {
    return path.resolve(process.env.SQLITE_QUEUE_DIR.trim());
  }
  if (process.env.DATA_DIR?.trim()) {
    return path.resolve(process.env.DATA_DIR.trim());
  }
  for (const cfg of [
    process.env.DATA_DIR_CONFIG_FILE?.trim(),
    path.resolve(process.cwd(), '.kassekolah_data_dir'),
    path.resolve(process.cwd(), 'queue-dir.cfg'),
  ]) {
    if (!cfg) continue;
    try {
      if (fs.existsSync(cfg)) {
        const raw = fs.readFileSync(cfg, 'utf8').trim();
        if (raw && !raw.includes('\0')) return path.resolve(raw);
      }
    } catch {
      // ignore read errors
    }
  }
  const legacyDir = path.resolve(process.cwd(), 'data');
  if (fs.existsSync(path.join(legacyDir, QUEUE_DB_FILENAME))) {
    return legacyDir;
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'KasSekolah', 'data');
  }
  return path.join(os.homedir(), '.kassekolah', 'data');
}

let queueDb: SqliteHandle | null = null;
let activeDir: string = resolveDefaultQueueBaseDir();

export function getQueueDbDir(): string {
  return activeDir;
}

export function getQueueDbPath(): string {
  return path.join(activeDir, QUEUE_DB_FILENAME);
}

export function validateQueueDir(rawDir: string): { ok: true; resolved: string } | { ok: false; reason: string } {
  const trimmed = String(rawDir || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'Direktori database antrean SQLite tidak boleh kosong.' };
  }
  if (trimmed.includes('\0')) {
    return { ok: false, reason: 'Direktori tidak valid.' };
  }
  const resolved = path.resolve(trimmed);
  try {
    fs.mkdirSync(resolved, { recursive: true });
    const probe = path.join(resolved, `.ks_write_test_${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Izin ditolak';
    return { ok: false, reason: `Direktori "${resolved}" tidak dapat dibuat atau ditulis (${msg}).` };
  }
  return { ok: true, resolved };
}

function ensureSchema(db: SqliteHandle): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_queue (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL,
      synced_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sq_status_created ON sync_queue (status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sq_created ON sync_queue (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sq_entity_status ON sync_queue (entity_type, entity_id, status);
  `);
}

export function getQueueDbFileSize(): number {
  if (!activeDir) return 0;
  return getSqliteDiskSize(path.join(activeDir, QUEUE_DB_FILENAME));
}

export function vacuumQueueDb(): { before_bytes: number; after_bytes: number; saved_bytes: number } {
  const before = getQueueDbFileSize();
  if (!queueDb || !activeDir) {
    return { before_bytes: before, after_bytes: before, saved_bytes: 0 };
  }
  queueDb.exec('VACUUM;');
  queueDb.checkpoint('TRUNCATE');
  const after = getQueueDbFileSize();
  return { before_bytes: before, after_bytes: after, saved_bytes: Math.max(0, before - after) };
}

function requireDb(): SqliteHandle {
  if (!queueDb) {
    throw new Error('Database antrean SQLite belum diinisialisasi.');
  }
  return queueDb;
}

function pruneSyncedHistory(db: SqliteHandle, keepSynced = 200): number {
  const res = db.run(
    `DELETE FROM sync_queue
     WHERE status = 'synced'
       AND id NOT IN (
         SELECT id FROM sync_queue WHERE status = 'synced' ORDER BY created_at DESC LIMIT ?
       )`,
    [keepSynced]
  );
  return res.changes;
}

function deduplicateAndPrune(db: SqliteHandle): number {
  let removed = 0;
  removed += db.run(`
    DELETE FROM sync_queue
    WHERE status IN ('pending', 'failed')
      AND rowid NOT IN (
        SELECT MAX(rowid)
        FROM sync_queue
        WHERE status IN ('pending', 'failed')
        GROUP BY entity_type, entity_id
      )
  `).changes;
  removed += pruneSyncedHistory(db, 200);
  return removed;
}

export async function initSyncQueueDb(dir: string): Promise<void> {
  const checked = validateQueueDir(dir);
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  activeDir = checked.resolved;
  const dbPath = path.join(activeDir, QUEUE_DB_FILENAME);

  if (queueDb) {
    try {
      queueDb.close();
    } catch {
      // ignore close errors
    }
    queueDb = null;
  }

  const { handle } = openSqliteWithRecovery(dbPath);
  queueDb = handle;
  ensureSchema(queueDb);

  const initialSize = getQueueDbFileSize();
  const deduped = deduplicateAndPrune(queueDb);
  if (deduped > 0 || initialSize > 5 * 1024 * 1024) {
    try {
      queueDb.exec('VACUUM;');
      queueDb.checkpoint('TRUNCATE');
    } catch {
      // continue if vacuum fails
    }
    const afterBytes = getQueueDbFileSize();
    if (deduped > 0 || afterBytes < initialSize) {
      console.log(
        `[syncQueueDb] Compacted sync_queue.sqlite: removed ${deduped} duplicate/old rows (${(initialSize / 1024 / 1024).toFixed(1)} MB -> ${(afterBytes / 1024 / 1024).toFixed(1)} MB)`
      );
    }
  }
}

export function closeSyncQueueDb(): void {
  if (!queueDb) return;
  try {
    queueDb.close();
  } catch {
    // ignore close error
  }
  queueDb = null;
}

export function isQueueDbReady(): boolean {
  return queueDb !== null;
}

function parseRowToStored(row: Record<string, unknown>): StoredSyncQueueItem {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(String(row.payload_json || '{}')) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  return {
    id: String(row.id),
    entity_type: String(row.entity_type),
    entity_id: String(row.entity_id),
    operation: row.operation === 'delete' ? 'delete' : 'upsert',
    payload,
    status: row.status === 'synced' ? 'synced' : row.status === 'failed' ? 'failed' : 'pending',
    attempts: Number(row.attempts || 0),
    last_error: row.last_error == null ? null : String(row.last_error),
    created_at: String(row.created_at),
    synced_at: row.synced_at == null ? null : String(row.synced_at),
  };
}

function readAllRawItems(db: SqliteHandle): StoredSyncQueueItem[] {
  return db
    .all(
      'SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at FROM sync_queue ORDER BY created_at DESC'
    )
    .map(parseRowToStored);
}

export async function reconfigureQueueDbDir(newDir: string): Promise<{
  ok: boolean;
  dir: string;
  path: string;
  migrated: number;
  error?: string;
}> {
  const checked = validateQueueDir(newDir);
  if (!checked.ok) {
    return { ok: false, dir: activeDir, path: getQueueDbPath(), migrated: 0, error: checked.reason };
  }
  if (checked.resolved === activeDir && queueDb) {
    return { ok: true, dir: activeDir, path: getQueueDbPath(), migrated: 0 };
  }

  const existingItems = queueDb ? readAllRawItems(queueDb) : [];
  await initSyncQueueDb(checked.resolved);
  const migrated = migrateLegacyJsonQueue(existingItems);
  return {
    ok: true,
    dir: activeDir,
    path: getQueueDbPath(),
    migrated,
  };
}

export function flushQueueDb(): void {
  queueDb?.checkpoint('PASSIVE');
}

export function compactQueueIfNeeded(minFreelistPages = 64): boolean {
  if (!queueDb) return false;
  const deduped = deduplicateAndPrune(queueDb);
  const freelist = queueDb.scalarNumber('PRAGMA freelist_count');
  if (deduped > 0 || freelist >= minFreelistPages) {
    try {
      queueDb.exec('VACUUM;');
      queueDb.checkpoint('TRUNCATE');
    } catch {
      // ignore if constrained
    }
    return true;
  }
  return false;
}

export function enqueueQueueItem(item: StoredSyncQueueItem): void {
  if (!queueDb) return;
  queueDb.transaction(() => {
    queueDb!.run(
      `DELETE FROM sync_queue
       WHERE entity_type = ? AND entity_id = ? AND status IN ('pending', 'failed')`,
      [item.entity_type, item.entity_id]
    );
    queueDb!.run(
      `INSERT OR REPLACE INTO sync_queue
        (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.id,
        item.entity_type,
        item.entity_id,
        item.operation,
        JSON.stringify(item.payload || {}),
        item.status,
        item.attempts,
        item.last_error,
        item.created_at,
        item.synced_at,
      ]
    );
    pruneSyncedHistory(queueDb!, 200);
  });
}

export function enqueueQueueItemsBatch(
  items: StoredSyncQueueItem[],
  batchSize = QUEUE_BATCH_SIZE,
  onBatchFlushed?: (done: number, total: number) => void
): number {
  if (!queueDb || items.length === 0) return 0;
  const dedupedMap = new Map<string, StoredSyncQueueItem>();
  for (const item of items) {
    dedupedMap.set(`${item.entity_type}\0${item.entity_id}`, item);
  }
  const uniqueItems = [...dedupedMap.values()];
  const size = Math.max(100, Math.min(QUEUE_BATCH_SIZE, Math.floor(batchSize)));
  let processed = 0;

  for (let offset = 0; offset < uniqueItems.length; offset += size) {
    const chunk = uniqueItems.slice(offset, offset + size);
    queueDb.transaction(() => {
      const delStmt = queueDb!.prepare(
        `DELETE FROM sync_queue
         WHERE entity_type = ? AND entity_id = ? AND status IN ('pending', 'failed')`
      );
      const stmt = queueDb!.prepare(
        `INSERT OR REPLACE INTO sync_queue
          (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of chunk) {
        delStmt.run(item.entity_type, item.entity_id);
        stmt.run(
          item.id,
          item.entity_type,
          item.entity_id,
          item.operation,
          JSON.stringify(item.payload || {}),
          item.status,
          item.attempts,
          item.last_error,
          item.created_at,
          item.synced_at
        );
      }
      pruneSyncedHistory(queueDb!, 200);
    });
    processed += chunk.length;
    onBatchFlushed?.(processed, uniqueItems.length);
  }

  return processed;
}

export function migrateLegacyJsonQueue(items: StoredSyncQueueItem[]): number {
  if (!queueDb || !Array.isArray(items) || items.length === 0) return 0;
  let inserted = 0;
  queueDb.transaction(() => {
    const stmt = queueDb!.prepare(
      `INSERT OR IGNORE INTO sync_queue
        (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of items) {
      if (!item || !item.id) continue;
      stmt.run(
        String(item.id),
        String(item.entity_type || ''),
        String(item.entity_id || ''),
        item.operation === 'delete' ? 'delete' : 'upsert',
        JSON.stringify(item.payload || {}),
        item.status === 'synced' ? 'synced' : item.status === 'failed' ? 'failed' : 'pending',
        Number(item.attempts || 0),
        item.last_error ?? null,
        String(item.created_at || new Date().toISOString()),
        item.synced_at ?? null
      );
      inserted++;
    }
  });
  return inserted;
}

export function getQueueCounts(): {
  pending_count: number;
  failed_count: number;
  synced_count: number;
  total_count: number;
} {
  if (!queueDb) {
    return { pending_count: 0, failed_count: 0, synced_count: 0, total_count: 0 };
  }
  let pending_count = 0;
  let failed_count = 0;
  let synced_count = 0;
  for (const row of queueDb.all('SELECT status, COUNT(*) AS cnt FROM sync_queue GROUP BY status')) {
    const status = String(row.status);
    const count = Number(row.cnt || 0);
    if (status === 'pending') pending_count = count;
    else if (status === 'failed') failed_count = count;
    else if (status === 'synced') synced_count = count;
  }
  return {
    pending_count,
    failed_count,
    synced_count,
    total_count: pending_count + failed_count + synced_count,
  };
}

export function listRecentQueue(limit = 50): SyncQueueItem[] {
  if (!queueDb) return [];
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  return queueDb
    .all(
      `SELECT id, entity_type, entity_id, operation, status, attempts, last_error, created_at, synced_at
       FROM sync_queue
       ORDER BY created_at DESC
       LIMIT ?`,
      [safeLimit]
    )
    .map((row) => ({
      id: String(row.id),
      entity_type: String(row.entity_type),
      entity_id: String(row.entity_id),
      operation: row.operation === 'delete' ? 'delete' : 'upsert',
      status: row.status === 'synced' ? 'synced' : row.status === 'failed' ? 'failed' : 'pending',
      attempts: Number(row.attempts || 0),
      last_error: row.last_error == null ? null : String(row.last_error),
      created_at: String(row.created_at),
      synced_at: row.synced_at == null ? null : String(row.synced_at),
    }));
}

export function listPendingOrFailedQueue(limit = 100): StoredSyncQueueItem[] {
  const db = requireDb();
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  return db
    .all(
      `SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at
       FROM sync_queue
       WHERE status IN ('pending', 'failed')
       ORDER BY created_at ASC
       LIMIT ?`,
      [safeLimit]
    )
    .map(parseRowToStored);
}

export function listAllPendingOrFailedQueue(): StoredSyncQueueItem[] {
  const db = requireDb();
  return db
    .all(
      `SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at
       FROM sync_queue
       WHERE status IN ('pending', 'failed')
       ORDER BY created_at ASC`
    )
    .map(parseRowToStored);
}

export function markQueueBatchSynced(ids: string[], syncedAt: string, _flush = true): void {
  if (!queueDb || ids.length === 0) return;
  queueDb.transaction(() => {
    const stmt = queueDb!.prepare(
      `UPDATE sync_queue
       SET status = 'synced', attempts = attempts + 1, last_error = NULL, synced_at = ?
       WHERE id = ?`
    );
    for (const id of ids) {
      stmt.run(syncedAt, id);
    }
    pruneSyncedHistory(queueDb!, 200);
  });
}

export function markQueueBatchFailed(ids: string[], errorText: string, _flush = true): void {
  if (!queueDb || ids.length === 0) return;
  const cleanErr = errorText.slice(0, 240);
  queueDb.transaction(() => {
    const stmt = queueDb!.prepare(
      `UPDATE sync_queue
       SET status = 'failed', attempts = attempts + 1, last_error = ?
       WHERE id = ?`
    );
    for (const id of ids) {
      stmt.run(cleanErr, id);
    }
  });
}

export function markAllActiveQueueSynced(syncedAt: string): void {
  if (!queueDb) return;
  queueDb.transaction(() => {
    queueDb!.run(
      `UPDATE sync_queue
       SET status = 'synced', last_error = NULL, synced_at = ?
       WHERE status IN ('pending', 'failed')`,
      [syncedAt]
    );
    pruneSyncedHistory(queueDb!, 200);
  });
}

export function clearAllQueue(): number {
  if (!queueDb) return 0;
  const before = getQueueCounts().total_count;
  queueDb.run('DELETE FROM sync_queue');
  try {
    queueDb.exec('VACUUM;');
    queueDb.checkpoint('TRUNCATE');
  } catch {
    // ignore
  }
  return before;
}
