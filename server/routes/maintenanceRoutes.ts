import crypto from 'crypto';
import express, { Router } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import {
  getDb,
  getMainDbPath,
  saveDb,
  writeAudit,
} from '../db';
import {
  deleteArchiveFile,
  getAppDbPageStats,
  getArchiveDir,
  listArchiveFiles,
  readArchiveFile,
  vacuumAppDb,
  writeArchiveFile,
} from '../appDb';
import {
  clearAllQueue,
  getQueueCounts,
  getQueueDbFileSize,
  vacuumQueueDb,
} from '../syncQueueDb';
import { verifyPassword } from '../security';
import { runRemoteTruncate } from '../syncWorker';
import {
  LEGACY_TARGET_META,
  exportTablesFromPhpMyAdmin,
  extractSiswaFilterOptions,
  getAdjustmentNote,
  inspectPhpMyAdminTables,
  normalizeAndImportTables,
  parseAnyDump,
  suggestTargetForTable,
  type LegacyTargetTable,
  type SiswaImportFilter,
} from '../legacyImporter';
import { requireAuth, requireRoles } from '../http/auth';
import { parseTahunAjaranRank } from '../http/receipts';
import {
  countAuditLogs,
  countKas,
  countPembayaran,
  countPembayaranByYear,
  deletePembayaranByYear,
  getPembayaranByYear,
  insertMissingPembayaran,
  truncateAuditLogs,
  truncateKas,
  truncatePembayaran,
} from '../txRepo';

const router = Router();

// ---------- Optimasi Database (VACUUM) & Arsip Tahun Ajaran ----------
const archiveActionSchema = z.object({
  id_tahun: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/),
  run_vacuum: z.boolean().optional(),
});

