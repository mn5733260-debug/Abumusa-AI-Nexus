import React, { useEffect, useState } from 'react';
import { Icon } from './ui.jsx';
import { useApp } from '../state.jsx';

export const NAV = [
  {
    label: 'Workspace',
    items: [
      { id: 'chat', label: 'Chat', icon: 'Chat', title: 'Nexus Chat', sub: 'Reasoning, writing and research assistant' },
      { id: 'islam', label: 'Islamic Knowledge', icon: 'Book', title: 'Islamic Knowledge', sub: "Qur'an, hadith and comparative religion" },
      { id: 'research', label: 'Web Research', icon: 'Globe', title: 'Live Web Research', sub: 'Search the open web with citations' },
      { id: 'images', label: 'Images', icon: 'Image', title: 'Image Studio', sub: 'Analyse, generate and edit images' },
      { id: 'voice', label: 'Voice', icon: 'Mic', title: 'Voice Conversation', sub: 'Speak naturally, hear the answer' },
      { id: 'video', label: 'Video', icon: 'Video', title: 'Video Studio', sub: 'Text and image to video generation' }
    ]
  },
  {
    label: 'Build & Learn',
    items: [
      { id: 'code', label: 'Coding', icon: 'Code', title: 'Coding Workspace', sub: 'Generate, review and explain code' },
      { id: 'builder', label: 'App Builder', icon: 'Layers', title: 'App Builder', sub: 'Full-stack project scaffolding' },
      { id: 'education', label: 'Education', icon: 'Calc', title: 'Education & Maths', sub: 'Step-by-step tutoring and practice' },
      { id: 'agents', label: 'Agents', icon: 'Spark', title: 'Agent Workspace', sub: 'Multi-step task planning and reports' }
    ]
  },
  {
    label: 'Account',
    items: [
      { id: 'memory', label: 'Memory', icon: 'Brain', title: 'AI Memory', sub: 'What Nexus remembers about you' },
      { id: 'premium', label: 'Premium', icon: 'Crown', title: 'Premium', sub: 'Video allowance and subscription' },
      { id: 'settings', label: 'Settings', icon: 'Settings', title: 'Settings', sub: 'Profile, theme and preferences' },
      { id: 'admin', label: 'Admin', icon: 'Shield', title: 'Administration', sub: 'Users, providers and platform health', admin: true }
    ]
  }
];

const ALL = NAV.flatMap((group) => group.items);

export function routeTitle(route) {
  return ALL.find((item) => item.id === route) || ALL[0];
}

export function Shell({ route, onNavigate, children }) {
  const { user, logout, settings, toggleTheme, meta } = useApp();
  const [drawer, setDrawer] = useState(false);
  const current = routeTitle(route);

  useEffect(() => {
    setDrawer(false);
  }, [route]);

  const isPremium = user?.premium && (!user.premiumUntil || new Date(user.premiumUntil) > new Date());
  const initials = (user?.name || user?.email || 'N').slice(0, 2).toUpperCase();

  const navItems = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.admin || user?.role === 'admin')
  })).filter((group) => group.items.length);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${drawer ? 'open' : ''}`} aria-label="Main navigation">
        <div className="brand">
          <div className="brand-mark">N</div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-name">ABUMUSA NEXUS AI</div>
            <div className="brand-tag">Intelligence • Faith</div>
          </div>
          <button
            className="btn ghost icon mobile-only"
            style={{ marginLeft: 'auto' }}
            onClick={() => setDrawer(false)}
            aria-label="Close navigation"
          >
            <Icon.X size={16} />
          </button>
        </div>

        <nav className="nav">
          {navItems.map((group) => (
            <React.Fragment key={group.label}>
              <div className="nav-label">{group.label}</div>
              {group.items.map((item) => {
                const Glyph = Icon[item.icon] || Icon.Spark;
                return (
                  <button
                    key={item.id}
                    className={`nav-item ${route === item.id ? 'active' : ''}`}
                    onClick={() => onNavigate(item.id)}
                    aria-current={route === item.id ? 'page' : undefined}
                  >
                    <Glyph size={17} />
                    <span>{item.label}</span>
                    {item.id === 'video' && !isPremium && <span className="badge" style={{ marginLeft: 'auto' }}>120s</span>}
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </nav>

        <div className="sidebar-foot">
          {!isPremium && (
            <button className="btn primary block sm" onClick={() => onNavigate('premium')}>
              <Icon.Crown size={14} /> Upgrade to Premium
            </button>
          )}
          <div className="user-chip">
            <div className="avatar">{initials}</div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="user-chip-name">{user?.name || 'Nexus user'}</div>
              <div className="user-chip-mail">{isPremium ? 'Premium member' : 'Free account'}</div>
            </div>
            <button className="btn ghost icon" onClick={logout} title="Sign out" aria-label="Sign out">
              <Icon.Logout size={15} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon mobile-only" onClick={() => setDrawer(true)} aria-label="Open navigation">
            <Icon.Menu size={17} />
          </button>
          <div style={{ minWidth: 0 }}>
            <h1>{current.title}</h1>
            <div className="topbar-sub">{current.sub}</div>
          </div>
          <div className="topbar-actions">
            <span className={`chip ${meta?.ai?.ready ? 'accent' : 'warn'}`} title={meta?.ai?.ready ? 'Model connected' : 'No model key configured'}>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 99,
                  background: meta?.ai?.ready ? 'var(--teal)' : 'var(--warn)'
                }}
              />
              {meta?.ai?.ready ? meta.ai.activeLabel || 'AI online' : 'Model offline'}
            </span>
            <button className="btn ghost icon" onClick={toggleTheme} aria-label="Toggle colour theme" title="Toggle theme">
              {settings.theme === 'light' ? <Icon.Moon size={16} /> : <Icon.Sun size={16} />}
            </button>
          </div>
        </header>

        {children}
      </div>

      <nav className="bottom-nav" aria-label="Quick navigation">
        {[
          { id: 'chat', label: 'Chat', icon: 'Chat' },
          { id: 'islam', label: 'Knowledge', icon: 'Book' },
          { id: 'images', label: 'Images', icon: 'Image' },
          { id: 'video', label: 'Video', icon: 'Video' },
          { id: 'settings', label: 'More', icon: 'Menu' }
        ].map((item) => {
          const Glyph = Icon[item.icon] || Icon.Spark;
          return (
            <button
              key={item.id}
              className={route === item.id ? 'active' : ''}
              onClick={() => onNavigate(item.id)}
              aria-label={item.label}
            >
              <Glyph size={18} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
