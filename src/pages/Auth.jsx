import React, { useState } from 'react';
import { useApp } from '../state.jsx';
import { api } from '../api.js';
import { Icon, Alert, Field, Spinner } from '../components/ui.jsx';

const POINTS = [
  { title: 'Islamic knowledge first', body: "Qur'an search, hadith collections and comparative religion, grounded in primary texts." },
  { title: 'Reasoning that shows its sources', body: 'Live web research, citations and an honest "I could not verify this" when evidence is thin.' },
  { title: 'Build, learn, create', body: 'Coding studio, app builder, maths tutoring and multi-step agent reports.' },
  { title: 'Your own private workspace', body: 'Separate conversations, memory and video allowance for every account.' }
];

export default function AuthPage() {
  const { login, register, notify, refreshMeta } = useApp();
  const [tab, setTab] = useState('signin');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reset, setReset] = useState({ stage: 'request', token: '', password: '', note: '' });

  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (tab === 'signin') await login({ email: form.email, password: form.password });
      else await register({ name: form.name, email: form.email, password: form.password });
      await refreshMeta();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function requestReset(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await api('/auth/forgot-password', { method: 'POST', body: { email: form.email } });
      setReset((prev) => ({ ...prev, stage: 'apply', token: data.resetToken || '', note: data.note || data.message }));
      if (data.resetToken) notify('Reset code generated for this session.', 'success');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function applyReset(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token: reset.token, password: reset.password } });
      notify('Password updated. You can sign in now.', 'success');
      setReset({ stage: 'request', token: '', password: '', note: '' });
      setTab('signin');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <section className="auth-hero geo">
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-mark">N</div>
          <div>
            <div className="brand-name">ABUMUSA NEXUS AI</div>
            <div className="brand-tag">Intelligence • Knowledge • Innovation • Faith</div>
          </div>
        </div>
        <h1>
          A calmer, more rigorous
          <br />
          way to think with AI.
        </h1>
        <p className="dim" style={{ maxWidth: 560, fontSize: '0.95rem' }}>
          One workspace for Islamic scholarship, live research, writing, images, video, code and study — with sources you can check and
          an honest account of what the platform cannot do.
        </p>
        <div className="auth-points">
          {POINTS.map((point) => (
            <div className="auth-point" key={point.title}>
              <strong>{point.title}</strong>
              {point.body}
            </div>
          ))}
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-card card">
          <div className="tabs" style={{ marginBottom: 16 }}>
            <button className={`tab ${tab === 'signin' ? 'active' : ''}`} onClick={() => { setTab('signin'); setError(''); }}>
              Sign in
            </button>
            <button className={`tab ${tab === 'register' ? 'active' : ''}`} onClick={() => { setTab('register'); setError(''); }}>
              Create account
            </button>
            <button className={`tab ${tab === 'reset' ? 'active' : ''}`} onClick={() => { setTab('reset'); setError(''); }}>
              Reset
            </button>
          </div>

          {error && <Alert tone="error">{error}</Alert>}

          {tab === 'reset' ? (
            <form className="col" style={{ marginTop: 12 }} onSubmit={reset.stage === 'request' ? requestReset : applyReset}>
              <Field label="Account email">
                <input className="input" type="email" value={form.email} onChange={set('email')} required autoComplete="email" placeholder="you@example.com" />
              </Field>
              {reset.stage === 'apply' && (
                <>
                  {reset.note && <Alert tone="warn">{reset.note}</Alert>}
                  <Field label="Reset code" hint="Paste the code from your email (or the session code shown above).">
                    <input className="input" value={reset.token} onChange={(e) => setReset((p) => ({ ...p, token: e.target.value }))} required />
                  </Field>
                  <Field label="New password" hint="At least 8 characters.">
                    <input
                      className="input"
                      type="password"
                      value={reset.password}
                      onChange={(e) => setReset((p) => ({ ...p, password: e.target.value }))}
                      required
                      autoComplete="new-password"
                    />
                  </Field>
                </>
              )}
              <button className="btn primary block" disabled={busy}>
                {busy ? <Spinner /> : <Icon.Shield size={15} />}
                {reset.stage === 'request' ? 'Send reset code' : 'Set new password'}
              </button>
              {reset.stage === 'apply' && (
                <button type="button" className="btn ghost block sm" onClick={() => setReset({ stage: 'request', token: '', password: '', note: '' })}>
                  Use a different email
                </button>
              )}
            </form>
          ) : (
            <form className="col" style={{ marginTop: 12 }} onSubmit={submit}>
              {tab === 'register' && (
                <Field label="Your name">
                  <input className="input" value={form.name} onChange={set('name')} required minLength={2} maxLength={60} placeholder="Display name" autoComplete="name" />
                </Field>
              )}
              <Field label="Email">
                <input className="input" type="email" value={form.email} onChange={set('email')} required placeholder="you@example.com" autoComplete="email" />
              </Field>
              <Field label="Password" hint={tab === 'register' ? 'At least 8 characters with a letter and a number.' : undefined}>
                <input
                  className="input"
                  type="password"
                  value={form.password}
                  onChange={set('password')}
                  required
                  autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
                  placeholder="••••••••"
                />
              </Field>
              <button className="btn primary block" disabled={busy}>
                {busy ? <Spinner /> : <Icon.Spark size={15} />}
                {tab === 'signin' ? 'Enter Nexus' : 'Create my workspace'}
              </button>
              <p className="tiny muted center" style={{ margin: '2px 0 0', lineHeight: 1.6 }}>
                Every new free account starts with a 120-second video generation allowance. Passwords are hashed with scrypt; sessions use
                HTTP-only cookies.
              </p>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