router.get('/api/system/db-stats', requireAuth, requireRoles('superadmin'), async (_req, res) => {
  try {
    const db = getDb();
    const pageStats = getAppDbPageStats();
    const queueSize = getQueueDbFileSize();
    const archives = await listArchiveFiles();
    const archiveTotalBytes = archives.reduce((sum, a) => sum + a.size_bytes, 0);

    const payCountByTa = countPembayaranByYear();
    const ksCountByTa = new Map<string, number>();
    for (const k of db.kelas_siswa) {
      ksCountByTa.set(k.id_tahun, (ksCountByTa.get(k.id_tahun) || 0) + 1);
    }

    const taMap = new Map<string, { id: string; label: string; is_active: boolean }>();
    for (const t of db.tahun_ajaran) {
      taMap.set(t.id, { id: t.id, label: t.label, is_active: Boolean(t.is_active) });
    }
    for (const id of payCountByTa.keys()) {
      if (!taMap.has(id)) taMap.set(id, { id, label: id, is_active: false });
    }
    for (const id of ksCountByTa.keys()) {
      if (!taMap.has(id)) taMap.set(id, { id, label: id, is_active: false });
    }

    const tahunAjaranSummary = [...taMap.values()]
      .sort((a, b) => parseTahunAjaranRank(b) - parseTahunAjaranRank(a))
      .map((t) => ({
        ...t,
        pembayaran_count: payCountByTa.get(t.id) || 0,
        kelas_siswa_count: ksCountByTa.get(t.id) || 0,
      }));

    res.json({
      db_path: getMainDbPath(),
      ...pageStats,
      queue_db_size_bytes: queueSize,
      archive_dir: getArchiveDir(),
      archive_total_bytes: archiveTotalBytes,
      counts: {
        siswa: db.siswa.filter((s) => !s.deleted_at).length,
        kelas: (db.kelas || []).length,
        kelas_siswa: db.kelas_siswa.length,
        pembayaran: countPembayaran(),
        pemasukan: countKas('pemasukan'),
        pengeluaran: countKas('pengeluaran'),
        audit_logs: countAuditLogs(),
      },
      tahun_ajaran_summary: tahunAjaranSummary,
      archives,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membaca statistik database.' });
  }
});

router.post('/api/system/vacuum', requireAuth, requireRoles('superadmin'), (req, res) => {
  try {
    const main = vacuumAppDb();
    const queue = vacuumQueueDb();
    writeAudit(
      req.auth!,
      'VACUUM_DB',
      'sistem',
      `Optimasi SQLite selesai. Utama: ${main.before_bytes} → ${main.after_bytes} byte; Antrian: ${queue.before_bytes} → ${queue.after_bytes} byte.`
    );
    saveDb();
    res.json({ ok: true, main, queue });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mengoptimasi database.' });
  }
});

router.post('/api/system/archive', requireAuth, requireRoles('superadmin'), async (req, res) => {
  const parsed = archiveActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Kode tahun ajaran tidak valid.' });
    return;
  }
  const db = getDb();
  const idTahun = parsed.data.id_tahun.toUpperCase();
  const taObj = db.tahun_ajaran.find((t) => t.id.toUpperCase() === idTahun);
  if (taObj?.is_active) {
    res.status(400).json({ error: 'Tahun ajaran yang sedang aktif tidak boleh diarsipkan.' });
    return;
  }

  const payToArchive = getPembayaranByYear(idTahun);
  const ksToArchive = db.kelas_siswa.filter((k) => k.id_tahun.toUpperCase() === idTahun);
  if (payToArchive.length === 0 && ksToArchive.length === 0) {
    res.status(400).json({ error: `Tidak ada data pembayaran atau riwayat kelas untuk TA ${idTahun}.` });
    return;
  }

  try {
    const label = taObj?.label || idTahun;
    const written = await writeArchiveFile(idTahun, label, payToArchive, ksToArchive);
    if (!fs.existsSync(written.path) || written.size_bytes === 0) {
      throw new Error('Verifikasi file arsip gagal. Data aktif tidak diubah.');
    }

    deletePembayaranByYear(idTahun);
    db.kelas_siswa = db.kelas_siswa.filter((k) => k.id_tahun.toUpperCase() !== idTahun);

    writeAudit(
      req.auth!,
      'ARCHIVE_TA',
      'arsip',
      `Mengarsipkan TA ${idTahun} (${label}): ${payToArchive.length} pembayaran, ${ksToArchive.length} riwayat kelas ke ${path.basename(written.path)}.`
    );
    saveDb();

    const vacuumResult = parsed.data.run_vacuum !== false ? vacuumAppDb() : null;
    res.json({
      ok: true,
      id_tahun: idTahun,
      label,
      archived_pembayaran: payToArchive.length,
      archived_kelas_siswa: ksToArchive.length,
      archive_size_bytes: written.size_bytes,
      vacuum: vacuumResult,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mengarsipkan tahun ajaran.' });
  }
});

router.get('/api/system/archive/:id_tahun/preview', requireAuth, requireRoles('superadmin'), async (req, res) => {
  const idTahun = req.params.id_tahun.trim().toUpperCase();
  if (!/^[A-Za-z0-9_-]{2,20}$/.test(idTahun)) {
    res.status(400).json({ error: 'Kode tahun ajaran tidak valid.' });
    return;
  }
  try {
    const arch = await readArchiveFile(idTahun);
    const totalNominal = arch.pembayaran
      .filter((p) => !p.deleted_at)
      .reduce((sum, p) => sum + p.nominal, 0);
    res.json({
      id_tahun: arch.id_tahun,
      label: arch.label,
      archived_at: arch.archived_at,
      pembayaran_count: arch.pembayaran.length,
      kelas_siswa_count: arch.kelas_siswa.length,
      total_nominal: totalNominal,
      sample_pembayaran: arch.pembayaran.slice(0, 100),
    });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'File arsip tidak ditemukan.' });
  }
});

router.post('/api/system/archive/restore', requireAuth, requireRoles('superadmin'), async (req, res) => {
  const parsed = archiveActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Kode tahun ajaran tidak valid.' });
    return;
  }
  const idTahun = parsed.data.id_tahun.toUpperCase();
  try {
    const arch = await readArchiveFile(idTahun);
    const db = getDb();

    const restoredPay = insertMissingPembayaran(arch.pembayaran);

    const ksIds = new Set(db.kelas_siswa.map((k) => k.id));
    let restoredKs = 0;
    for (const k of arch.kelas_siswa) {
      if (!ksIds.has(k.id)) {
        db.kelas_siswa.push(k);
        ksIds.add(k.id);
        restoredKs++;
      }
    }

    writeAudit(
      req.auth!,
      'RESTORE_ARCHIVE',
      'arsip',
      `Memulihkan arsip TA ${idTahun} (${arch.label}): ${restoredPay} pembayaran, ${restoredKs} riwayat kelas.`
    );
    saveDb();
    deleteArchiveFile(idTahun);

    res.json({
      ok: true,
      id_tahun: idTahun,
      label: arch.label,
      restored_pembayaran: restoredPay,
      restored_kelas_siswa: restoredKs,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memulihkan arsip.' });
  }
});

// ---------- Migrasi Data Aplikasi Lama ----------
const legacyCredsSchema = z.object({
  pma_url: z.string().min(8).max(400),
  username: z.string().min(1).max(120),
  password: z.string().max(200).optional().default(''),
  db_name: z.string().min(1).max(120),
});

const legacyTargetEnum = z.enum([
  'skip', 'jenjang', 'tahun_ajaran', 'jenis_bayar', 'jenis_masuk', 'jenis_keluar',
  'siswa', 'kelas_siswa', 'pembayaran', 'pemasukan', 'pengeluaran', 'school_profile',
]);

const legacyMappingItemSchema = z.object({
  name: z.string().min(1).max(120),
  target: legacyTargetEnum,
});

const siswaFilterSchema = z
  .object({
    jenjang: z.array(z.string().trim().max(100)).max(100).nullable().optional(),
    angkatan: z.array(z.coerce.number().int().min(1990).max(2100)).max(80).nullable().optional(),
    angkatan_min: z.coerce.number().int().min(1990).max(2100).nullable().optional(),
    angkatan_max: z.coerce.number().int().min(1990).max(2100).nullable().optional(),
    filter_related: z.boolean().optional(),
    id_tahun: z.array(z.string().trim().max(20)).max(50).nullable().optional(),
    pembayaran_years: z.array(z.coerce.number().int().min(1990).max(2100)).max(50).nullable().optional(),
    only_existing_siswa: z.boolean().optional(),
  })
  .nullable()
  .optional();

const MAX_DUMP_UPLOAD_BYTES = 250 * 1024 * 1024;
const TEMP_DUMP_TTL_MS = 30 * 60 * 1000;
const TEMP_DUMP_DIR = path.join(os.tmpdir(), 'kassekolah_dumps');

interface TempDumpEntry {
  id: string;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  expiresAt: number;
}

const tempDumpStore = new Map<string, TempDumpEntry>();

function removeTempDump(id: string): void {
  const entry = tempDumpStore.get(id);
  if (!entry) return;
  tempDumpStore.delete(id);
  try {
    if (fs.existsSync(entry.filePath)) fs.unlinkSync(entry.filePath);
  } catch {
    // ignore cleanup error
  }
}

function cleanupExpiredTempDumps(): void {
  const now = Date.now();
  for (const [id, entry] of tempDumpStore.entries()) {
    if (entry.expiresAt <= now) removeTempDump(id);
  }
}

setInterval(cleanupExpiredTempDumps, 5 * 60 * 1000).unref?.();

type LegacyTableProgressStatus = 'pending' | 'active' | 'done';

interface LegacyProgressState {
  active: boolean;
  phase: 'idle' | 'connecting' | 'downloading' | 'parsing' | 'importing' | 'saving' | 'done' | 'error';
  source: 'phpmyadmin' | 'dump' | null;
  current_table: string | null;
  current_target: string | null;
  done_rows: number;
  total_rows: number;
  done_tables: number;
  total_tables: number;
  percent: number;
  started_at: string | null;
  eta_seconds: number | null;
  message: string;
  tables: Array<{ name: string; target: string; status: LegacyTableProgressStatus; rows?: number }>;
}

const createIdleLegacyProgress = (): LegacyProgressState => ({
  active: false,
  phase: 'idle',
  source: null,
  current_table: null,
  current_target: null,
  done_rows: 0,
  total_rows: 0,
  done_tables: 0,
  total_tables: 0,
  percent: 0,
  started_at: null,
  eta_seconds: null,
  message: '',
  tables: [],
});

let legacyProgress: LegacyProgressState = createIdleLegacyProgress();
let legacyImportStartedMs = 0;

function initLegacyProgress(
  source: 'phpmyadmin' | 'dump',
  activeMappings: Array<{ name: string; target: string }>
) {
  legacyImportStartedMs = 0;
  legacyProgress = {
    active: true,
    phase: source === 'phpmyadmin' ? 'connecting' : 'parsing',
    source,
    current_table: null,
    current_target: null,
    done_rows: 0,
    total_rows: 0,
    done_tables: 0,
    total_tables: activeMappings.length,
    percent: source === 'phpmyadmin' ? 4 : 8,
    started_at: new Date().toISOString(),
    eta_seconds: null,
    message:
      source === 'phpmyadmin'
        ? 'Menghubungkan ke server phpMyAdmin...'
        : 'Membaca & menganalisis file dump...',
    tables: activeMappings.map((m) => ({ name: m.name, target: m.target, status: 'pending' })),
  };
}

function updateLegacyProgressFromImporter(evt: {
  phase: 'importing' | 'saving';
  table?: string;
  target?: string;
  status?: 'active' | 'done';
  rows?: number;
  done_rows: number;
  total_rows: number;
  done_tables: number;
  total_tables: number;
  message: string;
}) {
  if (evt.phase === 'importing' && legacyImportStartedMs === 0) {
    legacyImportStartedMs = Date.now();
  }
  const totalTables = Math.max(1, evt.total_tables);
  const totalRows = Math.max(0, evt.total_rows);
  const doneRows = Math.min(totalRows || evt.done_rows, Math.max(0, evt.done_rows));

  let etaSec: number | null = null;
  if (evt.phase === 'importing' && legacyImportStartedMs > 0 && doneRows >= 100 && totalRows > doneRows) {
    const elapsedSec = (Date.now() - legacyImportStartedMs) / 1000;
    if (elapsedSec > 0.3) {
      const rate = doneRows / elapsedSec;
      if (rate > 0) etaSec = Math.max(1, Math.round((totalRows - doneRows) / rate));
    }
  } else if (evt.phase === 'saving') {
    etaSec = 1;
  }

  if (evt.phase === 'saving') {
    legacyProgress = {
      ...legacyProgress,
      phase: 'saving',
      current_table: null,
      current_target: null,
      done_rows: totalRows,
      total_rows: totalRows,
      done_tables: evt.total_tables,
      total_tables: evt.total_tables,
      percent: 96,
      eta_seconds: etaSec,
      message: evt.message,
    };
    return;
  }

  const ratio = totalRows > 0 ? doneRows / totalRows : evt.done_tables / totalTables;
  const pct = Math.min(94, Math.max(18, Math.round(18 + ratio * 76)));
  legacyProgress = {
    ...legacyProgress,
    phase: 'importing',
    current_table: evt.status === 'active' ? evt.table || null : legacyProgress.current_table,
    current_target: evt.status === 'active' ? evt.target || null : legacyProgress.current_target,
    done_rows: doneRows,
    total_rows: totalRows,
    done_tables: evt.done_tables,
    total_tables: evt.total_tables,
    percent: pct,
    eta_seconds: etaSec,
    message: evt.message,
    tables: legacyProgress.tables.map((t) =>
      t.name === evt.table
        ? {
            ...t,
            status: evt.status === 'done' ? 'done' : 'active',
            rows: typeof evt.rows === 'number' ? evt.rows : t.rows,
          }
        : t
    ),
  };
}

router.get('/api/legacy/targets', requireAuth, requireRoles('superadmin'), (_req, res) => {
  res.json(LEGACY_TARGET_META);
});

router.post('/api/legacy/inspect', requireAuth, requireRoles('superadmin'), async (req, res) => {
  const parsed = legacyCredsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Lengkapi URL phpMyAdmin, username, dan nama database dengan format yang valid.' });
    return;
  }
  try {
    const info = await inspectPhpMyAdminTables({
      pma_url: parsed.data.pma_url,
      username: parsed.data.username,
      password: parsed.data.password || '',
      db_name: parsed.data.db_name,
    });
    writeAudit(
      req.auth!,
      'LEGACY_INSPECT',
      'migrasi',
      `Membaca daftar tabel aplikasi lama (${info.tables.length} tabel ditemukan). Kredensial tidak disimpan.`
    );
    saveDb();
    res.json(info);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal terhubung ke phpMyAdmin.' });
  }
});

router.get('/api/legacy/progress', requireAuth, requireRoles('superadmin'), (_req, res) => {
  res.json(legacyProgress);
});

const legacyPullSchema = legacyCredsSchema.extend({
  mappings: z.array(legacyMappingItemSchema).min(1),
  enqueue_cloud: z.boolean().optional().default(false),
  siswa_filter: siswaFilterSchema,
});

router.post('/api/legacy/pull', requireAuth, requireRoles('superadmin'), async (req, res) => {
  if (legacyProgress.active) {
    res.status(409).json({ error: 'Proses migrasi lain masih berjalan. Tunggu hingga selesai.' });
    return;
  }
  const parsed = legacyPullSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const hint = issue ? ` (${issue.path.join('.') || 'input'}: ${issue.message})` : '';
    res.status(400).json({ error: `Parameter penarikan data tidak valid.${hint}` });
    return;
  }
  const activeMappings = parsed.data.mappings.filter((m) => m.target !== 'skip');
  if (activeMappings.length === 0) {
    res.status(400).json({ error: 'Pilih minimal satu tabel untuk ditarik.' });
    return;
  }
  initLegacyProgress('phpmyadmin', activeMappings);
  try {
    const exported = await exportTablesFromPhpMyAdmin(
      {
        pma_url: parsed.data.pma_url,
        username: parsed.data.username,
        password: parsed.data.password || '',
        db_name: parsed.data.db_name,
      },
      activeMappings.map((m) => m.name),
      (phaseMsg) => {
        legacyProgress = {
          ...legacyProgress,
          phase: phaseMsg.toLowerCase().includes('unduh') ? 'downloading' : 'connecting',
          percent: phaseMsg.toLowerCase().includes('unduh') ? 14 : 6,
          message: phaseMsg,
        };
      }
    );
    legacyProgress = {
      ...legacyProgress,
      phase: 'parsing',
      percent: 22,
      message: 'Membaca & memetakan struktur tabel hasil unduhan...',
    };
    await new Promise<void>((resolve) => setImmediate(resolve));
    const { tables } = parseAnyDump(exported.content);
    const result = await normalizeAndImportTables(
      tables,
      activeMappings.map((m) => ({ name: m.name, target: m.target as LegacyTargetTable })),
      'phpmyadmin',
      req.auth!,
      parsed.data.enqueue_cloud,
      (parsed.data.siswa_filter as SiswaImportFilter | null | undefined) ?? undefined,
      updateLegacyProgressFromImporter
    );
    legacyProgress = {
      ...legacyProgress,
      active: false,
      phase: 'done',
      current_table: null,
      current_target: null,
      done_tables: activeMappings.length,
      total_tables: activeMappings.length,
      percent: 100,
      message: `Migrasi selesai: ${result.total_inserted} baru, ${result.total_updated} diperbarui.`,
      tables: legacyProgress.tables.map((t) => ({ ...t, status: 'done' })),
    };
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menarik data dari phpMyAdmin.';
    legacyProgress = {
      ...legacyProgress,
      active: false,
      phase: 'error',
      current_table: null,
      current_target: null,
      message: msg,
    };
    res.status(400).json({ error: msg });
  } finally {
    legacyProgress.active = false;
  }
});

