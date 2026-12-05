import crypto from 'node:crypto';
import { store, COLLECTIONS } from './db.js';
import { id, nowIso, parseCookies, unauthorized, forbidden } from './util.js';

const COOKIE = 'nexus_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const SECRET_DOC = 'security';

let appSecret = null;

export async function initSecurity() {
  const existing = await store.get(COLLECTIONS.appSettings, SECRET_DOC);
  if (existing?.sessionSecret) {
    appSecret = existing.sessionSecret;
    return;
  }
  const doc = {
    id: SECRET_DOC,
    sessionSecret: crypto.randomBytes(48).toString('hex'),
    createdAt: nowIso()
  };
  await store.put(COLLECTIONS.appSettings, doc);
  appSecret = doc.sessionSecret;
}

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt);
  return `scrypt$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, salt, hex] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hex) return false;
  const key = await scrypt(password, salt);
  const expected = Buffer.from(hex, 'hex');
  if (expected.length !== key.length) return false;
  return crypto.timingSafeEqual(expected, key);
}

export function signToken(value) {
  return crypto.createHmac('sha256', appSecret || 'unset').update(value).digest('hex');
}

export async function createSession(userId, req) {
  const sessionId = id();
  const secret = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await store.put(COLLECTIONS.sessions, {
    id: sessionId,
    userId,
    secretHash: sha256(secret),
    createdAt: nowIso(),
    expiresAt,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    ip: String(req.ip || '').slice(0, 60)
  });
  return { sessionId, token: `${sessionId}.${secret}`, expiresAt };
}

export function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' || process.env.FORCE_SECURE_COOKIES === '1';
  const parts = [
    `${COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export async function destroySession(token) {
  if (!token) return;
  const [sessionId] = token.split('.');
  if (sessionId) await store.del(COLLECTIONS.sessions, sessionId);
}

export function readSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return cookies[COOKIE] || '';
}

export async function attachUser(req, res, next) {
  try {
    const token = readSessionToken(req);
    if (token) {
      const [sessionId, secret] = token.split('.');
      if (sessionId && secret) {
        const session = await store.get(COLLECTIONS.sessions, sessionId);
        if (session && session.expiresAt > nowIso() && session.secretHash === sha256(secret)) {
          const user = await store.get(COLLECTIONS.users, session.userId);
          if (user && user.status !== 'suspended') {
            req.user = user;
            req.sessionId = sessionId;
          }
        }
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req, res, next) {
  if (!req.user) return next(unauthorized());
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== 'admin') return next(forbidden('Administrator access required.'));
  next();
}

export async function purgeExpiredSessions() {
  try {
    const sessions = await store.list(COLLECTIONS.sessions);
    const cutoff = nowIso();
    for (const session of sessions) {
      if (session.expiresAt < cutoff) await store.del(COLLECTIONS.sessions, session.id);
    }
  } catch {
    /* non-fatal */
  }
}
