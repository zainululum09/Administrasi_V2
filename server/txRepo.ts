import type { AuditLog, KasEntry, Pembayaran, UserRole } from '../src/types';
import { getAppDbHandle } from './appDb';
import type { SqlParam, SqlRow } from './sqliteDriver';

export type KasKind = 'pemasukan' | 'pengeluaran';

function asStr(v: unknown, fallback = ''): string {
  return v == null ? fallback : String(v);
}

function asNullStr(v: unknown): string | null {
  return v == null ? null : String(v);
}

function asNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function requireDb() {
  const db = getAppDbHandle();
  if (!db) {
    throw new Error('Database SQLite utama belum terbuka.');
  }
  return db;
}

function mapPembayaran(r: SqlRow): Pembayaran {
  return {
    id: asStr(r.id),
    kode_transaksi: asStr(r.kode_transaksi),
    id_bayar: asStr(r.id_bayar),
    nis: asStr(r.nis),
    id_jenjang: asStr(r.id_jenjang),
    ket_kelas: asStr(r.ket_kelas),
    id_tahun: asStr(r.id_tahun),
    jenis: asStr(r.jenis),
    id_bulan: asNullStr(r.id_bulan),
    nominal: asNum(r.nominal),
    tanggal: asStr(r.tanggal),
    keterangan: asStr(r.keterangan),
    user_id: asStr(r.user_id),
    updated_at: asStr(r.updated_at),
    deleted_at: asNullStr(r.deleted_at),
  };
}

function mapKasEntry(r: SqlRow): KasEntry {
  return {
    id: asStr(r.id),
    id_jenis: asStr(r.id_jenis),
    nominal: asNum(r.nominal),
    tanggal: asStr(r.tanggal),
    keterangan: asStr(r.keterangan),
    user_id: asStr(r.user_id),
    updated_at: asStr(r.updated_at),
    deleted_at: asNullStr(r.deleted_at),
  };
}

function mapAuditLog(r: SqlRow): AuditLog {
  return {
    id: asStr(r.id),
    user_id: asStr(r.user_id),
    username: asStr(r.username),
    nama_user: asStr(r.nama_user),
    role: asStr(r.role) as UserRole,
    aksi: asStr(r.aksi),
    entitas: asStr(r.entitas),
    detail: asStr(r.detail),
    created_at: asStr(r.created_at),
  };
}

const PAY_COLS =
  'id, kode_transaksi, id_bayar, nis, id_jenjang, ket_kelas, id_tahun, jenis, id_bulan, nominal, tanggal, keterangan, user_id, updated_at, deleted_at';
const KAS_COLS = 'id, id_jenis, nominal, tanggal, keterangan, user_id, updated_at, deleted_at';
const AUDIT_COLS = 'id, user_id, username, nama_user, role, aksi, entitas, detail, created_at';

// ==================== PEMBAYARAN ====================

