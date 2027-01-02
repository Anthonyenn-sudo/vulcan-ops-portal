import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { ENTITY_META } from '../lib/utils';
import type { Entity, EntityFilter, User } from '../types';

export interface Toast {
  id: string;
  title: string;
  description?: string;
  tone: 'success' | 'error' | 'info';
}

interface AppContextValue {
  user: User | null;
  loadingAuth: boolean;
  entities: Entity[];
  entityFilter: EntityFilter;
  setEntityFilter: (f: EntityFilter) => void;
  activeAccentHex: string;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setUser: (u: User | null) => void;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  toasts: Toast[];
  toast: (title: string, description?: string, tone?: Toast['tone']) => void;
  dismissToast: (id: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [entityFilter, setEntityFilter] = useState<EntityFilter>('ALL');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    const saved = window.localStorage.getItem('vulcan_theme');
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    window.localStorage.setItem('vulcan_theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#0B1117' : '#ffffff');
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const toast = useCallback((title: string, description?: string, tone: Toast['tone'] = 'success') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, title, description, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadEntities = useCallback(async () => {
    try {
      const res = await api<{ entities: Entity[] }>('/api/entities');
      setEntities(res.entities);
    } catch {
      // ignore
    }
  }, []);

  const refreshSession = useCallback(async () => {
    setLoadingAuth(true);
    try {
      const [meRes] = await Promise.all([api<{ user: User }>('/api/auth/me'), loadEntities()]);
      setUser(meRes.user);
    } catch {
      setUser(null);
      await loadEntities();
    } finally {
      setLoadingAuth(false);
    }
  }, [loadEntities]);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
      setEntityFilter('ALL');
    }
  }, []);

  const activeAccentHex =
    entityFilter === 'ALL' ? '#0B0F17' : ENTITY_META[entityFilter]?.hex ?? '#0B0F17';

  return (
    <AppContext.Provider
      value={{
        user,
        loadingAuth,
        entities,
        entityFilter,
        setEntityFilter,
        activeAccentHex,
        theme,
        toggleTheme,
        setUser,
        refreshSession,
        logout,
        toasts,
        toast,
        dismissToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