const legacyDumpParseSchema = z.object({ content: z.string().min(10) });

router.post('/api/legacy/upload-dump', requireAuth, requireRoles('superadmin'), (req, res) => {
  cleanupExpiredTempDumps();
  const rawName = String(req.headers['x-file-name'] || 'dump.sql');
  let decodedName = rawName;
  try {
    decodedName = decodeURIComponent(rawName);
  } catch {
    decodedName = 'dump.sql';
  }
  const safeName = path.basename(decodedName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'dump.sql';
  const ext = path.extname(safeName).toLowerCase();
  if (ext && ext !== '.sql' && ext !== '.json' && ext !== '.txt') {
    res.status(400).json({ error: 'Format file harus .sql atau .json.' });
    return;
  }

  fs.mkdirSync(TEMP_DUMP_DIR, { recursive: true });
  const dumpId = crypto.randomUUID();
  const filePath = path.join(TEMP_DUMP_DIR, `${dumpId}.dump`);
  const writeStream = fs.createWriteStream(filePath);
  let received = 0;
  let aborted = false;

  const fail = (status: number, error: string) => {
    if (aborted) return;
    aborted = true;
    writeStream.destroy();
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // ignore
    }
    if (!res.headersSent) res.status(status).json({ error });
  };

  req.on('data', (chunk: Buffer) => {
    if (aborted) return;
    received += chunk.length;
    if (received > MAX_DUMP_UPLOAD_BYTES) {
      fail(413, 'Ukuran file dump maksimal 250 MB.');
      req.destroy();
      return;
    }
    if (!writeStream.write(chunk)) {
      req.pause();
      writeStream.once('drain', () => req.resume());
    }
  });

  req.on('error', (err) => {
    fail(400, err instanceof Error ? err.message : 'Gagal menerima file dump.');
  });

  req.on('end', () => {
    if (aborted) return;
    writeStream.end(() => {
      if (received < 10) {
        fail(400, 'File dump kosong atau terlalu kecil.');
        return;
      }
      try {
        const content = fs.readFileSync(filePath, 'utf8');
        const { format, tables } = parseAnyDump(content);
        const discovered = [...tables.entries()].map(([name, rows]) => {
          const target = suggestTargetForTable(name);
          return {
            name,
            row_count: rows.length,
            suggested_target: target,
            selected_default: target !== 'skip',
            adjustment_note: getAdjustmentNote(target),
          };
        });
        if (discovered.length === 0) {
          fail(400, 'Tidak ada perintah INSERT / data tabel yang ditemukan di file tersebut. Pastikan Anda mengekspor Data dari phpMyAdmin.');
          return;
        }
        tempDumpStore.set(dumpId, {
          id: dumpId,
          filePath,
          fileName: safeName,
          sizeBytes: received,
          expiresAt: Date.now() + TEMP_DUMP_TTL_MS,
        });
        res.json({
          dump_id: dumpId,
          file_name: safeName,
          size_bytes: received,
          format,
          tables: discovered,
          siswa_filter_options: extractSiswaFilterOptions(tables),
        });
      } catch (err) {
        fail(400, err instanceof Error ? err.message : 'Gagal membaca file dump.');
      }
    });
  });
});

