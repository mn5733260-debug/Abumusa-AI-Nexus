import React, { useState } from 'react';
import { api, downloadText, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, CodeBlock, CopyButton, Empty, Icon, Markdown, Spinner } from '../components/ui.jsx';

const STACKS = [
  { id: 'node', label: 'Node + Express API' },
  { id: 'react', label: 'React + Vite app' },
  { id: 'static', label: 'Static HTML/CSS/JS site' },
  { id: 'python', label: 'Python FastAPI service' },
  { id: 'php', label: 'PHP app' },
  { id: 'fullstack', label: 'Full-stack with database' }
];

export default function BuilderPage() {
  const { notify, meta } = useApp();
  const [stack, setStack] = useState('node');
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState(null);
  const [activePath, setActivePath] = useState(null);

  const project = run?.project;

  async function build(event) {
    event.preventDefault();
    if (!brief.trim()) return;
    setBusy(true);
    setRun(null);
    setActivePath(null);
    try {
      const data = await api('/code', {
        method: 'POST',
        body: {
          task: 'project',
          language: stack === 'python' ? 'python' : stack === 'php' ? 'php' : 'javascript',
          instruction: `Build a complete ${STACKS.find((s) => s.id === stack)?.label}. Requirements: ${brief}`,
          code: ''
        }
      });
      setRun(data.run);
      setActivePath(data.run.project?.files?.[0]?.path || null);
      if (!data.run.project) notify('The model did not return a structured project. The raw plan is shown below.', 'warn');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const activeFile = project?.files?.find((f) => f.path === activePath);

  const exportAll = () => {
    if (!project) return;
    const bundle = [
      `# ${project.name || 'Nexus project'}`,
      '',
      project.summary || '',
      '',
      '## Structure',
      ...(project.tree || []).map((t) => `- ${t}`),
      '',
      '## Files',
      ...(project.files || []).flatMap((f) => [`### ${f.path}`, '```', f.content, '```', '']),
      '## Run',
      ...(project.run || []).map((c) => `    ${c}`),
      '',
      '## Notes',
      ...(project.notes || []).map((n) => `- ${n}`)
    ].join('\n');
    downloadText(`${(project.name || 'nexus-project').replace(/\s+/g, '-').toLowerCase()}.md`, bundle);
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">App builder</div>
          <h1>Describe it, get a project</h1>
          <p>
            Generates a complete multi-file project: structure, source files, configuration and run commands. Code generation is real;
            running or deploying the project needs your own environment or a hosting integration.
          </p>
        </div>
        <div className="card" style={{ minWidth: 250 }}>
          <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }}>Honest scope</div>
          <p className="tiny muted" style={{ margin: '6px 0 0', lineHeight: 1.7 }}>
            Nexus never claims generated code is deployed. Export the files, then run the printed commands locally.
          </p>
        </div>
      </header>

      {!meta?.ai?.ready && (
        <Alert tone="warn" title="Model not connected">
          Add a model key in Settings → Environment variables to generate projects.
        </Alert>
      )}

      <div className="card">
        <form className="col" onSubmit={build}>
          <div className="grid two" style={{ gap: 10 }}>
            <label className="col" style={{ gap: 4 }}>
              <span className="label">Stack</span>
              <select className="input" value={stack} onChange={(e) => setStack(e.target.value)}>
                {STACKS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </label>
            <label className="col" style={{ gap: 4 }}>
              <span className="label">What should it do?</span>
              <input className="input" value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Short summary" />
            </label>
          </div>
          <label className="label">Full requirements</label>
          <textarea
            className="input"
            rows={5}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="A halal grocery store with product listing, cart, checkout placeholder, admin product form and SQLite storage. Mobile-first, teal/violet theme."
          />
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" disabled={busy || !brief.trim()}>{busy ? <Spinner /> : <Icon.Layers size={15} />} Generate project</button>
            {project && <button type="button" className="btn ghost" onClick={exportAll}><Icon.Download size={14} /> Export all files</button>}
          </div>
        </form>
      </div>

      {busy && <div className="card row" style={{ gap: 8 }}><Spinner /><span className="small muted">Designing the project and writing files…</span></div>}

      {!busy && !run && <Empty icon="Layers" title="No project yet">Describe the app you want to build.</Empty>}

      {run && !project && (
        <div className="card">
          <Alert tone="warn" title="Unstructured response">The model returned prose instead of a file map. The output is below.</Alert>
          <Markdown text={run.output} />
        </div>
      )}

      {project && (
        <div className="grid two" style={{ alignItems: 'start' }}>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>{project.name || 'Generated project'}</h3>
            <p className="small muted">{project.summary}</p>
            <div className="label">Files</div>
            <div className="file-list">
              {(project.files || []).map((file) => (
                <button key={file.path} className={`file-row ${activePath === file.path ? 'active' : ''}`} onClick={() => setActivePath(file.path)}>
                  <Icon.Code size={13} />
                  <span>{file.path}</span>
                </button>
              ))}
            </div>
            {project.run?.length ? (
              <>
                <div className="label" style={{ marginTop: 12 }}>Run it</div>
                <CodeBlock language="bash" code={project.run.join('\n')} />
              </>
            ) : null}
            {project.notes?.length ? (
              <>
                <div className="label" style={{ marginTop: 12 }}>Notes</div>
                <ul className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
                  {project.notes.map((note, i) => <li key={i}>{note}</li>)}
                </ul>
              </>
            ) : null}
          </div>

          <div className="card">
            {activeFile ? (
              <>
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                  <strong className="small mono">{activeFile.path}</strong>
                  <div className="row" style={{ gap: 6 }}>
                    <CopyButton text={activeFile.content} />
                    <button className="btn ghost sm" onClick={() => downloadText(activeFile.path.split('/').pop(), activeFile.content)}>
                      <Icon.Download size={13} />
                    </button>
                  </div>
                </div>
                <CodeBlock language={activeFile.path.split('.').pop()} code={activeFile.content} />
              </>
            ) : (
              <Empty icon="Code" title="Select a file">Choose a file on the left to view its contents.</Empty>
            )}
            <div className="tiny muted" style={{ marginTop: 8 }}>{run.provider} · {run.model} · {timeAgo(run.createdAt)}</div>
          </div>
        </div>
      )}
    </div>
  );
}
