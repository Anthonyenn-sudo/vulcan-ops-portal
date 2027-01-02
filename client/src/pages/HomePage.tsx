import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle, GearSix, ShieldCheck } from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';
import { ENTITY_META, hasRole, ROLE_LABELS } from '../lib/utils';
import type { EntityCode } from '../types';

interface HealthStatus {
  database: {
    status: string;
    database?: string;
    latencyMs?: number;
    appliedMigrations?: string[];
  };
}

const MODULES = [
  { num: '00', name: 'Foundation, MySQL & CI/CD', desc: 'GitHub → Hostinger live deploy & auto-migrations', state: 'LIVE', to: '/' },
  { num: '01', name: 'Identity, Shell & Auth', desc: 'Google Workspace allowlist, PWA shell & Admin console', state: 'LIVE', to: '/admin' },
  { num: '02', name: '3-Quote Memos & Procurement', desc: 'Vendor quote uploads, CEO/Director sign-off & official PDF', state: 'LIVE', to: '/memos' },
  { num: '03', name: 'Leave Management', desc: 'Unified balance, overlaps, 2-step approval, PDF slip & Calendar sync', state: 'LIVE', to: '/leave' },
  { num: '04', name: 'Projects, Tasks & Digest', desc: 'Kanban, timeline, standalone quick tasks & 7:30 AM digest', state: 'NEXT', to: '/tasks' },
  { num: '05', name: 'Company Hub & Learning', desc: 'Shared Drive SOPs & Read-Acknowledge tracking', state: 'PLANNED', to: '/hub' },
];