router.delete('/api/legacy/dump/:id', requireAuth, requireRoles('superadmin'), (req, res) => {
  const id = String(req.params.id || '');
  if (/^[a-f0-9-]{36}$/i.test(id)) removeTempDump(id);
  res.json({ ok: true });
});

router.post(
  '/api/legacy/parse-dump',
  express.json({ limit: '25mb' }),
  requireAuth,
  requireRoles('superadmin'),
  (req, res) => {
    const parsed = legacyDumpParseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Isi file dump .sql / .json kosong atau tidak valid.' });
      return;
    }
    try {
      const { format, tables } = parseAnyDump(parsed.data.content);
      const discovered = [...tables.entries()].map(([name, rows]) => {
        const target = suggestTargetForTable(name);
        return {
          name,
          row_count: rows.length,
          suggested_target: target,
          selected_default: target !== 'skip',
          adjustment_note: getAdjustmentNote(target),
        };
      });
      if (discovered.length === 0) {
        res.status(400).json({
          error: 'Tidak ada perintah INSERT / data tabel yang ditemukan di file tersebut. Pastikan Anda mengekspor Data dari phpMyAdmin.',
        });
        return;
      }
      res.json({ format, tables: discovered, siswa_filter_options: extractSiswaFilterOptions(tables) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membaca file dump.' });
    }
  }
);

const legacyDumpImportSchema = z
  .object({
    dump_id: z.string().uuid().optional(),
    content: z.string().min(10).optional(),
    mappings: z.array(legacyMappingItemSchema).min(1),
    enqueue_cloud: z.boolean().optional().default(false),
    siswa_filter: siswaFilterSchema,
  })
  .refine((v) => Boolean(v.dump_id || v.content), {
    message: 'Harus menyertakan dump_id atau content.',
  });

router.post(
  '/api/legacy/import-dump',
  express.json({ limit: '25mb' }),
  requireAuth,
  requireRoles('superadmin'),
  async (req, res) => {
    if (legacyProgress.active) {
      res.status(409).json({ error: 'Proses migrasi lain masih berjalan. Tunggu hingga selesai.' });
      return;
    }
    cleanupExpiredTempDumps();
    const parsed = legacyDumpImportSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const hint = issue ? ` (${issue.path.join('.') || 'input'}: ${issue.message})` : '';
      res.status(400).json({ error: `Parameter impor dump tidak valid.${hint}` });
      return;
    }
    let rawContent = parsed.data.content || '';
    if (parsed.data.dump_id) {
      const entry = tempDumpStore.get(parsed.data.dump_id);
      if (!entry || !fs.existsSync(entry.filePath)) {
        res.status(404).json({
          error: 'File dump sementara tidak ditemukan atau sudah kedaluwarsa. Silakan pilih ulang file dump.',
        });
        return;
      }
      entry.expiresAt = Date.now() + TEMP_DUMP_TTL_MS;
      rawContent = fs.readFileSync(entry.filePath, 'utf8');
    }
    const activeMappings = parsed.data.mappings.filter((m) => m.target !== 'skip');
    if (activeMappings.length === 0) {
      res.status(400).json({ error: 'Pilih minimal satu tabel untuk diimpor.' });
      return;
    }
    initLegacyProgress('dump', activeMappings);
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      const { tables } = parseAnyDump(rawContent);
      rawContent = '';
      const result = await normalizeAndImportTables(
        tables,
        activeMappings.map((m) => ({ name: m.name, target: m.target as LegacyTargetTable })),
        'dump',
        req.auth!,
        parsed.data.enqueue_cloud,
        (parsed.data.siswa_filter as SiswaImportFilter | null | undefined) ?? undefined,
        updateLegacyProgressFromImporter
      );
      legacyProgress = {
        ...legacyProgress,
        active: false,
        phase: 'done',
        current_table: null,
        current_target: null,
        done_rows: legacyProgress.total_rows,
        done_tables: activeMappings.length,
        total_tables: activeMappings.length,
        percent: 100,
        eta_seconds: 0,
        message: `Migrasi selesai: ${result.total_inserted} baru, ${result.total_updated} diperbarui.`,
        tables: legacyProgress.tables.map((t) => ({ ...t, status: 'done' })),
      };
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengimpor file dump.';
      legacyProgress = {
        ...legacyProgress,
        active: false,
        phase: 'error',
        current_table: null,
        current_target: null,
        eta_seconds: null,
        message: msg,
      };
      res.status(400).json({ error: msg });
    } finally {
      legacyProgress.active = false;
    }
  }
);

