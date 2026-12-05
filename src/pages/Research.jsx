import React, { useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, CopyButton, Empty, Icon, Markdown, Spinner } from '../components/ui.jsx';

const PLATFORMS = ['YouTube', 'X', 'TikTok', 'Instagram', 'Facebook'];

export default function ResearchPage() {
  const { notify } = useApp();
  const [tab, setTab] = useState('web');
  const [query, setQuery] = useState('');
  const [academic, setAcademic] = useState(false);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const [topic, setTopic] = useState('');
  const [platforms, setPlatforms] = useState(PLATFORMS);
  const [trend, setTrend] = useState(null);
  const [trendBusy, setTrendBusy] = useState(false);

  async function runSearch(event) {
    event.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    setResult(null);
    try {
      const data = await api('/research', { method: 'POST', body: { query, academic } });
      setResult(data);
      if (!data.sources?.length) notify('No public results were returned. Check the query or connect a search provider.', 'warn');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runTrend(event) {
    event.preventDefault();
    if (!topic.trim()) return;
    setTrendBusy(true);
    setTrend(null);
    try {
      const data = await api('/research/trends', { method: 'POST', body: { topic, platforms } });
      setTrend(data);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setTrendBusy(false);
    }
  }

  const togglePlatform = (platform) =>
    setPlatforms((prev) => (prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform]));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Live research</div>
          <h1>Answers with the receipts</h1>
          <p>Search the open web and public social sources, then read a synthesis that cites the exact pages it used — or plainly says what it could not confirm.</p>
        </div>
      </header>

      <div className="tabs">
        <button className={`tab ${tab === 'web' ? 'active' : ''}`} onClick={() => setTab('web')}>Web & academic</button>
        <button className={`tab ${tab === 'trends' ? 'active' : ''}`} onClick={() => setTab('trends')}>Social trends</button>
      </div>

      {tab === 'web' && (
        <>
          <div className="card">
            <form className="row" onSubmit={runSearch} style={{ gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input grow"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="What changed in AI regulation this year? / recent research on sleep and memory"
              />
              <button className="btn primary" disabled={busy}>{busy ? <Spinner /> : <Icon.Search size={15} />} Research</button>
            </form>
            <label className="row tiny muted" style={{ gap: 8, marginTop: 10 }}>
              <input type="checkbox" checked={academic} onChange={(e) => setAcademic(e.target.checked)} />
              Prioritise academic and scholarly sources
            </label>
          </div>

          {busy && <div className="card row" style={{ gap: 8 }}><Spinner /><span className="small muted">Searching and reading sources…</span></div>}

          {result && (
            <div className="grid two">
              <div className="card">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <h3 style={{ margin: 0 }}>Synthesis</h3>
                  {result.summary && <CopyButton text={result.summary} />}
                </div>
                {result.summary ? <Markdown text={result.summary} /> : <Alert tone="warn">A written synthesis needs a connected AI model. The source list is still live and complete.</Alert>}
                {result.synthesisError && <Alert tone="warn">{result.synthesisError}</Alert>}
                <div className="tiny muted" style={{ marginTop: 8 }}>
                  Providers: {(result.providersUsed || []).join(', ') || 'none'}
                </div>
              </div>
              <div className="card">
                <h3>Sources ({result.sources.length})</h3>
                {result.sources.map((source, idx) => (
                  <div className="source" key={source.url || idx}>
                    <span className="source-index">{idx + 1}</span>
                    <div>
                      <a href={source.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--text)' }}>{source.title || source.url}</a>
                      <div className="tiny">{String(source.snippet || '').slice(0, 260)}</div>
                      <div className="tiny muted">{source.provider || ''} {source.publishedDate ? `· ${source.publishedDate}` : ''}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!result && !busy && <Empty icon="Globe" title="Ask about something current">Nexus searches live providers and reads the pages it cites. It will not pretend to browse when no provider is connected.</Empty>}
        </>
      )}

      {tab === 'trends' && (
        <>
          <div className="card">
            <form className="col" onSubmit={runTrend}>
              <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic, e.g. Islamic finance apps, AI video tools, Hajj travel" />
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {PLATFORMS.map((platform) => (
                  <button
                    type="button"
                    key={platform}
                    className={`chip clickable ${platforms.includes(platform) ? 'active' : ''}`}
                    onClick={() => togglePlatform(platform)}
                  >
                    {platform}
                  </button>
                ))}
              </div>
              <button className="btn primary" disabled={trendBusy || !topic.trim()}>{trendBusy ? <Spinner /> : <Icon.Spark size={15} />} Scan public trends</button>
            </form>
            <p className="tiny muted" style={{ marginBottom: 0, marginTop: 10, lineHeight: 1.7 }}>
              This module reads public web results only. Private accounts, logged-in feeds and credentialed platform APIs are not accessed —
              so no invented view counts or follower metrics.
            </p>
          </div>

          {trendBusy && <div className="card row" style={{ gap: 8 }}><Spinner /><span className="small muted">Scanning public sources across platforms…</span></div>}

          {trend && (
            <div className="grid two">
              <div className="card">
                <h3>Trend brief</h3>
                {trend.brief ? <Markdown text={trend.brief} /> : <Alert tone="warn">A written brief needs a connected AI model. Sources below are live.</Alert>}
                <Alert tone="warn">{trend.accessNote}</Alert>
              </div>
              <div className="card">
                <h3>Public sources ({trend.sources.length})</h3>
                {trend.sources.map((source, idx) => (
                  <div className="source" key={source.url || idx}>
                    <span className="source-index">{idx + 1}</span>
                    <div>
                      <a href={source.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--text)' }}>{source.title || source.url}</a>
                      <div className="tiny">{String(source.snippet || '').slice(0, 220)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
