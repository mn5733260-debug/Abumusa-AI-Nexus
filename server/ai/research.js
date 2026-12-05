import { fetchJson, truncate } from '../util.js';

const UA = 'AbumusaNexusAI/1.0 (research module)';

async function tavily(query, limit) {
  const res = await fetchJson('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      api_key: process.env.TAVILY_API_KEY,
      query,
      max_results: limit,
      search_depth: 'basic',
      include_answer: false
    }),
    timeoutMs: 25000
  });
  if (!res.ok || !Array.isArray(res.json?.results)) return [];
  return res.json.results.map((r) => ({
    title: r.title,
    url: r.url,
    snippet: truncate(r.content || '', 500),
    provider: 'Tavily'
  }));
}

async function brave(query, limit) {
  const res = await fetchJson(
    `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`,
    {
      headers: { accept: 'application/json', 'x-subscription-token': process.env.BRAVE_SEARCH_API_KEY },
      timeoutMs: 25000
    }
  );
  if (!res.ok) return [];
  const items = res.json?.web?.results || [];
  return items.map((r) => ({
    title: r.title,
    url: r.url,
    snippet: truncate(String(r.description || '').replace(/<[^>]+>/g, ''), 500),
    provider: 'Brave Search'
  }));
}

async function serper(query, limit) {
  const res = await fetchJson('https://google.serper.dev/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.SERPER_API_KEY },
    body: JSON.stringify({ q: query, num: limit }),
    timeoutMs: 25000
  });
  if (!res.ok) return [];
  return (res.json?.organic || []).map((r) => ({
    title: r.title,
    url: r.link,
    snippet: truncate(r.snippet || '', 500),
    provider: 'Serper'
  }));
}

async function wikipedia(query, limit) {
  const res = await fetchJson(
    `https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(query)}&limit=${limit}`,
    { headers: { 'user-agent': UA }, timeoutMs: 20000 }
  );
  if (!res.ok || !Array.isArray(res.json?.pages)) return [];
  return res.json.pages.map((p) => ({
    title: p.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.key)}`,
    snippet: truncate(String(p.description || p.excerpt || '').replace(/<[^>]+>/g, ''), 500),
    provider: 'Wikipedia'
  }));
}

async function duckduckgo(query) {
  const res = await fetchJson(
    `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
    { headers: { 'user-agent': UA }, timeoutMs: 20000 }
  );
  if (!res.ok || !res.json) return [];
  const out = [];
  if (res.json.AbstractText && res.json.AbstractURL) {
    out.push({
      title: res.json.Heading || query,
      url: res.json.AbstractURL,
      snippet: truncate(res.json.AbstractText, 500),
      provider: 'DuckDuckGo'
    });
  }
  for (const topic of (res.json.RelatedTopics || []).slice(0, 5)) {
    if (topic.FirstURL && topic.Text) {
      out.push({ title: truncate(topic.Text, 90), url: topic.FirstURL, snippet: truncate(topic.Text, 400), provider: 'DuckDuckGo' });
    }
  }
  return out;
}

async function openalex(query, limit) {
  const res = await fetchJson(
    `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${limit}&sort=relevance_score:desc`,
    { headers: { 'user-agent': UA }, timeoutMs: 20000 }
  );
  if (!res.ok || !Array.isArray(res.json?.results)) return [];
  return res.json.results.map((w) => ({
    title: w.title || 'Untitled work',
    url: w.doi ? String(w.doi) : w.id,
    snippet: `${w.publication_year || 'n.d.'} · ${w.type || 'work'}${w.cited_by_count ? ` · ${w.cited_by_count} citations` : ''}`,
    provider: 'OpenAlex (academic)'
  }));
}

// Route modules import this name when reporting provider readiness.
export const researchProviderStatus = researchProviders;

export function researchProviders() {
  return [
    { id: 'tavily', label: 'Tavily', env: 'TAVILY_API_KEY', configured: Boolean(process.env.TAVILY_API_KEY) },
    { id: 'brave', label: 'Brave Search', env: 'BRAVE_SEARCH_API_KEY', configured: Boolean(process.env.BRAVE_SEARCH_API_KEY) },
    { id: 'serper', label: 'Serper (Google)', env: 'SERPER_API_KEY', configured: Boolean(process.env.SERPER_API_KEY) },
    { id: 'wikipedia', label: 'Wikipedia', env: null, configured: true },
    { id: 'duckduckgo', label: 'DuckDuckGo', env: null, configured: true },
    { id: 'openalex', label: 'OpenAlex academic index', env: null, configured: true }
  ];
}

/**
 * Live retrieval across configured search providers plus keyless reference
 * indexes. Returns de-duplicated sources with provenance for citation.
 */
export async function webSearch(query, { limit = 8, academic = false } = {}) {
  const clean = truncate(query, 300).trim();
  const tasks = [];
  const used = new Set();
  if (process.env.TAVILY_API_KEY) { tasks.push(tavily(clean, limit)); used.add('Tavily'); }
  if (process.env.BRAVE_SEARCH_API_KEY) { tasks.push(brave(clean, limit)); used.add('Brave Search'); }
  if (process.env.SERPER_API_KEY) { tasks.push(serper(clean, limit)); used.add('Serper'); }
  tasks.push(wikipedia(clean, Math.min(limit, 6)));
  used.add('Wikipedia');
  tasks.push(duckduckgo(clean));
  used.add('DuckDuckGo');
  if (academic) { tasks.push(openalex(clean, 5)); used.add('OpenAlex (academic)'); }

  const settled = await Promise.allSettled(tasks);
  const sources = [];
  const seen = new Set();
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    for (const item of result.value) {
      if (!item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      sources.push(item);
    }
  }
  return { sources: sources.slice(0, limit), providersUsed: [...used], query: clean };
}

export function formatSourcesForPrompt(sources) {
  return sources.map((s) => ({
    title: s.title,
    url: s.url,
    snippet: s.snippet,
    provider: s.provider
  }));
}