// ---------- Kosongkan Tabel Database (khusus Super Admin) ----------
const TRUNCATABLE_TABLES = [
  { key: 'pembayaran', group: 'transaksi', label: 'Pembayaran Siswa (SPP & Lain)', desc: 'Seluruh riwayat pembayaran SPP dan pos pembayaran lain.' },
  { key: 'pemasukan', group: 'transaksi', label: 'Pemasukan Lain', desc: 'Catatan pemasukan non-siswa (kas masuk).' },
  { key: 'pengeluaran', group: 'transaksi', label: 'Pengeluaran', desc: 'Catatan belanja operasional & pengeluaran kas.' },
  { key: 'receipt_seq', group: 'transaksi', label: 'Nomor Urut Kwitansi', desc: 'Reset penghitung nomor struk TRYYYYMMDDXXXX ke awal.' },
  { key: 'siswa', group: 'operasional', label: 'Data Siswa', desc: 'Seluruh data induk siswa lokal.' },
  { key: 'kelas_siswa', group: 'operasional', label: 'Mapping Kelas Siswa', desc: 'Riwayat penempatan kelas siswa per tahun ajaran.' },
  { key: 'sync_queue', group: 'sistem', label: 'Antrean Sinkronisasi (SQLite)', desc: 'Daftar antrean kirim ke server cloud aaPanel (tersimpan di SQLite).' },
  { key: 'audit_logs', group: 'sistem', label: 'Audit Log', desc: 'Riwayat aktivitas pengguna di aplikasi.' },
  { key: 'jenis_bayar', group: 'master', label: 'Jenis Bayar (Non-SPP)', desc: 'Mengosongkan pos lain; kode utama SPP tetap dipertahankan.' },
  { key: 'jenis_masuk', group: 'master', label: 'Kategori Pemasukan', desc: 'Daftar kode kategori pemasukan lain.' },
  { key: 'jenis_keluar', group: 'master', label: 'Kategori Pengeluaran', desc: 'Daftar kode kategori pengeluaran.' },
  { key: 'jenjang', group: 'master', label: 'Jenjang Pendidikan', desc: 'Daftar unit/jenjang pendidikan.' },
  { key: 'kelas', group: 'master', label: 'Data Master Kelas', desc: 'Daftar nama kelas master.' },
  { key: 'tahun_ajaran', group: 'master', label: 'Tahun Ajaran (Non-Aktif)', desc: 'Menghapus tahun ajaran non-aktif; tahun ajaran aktif tetap dipertahankan.' },
] as const;

