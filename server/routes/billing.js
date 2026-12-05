import express from 'express';
import crypto from 'node:crypto';
import { store, COLLECTIONS } from '../db.js';
import { requireAuth } from '../auth.js';
import { wrap, str, oneOf, nowIso, id, bad, HttpError, publicUser, rateLimit, fetchJson } from '../util.js';

const router = express.Router();

export const PAYSTACK_PUBLIC_KEY = process.env.PAYSTACK_PUBLIC_KEY || 'pk_test_9df7520ef799dcd1e3d6eca3463b11a26eee7911';
const PAYSTACK_BASE = 'https://api.paystack.co';

export function paystackConfig() {
  const secret = process.env.PAYSTACK_SECRET_KEY || '';
  const publicKey = PAYSTACK_PUBLIC_KEY;
  return {
    publicKey,
    secretConfigured: Boolean(secret),
    testMode: publicKey.startsWith('pk_test'),
    liveMode: publicKey.startsWith('pk_live') && Boolean(secret),
    currency: process.env.PAYSTACK_CURRENCY || 'NGN'
  };
}

export const PLANS = {
  premium_monthly: {
    id: 'premium_monthly',
    label: 'Premium Monthly',
    amountKobo: Number(process.env.PREMIUM_MONTHLY_KOBO || 250000),
    days: 30,
    perks: ['Extended video allowance (15 minutes total)', 'Longer clips and priority image generation', 'Unlimited conversation history and memories', 'Full Islamic research and comparative tools']
  },
  premium_yearly: {
    id: 'premium_yearly',
    label: 'Premium Yearly',
    amountKobo: Number(process.env.PREMIUM_YEARLY_KOBO || 2000000),
    days: 365,
    perks: ['Everything in Premium Monthly', 'Two months free', 'Early access to new Nexus modules']
  }
};

function planList() {
  return Object.values(PLANS).map((plan) => ({
    id: plan.id,
    label: plan.label,
    amount: plan.amountKobo / 100,
    currency: paystackConfig().currency,
    days: plan.days,
    perks: plan.perks
  }));
}

router.get('/config', wrap(async (req, res) => {
  const config = paystackConfig();
  res.json({
    ...config,
    plans: planList(),
    checkoutReady: config.secretConfigured,
    note: config.secretConfigured
      ? `Server-side verification is enabled in ${config.testMode ? 'Paystack test' : 'Paystack live'} mode.`
      : 'The public key is configured, but server-side verification needs PAYSTACK_SECRET_KEY in Settings → Environment variables. Until then checkout cannot be initialised, and premium is never activated from the browser alone.'
  });
}));

router.post('/initialize', requireAuth, wrap(async (req, res) => {
  rateLimit({ key: `pay:${req.user.id}`, limit: 10, windowMs: 60000 });
  const planId = oneOf(req.body?.planId, Object.keys(PLANS), { field: 'Plan', fallback: 'premium_monthly' });
  const plan = PLANS[planId];
  const config = paystackConfig();
  if (!config.secretConfigured) {
    throw new HttpError(503, 'Paystack server verification is not configured yet. Add PAYSTACK_SECRET_KEY (test secret key) in Settings → Environment variables to enable checkout.', {
      code: 'PAYSTACK_SECRET_MISSING',
      publicKey: config.publicKey,
      plans: planList()
    });
  }
  const reference = `nexus_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
  const origin = `${req.protocol}://${req.get('host')}`;
  const payload = {
    email: req.user.email,
    amount: plan.amountKobo,
    currency: config.currency,
    reference,
    callback_url: `${origin}/?billing=verify&reference=${reference}`,
    metadata: { userId: req.user.id, planId: plan.id, product: 'ABUMUSA NEXUS AI' }
  };
  const data = await fetchJson(`${PAYSTACK_BASE}/transaction/initialize`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!data?.status) throw new HttpError(502, data?.message || 'Paystack could not initialise this transaction.');

  await store.put(COLLECTIONS.payments, {
    id: id(),
    userId: req.user.id,
    reference,
    planId: plan.id,
    amountKobo: plan.amountKobo,
    currency: config.currency,
    status: 'pending',
    provider: 'paystack',
    testMode: config.testMode,
    createdAt: nowIso(),
    updatedAt: nowIso()
  });

  res.json({
    reference,
    authorizationUrl: data.data.authorization_url,
    accessCode: data.data.access_code,
    publicKey: config.publicKey,
    testMode: config.testMode,
    plan: { id: plan.id, label: plan.label, amount: plan.amountKobo / 100, currency: config.currency }
  });
}));

async function activatePremium(userId, { reference, planId, amountKobo, currency, channel }) {
  const user = await store.get(COLLECTIONS.users, userId);
  if (!user) throw new HttpError(404, 'Account not found for this payment.');
  const plan = PLANS[planId] || PLANS.premium_monthly;
  const base = user.premiumUntil && user.premiumUntil > nowIso() ? new Date(user.premiumUntil).getTime() : Date.now();
  user.plan = 'premium';
  user.premiumUntil = new Date(base + plan.days * 86400000).toISOString();
  user.updatedAt = nowIso();
  await store.put(COLLECTIONS.users, user);
  return { user, plan, amountKobo, currency, channel, reference };
}

