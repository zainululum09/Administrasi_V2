import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../../src/types';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  getSession,
  parseBearerToken,
  parseCookieHeader,
  type SessionRecord,
} from '../security';

declare global {
  namespace Express {
    interface Request {
      auth?: SessionRecord;
    }
  }
}

export function isSecureRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || proto.includes('https');
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isSecureRequest(req);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure', 'Partitioned'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isSecureRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure', 'Partitioned'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function extractRequestToken(req: Request): string | null {
  return (
    parseBearerToken(req.headers.authorization) ||
    parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME)
  );
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isSameOriginHeader(req: Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') return true;
  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!expectedHost) return true;
  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const bearerToken = parseBearerToken(req.headers.authorization);
  const token = bearerToken || parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
  const sess = getSession(token);
  if (!sess) {
    res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.' });
    return;
  }
  if (!bearerToken && STATE_CHANGING_METHODS.has(req.method.toUpperCase()) && !isSameOriginHeader(req)) {
    res.status(403).json({ error: 'Permintaan lintas origin ditolak.' });
    return;
  }
  req.auth = sess;
  next();
}

export function requireRoles(...roles: UserRole[]) {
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
