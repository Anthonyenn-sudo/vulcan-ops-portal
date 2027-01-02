import React, { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Books,
  CalendarBlank,
  CheckCircle,
  CheckSquareOffset,
  GearSix,
  House,
  Moon,
  Receipt,
  SignOut,
  Sparkle,
  Sun,
  WarningCircle,
} from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { cn, ENTITY_META, formatShortDate, getInitials, hasRole, ROLE_LABELS } from '../lib/utils';
import type { EntityFilter } from '../types';
import { BrandMark } from './BrandMark';
import { ToastStack } from './Toasts';
import { VulcanAssistantSheet } from './VulcanAssistantSheet';

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/memos', label: 'Memos', icon: Receipt },
  { to: '/leave', label: 'Leave', icon: CalendarBlank },
  { to: '/tasks', label: 'Tasks', icon: CheckSquareOffset },
  { to: '/hub', label: 'Hub', icon: Books },
];

interface NotificationItem {
  id: string;
  kind: 'ACTION' | 'ACTIVITY';
  module: string;
  recordId: number;
  title: string;
  subtitle: string;
  href: string;
  createdAt: string;
  urgent: boolean;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout, entityFilter, setEntityFilter, activeAccentHex, theme, toggleTheme } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const [notifOpen, setNotifOpen] = useState(false);
  const [globalAiOpen, setGlobalAiOpen] = useState(false);
  const [notifCount, setNotifCount] = useState(0);
  const [notifItems, setNotifItems] = useState<NotificationItem[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const canAdmin = hasRole(user?.roles, 'SYS_ADMIN', 'SENIOR_MGMT', 'ADMIN');

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    setNotifLoading(true);
    try {
      const res = await api<{ actionCount: number; items: NotificationItem[] }>(
        '/api/notifications'
      );
      setNotifCount(res.actionCount);
      setNotifItems(res.items);
    } catch {
      // silent background failure
    } finally {
      setNotifLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadNotifications();
    const timer = setInterval(loadNotifications, 60_000);
    return () => clearInterval(timer);
  }, [loadNotifications, location.pathname]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    if (notifOpen) {
      document.addEventListener('mousedown', onDocClick);
    }
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [notifOpen]);

  const switcherOptions: { code: EntityFilter; label: string; hex: string }[] = [
    { code: 'ALL', label: 'All Companies', hex: '#0B0F17' },
    { code: 'VCH', label: 'VCH', hex: ENTITY_META.VCH.hex },
    { code: 'SCL', label: 'SCL', hex: ENTITY_META.SCL.hex },
    { code: 'VNR', label: 'VNR', hex: ENTITY_META.VNR.hex },
    { code: 'ALP', label: 'ALP', hex: ENTITY_META.ALP.hex },
  ];

  return (
    <div className="min-h-screen bg-[#ECEEF2] text-[#0B0F17]">
      {/* Unified Top Header (PC floating pill nav + Mobile compact bar) */}
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/95 backdrop-blur-md safe-top">
        <div className="mx-auto flex h-16 w-[98vw] items-center justify-between gap-4 px-2 sm:px-3 lg:h-[74px]">
          {/* Left: Real Vulcan Parent Logo */}
          <NavLink to="/" className="flex shrink-0 items-center">
            <BrandMark size="sm" wordmark />
          </NavLink>

          {/* Center (PC): Floating Pill Navigation Bar */}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-0.5 rounded-full bg-white p-1.5 shadow-[0_6px_24px_-10px_rgba(15,23,42,0.12)] ring-1 ring-slate-200/80 lg:flex"
          >
            {NAV_ITEMS.map((item) => {
              const active = item.end
                ? location.pathname === '/'
                : location.pathname.startsWith(item.to);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={cn(
                    'relative flex h-10 items-center justify-center rounded-full px-5 text-sm font-medium transition-colors whitespace-nowrap',
                    active ? 'text-white font-semibold' : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="desktop-top-nav-pill"
                      transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                      className="absolute inset-0 rounded-full bg-[#111315] shadow-sm"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          {/* Right: Theme Toggle, Notifications, Admin, Sign out, User Avatar */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-700 ring-1 ring-slate-200/80 transition hover:bg-slate-100"
            >
              {theme === 'dark' ? (
                <Sun size={19} weight="fill" className="text-amber-400" />
              ) : (
                <Moon size={19} weight="duotone" />
              )}
            </button>

            {/* Live Notifications Bell + Popover */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => {
                    const next = !o;
                    if (next) loadNotifications();
                    return next;
                  });
                }}
                title="Notifications"
                aria-label="Notifications"
                className={cn(
                  'relative flex h-10 w-10 items-center justify-center rounded-xl ring-1 transition',
                  notifOpen
                    ? 'bg-[#111315] text-white ring-[#111315]'
                    : 'bg-slate-50 text-slate-700 ring-slate-200/80 hover:bg-slate-100'
                )}
              >
                <Bell size={19} weight={notifOpen ? 'fill' : 'regular'} />
                {notifCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#BE123C] px-1 text-[10px] font-bold text-white ring-2 ring-white tabular-nums">
                    {notifCount > 9 ? '9+' : notifCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                    className="fixed inset-x-3 top-20 z-50 overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200 sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                      <div>
                        <p className="font-[var(--font-display)] text-sm font-bold text-slate-900">
                          Notifications
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {notifCount > 0
                            ? `${notifCount} item${notifCount === 1 ? '' : 's'} awaiting your action`
                            : 'No pending approvals'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={loadNotifications}
                        className="rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                      >
                        Refresh
                      </button>
                    </div>

                    <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-100">
                      {notifLoading && notifItems.length === 0 ? (
                        <p className="px-4 py-8 text-center text-xs text-slate-400">
                          Loading alerts…
                        </p>
                      ) : notifItems.length === 0 ? (
                        <div className="flex flex-col items-center py-10 text-center">
                          <CheckCircle size={28} weight="duotone" className="text-emerald-500" />
                          <p className="mt-2 text-xs font-semibold text-slate-700">
                            You’re all caught up
                          </p>
                          <p className="text-[11px] text-slate-400">
                            New approvals and updates will appear here.
                          </p>
                        </div>
                      ) : (
                        notifItems.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              navigate(n.href);
                            }}
                            className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-slate-50"
                          >
                            <span
                              className={cn(
                                'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
                                n.urgent
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-slate-100 text-slate-500'
                              )}
                            >
                              {n.urgent ? (
                                <WarningCircle size={15} weight="fill" />
                              ) : (
                                <CheckCircle size={15} />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-slate-900">
                                {n.title}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                {n.subtitle}
                              </p>
                            </div>
                            <span className="shrink-0 text-[10px] text-slate-400 tabular-nums">
                              {formatShortDate(n.createdAt)}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {canAdmin && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                title="Admin & Workspace Domains"
                className={cn(
                  'flex h-10 w-10 items-center justify-center rounded-xl ring-1 transition',
                  location.pathname.startsWith('/admin')
                    ? 'bg-[#111315] text-white ring-[#111315]'
                    : 'bg-slate-50 text-slate-700 ring-slate-200/80 hover:bg-slate-100'
                )}
                aria-label="Admin & Domains"
              >
                <GearSix
                  size={19}
                  weight={location.pathname.startsWith('/admin') ? 'fill' : 'regular'}
                />
              </button>
            )}

            <button
              type="button"
              onClick={logout}
              title="Sign out"
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-600 ring-1 ring-slate-200/80 transition hover:bg-rose-50 hover:text-[#BE123C]"
              aria-label="Sign out"
            >
              <SignOut size={18} />
            </button>

            {user && (
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ring-slate-200/90 bg-slate-100"
                title={`${user.name} — ${user.roles.filter((r) => r !== 'STAFF').map((r) => ROLE_LABELS[r]).join(' · ') || 'Staff'}`}
              >
                {user.avatar_url ? (
                  <img
                    src={user.avatar_url}
                    alt={user.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span
                    className="flex h-full w-full items-center justify-center font-[var(--font-display)] text-xs font-bold text-white"
                    style={{ backgroundColor: activeAccentHex }}
                  >
                    {getInitials(user.name)}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Slim Secondary Entity Context Switcher Bar */}
        <div className="border-t border-slate-100 bg-slate-50/70">
          <div className="mx-auto flex w-[98vw] items-center justify-between gap-3 px-2 py-2 sm:px-3">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {switcherOptions.map((opt) => {
                const active = entityFilter === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setEntityFilter(opt.code)}
                    className={cn(
                      'relative flex min-h-[30px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold transition-colors whitespace-nowrap',
                      active ? 'text-white' : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="entity-switcher-pill"
                        transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                        className="absolute inset-0 rounded-full"
                        style={{ backgroundColor: opt.hex }}
                      />
                    )}
                    <span
                      className="relative z-10 h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: active ? '#FFFFFF' : opt.hex }}
                    />
                    <span className="relative z-10 font-[var(--font-mono)] tracking-tight">
                      {opt.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {user && (
              <span className="hidden text-[11px] font-medium text-slate-500 sm:inline truncate">
                {user.name}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Content — uses 98vw */}
      <main className="mx-auto w-[98vw] px-1 pb-24 pt-4 sm:px-2 lg:pb-12 lg:pt-5">
        {children}
      </main>

      {/* Mobile Fixed 5-Item Thumb-Zone Bottom Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/90 bg-white/96 backdrop-blur-md safe-bottom lg:hidden">
        <div className="grid grid-cols-5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.end
              ? location.pathname === '/'
              : location.pathname.startsWith(item.to);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className="relative flex min-h-[58px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium"
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-indicator"
                    transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                    className="absolute top-0 h-[2px] w-10 rounded-full"
                    style={{ backgroundColor: activeAccentHex }}
                  />
                )}
                <Icon
                  size={21}
                  weight={active ? 'fill' : 'regular'}
                  style={{ color: active ? activeAccentHex : '#64748b' }}
                />
                <span className={active ? 'font-semibold text-[#0B0F17]' : 'text-slate-500'}>
                  {item.label}
                </span>
              </NavLink>
            );
          })}
        </div>
      </nav>

      {/* Global Floating AI Chat Bubble */}
      <motion.button
        type="button"
        whileTap={{ scale: 0.92 }}
        onClick={() => setGlobalAiOpen((v) => !v)}
        aria-label="Open Vulcan AI Assistant"
        title="Ask Vulcan AI"
        className="fixed bottom-20 right-4 z-40 flex h-13 w-13 items-center justify-center rounded-full text-white shadow-[0_14px_32px_-8px_rgba(6,78,59,0.65)] ring-2 ring-white/80 lg:bottom-6 lg:right-6"
        style={{
          background:
            'radial-gradient(circle at 32% 28%, #34d399 0%, #059669 48%, #064e3b 100%)',
        }}
      >
        <Sparkle size={22} weight="fill" />
      </motion.button>

      <VulcanAssistantSheet open={globalAiOpen} onOpenChange={setGlobalAiOpen} />
      <ToastStack />
    </div>
  );
}
