import express from 'express';
import { store, COLLECTIONS } from '../db.js';
import { requireAdmin } from '../auth.js';
import { wrap, str, oneOf, num, nowIso, bad, notFound, publicUser } from '../util.js';
import { providerCatalog, aiReady, configuredProviders } from '../ai/llm.js';
import { videoProviders, FREE_VIDEO_SECONDS, PREMIUM_VIDEO_SECONDS } from '../ai/video.js';
import { imageProviderStatus } from '../ai/images.js';
import { researchProviderStatus } from '../ai/research.js';
import { paystackConfig, PLANS } from './billing.js';

const router = express.Router();
router.use(requireAdmin);

const DEFAULT_FLAGS = {
  registrationOpen: true,
  chatEnabled: true,
  researchEnabled: true,
  imagesEnabled: true,
  videoEnabled: true,
  voiceEnabled: true,
  maintenanceNotice: ''
};

async function flags() {
  const doc = await store.get(COLLECTIONS.appSettings, 'features');
  return { ...DEFAULT_FLAGS, ...(doc || {}) };
}

router.get('/overview', wrap(async (req, res) => {
  const [users, conversations, messages, memories, videos, payments, errors] = await Promise.all([
    store.list(COLLECTIONS.users),
    store.list(COLLECTIONS.conversations),
    store.count(COLLECTIONS.messages),
    store.count(COLLECTIONS.memories),
    store.list(COLLECTIONS.videos),
    store.list(COLLECTIONS.payments),
    store.list(COLLECTIONS.errors, { sort: { field: 'createdAt', dir: 'desc' }, limit: 20 })
  ]);
  const revenue = payments
    .filter((p) => p.status === 'success')
    .reduce((sum, p) => sum + (Number(p.amountKobo) || 0), 0);
  res.json({
    counts: {
      users: users.length,
      premiumUsers: users.filter((u) => u.plan === 'premium').length,
      conversations: conversations.length,
      messages,
      memories,
      videos: videos.length,
      videoSeconds: Math.round(videos.filter((v) => v.status === 'succeeded').reduce((s, v) => s + (v.durationSeconds || 0), 0)),
      payments: payments.length
    },
    revenue: { amount: revenue / 100, currency: paystackConfig().currency, successful: payments.filter((p) => p.status === 'success').length },
    providers: providerCatalog(),
    connectedProviders: configuredProviders().map((p) => p.id),
    aiReady: aiReady(),
    video: { providers: videoProviders(), freeSeconds: FREE_VIDEO_SECONDS, premiumSeconds: PREMIUM_VIDEO_SECONDS },
    images: imageProviderStatus(),
    research: researchProviderStatus(),
    paystack: paystackConfig(),
    flags: await flags(),
    errors,
    db: store.backendKind,
    generatedAt: nowIso()
  });
}));

router.get('/users', wrap(async (req, res) => {
  const q = str(req.query.q, { field: 'Search', max: 120 }).toLowerCase();
  const users = await store.list(COLLECTIONS.users, { sort: { field: 'createdAt', dir: 'desc' } });
  const filtered = q
    ? users.filter((u) => `${u.email} ${u.name}`.toLowerCase().includes(q))
    : users;
  res.json({
    users: filtered.slice(0, 200).map((u) => ({
      ...publicUser(u),
      status: u.status || 'active',
      lastLoginAt: u.lastLoginAt || null,
      videoAllowanceSeconds: u.videoAllowanceSeconds ?? FREE_VIDEO_SECONDS
    }))
  });
}));

