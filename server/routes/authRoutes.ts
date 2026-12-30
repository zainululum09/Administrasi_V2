import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  createUserRecord,
  getDb,
  getDefaultQueueDir,
  getPublicUser,
  reconfigureMainDbDir,
  saveDb,
  seedSyntheticDemoData,
  writeAudit,
} from '../db';
import {
  createSession,
  deleteSession,
  hashPassword,
  verifyPassword,
} from '../security';
import { reconfigureQueueDbDir } from '../syncQueueDb';
import {
  clearSessionCookie,
  extractRequestToken,
  requireAuth,
  setSessionCookie,
} from '../http/auth';

const router = Router();

const setupSchema = z.object({
  nama_sekolah: z.string().min(3).max(100),
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z.string().min(2).max(60),
  password: z.string().min(6).max(100),
  sqlite_dir: z.string().max(400).optional(),
  load_demo_data: z.boolean().optional(),
});

const loginSchema = z.object({
  username: z.string().min(1).max(60),
  password: z.string().min(1).max(120),
});

const changePasswordSchema = z.object({
  old_password: z.string().min(1),
  new_password: z.string().min(6).max(100),
});

router.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

router.get('/api/auth/status', (_req, res) => {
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

router.post('/api/auth/setup', async (req, res) => {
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

router.post('/api/auth/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username dan password wajib diisi.' });
    return;
  }
  const username = parsed.data.username.trim().toLowerCase();
  const password = parsed.data.password;
  const db = getDb();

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

router.post('/api/auth/logout', (req, res) => {
  const token = extractRequestToken(req);
  deleteSession(token);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

router.get('/api/auth/me', requireAuth, (req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.auth!.userId);
  if (!user || !user.active) {
    res.status(401).json({ error: 'Akun tidak ditemukan atau nonaktif.' });
    return;
  }
  res.json({ user: getPublicUser(user) });
});

router.post('/api/auth/change-password', requireAuth, (req, res) => {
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

export default router;
