import crypto from 'crypto';
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import writeXlsxFile, { type Feature, type FileContent, type Row } from 'write-excel-file/node';
import { insertElementMarkupAccordingToOrderOfSiblings } from 'write-excel-file/utility';
import { DEFAULT_PRINT_SETTINGS, type IntervalMode, type Pembayaran, type ReceiptData, type TahunAjaran, type UserRole } from './src/types';
import {
  buildKelasId,
  consumeLegacyJsonQueue,
  createUserRecord,
  enqueueSync,
  enqueueSyncBatch,
  getDb,
  type SyncBatchEntry,
  getDefaultQueueDir,
  getMainDbPath,
  getPublicUser,
  initMainDb,
  nextReceiptCode,
  reconfigureMainDbDir,
  removeLegacyJsonDbFile,
  saveDb,
  seedSyntheticDemoData,
  writeAudit,
} from './server/db';
import {
  deleteArchiveFile,
  getAppDbPageStats,
  getArchiveDir,
  listArchiveFiles,
  readArchiveFile,
  vacuumAppDb,
  writeArchiveFile,
} from './server/appDb';
import {
  clearAllQueue,
  getQueueCounts,
  getQueueDbFileSize,
  initSyncQueueDb,
  migrateLegacyJsonQueue,
  reconfigureQueueDbDir,
  vacuumQueueDb,
} from './server/syncQueueDb';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  createSession,
  deleteSession,
  deleteSessionsForUser,
  getSession,
  hashPassword,
  parseBearerToken,
  parseCookieHeader,
  validateSyncEndpointUrl,
  verifyPassword,
  type SessionRecord,
} from './server/security';
import {
  getSyncStatusPublic,
  pauseSync,
  restartSyncScheduler,
  resumeSync,
  runFullSnapshotPush,
  runPullOrRestore,
  runPushSync,
  runRemoteTruncate,
} from './server/syncWorker';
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
} from './server/legacyImporter';

declare global {
  namespace Express {
    interface Request {
      auth?: SessionRecord;
    }
  }
}

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
const defaultJsonParser = express.json({ limit: '10mb' });
app.use((req, res, next) => {
  if (
    req.path === '/api/legacy/parse-dump' ||
    req.path === '/api/legacy/import-dump' ||
    req.path === '/api/legacy/upload-dump'
  ) {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});

// Security headers (iframe-safe)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

function isSecureRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || proto.includes('https');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isSecureRequest(req);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isSecureRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function extractRequestToken(req: Request): string | null {
  return (
    parseBearerToken(req.headers.authorization) ||
    parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME)
  );
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractRequestToken(req);
  const sess = getSession(token);
  if (!sess) {
    res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.' });
    return;
  }
  req.auth = sess;
  next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'Anda tidak memiliki izin untuk tindakan ini.' });
      return;
    }
    next();
  };
}

function enrichPembayaran(rows: Pembayaran[]) {
  const db = getDb();
  const siswaMap = new Map(db.siswa.map((s) => [s.nis, s.nama]));
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));
  return rows.map((r) => ({
    ...r,
    siswa_nama: siswaMap.get(r.nis) || r.nis,
    jenis_nama: jenisMap.get(r.jenis) || r.jenis,
    bulan_nama: r.id_bulan ? bulanMap.get(r.id_bulan) || r.id_bulan : undefined,
    user_nama: userMap.get(r.user_id) || 'Petugas',
  }));
}

function formatReceiptCode(rawKode: string, fallbackTanggal?: string): string {
  const clean = String(rawKode || '').trim();
  const fallbackYmd = String(fallbackTanggal || '').slice(0, 10).replace(/-/g, '');

  const alreadyFullTr = /^TR(\d{8})(\d+)$/i.exec(clean);
  if (alreadyFullTr) {
    return `TR${alreadyFullTr[1]}${alreadyFullTr[2].padStart(4, '0')}`;
  }
  const kwDash = /^KW-(\d{8})-(\d+)$/i.exec(clean);
  if (kwDash) {
    return `TR${kwDash[1]}${kwDash[2].padStart(4, '0')}`;
  }
  const shortTr = /^TR(\d+)$/i.exec(clean);
  if (shortTr) {
    return `TR${fallbackYmd}${shortTr[1].padStart(4, '0')}`;
  }
  const trailingDigits = /(\d+)$/.exec(clean);
  if (trailingDigits) {
    return `TR${fallbackYmd}${trailingDigits[1].slice(-4).padStart(4, '0')}`;
  }
  return `TR${fallbackYmd}0001`;
}

function deriveSemester(
  rows: Pembayaran[],
  bulanUrutanMap: Map<string, number>
): 'Ganjil' | 'Genap' {
  const first = rows[0];
  if (rows.length === 1 && first.id_bulan) {
    const urutan = bulanUrutanMap.get(first.id_bulan);
    if (urutan !== undefined) {
      return urutan <= 6 ? 'Ganjil' : 'Genap';
    }
  }
  const monthPart = Number(String(first.tanggal || '').slice(5, 7));
  if (Number.isFinite(monthPart) && monthPart >= 1 && monthPart <= 12) {
    return monthPart >= 7 ? 'Ganjil' : 'Genap';
  }
  return 'Ganjil';
}

function buildReceiptFromRows(rows: Pembayaran[], kodeOverride?: string): ReceiptData | null {
  if (rows.length === 0) return null;
  const db = getDb();
  const first = rows[0];
  const siswa = db.siswa.find((s) => s.nis === first.nis);
  const jenjang = db.jenjang.find((j) => j.id === first.id_jenjang);
  const tahun = db.tahun_ajaran.find((t) => t.id === first.id_tahun);
  const user = db.users.find((u) => u.id === first.user_id);
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const bulanUrutanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.urutan]));

  const items = rows.map((r) => ({
    label:
      r.jenis === 'SPP' && r.id_bulan
        ? `SPP ${bulanMap.get(r.id_bulan) || r.id_bulan}`
        : jenisMap.get(r.jenis) || r.jenis,
    keterangan: r.keterangan || '',
    nominal: r.nominal,
  }));

  return {
    kode_transaksi: formatReceiptCode(kodeOverride || first.kode_transaksi, first.tanggal),
    tanggal: first.tanggal,
    kasir: user?.nama_lengkap || 'Petugas',
    nis: first.nis,
    nama_siswa: siswa?.nama || first.nis,
    jenjang: jenjang?.nama || first.id_jenjang,
    kelas: first.ket_kelas || siswa?.kelas || '-',
    semester: deriveSemester(rows, bulanUrutanMap),
    tahun_ajaran: tahun?.label || first.id_tahun,
    items,
    total: items.reduce((sum, i) => sum + i.nominal, 0),
  };
}

function buildReceiptFromCode(kodeTransaksi: string): ReceiptData | null {
  const db = getDb();
  const rows = db.pembayaran.filter((p) => !p.deleted_at && p.kode_transaksi === kodeTransaksi);
  return buildReceiptFromRows(rows);
}

// ---------- Health ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// ---------- Auth & First-Run Setup ----------
app.get('/api/auth/status', (_req, res) => {
  const db = getDb();
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  const hasAdmin = db.users.some((u) => u.role === 'superadmin');
  res.json({
    setup_required: !db.setup_claimed && !envPass && !hasAdmin,
    app_name: db.school_profile.app_name || 'KasSekolah',
    school_name: db.school_profile.nama_sekolah,
    logo_url: db.school_profile.logo_url || '',
    default_queue_dir: getDefaultQueueDir(),
    has_demo_data: db.siswa.length > 0,
  });
});

const setupSchema = z.object({
  nama_sekolah: z.string().min(3).max(100),
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z.string().min(2).max(60),
  password: z.string().min(6).max(100),
  sqlite_dir: z.string().max(400).optional(),
  load_demo_data: z.boolean().optional(),
});

app.post('/api/auth/setup', async (req, res) => {
  const db = getDb();
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (db.setup_claimed || envPass || db.users.some((u) => u.role === 'superadmin')) {
    res.status(409).json({ error: 'Setup awal sudah pernah dilakukan.' });
    return;
  }
  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data setup tidak valid. Password minimal 6 karakter.' });
    return;
  }
  const { nama_sekolah, username, nama_lengkap, password, sqlite_dir, load_demo_data } = parsed.data;

  if (sqlite_dir && sqlite_dir.trim()) {
    const targetDir = sqlite_dir.trim();
    const movedQueue = await reconfigureQueueDbDir(targetDir);
    if (!movedQueue.ok) {
      res.status(400).json({ error: movedQueue.error || 'Direktori SQLite tidak valid.' });
      return;
    }
    const movedMain = await reconfigureMainDbDir(movedQueue.dir);
    if (!movedMain.ok) {
      res.status(400).json({ error: movedMain.error || 'Direktori database utama tidak valid.' });
      return;
    }
    db.sync_config.queue_db_dir = movedQueue.dir;
  } else {
    db.sync_config.queue_db_dir = getDefaultQueueDir();
  }

  const adminUser = createUserRecord({
    username,
    nama_lengkap,
    password,
    role: 'superadmin',
  });
  db.users.push(adminUser);
  db.school_profile.nama_sekolah = nama_sekolah.trim();
  db.school_profile.updated_at = new Date().toISOString();
  db.setup_claimed = true;

  const actor = {
    userId: adminUser.id,
    username: adminUser.username,
    namaLengkap: adminUser.nama_lengkap,
    role: adminUser.role,
  };
  writeAudit(
    actor,
    'SETUP_AWAL',
    'sistem',
    `Inisialisasi sekolah "${nama_sekolah.trim()}" oleh ${username} (Direktori SQLite: ${db.sync_config.queue_db_dir}).`
  );

  if (load_demo_data) {
    seedSyntheticDemoData(actor);
  } else {
    saveDb();
  }

  const sess = createSession(adminUser);
  setSessionCookie(req, res, sess.token);
  res.json({
    token: sess.token,
    user: getPublicUser(adminUser),
  });
});

const loginSchema = z.object({
  username: z.string().min(1).max(60),
  password: z.string().min(1).max(120),
});

app.post('/api/auth/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username dan password wajib diisi.' });
    return;
  }
  const username = parsed.data.username.trim().toLowerCase();
  const password = parsed.data.password;
  const db = getDb();

  // Optional env ADMIN_PASSCODE override for superadmin
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass && username === 'superadmin') {
    const a = Buffer.from(password);
    const b = Buffer.from(envPass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      let sup = db.users.find((u) => u.username === 'superadmin');
      if (!sup) {
        sup = createUserRecord({
          username: 'superadmin',
          nama_lengkap: 'Super Admin',
          password: envPass,
          role: 'superadmin',
        });
        db.users.push(sup);
        db.setup_claimed = true;
        saveDb();
      }
      const sess = createSession(sup);
      setSessionCookie(req, res, sess.token);
      res.json({ token: sess.token, user: getPublicUser(sup) });
      return;
    }
  }

  const user = db.users.find((u) => u.username === username && u.active);
  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Username atau password salah.' });
    return;
  }

  const sess = createSession(user);
  setSessionCookie(req, res, sess.token);
  writeAudit(
    { userId: user.id, username: user.username, namaLengkap: user.nama_lengkap, role: user.role },
    'LOGIN',
    'auth',
    `Masuk sebagai ${user.role}`
  );
  saveDb();

  res.json({
    token: sess.token,
    user: getPublicUser(user),
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractRequestToken(req);
  deleteSession(token);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth!.userId);
  if (!user || !user.active) {
    res.status(401).json({ error: 'Akun tidak ditemukan atau nonaktif.' });
    return;
  }
  res.json({ user: getPublicUser(user) });
});

const changePasswordSchema = z.object({
  old_password: z.string().min(1),
  new_password: z.string().min(6).max(100),
});

app.post('/api/auth/change-password', requireAuth, (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth!.userId);
  if (!user || !verifyPassword(parsed.data.old_password, user.password_hash)) {
    res.status(400).json({ error: 'Password lama tidak sesuai.' });
    return;
  }
  user.password_hash = hashPassword(parsed.data.new_password);
  user.updated_at = new Date().toISOString();
  writeAudit(req.auth!, 'UBAH_PASSWORD', 'auth', `User ${user.username} memperbarui password.`);
  saveDb();
  res.json({ ok: true });
});

// ---------- Master Data ----------
app.get('/api/master', requireAuth, (_req, res) => {
  const db = getDb();
  res.json({
    profile: db.school_profile,
    jenjang: db.jenjang,
    kelas: [...(db.kelas || [])].sort((a, b) => a.nama.localeCompare(b.nama)),
    tahun_ajaran: db.tahun_ajaran,
    bulan_akademik: db.bulan_akademik,
    jenis_bayar: db.jenis_bayar,
    jenis_masuk: db.jenis_masuk,
    jenis_keluar: db.jenis_keluar,
  });
});

const profileSchema = z.object({
  app_name: z.string().trim().min(2).max(50).optional(),
  nama_sekolah: z.string().min(2).max(100),
  alamat_singkat: z.string().max(160),
  telepon: z.string().max(40),
  header_kop: z.string().max(120),
  footer_kwitansi: z.string().max(160),
  logo_url: z.string().max(750000).optional(),
});

function isSafeLogoUrl(url?: string): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/webp;base64,')
  );
}

app.put('/api/master/profile', requireAuth, requireRoles('superadmin'), (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data profil sekolah tidak valid (nama aplikasi 2–50 karakter, logo maks. ~500KB).' });
    return;
  }
  if (!isSafeLogoUrl(parsed.data.logo_url)) {
    res.status(400).json({ error: 'Format logo harus berupa PNG, JPG, atau WebP.' });
    return;
  }
  const db = getDb();
  db.school_profile = {
    ...db.school_profile,
    ...parsed.data,
    app_name: parsed.data.app_name?.trim() || db.school_profile.app_name || 'KasSekolah',
    logo_url: parsed.data.logo_url !== undefined ? parsed.data.logo_url.trim() : db.school_profile.logo_url,
    updated_at: new Date().toISOString(),
  };
  enqueueSync('school_profile', '1', 'upsert', db.school_profile as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'UPDATE', 'profil', 'Memperbarui nama aplikasi, profil, logo, & kop kwitansi sekolah.');
  saveDb();
  res.json(db.school_profile);
});

