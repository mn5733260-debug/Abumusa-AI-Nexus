import React, { useEffect, useState } from 'react';
import { api, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, CodeBlock, CopyButton, Empty, Icon, Markdown, Spinner } from '../components/ui.jsx';

const TASKS = [
  { id: 'generate', label: 'Generate' },
  { id: 'explain', label: 'Explain' },
  { id: 'debug', label: 'Debug' },
  { id: 'review', label: 'Security review' },
  { id: 'optimize', label: 'Optimise' }
];

const LANGUAGES = ['javascript', 'typescript', 'python', 'java', 'c', 'cpp', 'php', 'sql', 'html', 'css', 'bash', 'go', 'rust', 'csharp'];

export default function CodePage({ navigate }) {
  const { notify, meta } = useApp();
  const [task, setTask] = useState('generate');
  const [language, setLanguage] = useState('javascript');
  const [instruction, setInstruction] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState(null);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    api('/code')
      .then((data) => setHistory(data.runs || []))
      .catch(() => {});
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (!instruction.trim()) return;
    setBusy(true);
    setRun(null);
    try {
      const data = await api('/code', { method: 'POST', body: { instruction, language, task, code } });
      setRun(data.run);
      setHistory((prev) => [data.run, ...prev]);
      notify('Result ready.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const exportRun = () => {
    if (!run) return;
    const blob = new Blob([`# ${run.task} — ${run.language}\n\n${run.instruction}\n\n${run.output}\n`], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nexus-${run.task}-${run.language}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Coding studio</div>
          <h1>Write it, review it, fix it</h1>
          <p>
            Production-quality code in 14 languages with explanations, defect analysis, security review and behaviour-preserving
            optimisation. Full project scaffolds live in the App Builder.
          </p>
        </div>
        <button className="btn ghost" onClick={() => navigate('builder')}>
          <Icon.Layers size={15} /> Full project builder
        </button>
      </header>

      {!meta?.ai?.ready && (
        <Alert tone="warn" title="Model not connected">
          Add <code>GROQ_API_KEY</code>, <code>OPENAI_API_KEY</code>, <code>GEMINI_API_KEY</code> or <code>OPENROUTER_API_KEY</code> in
          Settings → Environment variables to enable the coding assistant.
        </Alert>
      )}

      <div className="grid two">
        <div className="card">
          <form className="col" onSubmit={submit}>
            <div className="tabs" style={{ marginBottom: 4 }}>
              {TASKS.map((t) => (
                <button type="button" key={t.id} className={`tab ${task === t.id ? 'active' : ''}`} onClick={() => setTask(t.id)}>{t.label}</button>
              ))}
            </div>
            <label className="label">Language</label>
            <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
            <label className="label">Instruction</label>
            <textarea
              className="input"
              rows={3}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder={task === 'generate' ? 'A rate-limited Express endpoint that uploads a file to S3 with validation' : 'What should the assistant focus on?'}
            />
            <label className="label">Existing code (optional)</label>
            <textarea
              className="input mono"
              rows={10}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Paste the code to explain, debug, review or optimise…"
              style={{ fontFamily: 'var(--mono)', fontSize: '0.82rem' }}
            />
            <button className="btn primary" disabled={busy || !instruction.trim()}>{busy ? <Spinner /> : <Icon.Code size={15} />} Run {task}</button>
          </form>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Result</h3>
            {run && (
              <div className="row" style={{ gap: 6 }}>
                <CopyButton text={run.output} />
                <button className="btn ghost sm" onClick={exportRun}><Icon.Download size={13} /> Export</button>
              </div>
            )}
          </div>
          {busy && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Working…</span></div>}
          {!busy && !run && <Empty icon="Code" title="Nothing run yet">Choose a task, describe it and run.</Empty>}
          {run && (
            <>
              <Markdown text={run.output} />
              <div className="tiny muted">{run.provider} · {run.model} · {timeAgo(run.createdAt)}</div>
            </>
          )}
        </div>
      </div>

      {history.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Recent runs</h3>
          <div className="col" style={{ gap: 8 }}>
            {history.map((item) => (
              <button key={item.id} className="list-row" onClick={() => { setRun(item); setTask(item.task); setLanguage(item.language); setInstruction(item.instruction); setCode(item.code || ''); }}>
                <span className="badge">{item.task}</span>
                <span className="small" style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.instruction}</span>
                <span className="tiny muted">{item.language} · {timeAgo(item.createdAt)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
