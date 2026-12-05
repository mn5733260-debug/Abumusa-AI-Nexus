import React, { useCallback, useEffect, useState } from 'react';
import { Shell } from './components/Shell.jsx';
import { useApp } from './state.jsx';
import { Icon, Spinner } from './components/ui.jsx';
import AuthPage from './pages/Auth.jsx';
import ChatPage from './pages/Chat.jsx';
import IslamicPage from './pages/Islamic.jsx';
import ResearchPage from './pages/Research.jsx';
import ImagesPage from './pages/Images.jsx';
import VoicePage from './pages/Voice.jsx';
import VideoPage from './pages/Video.jsx';
import CodePage from './pages/Code.jsx';
import BuilderPage from './pages/Builder.jsx';
import EducationPage from './pages/Education.jsx';
import AgentsPage from './pages/Agents.jsx';
import MemoryPage from './pages/Memory.jsx';
import PremiumPage from './pages/Premium.jsx';
import SettingsPage from './pages/Settings.jsx';
import AdminPage from './pages/Admin.jsx';

const PAGES = {
  chat: ChatPage,
  islam: IslamicPage,
  research: ResearchPage,
  images: ImagesPage,
  voice: VoicePage,
  video: VideoPage,
  code: CodePage,
  builder: BuilderPage,
  education: EducationPage,
  agents: AgentsPage,
  memory: MemoryPage,
  premium: PremiumPage,
  settings: SettingsPage,
  admin: AdminPage
};

const readHash = () => {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return PAGES[raw] ? raw : 'chat';
};

export default function App() {
  const { user, booted, toasts, dismissToast, meta, refreshUser } = useApp();
  const [route, setRoute] = useState(readHash());

  useEffect(() => {
    const onHash = () => setRoute(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((next) => {
    window.location.hash = `/${next}`;
    setRoute(next);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    if (user && route === 'admin' && user.role !== 'admin') navigate('chat');
  }, [user, route, navigate]);

  if (!booted) {
    return (
      <div className="welcome" style={{ minHeight: '100dvh' }}>
        <div className="orb">
          <Icon.Spark size={38} />
        </div>
        <div className="row" style={{ justifyContent: 'center' }}>
          <Spinner />
          <span className="muted small">Starting ABUMUSA NEXUS AI…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthPage onDone={() => refreshUser()} />
        <Toasts toasts={toasts} dismiss={dismissToast} />
      </>
    );
  }

  const Page = PAGES[route] || ChatPage;

  return (
    <>
      <Shell route={route} onNavigate={navigate}>
        <Page navigate={navigate} />
      </Shell>
      <Toasts toasts={toasts} dismiss={dismissToast} />
      {meta?.flags?.maintenanceNotice ? (
        <div className="alert warn" style={{ position: 'fixed', bottom: 12, left: 12, maxWidth: 360, zIndex: 160 }}>
          {meta.flags.maintenanceNotice}
        </div>
      ) : null}
    </>
  );
}

function Toasts({ toasts, dismiss }) {
  if (!toasts?.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.tone === 'error' ? 'error' : toast.tone === 'success' ? 'ok' : ''}`}>
          {toast.tone === 'error' ? <Icon.Alert size={15} /> : <Icon.Spark size={15} />}
          <div style={{ flex: 1, lineHeight: 1.5 }}>{toast.message}</div>
          <button className="btn ghost icon" onClick={() => dismiss(toast.id)} aria-label="Dismiss" style={{ width: 24, height: 24 }}>
            <Icon.X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