const printSettingsSchema = z.object({
  thermal: z.object({
    paper_width_mm: z.number().min(48).max(110),
    content_width_mm: z.number().min(40).max(106),
    margin_top_mm: z.number().min(0).max(30),
    margin_right_mm: z.number().min(0).max(30),
    margin_bottom_mm: z.number().min(0).max(30),
    margin_left_mm: z.number().min(0).max(30),
    font_size_px: z.number().min(8).max(18),
    show_logo: z.boolean(),
    show_footer: z.boolean(),
  }),
  a4: z.object({
    paper_size: z.enum(['A4', 'F4', 'Letter']),
    orientation: z.enum(['portrait', 'landscape']),
    margin_top_mm: z.number().min(0).max(50),
    margin_right_mm: z.number().min(0).max(50),
    margin_bottom_mm: z.number().min(0).max(50),
    margin_left_mm: z.number().min(0).max(50),
    font_size_px: z.number().min(8).max(16),
    show_logo: z.boolean(),
    show_kop: z.boolean(),
  }),
});

app.put('/api/master/print-settings', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const parsed = printSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pengaturan cetak tidak valid. Periksa batas ukuran kertas, margin, dan font.' });
    return;
  }
  const db = getDb();
  const nextSettings = {
    thermal: {
      ...DEFAULT_PRINT_SETTINGS.thermal,
      ...parsed.data.thermal,
      content_width_mm: Math.min(parsed.data.thermal.content_width_mm, parsed.data.thermal.paper_width_mm),
    },
    a4: {
      ...DEFAULT_PRINT_SETTINGS.a4,
      ...parsed.data.a4,
    },
  };
  db.school_profile.print_settings = nextSettings;
  db.school_profile.updated_at = new Date().toISOString();
  enqueueSync('school_profile', '1', 'upsert', db.school_profile as unknown as Record<string, unknown>);
  writeAudit(
    req.auth!,
    'UPDATE',
    'pengaturan_cetak',
    `Memperbarui pengaturan cetak Thermal (${nextSettings.thermal.paper_width_mm}mm) & ${nextSettings.a4.paper_size} (${nextSettings.a4.orientation}).`
  );
  saveDb();
  res.json(nextSettings);
});

const simpleMasterSchema = z.object({
  id: z.string().min(1).max(12).regex(/^[a-zA-Z0-9_-]+$/),
  nama: z.string().min(1).max(80),
  nominal_default: z.number().int().min(0).optional(),
  ket: z.string().max(120).optional(),
  is_spp: z.boolean().optional(),
});

app.post('/api/master/:type', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const type = req.params.type;
  const db = getDb();

  if (type === 'jenjang') {
    const parsed = z
      .object({
        id: z.string().min(2).max(10),
        nama: z.string().min(1).max(60),
        is_active: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Data jenjang tidak valid.' });
    const id = parsed.data.id.trim().toUpperCase();
    const idx = db.jenjang.findIndex((j) => j.id === id);
    const existingActive = idx >= 0 ? db.jenjang[idx].is_active !== false : true;
    const rec = {
      id,
      nama: parsed.data.nama.trim(),
      is_active: parsed.data.is_active !== undefined ? parsed.data.is_active : existingActive,
    };
    if (idx >= 0) db.jenjang[idx] = rec;
    else db.jenjang.push(rec);
    enqueueSync('jenjang', rec.id, 'upsert', rec);
    writeAudit(req.auth!, idx >= 0 ? 'UPDATE' : 'CREATE', 'jenjang', `${rec.id} - ${rec.nama} (${rec.is_active ? 'Aktif' : 'Nonaktif'})`);
    saveDb();
    return void res.json(rec);
  }

  if (type === 'kelas') {
    const parsed = z
      .object({
        id: z.string().max(30).optional(),
        nama: z.string().trim().min(1).max(40),
        id_jenjang: z.string().max(12).optional(),
        is_active: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Data kelas tidak valid.' });
    if (!Array.isArray(db.kelas)) db.kelas = [];
    const namaClean = parsed.data.nama.trim();
    const rawId = parsed.data.id?.trim().toUpperCase() || '';
    const existingById = rawId ? db.kelas.find((k) => k.id === rawId) : undefined;
    const dupByName = db.kelas.find(
      (k) => k.nama.trim().toLowerCase() === namaClean.toLowerCase() && k.id !== (existingById?.id || '')
    );
    if (dupByName) {
      return void res.status(409).json({ error: `Nama kelas "${namaClean}" sudah ada.` });
    }
    let id = existingById?.id || rawId || buildKelasId(namaClean);
    if (!existingById && db.kelas.some((k) => k.id === id)) {
      let seq = 2;
      const base = id.slice(0, 16);
      while (db.kelas.some((k) => k.id === `${base}-${seq}`)) seq++;
      id = `${base}-${seq}`;
    }
    const rec = {
      id,
      nama: namaClean,
      id_jenjang: parsed.data.id_jenjang?.trim().toUpperCase() || '',
      is_active: parsed.data.is_active !== undefined ? parsed.data.is_active : existingById ? existingById.is_active !== false : true,
    };
    const idx = db.kelas.findIndex((k) => k.id === rec.id);
    if (idx >= 0) db.kelas[idx] = rec;
    else db.kelas.push(rec);
    writeAudit(
      req.auth!,
      idx >= 0 ? 'UPDATE' : 'CREATE',
      'kelas',
      `${rec.id} - ${rec.nama}${rec.id_jenjang ? ` (${rec.id_jenjang})` : ''}`
    );
    saveDb();
    return void res.json(rec);
  }

  if (type === 'tahun_ajaran') {
    const parsed = z
      .object({ id: z.string().min(3).max(12), label: z.string().min(4).max(30), is_active: z.boolean().optional() })
      .safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Data tahun ajaran tidak valid.' });
    const hasAnyActive = db.tahun_ajaran.some((t) => t.is_active && t.id !== parsed.data.id.trim().toUpperCase());
    const rec = {
      id: parsed.data.id.trim().toUpperCase(),
      label: parsed.data.label.trim(),
      is_active: parsed.data.is_active !== undefined ? Boolean(parsed.data.is_active) : !hasAnyActive,
    };
    if (!rec.is_active && !hasAnyActive) {
      rec.is_active = true;
    }
    if (rec.is_active) {
      db.tahun_ajaran.forEach((t) => {
        if (t.id !== rec.id) t.is_active = false;
      });
    }
    const idx = db.tahun_ajaran.findIndex((t) => t.id === rec.id);
    if (idx >= 0) db.tahun_ajaran[idx] = rec;
    else db.tahun_ajaran.push(rec);
    enqueueSync('tahun_ajaran', rec.id, 'upsert', rec);
    writeAudit(req.auth!, idx >= 0 ? 'UPDATE' : 'CREATE', 'tahun_ajaran', `${rec.id} - ${rec.label}${rec.is_active ? ' (Aktif)' : ''}`);
    saveDb();
    return void res.json(rec);
  }

  if (type === 'jenis_bayar' || type === 'jenis_masuk' || type === 'jenis_keluar') {
    const parsed = simpleMasterSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'Data master keuangan tidak valid.' });
    const normalizedId =
      type === 'jenis_bayar' && parsed.data.id.toUpperCase() === 'SP'
        ? 'SPP'
        : parsed.data.id.trim().toUpperCase();
    const rec = {
      id: normalizedId,
      nama: parsed.data.nama.trim(),
      nominal_default: parsed.data.nominal_default ?? 0,
      ket: parsed.data.ket?.trim() || '',
      ...(type === 'jenis_bayar' ? { is_spp: normalizedId === 'SPP' || Boolean(parsed.data.is_spp) } : {}),
    };
    const arr = db[type] as Array<{ id: string; nama: string; nominal_default: number; ket: string }>;
    const idx = arr.findIndex((x) => x.id === rec.id);
    if (idx >= 0) arr[idx] = rec;
    else arr.push(rec);
    enqueueSync(type, rec.id, 'upsert', rec as unknown as Record<string, unknown>);
    writeAudit(req.auth!, idx >= 0 ? 'UPDATE' : 'CREATE', type, `${rec.id} - ${rec.nama}`);
    saveDb();
    return void res.json(rec);
  }

  res.status(404).json({ error: 'Jenis master tidak dikenali.' });
});

app.patch('/api/master/jenjang/:id/toggle', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = db.jenjang.find((j) => j.id === id);
  if (!target) {
    res.status(404).json({ error: 'Jenjang tidak ditemukan.' });
    return;
  }
  const parsed = z.object({ is_active: z.boolean().optional() }).safeParse(req.body || {});
  const nextState = parsed.success && parsed.data.is_active !== undefined
    ? parsed.data.is_active
    : target.is_active === false;
  target.is_active = nextState;
  enqueueSync('jenjang', target.id, 'upsert', target as unknown as Record<string, unknown>);
  writeAudit(
    req.auth!,
    'TOGGLE_STATUS',
    'jenjang',
    `Mengubah status jenjang ${target.id} (${target.nama}) menjadi ${nextState ? 'Aktif' : 'Nonaktif'}.`
  );
  saveDb();
  res.json(target);
});

app.patch('/api/master/kelas/:id/toggle', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = (db.kelas || []).find((k) => k.id.toUpperCase() === id);
  if (!target) {
    res.status(404).json({ error: 'Kelas tidak ditemukan.' });
    return;
  }
  const parsed = z.object({ is_active: z.boolean().optional() }).safeParse(req.body || {});
  const nextState =
    parsed.success && parsed.data.is_active !== undefined
      ? parsed.data.is_active
      : target.is_active === false;
  target.is_active = nextState;
  writeAudit(
    req.auth!,
    'TOGGLE_STATUS',
    'kelas',
    `Mengubah status kelas ${target.nama} menjadi ${nextState ? 'Aktif' : 'Nonaktif'}.`
  );
  saveDb();
  res.json(target);
});

app.patch('/api/master/tahun_ajaran/:id/activate', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const db = getDb();
  const target = db.tahun_ajaran.find((t) => t.id.toUpperCase() === id);
  if (!target) {
    res.status(404).json({ error: 'Tahun ajaran tidak ditemukan.' });
    return;
  }
  db.tahun_ajaran.forEach((t) => {
    const nextActive = t.id === target.id;
    if (t.is_active !== nextActive) {
      t.is_active = nextActive;
      enqueueSync('tahun_ajaran', t.id, 'upsert', t as unknown as Record<string, unknown>);
    }
  });
  writeAudit(
    req.auth!,
    'ACTIVATE_TA',
    'tahun_ajaran',
    `Menjadikan ${target.id} (${target.label}) sebagai Tahun Ajaran Aktif (default transaksi).`
  );
  saveDb();
  res.json(target);
});

app.delete('/api/master/:type/:id', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const { type, id } = req.params;
  const db = getDb();
  if (type === 'jenis_bayar' && id === 'SPP') {
    res.status(400).json({ error: 'Kode SPP adalah pos utama dan tidak boleh dihapus.' });
    return;
  }
  if (type === 'tahun_ajaran') {
    const target = db.tahun_ajaran.find((t) => t.id === id);
    if (target?.is_active) {
      res.status(400).json({ error: 'Tahun ajaran aktif tidak boleh dihapus. Aktifkan tahun ajaran lain terlebih dahulu.' });
      return;
    }
  }
  const allowed = ['jenjang', 'kelas', 'tahun_ajaran', 'jenis_bayar', 'jenis_masuk', 'jenis_keluar'] as const;
  if (!allowed.includes(type as (typeof allowed)[number])) {
    res.status(404).json({ error: 'Jenis master tidak dikenali.' });
    return;
  }
  const key = type as (typeof allowed)[number];
  const arr = db[key] as Array<{ id: string }>;
  const idx = arr.findIndex((x) => x.id === id);
  if (idx < 0) {
    res.status(404).json({ error: 'Data tidak ditemukan.' });
    return;
  }
  arr.splice(idx, 1);
  writeAudit(req.auth!, 'DELETE', type, `Menghapus kode ${id}`);
  saveDb();
  res.json({ ok: true });
});

app.post('/api/master/:type/batch-delete', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const type = req.params.type;
  const allowed = ['jenjang', 'kelas', 'tahun_ajaran', 'jenis_bayar', 'jenis_masuk', 'jenis_keluar'] as const;
  if (!allowed.includes(type as (typeof allowed)[number])) {
    res.status(404).json({ error: 'Jenis master tidak dikenali.' });
    return;
  }
  const parsed = z.object({ ids: z.array(z.string().min(1)).min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilih minimal 1 data master untuk dihapus.' });
    return;
  }
  const db = getDb();
  const key = type as (typeof allowed)[number];
  const arr = db[key] as Array<{ id: string; is_active?: boolean }>;
  const targetSet = new Set(parsed.data.ids.map((x) => x.trim()));
  let deleted = 0;
  let skipped = 0;
  const kept: typeof arr = [];

  for (const item of arr) {
    if (!targetSet.has(item.id)) {
      kept.push(item);
      continue;
    }
    if ((type === 'jenis_bayar' && item.id === 'SPP') || (type === 'tahun_ajaran' && item.is_active)) {
      kept.push(item);
      skipped++;
      continue;
    }
    deleted++;
  }

  if (deleted > 0) {
    (db[key] as unknown) = kept;
    writeAudit(
      req.auth!,
      'BATCH_DELETE',
      type,
      `Menghapus ${deleted} data master${skipped > 0 ? ` (${skipped} dilewati karena dilindungi)` : ''}.`
    );
    saveDb();
  }
  res.json({ ok: true, deleted, skipped });
});

