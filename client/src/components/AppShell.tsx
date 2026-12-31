import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  Books,
  CalendarBlank,
  CheckSquareOffset,
  GearSix,
  House,
  Receipt,
  SidebarSimple,
  SignOut,
} from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';
import { cn, ENTITY_META, getInitials, hasRole, ROLE_LABELS } from '../lib/utils';
import type { EntityFilter } from '../types';
import { BrandMark } from './BrandMark';
import { ToastStack } from './Toasts';

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/memos', label: 'Memos', icon: Receipt, mod: '02' },
  { to: '/leave', label: 'Leave', icon: CalendarBlank, mod: '03' },
  { to: '/tasks', label: 'Tasks', icon: CheckSquareOffset, mod: '04' },
  { to: '/hub', label: 'Hub', icon: Books, mod: '05' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout, entityFilter, setEntityFilter, activeAccentHex } = useApp();
  const [collapsed, setCollapsed] = useState(false);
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
    <div className="min-h-screen bg-[#F6F5F2] text-[#0B0F17]">
      {/* Desktop Collapsible Left Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-stone-300/80 bg-white transition-[width] duration-200 lg:flex',
          collapsed ? 'w-[76px]' : 'w-64'
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-stone-200 px-4">
          <div className="flex items-center gap-3 overflow-hidden">
            <BrandMark accentHex={activeAccentHex} size="sm" />
            {!collapsed && (
              <div className="min-w-0">
                <p className="font-[var(--font-display)] text-sm font-extrabold tracking-tight truncate">
                  Vulcan Group
                </p>
                <p className="font-[var(--font-mono)] text-[10px] uppercase tracking-[0.12em] text-stone-500 truncate">
                  Ops Portal
                </p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-stone-400 hover:bg-stone-100 hover:text-stone-800"
            aria-label="Toggle sidebar"
          >
            <SidebarSimple size={17} />
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 p-3">
          {!collapsed && (
            <p className="px-2.5 pb-2 pt-1 font-[var(--font-mono)] text-[10px] uppercase tracking-[0.14em] text-stone-400">
              Modules
            </p>
          )}
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.end ? location.pathname === '/' : location.pathname.startsWith(item.to);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={cn(
                  'relative flex h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                  active ? 'text-[#0B0F17] font-semibold' : 'text-stone-600 hover:bg-stone-100 hover:text-[#0B0F17]'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="desktop-nav-active"
                    transition={{ type: 'spring', stiffness: 340, damping: 28 }}
                    className="absolute inset-0 rounded-lg border border-stone-200 bg-[#F6F5F2]"
                  />
                )}
                <Icon
                  size={19}
                  weight={active ? 'fill' : 'regular'}
                  className="relative z-10 shrink-0"
                  style={active ? { color: activeAccentHex } : undefined}
                />
                {!collapsed && (
                  <>
                    <span className="relative z-10 flex-1">{item.label}</span>
                    {item.mod && (
                      <span className="relative z-10 font-[var(--font-mono)] text-[10px] text-stone-400">
                        {item.mod}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            );
          })}

          {canAdmin && (
            <div className="pt-4">
              {!collapsed && (
                <p className="px-2.5 pb-2 font-[var(--font-mono)] text-[10px] uppercase tracking-[0.14em] text-stone-400">
                  Workspace
                </p>
              )}
              <NavLink
                to="/admin"
                className={cn(
                  'relative flex h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                  location.pathname.startsWith('/admin')
                    ? 'text-[#0B0F17] font-semibold'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-[#0B0F17]'
                )}
              >
                {location.pathname.startsWith('/admin') && (
                  <motion.span
                    layoutId="desktop-nav-active"
                    transition={{ type: 'spring', stiffness: 340, damping: 28 }}
                    className="absolute inset-0 rounded-lg border border-stone-200 bg-[#F6F5F2]"
                  />
                )}
                <GearSix
                  size={19}
                  weight={location.pathname.startsWith('/admin') ? 'fill' : 'regular'}
                  className="relative z-10 shrink-0"
                  style={location.pathname.startsWith('/admin') ? { color: activeAccentHex } : undefined}
                />
                {!collapsed && <span className="relative z-10">Admin & Domains</span>}
              </NavLink>
            </div>
          )}
        </nav>

        {/* User Footer */}
        {user && (
          <div className="border-t border-stone-200 p-3">
            <div className={cn('flex items-center gap-2.5 rounded-lg p-2', collapsed && 'justify-center')}>
              {user.avatar_url ? (
                <img
                  src={user.avatar_url}
                  alt={user.name}
                  className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-stone-200"
                />
              ) : (
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-[var(--font-display)] text-xs font-bold text-white"
                  style={{ backgroundColor: activeAccentHex }}
                >
                  {getInitials(user.name)}
                </span>
              )}
              {!collapsed && (
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-[#0B0F17]">{user.name}</p>
                  <p className="truncate font-[var(--font-mono)] text-[10px] text-stone-500">
                    {user.roles.filter((r) => r !== 'STAFF').map((r) => ROLE_LABELS[r]).join(' · ') || 'Staff'}
                  </p>
                </div>
              )}
              {!collapsed && (
                <button
                  type="button"
                  onClick={logout}
                  title="Sign out"
                  className="flex h-8 w-8 items-center justify-center rounded-md text-stone-400 hover:bg-stone-100 hover:text-[#BE123C]"
                >
                  <SignOut size={16} />
                </button>
              )}
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Wrapper */}
      <div className={cn('flex min-h-screen flex-col transition-[padding] duration-200', collapsed ? 'lg:pl-[76px]' : 'lg:pl-64')}>
        {/* Top Bar with Entity Context Switcher */}
        <header className="sticky top-0 z-20 border-b border-stone-300/80 bg-[#F6F5F2]/92 backdrop-blur-md safe-top">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 md:h-16 md:px-8">
            {/* Mobile Brand */}
            <div className="flex items-center gap-2 lg:hidden">
              <BrandMark accentHex={activeAccentHex} size="sm" />
            </div>

            {/* Entity Context Switcher */}
            <div className="flex flex-1 items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-stone-300/80 bg-white p-1 lg:flex-none">
              {switcherOptions.map((opt) => {
                const active = entityFilter === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => setEntityFilter(opt.code)}
                    className={cn(
                      'relative flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap',
                      active ? 'text-white' : 'text-stone-600 hover:text-[#0B0F17]'
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="entity-switcher-pill"
                        transition={{ type: 'spring', stiffness: 340, damping: 28 }}
                        className="absolute inset-0 rounded-md"
                        style={{ backgroundColor: opt.hex }}
                      />
                    )}
                    <span
                      className="relative z-10 h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: active ? '#FFFFFF' : opt.hex }}
                    />
                    <span className="relative z-10 font-[var(--font-mono)] tracking-tight">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Mobile Admin & Sign Out */}
            <div className="flex items-center gap-1 shrink-0 lg:hidden">
              {canAdmin && (
                <button
                  type="button"
                  onClick={() => navigate('/admin')}
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-stone-700 hover:bg-stone-200/70"
                  aria-label="Admin & Domains"
                >
                  <GearSix size={20} />
                </button>
              )}
              <button
                type="button"
                onClick={logout}
                className="flex h-11 w-11 items-center justify-center rounded-lg text-stone-600 hover:bg-stone-200/70"
                aria-label="Sign out"
              >
                <SignOut size={20} />
              </button>
            </div>
          </div>
        </header>

        {/* Active Accent Rule Strip */}
        <div
          className="h-[2px] w-full transition-colors duration-300"
          style={{ backgroundColor: entityFilter === 'ALL' ? 'transparent' : activeAccentHex }}
        />

        {/* Body */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 md:px-8 md:pb-12 md:pt-8">
          {children}
        </main>
      </div>

      {/* Mobile Fixed 5-Item Thumb-Zone Bottom Bar (min 48x48px tap targets) */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-300/90 bg-white/96 backdrop-blur-md safe-bottom lg:hidden">
        <div className="grid grid-cols-5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.end ? location.pathname === '/' : location.pathname.startsWith(item.to);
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
                    className="absolute top-0 h-[2px] w-10"
                    style={{ backgroundColor: activeAccentHex }}
                  />
                )}
                <Icon
                  size={21}
                  weight={active ? 'fill' : 'regular'}
                  style={{ color: active ? activeAccentHex : '#78716C' }}
                />
                <span className={active ? 'font-semibold text-[#0B0F17]' : 'text-stone-500'}>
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
