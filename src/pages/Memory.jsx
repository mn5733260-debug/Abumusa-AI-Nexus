import React, { useEffect, useState } from 'react';
import { api, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty, Icon, Spinner } from '../components/ui.jsx';

const CATEGORIES = ['preference', 'fact', 'goal', 'language', 'style'];

export default function MemoryPage() {
  const { notify, settings, updateSettings } = useApp();
  const [memories, setMemories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [content, setContent] = useState('');
  const [category, setCategory] = useState('preference');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');

  const load = async () => {
    try {
      const data = await api('/memories');
      setMemories(data.memories || []);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  async function add(event) {
    event.preventDefault();
    if (!content.trim()) return;
    setBusy(true);
    try {
      await api('/memories', { method: 'POST', body: { content, category } });
      setContent('');
      await load();
      notify('Memory saved.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function save(memory) {
    try {
      const data = await api(`/memories/${memory.id}`, { method: 'PATCH', body: { content: draft, category: memory.category } });
      setMemories((prev) => prev.map((m) => (m.id === memory.id ? data.memory : m)));
      setEditing(null);
      setDraft('');
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function remove(memory) {
    try {
      await api(`/memories/${memory.id}`, { method: 'DELETE' });
      setMemories((prev) => prev.filter((m) => m.id !== memory.id));
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Persistent memory</div>
          <h1>What Nexus remembers</h1>
          <p>
            Memories are stored on the server against your account only, and are used to personalise replies across conversations. You can
            edit or delete any of them, and turn automatic memory off entirely.
          </p>
        </div>
        <div className="card" style={{ minWidth: 250 }}>
          <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.memoryAuto !== false}
              onChange={(e) => updateSettings({ memoryAuto: e.target.checked })}
            />
            <span className="small">Save memories automatically from chats</span>
          </label>
          <p className="tiny muted" style={{ margin: '8px 0 0', lineHeight: 1.6 }}>
            Automatic extraction only stores stable preferences and facts you state — never religious rulings presented as your own.
          </p>
        </div>
      </header>

      <div className="card">
        <form className="col" onSubmit={add}>
          <label className="label">Add a memory</label>
          <div className="row" style={{ gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: '1 1 260px' }}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Prefers concise answers with Hausa examples"
            />
            <select className="input" style={{ flex: '0 0 160px' }} value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <button className="btn primary" disabled={busy || !content.trim()}>{busy ? <Spinner /> : <Icon.Plus size={15} />} Save</button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>Saved memories</h3>
          <span className="tiny muted">{memories.length}</span>
        </div>
        {loading && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Loading…</span></div>}
        {!loading && !memories.length && (
          <Empty icon="Brain" title="Nothing remembered yet">
            Nexus will save useful preferences here as you chat, or add one manually above.
          </Empty>
        )}
        <div className="col" style={{ gap: 8 }}>
          {memories.map((memory) => (
            <div key={memory.id} className="memory-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                {editing === memory.id ? (
                  <input className="input" value={draft} onChange={(e) => setDraft(e.target.value)} />
                ) : (
                  <div className="small" style={{ lineHeight: 1.6 }}>{memory.content}</div>
                )}
                <div className="tiny muted" style={{ marginTop: 4 }}>
                  <span className="badge">{memory.category || 'fact'}</span> · {timeAgo(memory.createdAt)}
                  {memory.source ? ` · from ${memory.source}` : ''}
                </div>
              </div>
              <div className="row" style={{ gap: 4 }}>
                {editing === memory.id ? (
                  <>
                    <button className="btn primary sm" onClick={() => save(memory)}>Save</button>
                    <button className="btn ghost sm" onClick={() => { setEditing(null); setDraft(''); }}>Cancel</button>
                  </>
                ) : (
                  <>
                    <button className="btn ghost sm" onClick={() => { setEditing(memory.id); setDraft(memory.content); }}>Edit</button>
                    <button className="btn ghost sm danger" onClick={() => remove(memory)}><Icon.Trash size={13} /></button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <Alert tone="info" title="Privacy">
        Memories, conversations and uploads are scoped to your user id on every request. No other account can read them, and deleting a
        memory removes it permanently.
      </Alert>
    </div>
  );
}