app.post('/api/master/:type/batch-toggle', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const type = req.params.type;
  if (type !== 'jenjang' && type !== 'kelas') {
    res.status(400).json({ error: 'Status aktif massal hanya tersedia untuk Jenjang dan Kelas.' });
    return;
  }
  const parsed = z
    .object({
      ids: z.array(z.string().min(1)).min(1),
      is_active: z.boolean(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parameter batch toggle tidak valid.' });
    return;
  }
  const db = getDb();
  const targetSet = new Set(parsed.data.ids.map((x) => x.trim().toUpperCase()));
  const list = type === 'jenjang' ? db.jenjang : db.kelas || [];
  let updated = 0;
  for (const item of list) {
    if (!targetSet.has(item.id.toUpperCase())) continue;
    item.is_active = parsed.data.is_active;
    if (type === 'jenjang') {
      enqueueSync('jenjang', item.id, 'upsert', item as unknown as Record<string, unknown>);
    }
    updated++;
  }
  if (updated > 0) {
    writeAudit(
      req.auth!,
      'BATCH_TOGGLE',
      type,
      `Mengubah status ${updated} ${type} menjadi ${parsed.data.is_active ? 'Aktif' : 'Nonaktif'}.`
    );
    saveDb();
  }
  res.json({ ok: true, updated });
});

// ---------- Users ----------
app.get('/api/users', requireAuth, requireRoles('superadmin', 'admin'), (_req, res) => {
  const db = getDb();
  res.json(db.users.map(getPublicUser));
});

const createUserSchema = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z.string().min(2).max(60),
  password: z.string().min(6).max(100),
  role: z.enum(['superadmin', 'admin', 'bendahara', 'kepsek', 'ttusaha', 'siswa']),
  nis_link: z.string().max(30).nullable().optional(),
});

app.post('/api/users', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data pengguna tidak valid (password minimal 6 karakter).' });
    return;
  }
  if (parsed.data.role === 'superadmin' && req.auth!.role !== 'superadmin') {
    res.status(403).json({ error: 'Hanya Super Admin yang dapat membuat akun Super Admin.' });
    return;
  }
  const db = getDb();
  const uname = parsed.data.username.trim().toLowerCase();
  if (db.users.some((u) => u.username === uname)) {
    res.status(409).json({ error: 'Username sudah digunakan.' });
    return;
  }
  const rec = createUserRecord(parsed.data);
  db.users.push(rec);
  writeAudit(req.auth!, 'CREATE', 'user', `Menambahkan user ${rec.username} (${rec.role}).`);
  saveDb();
  res.status(201).json(getPublicUser(rec));
});

app.delete('/api/users/:id', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const id = req.params.id;
  if (id === req.auth!.userId) {
    res.status(400).json({ error: 'Tidak dapat menghapus akun yang sedang aktif.' });
    return;
  }
  const db = getDb();
  const idx = db.users.findIndex((u) => u.id === id);
  if (idx < 0) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }
  const target = db.users[idx];
  if (target.role === 'superadmin' && req.auth!.role !== 'superadmin') {
    res.status(403).json({ error: 'Hanya Super Admin yang dapat menghapus akun Super Admin.' });
    return;
  }
  db.users.splice(idx, 1);
  deleteSessionsForUser(id);
  writeAudit(req.auth!, 'DELETE', 'user', `Menghapus user ${target.username}.`);
  saveDb();
  res.json({ ok: true });
});

// ---------- Dashboard ----------
app.get('/api/dashboard', requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth!.role === 'siswa') {
    const nis = req.auth!.nisLink;
    const student = nis ? db.siswa.find((s) => s.nis === nis && !s.deleted_at) : undefined;
    const pays = nis
      ? enrichPembayaran(
          db.pembayaran.filter((p) => !p.deleted_at && p.nis === nis).sort((a, b) => b.tanggal.localeCompare(a.tanggal))
        )
      : [];
    res.json({ student: student || null, payments: pays });
    return;
  }

  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;
  const monthPrefix = todayStr.slice(0, 7);

  const activeSiswa = db.siswa.filter((s) => !s.deleted_at);
  const activePays = db.pembayaran.filter((p) => !p.deleted_at);
  const activeIn = db.pemasukan.filter((p) => !p.deleted_at);
  const activeOut = db.pengeluaran.filter((p) => !p.deleted_at);

  const bayarHariIni = activePays.filter((p) => p.tanggal === todayStr).reduce((s, p) => s + p.nominal, 0);
  const masukLainHariIni = activeIn.filter((p) => p.tanggal === todayStr).reduce((s, p) => s + p.nominal, 0);
  const keluarHariIni = activeOut.filter((p) => p.tanggal === todayStr).reduce((s, p) => s + p.nominal, 0);
  const trxHariIni = activePays.filter((p) => p.tanggal === todayStr).length;

  const bayarBulanIni = activePays.filter((p) => p.tanggal.startsWith(monthPrefix)).reduce((s, p) => s + p.nominal, 0);
  const masukLainBulanIni = activeIn.filter((p) => p.tanggal.startsWith(monthPrefix)).reduce((s, p) => s + p.nominal, 0);
  const keluarBulanIni = activeOut.filter((p) => p.tanggal.startsWith(monthPrefix)).reduce((s, p) => s + p.nominal, 0);

  // 7-day trend
  const trend: Array<{ tanggal: string; label: string; masuk: number; keluar: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const label = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
    const masuk =
      activePays.filter((p) => p.tanggal === key).reduce((s, p) => s + p.nominal, 0) +
      activeIn.filter((p) => p.tanggal === key).reduce((s, p) => s + p.nominal, 0);
    const keluar = activeOut.filter((p) => p.tanggal === key).reduce((s, p) => s + p.nominal, 0);
    trend.push({ tanggal: key, label, masuk, keluar });
  }

  // Breakdown by jenjang (active jenjang + inactive ones that still have historical data)
  const byJenjang = db.jenjang
    .map((j) => ({
      id: j.id,
      nama: j.nama,
      is_active: j.is_active !== false,
      siswa_count: activeSiswa.filter((s) => s.id_jenjang === j.id).length,
      total_bayar: activePays.filter((p) => p.id_jenjang === j.id).reduce((s, p) => s + p.nominal, 0),
    }))
    .filter((j) => j.is_active || j.siswa_count > 0 || j.total_bayar > 0);

  const recentPayments = enrichPembayaran(
    [...activePays].sort((a, b) => (b.tanggal + b.updated_at).localeCompare(a.tanggal + a.updated_at)).slice(0, 8)
  );

  res.json({
    today: todayStr,
    summary: {
      total_siswa: activeSiswa.length,
      masuk_hari_ini: bayarHariIni + masukLainHariIni,
      keluar_hari_ini: keluarHariIni,
      trx_hari_ini: trxHariIni,
      masuk_bulan_ini: bayarBulanIni + masukLainBulanIni,
      keluar_bulan_ini: keluarBulanIni,
      saldo_bulan_ini: bayarBulanIni + masukLainBulanIni - keluarBulanIni,
    },
    trend,
    by_jenjang: byJenjang,
    recent_payments: recentPayments,
    sync_pending: (() => {
      const counts = getQueueCounts();
      return counts.pending_count + counts.failed_count;
    })(),
  });
});

// ---------- Students (Ramping: hanya field penting) ----------
app.get('/api/siswa', requireAuth, (req, res) => {
  const db = getDb();
  if (req.auth!.role === 'siswa') {
    const s = db.siswa.find((x) => x.nis === req.auth!.nisLink && !x.deleted_at);
    res.json(s ? [s] : []);
    return;
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  const jenjang = String(req.query.jenjang || '').trim();
  const kelas = String(req.query.kelas || '').trim();

  let list = db.siswa.filter((s) => !s.deleted_at);
  if (jenjang && jenjang !== 'ALL') list = list.filter((s) => s.id_jenjang === jenjang);
  if (kelas && kelas !== 'ALL') list = list.filter((s) => s.kelas === kelas);
  if (q) {
    list = list.filter(
      (s) => s.nis.toLowerCase().includes(q) || s.nama.toLowerCase().includes(q) || s.kelas.toLowerCase().includes(q)
    );
  }
  list.sort((a, b) => a.nama.localeCompare(b.nama));
  res.json(list);
});

app.get('/api/siswa/:nis', requireAuth, (req, res) => {
  const db = getDb();
  const nis = req.params.nis.trim();
  if (req.auth!.role === 'siswa' && req.auth!.nisLink !== nis) {
    res.status(403).json({ error: 'Tidak dapat melihat data siswa lain.' });
    return;
  }
  const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!siswa) {
    res.status(404).json({ error: 'Siswa dengan NIS tersebut tidak ditemukan.' });
    return;
  }
  const tahun = String(req.query.tahun || db.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627');
  const payments = enrichPembayaran(
    db.pembayaran
      .filter((p) => !p.deleted_at && p.nis === nis)
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal))
  );
  const sppPaidMonths = payments
    .filter((p) => p.jenis === 'SPP' && p.id_tahun === tahun && p.id_bulan)
    .map((p) => p.id_bulan as string);

  res.json({
    siswa,
    tahun_ajaran: tahun,
    spp_paid_months: [...new Set(sppPaidMonths)],
    payments,
  });
});

const siswaSchema = z.object({
  nis: z.string().min(2).max(30),
  nama: z.string().min(2).max(100),
  id_jenjang: z.string().min(1).max(10),
  kelas: z.string().min(1).max(30),
  spp_nominal: z.number().int().min(0),
  angkatan: z.number().int().min(2000).max(2100),
  ttl: z.string().max(100).optional(),
  kelamin: z.enum(['', 'L', 'P']).optional(),
});

app.post('/api/siswa', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = siswaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data siswa tidak valid.' });
    return;
  }
  const db = getDb();
  const nis = parsed.data.nis.trim();
  const existing = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (existing) {
    res.status(409).json({ error: `NIS ${nis} sudah terdaftar.` });
    return;
  }
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  const rec = {
    nis,
    nama: parsed.data.nama.trim(),
    id_jenjang: parsed.data.id_jenjang.trim(),
    kelas: parsed.data.kelas.trim(),
    spp_nominal: parsed.data.spp_nominal,
    angkatan: parsed.data.angkatan,
    ttl: parsed.data.ttl?.trim() || '',
    kelamin: (parsed.data.kelamin || '') as '' | 'L' | 'P',
    created_at: today,
    updated_at: ts,
    deleted_at: null,
  };
  db.siswa.push(rec);
  enqueueSync('siswa', rec.nis, 'upsert', rec);

  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627';
  const ks = {
    id: crypto.randomUUID(),
    nis: rec.nis,
    id_tahun: activeTa,
    nama_kelas: rec.kelas,
    tgl_upload: today,
    updated_at: ts,
    deleted_at: null,
  };
  db.kelas_siswa.push(ks);
  enqueueSync('kelas_siswa', ks.id, 'upsert', ks);

  writeAudit(req.auth!, 'CREATE', 'siswa', `Menambahkan siswa ${rec.nis} - ${rec.nama} (${rec.kelas}).`);
  saveDb();
  res.status(201).json(rec);
});

app.put('/api/siswa/:nis', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const nis = req.params.nis.trim();
  const parsed = siswaSchema.omit({ nis: true }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data perubahan siswa tidak valid.' });
    return;
  }
  const db = getDb();
  const rec = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!rec) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }
  Object.assign(rec, {
    nama: parsed.data.nama.trim(),
    id_jenjang: parsed.data.id_jenjang.trim(),
    kelas: parsed.data.kelas.trim(),
    spp_nominal: parsed.data.spp_nominal,
    angkatan: parsed.data.angkatan,
    ttl: parsed.data.ttl?.trim() || '',
    kelamin: parsed.data.kelamin || '',
    updated_at: new Date().toISOString(),
  });
  enqueueSync('siswa', rec.nis, 'upsert', rec as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'UPDATE', 'siswa', `Memperbarui siswa ${rec.nis} - ${rec.nama}.`);
  saveDb();
  res.json(rec);
});

app.delete('/api/siswa/:nis', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const nis = req.params.nis.trim();
  const db = getDb();
  const rec = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
  if (!rec) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }
  rec.deleted_at = new Date().toISOString();
  rec.updated_at = rec.deleted_at;
  enqueueSync('siswa', rec.nis, 'delete', rec as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'DELETE', 'siswa', `Menghapus siswa ${rec.nis} - ${rec.nama}.`);
  saveDb();
  res.json({ ok: true });
});

app.post('/api/siswa/batch-delete', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = z.object({ nis_list: z.array(z.string().min(1)).min(1) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Pilih minimal 1 siswa untuk dihapus.' });
    return;
  }
  const db = getDb();
  const targetSet = new Set(parsed.data.nis_list.map((n) => n.trim()));
  const ts = new Date().toISOString();
  let deleted = 0;

  for (const rec of db.siswa) {
    if (rec.deleted_at || !targetSet.has(rec.nis)) continue;
    rec.deleted_at = ts;
    rec.updated_at = ts;
    enqueueSync('siswa', rec.nis, 'delete', rec as unknown as Record<string, unknown>);
    deleted++;
  }

  if (deleted > 0) {
    writeAudit(req.auth!, 'BATCH_DELETE', 'siswa', `Menghapus ${deleted} data siswa secara massal (soft-delete).`);
    saveDb();
  }
  res.json({ ok: true, deleted });
});

// Mapping Kelas Massal (kenaikan / pindah kelas per tahun ajaran)
const mappingSchema = z.object({
  id_tahun: z.string().min(2).max(12),
  nama_kelas_baru: z.string().min(1).max(30),
  id_jenjang_baru: z.string().min(1).max(10).optional(),
  nis_list: z.array(z.string().min(1)).min(1),
});

