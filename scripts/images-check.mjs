/**
 * Verifies the image pipeline repair.
 *
 * Offline: proves the route->module parameter contract (the bug was that
 * /api/images/analyze posted { dataUrl } while analyzeImage expected
 * { imageDataUrl }, so every analysis died with a 400).
 *
 * Live (LIVE_URL=...): proves a real vision provider returns real analysis text.
 */
import assert from 'node:assert';

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const { initStore } = await import('../server/db.js');
// The server calls initStore() in main(); provider ordering reads app settings,
// so the module cannot be exercised before the store exists.
await initStore();

const { analyzeImage, editImage, imageFilePath } = await import('../server/ai/images.js');

const statusOf = async (fn) => {
  try {
    await fn();
    return 'no-error';
  } catch (err) {
    return err.status || `err:${err.message}`;
  }
};

// Missing input must still be a validation error.
assert.equal(await statusOf(() => analyzeImage({})), 400, 'analyzeImage must reject a missing image with 400');
assert.equal(await statusOf(() => editImage({ dataUrl: PNG })), 400, 'editImage must reject a missing instruction with 400');

// With valid input the request must get PAST validation. 503 here means
// "no provider key in this sandbox", which is the correct post-validation path.
const analyzeWithDataUrl = await statusOf(() => analyzeImage({ dataUrl: PNG }));
assert.equal(analyzeWithDataUrl, 503, `analyzeImage must accept { dataUrl } (got ${analyzeWithDataUrl})`);

const editWithDataUrl = await statusOf(() => editImage({ dataUrl: PNG, instruction: 'make it blue', preserve: ['background'] }));
assert.equal(editWithDataUrl, 503, `editImage must accept { dataUrl, instruction } (got ${editWithDataUrl})`);

// File serving must not escape the image directory.
assert.equal(imageFilePath('../../etc/passwd'), null, 'path traversal must be rejected');
assert.equal(imageFilePath('missing.png'), null, 'unknown file must return null');

console.log('offline image contract: PASS (analyze + edit reach the provider, traversal blocked)');

const LIVE = process.env.LIVE_URL;
if (!LIVE) {
  console.log('LIVE_URL not set — skipping live vision check.');
  process.exit(0);
}

const base = LIVE.replace(/\/$/, '');
const email = `img.check.${Date.now()}@nexusmail.dev`;
const reg = await fetch(`${base}/api/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'Image Check', email, password: 'NexusCheck!2026' })
});
assert.equal(reg.status, 201, `register failed: ${reg.status} ${await reg.text()}`);
const rawCookies = reg.headers.getSetCookie ? reg.headers.getSetCookie() : [reg.headers.get('set-cookie') || ''];
const cookie = rawCookies.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');

const call = (path, opts = {}) =>
  fetch(`${base}${path}`, { ...opts, headers: { 'content-type': 'application/json', cookie, ...(opts.headers || {}) } });

const statusRes = await call('/api/images/status');
const status = await statusRes.json();
assert.ok(status.providers?.analyze?.configured, `no vision provider configured: ${JSON.stringify(status.providers?.analyze)}`);

const res = await call('/api/images/analyze', {
  method: 'POST',
  body: JSON.stringify({ dataUrl: PNG, question: 'What colour is this image? Answer in one short sentence.' })
});
const json = await res.json();
assert.equal(res.status, 200, `analyze returned ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
assert.ok(
  typeof json.analysis === 'string' && json.analysis.trim().length > 5,
  `analysis must be real text, got ${JSON.stringify(json.analysis)}`
);

console.log(`live image analysis via ${json.provider}/${json.model}: ${json.analysis.replace(/\s+/g, ' ').slice(0, 140)}`);
console.log('live image checks: PASS');
