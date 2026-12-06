import { store, COLLECTIONS } from '../db.js';
import { HttpError, fetchJson, truncate } from '../util.js';

// Google retires Gemini model ids, so keep current alternatives to try in order.
const GEMINI_MODEL_FALLBACKS = ['gemini-3.8-flash', 'gemini-2.5-flash']; // gemini-2.0-flash is retired by Google

// OpenRouter ":free" models cost nothing, so a zero-credit key can still serve
// chat. They are tried best-first and an unavailable id is skipped, never fatal.
const OPENROUTER_FREE_MODELS = [
  'meta-llama/llama-3.3-70b-instruct:free',
  'deepseek/deepseek-chat-v3-0324:free',
  'deepseek/deepseek-r1:free',
  'qwen/qwen3-235b-a22b:free',
  'mistralai/mistral-small-3.2-24b-instruct:free',
  'google/gemma-3-12b-it:free',
  'z-ai/glm-4.5-air:free',
  'openai/gpt-oss-20b:free'
];
const OPENROUTER_FREE_VISION = [
  'google/gemma-3-12b-it:free',
  'qwen/qwen2.5-vl-72b-instruct:free',
  'meta-llama/llama-3.2-11b-vision-instruct:free'
];

// A provider that just ran out of quota or credits is skipped for a while, so the
// next turn does not waste a request (and mobile data) retrying a dead provider.
const providerCooldowns = new Map();
const COOLDOWN_MS = Number(process.env.AI_PROVIDER_COOLDOWN_MS || 15 * 60 * 1000);
const coolingDown = (id) => (providerCooldowns.get(id) || 0) > Date.now();
const noteProviderFailure = (id, message) => {
  if (/quota|credit|rate.?limit|resource_exhausted|\b429\b|\b402\b/i.test(String(message))) {
    providerCooldowns.set(id, Date.now() + COOLDOWN_MS);
  }
};

// The hosting proxy closes the request at ~60s, so no single provider attempt may
// run longer than that or a slow model turns into a 504 with no fallback tried.
const PROVIDER_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 40000);
const GEMINI_TOTAL_BUDGET_MS = Number(process.env.AI_TOTAL_BUDGET_MS || 52000);

const PROVIDERS = [
  {
    id: 'groq',
    label: 'Groq',
    env: 'GROQ_API_KEY',
    kind: 'openai',
    base: 'https://api.groq.com/openai/v1',
    model: () => process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    vision: false
  },
  {
    id: 'openai',
    label: 'OpenAI',
    env: 'OPENAI_API_KEY',
    kind: 'openai',
    base: 'https://api.openai.com/v1',
    model: () => process.env.OPENAI_MODEL || 'gpt-4o-mini',
    vision: true
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    env: 'GEMINI_API_KEY',
    kind: 'gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta',
    model: () => process.env.GEMINI_MODEL || 'gemini-3.8-flash',
    vision: true
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    env: 'OPENROUTER_API_KEY',
    kind: 'openai',
    base: 'https://openrouter.ai/api/v1',
    // Free-tier models are the default so a zero-balance account still works; a
    // paid model is only tried first when OPENROUTER_MODEL pins one explicitly.
    model: () => process.env.OPENROUTER_MODEL || OPENROUTER_FREE_MODELS[0],
    models: (needsVision) => [
      ...(process.env.OPENROUTER_MODEL ? [process.env.OPENROUTER_MODEL] : []),
      ...(needsVision ? OPENROUTER_FREE_VISION : []),
      ...OPENROUTER_FREE_MODELS
    ],
    vision: true
  },
  {
    id: 'mistral',
    label: 'Mistral',
    env: 'MISTRAL_API_KEY',
    kind: 'openai',
    base: 'https://api.mistral.ai/v1',
    model: () => process.env.MISTRAL_MODEL || 'mistral-large-latest',
    vision: false
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    env: 'DEEPSEEK_API_KEY',
    kind: 'openai',
    base: 'https://api.deepseek.com/v1',
    model: () => process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    vision: false
  },
  {
    id: 'together',
    label: 'Together AI',
    env: 'TOGETHER_API_KEY',
    kind: 'openai',
    base: 'https://api.together.xyz/v1',
    model: () => process.env.TOGETHER_MODEL || 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    vision: false
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    env: 'ANTHROPIC_API_KEY',
    kind: 'anthropic',
    base: 'https://api.anthropic.com/v1',
    model: () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
    vision: true
  }
];