app.post('/api/siswa/mapping', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = mappingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data mapping kelas tidak valid.' });
    return;
  }
  const db = getDb();
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  let updated = 0;

  for (const nis of parsed.data.nis_list) {
    const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
    if (!siswa) continue;
    siswa.kelas = parsed.data.nama_kelas_baru.trim();
    if (parsed.data.id_jenjang_baru) siswa.id_jenjang = parsed.data.id_jenjang_baru;
    siswa.updated_at = ts;
    enqueueSync('siswa', siswa.nis, 'upsert', siswa as unknown as Record<string, unknown>);

    const ks = {
      id: crypto.randomUUID(),
      nis,
      id_tahun: parsed.data.id_tahun,
      nama_kelas: parsed.data.nama_kelas_baru.trim(),
      tgl_upload: today,
      updated_at: ts,
      deleted_at: null,
    };
    db.kelas_siswa.push(ks);
    enqueueSync('kelas_siswa', ks.id, 'upsert', ks);
    updated++;
  }

  writeAudit(
    req.auth!,
    'MAPPING_KELAS',
    'kelas_siswa',
    `Memindahkan ${updated} siswa ke kelas "${parsed.data.nama_kelas_baru}" (${parsed.data.id_tahun}).`
  );
  saveDb();
  res.json({ ok: true, updated });
});

function csvCell(value: unknown): string {
  let str = String(value ?? '');
  // Neutralize spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function xlsHeader(labels: string[]): Row {
  return labels.map((v) => ({
    value: v,
    type: String,
    fontWeight: 'bold' as const,
    backgroundColor: '#E0E7FF',
  }));
}

function buildReferenceSheet(): Row[] {
  const db = getDb();
  const rows: Row[] = [
    xlsHeader(['Jenis Referensi', 'Kode', 'Nama / Label', 'Status']),
  ];
  for (const j of db.jenjang) {
    rows.push(['Jenjang', j.id, j.nama, j.is_active !== false ? 'Aktif' : 'Nonaktif']);
  }
  for (const t of db.tahun_ajaran) {
    rows.push(['Tahun Ajaran', t.id, t.label, t.is_active ? 'Aktif' : 'Arsip']);
  }
  return rows;
}

// Export Siswa (Excel .xlsx asli)
app.get('/api/siswa/export/xlsx', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'kepsek', 'bendahara'), async (_req, res) => {
  try {
    const db = getDb();
    const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
    const data: Row[] = [
      xlsHeader(['NIS', 'Nama', 'Kode Jenjang', 'Jenjang', 'Kelas', 'Nominal SPP', 'Angkatan', 'JK', 'TTL']),
      ...db.siswa
        .filter((x) => !x.deleted_at)
        .map((s): Row => [
          { value: s.nis, type: String },
          { value: s.nama, type: String },
          { value: s.id_jenjang, type: String },
          { value: jenjangMap.get(s.id_jenjang) || s.id_jenjang, type: String },
          { value: s.kelas, type: String },
          { value: s.spp_nominal, type: Number },
          { value: s.angkatan, type: Number },
          { value: s.kelamin, type: String },
          { value: s.ttl, type: String },
        ]),
    ];
    const buffer = await writeXlsxFile(data, {
      sheet: 'Data Siswa',
      columns: [
        { width: 15 }, { width: 28 }, { width: 14 }, { width: 24 },
        { width: 14 }, { width: 15 }, { width: 11 }, { width: 6 }, { width: 24 },
      ],
    }).toBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', 'attachment; filename="data-siswa-kassekolah.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat file Excel data siswa.' });
  }
});

// Download Template Excel Data Siswa (.xlsx dengan sheet Referensi Kode)
app.get('/api/siswa/template/siswa', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'kepsek', 'bendahara'), async (_req, res) => {
  try {
    const db = getDb();
    const activeJenjang = db.jenjang.filter((j) => j.is_active !== false);
    const j1 = activeJenjang[0]?.id || db.jenjang[0]?.id || 'J02';
    const j2 = activeJenjang[1]?.id || j1;
    const year = new Date().getFullYear();
    const sheet1: Row[] = [
      xlsHeader(['nis', 'nama', 'id_jenjang', 'kelas', 'spp_nominal', 'angkatan', 'kelamin', 'ttl']),
      [{ value: `${String(year).slice(-2)}001`, type: String }, { value: 'Contoh Siswa Satu', type: String }, { value: j1, type: String }, { value: '7 A', type: String }, { value: 185000, type: Number }, { value: year, type: Number }, { value: 'L', type: String }, { value: 'Bogor, 12 Mei 2013', type: String }],
      [{ value: `${String(year).slice(-2)}002`, type: String }, { value: 'Contoh Siswa Dua', type: String }, { value: j2, type: String }, { value: '10 IPA 1', type: String }, { value: 250000, type: Number }, { value: year, type: Number }, { value: 'P', type: String }, { value: 'Jakarta, 04 Agustus 2010', type: String }],
    ];
    const buffer = await writeXlsxFile([
      {
        sheet: 'Data Siswa',
        data: sheet1,
        columns: [
          { width: 15 }, { width: 26 }, { width: 13 }, { width: 14 },
          { width: 14 }, { width: 11 }, { width: 10 }, { width: 26 },
        ],
      },
      {
        sheet: 'Referensi Kode',
        data: buildReferenceSheet(),
        columns: [{ width: 16 }, { width: 12 }, { width: 32 }, { width: 12 }],
      },
    ]).toBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', 'attachment; filename="template-data-siswa.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat template Excel data siswa.' });
  }
});

function parseTahunAjaranRank(ta: TahunAjaran): number {
  const idDigits = ta.id.match(/\d{4}/);
  if (idDigits) return Number(idDigits[0]);
  const labelYear = ta.label.match(/(20\d{2})/);
  if (labelYear) {
    const start = Number(labelYear[1]) % 100;
    return start * 100 + ((start + 1) % 100);
  }
  return 0;
}

function getTahunAjaranGreaterThanActive(list: TahunAjaran[]): {
  activeTa: TahunAjaran | undefined;
  futureList: TahunAjaran[];
  isFallback: boolean;
} {
  const activeTa = list.find((t) => t.is_active) || list[list.length - 1];
  const activeRank = activeTa ? parseTahunAjaranRank(activeTa) : 0;
  const futureList = list
    .filter((t) => !t.is_active && parseTahunAjaranRank(t) > activeRank)
    .sort((a, b) => parseTahunAjaranRank(a) - parseTahunAjaranRank(b));
  if (futureList.length > 0) {
    return { activeTa, futureList, isFallback: false };
  }
  return {
    activeTa,
    futureList: activeTa ? [activeTa] : list.slice(0, 1),
    isFallback: true,
  };
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

interface ExcelDropdownRule {
  sqref: string;
  formula1: string;
  promptTitle?: string;
  prompt?: string;
}

function createDropdownValidationFeature(
  targetSheetIndex: number,
  rules: ExcelDropdownRule[]
): Feature<string | FileContent> {
  return {
    files: {
      transform: {
        'xl/worksheets/sheet{id}.xml': {
          transform(content, _options, properties) {
            if (properties.sheetIndex !== targetSheetIndex || rules.length === 0) {
              return content;
            }
            const items = rules
              .map((rule) => {
                const attrs = [
                  'type="list"',
                  'allowBlank="1"',
                  'showInputMessage="1"',
                  'showErrorMessage="0"',
                  `sqref="${escapeXmlAttr(rule.sqref)}"`,
                  ...(rule.promptTitle ? [`promptTitle="${escapeXmlAttr(rule.promptTitle)}"`] : []),
                  ...(rule.prompt ? [`prompt="${escapeXmlAttr(rule.prompt)}"`] : []),
                ].join(' ');
                return `<dataValidation ${attrs}><formula1>${escapeXmlAttr(rule.formula1)}</formula1></dataValidation>`;
              })
              .join('');
            const block = `<dataValidations count="${rules.length}">${items}</dataValidations>`;
            return insertElementMarkupAccordingToOrderOfSiblings(
              content,
              'xl/worksheets/sheet{id}.xml',
              'worksheet',
              block
            );
          },
        },
      },
    },
  };
}

async function buildMappingKelasWorkbookBuffer(): Promise<Buffer> {
  const db = getDb();
  const activeSiswa = db.siswa
    .filter((s) => !s.deleted_at)
    .sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));

  // Kelas dropdown options from Data Master Kelas (active), fallback to distinct student classes
  const masterKelasNames = (db.kelas || [])
    .filter((k) => k.is_active !== false && k.nama.trim())
    .map((k) => k.nama.trim());
  const kelasDropdown =
    masterKelasNames.length > 0
      ? [...new Set(masterKelasNames)].sort((a, b) => a.localeCompare(b))
      : [...new Set(activeSiswa.map((s) => s.kelas.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  // Tahun Ajaran > aktif
  const { activeTa, futureList, isFallback } = getTahunAjaranGreaterThanActive(db.tahun_ajaran);
  const taDropdown = futureList.map((t) => t.id);
  const defaultFutureTa = futureList[0]?.id || activeTa?.id || 'TH2627';

  // Jenjang aktif opsional
  const jenjangDropdown = db.jenjang
    .filter((j) => j.is_active !== false)
    .map((j) => j.id);

  // Sheet 1: Daftar siswa saat ini + kolom dropdown untuk diubah & diimpor kembali
  const mappingRows: Row[] = [
    xlsHeader([
      'NIS',
      'Nama Siswa',
      'Kelas Saat Ini',
      'Kelas Baru',
      'Tahun Ajaran Baru',
      'Jenjang Baru (Opsional)',
    ]),
    ...activeSiswa.map((s): Row => [
      { value: s.nis, type: String },
      { value: s.nama, type: String },
      { value: s.kelas, type: String },
      { value: '', type: String },
      { value: defaultFutureTa, type: String },
      { value: '', type: String },
    ]),
  ];
  if (activeSiswa.length === 0) {
    mappingRows.push([
      { value: '26001', type: String },
      { value: 'Contoh Siswa', type: String },
      { value: kelasDropdown[0] || '7 A', type: String },
      { value: '', type: String },
      { value: defaultFutureTa, type: String },
      { value: '', type: String },
    ]);
  }

  // Sheet 2: Referensi Dropdown (sumber list data validation Excel)
  const refHeader = xlsHeader([
    'Daftar Kelas (Master)',
    isFallback ? 'TA Tujuan (Tambahkan TA Baru)' : 'TA Tujuan (> Aktif)',
    'Kode Jenjang Aktif',
    'Keterangan TA',
  ]);
  const maxLen = Math.max(kelasDropdown.length, taDropdown.length, jenjangDropdown.length, 1);
  const refRows: Row[] = [refHeader];
  for (let i = 0; i < maxLen; i++) {
    const taObj = futureList[i];
    const jObj = db.jenjang.filter((j) => j.is_active !== false)[i];
    refRows.push([
      { value: kelasDropdown[i] ?? '', type: String },
      { value: taDropdown[i] ?? '', type: String },
      { value: jenjangDropdown[i] ?? '', type: String },
      {
        value: taObj
          ? `${taObj.id} = ${taObj.label}${isFallback ? ' (Belum ada TA > aktif)' : ''}`
          : jObj
            ? `${jObj.id} = ${jObj.nama}`
            : '',
        type: String,
      },
    ]);
  }

  const lastRow = Math.max(mappingRows.length, 200);
  const refSheetName = "'Referensi Dropdown'";
  const rules: ExcelDropdownRule[] = [];
  if (kelasDropdown.length > 0) {
    rules.push({
      sqref: `D2:D${lastRow}`,
      formula1: `${refSheetName}!$A$2:$A$${kelasDropdown.length + 1}`,
      promptTitle: 'Kelas Baru',
      prompt: 'Pilih kelas dari dropdown Master Kelas. Kosongkan jika siswa tidak dipindahkan.',
    });
  }
  if (taDropdown.length > 0) {
    rules.push({
      sqref: `E2:E${lastRow}`,
      formula1: `${refSheetName}!$B$2:$B$${taDropdown.length + 1}`,
      promptTitle: 'Tahun Ajaran',
      prompt: isFallback
        ? 'Tambahkan TA baru (> aktif) di Data Master > Tahun Ajaran agar muncul di sini.'
        : 'Pilih Tahun Ajaran tujuan (> TA aktif).',
    });
  }
  if (jenjangDropdown.length > 0) {
    rules.push({
      sqref: `F2:F${lastRow}`,
      formula1: `${refSheetName}!$C$2:$C$${jenjangDropdown.length + 1}`,
      promptTitle: 'Jenjang (Opsional)',
      prompt: 'Kosongkan jika jenjang siswa tetap sama.',
    });
  }

  return writeXlsxFile(
    [
      {
        sheet: 'Mapping Kelas',
        data: mappingRows,
        columns: [
          { width: 16 },
          { width: 28 },
          { width: 16 },
          { width: 18 },
          { width: 20 },
          { width: 22 },
        ],
      },
      {
        sheet: 'Referensi Dropdown',
        data: refRows,
        columns: [{ width: 24 }, { width: 26 }, { width: 20 }, { width: 34 }],
      },
    ],
    {
      features: [createDropdownValidationFeature(0, rules)],
    }
  ).toBuffer();
}

// Export Excel Mapping Kelas (seluruh siswa + kelas saat ini + dropdown Kelas & TA > aktif)
app.get('/api/siswa/mapping/export/xlsx', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'kepsek', 'bendahara'), async (_req, res) => {
  try {
    const buffer = await buildMappingKelasWorkbookBuffer();
    const today = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="mapping-kelas-${today}.xlsx"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat file Excel mapping kelas.' });
  }
});

// Download Template Excel Mapping Kelas Siswa (.xlsx dengan dropdown & sheet Referensi Dropdown)
app.get('/api/siswa/template/kelas', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha', 'kepsek', 'bendahara'), async (_req, res) => {
  try {
    const buffer = await buildMappingKelasWorkbookBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', 'attachment; filename="template-mapping-kelas.xlsx"');
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat template Excel mapping kelas.' });
  }
});

