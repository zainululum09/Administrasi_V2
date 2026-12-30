import fs from 'fs';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

export type SqlParam = SQLInputValue;
export type SqlRow = Record<string, unknown>;

export interface SqliteHandle {
  readonly filePath: string;
  exec(sql: string): void;
  run(sql: string, params?: SqlParam[]): { changes: number; lastInsertRowid: number };
  get(sql: string, params?: SqlParam[]): SqlRow | undefined;
  all(sql: string, params?: SqlParam[]): SqlRow[];
  prepare(sql: string): StatementSync;
  transaction<T>(fn: () => T): T;
  checkpoint(mode?: 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE'): void;
  scalarNumber(sql: string, params?: SqlParam[]): number;
  close(): void;
}

function configurePragmas(raw: DatabaseSync, isMemory: boolean): void {
  raw.exec('PRAGMA busy_timeout = 5000;');
  raw.exec('PRAGMA temp_store = MEMORY;');
  raw.exec('PRAGMA cache_size = -16000;');
  if (!isMemory) {
    raw.exec('PRAGMA journal_mode = WAL;');
    raw.exec('PRAGMA synchronous = NORMAL;');
  }
}

export function getSqliteDiskSize(filePath: string): number {
  if (!filePath || filePath === ':memory:') return 0;
  let total = 0;
  for (const suffix of ['', '-wal']) {
    const candidate = `${filePath}${suffix}`;
    try {
      if (fs.existsSync(candidate)) {
        total += fs.statSync(candidate).size;
      }
    } catch {
      // ignore transient stat error
    }
  }
  return total;
}

export function openSqliteFile(filePath: string): SqliteHandle {
  const isMemory = filePath === ':memory:';
  const raw = new DatabaseSync(filePath);
  configurePragmas(raw, isMemory);

  const stmtCache = new Map<string, StatementSync>();
  const getCachedStmt = (sql: string): StatementSync => {
    let stmt = stmtCache.get(sql);
    if (!stmt) {
      stmt = raw.prepare(sql);
      stmtCache.set(sql, stmt);
    }
    return stmt;
  };

  let closed = false;
  let txDepth = 0;

  return {
    filePath,
    exec(sql: string): void {
      raw.exec(sql);
    },
    run(sql: string, params: SqlParam[] = []): { changes: number; lastInsertRowid: number } {
      const res = getCachedStmt(sql).run(...params);
      return {
        changes: Number(res.changes || 0),
        lastInsertRowid: Number(res.lastInsertRowid || 0),
      };
    },
    get(sql: string, params: SqlParam[] = []): SqlRow | undefined {
      const row = getCachedStmt(sql).get(...params);
      return row ? { ...(row as SqlRow) } : undefined;
    },
    all(sql: string, params: SqlParam[] = []): SqlRow[] {
      return (getCachedStmt(sql).all(...params) as SqlRow[]).map((row) => ({ ...row }));
    },
    prepare(sql: string): StatementSync {
      return raw.prepare(sql);
    },
    transaction<T>(fn: () => T): T {
      const isOuter = txDepth === 0;
      const savepoint = `sp_${txDepth}`;
      txDepth++;
      raw.exec(isOuter ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`);
      try {
        const result = fn();
        raw.exec(isOuter ? 'COMMIT' : `RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (err) {
        try {
          raw.exec(isOuter ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${savepoint}`);
          if (!isOuter) raw.exec(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
          // ignore rollback errors
        }
        throw err;
      } finally {
        txDepth--;
      }
    },
    checkpoint(mode: 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE' = 'TRUNCATE'): void {
      if (isMemory || closed) return;
      try {
        raw.exec(`PRAGMA wal_checkpoint(${mode});`);
      } catch {
        // ignore if locked temporarily
      }
    },
    scalarNumber(sql: string, params: SqlParam[] = []): number {
      const row = getCachedStmt(sql).get(...params) as SqlRow | undefined;
      if (!row) return 0;
      const firstVal = Object.values(row)[0];
      const n = Number(firstVal);
      return Number.isFinite(n) ? n : 0;
    },
    close(): void {
      if (closed) return;
      stmtCache.clear();
      if (!isMemory) {
        try {
          raw.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        } catch {
          // ignore checkpoint error on shutdown
        }
      }
      closed = true;
      raw.close();
    },
  };
}

export function openSqliteWithRecovery(filePath: string): { handle: SqliteHandle; existed: boolean } {
  const existed = fs.existsSync(filePath);
  if (existed) {
    try {
      const handle = openSqliteFile(filePath);
      // Lightweight header sanity check
      handle.scalarNumber('PRAGMA schema_version');
      return { handle, existed: true };
    } catch {
      const backupPath = `${filePath}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(filePath, backupPath);
      } catch {
        // ignore backup error
      }
      for (const suffix of ['', '-wal', '-shm']) {
        const candidate = `${filePath}${suffix}`;
        try {
          if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
        } catch {
          // ignore cleanup error
        }
      }
      return { handle: openSqliteFile(filePath), existed: false };
    }
  }
  return { handle: openSqliteFile(filePath), existed: false };
}
