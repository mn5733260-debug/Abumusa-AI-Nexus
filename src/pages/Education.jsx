import React, { useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, CopyButton, Empty, Icon, Markdown, Spinner } from '../components/ui.jsx';

const MODES = [
  { id: 'math', label: 'Mathematics', hint: 'Algebra, calculus, complex analysis, differential equations, statistics' },
  { id: 'study', label: 'Study & tutoring', hint: 'Explanations, study plans, practice questions, exam prep' },
  { id: 'research', label: 'Academic research', hint: 'Literature framing, methodology, citations you can verify' }
];

const PRESETS = [
  'Solve step by step and show every algebraic move: ∫ x²·e^(−x) dx',
  'Explain eigenvalues and eigenvectors with a 2×2 worked example, then a 3×3 intuition',
  'Build me a 14-day study plan for calculus II with daily practice questions',
  'Prove that the square root of 2 is irrational, then explain why the proof works',
  'Derive the normal distribution from the central limit theorem, intuitively first'
];

export default function EducationPage() {
  const { notify, meta } = useApp();
  const [mode, setMode] = useState('math');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null);
  const [history, setHistory] = useState([]);

  async function ask(event) {
    event.preventDefault();
    const text = question.trim();
    if (!text) return;
    setBusy(true);
    setAnswer(null);
    try {
      const data = await api('/chat/ephemeral', { method: 'POST', body: { content: text, mode } });
      const payload = {
        text: data.content || data.message?.content || '',
        sources: data.sources || [],
        notes: data.notes || null,
        provider: data.provider || null,
        question: text,
        mode
      };
      setAnswer(payload);
      setHistory((prev) => [payload, ...prev].slice(0, 12));
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const activeMode = MODES.find((m) => m.id === mode);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Education & mathematics</div>
          <h1>Learn it properly</h1>
          <p>
            Step-by-step mathematics, science tutoring and study planning. Nexus is instructed to show its working, state assumptions and
            never invent a citation or a result.
          </p>
        </div>
        <div className="card" style={{ minWidth: 250 }}>
          <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }}>Mode</div>
          <select className="input" style={{ marginTop: 6 }} value={mode} onChange={(e) => setMode(e.target.value)}>
            {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <p className="tiny muted" style={{ margin: '8px 0 0', lineHeight: 1.6 }}>{activeMode?.hint}</p>
        </div>
      </header>

      {!meta?.ai?.ready && (
        <Alert tone="warn" title="Model not connected">
          Add a model key in Settings → Environment variables to enable tutoring.
        </Alert>
      )}

      <div className="card">
        <form className="col" onSubmit={ask}>
          <label className="label">Your question</label>
          <textarea
            className="input"
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a problem, or paste a question from a textbook or past paper."
          />
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={busy || !question.trim()}>{busy ? <Spinner /> : <Icon.Calc size={15} />} Explain step by step</button>
            {question && <button type="button" className="btn ghost sm" onClick={() => setQuestion('')}>Clear</button>}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {PRESETS.map((preset) => (
              <button type="button" key={preset} className="chip" onClick={() => setQuestion(preset)} style={{ cursor: 'pointer' }}>
                {preset.slice(0, 46)}…
              </button>
            ))}
          </div>
        </form>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>Explanation</h3>
          {answer && <CopyButton text={answer.text} />}
        </div>
        {busy && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Working through it…</span></div>}
        {!busy && !answer && <Empty icon="Calc" title="No explanation yet">Ask a question above to get a worked solution.</Empty>}
        {answer && (
          <>
            <Markdown text={answer.text} />
            {answer.sources?.length ? (
              <div className="col" style={{ gap: 6, marginTop: 10 }}>
                <div className="label">References used</div>
                {answer.sources.map((source, index) => (
                  <a key={index} className="source-row" href={source.url} target="_blank" rel="noopener noreferrer">
                    <span className="badge">[{index + 1}]</span>
                    <span className="small">{source.title || source.url}</span>
                  </a>
                ))}
              </div>
            ) : null}
            {answer.notes && <div className="tiny muted" style={{ marginTop: 8 }}>{answer.notes}</div>}
          </>
        )}
      </div>

      {history.length > 1 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Earlier questions</h3>
          <div className="col" style={{ gap: 6 }}>
            {history.slice(1).map((item, index) => (
              <button key={index} className="list-row" onClick={() => { setAnswer(item); setQuestion(item.question); setMode(item.mode); }}>
                <span className="badge">{item.mode}</span>
                <span className="small" style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.question}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