// Bulk import Mapping Kelas dari Excel / CSV (mendukung format baru 6 kolom & lama 4 kolom)
const importMappingSchema = z.object({
  rows: z
    .array(
      z.object({
        nis: z.string().min(1).max(30),
        id_tahun: z.string().min(2).max(40),
        nama_kelas_baru: z.string().min(1).max(40),
        id_jenjang_baru: z.string().max(12).optional(),
      })
    )
    .min(1)
    .max(5000),
});

app.post('/api/siswa/mapping/import', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = importMappingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Format baris Excel mapping kelas tidak valid.' });
    return;
  }
  const db = getDb();
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  let updated = 0;
  let skipped = 0;

  const resolveTaId = (raw: string): string => {
    const clean = raw.trim();
    const byId = db.tahun_ajaran.find((t) => t.id.toUpperCase() === clean.toUpperCase());
    if (byId) return byId.id;
    const byLabel = db.tahun_ajaran.find((t) => t.label.trim().toLowerCase() === clean.toLowerCase());
    if (byLabel) return byLabel.id;
    return clean.toUpperCase();
  };

  const pendingSyncEntries: SyncBatchEntry[] = [];
  for (const row of parsed.data.rows) {
    const nis = row.nis.trim();
    const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
    if (!siswa) {
      skipped++;
      continue;
    }
    const idTahun = resolveTaId(row.id_tahun);
    const namaKelasBaru = row.nama_kelas_baru.trim();
    siswa.kelas = namaKelasBaru;
    if (row.id_jenjang_baru && row.id_jenjang_baru.trim()) {
      siswa.id_jenjang = row.id_jenjang_baru.trim().toUpperCase();
    }
    siswa.updated_at = ts;
    pendingSyncEntries.push({
      entityType: 'siswa',
      entityId: siswa.nis,
      operation: 'upsert',
      payload: siswa as unknown as Record<string, unknown>,
    });

    // Upsert kelas_siswa per (nis, id_tahun) to avoid duplicate rows on re-import
    const existingKs = db.kelas_siswa.find(
      (k) => !k.deleted_at && k.nis === nis && k.id_tahun === idTahun
    );
    if (existingKs) {
      existingKs.nama_kelas = namaKelasBaru;
      existingKs.tgl_upload = today;
      existingKs.updated_at = ts;
      pendingSyncEntries.push({
        entityType: 'kelas_siswa',
        entityId: existingKs.id,
        operation: 'upsert',
        payload: existingKs as unknown as Record<string, unknown>,
      });
    } else {
      const ks = {
        id: crypto.randomUUID(),
        nis,
        id_tahun: idTahun,
        nama_kelas: namaKelasBaru,
        tgl_upload: today,
        updated_at: ts,
        deleted_at: null,
      };
      db.kelas_siswa.push(ks);
      pendingSyncEntries.push({
        entityType: 'kelas_siswa',
        entityId: ks.id,
        operation: 'upsert',
        payload: ks,
      });
    }
    updated++;
  }

  enqueueSyncBatch(pendingSyncEntries, 2000);
  writeAudit(
    req.auth!,
    'IMPORT_MAPPING_KELAS',
    'kelas_siswa',
    `Impor Excel mapping kelas: ${updated} siswa dipindahkan, ${skipped} NIS tidak ditemukan.`
  );
  saveDb();
  res.json({ ok: true, updated, skipped });
});

// Bulk import siswa (parsed JSON array from frontend/CSV)
const importSiswaSchema = z.object({
  rows: z.array(siswaSchema).min(1).max(500),
});

app.post('/api/siswa/import', requireAuth, requireRoles('superadmin', 'admin', 'ttusaha'), (req, res) => {
  const parsed = importSiswaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Format baris impor tidak valid.' });
    return;
  }
  const db = getDb();
  const ts = new Date().toISOString();
  const today = ts.slice(0, 10);
  let inserted = 0;
  let updated = 0;

  const pendingSyncEntries: SyncBatchEntry[] = [];
  for (const row of parsed.data.rows) {
    const nis = row.nis.trim();
    const existing = db.siswa.find((s) => s.nis === nis && !s.deleted_at);
    if (existing) {
      Object.assign(existing, {
        nama: row.nama.trim(),
        id_jenjang: row.id_jenjang.trim(),
        kelas: row.kelas.trim(),
        spp_nominal: row.spp_nominal,
        angkatan: row.angkatan,
        ttl: row.ttl?.trim() || existing.ttl,
        kelamin: row.kelamin ?? existing.kelamin,
        updated_at: ts,
      });
      pendingSyncEntries.push({
        entityType: 'siswa',
        entityId: nis,
        operation: 'upsert',
        payload: existing as unknown as Record<string, unknown>,
      });
      updated++;
    } else {
      const rec = {
        nis,
        nama: row.nama.trim(),
        id_jenjang: row.id_jenjang.trim(),
        kelas: row.kelas.trim(),
        spp_nominal: row.spp_nominal,
        angkatan: row.angkatan,
        ttl: row.ttl?.trim() || '',
        kelamin: (row.kelamin || '') as '' | 'L' | 'P',
        created_at: today,
        updated_at: ts,
        deleted_at: null,
      };
      db.siswa.push(rec);
      pendingSyncEntries.push({
        entityType: 'siswa',
        entityId: nis,
        operation: 'upsert',
        payload: rec,
      });
      inserted++;
    }
  }
  enqueueSyncBatch(pendingSyncEntries, 2000);
  writeAudit(req.auth!, 'IMPORT_SISWA', 'siswa', `Impor massal: ${inserted} baru, ${updated} diperbarui.`);
  saveDb();
  res.json({ ok: true, inserted, updated });
});

// ---------- Pembayaran (SPP & Lain-lain, kode SP dinormalisasi ke SPP) ----------
app.get('/api/pembayaran', requireAuth, (req, res) => {
  const db = getDb();
  let rows = db.pembayaran.filter((p) => !p.deleted_at);

  if (req.auth!.role === 'siswa') {
    rows = rows.filter((p) => p.nis === req.auth!.nisLink);
  } else {
    const start = String(req.query.start || '');
    const end = String(req.query.end || '');
    const jenis = String(req.query.jenis || '');
    const jenjang = String(req.query.jenjang || '');
    const q = String(req.query.q || '').trim().toLowerCase();

    if (start) rows = rows.filter((p) => p.tanggal >= start);
    if (end) rows = rows.filter((p) => p.tanggal <= end);
    if (jenis && jenis !== 'ALL') rows = rows.filter((p) => p.jenis === jenis);
    if (jenjang && jenjang !== 'ALL') rows = rows.filter((p) => p.id_jenjang === jenjang);
    if (q) {
      const sMap = new Map(db.siswa.map((s) => [s.nis, s.nama.toLowerCase()]));
      rows = rows.filter(
        (p) =>
          p.nis.toLowerCase().includes(q) ||
          p.kode_transaksi.toLowerCase().includes(q) ||
          (sMap.get(p.nis) || '').includes(q) ||
          p.keterangan.toLowerCase().includes(q)
      );
    }
  }

  rows.sort((a, b) => (b.tanggal + b.updated_at).localeCompare(a.tanggal + a.updated_at));
  res.json(enrichPembayaran(rows.slice(0, 300)));
});

const paySchema = z.object({
  nis: z.string().min(1).max(30),
  id_tahun: z.string().min(1).max(12),
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z
    .array(
      z.object({
        jenis: z.string().min(1).max(10),
        id_bulan: z.string().nullable().optional(),
        nominal: z.number().int().positive(),
        keterangan: z.string().max(150).optional(),
      })
    )
    .min(1),
});

app.post('/api/pembayaran', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const parsed = paySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data transaksi pembayaran tidak valid.' });
    return;
  }
  const db = getDb();
  const siswa = db.siswa.find((s) => s.nis === parsed.data.nis.trim() && !s.deleted_at);
  if (!siswa) {
    res.status(404).json({ error: 'Siswa tidak ditemukan.' });
    return;
  }

  const ts = new Date().toISOString();
  const kodeTransaksi = nextReceiptCode(parsed.data.tanggal);
  const created: Pembayaran[] = [];

  for (const item of parsed.data.items) {
    // Normalization: unify legacy SP into SPP
    const normalizedJenis = item.jenis.trim().toUpperCase() === 'SP' ? 'SPP' : item.jenis.trim().toUpperCase();
    const idBulan = normalizedJenis === 'SPP' ? item.id_bulan || null : null;

    if (normalizedJenis === 'SPP' && idBulan) {
      const duplicate = db.pembayaran.find(
        (p) =>
          !p.deleted_at &&
          p.nis === siswa.nis &&
          p.id_tahun === parsed.data.id_tahun &&
          p.jenis === 'SPP' &&
          p.id_bulan === idBulan
      );
      if (duplicate) {
        const bName = db.bulan_akademik.find((b) => b.id === idBulan)?.nama || idBulan;
        res.status(409).json({ error: `SPP bulan ${bName} untuk tahun ajaran ini sudah dibayar.` });
        return;
      }
    }

    const pay: Pembayaran = {
      id: crypto.randomUUID(),
      kode_transaksi: kodeTransaksi,
      id_bayar: idBulan
        ? `${siswa.nis}-${idBulan}-${parsed.data.id_tahun}`
        : `${siswa.nis}-${normalizedJenis}-${Date.now().toString(36).slice(-4)}`,
      nis: siswa.nis,
      id_jenjang: siswa.id_jenjang,
      ket_kelas: siswa.kelas,
      id_tahun: parsed.data.id_tahun,
      jenis: normalizedJenis,
      id_bulan: idBulan,
      nominal: item.nominal,
      tanggal: parsed.data.tanggal,
      keterangan: item.keterangan?.trim() || '',
      user_id: req.auth!.userId,
      updated_at: ts,
      deleted_at: null,
    };
    db.pembayaran.push(pay);
    enqueueSync('pembayaran', pay.id, 'upsert', pay as unknown as Record<string, unknown>);
    created.push(pay);
  }

  const total = created.reduce((s, i) => s + i.nominal, 0);
  writeAudit(
    req.auth!,
    'PEMBAYARAN',
    'pembayaran',
    `${kodeTransaksi} · ${siswa.nis} (${siswa.nama}) · ${created.length} item · Rp ${total.toLocaleString('id-ID')}`
  );
  saveDb();

  res.status(201).json({
    kode_transaksi: kodeTransaksi,
    receipt: buildReceiptFromCode(kodeTransaksi),
    items: enrichPembayaran(created),
  });
});

// Grouped last transactions for Kasir Pembayaran panel
app.get('/api/pembayaran/last', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 30);
  const db = getDb();
  const siswaMap = new Map(db.siswa.map((s) => [s.nis, s.nama]));
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const jenisMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const bulanMap = new Map(db.bulan_akademik.map((b) => [b.id, b.nama]));
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));

  const groups = new Map<
    string,
    {
      kode_transaksi: string;
      tanggal: string;
      updated_at: string;
      nis: string;
      siswa_nama: string;
      kelas: string;
      jenjang: string;
      labels: string[];
      item_count: number;
      total: number;
      kasir: string;
    }
  >();

  const active = db.pembayaran
    .filter((p) => !p.deleted_at)
    .sort((a, b) => (b.tanggal + b.updated_at).localeCompare(a.tanggal + a.updated_at));

  for (const p of active) {
    let g = groups.get(p.kode_transaksi);
    if (!g) {
      if (groups.size >= limit) continue;
      g = {
        kode_transaksi: p.kode_transaksi,
        tanggal: p.tanggal,
        updated_at: p.updated_at,
        nis: p.nis,
        siswa_nama: siswaMap.get(p.nis) || p.nis,
        kelas: p.ket_kelas,
        jenjang: jenjangMap.get(p.id_jenjang) || p.id_jenjang,
        labels: [],
        item_count: 0,
        total: 0,
        kasir: userMap.get(p.user_id) || 'Petugas',
      };
      groups.set(p.kode_transaksi, g);
    }
    const lbl = p.jenis === 'SPP' && p.id_bulan ? `SPP ${bulanMap.get(p.id_bulan) || p.id_bulan}` : jenisMap.get(p.jenis) || p.jenis;
    g.labels.push(lbl);
    g.item_count += 1;
    g.total += p.nominal;
  }

  res.json(
    [...groups.values()].map((g) => ({
      kode_transaksi: g.kode_transaksi,
      tanggal: g.tanggal,
      nis: g.nis,
      siswa_nama: g.siswa_nama,
      kelas: g.kelas,
      jenjang: g.jenjang,
      ringkasan: g.labels.slice(0, 3).join(', ') + (g.labels.length > 3 ? ` +${g.labels.length - 3}` : ''),
      item_count: g.item_count,
      total: g.total,
      kasir: g.kasir,
    }))
  );
});

app.get('/api/pembayaran/receipt/:kode', requireAuth, (req, res) => {
  const receipt = buildReceiptFromCode(req.params.kode);
  if (!receipt) {
    res.status(404).json({ error: 'Kwitansi tidak ditemukan.' });
    return;
  }
  if (req.auth!.role === 'siswa' && receipt.nis !== req.auth!.nisLink) {
    res.status(403).json({ error: 'Tidak memiliki akses ke kwitansi ini.' });
    return;
  }
  res.json(receipt);
});

// Cetak Kwitansi Gabungan 1 Hari per Siswa (seperti cetak_kwitansi_hari.php)
app.get('/api/pembayaran/receipt-day/:nis/:tanggal', requireAuth, (req, res) => {
  const nis = req.params.nis.trim();
  const tanggal = req.params.tanggal.trim().slice(0, 10);
  if (req.auth!.role === 'siswa' && nis !== req.auth!.nisLink) {
    res.status(403).json({ error: 'Tidak memiliki akses ke kwitansi siswa lain.' });
    return;
  }
  const db = getDb();
  const rows = db.pembayaran
    .filter((p) => !p.deleted_at && p.nis === nis && p.tanggal === tanggal)
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  const receipt = buildReceiptFromRows(rows);
  if (!receipt) {
    res.status(404).json({ error: 'Tidak ada transaksi siswa pada tanggal tersebut.' });
    return;
  }
  res.json(receipt);
});

