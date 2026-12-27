import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js';
import type { SyncQueueItem } from '../src/types';
import { writeFileAtomicSafe } from './sqliteWrite';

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

let SQL: SqlJsStatic | null = null;
let queueDb: SqlJsDatabase | null = null;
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
      ? { wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) }
      : undefined
  );
  return SQL;
}

function ensureSchema(db: SqlJsDatabase): void {
  db.run(`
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

function persistQueueDb(): void {
  if (!queueDb) return;
  fs.mkdirSync(activeDir, { recursive: true });
  const dbPath = path.join(activeDir, QUEUE_DB_FILENAME);
  const data = queueDb.export();
  writeFileAtomicSafe(dbPath, data);
}

export function getQueueDbFileSize(): number {
  if (!activeDir) return 0;
  const dbPath = path.join(activeDir, QUEUE_DB_FILENAME);
  try {
    return fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  } catch {
    return 0;
  }
}

export function vacuumQueueDb(): { before_bytes: number; after_bytes: number; saved_bytes: number } {
  const before = getQueueDbFileSize();
  if (!queueDb || !activeDir) {
    return { before_bytes: before, after_bytes: before, saved_bytes: 0 };
  }
  queueDb.run('VACUUM');
  persistQueueDb();
  const after = getQueueDbFileSize();
  return { before_bytes: before, after_bytes: after, saved_bytes: Math.max(0, before - after) };
}

function requireDb(): SqlJsDatabase {
  if (!queueDb) {
    throw new Error('Database antrean SQLite belum diinisialisasi.');
  }
  return queueDb;
}

export async function initSyncQueueDb(dir: string): Promise<void> {
  const checked = validateQueueDir(dir);
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  const sql = await ensureSqlEngine();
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

  if (fs.existsSync(dbPath)) {
    const fileBuf = fs.readFileSync(dbPath);
    try {
      queueDb = new sql.Database(new Uint8Array(fileBuf));
    } catch {
      // If existing sqlite file is corrupt, back it up and create a fresh one
      const backupPath = `${dbPath}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(dbPath, backupPath);
      } catch {
        // ignore
      }
      queueDb = new sql.Database();
    }
  } else {
    queueDb = new sql.Database();
  }

  ensureSchema(queueDb);
  const initialSize = getQueueDbFileSize();
  // Auto-deduplicate & compact bloated queue files (e.g. from repeated migrations)
  const deduped = deduplicateAndPruneInMemory(queueDb);
  if (deduped > 0 || initialSize > 5 * 1024 * 1024) {
    try {
      queueDb.run('VACUUM');
    } catch {
      // continue even if VACUUM fails on constrained memory
    }
    const afterBytes = (() => {
      try {
        persistQueueDb();
        return getQueueDbFileSize();
      } catch {
        return initialSize;
      }
    })();
    if (deduped > 0 || afterBytes < initialSize) {
      console.log(
        `[syncQueueDb] Compacted sync_queue.sqlite: removed ${deduped} duplicate/old rows (${(initialSize / 1024 / 1024).toFixed(1)} MB -> ${(afterBytes / 1024 / 1024).toFixed(1)} MB)`
      );
    }
  } else if (!fs.existsSync(dbPath)) {
    persistQueueDb();
  }
}

export function isQueueDbReady(): boolean {
  return queueDb !== null;
}

function readAllRawItems(db: SqlJsDatabase): StoredSyncQueueItem[] {
  const res = db.exec(
    'SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at FROM sync_queue ORDER BY created_at DESC'
  );
  if (!res.length) return [];
  return res[0].values.map((row) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(String(row[4] || '{}')) as Record<string, unknown>;
    } catch {
      payload = {};
    }
    return {
      id: String(row[0]),
      entity_type: String(row[1]),
      entity_id: String(row[2]),
      operation: row[3] === 'delete' ? 'delete' : 'upsert',
      payload,
      status: row[5] === 'synced' ? 'synced' : row[5] === 'failed' ? 'failed' : 'pending',
      attempts: Number(row[6] || 0),
      last_error: row[7] == null ? null : String(row[7]),
      created_at: String(row[8]),
      synced_at: row[9] == null ? null : String(row[9]),
    };
  });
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

function pruneSyncedHistory(db: SqlJsDatabase, keepSynced = 200): number {
  db.run(
    `DELETE FROM sync_queue
     WHERE status = 'synced'
       AND id NOT IN (
         SELECT id FROM sync_queue WHERE status = 'synced' ORDER BY created_at DESC LIMIT ?
       )`,
    [keepSynced]
  );
  return db.getRowsModified();
}

