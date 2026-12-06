import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty, Icon, Markdown, Spinner } from '../components/ui.jsx';

export default function AgentsPage() {
  const { notify, meta } = useApp();
  const [goal, setGoal] = useState('');
  const [research, setResearch] = useState(true);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState(null);
  const [tasks, setTasks] = useState([]);
  const timerRef = useRef(null);

  const stop = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const track = useCallback(
    (id) => {
      stop();
      timerRef.current = setInterval(async () => {
        // No polling from a hidden tab — avoids paying for updates nobody reads.
        if (typeof document !== 'undefined' && document.hidden) return;
        try {
          const data = await api(`/agents/${id}`);
          setTask(data.task);
          setTasks((prev) => prev.map((t) => (t.id === data.task.id ? data.task : t)));
          if (['completed', 'failed', 'canceled'].includes(data.task.status)) {
            stop();
            if (data.task.status === 'completed') notify('Task finished.', 'success');
          }
        } catch (err) {
          stop();
          notify(err.message, 'error');
        }
      }, 3000);
    },
    [notify]
  );

  useEffect(() => {
    api('/agents')
      .then((data) => setTasks(data.tasks || []))
      .catch(() => {});
    return stop;
  }, []);

  async function run(event) {
    event.preventDefault();
    if (!goal.trim()) return;
    setBusy(true);
    try {
      const data = await api('/agents', { method: 'POST', body: { goal, research } });
      setTask(data.task);
      setTasks((prev) => [data.task, ...prev]);
      track(data.task.id);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id) {
    try {
      const data = await api(`/agents/${id}/cancel`, { method: 'POST' });
      setTask(data.task);
      setTasks((prev) => prev.map((t) => (t.id === data.task.id ? data.task : t)));
      stop();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  const running = task && ['running', 'queued'].includes(task.status);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Agent workspace</div>
          <h1>Multi-step tasks</h1>
          <p>
            Nexus drafts a plan, gathers live sources, then writes the deliverable — showing each step as it happens. It cannot touch other
            accounts, run background jobs or deploy anything, and it says so in the report.
          </p>
        </div>
      </header>

      {!meta?.ai?.ready && (
        <Alert tone="warn" title="Model not connected">
          Add a model key in Settings → Environment variables to run agent tasks.
        </Alert>
      )}

      <div className="card">
        <form className="col" onSubmit={run}>
          <label className="label">Goal</label>
          <textarea
            className="input"
            rows={3}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Produce a briefing on the current state of Islamic finance fintech in Nigeria, with sources and open risks."
          />
          <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={research} onChange={(e) => setResearch(e.target.checked)} />
            <span className="small">Use live web research as evidence</span>
          </label>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" disabled={busy || !goal.trim()}>{busy ? <Spinner /> : <Icon.Spark size={15} />} Run task</button>
            {running && <button type="button" className="btn ghost" onClick={() => cancel(task.id)}>Cancel</button>}
          </div>
        </form>
      </div>

      {task && (
        <div className="grid two" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h3 style={{ margin: 0 }}>Progress</h3>
              <span className={`chip ${task.status === 'completed' ? 'accent' : task.status === 'failed' ? 'warn' : ''}`}>{task.status}</span>
            </div>
            <div className="col" style={{ gap: 10, marginTop: 10 }}>
              {(task.steps || []).map((step, index) => (
                <div key={index} className="step-row">
                  <span className={`step-dot ${step.status}`} />
                  <div>
                    <div className="small" style={{ fontWeight: 600 }}>{step.title}</div>
                    <div className="tiny muted" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{step.detail}</div>
                  </div>
                </div>
              ))}
              {running && <div className="row" style={{ gap: 8 }}><Spinner /><span className="tiny muted">Working…</span></div>}
            </div>
            {task.sources?.length ? (
              <div style={{ marginTop: 12 }}>
                <div className="label">Sources</div>
                <div className="col" style={{ gap: 6 }}>
                  {task.sources.map((source, index) => (
                    <a key={index} className="source-row" href={source.url} target="_blank" rel="noopener noreferrer">
                      <span className="badge">[{index + 1}]</span>
                      <span className="small">{source.title || source.url}</span>
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Deliverable</h3>
            {task.report ? <Markdown text={task.report} /> : <Empty icon="Spark" title="No report yet">The report appears here when the task finishes.</Empty>}
            {task.error && <Alert tone="error">{task.error}</Alert>}
          </div>
        </div>
      )}

      {tasks.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Task history</h3>
          <div className="col" style={{ gap: 6 }}>
            {tasks.map((item) => (
              <button
                key={item.id}
                className="list-row"
                onClick={() => {
                  setTask(item);
                  if (['running', 'queued'].includes(item.status)) track(item.id);
                }}
              >
                <span className={`badge ${item.status === 'completed' ? 'ok' : ''}`}>{item.status}</span>
                <span className="small" style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.goal}</span>
                <span className="tiny muted">{timeAgo(item.createdAt)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