// Cetak Kwitansi Detail 1 Item Transaksi
app.get('/api/pembayaran/receipt-item/:id', requireAuth, (req, res) => {
  const db = getDb();
  const row = db.pembayaran.find((p) => !p.deleted_at && p.id === req.params.id.trim());
  if (!row) {
    res.status(404).json({ error: 'Item transaksi tidak ditemukan.' });
    return;
  }
  if (req.auth!.role === 'siswa' && row.nis !== req.auth!.nisLink) {
    res.status(403).json({ error: 'Tidak memiliki akses ke transaksi siswa lain.' });
    return;
  }
  const receipt = buildReceiptFromRows([row]);
  res.json(receipt);
});

const voidPaymentReasonSchema = z.object({
  reason: z.string().trim().min(3, 'Alasan pembatalan minimal 3 karakter.').max(200, 'Alasan maksimal 200 karakter.'),
});

function getServerTodayYmd(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function canRoleVoidDate(role: UserRole, tanggal: string): boolean {
  if (role === 'superadmin' || role === 'admin') return true;
  if (role === 'bendahara') {
    return tanggal.slice(0, 10) === getServerTodayYmd();
  }
  return false;
}

app.delete('/api/pembayaran/receipt/:kode', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const rawReason = req.body?.reason ?? req.query?.reason ?? '';
  const parsedReason = voidPaymentReasonSchema.safeParse({ reason: String(rawReason) });
  if (!parsedReason.success) {
    res.status(400).json({ error: parsedReason.error.issues[0]?.message || 'Alasan pembatalan wajib diisi.' });
    return;
  }
  const db = getDb();
  const kode = String(req.params.kode || '').trim();
  const rows = db.pembayaran.filter((p) => !p.deleted_at && p.kode_transaksi === kode);
  if (rows.length === 0) {
    res.status(404).json({ error: 'Kwitansi tidak ditemukan atau sudah dibatalkan.' });
    return;
  }
  if (rows.some((r) => !canRoleVoidDate(req.auth!.role, r.tanggal))) {
    res.status(403).json({
      error: 'Bendahara hanya dapat membatalkan transaksi hari ini. Hubungi Admin atau Super Admin untuk transaksi tanggal sebelumnya.',
    });
    return;
  }
  const ts = new Date().toISOString();
  const total = rows.reduce((sum, r) => sum + r.nominal, 0);
  const entries: SyncBatchEntry[] = [];
  for (const row of rows) {
    row.deleted_at = ts;
    row.updated_at = ts;
    entries.push({
      entityType: 'pembayaran',
      entityId: row.id,
      operation: 'delete',
      payload: row as unknown as Record<string, unknown>,
    });
  }
  enqueueSyncBatch(entries, 2000);
  writeAudit(
    req.auth!,
    'DELETE',
    'pembayaran',
    `Membatalkan kwitansi ${kode} (${rows.length} item, total Rp ${total.toLocaleString('id-ID')}) · Alasan: ${parsedReason.data.reason}`
  );
  saveDb();
  res.json({ ok: true, voided_count: rows.length });
});

app.delete('/api/pembayaran/:id', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const rawReason = req.body?.reason ?? req.query?.reason ?? '';
  const parsedReason = voidPaymentReasonSchema.safeParse({ reason: String(rawReason) });
  if (!parsedReason.success) {
    res.status(400).json({ error: parsedReason.error.issues[0]?.message || 'Alasan pembatalan wajib diisi.' });
    return;
  }
  const db = getDb();
  const row = db.pembayaran.find((p) => p.id === req.params.id && !p.deleted_at);
  if (!row) {
    res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    return;
  }
  if (!canRoleVoidDate(req.auth!.role, row.tanggal)) {
    res.status(403).json({
      error: 'Bendahara hanya dapat membatalkan transaksi hari ini. Hubungi Admin atau Super Admin untuk transaksi tanggal sebelumnya.',
    });
    return;
  }
  row.deleted_at = new Date().toISOString();
  row.updated_at = row.deleted_at;
  enqueueSync('pembayaran', row.id, 'delete', row as unknown as Record<string, unknown>);
  writeAudit(
    req.auth!,
    'DELETE',
    'pembayaran',
    `Membatalkan ${row.kode_transaksi} (${row.jenis}) Rp ${row.nominal.toLocaleString('id-ID')} · Alasan: ${parsedReason.data.reason}`
  );
  saveDb();
  res.json({ ok: true });
});

// ---------- Pemasukan & Pengeluaran ----------
const kasSchema = z.object({
  id_jenis: z.string().min(1).max(10),
  nominal: z.number().int().positive(),
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  keterangan: z.string().min(1).max(160),
});

app.get('/api/kas/:kind', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'pemasukan' && kind !== 'pengeluaran') {
    res.status(404).json({ error: 'Jenis kas tidak dikenali.' });
    return;
  }
  const db = getDb();
  const start = String(req.query.start || '');
  const end = String(req.query.end || '');
  const jenisMap = new Map(
    (kind === 'pemasukan' ? db.jenis_masuk : db.jenis_keluar).map((j) => [j.id, j.nama])
  );
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));

  let rows = db[kind].filter((r) => !r.deleted_at);
  if (start) rows = rows.filter((r) => r.tanggal >= start);
  if (end) rows = rows.filter((r) => r.tanggal <= end);
  rows.sort((a, b) => (b.tanggal + b.updated_at).localeCompare(a.tanggal + a.updated_at));

  res.json(
    rows.map((r) => ({
      ...r,
      jenis_nama: jenisMap.get(r.id_jenis) || r.id_jenis,
      user_nama: userMap.get(r.user_id) || 'Petugas',
    }))
  );
});

app.post('/api/kas/:kind', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'pemasukan' && kind !== 'pengeluaran') {
    res.status(404).json({ error: 'Jenis kas tidak dikenali.' });
    return;
  }
  const parsed = kasSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data transaksi kas tidak valid.' });
    return;
  }
  const db = getDb();
  const entry = {
    id: crypto.randomUUID(),
    id_jenis: parsed.data.id_jenis.trim().toUpperCase(),
    nominal: parsed.data.nominal,
    tanggal: parsed.data.tanggal,
    keterangan: parsed.data.keterangan.trim(),
    user_id: req.auth!.userId,
    updated_at: new Date().toISOString(),
    deleted_at: null,
  };
  db[kind].push(entry);
  enqueueSync(kind, entry.id, 'upsert', entry as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'CREATE', kind, `${entry.id_jenis} · ${entry.keterangan} · Rp ${entry.nominal.toLocaleString('id-ID')}`);
  saveDb();
  res.status(201).json(entry);
});

app.delete('/api/kas/:kind/:id', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'pemasukan' && kind !== 'pengeluaran') {
    res.status(404).json({ error: 'Jenis kas tidak dikenali.' });
    return;
  }
  const db = getDb();
  const row = db[kind].find((r) => r.id === req.params.id && !r.deleted_at);
  if (!row) {
    res.status(404).json({ error: 'Data kas tidak ditemukan.' });
    return;
  }
  row.deleted_at = new Date().toISOString();
  row.updated_at = row.deleted_at;
  enqueueSync(kind, row.id, 'delete', row as unknown as Record<string, unknown>);
  writeAudit(req.auth!, 'DELETE', kind, `Menghapus ${row.keterangan} (Rp ${row.nominal})`);
  saveDb();
  res.json({ ok: true });
});

// ---------- Laporan (Harian / Periode / Pos / A4 & Thermal 80mm) ----------
app.get('/api/laporan', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const start = String(req.query.start || today);
  const end = String(req.query.end || start);
  const jenjang = String(req.query.jenjang || 'ALL');
  const jenis = String(req.query.jenis || 'ALL');

  let pays = db.pembayaran.filter((p) => !p.deleted_at && p.tanggal >= start && p.tanggal <= end);
  if (jenjang !== 'ALL') pays = pays.filter((p) => p.id_jenjang === jenjang);
  if (jenis !== 'ALL') pays = pays.filter((p) => p.jenis === jenis);

  const masukLain =
    jenjang === 'ALL' && jenis === 'ALL'
      ? db.pemasukan.filter((p) => !p.deleted_at && p.tanggal >= start && p.tanggal <= end)
      : [];
  const keluar =
    jenjang === 'ALL' && jenis === 'ALL'
      ? db.pengeluaran.filter((p) => !p.deleted_at && p.tanggal >= start && p.tanggal <= end)
      : [];

  const jenisBayarMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const jenisMasukMap = new Map(db.jenis_masuk.map((j) => [j.id, j.nama]));
  const jenisKeluarMap = new Map(db.jenis_keluar.map((j) => [j.id, j.nama]));

  const rekapPosMap = new Map<string, { kode: string; nama: string; count: number; total: number }>();
  for (const p of pays) {
    const cur = rekapPosMap.get(p.jenis) || {
      kode: p.jenis,
      nama: jenisBayarMap.get(p.jenis) || p.jenis,
      count: 0,
      total: 0,
    };
    cur.count += 1;
    cur.total += p.nominal;
    rekapPosMap.set(p.jenis, cur);
  }

  const totalBayar = pays.reduce((s, p) => s + p.nominal, 0);
  const totalMasukLain = masukLain.reduce((s, p) => s + p.nominal, 0);
  const totalKeluar = keluar.reduce((s, p) => s + p.nominal, 0);

  res.json({
    start,
    end,
    profile: db.school_profile,
    total_pembayaran: totalBayar,
    total_masuk_lain: totalMasukLain,
    total_pemasukan: totalBayar + totalMasukLain,
    total_pengeluaran: totalKeluar,
    saldo_bersih: totalBayar + totalMasukLain - totalKeluar,
    rekap_pos: [...rekapPosMap.values()].sort((a, b) => b.total - a.total),
    pembayaran: enrichPembayaran([...pays].sort((a, b) => a.tanggal.localeCompare(b.tanggal))),
    pemasukan: masukLain.map((r) => ({ ...r, jenis_nama: jenisMasukMap.get(r.id_jenis) || r.id_jenis })),
    pengeluaran: keluar.map((r) => ({ ...r, jenis_nama: jenisKeluarMap.get(r.id_jenis) || r.id_jenis })),
  });
});

// 1. Laporan Siswa (angkatan, jenjang, kelas — hanya kolom aktif)
app.get('/api/laporan/siswa', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek', 'ttusaha'), (req, res) => {
  const db = getDb();
  const angkatan = String(req.query.angkatan || 'ALL');
  const jenjang = String(req.query.jenjang || 'ALL');
  const kelas = String(req.query.kelas || 'ALL');
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));

  let list = db.siswa.filter((s) => !s.deleted_at);
  if (angkatan !== 'ALL') list = list.filter((s) => String(s.angkatan) === angkatan);
  if (jenjang !== 'ALL') list = list.filter((s) => s.id_jenjang === jenjang);
  if (kelas !== 'ALL') list = list.filter((s) => s.kelas === kelas);
  list.sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));

  const angkatanOptions = [...new Set(db.siswa.filter((s) => !s.deleted_at).map((s) => s.angkatan))].sort((a, b) => b - a);
  const kelasOptions = [...new Set(db.siswa.filter((s) => !s.deleted_at).map((s) => s.kelas))].sort();

  res.json({
    profile: db.school_profile,
    angkatan,
    jenjang,
    kelas,
    angkatan_options: angkatanOptions,
    kelas_options: kelasOptions,
    total_siswa: list.length,
    total_potensi_spp: list.reduce((s, r) => s + r.spp_nominal, 0),
    rows: list.map((s) => ({ ...s, jenjang_nama: jenjangMap.get(s.id_jenjang) || s.id_jenjang })),
  });
});

// 2. Laporan SPP (per NIS, per Kelas matriks 12 bulan, per Tanggal Bayar)
app.get('/api/laporan/spp', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || 'kelas');
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627';
  const tahun = String(req.query.tahun || activeTa);
  const jenjangMap = new Map(db.jenjang.map((j) => [j.id, j.nama]));
  const tahunLabel = db.tahun_ajaran.find((t) => t.id === tahun)?.label || tahun;
  const kelasOptions = [...new Set(db.siswa.filter((s) => !s.deleted_at).map((s) => s.kelas))].sort();

  if (mode === 'nis') {
    const nis = String(req.query.nis || '').trim();
    const siswa = db.siswa.find((s) => s.nis === nis && !s.deleted_at) || null;
    const pays = siswa
      ? db.pembayaran.filter((p) => !p.deleted_at && p.nis === nis && p.id_tahun === tahun && p.jenis === 'SPP')
      : [];
    const byBulan = new Map(pays.map((p) => [p.id_bulan, p]));
    const rows = db.bulan_akademik.map((b) => {
      const p = byBulan.get(b.id);
      return {
        id_bulan: b.id,
        bulan: b.nama,
        lunas: Boolean(p),
        tanggal: p?.tanggal || null,
        kode_transaksi: p?.kode_transaksi || null,
        nominal: p?.nominal || 0,
      };
    });
    res.json({
      mode,
      profile: db.school_profile,
      tahun,
      tahun_label: tahunLabel,
      kelas_options: kelasOptions,
      siswa: siswa ? { ...siswa, jenjang_nama: jenjangMap.get(siswa.id_jenjang) || siswa.id_jenjang } : null,
      rows,
      total: rows.reduce((s, r) => s + r.nominal, 0),
    });
    return;
  }

  if (mode === 'tanggal') {
    const today = new Date().toISOString().slice(0, 10);
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const rows = enrichPembayaran(
      db.pembayaran
        .filter((p) => !p.deleted_at && p.jenis === 'SPP' && p.tanggal >= start && p.tanggal <= end)
        .sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    );
    res.json({
      mode,
      profile: db.school_profile,
      start,
      end,
      kelas_options: kelasOptions,
      rows,
      total: rows.reduce((s, r) => s + r.nominal, 0),
    });
    return;
  }

  // mode === 'kelas' (matriks 12 bulan seperti sppkelas.php)
  const kelas = String(req.query.kelas || 'ALL');
  let students = db.siswa.filter((s) => !s.deleted_at);
  if (kelas !== 'ALL') students = students.filter((s) => s.kelas === kelas);
  students.sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama));

  const pays = db.pembayaran.filter((p) => !p.deleted_at && p.id_tahun === tahun && p.jenis === 'SPP');
  const payIndex = new Map<string, number>();
  for (const p of pays) {
    if (p.id_bulan) payIndex.set(`${p.nis}:${p.id_bulan}`, p.nominal);
  }

  const rows = students.map((s) => {
    const bulanStatus: Record<string, number> = {};
    let total = 0;
    let lunasCount = 0;
    for (const b of db.bulan_akademik) {
      const val = payIndex.get(`${s.nis}:${b.id}`) || 0;
      bulanStatus[b.id] = val;
      if (val > 0) {
        total += val;
        lunasCount += 1;
      }
    }
    return {
      nis: s.nis,
      nama: s.nama,
      kelas: s.kelas,
      jenjang: jenjangMap.get(s.id_jenjang) || s.id_jenjang,
      spp_nominal: s.spp_nominal,
      bulan: bulanStatus,
      lunas_count: lunasCount,
      total,
    };
  });

  res.json({
    mode: 'kelas',
    profile: db.school_profile,
    tahun,
    tahun_label: tahunLabel,
    kelas,
    kelas_options: kelasOptions,
    bulan_list: db.bulan_akademik,
    rows,
    total: rows.reduce((s, r) => s + r.total, 0),
  });
});

