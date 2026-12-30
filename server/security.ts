import crypto from 'crypto';
import net from 'net';
import type { UserRole } from '../src/types';
import {
  deleteSessionRow,
  deleteSessionRowsForUser,
  pruneExpiredSessionRows,
  readSessionRow,
  updateSessionRowsForUser,
  upsertSessionRow,
} from './appDb';

export interface SessionRecord {
  token: string;
  userId: string;
  username: string;
  namaLengkap: string;
  role: UserRole;
  nisLink: string | null;
  createdAt: number;
  expiresAt: number;
}

export const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 jam
export const SESSION_COOKIE_NAME = 'kassekolah_sid';
const SESSION_CLEANUP_INTERVAL_MS = 1000 * 60 * 15; // 15 menit
const sessions = new Map<string, SessionRecord>();

// Derive secret once in memory; never hardcoded
const SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export function pruneExpiredSessions(nowMs = Date.now()): number {
  let removed = 0;
  for (const [key, val] of sessions.entries()) {
    if (nowMs >= val.expiresAt) {
      sessions.delete(key);
      removed++;
    }
  }
  removed += pruneExpiredSessionRows(nowMs);
  return removed;
}

const cleanupTimer = setInterval(() => {
  pruneExpiredSessions();
}, SESSION_CLEANUP_INTERVAL_MS);
if (typeof cleanupTimer.unref === 'function') {
  cleanupTimer.unref();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, keyBuf.length);
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

export function createSession(user: {
  id: string;
  username: string;
  nama_lengkap: string;
  role: UserRole;
  nis_link: string | null;
}): SessionRecord {
  const raw = crypto.randomBytes(32).toString('hex');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(raw)
    .digest('hex')
    .slice(0, 16);
  const token = `${raw}.${sig}`;
  const now = Date.now();
  const rec: SessionRecord = {
    token,
    userId: user.id,
    username: user.username,
    namaLengkap: user.nama_lengkap,
    role: user.role,
    nisLink: user.nis_link,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(token, rec);
  upsertSessionRow(rec);
  return rec;
}

export function getSession(token: string | undefined | null): SessionRecord | null {
  if (!token) return null;
  let rec = sessions.get(token) || null;
  if (!rec) {
    rec = readSessionRow(token);
    if (rec) sessions.set(token, rec);
  }
  if (!rec) return null;
  if (Date.now() >= rec.expiresAt) {
    sessions.delete(token);
    deleteSessionRow(token);
    return null;
  }
  return rec;
}

export function deleteSession(token: string | undefined | null): void {
  if (!token) return;
  sessions.delete(token);
  deleteSessionRow(token);
}

export function deleteSessionsForUser(userId: string): void {
  for (const [key, val] of sessions.entries()) {
    if (val.userId === userId) sessions.delete(key);
  }
  deleteSessionRowsForUser(userId);
}

export function updateSessionsForUser(
  userId: string,
  fields: { username: string; namaLengkap: string; role: UserRole; nisLink: string | null }
): void {
  for (const val of sessions.values()) {
    if (val.userId === userId) {
      val.username = fields.username;
      val.namaLengkap = fields.namaLengkap;
      val.role = fields.role;
      val.nisLink = fields.nisLink;
    }
  }
  updateSessionRowsForUser(userId, fields);
}

export function parseBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  return match ? match[1].trim() : null;
}

export function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      const val = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

export function isPrivateIp(ip: string): boolean {
  if (ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) {
    return true;
  }
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (net.isIPv4(v4)) {
    const octets = v4.split('.').map(Number);
    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function validateSyncEndpointUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'URL endpoint sinkronisasi belum diisi.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Format URL tidak valid.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: 'Hanya protokol http:// atau https:// yang diizinkan.' };
  }
  const host = parsed.hostname.toLowerCase();
  const allowLocal = process.env.ALLOW_LOCAL_SYNC_TARGET === 'true';

  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    return { ok: false, reason: 'Alamat host tidak diizinkan.' };
  }

  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!allowLocal && (isLocalHost || isPrivateIp(host))) {
    return {
      ok: false,
      reason:
        'Target localhost/IP privat diblokir secara default. Untuk uji PHP lokal, aktifkan ALLOW_LOCAL_SYNC_TARGET=true di file .env.',
    };
  }

  return { ok: true, url: parsed };
}

export function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}