type TruncatableKey = (typeof TRUNCATABLE_TABLES)[number]['key'];
const TRUNCATABLE_KEY_SET = new Set<string>(TRUNCATABLE_TABLES.map((t) => t.key));

function getTableCount(key: TruncatableKey): number {
  const db = getDb();
  switch (key) {
    case 'pembayaran': return countPembayaran();
    case 'pemasukan': return countKas('pemasukan');
    case 'pengeluaran': return countKas('pengeluaran');
    case 'receipt_seq': return Object.keys(db.receipt_seq).length;
    case 'siswa': return db.siswa.length;
    case 'kelas_siswa': return db.kelas_siswa.length;
    case 'sync_queue': return getQueueCounts().total_count;
    case 'audit_logs': return countAuditLogs();
    case 'jenis_bayar': return db.jenis_bayar.filter((j) => j.id !== 'SPP' && !j.is_spp).length;
    case 'jenis_masuk': return db.jenis_masuk.length;
    case 'jenis_keluar': return db.jenis_keluar.length;
    case 'jenjang': return db.jenjang.length;
    case 'kelas': return (db.kelas || []).length;
    case 'tahun_ajaran': return db.tahun_ajaran.filter((t) => !t.is_active).length;
  }
}

router.get('/api/admin/db-tables', requireAuth, requireRoles('superadmin'), (_req, res) => {
  res.json(TRUNCATABLE_TABLES.map((t) => ({ ...t, count: getTableCount(t.key) })));
});

