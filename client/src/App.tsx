import { useCallback, useEffect, useState } from 'react';

interface DbHealth {
  status: 'connected' | 'unconfigured' | 'error';
  host?: string;
  database?: string;
  serverVersion?: string;
  latencyMs?: number;
  appliedMigrations?: string[];
  error?: string;
}

interface HealthResponse {
  ok: boolean;
  service: string;
  module: string;
  version: string;
  env: string;
  nodeVersion: string;
  uptimeSeconds: number;
  timestamp: string;
  database: DbHealth;
}

interface EntityRow {
  id: number;
  code: string;
  name: string;
  accent_hex: string;
  scope_summary: string;
}

const DEFAULT_ENTITIES = [
  { code: 'VCH', name: 'Vulcan Companies / Holdings', hex: '#1E3A8A' },
  { code: 'SCL', name: 'Saahene Company Ltd', hex: '#B45309' },
  { code: 'VNR', name: 'VNR Ltd', hex: '#0F766E' },
  { code: 'ALP', name: 'American Legacy Paints', hex: '#BE123C' },
];

const ROADMAP = [
  { num: '00', name: 'Foundation & Live Pipeline', desc: 'GitHub repo, CI workflow, Hostinger MySQL 8 & live health check', state: 'active' },
  { num: '01', name: 'Identity, Shell & Auth', desc: 'Vulcan design system, mobile PWA shell, Google OAuth & roles', state: 'next' },
  { num: '02', name: '3-Quote Memos & Procurement', desc: 'Camera quote uploads, Exec sign-off, GM lock, official PDF & Finance', state: 'planned' },
  { num: '03', name: 'Leave Management', desc: 'Unified balance, overlap view, 2-step Admin → Exec & Calendar sync', state: 'planned' },
  { num: '04', name: 'Projects, Tasks & Digest', desc: 'Kanban, timeline, standalone quick tasks & 7:30 AM GMT digest', state: 'planned' },
  { num: '05', name: 'Company Hub & Learning', desc: 'Shared Drive SOP libraries & Read-Acknowledge compliance', state: 'planned' },
];

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [entities, setEntities] = useState<EntityRow[] | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);

  const check = useCallback(async () => {
    setChecking(true);
    setApiError(null);
    try {
      const res = await fetch('/api/health');
      const data = (await res.json()) as HealthResponse;
      setHealth(data);

      if (data.database.status === 'connected') {
        const er = await fetch('/api/entities');
        if (er.ok) {
          const ed = (await er.json()) as { entities: EntityRow[] };
          setEntities(ed.entities);
        }
      } else {
        setEntities(null);
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to reach API');
      setHealth(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  const dbStatus = health?.database.status;
  const dbDotColor =
    dbStatus === 'connected'
      ? '#0F766E'
      : dbStatus === 'unconfigured'
      ? '#B45309'
      : '#BE123C';

  return (
    <div className="min-h-screen px-5 py-10 sm:px-8 sm:py-14">
      <div className="mx-auto max-w-4xl">
        {/* Top Masthead */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-300/80 pb-6">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#0B0F17] font-[var(--font-display)] text-lg font-extrabold tracking-tight text-[#F6F5F2]">
              V
            </div>
            <div>
              <p className="font-[var(--font-display)] text-lg font-extrabold tracking-tight leading-tight">
                Vulcan Group
              </p>
              <p className="font-[var(--font-mono)] text-[11px] uppercase tracking-[0.14em] text-stone-500">
                Unified Operations Portal · Module 00
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5" aria-label="Subsidiaries">
              {DEFAULT_ENTITIES.map((e) => (
                <span
                  key={e.code}
                  title={e.name}
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: e.hex }}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={check}
              disabled={checking}
              className="min-h-[38px] rounded-md border border-stone-300 bg-white px-3.5 text-xs font-semibold text-stone-800 transition hover:bg-stone-100 disabled:opacity-50"
            >
              {checking ? 'Checking…' : 'Recheck Live Status'}
            </button>
          </div>
        </header>

        {/* System Status Grid */}
        <section className="mt-8">
          <h1 className="font-[var(--font-display)] text-3xl font-extrabold tracking-tight sm:text-4xl">
            Live foundation check.
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-stone-600">
            This minimal shell verifies the GitHub → Hostinger deployment pipeline and MySQL 8 connection before we craft Module 01.
          </p>

          <div className="mt-6 grid gap-px overflow-hidden rounded-xl border border-stone-300/80 bg-stone-300/80 sm:grid-cols-3">
            {/* API Card */}
            <div className="bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="font-[var(--font-mono)] text-[11px] uppercase tracking-wider text-stone-500">
                  API Server
                </span>
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: apiError ? '#BE123C' : health ? '#0F766E' : '#A8A29E' }}
                />
              </div>
              <p className="mt-3 font-[var(--font-display)] text-xl font-bold">
                {apiError ? 'Unreachable' : health ? 'Online' : 'Checking…'}
              </p>
              <p className="mt-1 font-[var(--font-mono)] text-xs text-stone-500 tabular-nums">
                {apiError
                  ? apiError
                  : health
                  ? `Node ${health.nodeVersion} · ${health.env}`
                  : 'Calling /api/health'}
              </p>
            </div>

            {/* MySQL Card */}
            <div className="bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="font-[var(--font-mono)] text-[11px] uppercase tracking-wider text-stone-500">
                  MySQL 8 Database
                </span>
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: health ? dbDotColor : '#A8A29E' }} />
              </div>
              <p className="mt-3 font-[var(--font-display)] text-xl font-bold capitalize">
                {health ? health.database.status : 'Checking…'}
              </p>
              <p className="mt-1 font-[var(--font-mono)] text-xs text-stone-500 tabular-nums break-words">
                {health?.database.status === 'connected'
                  ? `${health.database.database} · ${health.database.latencyMs}ms · v${health.database.serverVersion}`
                  : health?.database.error ?? 'Waiting for credentials'}
              </p>
            </div>

            {/* Migrations Card */}
            <div className="bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="font-[var(--font-mono)] text-[11px] uppercase tracking-wider text-stone-500">
                  Migrations
                </span>
                <span className="font-[var(--font-mono)] text-[11px] text-stone-400">SQL</span>
              </div>
              <p className="mt-3 font-[var(--font-display)] text-xl font-bold tabular-nums">
                {health?.database.appliedMigrations?.length ?? 0} applied
              </p>
              <p className="mt-1 font-[var(--font-mono)] text-xs text-stone-500 truncate">
                {health?.database.appliedMigrations?.length
                  ? health.database.appliedMigrations.join(', ')
                  : 'Run npm run db:migrate'}
              </p>
            </div>
          </div>

          {/* Entities verified from live MySQL */}
          {entities && entities.length > 0 && (
            <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
              {entities.map((ent) => (
                <div
                  key={ent.id}
                  className="flex items-center gap-3 rounded-lg border border-stone-200 bg-white px-4 py-3"
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded font-[var(--font-mono)] text-[11px] font-semibold text-white"
                    style={{ backgroundColor: ent.accent_hex }}
                  >
                    {ent.code}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{ent.name}</p>
                    <p className="truncate text-xs text-stone-500">{ent.scope_summary}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Build Sequence Roadmap */}
        <section className="mt-12">
          <div className="flex items-baseline justify-between border-b border-stone-300/80 pb-2.5">
            <h2 className="font-[var(--font-display)] text-sm font-bold uppercase tracking-wider text-stone-700">
              Module-by-Module Sequence
            </h2>
            <span className="font-[var(--font-mono)] text-[11px] text-stone-500">One shipped at a time</span>
          </div>
          <ol className="divide-y divide-stone-200/90">
            {ROADMAP.map((m) => (
              <li key={m.num} className="flex flex-wrap items-baseline justify-between gap-2 py-3.5">
                <div className="flex items-baseline gap-4 min-w-0">
                  <span
                    className={`font-[var(--font-mono)] text-xs font-semibold tabular-nums ${
                      m.state === 'active' ? 'text-[#1E3A8A]' : 'text-stone-400'
                    }`}
                  >
                    {m.num}
                  </span>
                  <div className="min-w-0">
                    <p className={`text-sm font-semibold ${m.state === 'active' ? 'text-[#0B0F17]' : 'text-stone-700'}`}>
                      {m.name}
                    </p>
                    <p className="text-xs text-stone-500">{m.desc}</p>
                  </div>
                </div>
                <span
                  className={`font-[var(--font-mono)] text-[10px] uppercase tracking-wider px-2 py-0.5 rounded ${
                    m.state === 'active'
                      ? 'bg-[#1E3A8A] text-white'
                      : m.state === 'next'
                      ? 'border border-stone-300 text-stone-700'
                      : 'text-stone-400'
                  }`}
                >
                  {m.state}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <footer className="mt-12 border-t border-stone-200 pt-5 font-[var(--font-mono)] text-[11px] text-stone-500 flex flex-wrap justify-between gap-2">
          <span>Vulcan Group · Ghana</span>
          <span className="tabular-nums">
            {health ? `Last checked ${new Date(health.timestamp).toLocaleTimeString()}` : 'Offline'}
          </span>
        </footer>
      </div>
    </div>
  );
}
