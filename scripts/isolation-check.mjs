/**
 * Cross-user isolation probe (spec §15/§19: "users must never access another
 * user's private chats, memory, projects, payment history, or usage records").
 *
 * Registers two throwaway accounts, has the owner create a conversation, a
 * memory, an agent task and a code run, then asserts the intruder is refused
 * on every foreign id — and that the intruder's list endpoints never leak the
 * owner's records. A control check confirms the owner still sees their own
 * data, so a 404 cannot be mistaken for a broken endpoint.
 *
 * Usage:
 *   LIVE_URL=https://your-app node scripts/isolation-check.mjs
 *
 * Exits non-zero if any foreign access succeeds.
 */
const base = (process.env.LIVE_URL || 'https://k6f04alr2a.dev.ap-jt.com').replace(/\/$/, '');
const password = process.env.PROBE_PASSWORD || 'NexusIsolate2026';
const stamp = Date.now();

let checked = 0;
const problems = [];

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

/** A refused request must be 401/403/404 — never 2xx. */
function expectRefused(label, result) {
  checked += 1;
  const status = result.res.status;
  const ok = [401, 403, 404].includes(status);
  console.log(`${ok ? 'refused ' : 'LEAKED  '} ${label.padEnd(46)} HTTP ${status}`);
  if (!ok) problems.push(`${label} returned HTTP ${status} (expected 401/403/404)`);
  return ok;
}

function expectAbsent(label, haystack, needle) {
  checked += 1;
  const ok = !String(haystack).includes(needle);
  console.log(`${ok ? 'isolated' : 'LEAKED  '} ${label.padEnd(46)} ${ok ? 'owner id absent' : 'OWNER ID PRESENT'}`);
  if (!ok) problems.push(`${label} exposed ${needle}`);
  return ok;
}

async function account(tag) {
  const email = `iso.${tag}.${stamp}@nexusmail.dev`;
  const reg = await json('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: `Iso ${tag}`, email, password })
  });
  if (!reg.res.ok) fail(`register ${tag} returned ${reg.res.status}`, reg.body);
  const cookie = cookieHeader(reg.res);
  if (!cookie) fail(`register ${tag} returned no session cookie`);
  return { email, cookie, id: reg.body?.user?.id };
}

const auth = (cookie) => ({ 'content-type': 'application/json', cookie });

const owner = await account('owner');
const intruder = await account('intruder');
console.log('owner    :', owner.email);
console.log('intruder :', intruder.email);
console.log('');

/* ------------------------- owner creates the data ------------------------ */

const conv = await json('/api/conversations', {
  method: 'POST',
  headers: auth(owner.cookie),
  body: JSON.stringify({ title: `ISO-CONV-${stamp}`, mode: 'general' })
});
if (!conv.res.ok) fail(`owner conversation create returned ${conv.res.status}`, conv.body);
const convId = conv.body?.conversation?.id;
if (!convId) fail('owner conversation create returned no id', conv.body);

const memorySecret = `ISO-SECRET-${stamp}`;
const mem = await json('/api/memories', {
  method: 'POST',
  headers: auth(owner.cookie),
  body: JSON.stringify({ content: memorySecret, kind: 'fact' })
});
if (!mem.res.ok) fail(`owner memory create returned ${mem.res.status}`, mem.body);
const memId = mem.body?.memory?.id;
if (!memId) fail('owner memory create returned no id', mem.body);

// Model-backed resources are best effort: a provider hiccup must not be
// reported as an isolation failure, so their checks run only when created.
let agentId = null;
let runId = null;
const agent = await json('/api/agents', {
  method: 'POST',
  headers: auth(owner.cookie),
  body: JSON.stringify({ goal: 'Name three primary colours in one line.', research: false })
});
if (agent.res.ok) agentId = agent.body?.task?.id || null;
else console.log(`note: agent task not created (HTTP ${agent.res.status}) — its check is skipped`);

const code = await json('/api/code', {
  method: 'POST',
  headers: auth(owner.cookie),
  body: JSON.stringify({
    instruction: 'Explain what this expression evaluates to.',
    language: 'javascript',
    task: 'explain',
    code: 'const total = 1 + 1;'
  })
});
if (code.res.ok) runId = code.body?.run?.id || null;
else console.log(`note: code run not created (HTTP ${code.res.status}) — its check is skipped`);