const truncateSchema = z.object({
  tables: z.array(z.string().min(1).max(40)).min(1),
  confirm_text: z.string(),
  password: z.string().min(1).max(200),
});

router.post('/api/admin/truncate-tables', requireAuth, requireRoles('superadmin'), async (req, res) => {
  const parsed = truncateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilih minimal satu tabel dan masukkan password Super Admin.' });
    return;
  }
  if (parsed.data.confirm_text.trim().toUpperCase() !== 'KOSONGKAN') {
    res.status(400).json({ error: 'Ketik persis kata KOSONGKAN untuk mengonfirmasi penghapusan.' });
    return;
  }

  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth!.userId);
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  let passOk = false;
  if (user && verifyPassword(parsed.data.password, user.password_hash)) {
    passOk = true;
  } else if (envPass && req.auth!.username === 'superadmin') {
    const a = Buffer.from(parsed.data.password);
    const b = Buffer.from(envPass);
    passOk = a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (!passOk) {
    res.status(403).json({ error: 'Password Super Admin tidak sesuai.' });
    return;
  }

  const selected = [...new Set(parsed.data.tables)].filter((k): k is TruncatableKey =>
    TRUNCATABLE_KEY_SET.has(k)
  );
  if (selected.length === 0) {
    res.status(400).json({ error: 'Tidak ada tabel valid yang dipilih.' });
    return;
  }

  const results: Array<{ key: TruncatableKey; label: string; removed: number }> = [];
  let auditCleared = false;

  for (const key of selected) {
    const meta = TRUNCATABLE_TABLES.find((t) => t.key === key)!;
    const before = getTableCount(key);
    switch (key) {
      case 'pembayaran': truncatePembayaran(); break;
      case 'pemasukan': truncateKas('pemasukan'); break;
      case 'pengeluaran': truncateKas('pengeluaran'); break;
      case 'receipt_seq': db.receipt_seq = {}; break;
      case 'siswa': db.siswa = []; break;
      case 'kelas_siswa': db.kelas_siswa = []; break;
      case 'sync_queue': clearAllQueue(); break;
      case 'audit_logs': truncateAuditLogs(); auditCleared = true; break;
      case 'jenis_bayar': db.jenis_bayar = db.jenis_bayar.filter((j) => j.id === 'SPP' || j.is_spp); break;
      case 'jenis_masuk': db.jenis_masuk = []; break;
      case 'jenis_keluar': db.jenis_keluar = []; break;
      case 'jenjang': db.jenjang = []; break;
      case 'kelas': db.kelas = []; break;
      case 'tahun_ajaran': db.tahun_ajaran = db.tahun_ajaran.filter((t) => t.is_active); break;
    }
    results.push({ key, label: meta.label, removed: before });
  }

  const totalRemoved = results.reduce((sum, r) => sum + r.removed, 0);
  const summaryTxt = results.map((r) => `${r.key} (${r.removed})`).join(', ');
  saveDb();

  const remote = await runRemoteTruncate(selected);
  const remoteNote = remote.ok
    ? remote.skipped
      ? 'aaPanel dilewati'
      : `aaPanel dikosongkan (${remote.total_removed})`
    : `aaPanel gagal/dilewati: ${remote.message}`;

  writeAudit(
    req.auth!,
    'TRUNCATE_DB',
    'sistem',
    auditCleared
      ? `Mengosongkan tabel termasuk audit_logs: ${summaryTxt} · ${remoteNote}`
      : `Mengosongkan tabel DB: ${summaryTxt} · ${remoteNote}`
  );
  saveDb();

  res.json({ ok: true, total_removed: totalRemoved, tables: results, remote });
});

export default router;
