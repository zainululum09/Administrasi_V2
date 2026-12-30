import { Router } from 'express';
import { z } from 'zod';
import {
  createUserRecord,
  getDb,
  getPublicUser,
  saveDb,
  writeAudit,
} from '../db';
import { deleteSessionsForUser, hashPassword, updateSessionsForUser } from '../security';
import { requireAuth, requireRoles } from '../http/auth';
import { countAuditLogs, listAuditLogs, pruneAuditLogsBefore } from '../txRepo';

const router = Router();

const createUserSchema = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z.string().min(2).max(60),
  password: z.string().min(6).max(100),
  role: z.enum(['superadmin', 'admin', 'bendahara', 'kepsek', 'ttusaha', 'siswa']),
  nis_link: z.string().max(30).nullable().optional(),
});

const updateUserSchema = z.object({
  username: z.string().trim().min(3).max(30).regex(/^[a-zA-Z0-9._-]+$/),
  nama_lengkap: z.string().trim().min(2).max(60),
  password: z.string().max(100).optional(),
  role: z.enum(['superadmin', 'admin', 'bendahara', 'kepsek', 'ttusaha', 'siswa']),
  nis_link: z.string().max(30).nullable().optional(),
});

router.get('/api/users', requireAuth, requireRoles('superadmin', 'admin'), (_req, res) => {
  const db = getDb();
  res.json(db.users.map(getPublicUser));
});

router.post('/api/users', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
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

router.put('/api/users/:id', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
  const id = req.params.id;
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Data pengguna tidak valid (username min 3 karakter tanpa spasi, nama min 2 karakter).' });
    return;
  }

  const nextPassword = parsed.data.password ? parsed.data.password : '';
  if (nextPassword !== '' && nextPassword.length < 6) {
    res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    return;
  }

  const db = getDb();
  const target = db.users.find((u) => u.id === id);
  if (!target) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }

  if (target.role === 'superadmin' && req.auth!.role !== 'superadmin') {
    res.status(403).json({ error: 'Hanya Super Admin yang dapat mengubah akun Super Admin.' });
    return;
  }
  if (parsed.data.role === 'superadmin' && req.auth!.role !== 'superadmin') {
    res.status(403).json({ error: 'Hanya Super Admin yang dapat menetapkan role Super Admin.' });
    return;
  }
  if (target.id === req.auth!.userId && parsed.data.role !== target.role) {
    res.status(400).json({ error: 'Tidak dapat mengubah role akun yang sedang digunakan.' });
    return;
  }

  const nextUsername = parsed.data.username.trim().toLowerCase();
  if (db.users.some((u) => u.id !== id && u.username === nextUsername)) {
    res.status(409).json({ error: 'Username sudah digunakan akun lain.' });
    return;
  }

  const nextNisLink = parsed.data.role === 'siswa' ? (parsed.data.nis_link || '').trim() : '';
  if (parsed.data.role === 'siswa' && !nextNisLink) {
    res.status(400).json({ error: 'NIS Siswa wajib diisi untuk akun role Siswa.' });
    return;
  }

  const prevUsername = target.username;
  const prevRole = target.role;
  const passwordChanged = nextPassword !== '';
  const roleChanged = parsed.data.role !== prevRole;

  target.username = nextUsername;
  target.nama_lengkap = parsed.data.nama_lengkap.trim();
  target.role = parsed.data.role;
  target.nis_link = parsed.data.role === 'siswa' ? nextNisLink : null;
  if (passwordChanged) {
    target.password_hash = hashPassword(nextPassword);
  }
  target.updated_at = new Date().toISOString();

  if (target.id !== req.auth!.userId && (passwordChanged || roleChanged)) {
    deleteSessionsForUser(target.id);
  } else {
    updateSessionsForUser(target.id, {
      username: target.username,
      namaLengkap: target.nama_lengkap,
      role: target.role,
      nisLink: target.nis_link,
    });
  }

  const details = [
    `Mengubah user ${prevUsername}${prevUsername !== target.username ? ` → ${target.username}` : ''}`,
    `(${target.nama_lengkap}, role: ${target.role}${passwordChanged ? ', password direset' : ''}).`,
  ].join(' ');
  writeAudit(req.auth!, 'UPDATE', 'user', details);
  saveDb();
  res.json(getPublicUser(target));
});

router.delete('/api/users/:id', requireAuth, requireRoles('superadmin', 'admin'), (req, res) => {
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

router.get('/api/audit', requireAuth, requireRoles('superadmin', 'admin', 'kepsek'), (req, res) => {
  const start = String(req.query.start || '') || undefined;
  const end = String(req.query.end || '') || undefined;
  res.json(listAuditLogs({ start, end, limit: 1000 }));
});

router.delete('/api/audit/prune', requireAuth, requireRoles('superadmin'), (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 90, 7), 730);
  const cutoffIso = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const removed = pruneAuditLogsBefore(cutoffIso);
  writeAudit(
    req.auth!,
    'PRUNE_AUDIT',
    'audit_logs',
    `Membersihkan ${removed} log audit yang lebih lama dari ${days} hari.`
  );
  res.json({ ok: true, removed, remaining: countAuditLogs() });
});

export default router;