console.log('');
console.log('--- intruder attempts on the owner\'s records ---');

/* --------------------------- foreign-id attempts ------------------------- */

expectRefused('GET    foreign conversation', await json(`/api/conversations/${convId}`, { headers: auth(intruder.cookie) }));
expectRefused('PATCH  foreign conversation', await json(`/api/conversations/${convId}`, {
  method: 'PATCH', headers: auth(intruder.cookie), body: JSON.stringify({ title: 'hijacked' })
}));
expectRefused('DELETE foreign conversation', await json(`/api/conversations/${convId}`, {
  method: 'DELETE', headers: auth(intruder.cookie)
}));
expectRefused('GET    foreign conversation search', await json(`/api/conversations/${convId}/search?q=ISO`, { headers: auth(intruder.cookie) }));
expectRefused('POST   message into foreign conversation', await json(`/api/conversations/${convId}/messages`, {
  method: 'POST', headers: auth(intruder.cookie), body: JSON.stringify({ content: 'injected' })
}));
expectRefused('PATCH  foreign memory', await json(`/api/memories/${memId}`, {
  method: 'PATCH', headers: auth(intruder.cookie), body: JSON.stringify({ content: 'overwritten' })
}));
expectRefused('DELETE foreign memory', await json(`/api/memories/${memId}`, {
  method: 'DELETE', headers: auth(intruder.cookie)
}));
expectRefused('POST   extract from foreign conversation', await json('/api/memories/extract', {
  method: 'POST', headers: auth(intruder.cookie), body: JSON.stringify({ conversationId: convId })
}));
if (agentId) expectRefused('GET    foreign agent task', await json(`/api/agents/${agentId}`, { headers: auth(intruder.cookie) }));
if (agentId) expectRefused('POST   cancel foreign agent task', await json(`/api/agents/${agentId}/cancel`, {
  method: 'POST', headers: auth(intruder.cookie)
}));
expectRefused('GET    admin overview as normal user', await json('/api/admin/overview', { headers: auth(intruder.cookie) }));
expectRefused('GET    admin users as normal user', await json('/api/admin/users', { headers: auth(intruder.cookie) }));

console.log('');
console.log('--- intruder list endpoints must not contain the owner\'s records ---');

const iConvs = await json('/api/conversations', { headers: auth(intruder.cookie) });
expectAbsent('GET conversations list', JSON.stringify(iConvs.body || {}), convId);
const iMems = await json('/api/memories', { headers: auth(intruder.cookie) });
expectAbsent('GET memories list', JSON.stringify(iMems.body || {}), memorySecret);
const iAgents = await json('/api/agents', { headers: auth(intruder.cookie) });
if (agentId) expectAbsent('GET agents list', JSON.stringify(iAgents.body || {}), agentId);
const iCode = await json('/api/code', { headers: auth(intruder.cookie) });
if (runId) expectAbsent('GET code runs list', JSON.stringify(iCode.body || {}), runId);
const iPay = await json('/api/payments', { headers: auth(intruder.cookie) });
expectAbsent('GET payments list', JSON.stringify(iPay.body || {}), owner.id);

console.log('');
console.log('--- control: the owner still sees their own data ---');

const oConvs = await json('/api/conversations', { headers: auth(owner.cookie) });
const oMems = await json('/api/memories', { headers: auth(owner.cookie) });
const convKept = JSON.stringify(oConvs.body || {}).includes(convId);
const memKept = JSON.stringify(oMems.body || {}).includes(memorySecret);
checked += 2;
console.log(`${convKept ? 'kept     ' : 'MISSING  '} owner conversation after intruder attempts  ${convKept ? 'present' : 'GONE'}`);
console.log(`${memKept ? 'kept     ' : 'MISSING  '} owner memory after intruder DELETE attempt   ${memKept ? 'present' : 'GONE'}`);
if (!convKept) problems.push('owner conversation disappeared after the intruder attempts');
if (!memKept) problems.push('owner memory was deleted by the intruder');

console.log('');
if (problems.length) {
  console.error('FAIL: isolation holes found');
  for (const p of problems) console.error(' -', p);
  process.exit(1);
}
console.log(`PASS: ${checked} isolation checks — no cross-user access, no owner data loss.`);
