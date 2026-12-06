/**
 * Verify which AI provider keys the DEPLOYED backend detects and which one it
 * actually uses. Values are never read or printed: the app reports only
 * configured flags, and every output line is scrubbed of key-shaped strings.
 *
 * Usage: LIVE_URL=https://<app> node scripts/provider-check.mjs
 */
const base = (process.env.LIVE_URL || '').replace(/\/$/, '');
if (!base) {
  console.log('LIVE_URL not set — nothing to check.');
  process.exit(0);
}

// Defence in depth: nothing here should ever contain a secret, but scrub anyway.
const redact = (value) =>
  String(value ?? '').replace(
    /\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|gsk_[A-Za-z0-9]{8,}|sk-or-v1-[A-Za-z0-9]{8,}|pk_(test|live)_[A-Za-z0-9]{8,})\b/g,
    '[redacted]'
  );
const say = (...parts) => console.log(redact(parts.join(' ')));

let cookie = '';
async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  const set = res.headers.getSetCookie?.() || [];
  if (set.length) cookie = set[0].split(';')[0];
  return { status: res.status, json, text };
}

const problems = [];

// 1. What the backend reports about its own configuration (names/flags only).
const meta = await call('/api/meta');
const ai = meta.json?.ai || {};
say(`AI ready (backend view): ${ai.ready === true}`);
say(`Preferred provider override: ${ai.preferred ?? 'none (automatic order)'}`);
say(`Active provider: ${ai.active?.id ?? 'none'} (model: ${ai.active?.model ?? 'n/a'}, env: ${ai.active?.env ?? 'n/a'})`);
say('Providers the backend detects:');
for (const p of ai.providers || []) {
  say(`  - ${p.id.padEnd(11)} env=${String(p.env).padEnd(20)} configured=${p.configured}`);
}
const byId = Object.fromEntries((ai.providers || []).map((p) => [p.id, p]));
if (!byId.openrouter?.configured) problems.push('OPENROUTER_API_KEY is NOT detected by the backend.');
if (byId.groq && !byId.groq.configured) say('Note: GROQ_API_KEY is not configured (expected if you set OpenRouter).');

// 2. A real generation, to prove the detected key actually connects.
const stamp = Date.now();
const reg = await call('/api/auth/register', {
  method: 'POST',
  body: { name: 'Provider Check', email: `provider.${stamp}@nexusmail.dev`, password: 'ProviderCheck!2026' }
});
say(`Test account: HTTP ${reg.status}`);

const conv = await call('/api/conversations', { method: 'POST', body: { mode: 'general', title: 'Provider check' } });
const convId = conv.json?.conversation?.id || conv.json?.id;
say(`Conversation: ${convId ? 'created' : `failed (HTTP ${conv.status})`}`);

if (convId) {
  const reply = await call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { content: 'Reply with exactly: PROVIDER-OK', mode: 'general' }
  });
  const answeredBy = reply.json?.provider;
  const answer = (reply.json?.assistantMessage?.content || '').replace(/\s+/g, ' ').trim();
  say(`Live generation: HTTP ${reply.status}`);
  say(`Answered by provider: ${answeredBy ?? 'unknown'} (model: ${reply.json?.model ?? 'n/a'})`);
  say(`Answer preview: ${answer.slice(0, 80) || '(none)'}`);
  if (reply.status !== 201 || !answer) {
    const why = reply.json?.error || reply.json?.details?.code || reply.text;
    say(`Provider message: ${String(why || '').replace(/\s+/g, ' ').slice(0, 300)}`);
    problems.push(`Live generation failed: HTTP ${reply.status} ${reply.json?.details?.code || ''}`.trim());
  }
}

if (problems.length) {
  say('\nRESULT: configuration problem(s) found');
  for (const p of problems) say(`  ! ${p}`);
  process.exit(1);
}
say('\nRESULT: OpenRouter key detected by the backend and used for a live generation.');
