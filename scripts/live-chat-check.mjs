/**
 * Live end-to-end check: registers a throwaway account on a running deployment
 * and asks the real chat endpoint a question, asserting that a model actually
 * answered (non-empty text + reported provider). Exits non-zero otherwise.
 *
 * Usage: LIVE_URL=https://your-app node scripts/live-chat-check.mjs
 */
const base = (process.env.LIVE_URL || 'https://k6f04alr2a.dev.ap-jt.com').replace(/\/$/, '');
const stamp = Date.now();
const email = process.env.PROBE_EMAIL || `probe.${stamp}@nexusmail.dev`;
const password = process.env.PROBE_PASSWORD || 'NexusProbe2026';
const prompt =
  process.env.PROBE_PROMPT ||
  'In two short sentences: what is 17 + 25, and what is the capital of Nigeria?';

function cookieHeader(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const raw = list.length ? list : [res.headers.get('set-cookie')].filter(Boolean);
  return raw.map((c) => String(c).split(';')[0]).join('; ');
}

function fail(message, extra) {
  console.error(`FAIL: ${message}`);
  if (extra !== undefined) console.error(JSON.stringify(extra, null, 2));
  process.exit(1);
}

// 1. What does the server think is active?
const metaRes = await fetch(`${base}/api/meta`);
if (!metaRes.ok) fail(`GET /api/meta returned ${metaRes.status}`);
const meta = await metaRes.json();
const ai = meta.ai || {};
console.log('--- provider resolution ---');
console.log('ai.ready      :', ai.ready);
console.log('ai.preferred  :', ai.preferred ?? null);
console.log('ai.active     :', ai.active ? `${ai.active.id} (${ai.active.model})` : null);
console.log(
  'configured    :',
  (ai.providers || []).filter((p) => p.configured).map((p) => p.id).join(', ') || '(none)'
);

// 2. Register a fresh account and keep the session cookie.
const regRes = await fetch(`${base}/api/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'Live Probe', email, password })
});
const regBody = await regRes.json().catch(() => null);
if (!regRes.ok) fail(`register returned ${regRes.status}`, regBody);
const cookie = cookieHeader(regRes);
if (!cookie) fail('register returned no session cookie');

// 3. Ask the real chat endpoint a question.
console.log('\n--- live chat request ---');
console.log('user prompt   :', prompt);
const started = Date.now();
const chatRes = await fetch(`${base}/api/chat/ephemeral`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ content: prompt, mode: 'general' })
});
const body = await chatRes.json().catch(() => null);
const elapsed = Date.now() - started;

if (!chatRes.ok) fail(`chat returned ${chatRes.status} after ${elapsed}ms`, body);
const content = String(body?.content || '').trim();
if (!content) fail('chat returned an empty answer', body);
if (!body?.provider) fail('chat did not report which provider answered', body);
if (/no ai model is connected/i.test(content)) fail('server reported no connected model', body);

console.log('http status   :', chatRes.status);
console.log('answered by   :', `${body.provider} / ${body.model}`);
console.log('latency       :', `${elapsed}ms`);
console.log('answer length :', `${content.length} chars`);
console.log('\n--- answer ---\n' + content.slice(0, 1200));
console.log('\nPASS: live chat returned a real answer.');