// 3. Laporan Pembayaran Lain (per NIS, per Kelas, per Tanggal Bayar & Jenjang)
app.get('/api/laporan/lain', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || 'tanggal');
  const jenis = String(req.query.jenis || 'ALL');
  const activeTa = db.tahun_ajaran.find((t) => t.is_active)?.id || 'TH2627';
  const tahun = String(req.query.tahun || activeTa);
  const kelasOptions = [...new Set(db.siswa.filter((s) => !s.deleted_at).map((s) => s.kelas))].sort();

  let rows = db.pembayaran.filter((p) => !p.deleted_at && p.jenis !== 'SPP');
  if (jenis !== 'ALL') rows = rows.filter((p) => p.jenis === jenis);

  if (mode === 'nis') {
    const nis = String(req.query.nis || '').trim();
    rows = nis ? rows.filter((p) => p.nis === nis) : [];
  } else if (mode === 'kelas') {
    const kelas = String(req.query.kelas || 'ALL');
    rows = rows.filter((p) => p.id_tahun === tahun);
    if (kelas !== 'ALL') rows = rows.filter((p) => p.ket_kelas === kelas);
  } else {
    const today = new Date().toISOString().slice(0, 10);
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const jenjang = String(req.query.jenjang || 'ALL');
    rows = rows.filter((p) => p.tanggal >= start && p.tanggal <= end);
    if (jenjang !== 'ALL') rows = rows.filter((p) => p.id_jenjang === jenjang);
  }

  rows.sort((a, b) => a.tanggal.localeCompare(b.tanggal));
  const enriched = enrichPembayaran(rows);
  res.json({
    mode,
    profile: db.school_profile,
    kelas_options: kelasOptions,
    rows: enriched,
    total: enriched.reduce((s, r) => s + r.nominal, 0),
  });
});

// 4. Laporan Keseluruhan (total_harian, transaksi_harian, transaksi_periode, bulanan)
app.get('/api/laporan/keseluruhan', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const mode = String(req.query.mode || 'total_harian');
  const today = new Date().toISOString().slice(0, 10);
  const tanggal = String(req.query.tanggal || today);
  const start = mode === 'total_harian' || mode === 'transaksi_harian' ? tanggal : String(req.query.start || today);
  const end = mode === 'total_harian' || mode === 'transaksi_harian' ? tanggal : String(req.query.end || start);
  const jenjangFilter = String(req.query.jenjang || 'ALL');
  const bulan = String(req.query.bulan || today.slice(5, 7)).padStart(2, '0');
  const tahunKalender = String(req.query.tahun || today.slice(0, 4));

  const filterStart = mode === 'bulanan' ? `${tahunKalender}-${bulan}-01` : start;
  const filterEnd = mode === 'bulanan' ? `${tahunKalender}-${bulan}-31` : end;

  let pays = db.pembayaran.filter((p) => !p.deleted_at && p.tanggal >= filterStart && p.tanggal <= filterEnd);
  if (mode === 'bulanan' && jenjangFilter !== 'ALL') {
    pays = pays.filter((p) => p.id_jenjang === jenjangFilter);
  }
  const masukLain =
    mode === 'bulanan' && jenjangFilter !== 'ALL'
      ? []
      : db.pemasukan.filter((p) => !p.deleted_at && p.tanggal >= filterStart && p.tanggal <= filterEnd);
  const keluar =
    mode === 'bulanan' && jenjangFilter !== 'ALL'
      ? []
      : db.pengeluaran.filter((p) => !p.deleted_at && p.tanggal >= filterStart && p.tanggal <= filterEnd);

  const jenisBayarMap = new Map(db.jenis_bayar.map((j) => [j.id, j.nama]));
  const jenisMasukMap = new Map(db.jenis_masuk.map((j) => [j.id, j.nama]));
  const jenisKeluarMap = new Map(db.jenis_keluar.map((j) => [j.id, j.nama]));

  // Grouped by Jenjang (like laporantoday.php / laporanperday.php / laporanperperiode.php)
  const byJenjang = db.jenjang
    .filter((j) => {
      if (mode === 'bulanan' && jenjangFilter !== 'ALL' && j.id !== jenjangFilter) return false;
      const hasData = pays.some((p) => p.id_jenjang === j.id);
      return j.is_active !== false || hasData;
    })
    .map((j) => {
      const jPays = enrichPembayaran(
        pays.filter((p) => p.id_jenjang === j.id).sort((a, b) => a.tanggal.localeCompare(b.tanggal))
      );
      const posMap = new Map<string, { kode: string; nama: string; count: number; total: number }>();
      // Order SPP first to match laporantoday.php
      for (const p of jPays) {
        const cur = posMap.get(p.jenis) || {
          kode: p.jenis,
          nama: p.jenis === 'SPP' ? 'SPP' : jenisBayarMap.get(p.jenis) || p.jenis,
          count: 0,
          total: 0,
        };
        cur.count += 1;
        cur.total += p.nominal;
        posMap.set(p.jenis, cur);
      }
      const rekapPos = [...posMap.values()].sort((a, b) => {
        if (a.kode === 'SPP') return -1;
        if (b.kode === 'SPP') return 1;
        return a.nama.localeCompare(b.nama);
      });
      return {
        id: j.id,
        nama: j.nama,
        is_active: j.is_active !== false,
        subtotal: jPays.reduce((s, p) => s + p.nominal, 0),
        rekap_pos: rekapPos,
        items: jPays,
      };
    });

  // Grouped Pemasukan Lain (like the "Pemasukan Lain" box in laporantoday.php)
  const masukLainMap = new Map<string, { kode: string; nama: string; count: number; total: number }>();
  for (const m of masukLain) {
    const cur = masukLainMap.get(m.id_jenis) || {
      kode: m.id_jenis,
      nama: jenisMasukMap.get(m.id_jenis) || m.id_jenis,
      count: 0,
      total: 0,
    };
    cur.count += 1;
    cur.total += m.nominal;
    masukLainMap.set(m.id_jenis, cur);
  }

  const totalBayar = pays.reduce((s, p) => s + p.nominal, 0);
  const totalMasukLain = masukLain.reduce((s, p) => s + p.nominal, 0);
  const totalKeluar = keluar.reduce((s, p) => s + p.nominal, 0);

  res.json({
    mode,
    profile: db.school_profile,
    start: filterStart,
    end: filterEnd,
    bulan,
    tahun: tahunKalender,
    total_pembayaran: totalBayar,
    total_masuk_lain: totalMasukLain,
    total_pemasukan: totalBayar + totalMasukLain,
    total_pengeluaran: totalKeluar,
    saldo_bersih: totalBayar + totalMasukLain - totalKeluar,
    by_jenjang: byJenjang,
    rekap_pemasukan_lain: [...masukLainMap.values()],
    pemasukan: masukLain.map((r) => ({ ...r, jenis_nama: jenisMasukMap.get(r.id_jenis) || r.id_jenis })),
    pengeluaran: keluar.map((r) => ({ ...r, jenis_nama: jenisKeluarMap.get(r.id_jenis) || r.id_jenis })),
  });
});

// 5. Laporan Keluar Masuk (Pengeluaran & Pemasukan Lain)
app.get('/api/laporan/kas', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (req, res) => {
  const db = getDb();
  const kind = req.query.kind === 'pemasukan' ? 'pemasukan' : 'pengeluaran';
  const today = new Date().toISOString().slice(0, 10);
  const start = String(req.query.start || today);
  const end = String(req.query.end || start);
  const jenis = String(req.query.jenis || 'ALL');
  const jenisMap = new Map(
    (kind === 'pemasukan' ? db.jenis_masuk : db.jenis_keluar).map((j) => [j.id, j.nama])
  );
  const userMap = new Map(db.users.map((u) => [u.id, u.nama_lengkap]));

  let rows = db[kind].filter((r) => !r.deleted_at && r.tanggal >= start && r.tanggal <= end);
  if (jenis !== 'ALL') rows = rows.filter((r) => r.id_jenis === jenis);
  rows.sort((a, b) => a.tanggal.localeCompare(b.tanggal));

  res.json({
    kind,
    start,
    end,
    jenis,
    profile: db.school_profile,
    rows: rows.map((r) => ({
      ...r,
      jenis_nama: jenisMap.get(r.id_jenis) || r.id_jenis,
      user_nama: userMap.get(r.user_id) || 'Petugas',
    })),
    total: rows.reduce((s, r) => s + r.nominal, 0),
  });
});

// Export Laporan (Excel .xlsx asli)
app.get('/api/laporan/export/xlsx', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), async (req, res) => {
  try {
    const db = getDb();
    const today = new Date().toISOString().slice(0, 10);
    const start = String(req.query.start || today);
    const end = String(req.query.end || start);
    const pays = enrichPembayaran(
      db.pembayaran
        .filter((p) => !p.deleted_at && p.tanggal >= start && p.tanggal <= end)
        .sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    );
    const data: Row[] = [
      xlsHeader(['Tanggal', 'No Kwitansi', 'NIS', 'Nama Siswa', 'Kelas', 'Pos Bayar', 'Bulan', 'Nominal', 'Keterangan', 'Petugas']),
      ...pays.map((r): Row => [
        { value: r.tanggal, type: String },
        { value: r.kode_transaksi, type: String },
        { value: r.nis, type: String },
        { value: r.siswa_nama || r.nis, type: String },
        { value: r.ket_kelas, type: String },
        { value: r.jenis_nama || r.jenis, type: String },
        { value: r.bulan_nama || '', type: String },
        { value: r.nominal, type: Number },
        { value: r.keterangan || '', type: String },
        { value: r.user_nama || '', type: String },
      ]),
    ];
    const buffer = await writeXlsxFile(data, {
      sheet: 'Laporan Transaksi',
      columns: [
        { width: 12 }, { width: 18 }, { width: 14 }, { width: 24 }, { width: 12 },
        { width: 20 }, { width: 12 }, { width: 14 }, { width: 26 }, { width: 16 },
      ],
    }).toBuffer();
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="laporan-${start}-sd-${end}.xlsx"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: 'Gagal membuat file Excel laporan.' });
  }
});

// ---------- Optimasi Database (VACUUM) & Arsip Tahun Ajaran ----------
app.get('/api/system/db-stats', requireAuth, requireRoles('superadmin'), async (_req, res) => {
  try {
    const db = getDb();
    const pageStats = getAppDbPageStats();
    const queueSize = getQueueDbFileSize();
    const archives = await listArchiveFiles();
    const archiveTotalBytes = archives.reduce((sum, a) => sum + a.size_bytes, 0);

    const payCountByTa = new Map<string, number>();
    for (const p of db.pembayaran) {
      payCountByTa.set(p.id_tahun, (payCountByTa.get(p.id_tahun) || 0) + 1);
    }
    const ksCountByTa = new Map<string, number>();
    for (const k of db.kelas_siswa) {
      ksCountByTa.set(k.id_tahun, (ksCountByTa.get(k.id_tahun) || 0) + 1);
    }

    // Collect all TA IDs present in master or transactional rows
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
        pembayaran: db.pembayaran.length,
        pemasukan: db.pemasukan.length,
        pengeluaran: db.pengeluaran.length,
        audit_logs: db.audit_logs.length,
      },
      tahun_ajaran_summary: tahunAjaranSummary,
      archives,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membaca statistik database.' });
  }
});