const envKey = (value) => String(value).toUpperCase().replace(/[^A-Z0-9_]/g, '');
/**
 * Read a credential. Falls back to a normalised key match so a value saved as
 * "(GROQ_API_KEY)" or " groq_api_key " is still honoured instead of silently
 * leaving the provider unconfigured.
 */
export function readEnv(name) {
  const direct = process.env[name];
  if (direct && String(direct).trim()) return String(direct).trim();
  const target = envKey(name);
  for (const [key, value] of Object.entries(process.env)) {
    if (envKey(key) === target && value && String(value).trim()) return String(value).trim();
  }
  return '';
}

const PROVIDER_ALIASES = {
  groq: 'groq',
  openai: 'openai',
  chatgpt: 'openai',
  gemini: 'gemini',
  google: 'gemini',
  googleai: 'gemini',
  openrouter: 'openrouter',
  mistral: 'mistral',
  deepseek: 'deepseek',
  together: 'together',
  togetherai: 'together',
  anthropic: 'anthropic',
  claude: 'anthropic'
};

/** Provider requested through the AI_PROVIDER environment variable, if any. */
export function preferredProviderId() {
  const raw = envKey(readEnv('AI_PROVIDER')).toLowerCase();
  if (!raw) return null;
  const direct = PROVIDERS.find((p) => envKey(p.id).toLowerCase() === raw);
  return direct ? direct.id : PROVIDER_ALIASES[raw] || null;
}

export function providerCatalog() {
  return PROVIDERS.map((p) => ({
    id: p.id,
    label: p.label,
    env: p.env,
    configured: Boolean(readEnv(p.env)),
    model: p.model(),
    vision: p.vision
  }));
}

export function configuredProviders() {
  return PROVIDERS.filter((p) => readEnv(p.env));
}

export async function providerOrder() {
  const doc = await store.get(COLLECTIONS.appSettings, 'providers');
  const order = Array.isArray(doc?.order) ? doc.order : [];
  const disabled = new Set(Array.isArray(doc?.disabled) ? doc.disabled : []);
  const ranked = [...PROVIDERS].sort((a, b) => {
    // eslint-disable-next-line no-unused-vars
    const ai = order.indexOf(a.id);
    const bi = order.indexOf(b.id);
    if (ai === -1 && bi === -1) return 0;
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });
  const list = ranked.filter((p) => !disabled.has(p.id));
  // AI_PROVIDER wins over the stored order, so the operator's env choice is honoured.
  const preferred = preferredProviderId();
  if (preferred) {
    const index = list.findIndex((p) => p.id === preferred);
    if (index > 0) list.unshift(...list.splice(index, 1));
  }
  return list;
}

/** The provider that the next completion would try first. */
export async function activeProvider() {
  const first = (await providerOrder()).find((p) => readEnv(p.env));
  return first ? { id: first.id, label: first.label, model: first.model(), env: first.env } : null;
}

export function aiReady() {
  return configuredProviders().length > 0;
}

function toOpenAiMessages(system, messages) {
  return [
    ...(system ? [{ role: 'system', content: system }] : []),
    ...messages.map((m) => {
      if (Array.isArray(m.images) && m.images.length) {
        return {
          role: m.role,
          content: [
            { type: 'text', text: m.content || '' },
            ...m.images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } }))
          ]
        };
      }
      return { role: m.role, content: m.content || '' };
    })
  ];
}

