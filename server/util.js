import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const bad = (msg, details) => new HttpError(400, msg, details);
export const unauthorized = (msg = 'Please sign in to continue.') => new HttpError(401, msg);
export const forbidden = (msg = 'You do not have access to this resource.') => new HttpError(403, msg);
export const notFound = (msg = 'Not found.') => new HttpError(404, msg);
export const unavailable = (msg, details) => new HttpError(503, msg, details);

export const id = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

export function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export function str(value, { field = 'value', min = 0, max = 20000, required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw bad(`${field} is required.`);
    return '';
  }
  if (typeof value !== 'string') throw bad(`${field} must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw bad(`${field} is required.`);
  if (trimmed.length < min) throw bad(`${field} must be at least ${min} characters.`);
  if (trimmed.length > max) throw bad(`${field} must be ${max} characters or fewer.`);
  return trimmed;
}

export function email(value) {
  const clean = str(value, { field: 'Email', required: true, max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) throw bad('Please enter a valid email address.');
  return clean;
}

export function password(value) {
  const raw = typeof value === 'string' ? value : '';
  if (raw.length < 8) throw bad('Password must be at least 8 characters.');
  if (raw.length > 200) throw bad('Password must be 200 characters or fewer.');
  return raw;
}

export function num(value, { field = 'value', min = 0, max = 100000, fallback = 0 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function oneOf(value, allowed, { field = 'value', fallback } = {}) {
  if (allowed.includes(value)) return value;
  if (fallback !== undefined) return fallback;
  throw bad(`${field} must be one of: ${allowed.join(', ')}.`);
}

const buckets = new Map();
export function rateLimit({ key, limit, windowMs }) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || now > bucket.reset) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    throw new HttpError(429, 'Too many requests. Please wait a moment and try again.');
  }
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    plan: user.plan,
    premiumUntil: user.premiumUntil || null,
    avatar: user.avatar || 'nexus',
    createdAt: user.createdAt,
    video: {
      allowanceSeconds: user.videoAllowanceSeconds ?? 120,
      usedSeconds: Math.round((user.videoSecondsUsed || 0) * 10) / 10,
      remainingSeconds: Math.max(0, Math.round(((user.videoAllowanceSeconds ?? 120) - (user.videoSecondsUsed || 0)) * 10) / 10)
    }
  };
}

export function truncate(text, max = 4000) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export async function fetchJson(url, { timeoutMs = 20000, ...init } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { ok: res.ok, status: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}