export function HomePage() {
  const { user, entities, entityFilter, activeAccentHex } = useApp();
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const canAdmin = hasRole(user?.roles, 'SYS_ADMIN', 'SENIOR_MGMT', 'ADMIN');

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => {});
  }, []);

  const visibleEntities =
    entityFilter === 'ALL'
      ? entities
      : entities.filter((e) => e.code === entityFilter);

  return (
    <div className="space-y-8">
      {/* Masthead Greeting */}
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-300/80 pb-6">
        <div>
          <p className="font-[var(--font-mono)] text-[11px] uppercase tracking-[0.14em] text-stone-500">
            {entityFilter === 'ALL' ? 'All Assigned Companies' : `${entityFilter} Context`} · Module 01
          </p>
          <h1 className="mt-1.5 font-[var(--font-display)] text-2xl font-extrabold tracking-tight sm:text-3xl">
            Welcome, {user?.name.split(' ')[0]}
          </h1>
          <p className="mt-1 text-xs text-stone-500">{user?.primary_email}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user?.roles.map((r) => (
            <span
              key={r}
              className="rounded border border-stone-300 bg-white px-2.5 py-1 font-[var(--font-mono)] text-[10px] font-semibold uppercase tracking-wider text-stone-700"
            >
              {ROLE_LABELS[r]}
            </span>
          ))}
        </div>
      </section>

      {/* Live Infrastructure & Profile Strip */}
      <section className="grid gap-px overflow-hidden rounded-xl border border-stone-300/80 bg-stone-300/80 sm:grid-cols-3">
        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-[var(--font-mono)] text-[10px] uppercase tracking-[0.14em] text-stone-500">
              Identity
            </span>
            <ShieldCheck size={16} weight="fill" style={{ color: activeAccentHex }} />
          </div>
          <p className="mt-2 font-[var(--font-display)] text-lg font-bold">Verified</p>
          <p className="mt-0.5 font-[var(--font-mono)] text-[11px] text-stone-500">
            Google Workspace OAuth
          </p>
        </div>

        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-[var(--font-mono)] text-[10px] uppercase tracking-[0.14em] text-stone-500">
              Assigned Entities
            </span>
            <span className="font-[var(--font-mono)] text-[10px] text-stone-400">GROUP</span>
          </div>
          <p className="mt-2 font-[var(--font-display)] text-lg font-bold tabular-nums">
            {user?.entity_codes.length ?? 0} of 4
          </p>
          <p className="mt-0.5 font-[var(--font-mono)] text-[11px] text-stone-500">
            {user?.entity_codes.join(' · ') || '—'}
          </p>
        </div>

        <div className="bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="font-[var(--font-mono)] text-[10px] uppercase tracking-[0.14em] text-stone-500">
              Database
            </span>
            <CheckCircle
              size={16}
              weight="fill"
              className={health?.database.status === 'connected' ? 'text-[#0F766E]' : 'text-stone-300'}
            />
          </div>
          <p className="mt-2 font-[var(--font-display)] text-lg font-bold capitalize">
            {health?.database.status ?? 'Checking…'}
          </p>
          <p className="mt-0.5 font-[var(--font-mono)] text-[11px] text-stone-500 tabular-nums">
            {health?.database.latencyMs != null
              ? `${health.database.latencyMs}ms · ${health.database.appliedMigrations?.length ?? 0} migrations`
              : 'Live MySQL / MariaDB'}
          </p>
        </div>
      </section>

      {/* Admin Callout */}
      {canAdmin && (
        <Link
          to="/admin"
          className="group flex min-h-[68px] flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-300 bg-white px-5 py-4 transition hover:border-[#0B0F17]"
        >
          <div className="flex items-center gap-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0B0F17] text-white">
              <GearSix size={20} />
            </span>
            <div>
              <p className="font-[var(--font-display)] text-sm font-bold text-[#0B0F17]">
                Provision your team & manage domains
              </p>
              <p className="text-xs text-stone-500">
                Add staff emails, assign multiple companies & roles, and manage the Google Workspace domain allowlist.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 font-[var(--font-mono)] text-xs font-semibold text-[#0B0F17]">
            Open Admin <ArrowRight size={14} className="transition group-hover:translate-x-0.5" />
          </span>
        </Link>
      )}

      {/* Subsidiary Directory */}
      <section>
        <h2 className="font-[var(--font-mono)] text-[11px] font-semibold uppercase tracking-[0.14em] text-stone-500">
          Subsidiaries in View
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {visibleEntities.map((ent) => {
            const hex = ENTITY_META[ent.code as EntityCode]?.hex ?? ent.accent_hex;
            const logoMap: Record<string, string> = {
              VCH: '/logos/vulcan.webp',
              SCL: '/logos/saahene.webp',
              VNR: '/logos/vnr.png',
              ALP: '/logos/alp.webp',
            };
            return (
              <div
                key={ent.id}
                className="flex items-start gap-4 rounded-xl border border-stone-300/80 bg-white p-4"
              >
                <div
                  className="flex h-12 w-24 shrink-0 items-center justify-center rounded-lg border border-stone-200 bg-white px-2"
                  style={{ borderLeftWidth: '3px', borderLeftColor: hex }}
                >
                  <img
                    src={logoMap[ent.code] ?? '/logos/vulcan.webp'}
                    alt={ent.name}
                    className="max-h-7 w-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-[var(--font-display)] text-sm font-bold text-[#0B0F17] truncate">
                      {ent.name}
                    </p>
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-stone-500">{ent.scope_summary}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Module Build Sequence */}
      <section>
        <div className="flex items-baseline justify-between border-b border-stone-300/80 pb-2">
          <h2 className="font-[var(--font-mono)] text-[11px] font-semibold uppercase tracking-[0.14em] text-stone-500">
            Rollout Progress
          </h2>
          <span className="font-[var(--font-mono)] text-[10px] text-stone-400">Zero placeholder data</span>
        </div>
        <ol className="divide-y divide-stone-200">
          {MODULES.map((m) => (
            <li key={m.num}>
              <Link
                to={m.to}
                className="flex min-h-[58px] items-center justify-between gap-4 py-3 hover:bg-white/60 px-2 -mx-2 rounded-lg transition"
              >
                <div className="flex items-baseline gap-4 min-w-0">
                  <span className="font-[var(--font-mono)] text-xs font-semibold text-stone-400 tabular-nums">
                    {m.num}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0B0F17]">{m.name}</p>
                    <p className="truncate text-xs text-stone-500">{m.desc}</p>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded px-2 py-0.5 font-[var(--font-mono)] text-[10px] font-semibold uppercase tracking-wider ${
                    m.state === 'LIVE'
                      ? 'bg-[#0F766E]/10 text-[#0F766E]'
                      : m.state === 'NEXT'
                      ? 'bg-[#1E3A8A] text-white'
                      : 'border border-stone-300 text-stone-500'
                  }`}
                >
                  {m.state}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
