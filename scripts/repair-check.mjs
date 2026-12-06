/**
 * Live repair verification against the deployed app.
 *
 * Proves the repaired features actually work end to end, not just that the
 * server boots: neural speech audio, image analysis, the project builder, and
 * conversation context across turns.
 *
 * Usage: LIVE_URL=https://<app> node scripts/repair-check.mjs
 */
const base = (process.env.LIVE_URL || '').replace(/\/$/, '');
if (!base) {
  console.log('LIVE_URL not set — skipping live repair checks.');
  process.exit(0);
}

const stamp = Date.now();
const email = `repair.${stamp}@nexusmail.dev`;
const password = 'RepairCheck!2026';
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
    /* non-JSON body */
  }
  const set = res.headers.getSetCookie?.() || [];
  if (set.length) cookie = set[0].split(';')[0];
  return { status: res.status, json, text };
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

let r = await call('/api/auth/register', { method: 'POST', body: { name: 'Repair Check', email, password } });
check('register a live account', r.status === 201 || r.status === 200, `HTTP ${r.status}`);

r = await call('/api/voice/status');
const ready = (r.json?.providers || []).filter((p) => p.ready);
check(
  'voice status reports a ready speech provider',
  r.status === 200 && ready.length > 0,
  ready.map((p) => p.id).join(',') || 'none configured'
);

r = await call('/api/voice/tts', {
  method: 'POST',
  body: { text: 'Peace be upon you. This is a live voice test from Abumusa Nexus AI.', voice: 'Kore' }
});
const audio = r.json?.audio || '';
check(
  'live speech synthesises real audio',
  r.status === 200 && audio.startsWith('data:audio/') && audio.length > 4000,
  `${r.json?.provider || `HTTP ${r.status}`} ${Math.round(audio.length / 1024)}KB`
);

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AL+2wAAAABJRU5ErkJggg==';
r = await call('/api/images/analyze', { method: 'POST', body: { dataUrl: png, question: 'Describe this image.' } });
const analysis = r.json?.analysis || r.json?.text || '';
check('image analysis returns vision output', r.status === 200 && analysis.length > 0, `HTTP ${r.status} ${analysis.slice(0, 60)}`);

r = await call('/api/code', {
  method: 'POST',
  body: {
    task: 'project',
    instruction: 'A tiny landing page for a mosque library: index.html plus style.css, complete and runnable.',
    language: 'javascript'
  }
});
const run = r.json?.run || r.json;
check(
  'app builder returns a saved project run',
  (r.status === 201 || r.status === 200) && Boolean(run?.id),
  `HTTP ${r.status} ${run?.id || r.text?.slice(0, 80)}`
);

r = await call('/api/conversations', { method: 'POST', body: { mode: 'general', title: 'Repair check' } });
const convId = r.json?.conversation?.id || r.json?.id;
check('conversation created', Boolean(convId), convId || `HTTP ${r.status}`);

if (convId) {
  const first = await call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { content: 'My name is Zayd. Please remember it.', mode: 'general' }
  });
  const second = await call(`/api/conversations/${convId}/messages`, {
    method: 'POST',
    body: { content: 'What is my name?', mode: 'general' }
  });
  const reply = (second.json?.assistantMessage?.content || '').toLowerCase();
  check(
    'follow-up turn keeps conversation context',
    first.status === 201 && second.status === 201 && reply.includes('zayd'),
    reply.slice(0, 70) || `HTTP ${second.status}`
  );
}

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} live repair checks passed`);
if (failed.length) process.exit(1);
