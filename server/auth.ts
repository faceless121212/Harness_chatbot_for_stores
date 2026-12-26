import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(expected, actual);
}

type SessionKind = 'staff' | 'customer';
const COOKIE: Record<SessionKind, string> = { staff: 'lh_staff', customer: 'lh_session' };
const SESSION_DAYS = 14;

export function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function startSession(res: Response, kind: SessionKind, userId: number) {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  db.prepare('INSERT INTO sessions (token, kind, user_id, expires_at) VALUES (?, ?, ?, ?)').run(
    token, kind, userId, expires.toISOString(),
  );
  res.cookie(COOKIE[kind], token, { httpOnly: true, sameSite: 'lax', expires, path: '/' });
}

export function endSession(req: Request, res: Response, kind: SessionKind) {
  const token = parseCookies(req)[COOKIE[kind]];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(COOKIE[kind], { path: '/' });
}

export function sessionUserId(req: Request, kind: SessionKind): number | null {
  const token = parseCookies(req)[COOKIE[kind]];
  if (!token) return null;
  const row = db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token = ? AND kind = ?')
    .get(token, kind) as { user_id: number; expires_at: string } | undefined;
  if (!row || new Date(row.expires_at) < new Date()) return null;
  return row.user_id;
}

export type StaffUser = { id: number; email: string; name: string };

export function currentStaff(req: Request): StaffUser | null {
  const id = sessionUserId(req, 'staff');
  if (id == null) return null;
  return (db.prepare('SELECT id, email, name FROM staff_users WHERE id = ?').get(id) as StaffUser) ?? null;
}

export function requireStaff(req: Request, res: Response, next: NextFunction) {
  const staff = currentStaff(req);
  if (!staff) {
    res.status(401).json({ error: { code: 'STAFF_AUTH_REQUIRED', message: 'Please sign in to the staff panel.' } });
    return;
  }
  res.locals.staff = staff;
  next();
}
