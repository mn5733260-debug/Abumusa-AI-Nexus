import React, { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Field, Icon, Spinner } from '../components/ui.jsx';

const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'ha', label: 'Hausa' },
  { id: 'ar', label: 'العربية (Arabic)' },
  { id: 'fr', label: 'Français' },
  { id: 'ur', label: 'اردو (Urdu)' }
];

const STYLES = [
  { id: 'concise', label: 'Concise' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'detailed', label: 'Detailed' }
];

const MODES = [
  { id: 'general', label: 'General' },
  { id: 'islamic', label: 'Islamic knowledge' },
  { id: 'research', label: 'Research' },
  { id: 'code', label: 'Coding' },
  { id: 'math', label: 'Mathematics' },
  { id: 'creative', label: 'Creative' },
  { id: 'study', label: 'Study' }
];

export default function SettingsPage({ navigate }) {
  const { user, settings, updateSettings, notify, refreshUser, logout, meta } = useApp();
  const [name, setName] = useState(user?.name || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profile, setProfile] = useState(null);
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    api('/profile')
      .then((data) => setProfile(data))
      .catch(() => {});
  }, []);

  async function saveProfile(event) {
    event.preventDefault();
    setSavingProfile(true);
    try {
      const data = await api('/profile', { method: 'PATCH', body: { name } });
      notify('Profile updated.', 'success');
      await refreshUser();
      if (data.user) setProfile((prev) => ({ ...(prev || {}), user: data.user }));
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (passwords.newPassword !== passwords.confirm) {
      notify('The new passwords do not match.', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: passwords.currentPassword, newPassword: passwords.newPassword }
      });
      setPasswords({ currentPassword: '', newPassword: '', confirm: '' });
      notify('Password changed.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingPassword(false);
    }
  }

  const stats = profile?.stats || profile?.usage || null;
  const isPremium = user?.premium;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Account</div>
          <h1>Settings</h1>
          <p>Your profile, preferences and security. Everything here is stored against your account on the server.</p>
        </div>
        <div className="card" style={{ minWidth: 230 }}>
          <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }}>Account</div>
          <div className="small" style={{ marginTop: 6 }}>{user?.email}</div>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <span className={`chip ${isPremium ? 'accent' : ''}`}>{isPremium ? 'Premium' : 'Free'}</span>
            {user?.role === 'admin' && <span className="chip">Administrator</span>}
          </div>
          {user?.premiumUntil && <div className="tiny muted" style={{ marginTop: 6 }}>Renews/ends {formatDate(user.premiumUntil)}</div>}
        </div>
      </header>

      <div className="grid two">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Profile</h3>
          <form className="col" onSubmit={saveProfile}>
            <Field label="Display name">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            </Field>
            <Field label="Email" hint="Used for sign-in. Contact support to change it.">
              <input className="input" value={user?.email || ''} disabled />
            </Field>
            <button className="btn primary" disabled={savingProfile || !name.trim()}>
              {savingProfile ? <Spinner /> : <Icon.Check size={15} />} Save profile
            </button>
          </form>
          {stats && (
            <div className="grid three" style={{ marginTop: 14, gap: 8 }}>
              {Object.entries(stats).slice(0, 6).map(([key, value]) => (
                <div key={key} className="stat-mini">
                  <div className="stat-value">{String(value)}</div>
                  <div className="tiny muted">{key.replace(/([A-Z])/g, ' $1').toLowerCase()}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Preferences</h3>
          <div className="col">
            <Field label="Theme">
              <div className="segmented">
                {['dark', 'light'].map((theme) => (
                  <button
                    key={theme}
                    className={settings.theme === theme ? 'active' : ''}
                    onClick={() => updateSettings({ theme })}
                    type="button"
                  >
                    {theme === 'dark' ? <Icon.Moon size={14} /> : <Icon.Sun size={14} />} {theme}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Response style">
              <div className="segmented">
                {STYLES.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    className={settings.responseStyle === style.id ? 'active' : ''}
                    onClick={() => updateSettings({ responseStyle: style.id })}
                  >
                    {style.label}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Language">
              <select className="input" value={settings.language} onChange={(e) => updateSettings({ language: e.target.value })}>
                {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </Field>
            <Field label="Default chat mode">
              <select className="input" value={settings.defaultMode} onChange={(e) => updateSettings({ defaultMode: e.target.value })}>
                {(meta?.modes?.length ? meta.modes : MODES).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </Field>
            <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.memoryAuto !== false}
                onChange={(e) => updateSettings({ memoryAuto: e.target.checked })}
              />
              <span className="small">Remember my preferences automatically</span>
            </label>
          </div>
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Security</h3>
          <form className="col" onSubmit={changePassword}>
            <Field label="Current password">
              <input
                className="input"
                type="password"
                value={passwords.currentPassword}
                onChange={(e) => setPasswords((p) => ({ ...p, currentPassword: e.target.value }))}
                autoComplete="current-password"
              />
            </Field>
            <Field label="New password" hint="At least 8 characters.">
              <input
                className="input"
                type="password"
                value={passwords.newPassword}
                onChange={(e) => setPasswords((p) => ({ ...p, newPassword: e.target.value }))}
                autoComplete="new-password"
              />
            </Field>
            <Field label="Confirm new password">
              <input
                className="input"
                type="password"
                value={passwords.confirm}
                onChange={(e) => setPasswords((p) => ({ ...p, confirm: e.target.value }))}
                autoComplete="new-password"
              />
            </Field>
            <button className="btn primary" disabled={savingPassword || !passwords.currentPassword || !passwords.newPassword}>
              {savingPassword ? <Spinner /> : <Icon.Shield size={15} />} Change password
            </button>
          </form>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Account & data</h3>
          <div className="col" style={{ gap: 10 }}>
            <button className="btn ghost block" onClick={() => navigate('memory')}>
              <Icon.Brain size={15} /> Manage saved memories
            </button>
            <button className="btn ghost block" onClick={() => navigate('premium')}>
              <Icon.Crown size={15} /> {isPremium ? 'Manage premium' : 'Upgrade to premium'}
            </button>
            {user?.role === 'admin' && (
              <button className="btn ghost block" onClick={() => navigate('admin')}>
                <Icon.Shield size={15} /> Administration
              </button>
            )}
            <button className="btn danger block" onClick={logout}>
              <Icon.Logout size={15} /> Sign out
            </button>
          </div>
        </div>
      </div>

      <Alert tone="info" title="Your data">
        Conversations, memories, images, videos and payment records are stored server-side and scoped to your user id. Passwords are hashed
        with scrypt; sessions use signed, http-only cookies.
      </Alert>
    </div>
  );
}
