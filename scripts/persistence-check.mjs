/**
 * Persistence probe for a Postgres-backed deployment.
 *
 * Proves that user accounts, conversations and settings survive a redeploy:
 *
 *   1. seed   — registers an account, creates a conversation with a unique
 *               marker title, changes a setting, and writes the credentials to
 *               a local state file (never committed).
 *   2. verify — after a redeploy, logs in with the SAME credentials and asserts
 *               the conversation and the setting are still there.
 *
 * Usage:
 *   LIVE_URL=https://your-app node scripts/persistence-check.mjs seed
 *   # ...redeploy the app...
 *   LIVE_URL=https://your-app node scripts/persistence-check.mjs verify
 *
 * Exits non-zero on any failure. The state file defaults to /tmp and holds a
 * throwaway probe password only.
 */
import fs from 'node:fs';

const base = (process.env.LIVE_URL || 'https://k6f04alr2a.dev.ap-jt.com').replace(/\/$/, '');
const mode = process.argv[2] || 'seed';
const stateFile = process.env.PERSIST_STATE || '/tmp/nexus-persist.json';
const password = process.env.PROBE_PASSWORD || 'NexusPersist2026';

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

async function json(path, options = {}) {
  const res = await fetch(`${base}${path}`, options);
  const body = await res.json().catch(() => null);
  return { res, body };
}

async function health() {
  const { res, body } = await json('/api/health');
  if (!res.ok) fail(`GET /api/health returned ${res.status}`, body);
  console.log('database backend :', body.database);
  console.log('ai ready         :', body.aiReady, '| providers:', (body.aiProviders || []).join(', ') || '(none)');
  return body;
}

if (mode === 'seed') {
  const stamp = Date.now();
  const email = `persist.${stamp}@nexusmail.dev`;
  const title = `PERSIST-${stamp}`;

  const healthBody = await health();
  if (healthBody.database !== 'postgres') {
    fail(`expected the postgres backend, got "${healthBody.database}" — a redeploy would not persist data`);
  }

  // 1. Account
  const reg = await json('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Persist Probe', email, password })
  });
  if (!reg.res.ok) fail(`register returned ${reg.res.status}`, reg.body);
  const cookie = cookieHeader(reg.res);
  if (!cookie) fail('register returned no session cookie');
  const userId = reg.body?.user?.id;

  // 2. Conversation with a unique marker title
  const conv = await json('/api/conversations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ title, mode: 'general' })
  });
  if (!conv.res.ok) fail(`create conversation returned ${conv.res.status}`, conv.body);
  const conversationId = conv.body?.conversation?.id;
  if (!conversationId) fail('create conversation returned no id', conv.body);

  // 3. A message inside it, so message CONTENT durability is proven too
  const marker = `PERSIST-MSG-${stamp}`;
  const posted = await json(`/api/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ content: marker, mode: 'general' })
  });
  if (!posted.res.ok) fail(`post message returned ${posted.res.status}`, posted.body);

  // 4. A settings change that must survive too
  const settings = await json('/api/settings', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ theme: 'light', responseStyle: 'concise' })
  });
  if (!settings.res.ok) fail(`update settings returned ${settings.res.status}`, settings.body);

  const state = { email, password, title, conversationId, userId, marker, seededAt: new Date().toISOString() };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));

  console.log('\nseeded account   :', email);
  console.log('seeded conv id   :', conversationId);
  console.log('seeded message   :', marker);
  console.log('marker title     :', title);
  console.log('state file       :', stateFile);
  console.log('\nPASS: seeded on postgres. Redeploy now, then run: node scripts/persistence-check.mjs verify');
} else if (mode === 'verify') {
  if (!fs.existsSync(stateFile)) fail(`state file ${stateFile} not found — run the seed step first`);
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));

  const healthBody = await health();
  if (healthBody.database !== 'postgres') {
    fail(`expected the postgres backend after redeploy, got "${healthBody.database}"`);
  }

  // 1. Same credentials must still authenticate
  const login = await json('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: state.email, password: state.password })
  });
  if (!login.res.ok) fail(`login for pre-redeploy account returned ${login.res.status}`, login.body);
  const cookie = cookieHeader(login.res);
  if (!cookie) fail('login returned no session cookie');
  console.log('\nlogin            : HTTP', login.res.status, '(pre-redeploy account)');
  console.log('user id          :', login.body?.user?.id);

  // 2. The saved conversation must still be there
  const list = await json('/api/conversations', { headers: { cookie } });
  if (!list.res.ok) fail(`list conversations returned ${list.res.status}`, list.body);
  const conversations = list.body?.conversations || [];
  const found = conversations.find((c) => c.title === state.title || c.id === state.conversationId);
  if (!found) fail('the conversation created before the redeploy is missing', conversations.map((c) => c.title));
  console.log('conversations    :', conversations.length, '| marker found:', found.title);

  const detail = await json(`/api/conversations/${found.id}`, { headers: { cookie } });
  if (!detail.res.ok) fail(`read conversation returned ${detail.res.status}`, detail.body);
  const kept = detail.body?.messages || [];
  console.log('messages kept    :', kept.length);
  if (state.marker) {
    const hit = kept.find((m) => String(m.content || '').includes(state.marker));
    if (!hit) fail(`message "${state.marker}" did not survive the redeploy`, kept.map((m) => String(m.content || '').slice(0, 60)));
    console.log('message survived :', state.marker, '| role:', hit.role);
  }

  // 3. The setting must still be applied
  const settings = await json('/api/settings', { headers: { cookie } });
  if (!settings.res.ok) fail(`read settings returned ${settings.res.status}`, settings.body);
  const view = settings.body?.settings || settings.body || {};
  if (view.theme !== 'light') fail(`expected theme "light" to persist, got "${view.theme}"`, view);
  console.log('theme kept       :', view.theme, '| style:', view.responseStyle);

  console.log('\nPASS: account, conversation and settings all survived the redeploy.');
} else {
  fail(`unknown mode "${mode}" — use "seed" or "verify"`);
}
