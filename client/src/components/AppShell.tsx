import React from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  Bell,
  Books,
  CalendarBlank,
  CheckSquareOffset,
  GearSix,
  House,
  Receipt,
  SignOut,
} from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';
import { cn, ENTITY_META, getInitials, hasRole, ROLE_LABELS } from '../lib/utils';
import type { EntityFilter } from '../types';
import { BrandMark } from './BrandMark';
import { ToastStack } from './Toasts';

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/memos', label: 'Memos', icon: Receipt },
  { to: '/leave', label: 'Leave', icon: CalendarBlank },
  { to: '/tasks', label: 'Tasks', icon: CheckSquareOffset },
  { to: '/hub', label: 'Hub', icon: Books },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout, entityFilter, setEntityFilter, activeAccentHex } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const canAdmin = hasRole(user?.roles, 'SYS_ADMIN', 'SENIOR_MGMT', 'ADMIN');

  const switcherOptions: { code: EntityFilter; label: string; hex: string }[] = [
    { code: 'ALL', label: 'All Companies', hex: '#0B0F17' },
    { code: 'VCH', label: 'VCH', hex: ENTITY_META.VCH.hex },
    { code: 'SCL', label: 'SCL', hex: ENTITY_META.SCL.hex },
    { code: 'VNR', label: 'VNR', hex: ENTITY_META.VNR.hex },
    { code: 'ALP', label: 'ALP', hex: ENTITY_META.ALP.hex },
  ];

  return (
    <div className="min-h-screen bg-[#ECEEF2] text-[#0B0F17]">
      {/* Unified Top Header (PC inspired floating pill nav bar + Mobile compact bar) */}
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/95 backdrop-blur-md safe-top">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:h-[74px] lg:px-8">
          {/* Left: Real Vulcan Parent Logo */}
          <NavLink to="/" className="flex shrink-0 items-center">
            <BrandMark size="sm" wordmark />
          </NavLink>

          {/* Center (PC): Floating Pill Navigation Bar (inspired by Elegostra header) */}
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

          {/* Right: Crisp Rounded-Square Icon Buttons + User Avatar (PC & Mobile) */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/memos')}
              title="Approvals & Notifications"
              className="hidden h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-700 ring-1 ring-slate-200/80 transition hover:bg-slate-100 lg:flex"
              aria-label="Notifications"
            >
              <Bell size={19} weight="regular" />
            </button>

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
                <GearSix size={19} weight={location.pathname.startsWith('/admin') ? 'fill' : 'regular'} />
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
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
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

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl px-3 pb-24 pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-6">
        {children}
      </main>

      {/* Mobile Fixed 5-Item Thumb-Zone Bottom Bar (min 48x48px tap targets) */}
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

      <ToastStack />
    </div>
  );
}
