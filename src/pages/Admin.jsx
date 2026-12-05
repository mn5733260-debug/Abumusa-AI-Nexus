import React, { useEffect, useState } from 'react';
import { api, formatDate, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty, Field, Icon, Spinner } from '../components/ui.jsx';

const FLAG_LABELS = {
  chatEnabled: 'Chat',
  islamicModeEnabled: 'Islamic knowledge',
  researchEnabled: 'Live research',
  imagesEnabled: 'Images',
  videoEnabled: 'Video',
  voiceEnabled: 'Voice',
  codingEnabled: 'Coding',
  builderEnabled: 'App builder',
  agentsEnabled: 'Agents',
  registrationOpen: 'Open registration',
  maintenanceNotice: 'Maintenance notice'
};

export default function AdminPage() {
  const { notify, user } = useApp();
  const [tab, setTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [query, setQuery] = useState('');
  const [settings, setSettings] = useState(null);
  const [payments, setPayments] = useState([]);
  const [errors, setErrors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingFlag, setSavingFlag] = useState(null);

  async function load() {
    setLoading(true);
    try {
      if (tab === 'overview') {
        const data = await api('/admin/overview');
        setOverview(data);
        setErrors(data.errors || []);
      } else if (tab === 'users') {
        const data = await api(`/admin/users${query ? `?q=${encodeURIComponent(query)}` : ''}`);
        setUsers(data.users || []);
      } else if (tab === 'settings') {
        const data = await api('/admin/settings');
        setSettings(data);
      } else if (tab === 'payments') {
        const data = await api('/admin/payments');
        setPayments(data.payments || []);
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [tab]);

  async function patchUser(id, body) {
    try {
      const data = await api(`/admin/users/${id}`, { method: 'PATCH', body });
      setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, ...data.user } : u)));
      notify('User updated.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function toggleFlag(key, value) {
    setSavingFlag(key);
    try {
      const data = await api('/admin/settings', { method: 'PATCH', body: { flags: { [key]: value } } });
      setSettings((prev) => ({ ...prev, flags: data.flags }));
      notify('Feature flags updated.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingFlag(null);
    }
  }

  const counts = overview?.counts || {};

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Administration</div>
          <h1>Platform control</h1>
          <p>Signed in as {user?.email}. Every request here is checked for the administrator role on the server.</p>
        </div>
        <div className="card" style={{ minWidth: 220 }}>
          <div className="tiny muted">Database</div>
          <div className="small" style={{ marginTop: 4 }}>{overview?.db || '—'}</div>
          <div className="tiny muted" style={{ marginTop: 8 }}>Model routing</div>
          <div className="small" style={{ marginTop: 4 }}>{overview?.aiReady?.ready ? overview?.aiReady?.provider || 'connected' : 'not connected'}</div>
        </div>
      </header>

      <div className="tabs">
        {['overview', 'users', 'settings', 'payments', 'errors'].map((id) => (
          <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
            {id[0].toUpperCase() + id.slice(1)}
          </button>
        ))}
      </div>

      {loading && <div className="row" style={{ gap: 8 }}><Spinner /><span className="small muted">Loading…</span></div>}

      {tab === 'overview' && overview && (
        <>
          <div className="grid four">
            {[
              ['Users', counts.users],
              ['Premium', counts.premium],
              ['Conversations', counts.conversations],
              ['Messages', counts.messages],
              ['Memories', counts.memories],
              ['Images', counts.images],
              ['Videos', counts.videos],
              ['Agent tasks', counts.agents]
            ].map(([label, value]) => (
              <div key={label} className="card stat">
                <div className="stat-value">{value ?? 0}</div>
                <div className="tiny muted">{label}</div>
              </div>
            ))}
          </div>
          <div className="grid two">
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Providers</h3>
              <div className="col" style={{ gap: 6 }}>
                {(overview.providers || []).map((p) => (
                  <div key={p.id} className="list-row" style={{ cursor: 'default' }}>
                    <span className={`badge ${p.connected ? 'ok' : ''}`}>{p.connected ? 'connected' : 'off'}</span>
                    <span className="small" style={{ flex: 1 }}>{p.label}</span>
                    <span className="tiny muted">{p.kind}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Recent errors</h3>
              {!errors.length && <Empty icon="Shield" title="No recorded errors">Runtime errors appear here for triage.</Empty>}
              <div className="col" style={{ gap: 6 }}>
                {errors.slice(0, 8).map((error) => (
                  <div key={error.id} className="col" style={{ gap: 2 }}>
                    <div className="small">{error.message}</div>
                    <div className="tiny muted">{error.path} · {timeAgo(error.createdAt)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'users' && (
        <div className="card">
          <form
            className="row"
            style={{ gap: 8, marginBottom: 12 }}
            onSubmit={(e) => { e.preventDefault(); load(); }}
          >
            <input className="input" style={{ flex: 1 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by email or name" />
            <button className="btn ghost">Search</button>
          </form>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Video allowance</th>
                  <th>Last login</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="small">{u.name}</div>
                      <div className="tiny muted">{u.email}</div>
                    </td>
                    <td>
                      <select className="input sm" value={u.role} onChange={(e) => patchUser(u.id, { role: e.target.value })}>
                        <option value="user">user</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
                    <td>
                      <select className="input sm" value={u.plan || 'free'} onChange={(e) => patchUser(u.id, { plan: e.target.value })}>
                        <option value="free">free</option>
                        <option value="premium">premium</option>
                      </select>
                      {u.premiumUntil && <div className="tiny muted">{formatDate(u.premiumUntil)}</div>}
                    </td>
                    <td>
                      <select className="input sm" value={u.status || 'active'} onChange={(e) => patchUser(u.id, { status: e.target.value })}>
                        <option value="active">active</option>
                        <option value="suspended">suspended</option>
                      </select>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        <input
                          className="input sm"
                          style={{ width: 72 }}
                          type="number"
                          defaultValue={u.videoAllowanceSeconds ?? 120}
                          onBlur={(e) => patchUser(u.id, { videoAllowanceSeconds: Number(e.target.value) })}
                        />
                        <button className="btn ghost sm" onClick={() => patchUser(u.id, { resetVideoUsage: true })}>Reset</button>
                      </div>
                    </td>
                    <td className="tiny muted">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'never'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!users.length && !loading && <Empty icon="Users" title="No users found">Try a different search.</Empty>}
        </div>
      )}

      {tab === 'settings' && settings && (
        <>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Feature availability</h3>
            <div className="grid two" style={{ gap: 8 }}>
              {Object.keys(FLAG_LABELS).map((key) => (
                <label key={key} className="row" style={{ gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={key === 'maintenanceNotice' ? Boolean(settings.flags?.maintenanceNotice) : settings.flags?.[key] !== false}
                    disabled={key === 'maintenanceNotice' || savingFlag === key}
                    onChange={(e) => toggleFlag(key, e.target.checked)}
                  />
                  <span className="small">{FLAG_LABELS[key]}</span>
                </label>
              ))}
            </div>
            <Field label="Maintenance notice" hint="Shown as a banner to every signed-in user. Leave empty to hide it.">
              <input
                className="input"
                defaultValue={settings.flags?.maintenanceNotice || ''}
                onBlur={(e) => toggleFlag('maintenanceNotice', e.target.value)}
              />
            </Field>
          </div>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Provider routing</h3>
            <p className="small muted">Configured keys are read from the server environment only. Add or rotate them in Settings → Environment variables.</p>
            <div className="col" style={{ gap: 6 }}>
              {(settings.providers || []).map((p) => (
                <div key={p.id} className="list-row" style={{ cursor: 'default' }}>
                  <span className={`badge ${p.connected ? 'ok' : ''}`}>{p.connected ? 'key set' : 'no key'}</span>
                  <span className="small" style={{ flex: 1 }}>{p.label}</span>
                  <span className="tiny muted mono">{p.envKey || ''}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {tab === 'payments' && (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Reference</th><th>User</th><th>Plan</th><th>Amount</th><th>Status</th><th>When</th></tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="mono tiny">{p.reference}</td>
                    <td className="tiny">{p.email || p.userId}</td>
                    <td className="tiny">{p.planId || p.plan}</td>
                    <td className="tiny">{p.currency} {Number(p.amount || 0).toLocaleString()}</td>
                    <td><span className={`badge ${p.status === 'success' ? 'ok' : ''}`}>{p.status}</span></td>
                    <td className="tiny muted">{timeAgo(p.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!payments.length && <Empty icon="Crown" title="No payments yet">Verified Paystack transactions appear here.</Empty>}
        </div>
      )}

      {tab === 'errors' && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Error monitor</h3>
            <button className="btn ghost sm" onClick={load}>Refresh</button>
          </div>
          {!errors.length && <Empty icon="Shield" title="No recorded errors">Server-side errors are captured here with path and message.</Empty>}
          <div className="col" style={{ gap: 8 }}>
            {errors.map((error) => (
              <div key={error.id} className="memory-row">
                <div style={{ flex: 1 }}>
                  <div className="small">{error.message}</div>
                  <div className="tiny muted">{error.method} {error.path} · {error.status || 500} · {timeAgo(error.createdAt)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <Alert tone="info" title="Admin scope">
        Administrators can manage accounts, premium status, video allowances, feature flags and payment records. Secret keys are never
        returned by the API, and users cannot reach these routes without the admin role.
      </Alert>
    </div>
  );
}