function deduplicateAndPruneInMemory(db: SqlJsDatabase): number {
  let removed = 0;
  // Keep only the newest active (pending/failed) row per (entity_type, entity_id)
  db.run(`
    DELETE FROM sync_queue
    WHERE status IN ('pending', 'failed')
      AND rowid NOT IN (
        SELECT MAX(rowid)
        FROM sync_queue
        WHERE status IN ('pending', 'failed')
        GROUP BY entity_type, entity_id
      )
  `);
  removed += db.getRowsModified();
  removed += pruneSyncedHistory(db, 200);
  return removed;
}

export function flushQueueDb(): void {
  persistQueueDb();
}

export function compactQueueIfNeeded(minFreelistPages = 64): boolean {
  if (!queueDb) return false;
  const deduped = deduplicateAndPruneInMemory(queueDb);
  let freelist = 0;
  try {
    const res = queueDb.exec('PRAGMA freelist_count');
    if (res.length && res[0].values.length) {
      freelist = Number(res[0].values[0][0] || 0);
    }
  } catch {
    freelist = 0;
  }
  if (deduped > 0 || freelist >= minFreelistPages) {
    try {
      queueDb.run('VACUUM');
    } catch {
      // ignore VACUUM failure if memory-constrained
    }
    persistQueueDb();
    return true;
  }
  return false;
}