app.post('/api/system/vacuum', requireAuth, requireRoles('superadmin'), (_req, res) => {
  try {
    const main = vacuumAppDb();
    const queue = vacuumQueueDb();
    writeAudit(
      _req.auth!,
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

const archiveActionSchema = z.object({
  id_tahun: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/),
  run_vacuum: z.boolean().optional(),
});

app.post('/api/system/archive', requireAuth, requireRoles('superadmin'), async (req, res) => {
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

  const payToArchive = db.pembayaran.filter((p) => p.id_tahun.toUpperCase() === idTahun);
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

    // Remove archived rows from active DB only after archive file is verified on disk
    db.pembayaran = db.pembayaran.filter((p) => p.id_tahun.toUpperCase() !== idTahun);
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

app.get('/api/system/archive/:id_tahun/preview', requireAuth, requireRoles('superadmin'), async (req, res) => {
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

app.post('/api/system/archive/restore', requireAuth, requireRoles('superadmin'), async (req, res) => {
  const parsed = archiveActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Kode tahun ajaran tidak valid.' });
    return;
  }
  const idTahun = parsed.data.id_tahun.toUpperCase();
  try {
    const arch = await readArchiveFile(idTahun);
    const db = getDb();

    const payIds = new Set(db.pembayaran.map((p) => p.id));
    let restoredPay = 0;
    for (const p of arch.pembayaran) {
      if (!payIds.has(p.id)) {
        db.pembayaran.push(p);
        payIds.add(p.id);
        restoredPay++;
      }
    }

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

// ---------- Audit Logs ----------
app.get('/api/audit', requireAuth, requireRoles('superadmin', 'admin', 'kepsek'), (req, res) => {
  const db = getDb();
  const start = String(req.query.start || '');
  const end = String(req.query.end || '');
  let logs = db.audit_logs;
  if (start) logs = logs.filter((l) => l.created_at.slice(0, 10) >= start);
  if (end) logs = logs.filter((l) => l.created_at.slice(0, 10) <= end);
  res.json(logs.slice(0, 1000));
});

app.delete('/api/audit/prune', requireAuth, requireRoles('superadmin'), (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 90, 7), 730);
  const cutoff = Date.now() - days * 86400 * 1000;
  const db = getDb();
  const before = db.audit_logs.length;
  db.audit_logs = db.audit_logs.filter((l) => new Date(l.created_at).getTime() >= cutoff);
  const removed = before - db.audit_logs.length;
  writeAudit(
    req.auth!,
    'PRUNE_AUDIT',
    'audit_logs',
    `Membersihkan ${removed} log audit yang lebih lama dari ${days} hari.`
  );
  saveDb();
  res.json({ ok: true, removed, remaining: db.audit_logs.length });
});

// ---------- Sync & Backup aaPanel PHP ----------
app.get('/api/sync/status', requireAuth, requireRoles('superadmin', 'admin', 'bendahara', 'kepsek'), (_req, res) => {
  res.json(getSyncStatusPublic());
});

const syncConfigSchema = z.object({
  endpoint_url: z.string().max(300),
  api_token: z.string().max(200).optional(),
  interval_mode: z.enum(['manual', '1m', '5m', '15m', '30m', '1h', '6h', '1d', '3d', '7d']),
  auto_sync_enabled: z.boolean(),
  offline_simulation: z.boolean(),
});

app.put('/api/sync/config', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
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

app.post('/api/sync/generate-token', requireAuth, requireRoles('superadmin', 'admin'), (_req, res) => {
  // 24 random bytes -> 48 hex chars (URL/HTTP-header safe for Bearer & X-Sync-Token)
  const token = `ks_${crypto.randomBytes(24).toString('hex')}`;
  res.json({ ok: true, token });
});

app.post('/api/sync/push', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), async (_req, res) => {
  const result = await runPushSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});

app.post('/api/sync/snapshot', requireAuth, requireRoles('superadmin', 'admin'), async (_req, res) => {
  const result = await runFullSnapshotPush();
  res.json({ ...result, status: getSyncStatusPublic() });
});

app.post('/api/sync/pause', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (_req, res) => {
  const result = pauseSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});

app.post('/api/sync/resume', requireAuth, requireRoles('superadmin', 'admin', 'bendahara'), (_req, res) => {
  const result = resumeSync();
  res.json({ ...result, status: getSyncStatusPublic() });
});

app.post('/api/sync/pull', requireAuth, requireRoles('superadmin', 'admin'), async (req, res) => {
  const mode = req.body?.mode === 'restore' ? 'restore' : 'pull';
  const result = await runPullOrRestore(mode);
  if (result.ok) {
    writeAudit(req.auth!, mode === 'restore' ? 'RESTORE_CLOUD' : 'PULL_CLOUD', 'sinkronisasi', result.message);
    saveDb();
  }
  res.json({ ...result, status: getSyncStatusPublic() });
});

// Download local JSON backup directly to user PC
app.get('/api/sync/backup-local', requireAuth, requireRoles('superadmin', 'admin'), (_req, res) => {
  const db = getDb();
  const safeExport = {
    version: db.version,
    exported_at: new Date().toISOString(),
    school_profile: db.school_profile,
    jenjang: db.jenjang,
    tahun_ajaran: db.tahun_ajaran,
    bulan_akademik: db.bulan_akademik,
    jenis_bayar: db.jenis_bayar,
    jenis_masuk: db.jenis_masuk,
    jenis_keluar: db.jenis_keluar,
    siswa: db.siswa,
    kelas_siswa: db.kelas_siswa,
    pembayaran: db.pembayaran,
    pemasukan: db.pemasukan,
    pengeluaran: db.pengeluaran,
  };
  const dateStr = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="backup-kassekolah-${dateStr}.json"`);
  res.send(JSON.stringify(safeExport, null, 2));
});

// Serve aaPanel PHP bundle files safely via strict allowlist
const SYNC_BUNDLE_FILES: Record<string, string> = {
  'api_sync.php': 'api_sync.php',
  'config.example.php': 'config.example.php',
  'schema_mysql.sql': 'schema_mysql.sql',
  'README_AAPANEL.md': 'README_AAPANEL.md',
};

app.get('/api/sync/bundle/:file', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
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

// ---------- Migrasi Data Aplikasi Lama (khusus Super Admin, kredensial tidak disimpan ke DB) ----------
const legacyCredsSchema = z.object({
  pma_url: z.string().min(8).max(400),
  username: z.string().min(1).max(120),
  password: z.string().max(200).optional().default(''),
  db_name: z.string().min(1).max(120),
});

const legacyTargetEnum = z.enum([
  'skip',
  'jenjang',
  'tahun_ajaran',
  'jenis_bayar',
  'jenis_masuk',
  'jenis_keluar',
  'siswa',
  'kelas_siswa',
  'pembayaran',
  'pemasukan',
  'pengeluaran',
  'school_profile',
]);

const legacyMappingItemSchema = z.object({
  name: z.string().min(1).max(120),
  target: legacyTargetEnum,
});

app.get('/api/legacy/targets', requireAuth, requireRoles('superadmin'), (_req, res) => {
  res.json(LEGACY_TARGET_META);
});

app.post('/api/legacy/inspect', requireAuth, requireRoles('superadmin'), async (req, res) => {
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
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal terhubung ke phpMyAdmin.',
    });
  }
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

// Temporary SQL/JSON dump storage (streams files up to 250 MB directly to OS temp dir)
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
    if (entry.expiresAt <= now) {
      removeTempDump(id);
    }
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
    tables: activeMappings.map((m) => ({
      name: m.name,
      target: m.target,
      status: 'pending',
    })),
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

app.get('/api/legacy/progress', requireAuth, requireRoles('superadmin'), (_req, res) => {
  res.json(legacyProgress);
});

const legacyPullSchema = legacyCredsSchema.extend({
  mappings: z.array(legacyMappingItemSchema).min(1),
  enqueue_cloud: z.boolean().optional().default(false),
  siswa_filter: siswaFilterSchema,
});

app.post('/api/legacy/pull', requireAuth, requireRoles('superadmin'), async (req, res) => {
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

const legacyDumpParseSchema = z.object({
  content: z.string().min(10),
});

// Streaming raw file upload for large SQL/JSON dumps (up to 250 MB)
app.post('/api/legacy/upload-dump', requireAuth, requireRoles('superadmin'), (req, res) => {
  cleanupExpiredTempDumps();
  const rawName = String(req.headers['x-file-name'] || 'dump.sql');
  const safeName = path.basename(decodeURIComponent(rawName)).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'dump.sql';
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
          fail(
            400,
            'Tidak ada perintah INSERT / data tabel yang ditemukan di file tersebut. Pastikan Anda mengekspor Data dari phpMyAdmin.'
          );
          return;
        }
        tempDumpStore.set(dumpId, {
          id: dumpId,
          filePath,
          fileName: safeName,
          sizeBytes: received,
          expiresAt: Date.now() + TEMP_DUMP_TTL_MS,
        });
        const siswaFilterOptions = extractSiswaFilterOptions(tables);
        res.json({
          dump_id: dumpId,
          file_name: safeName,
          size_bytes: received,
          format,
          tables: discovered,
          siswa_filter_options: siswaFilterOptions,
        });
      } catch (err) {
        fail(400, err instanceof Error ? err.message : 'Gagal membaca file dump.');
      }
    });
  });
});

app.delete('/api/legacy/dump/:id', requireAuth, requireRoles('superadmin'), (req, res) => {
  const id = String(req.params.id || '');
  if (/^[a-f0-9-]{36}$/i.test(id)) {
    removeTempDump(id);
  }
  res.json({ ok: true });
});

app.post(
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
      const siswaFilterOptions = extractSiswaFilterOptions(tables);
      res.json({ format, tables: discovered, siswa_filter_options: siswaFilterOptions });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal membaca file dump.',
      });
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

app.post(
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
  { key: 'tahun_ajaran', group: 'master', label: 'Tahun Ajaran (Non-Aktif)', desc: 'Menghapus tahun ajaran non-aktif; tahun ajaran aktif tetap dipertahankan.' },
] as const;

type TruncatableKey = (typeof TRUNCATABLE_TABLES)[number]['key'];

const TRUNCATABLE_KEY_SET = new Set<string>(TRUNCATABLE_TABLES.map((t) => t.key));

function getTableCount(key: TruncatableKey): number {
  const db = getDb();
  switch (key) {
    case 'pembayaran': return db.pembayaran.length;
    case 'pemasukan': return db.pemasukan.length;
    case 'pengeluaran': return db.pengeluaran.length;
    case 'receipt_seq': return Object.keys(db.receipt_seq).length;
    case 'siswa': return db.siswa.length;
    case 'kelas_siswa': return db.kelas_siswa.length;
    case 'sync_queue': return getQueueCounts().total_count;
    case 'audit_logs': return db.audit_logs.length;
    case 'jenis_bayar': return db.jenis_bayar.filter((j) => j.id !== 'SPP' && !j.is_spp).length;
    case 'jenis_masuk': return db.jenis_masuk.length;
    case 'jenis_keluar': return db.jenis_keluar.length;
    case 'jenjang': return db.jenjang.length;
    case 'tahun_ajaran': return db.tahun_ajaran.filter((t) => !t.is_active).length;
  }
}

app.get('/api/admin/db-tables', requireAuth, requireRoles('superadmin'), (_req, res) => {
  res.json(
    TRUNCATABLE_TABLES.map((t) => ({
      ...t,
      count: getTableCount(t.key),
    }))
  );
});

const truncateSchema = z.object({
  tables: z.array(z.string().min(1).max(40)).min(1),
  confirm_text: z.string(),
  password: z.string().min(1).max(200),
});

app.post('/api/admin/truncate-tables', requireAuth, requireRoles('superadmin'), async (req, res) => {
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
      case 'pembayaran':
        db.pembayaran = [];
        break;
      case 'pemasukan':
        db.pemasukan = [];
        break;
      case 'pengeluaran':
        db.pengeluaran = [];
        break;
      case 'receipt_seq':
        db.receipt_seq = {};
        break;
      case 'siswa':
        db.siswa = [];
        break;
      case 'kelas_siswa':
        db.kelas_siswa = [];
        break;
      case 'sync_queue':
        clearAllQueue();
        break;
      case 'audit_logs':
        db.audit_logs = [];
        auditCleared = true;
        break;
      case 'jenis_bayar':
        db.jenis_bayar = db.jenis_bayar.filter((j) => j.id === 'SPP' || j.is_spp);
        break;
      case 'jenis_masuk':
        db.jenis_masuk = [];
        break;
      case 'jenis_keluar':
        db.jenis_keluar = [];
        break;
      case 'jenjang':
        db.jenjang = [];
        break;
      case 'tahun_ajaran':
        db.tahun_ajaran = db.tahun_ajaran.filter((t) => t.is_active);
        break;
    }
    results.push({ key, label: meta.label, removed: before });
  }

  const totalRemoved = results.reduce((sum, r) => sum + r.removed, 0);
  const summaryTxt = results.map((r) => `${r.key} (${r.removed})`).join(', ');
  saveDb();

  // Sinkronkan pengosongan ke database aaPanel jika terhubung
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

  res.json({
    ok: true,
    total_removed: totalRemoved,
    tables: results,
    remote,
  });
});

// ---------- Vite / Static Serving ----------
async function startServer() {
  // Initialize SQLite main database (one-time migration from legacy kassekolah.db.json if present)
  const mainDbInfo = await initMainDb();
  if (mainDbInfo.migratedFromJson) {
    console.log(`Migrated main database from kassekolah.db.json into SQLite (${mainDbInfo.dbPath})`);
  }

  // Initialize SQLite sync queue database and migrate any legacy JSON queue rows once
  const initialQueueDir = getDefaultQueueDir();
  await initSyncQueueDb(initialQueueDir);
  const legacyItems = consumeLegacyJsonQueue();
  if (legacyItems.length > 0) {
    const migrated = migrateLegacyJsonQueue(legacyItems);
    console.log(`Migrated ${migrated} sync queue items from JSON into SQLite (${initialQueueDir})`);
  }

  // Remove legacy JSON database file after both SQLite databases are persisted safely
  if (removeLegacyJsonDbFile()) {
    console.log('Removed legacy kassekolah.db.json (all data now stored in SQLite)');
  }

  // Start background sync scheduler now that both SQLite databases are initialized
  restartSyncScheduler();

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const distCandidates = [
      path.resolve(moduleDir, 'dist'),
      path.resolve(process.cwd(), 'dist'),
    ];
    const distDir = distCandidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) || distCandidates[0];
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[${new Date().toISOString()}] KasSekolah server listening on http://127.0.0.1:${PORT} (env=${process.env.NODE_ENV || 'development'}, main_db=${mainDbInfo.dbPath}, queue_dir=${initialQueueDir})`
    );
  });
}

void startServer();