router.post('/verify', requireAuth, wrap(async (req, res) => {
  rateLimit({ key: `verify:${req.user.id}`, limit: 20, windowMs: 60000 });
  const reference = str(req.body?.reference, { field: 'Reference', required: true, max: 120 });
  const config = paystackConfig();
  if (!config.secretConfigured) {
    throw new HttpError(503, 'Server-side verification is not configured. Add PAYSTACK_SECRET_KEY in Settings → Environment variables. Premium is never activated from a browser message alone.', { code: 'PAYSTACK_SECRET_MISSING' });
  }

  const [pending] = await store.list(COLLECTIONS.payments, { where: { reference } });
  if (!pending) throw bad('Unknown payment reference for this application.');
  if (pending.userId !== req.user.id) throw new HttpError(403, 'This payment belongs to another account.');

  if (pending.status === 'success') {
    return res.json({ status: 'success', alreadyVerified: true, user: publicUser(req.user), payment: pending });
  }

  const data = await fetchJson(`${PAYSTACK_BASE}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` }
  });
  if (!data?.status || !data?.data) throw new HttpError(502, data?.message || 'Paystack verification failed.');

  const tx = data.data;
  const expected = PLANS[pending.planId]?.amountKobo || pending.amountKobo;
  const amountOk = Number(tx.amount) >= Number(expected);
  const currencyOk = String(tx.currency || '').toUpperCase() === String(pending.currency || 'NGN').toUpperCase();
  const succeeded = tx.status === 'success';

  pending.status = succeeded && amountOk && currencyOk ? 'success' : succeeded ? 'failed' : tx.status;
  pending.providerStatus = tx.status;
  pending.gatewayResponse = tx.gateway_response || null;
  pending.channel = tx.channel || null;
  pending.paidAt = tx.paid_at || null;
  pending.amountPaid = tx.amount;
  pending.updatedAt = nowIso();
  pending.verification = {
    amountOk,
    currencyOk,
    expectedAmount: expected,
    paidAmount: Number(tx.amount),
    verifiedAt: nowIso(),
    mode: config.testMode ? 'test' : 'live'
  };
  await store.put(COLLECTIONS.payments, pending);

  if (pending.status !== 'success') {
    throw new HttpError(402, succeeded
      ? 'Paystack reported a successful charge but the amount or currency did not match the selected plan, so premium was not activated.'
      : `Paystack reports this transaction as "${tx.status}", so premium was not activated.`, { code: 'PAYMENT_NOT_SUCCESSFUL' });
  }

  const activation = await activatePremium(pending.userId, {
    reference,
    planId: pending.planId,
    amountKobo: pending.amountKobo,
    currency: pending.currency,
    channel: tx.channel
  });
  res.json({ status: 'success', user: publicUser(activation.user), payment: pending, premiumUntil: activation.user.premiumUntil });
}));

// Paystack server-to-server webhook. Signature verified with the secret key.
export async function paystackWebhookHandler(req, res) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return res.status(503).json({ ok: false, error: 'webhook-not-configured' });
  const signature = req.get('x-paystack-signature');
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  const hash = crypto.createHmac('sha512', secret).update(raw).digest('hex');
  if (!signature || hash.length !== signature.length || !crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(signature))) {
    return res.status(401).json({ ok: false, error: 'invalid-signature' });
  }
  let event;
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    return res.status(400).json({ ok: false, error: 'invalid-payload' });
  }
  res.json({ ok: true });
  if (event?.event !== 'charge.success') return;
  const reference = event.data?.reference;
  if (!reference) return;
  const [record] = await store.list(COLLECTIONS.payments, { where: { reference } });
  if (!record || record.status === 'success') return;
  const expected = PLANS[record.planId]?.amountKobo || record.amountKobo;
  if (Number(event.data.amount) < Number(expected)) return;
  record.status = 'success';
  record.providerStatus = 'success';
  record.channel = event.data.channel || null;
  record.paidAt = event.data.paid_at || nowIso();
  record.updatedAt = nowIso();
  record.verification = { source: 'webhook', verifiedAt: nowIso() };
  await store.put(COLLECTIONS.payments, record);
  await activatePremium(record.userId, {
    reference,
    planId: record.planId,
    amountKobo: record.amountKobo,
    currency: record.currency,
    channel: record.channel
  });
}

router.get('/payments', requireAuth, wrap(async (req, res) => {
  const payments = await store.list(COLLECTIONS.payments, { where: { userId: req.user.id }, sort: { field: 'createdAt', dir: 'desc' } });
  res.json({ payments, config: paystackConfig(), plans: planList() });
}));

export default router;
