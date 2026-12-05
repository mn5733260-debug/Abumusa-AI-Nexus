import express from 'express';
import crypto from 'node:crypto';
import { store, COLLECTIONS } from '../db.js';
import {
  attachUser, createSession, setSessionCookie, clearSessionCookie, readSessionToken,
  destroySession, hashPassword, verifyPassword, requireAuth, purgeExpiredSessions
} from '../auth.js';
import { wrap, str, email, password, id, nowIso, bad, unauthorized, publicUser, rateLimit, oneOf } from '../util.js';

const router = express.Router();

function isAdminEmail(address) {
  const list = String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(address);
}

router.post('/register', wrap(async (req, res) => {
  rateLimit({ key: `register:${req.ip}`, limit: 12, windowMs: 10 * 60000 });
  const address = email(req.body?.email);
  const name = str(req.body?.name, { field: 'Name', required: true, min: 2, max: 60 });
  const pw = password(req.body?.password);

  const existing = await store.list(COLLECTIONS.users, { where: { email: address } });
  if (existing.length) throw bad('An account with this email already exists. Try signing in instead.');

  const totalUsers = await store.count(COLLECTIONS.users);
  const user = {
    id: id(),
    email: address,
    name,
    passwordHash: await hashPassword(pw),
    role: totalUsers === 0 || isAdminEmail(address) ? 'admin' : 'user',
    plan: 'free',
    premiumUntil: null,
    avatar: 'nexus',
    status: 'active',
    videoAllowanceSeconds: Number(process.env.FREE_VIDEO_SECONDS || 120),
    videoSecondsUsed: 0,
    videoReservedSeconds: 0,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  await store.put(COLLECTIONS.users, user);
  const { token } = await createSession(user.id, req);
  setSessionCookie(res, token);
  await purgeExpiredSessions();
  res.status(201).json({ user: publicUser(user), isFirstUser: totalUsers === 0 });
}));

router.post('/login', wrap(async (req, res) => {
  rateLimit({ key: `login:${req.ip}`, limit: 20, windowMs: 10 * 60000 });
  const address = email(req.body?.email);
  const pw = String(req.body?.password || '');
  const [user] = await store.list(COLLECTIONS.users, { where: { email: address } });
  if (!user || !(await verifyPassword(pw, user.passwordHash))) {
    throw unauthorized('Email or password is incorrect.');
  }
  if (user.status === 'suspended') throw unauthorized('This account is suspended. Contact the administrator.');
  const { token } = await createSession(user.id, req);
  setSessionCookie(res, token);
  await purgeExpiredSessions();
  res.json({ user: publicUser(user) });
}));

router.post('/logout', wrap(async (req, res) => {
  const token = readSessionToken(req);
  await destroySession(token);
  clearSessionCookie(res);
  res.json({ ok: true });
}));

router.get('/me', attachUser, wrap(async (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: publicUser(req.user) });
}));

router.post('/forgot-password', wrap(async (req, res) => {
  rateLimit({ key: `forgot:${req.ip}`, limit: 8, windowMs: 15 * 60000 });
  const address = email(req.body?.email);
  const [user] = await store.list(COLLECTIONS.users, { where: { email: address } });
  const generic = { ok: true, message: 'If that email has an account, a reset code has been created.' };
  if (!user) return res.json(generic);

  const rawToken = crypto.randomBytes(24).toString('hex');
  await store.put(COLLECTIONS.resets, {
    id: id(),
    userId: user.id,
    tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex'),
    expiresAt: new Date(Date.now() + 30 * 60000).toISOString(),
    used: false,
    createdAt: nowIso()
  });
  const emailConfigured = Boolean(process.env.SMTP_HOST || process.env.RESEND_API_KEY);
  console.log(`[nexus-auth] password reset issued for ${address}`);
  res.json({
    ...generic,
    emailDelivery: emailConfigured ? 'email' : 'not-configured',
    resetToken: emailConfigured ? undefined : rawToken,
    note: emailConfigured
      ? 'Check your inbox for the reset code.'
      : 'No email service is connected, so the one-time reset code is shown here for this session. Add RESEND_API_KEY or SMTP_HOST to send reset emails.'
  });
}));

router.post('/reset-password', wrap(async (req, res) => {
  rateLimit({ key: `reset:${req.ip}`, limit: 12, windowMs: 15 * 60000 });
  const rawToken = str(req.body?.token, { field: 'Reset code', required: true, max: 200 });
  const pw = password(req.body?.password);
  const hash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const [record] = await store.list(COLLECTIONS.resets, { where: { tokenHash: hash } });
  if (!record || record.used || record.expiresAt < nowIso()) throw bad('This reset code is invalid or has expired. Request a new one.');
  const user = await store.get(COLLECTIONS.users, record.userId);
  if (!user) throw bad('This reset code is invalid or has expired. Request a new one.');
  user.passwordHash = await hashPassword(pw);
  user.updatedAt = nowIso();
  await store.put(COLLECTIONS.users, user);
  record.used = true;
  await store.put(COLLECTIONS.resets, record);
  const sessions = await store.list(COLLECTIONS.sessions, { where: { userId: user.id } });
  for (const session of sessions) await store.del(COLLECTIONS.sessions, session.id);
  res.json({ ok: true });
}));

router.post('/change-password', attachUser, requireAuth, wrap(async (req, res) => {
  const current = String(req.body?.currentPassword || '');
  const next = password(req.body?.newPassword);
  if (!(await verifyPassword(current, req.user.passwordHash))) throw bad('Current password is incorrect.');
  req.user.passwordHash = await hashPassword(next);
  req.user.updatedAt = nowIso();
  await store.put(COLLECTIONS.users, req.user);
  res.json({ ok: true });
}));

export default router;
export { oneOf };