export function enqueueQueueItem(item: StoredSyncQueueItem): void {
  if (!queueDb) return;
  queueDb.run('BEGIN TRANSACTION');
  try {
    // Replace any existing pending/failed row for the same entity to prevent duplicates
    queueDb.run(
      `DELETE FROM sync_queue
       WHERE entity_type = ? AND entity_id = ? AND status IN ('pending', 'failed')`,
      [item.entity_type, item.entity_id]
    );
    queueDb.run(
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
    pruneSyncedHistory(queueDb, 200);
    queueDb.run('COMMIT');
  } catch (err) {
    queueDb.run('ROLLBACK');
    throw err;
  }
  persistQueueDb();
}

export function enqueueQueueItemsBatch(
  items: StoredSyncQueueItem[],
  batchSize = QUEUE_BATCH_SIZE,
  onBatchFlushed?: (done: number, total: number) => void
): number {
  if (!queueDb || items.length === 0) return 0;
  // Deduplicate incoming array first so only the latest state per entity is stored
  const dedupedMap = new Map<string, StoredSyncQueueItem>();
  for (const item of items) {
    dedupedMap.set(`${item.entity_type}\0${item.entity_id}`, item);
  }
  const uniqueItems = [...dedupedMap.values()];
  const size = Math.max(100, Math.min(QUEUE_BATCH_SIZE, Math.floor(batchSize)));
  let processed = 0;

  for (let offset = 0; offset < uniqueItems.length; offset += size) {
    const chunk = uniqueItems.slice(offset, offset + size);
    queueDb.run('BEGIN TRANSACTION');
    try {
      const delStmt = queueDb.prepare(
        `DELETE FROM sync_queue
         WHERE entity_type = ? AND entity_id = ? AND status IN ('pending', 'failed')`
      );
      const stmt = queueDb.prepare(
        `INSERT OR REPLACE INTO sync_queue
          (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of chunk) {
        delStmt.run([item.entity_type, item.entity_id]);
        stmt.run([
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
        ]);
      }
      delStmt.free();
      stmt.free();
      pruneSyncedHistory(queueDb, 200);
      queueDb.run('COMMIT');
    } catch (err) {
      queueDb.run('ROLLBACK');
      throw err;
    }
    persistQueueDb();
    processed += chunk.length;
    onBatchFlushed?.(processed, uniqueItems.length);
  }

  return processed;
}

export function migrateLegacyJsonQueue(items: StoredSyncQueueItem[]): number {
  if (!queueDb || !Array.isArray(items) || items.length === 0) return 0;
  let inserted = 0;
  queueDb.run('BEGIN TRANSACTION');
  try {
    const stmt = queueDb.prepare(
      `INSERT OR IGNORE INTO sync_queue
        (id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of items) {
      if (!item || !item.id) continue;
      stmt.run([
        String(item.id),
        String(item.entity_type || ''),
        String(item.entity_id || ''),
        item.operation === 'delete' ? 'delete' : 'upsert',
        JSON.stringify(item.payload || {}),
        item.status === 'synced' ? 'synced' : item.status === 'failed' ? 'failed' : 'pending',
        Number(item.attempts || 0),
        item.last_error ?? null,
        String(item.created_at || new Date().toISOString()),
        item.synced_at ?? null,
      ]);
      inserted++;
    }
    stmt.free();
    queueDb.run('COMMIT');
  } catch (err) {
    queueDb.run('ROLLBACK');
    throw err;
  }
  persistQueueDb();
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
  const res = queueDb.exec('SELECT status, COUNT(*) FROM sync_queue GROUP BY status');
  let pending_count = 0;
  let failed_count = 0;
  let synced_count = 0;
  if (res.length) {
    for (const row of res[0].values) {
      const status = String(row[0]);
      const count = Number(row[1] || 0);
      if (status === 'pending') pending_count = count;
      else if (status === 'failed') failed_count = count;
      else if (status === 'synced') synced_count = count;
    }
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
  const res = queueDb.exec(
    `SELECT id, entity_type, entity_id, operation, status, attempts, last_error, created_at, synced_at
     FROM sync_queue
     ORDER BY created_at DESC
     LIMIT ${Math.max(1, Math.min(500, Math.floor(limit)))}`
  );
  if (!res.length) return [];
  return res[0].values.map((row) => ({
    id: String(row[0]),
    entity_type: String(row[1]),
    entity_id: String(row[2]),
    operation: row[3] === 'delete' ? 'delete' : 'upsert',
    status: row[4] === 'synced' ? 'synced' : row[4] === 'failed' ? 'failed' : 'pending',
    attempts: Number(row[5] || 0),
    last_error: row[6] == null ? null : String(row[6]),
    created_at: String(row[7]),
    synced_at: row[8] == null ? null : String(row[8]),
  }));
}

function parseStoredQueueRows(res: ReturnType<SqlJsDatabase['exec']>): StoredSyncQueueItem[] {
  if (!res.length) return [];
  return res[0].values.map((row) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(String(row[4] || '{}')) as Record<string, unknown>;
    } catch {
      payload = {};
    }
    return {
      id: String(row[0]),
      entity_type: String(row[1]),
      entity_id: String(row[2]),
      operation: row[3] === 'delete' ? 'delete' : 'upsert',
      payload,
      status: row[5] === 'failed' ? 'failed' : 'pending',
      attempts: Number(row[6] || 0),
      last_error: row[7] == null ? null : String(row[7]),
      created_at: String(row[8]),
      synced_at: row[9] == null ? null : String(row[9]),
    };
  });
}

export function listPendingOrFailedQueue(limit = 100): StoredSyncQueueItem[] {
  const db = requireDb();
  const res = db.exec(
    `SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at
     FROM sync_queue
     WHERE status IN ('pending', 'failed')
     ORDER BY created_at ASC
     LIMIT ${Math.max(1, Math.min(500, Math.floor(limit)))}`
  );
  return parseStoredQueueRows(res);
}

export function listAllPendingOrFailedQueue(): StoredSyncQueueItem[] {
  const db = requireDb();
  const res = db.exec(
    `SELECT id, entity_type, entity_id, operation, payload_json, status, attempts, last_error, created_at, synced_at
     FROM sync_queue
     WHERE status IN ('pending', 'failed')
     ORDER BY created_at ASC`
  );
  return parseStoredQueueRows(res);
}

export function markQueueBatchSynced(ids: string[], syncedAt: string, flush = true): void {
  if (!queueDb || ids.length === 0) return;
  queueDb.run('BEGIN TRANSACTION');
  try {
    const stmt = queueDb.prepare(
      `UPDATE sync_queue
       SET status = 'synced', attempts = attempts + 1, last_error = NULL, synced_at = ?
       WHERE id = ?`
    );
    for (const id of ids) {
      stmt.run([syncedAt, id]);
    }
    stmt.free();
    pruneSyncedHistory(queueDb, 200);
    queueDb.run('COMMIT');
  } catch (err) {
    queueDb.run('ROLLBACK');
    throw err;
  }
  if (flush) persistQueueDb();
}

export function markQueueBatchFailed(ids: string[], errorText: string, flush = true): void {
  if (!queueDb || ids.length === 0) return;
  const cleanErr = errorText.slice(0, 240);
  queueDb.run('BEGIN TRANSACTION');
  try {
    const stmt = queueDb.prepare(
      `UPDATE sync_queue
       SET status = 'failed', attempts = attempts + 1, last_error = ?
       WHERE id = ?`
    );
    for (const id of ids) {
      stmt.run([cleanErr, id]);
    }
    stmt.free();
    queueDb.run('COMMIT');
  } catch (err) {
    queueDb.run('ROLLBACK');
    throw err;
  }
  if (flush) persistQueueDb();
}

export function markAllActiveQueueSynced(syncedAt: string): void {
  if (!queueDb) return;
  queueDb.run(
    `UPDATE sync_queue
     SET status = 'synced', last_error = NULL, synced_at = ?
     WHERE status IN ('pending', 'failed')`,
    [syncedAt]
  );
  const removed = pruneSyncedHistory(queueDb, 200);
  if (removed > 0) {
    try {
      queueDb.run('VACUUM');
    } catch {
      // ignore VACUUM failure
    }
  }
  persistQueueDb();
}

export function clearAllQueue(): number {
  if (!queueDb) return 0;
  const before = getQueueCounts().total_count;
  queueDb.run('DELETE FROM sync_queue');
  try {
    queueDb.run('VACUUM');
  } catch {
    // ignore VACUUM failure
  }
  persistQueueDb();
  return before;
}