export function insertPembayaran(p: Pembayaran): void {
  const db = requireDb();
  db.run(
    `INSERT OR REPLACE INTO pembayaran (${PAY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      p.id,
      p.kode_transaksi,
      p.id_bayar,
      p.nis,
      p.id_jenjang,
      p.ket_kelas,
      p.id_tahun,
      p.jenis,
      p.id_bulan ?? null,
      p.nominal || 0,
      p.tanggal,
      p.keterangan || '',
      p.user_id,
      p.updated_at,
      p.deleted_at ?? null,
    ]
  );
}

export function upsertPembayaranBatch(rows: Pembayaran[]): void {
  if (rows.length === 0) return;
  const db = requireDb();
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO pembayaran (${PAY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (const p of rows) {
      stmt.run(
        p.id,
        p.kode_transaksi,
        p.id_bayar,
        p.nis,
        p.id_jenjang,
        p.ket_kelas,
        p.id_tahun,
        p.jenis,
        p.id_bulan ?? null,
        p.nominal || 0,
        p.tanggal,
        p.keterangan || '',
        p.user_id,
        p.updated_at,
        p.deleted_at ?? null
      );
    }
  });
}

export function mergePembayaranBatch(rows: Pembayaran[]): number {
  if (rows.length === 0) return 0;
  const db = requireDb();
  let merged = 0;
  const selStmt = db.prepare('SELECT updated_at FROM pembayaran WHERE id = ?');
  const upStmt = db.prepare(
    `INSERT OR REPLACE INTO pembayaran (${PAY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (const p of rows) {
      const existing = selStmt.get(p.id) as SqlRow | undefined;
      if (!existing) {
        upStmt.run(
          p.id, p.kode_transaksi, p.id_bayar, p.nis, p.id_jenjang, p.ket_kelas,
          p.id_tahun, p.jenis, p.id_bulan ?? null, p.nominal || 0, p.tanggal,
          p.keterangan || '', p.user_id, p.updated_at, p.deleted_at ?? null
        );
        merged++;
      } else {
        const localTime = Date.parse(asStr(existing.updated_at, '1970-01-01'));
        const remoteTime = Date.parse(p.updated_at || '1970-01-01');
        if (remoteTime >= localTime) {
          upStmt.run(
            p.id, p.kode_transaksi, p.id_bayar, p.nis, p.id_jenjang, p.ket_kelas,
            p.id_tahun, p.jenis, p.id_bulan ?? null, p.nominal || 0, p.tanggal,
            p.keterangan || '', p.user_id, p.updated_at, p.deleted_at ?? null
          );
          merged++;
        }
      }
    }
  });
  return merged;
}

export function getPembayaranById(id: string, includeDeleted = false): Pembayaran | null {
  const db = getAppDbHandle();
  if (!db) return null;
  const sql = includeDeleted
    ? `SELECT ${PAY_COLS} FROM pembayaran WHERE id = ? LIMIT 1`
    : `SELECT ${PAY_COLS} FROM pembayaran WHERE id = ? AND deleted_at IS NULL LIMIT 1`;
  const row = db.get(sql, [id]);
  return row ? mapPembayaran(row) : null;
}

export function getPembayaranByKode(kodeTransaksi: string): Pembayaran[] {
  const db = getAppDbHandle();
  if (!db) return [];
  return db
    .all(
      `SELECT ${PAY_COLS} FROM pembayaran WHERE kode_transaksi = ? AND deleted_at IS NULL ORDER BY updated_at ASC, id ASC`,
      [kodeTransaksi]
    )
    .map(mapPembayaran);
}

export function getPembayaranByNisTanggal(nis: string, tanggal: string): Pembayaran[] {
  const db = getAppDbHandle();
  if (!db) return [];
  return db
    .all(
      `SELECT ${PAY_COLS} FROM pembayaran WHERE nis = ? AND tanggal = ? AND deleted_at IS NULL ORDER BY updated_at ASC`,
      [nis, tanggal]
    )
    .map(mapPembayaran);
}

export function findActiveSppDuplicate(nis: string, idTahun: string, idBulan: string): Pembayaran | null {
  const db = getAppDbHandle();
  if (!db) return null;
  const row = db.get(
    `SELECT ${PAY_COLS} FROM pembayaran
     WHERE deleted_at IS NULL AND nis = ? AND id_tahun = ? AND jenis = 'SPP' AND id_bulan = ?
     LIMIT 1`,
    [nis, idTahun, idBulan]
  );
  return row ? mapPembayaran(row) : null;
}

export function getSppPaidSummaryByMonth(
  nis: string,
  idTahun: string
): Map<string, { total: number; count: number }> {
  const db = getAppDbHandle();
  const map = new Map<string, { total: number; count: number }>();
  if (!db) return map;
  for (const r of db.all(
    `SELECT id_bulan, COALESCE(SUM(nominal), 0) AS total, COUNT(*) AS cnt
     FROM pembayaran
     WHERE deleted_at IS NULL AND nis = ? AND id_tahun = ? AND jenis = 'SPP' AND id_bulan IS NOT NULL
     GROUP BY id_bulan`,
    [nis, idTahun]
  )) {
    map.set(asStr(r.id_bulan), { total: asNum(r.total), count: asNum(r.cnt) });
  }
  return map;
}

export interface PembayaranQueryOptions {
  nis?: string;
  idTahun?: string;
  jenis?: string;
  jenisIn?: string[];
  jenisNot?: string;
  jenjang?: string;
  kelas?: string;
  start?: string;
  end?: string;
  q?: string;
  matchedNis?: string[];
  orderBy?: 'desc' | 'asc';
  limit?: number;
  offset?: number;
}

export function listPembayaran(opts: PembayaranQueryOptions = {}): Pembayaran[] {
  const db = getAppDbHandle();
  if (!db) return [];
  const clauses: string[] = ['deleted_at IS NULL'];
  const params: SqlParam[] = [];

  if (opts.nis) {
    clauses.push('nis = ?');
    params.push(opts.nis);
  }
  if (opts.idTahun) {
    clauses.push('id_tahun = ?');
    params.push(opts.idTahun);
  }
  if (opts.jenis && opts.jenis !== 'ALL') {
    clauses.push('jenis = ?');
    params.push(opts.jenis);
  }
  if (opts.jenisIn && opts.jenisIn.length > 0) {
    clauses.push(`jenis IN (${opts.jenisIn.map(() => '?').join(',')})`);
    params.push(...opts.jenisIn);
  }
  if (opts.jenisNot) {
    clauses.push('jenis <> ?');
    params.push(opts.jenisNot);
  }
  if (opts.jenjang && opts.jenjang !== 'ALL') {
    clauses.push('id_jenjang = ?');
    params.push(opts.jenjang);
  }
  if (opts.kelas && opts.kelas !== 'ALL') {
    clauses.push('ket_kelas = ?');
    params.push(opts.kelas);
  }
  if (opts.start) {
    clauses.push('tanggal >= ?');
    params.push(opts.start);
  }
  if (opts.end) {
    clauses.push('tanggal <= ?');
    params.push(opts.end);
  }
  if (opts.q) {
    const like = `%${opts.q.toLowerCase()}%`;
    const orParts = [
      'LOWER(nis) LIKE ?',
      'LOWER(kode_transaksi) LIKE ?',
      'LOWER(keterangan) LIKE ?',
    ];
    params.push(like, like, like);
    if (opts.matchedNis && opts.matchedNis.length > 0) {
      const capped = opts.matchedNis.slice(0, 400);
      orParts.push(`nis IN (${capped.map(() => '?').join(',')})`);
      params.push(...capped);
    }
    clauses.push(`(${orParts.join(' OR ')})`);
  }

  const order = opts.orderBy === 'asc'
    ? 'ORDER BY tanggal ASC, updated_at ASC'
    : 'ORDER BY tanggal DESC, updated_at DESC';
  let sql = `SELECT ${PAY_COLS} FROM pembayaran WHERE ${clauses.join(' AND ')} ${order}`;
  if (opts.limit && opts.limit > 0) {
    sql += ' LIMIT ?';
    params.push(opts.limit);
    if (opts.offset && opts.offset > 0) {
      sql += ' OFFSET ?';
      params.push(opts.offset);
    }
  }
  return db.all(sql, params).map(mapPembayaran);
}

export function getRecentReceiptRows(maxGroups: number): Pembayaran[] {
  const db = getAppDbHandle();
  if (!db) return [];
  const kodes = db.all(
    `SELECT kode_transaksi, MAX(tanggal) AS max_tgl, MAX(updated_at) AS max_upd
     FROM pembayaran
     WHERE deleted_at IS NULL
     GROUP BY kode_transaksi
     ORDER BY max_tgl DESC, max_upd DESC
     LIMIT ?`,
    [maxGroups]
  );
  if (kodes.length === 0) return [];
  const list = kodes.map((k) => asStr(k.kode_transaksi));
  const placeholders = list.map(() => '?').join(',');
  return db
    .all(
      `SELECT ${PAY_COLS} FROM pembayaran
       WHERE deleted_at IS NULL AND kode_transaksi IN (${placeholders})
       ORDER BY tanggal DESC, updated_at DESC`,
      list
    )
    .map(mapPembayaran);
}

export function getDashboardPayStats(
  todayStr: string,
  monthPrefix: string,
  trendStartDate: string,
  idTahun?: string
) {
  const db = getAppDbHandle();
  if (!db) {
    return {
      bayarHariIni: 0,
      trxHariIni: 0,
      bayarBulanIni: 0,
      trendByDate: new Map<string, number>(),
      totalByJenjang: new Map<string, number>(),
      recent: [] as Pembayaran[],
    };
  }

  const todayRow = db.get(
    `SELECT COALESCE(SUM(nominal), 0) AS total, COUNT(*) AS cnt
     FROM pembayaran WHERE deleted_at IS NULL AND tanggal = ?`,
    [todayStr]
  );
  const monthRow = db.get(
    `SELECT COALESCE(SUM(nominal), 0) AS total
     FROM pembayaran WHERE deleted_at IS NULL AND tanggal >= ? AND tanggal <= ?`,
    [`${monthPrefix}-01`, `${monthPrefix}-31`]
  );
  const trendByDate = new Map<string, number>();
  for (const r of db.all(
    `SELECT tanggal, COALESCE(SUM(nominal), 0) AS total
     FROM pembayaran WHERE deleted_at IS NULL AND tanggal >= ?
     GROUP BY tanggal`,
    [trendStartDate]
  )) {
    trendByDate.set(asStr(r.tanggal), asNum(r.total));
  }
  const totalByJenjang = new Map<string, number>();
  const jenjangRows =
    idTahun && idTahun !== 'ALL'
      ? db.all(
          `SELECT id_jenjang, COALESCE(SUM(nominal), 0) AS total
           FROM pembayaran WHERE deleted_at IS NULL AND id_tahun = ?
           GROUP BY id_jenjang`,
          [idTahun]
        )
      : db.all(
          `SELECT id_jenjang, COALESCE(SUM(nominal), 0) AS total
           FROM pembayaran WHERE deleted_at IS NULL
           GROUP BY id_jenjang`
        );
  for (const r of jenjangRows) {
    totalByJenjang.set(asStr(r.id_jenjang), asNum(r.total));
  }
  const recent = db
    .all(
      `SELECT ${PAY_COLS} FROM pembayaran
       WHERE deleted_at IS NULL
       ORDER BY tanggal DESC, updated_at DESC
       LIMIT 8`
    )
    .map(mapPembayaran);

  return {
    bayarHariIni: asNum(todayRow?.total),
    trxHariIni: asNum(todayRow?.cnt),
    bayarBulanIni: asNum(monthRow?.total),
    trendByDate,
    totalByJenjang,
    recent,
  };
}

export function getSppMatrixByYear(idTahun: string): Map<string, number> {
  const db = getAppDbHandle();
  const map = new Map<string, number>();
  if (!db) return map;
  for (const r of db.all(
    `SELECT nis, id_bulan, COALESCE(SUM(nominal), 0) AS total FROM pembayaran
     WHERE deleted_at IS NULL AND id_tahun = ? AND jenis = 'SPP' AND id_bulan IS NOT NULL
     GROUP BY nis, id_bulan`,
    [idTahun]
  )) {
    map.set(`${asStr(r.nis)}:${asStr(r.id_bulan)}`, asNum(r.total));
  }
  return map;
}

export function softDeletePembayaranByIds(ids: string[], deletedAt: string): void {
  if (ids.length === 0) return;
  const db = requireDb();
  const stmt = db.prepare('UPDATE pembayaran SET deleted_at = ?, updated_at = ? WHERE id = ?');
  db.transaction(() => {
    for (const id of ids) stmt.run(deletedAt, deletedAt, id);
  });
}

export function countPembayaran(includeDeleted = true): number {
  const db = getAppDbHandle();
  if (!db) return 0;
  return includeDeleted
    ? db.scalarNumber('SELECT COUNT(*) FROM pembayaran')
    : db.scalarNumber('SELECT COUNT(*) FROM pembayaran WHERE deleted_at IS NULL');
}

export function countPembayaranByYear(): Map<string, number> {
  const db = getAppDbHandle();
  const out = new Map<string, number>();
  if (!db) return out;
  for (const r of db.all('SELECT id_tahun, COUNT(*) AS cnt FROM pembayaran GROUP BY id_tahun')) {
    out.set(asStr(r.id_tahun), asNum(r.cnt));
  }
  return out;
}

export function getPembayaranByYear(idTahunUpper: string): Pembayaran[] {
  const db = getAppDbHandle();
  if (!db) return [];
  return db
    .all(`SELECT ${PAY_COLS} FROM pembayaran WHERE UPPER(id_tahun) = ?`, [idTahunUpper])
    .map(mapPembayaran);
}

export function deletePembayaranByYear(idTahunUpper: string): number {
  const db = requireDb();
  return db.run('DELETE FROM pembayaran WHERE UPPER(id_tahun) = ?', [idTahunUpper]).changes;
}

export function insertMissingPembayaran(rows: Pembayaran[]): number {
  if (rows.length === 0) return 0;
  const db = requireDb();
  let inserted = 0;
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO pembayaran (${PAY_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  db.transaction(() => {
    for (const p of rows) {
      const res = stmt.run(
        p.id, p.kode_transaksi, p.id_bayar, p.nis, p.id_jenjang, p.ket_kelas,
        p.id_tahun, p.jenis, p.id_bulan ?? null, p.nominal || 0, p.tanggal,
        p.keterangan || '', p.user_id, p.updated_at, p.deleted_at ?? null
      );
      inserted += Number(res.changes || 0);
    }
  });
  return inserted;
}

export function forEachPembayaranChunk(chunkSize: number, cb: (rows: Pembayaran[]) => Promise<void> | void): Promise<void> {
  return (async () => {
    const db = getAppDbHandle();
    if (!db) return;
    let lastRowId = 0;
    while (true) {
      const raw = db.all(
        `SELECT rowid AS _rid, ${PAY_COLS} FROM pembayaran WHERE rowid > ? ORDER BY rowid ASC LIMIT ?`,
        [lastRowId, chunkSize]
      );
      if (raw.length === 0) break;
      lastRowId = asNum(raw[raw.length - 1]._rid);
      await cb(raw.map(mapPembayaran));
    }
  })();
}

export function truncatePembayaran(): number {
  const db = requireDb();
  return db.run('DELETE FROM pembayaran').changes;
}

// ==================== PEMASUKAN / PENGELUARAN ====================

export function insertKas(kind: KasKind, entry: KasEntry): void {
  const db = requireDb();
  db.run(
    `INSERT OR REPLACE INTO ${kind} (${KAS_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.id_jenis,
      entry.nominal || 0,
      entry.tanggal,
      entry.keterangan || '',
      entry.user_id,
      entry.updated_at,
      entry.deleted_at ?? null,
    ]
  );
}

export function upsertKasBatch(kind: KasKind, rows: KasEntry[]): void {
  if (rows.length === 0) return;
  const db = requireDb();
  const stmt = db.prepare(`INSERT OR REPLACE INTO ${kind} (${KAS_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const m of rows) {
      stmt.run(m.id, m.id_jenis, m.nominal || 0, m.tanggal, m.keterangan || '', m.user_id, m.updated_at, m.deleted_at ?? null);
    }
  });
}

export function mergeKasBatch(kind: KasKind, rows: KasEntry[]): number {
  if (rows.length === 0) return 0;
  const db = requireDb();
  let merged = 0;
  const selStmt = db.prepare(`SELECT updated_at FROM ${kind} WHERE id = ?`);
  const upStmt = db.prepare(`INSERT OR REPLACE INTO ${kind} (${KAS_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const m of rows) {
      const existing = selStmt.get(m.id) as SqlRow | undefined;
      if (!existing || Date.parse(m.updated_at || '1970-01-01') >= Date.parse(asStr(existing.updated_at, '1970-01-01'))) {
        upStmt.run(m.id, m.id_jenis, m.nominal || 0, m.tanggal, m.keterangan || '', m.user_id, m.updated_at, m.deleted_at ?? null);
        merged++;
      }
    }
  });
  return merged;
}

export function getKasById(kind: KasKind, id: string, includeDeleted = false): KasEntry | null {
  const db = getAppDbHandle();
  if (!db) return null;
  const sql = includeDeleted
    ? `SELECT ${KAS_COLS} FROM ${kind} WHERE id = ? LIMIT 1`
    : `SELECT ${KAS_COLS} FROM ${kind} WHERE id = ? AND deleted_at IS NULL LIMIT 1`;
  const row = db.get(sql, [id]);
  return row ? mapKasEntry(row) : null;
}

export function listKas(
  kind: KasKind,
  opts: { start?: string; end?: string; idJenis?: string; orderBy?: 'asc' | 'desc'; limit?: number } = {}
): KasEntry[] {
  const db = getAppDbHandle();
  if (!db) return [];
  const clauses: string[] = ['deleted_at IS NULL'];
  const params: SqlParam[] = [];
  if (opts.start) {
    clauses.push('tanggal >= ?');
    params.push(opts.start);
  }
  if (opts.end) {
    clauses.push('tanggal <= ?');
    params.push(opts.end);
  }
  if (opts.idJenis && opts.idJenis !== 'ALL') {
    clauses.push('id_jenis = ?');
    params.push(opts.idJenis);
  }
  const order = opts.orderBy === 'asc'
    ? 'ORDER BY tanggal ASC, updated_at ASC'
    : 'ORDER BY tanggal DESC, updated_at DESC';
  let sql = `SELECT ${KAS_COLS} FROM ${kind} WHERE ${clauses.join(' AND ')} ${order}`;
  if (opts.limit && opts.limit > 0) {
    sql += ' LIMIT ?';
    params.push(opts.limit);
  }
  return db.all(sql, params).map(mapKasEntry);
}

export function getDashboardKasStats(kind: KasKind, todayStr: string, monthPrefix: string, trendStartDate: string) {
  const db = getAppDbHandle();
  const trendByDate = new Map<string, number>();
  if (!db) return { hariIni: 0, bulanIni: 0, trendByDate };

  const hariIni = db.scalarNumber(
    `SELECT COALESCE(SUM(nominal), 0) FROM ${kind} WHERE deleted_at IS NULL AND tanggal = ?`,
    [todayStr]
  );
  const bulanIni = db.scalarNumber(
    `SELECT COALESCE(SUM(nominal), 0) FROM ${kind} WHERE deleted_at IS NULL AND tanggal >= ? AND tanggal <= ?`,
    [`${monthPrefix}-01`, `${monthPrefix}-31`]
  );
  for (const r of db.all(
    `SELECT tanggal, COALESCE(SUM(nominal), 0) AS total
     FROM ${kind} WHERE deleted_at IS NULL AND tanggal >= ?
     GROUP BY tanggal`,
    [trendStartDate]
  )) {
    trendByDate.set(asStr(r.tanggal), asNum(r.total));
  }
  return { hariIni, bulanIni, trendByDate };
}

export function softDeleteKas(kind: KasKind, id: string, deletedAt: string): void {
  const db = requireDb();
  db.run(`UPDATE ${kind} SET deleted_at = ?, updated_at = ? WHERE id = ?`, [deletedAt, deletedAt, id]);
}

export function countKas(kind: KasKind): number {
  const db = getAppDbHandle();
  return db ? db.scalarNumber(`SELECT COUNT(*) FROM ${kind}`) : 0;
}

export function forEachKasChunk(
  kind: KasKind,
  chunkSize: number,
  cb: (rows: KasEntry[]) => Promise<void> | void
): Promise<void> {
  return (async () => {
    const db = getAppDbHandle();
    if (!db) return;
    let lastRowId = 0;
    while (true) {
      const raw = db.all(
        `SELECT rowid AS _rid, ${KAS_COLS} FROM ${kind} WHERE rowid > ? ORDER BY rowid ASC LIMIT ?`,
        [lastRowId, chunkSize]
      );
      if (raw.length === 0) break;
      lastRowId = asNum(raw[raw.length - 1]._rid);
      await cb(raw.map(mapKasEntry));
    }
  })();
}

export function truncateKas(kind: KasKind): number {
  const db = requireDb();
  return db.run(`DELETE FROM ${kind}`).changes;
}

// ==================== AUDIT LOGS ====================

export function insertAuditLog(entry: AuditLog, maxKeep = 2000): void {
  const db = getAppDbHandle();
  if (!db) return;
  db.run(
    `INSERT OR REPLACE INTO audit_logs (${AUDIT_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.user_id,
      entry.username,
      entry.nama_user,
      entry.role,
      entry.aksi,
      entry.entitas,
      entry.detail,
      entry.created_at,
    ]
  );
  // Keep audit table naturally bounded without loading rows into RAM
  const cnt = db.scalarNumber('SELECT COUNT(*) FROM audit_logs');
  if (cnt > maxKeep + 100) {
    db.run(
      `DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY created_at DESC LIMIT ?)`,
      [maxKeep]
    );
  }
}

export function listAuditLogs(opts: { start?: string; end?: string; limit?: number } = {}): AuditLog[] {
  const db = getAppDbHandle();
  if (!db) return [];
  const clauses: string[] = [];
  const params: SqlParam[] = [];
  if (opts.start) {
    clauses.push('substr(created_at, 1, 10) >= ?');
    params.push(opts.start);
  }
  if (opts.end) {
    clauses.push('substr(created_at, 1, 10) <= ?');
    params.push(opts.end);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(opts.limit || 1000, 1), 2000);
  return db
    .all(`SELECT ${AUDIT_COLS} FROM audit_logs ${where} ORDER BY created_at DESC LIMIT ?`, [...params, limit])
    .map(mapAuditLog);
}

export function countAuditLogs(): number {
  const db = getAppDbHandle();
  return db ? db.scalarNumber('SELECT COUNT(*) FROM audit_logs') : 0;
}

export function pruneAuditLogsBefore(cutoffIso: string): number {
  const db = requireDb();
  return db.run('DELETE FROM audit_logs WHERE created_at < ?', [cutoffIso]).changes;
}

export function truncateAuditLogs(): number {
  const db = requireDb();
  return db.run('DELETE FROM audit_logs').changes;
}
