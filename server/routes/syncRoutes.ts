import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { z } from 'zod';
import type { IntervalMode } from '../../src/types';
import { getDb, saveDb, writeAudit } from '../db';
import { validateSyncEndpointUrl } from '../security';
import {
  getSyncStatusPublic,
  pauseSync,
  restartSyncScheduler,
  resumeSync,
  runFullSnapshotPush,
  runPullOrRestore,
  runPushSync,
} from '../syncWorker';
import { requireAuth, requireRoles } from '../http/auth';
import { forEachKasChunk, forEachPembayaranChunk } from '../txRepo';

const router = Router();

const syncConfigSchema = z.object({
  endpoint_url: z.string().max(300),
  api_token: z.string().max(200).optional(),
  interval_mode: z.enum(['manual', '1m', '5m', '15m', '30m', '1h', '6h', '1d', '3d', '7d']),
  auto_sync_enabled: z.boolean(),
  offline_simulation: z.boolean(),
});

const SYNC_BUNDLE_FILES: Record<string, string> = {
  'api_sync.php': 'api_sync.php',
  'config.example.php': 'config.example.php',
  'schema_mysql.sql': 'schema_mysql.sql',
  'README_AAPANEL.md': 'README_AAPANEL.md',
};

router.get('/api/sync/status', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (_req, res) => {
  res.json(getSyncStatusPublic());
});

router.put('/api/sync/config', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const parsed = syncConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Konfigurasi sinkronisasi tidak valid.' });
    return;
  }
  if (parsed.data.endpoint_url.trim()) {
    const check = validateSyncEndpointUrl(parsed.data.endpoint_url);
    if (!check.ok) {
      res.status(400).json({ error: check.reason });
      return;
    }
  }
  const db = getDb();
  db.sync_config.endpoint_url = parsed.data.endpoint_url.trim();
  if (parsed.data.api_token && parsed.data.api_token.trim() !== '') {
    db.sync_config.api_token = parsed.data.api_token.trim();
  }
  db.sync_config.interval_mode = parsed.data.interval_mode as IntervalMode;
  db.sync_config.auto_sync_enabled = parsed.data.auto_sync_enabled;
  db.sync_config.offline_simulation = parsed.data.offline_simulation;
  if (parsed.data.offline_simulation) {
    db.sync_config.last_status = 'offline';
    db.sync_config.last_message = 'Mode Offline aktif — transaksi ditampung di lokal.';
  }
  writeAudit(
    req.auth!,
    'SYNC_CONFIG',
    'sinkronisasi',
    `Interval: ${parsed.data.interval_mode}, auto: ${parsed.data.auto_sync_enabled ? 'aktif' : 'nonaktif'}`
  );
  saveDb();
  restartSyncScheduler();
  res.json(getSyncStatusPublic());
});

router.post('/api/sync/generate-token', requireAuth, requireRoles('superadmin', 'admin'), (_req, res) => {
  const token = `ks_${crypto.randomBytes(24).toString('hex')}`;
  res.json({ ok: true, token });
});

router.post('/api/sync/push', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), async (_req, res) => {
  const result = await runPushSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});

router.post('/api/sync/snapshot', requireAuth, requireRoles('superadmin', 'admin'), async (_req, res) => {
  const result = await runFullSnapshotPush();
  res.json({ ...result, status: getSyncStatusPublic() });
});

router.post('/api/sync/pause', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (_req, res) => {
  const result = pauseSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});

router.post('/api/sync/resume', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (_req, res) => {
  const result = resumeSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});

router.post('/api/sync/pull', requireAuth, requireRoles('superadmin', 'admin'), async (req, res) => {
  const mode = req.body?.mode === 'restore' ? 'restore' : 'pull';
  const result = await runPullOrRestore(mode);
  if (result.ok) {
    writeAudit(req.auth!, mode === 'restore' ? 'RESTORE_CLOUD' : 'PULL_CLOUD', 'sinkronisasi', result.message);
    saveDb();
  }
  res.json({ ...result, status: getSyncStatusPublic() });
});

router.get('/api/sync/backup-local', requireAuth, requireRoles('superadmin', 'admin'), async (_req, res) => {
  const db = getDb();
  const dateStr = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="backup-kassekolah-${dateStr}.json"`);

  try {
    const headerObj = {
      version: db.version,
      exported_at: new Date().toISOString(),
      school_profile: db.school_profile,
      jenjang: db.jenjang,
      kelas: db.kelas || [],
      tahun_ajaran: db.tahun_ajaran,
      bulan_akademik: db.bulan_akademik,
      jenis_bayar: db.jenis_bayar,
      jenis_masuk: db.jenis_masuk,
      jenis_keluar: db.jenis_keluar,
      siswa: db.siswa,
      kelas_siswa: db.kelas_siswa,
    };
    const prefix = JSON.stringify(headerObj).slice(0, -1);
    res.write(`${prefix},"pembayaran":[`);

    const streamArray = async <T,>(
      runner: (chunkSize: number, cb: (rows: T[]) => Promise<void> | void) => Promise<void>
    ) => {
      let first = true;
      await runner(1000, (rows) => {
        if (rows.length === 0) return;
        const piece = rows.map((r) => JSON.stringify(r)).join(',');
        res.write(first ? piece : `,${piece}`);
        first = false;
      });
    };

    await streamArray((size, cb) => forEachPembayaranChunk(size, cb));
    res.write('],"pemasukan":[');
    await streamArray((size, cb) => forEachKasChunk('pemasukan', size, cb));
    res.write('],"pengeluaran":[');
    await streamArray((size, cb) => forEachKasChunk('pengeluaran', size, cb));
    res.end(']}');
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membuat backup lokal.' });
    } else {
      res.end();
    }
  }
});

router.get('/api/sync/bundle/:file', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const allowed = SYNC_BUNDLE_FILES[req.params.file];
  if (!allowed) {
    res.status(404).json({ error: 'File tidak tersedia.' });
    return;
  }
  const baseDir = path.resolve(process.cwd(), 'sync-aapanel');
  const fullPath = path.resolve(baseDir, allowed);
  if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'File belum ditemukan di server.' });
    return;
  }
  res.setHeader('Content-Disposition', `attachment; filename="${allowed}"`);
  res.sendFile(fullPath);
});

export default router;