async function callOpenAiCompatible(provider, { system, messages, temperature, maxTokens, needsVision = false }) {
  const models = provider.models ? provider.models(needsVision) : [provider.model()];
  const candidates = [...new Set(models.filter(Boolean))];
  const startedAt = Date.now();
  const attempts = [];
  let lastError = null;
  for (const model of candidates) {
    const remaining = GEMINI_TOTAL_BUDGET_MS - (Date.now() - startedAt);
    if (remaining < 3000) break;
    const res = await fetchJson(`${provider.base}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${readEnv(provider.env)}`,
        ...(provider.id === 'openrouter'
          ? { 'HTTP-Referer': 'https://abumusa-nexus.ai', 'X-Title': 'ABUMUSA NEXUS AI' }
          : {})
      },
      body: JSON.stringify({
        model,
        messages: toOpenAiMessages(system, messages),
        temperature,
        max_tokens: maxTokens
      }),
      timeoutMs: Math.min(PROVIDER_TIMEOUT_MS, remaining)
    });
    if (!res.ok) {
      const detail = truncate(res.json?.error?.message || res.text || `HTTP ${res.status}`, 300);
      // Log every rejection: free-tier model ids are retired often, so the exact
      // reason per model is what makes the failure diagnosable.
      console.error(`[nexus-ai] ${provider.id} model ${model} -> HTTP ${res.status}: ${detail}`);
      attempts.push(`${model} (${res.status}): ${detail}`);
      lastError = new HttpError(res.status === 429 ? 429 : 502, `${provider.label} request failed (${model}): ${detail}`);
      // A paid model on a zero-credit account, a rate-limited or a retired model id
      // must not stop the chain: the next free model can still answer.
      const tryNext =
        res.status === 402 ||
        res.status === 404 ||
        res.status === 429 ||
        /insufficient credits|quota|rate.?limit|no endpoints|not found|unavailable|does not exist|invalid model|not a valid model/i.test(
          detail
        );
      if (tryNext) continue;
      break;
    }
    const text = res.json?.choices?.[0]?.message?.content;
    if (!text) {
      lastError = new HttpError(502, `${provider.label} returned an empty response (${model}).`);
      continue;
    }
    return { text: typeof text === 'string' ? text : JSON.stringify(text), model };
  }
  throw (
    lastError ||
    new HttpError(
      502,
      `${provider.label} request failed.${attempts.length ? ` Tried ${attempts.join(' | ')}` : ''}`
    )
  );
}

async function callGemini(provider, { system, messages, temperature, maxTokens }) {
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [
      ...(m.content ? [{ text: m.content }] : []),
      ...(m.images || []).map((img) => ({
        inline_data: { mime_type: img.mimeType || 'image/jpeg', data: String(img.dataUrl).split(',')[1] || '' }
      }))
    ]
  }));
  const key = encodeURIComponent(readEnv(provider.env));
  const payload = JSON.stringify({
    contents,
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    generationConfig: { temperature, maxOutputTokens: maxTokens }
  });
  // Google retires model ids periodically, so try the configured model first and
  // fall back through current ids instead of failing the whole chat turn.
  const candidates = [...new Set([provider.model(), ...GEMINI_MODEL_FALLBACKS].filter(Boolean))];
  let lastError = '';
  let quotaError = '';
  const startedAt = Date.now();
  for (const model of candidates) {
    if (Date.now() - startedAt > GEMINI_TOTAL_BUDGET_MS) {
      lastError = lastError || `${provider.label} timed out before any model responded.`;
      break;
    }
    const res = await fetchJson(
      `${provider.base}/models/${encodeURIComponent(model)}:generateContent?key=${key}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
        timeoutMs: PROVIDER_TIMEOUT_MS
      }
    );
    if (res.ok) {
      const text = (res.json?.candidates?.[0]?.content?.parts || []).map((p) => p.text).filter(Boolean).join('\n');
      if (text) return { text, model };
      lastError = `${provider.label} returned an empty response from ${model}.`;
      continue;
    }
    const detail = truncate(res.json?.error?.message || res.text || `HTTP ${res.status}`, 400);
    lastError = `${provider.label} request failed (${model}): ${detail}`;
    const retirable = res.status === 404 || /not found|no longer available|not supported|unsupported|does not exist|deprecated/i.test(detail);
    // Quotas and rate limits apply per model, so the next model may still answer.
    const quotaBlocked = res.status === 429 || /quota|rate.?limit|resource_exhausted/i.test(detail);
    if (quotaBlocked) {
      quotaError = lastError;
      continue;
    }
    if (!retirable) break;
  }
  // Prefer the quota explanation: it is the actionable cause, while a retired
  // model id from a later fallback would mask what the user can actually do.
  throw new HttpError(502, quotaError || lastError || `${provider.label} request failed.`);
}

async function callAnthropic(provider, { system, messages, temperature, maxTokens }) {
  const res = await fetchJson(`${provider.base}/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': readEnv(provider.env),
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: provider.model(),
      max_tokens: maxTokens,
      temperature,
      ...(system ? { system } : {}),
      messages: messages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: [
          ...(m.content ? [{ type: 'text', text: m.content }] : []),
          ...(m.images || []).map((img) => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType || 'image/jpeg',
              data: String(img.dataUrl).split(',')[1] || ''
            }
          }))
        ]
      }))
    }),
    timeoutMs: PROVIDER_TIMEOUT_MS
  });
  if (!res.ok) {
    const detail = truncate(res.json?.error?.message || res.text || `HTTP ${res.status}`, 400);
    throw new HttpError(502, `${provider.label} request failed: ${detail}`);
  }
  const text = (res.json?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (!text) throw new HttpError(502, `${provider.label} returned an empty response.`);
  return { text, model: provider.model() };
}