router.patch('/users/:id', wrap(async (req, res) => {
  const user = await store.get(COLLECTIONS.users, req.params.id);
  if (!user) throw notFound('User not found.');
  if (req.body?.role !== undefined) user.role = oneOf(req.body.role, ['user', 'admin'], { field: 'Role', fallback: user.role });
  if (req.body?.status !== undefined) user.status = oneOf(req.body.status, ['active', 'suspended'], { field: 'Status', fallback: user.status || 'active' });
  if (req.body?.plan !== undefined) {
    user.plan = oneOf(req.body.plan, ['free', 'premium'], { field: 'Plan', fallback: user.plan });
    if (user.plan === 'premium' && !user.premiumUntil) {
      user.premiumUntil = new Date(Date.now() + 30 * 86400000).toISOString();
    }
    if (user.plan === 'free') user.premiumUntil = null;
  }
  if (req.body?.premiumUntil !== undefined) {
    user.premiumUntil = req.body.premiumUntil ? String(req.body.premiumUntil) : null;
  }
  if (req.body?.videoAllowanceSeconds !== undefined) {
    user.videoAllowanceSeconds = num(req.body.videoAllowanceSeconds, { field: 'Allowance', min: 0, max: 100000, fallback: user.videoAllowanceSeconds });
  }
  if (req.body?.resetVideoUsage) {
    user.videoSecondsUsed = 0;
    user.videoReservedSeconds = 0;
  }
  if (req.user.id === user.id && user.role !== 'admin') {
    throw bad('You cannot remove your own administrator access.');
  }
  user.updatedAt = nowIso();
  await store.put(COLLECTIONS.users, user);
  res.json({ user: { ...publicUser(user), status: user.status || 'active' } });
}));

router.get('/settings', wrap(async (req, res) => {
  const providersDoc = await store.get(COLLECTIONS.appSettings, 'providers');
  res.json({
    flags: await flags(),
    providers: providerCatalog(),
    providerSettings: {
      order: providersDoc?.order || [],
      disabled: providersDoc?.disabled || []
    }
  });
}));

router.patch('/settings', wrap(async (req, res) => {
  if (req.body?.flags) {
    const current = await flags();
    const next = { ...current, id: 'features' };
    for (const key of Object.keys(DEFAULT_FLAGS)) {
      if (req.body.flags[key] !== undefined) {
        next[key] = key === 'maintenanceNotice'
          ? str(req.body.flags[key], { field: 'Maintenance notice', max: 400 })
          : Boolean(req.body.flags[key]);
      }
    }
    await store.put(COLLECTIONS.appSettings, next);
  }
  if (req.body?.providerSettings) {
    const order = Array.isArray(req.body.providerSettings.order)
      ? req.body.providerSettings.order.filter((p) => typeof p === 'string').slice(0, 20)
      : [];
    const disabled = Array.isArray(req.body.providerSettings.disabled)
      ? req.body.providerSettings.disabled.filter((p) => typeof p === 'string').slice(0, 20)
      : [];
    await store.put(COLLECTIONS.appSettings, { id: 'providers', order, disabled, updatedAt: nowIso() });
  }
  res.json({ flags: await flags() });
}));

router.get('/payments', wrap(async (req, res) => {
  const payments = await store.list(COLLECTIONS.payments, { sort: { field: 'createdAt', dir: 'desc' }, limit: 200 });
  const users = await store.list(COLLECTIONS.users);
  const byId = new Map(users.map((u) => [u.id, u]));
  res.json({
    payments: payments.map((p) => ({
      id: p.id,
      reference: p.reference,
      email: byId.get(p.userId)?.email || p.email || 'unknown',
      planId: p.planId,
      amount: (Number(p.amountKobo) || 0) / 100,
      currency: p.currency || paystackConfig().currency,
      status: p.status,
      channel: p.channel || null,
      createdAt: p.createdAt,
      verifiedAt: p.verifiedAt || null
    })),
    plans: Object.values(PLANS).map((p) => ({ id: p.id, label: p.label, amount: p.amountKobo / 100, days: p.days })),
    paystack: paystackConfig()
  });
}));

router.get('/errors', wrap(async (req, res) => {
  const errors = await store.list(COLLECTIONS.errors, { sort: { field: 'createdAt', dir: 'desc' }, limit: 200 });
  res.json({ errors });
}));

router.delete('/errors', wrap(async (req, res) => {
  const errors = await store.list(COLLECTIONS.errors);
  for (const error of errors) await store.del(COLLECTIONS.errors, error.id);
  res.json({ ok: true, deleted: errors.length });
}));

export default router;
