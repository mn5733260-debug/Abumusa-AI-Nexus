import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const AppContext = createContext(null);

const FALLBACK_META = {
  app: { name: 'ABUMUSA NEXUS AI', tagline: 'Intelligence • Knowledge • Innovation • Faith' },
  modes: [],
  ai: { ready: false, providers: [] },
  video: { freeSeconds: 120, premiumSeconds: 900, providers: [] },
  images: { providers: [] },
  research: { providers: [] },
  paystack: { publicKey: '', plans: [] },
  flags: {}
};

export function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [meta, setMeta] = useState(FALLBACK_META);
  const [settings, setSettings] = useState({ theme: 'dark', language: 'en', responseStyle: 'balanced', memoryAuto: true, defaultMode: 'general' });
  const [booted, setBooted] = useState(false);
  const [toasts, setToasts] = useState([]);

  const notify = useCallback((message, tone = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((list) => [...list, { id, message: String(message), tone }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 5200);
  }, []);

  const dismissToast = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  const refreshMeta = useCallback(async () => {
    try {
      setMeta(await api('/meta'));
    } catch {
      /* metadata is advisory; keep fallbacks */
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const data = await api('/auth/me');
      setUser(data.user);
      return data.user;
    } catch (err) {
      if (err.status === 401) setUser(null);
      return null;
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const data = await api('/settings');
      setSettings((prev) => ({ ...prev, ...data.settings }));
    } catch {
      /* defaults stay */
    }
  }, []);

  useEffect(() => {
    (async () => {
      await refreshMeta();
      const me = await refreshUser();
      if (me) await loadSettings();
      setBooted(true);
    })();
  }, [refreshMeta, refreshUser, loadSettings]);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme === 'light' ? 'light' : 'dark';
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', settings.theme === 'light' ? '#F8F7FC' : '#17142F');
  }, [settings.theme]);

  const updateSettings = useCallback(
    async (patch) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      try {
        const data = await api('/settings', { method: 'PATCH', body: patch });
        setSettings((prev) => ({ ...prev, ...data.settings }));
      } catch (err) {
        notify(err.message, 'error');
      }
    },
    [notify]
  );

  const toggleTheme = useCallback(() => {
    updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' });
  }, [settings.theme, updateSettings]);

  const login = useCallback(
    async (payload) => {
      const data = await api('/auth/login', { method: 'POST', body: payload });
      setUser(data.user);
      await loadSettings();
      return data.user;
    },
    [loadSettings]
  );

  const register = useCallback(
    async (payload) => {
      const data = await api('/auth/register', { method: 'POST', body: payload });
      setUser(data.user);
      await loadSettings();
      return data.user;
    },
    [loadSettings]
  );

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
      setSettings((prev) => ({ ...prev, theme: 'dark' }));
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      setUser,
      meta,
      refreshMeta,
      refreshUser,
      settings,
      updateSettings,
      toggleTheme,
      login,
      register,
      logout,
      booted,
      notify,
      toasts,
      dismissToast
    }),
    [user, meta, refreshMeta, refreshUser, settings, updateSettings, toggleTheme, login, register, logout, booted, notify, toasts, dismissToast]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