/**
 * Run a completion against the first healthy configured provider.
 * @returns {Promise<{text: string, provider: string, model: string}>}
 */
export async function complete({ system = '', messages, temperature = 0.6, maxTokens = 1800, needsVision = false, prefer = null }) {
  const candidates = (await providerOrder()).filter((p) => readEnv(p.env));
  if (!candidates.length) {
    throw new HttpError(503, 'No AI model is connected yet. Add a provider key (for example GROQ_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY) in Settings → Environment variables, then reload.', {
      code: 'no_provider',
      providers: providerCatalog()
    });
  }
  const ordered = prefer
    ? [...candidates].sort((a, b) => (a.id === prefer ? -1 : b.id === prefer ? 1 : 0))
    : candidates;
  const usable = needsVision ? ordered.filter((p) => p.vision) : ordered;
  const list = usable.length ? usable : ordered;
  // Try providers that are not in a quota/credit cooldown first.
  const queue = [...list].sort((a, b) => Number(coolingDown(a.id)) - Number(coolingDown(b.id)));
  const failures = [];
  for (const provider of queue) {
    try {
      const payload = { system, messages, temperature, maxTokens, needsVision };
      const out =
        provider.kind === 'gemini'
          ? await callGemini(provider, payload)
          : provider.kind === 'anthropic'
            ? await callAnthropic(provider, payload)
            : await callOpenAiCompatible(provider, payload);
      providerCooldowns.delete(provider.id);
      return { text: String(out.text).trim(), provider: provider.id, model: out.model || provider.model() };
    } catch (err) {
      failures.push(`${provider.id}: ${err.message}`);
      noteProviderFailure(provider.id, err.message);
      console.error(`[nexus-ai] ${provider.id} failed:`, err.message);
    }
  }
  // Quota exhaustion is not a server fault. Report it as an actionable limit so
  // the UI can explain what to do, instead of dumping a raw provider error.
  const quotaHit =
    failures.length > 0 &&
    failures.every((f) =>
      /quota|rate.?limit|\b429\b|\b402\b|RESOURCE_EXHAUSTED|credit|billing|payment|unavailable for free/i.test(f)
    );
  if (quotaHit) {
    throw new HttpError(
      429,
      'No connected AI provider can answer right now. The Gemini free tier allowance for today is used up, and this OpenRouter key cannot use the free models: OpenRouter answered "This model is unavailable for free" for every free model the app tried. Chat, image analysis, the coding builder, agents and research resume after the daily Gemini reset, or immediately once either a GROQ_API_KEY (free, no card, from console.groq.com) or OpenRouter credits are added in Settings \u2192 Environment variables.',
      { code: 'quota_exhausted', failures }
    );
  }
  throw new HttpError(502, `All connected AI providers failed. ${failures.join(' | ')}`, { code: 'provider_failure' });
}
