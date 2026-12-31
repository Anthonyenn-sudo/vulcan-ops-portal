import { useEffect, useState } from 'react';
import { Globe, Plus, UserPlus } from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { hasRole, ROLE_LABELS } from '../lib/utils';
import { ALL_ROLES, type AllowedDomain, type Role, type User } from '../types';

export function AdminPage() {
  const { user, entities, toast } = useApp();
  const [users, setUsers] = useState<User[]>([]);
  const [domains, setDomains] = useState<AllowedDomain[]>([]);
  const [loading, setLoading] = useState(true);

  // Add user form
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [jobTitle, setJobTitle] = useState('Team Member');
  const [aliasesText, setAliasesText] = useState('');
  const [entityIds, setEntityIds] = useState<number[]>([]);
  const [roles, setRoles] = useState<Role[]>(['STAFF']);
  const [savingUser, setSavingUser] = useState(false);

  // Add domain form
  const [newDomain, setNewDomain] = useState('');
  const [domainEntityId, setDomainEntityId] = useState('');

  const canManage = hasRole(user?.roles, 'SYS_ADMIN', 'SENIOR_MGMT');

  const reload = async () => {
    setLoading(true);
    try {
      const [uRes, dRes] = await Promise.all([
        api<{ users: User[] }>('/api/admin/users'),
        api<{ domains: AllowedDomain[] }>('/api/admin/domains'),
      ]);
      setUsers(uRes.users);
      setDomains(dRes.domains);
      if (entityIds.length === 0 && entities.length > 0) {
        setEntityIds(entities.map((e) => e.id));
      }
    } catch (err) {
      toast('Could not load admin data', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSavingUser(true);
    try {
      const aliases = aliasesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          primary_email: email.trim(),
          job_title: jobTitle.trim() || 'Team Member',
          aliases,
          entity_ids: entityIds.length ? entityIds : entities.map((e) => e.id),
          roles: roles.length ? roles : ['STAFF'],
        }),
      });
      toast('Team member added', `${email.trim()} can now sign in with Google.`);
      setName('');
      setEmail('');
      setJobTitle('Team Member');
      setAliasesText('');
      setRoles(['STAFF']);
      await reload();
    } catch (err) {
      toast('Could not add user', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setSavingUser(false);
    }
  };

  const toggleUserRole = async (target: User, role: Role) => {
    if (!canManage) return;
    const next = target.roles.includes(role)
      ? target.roles.filter((r) => r !== role)
      : [...target.roles, role];
    if (next.length === 0) return;
    try {
      await api(`/api/admin/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ roles: next }),
      });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, roles: next } : u)));
      toast('Roles updated', target.name);
    } catch (err) {
      toast('Update failed', err instanceof Error ? err.message : undefined, 'error');
    }
  };

  const toggleUserEntity = async (target: User, eid: number) => {
    if (!canManage) return;
    const next = target.entity_ids.includes(eid)
      ? target.entity_ids.filter((id) => id !== eid)
      : [...target.entity_ids, eid];
    if (next.length === 0) return;
    try {
      await api(`/api/admin/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ entity_ids: next }),
      });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, entity_ids: next } : u)));
      toast('Entities updated', target.name);
    } catch (err) {
      toast('Update failed', err instanceof Error ? err.message : undefined, 'error');
    }
  };

  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !newDomain.trim()) return;
    try {
      await api('/api/admin/domains', {
        method: 'POST',
        body: JSON.stringify({
          domain: newDomain.trim(),
          entity_id: domainEntityId ? Number(domainEntityId) : null,
        }),
      });
      setNewDomain('');
      setDomainEntityId('');
      toast('Domain added to allowlist');
      await reload();
    } catch (err) {
      toast('Could not add domain', err instanceof Error ? err.message : undefined, 'error');
    }
  };

  const toggleDomain = async (d: AllowedDomain) => {
    if (!canManage) return;
    try {
      await api(`/api/admin/domains/${d.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !d.active }),
      });
      setDomains((prev) => prev.map((x) => (x.id === d.id ? { ...x, active: !d.active } : x)));
      toast(d.active ? 'Domain disabled' : 'Domain enabled', `@${d.domain}`);
    } catch (err) {
      toast('Update failed', err instanceof Error ? err.message : undefined, 'error');
    }
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-stone-300/80 pb-5">
        <p className="font-[var(--font-mono)] text-[11px] uppercase tracking-[0.14em] text-stone-500">
          Module 01 · Administration
        </p>
        <h1 className="mt-1 font-[var(--font-display)] text-2xl font-extrabold tracking-tight sm:text-3xl">
          Team & Workspace Domains
        </h1>
        <p className="mt-1 text-xs text-stone-600">
          Control who can sign in via Google Workspace, assign multiple subsidiaries, and configure approval roles.
        </p>
      </div>

      {/* Add Team Member Form */}
      {canManage && (
        <section className="rounded-xl border border-stone-300 bg-white p-5 sm:p-6">
          <div className="flex items-center gap-2 border-b border-stone-200 pb-3">
            <UserPlus size={18} weight="duotone" className="text-[#0B0F17]" />
            <h2 className="font-[var(--font-display)] text-sm font-bold">Provision Team Member</h2>
          </div>

          <form onSubmit={handleAddUser} className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block font-[var(--font-mono)] text-[10px] uppercase tracking-wider text-stone-500">
                  Full Name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Ama Osei"
                  className="min-h-[44px] w-full rounded-lg border border-stone-300 px-3 text-sm outline-none focus:border-[#0B0F17]"
                />
              </div>
              <div>
                <label className="mb-1 block font-[var(--font-mono)] text-[10px] uppercase tracking-wider text-stone-500">
                  Primary Workspace Email
                </label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@vulcan.com.gh"
                  className="min-h-[44px] w-full rounded-lg border border-stone-300 px-3 text-sm outline-none focus:border-[#0B0F17]"
                />
              </div>
              <div>
                <label className="mb-1 block font-[var(--font-mono)] text-[10px] uppercase tracking-wider text-stone-500">
                  Job Title
                </label>
                <input
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="Director"
                  className="min-h-[44px] w-full rounded-lg border border-stone-300 px-3 text-sm outline-none focus:border-[#0B0F17]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block font-[var(--font-mono)] text-[10px] uppercase tracking-wider text-stone-500">
                Secondary Domain Aliases (optional, comma-separated)
              </label>
              <input
                value={aliasesText}
                onChange={(e) => setAliasesText(e.target.value)}
                placeholder="name@vnrltd.com, name@saahene.com"
                className="min-h-[44px] w-full rounded-lg border border-stone-300 px-3 text-xs outline-none focus:border-[#0B0F17]"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-2 font-[var(--font-mono)] text-[10px] uppercase tracking-wider text-stone-500">
                  Assigned Companies
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {entities.map((ent) => {
                    const active = entityIds.includes(ent.id);
                    return (
                      <button
                        key={ent.id}
                        type="button"
                        onClick={() =>
                          setEntityIds((prev) =>
                            prev.includes(ent.id) ? prev.filter((id) => id !== ent.id) : [...prev, ent.id]
                          )
                        }
                        className={`min-h-[36px] rounded-md px-3 font-[var(--font-mono)] text-xs font-semibold transition ${
                          active ? 'text-white' : 'border border-stone-300 bg-white text-stone-500'
                        }`}
                        style={active ? { backgroundColor: ent.accent_hex } : undefined}
                      >
                        {ent.code}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-2 font-[var(--font-mono)] text-[10px] uppercase tracking-wider text-stone-500">
                  Roles
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_ROLES.map((r) => {
                    const active = roles.includes(r);
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() =>
                          setRoles((prev) =>
                            prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]
                          )
                        }
                        className={`min-h-[36px] rounded-md px-2.5 text-[11px] font-semibold transition ${
                          active
                            ? 'bg-[#0B0F17] text-white'
                            : 'border border-stone-300 bg-white text-stone-600'
                        }`}
                      >
                        {ROLE_LABELS[r]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingUser}
                className="min-h-[44px] rounded-lg bg-[#0B0F17] px-5 text-xs font-semibold text-white transition hover:bg-stone-800 disabled:opacity-50"
              >
                {savingUser ? 'Adding…' : 'Add Team Member'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Existing Users Matrix */}
      <section className="overflow-hidden rounded-xl border border-stone-300 bg-white">
        <div className="border-b border-stone-200 px-5 py-3.5">
          <h2 className="font-[var(--font-display)] text-sm font-bold">
            Provisioned Users ({users.length})
          </h2>
        </div>
        {loading ? (
          <p className="p-6 text-xs text-stone-500">Loading users…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="border-b border-stone-200 bg-[#F6F5F2] font-[var(--font-mono)] text-[10px] uppercase tracking-wider text-stone-500">
                <tr>
                  <th className="px-5 py-3">User</th>
                  <th className="px-3 py-3">Entities</th>
                  <th className="px-5 py-3">Roles</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-[#0B0F17]">{u.name}</p>
                      <p className="font-[var(--font-mono)] text-[11px] text-stone-500">{u.primary_email}</p>
                      {u.aliases.length > 0 && (
                        <p className="mt-0.5 text-[10px] text-stone-400">
                          Aliases: {u.aliases.join(', ')}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3.5">
                      <div className="flex flex-wrap gap-1.5">
                        {entities.map((ent) => {
                          const active = u.entity_ids.includes(ent.id);
                          return (
                            <button
                              key={ent.id}
                              type="button"
                              disabled={!canManage}
                              onClick={() => toggleUserEntity(u, ent.id)}
                              className={`rounded px-2 py-1 font-[var(--font-mono)] text-[10px] font-bold transition ${
                                active ? 'text-white' : 'border border-stone-200 text-stone-400 hover:bg-stone-100'
                              }`}
                              style={active ? { backgroundColor: ent.accent_hex } : undefined}
                            >
                              {ent.code}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap gap-1.5">
                        {ALL_ROLES.map((r) => {
                          const active = u.roles.includes(r);
                          return (
                            <button
                              key={r}
                              type="button"
                              disabled={!canManage}
                              onClick={() => toggleUserRole(u, r)}
                              className={`rounded px-2.5 py-1 text-[10px] font-semibold transition ${
                                active
                                  ? 'bg-[#0B0F17] text-white'
                                  : 'border border-stone-200 text-stone-500 hover:bg-stone-100'
                              }`}
                            >
                              {ROLE_LABELS[r]}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Allowed Domains Allowlist */}
      <section className="rounded-xl border border-stone-300 bg-white p-5 sm:p-6">
        <div className="flex items-center gap-2 border-b border-stone-200 pb-3">
          <Globe size={18} weight="duotone" className="text-[#1E3A8A]" />
          <h2 className="font-[var(--font-display)] text-sm font-bold">
            Google Workspace Domain Allowlist
          </h2>
        </div>

        <div className="mt-4 divide-y divide-stone-100">
          {domains.map((d) => (
            <div key={d.id} className="flex min-h-[48px] items-center justify-between gap-3 py-2">
              <div className="flex items-center gap-2.5">
                <span className="font-[var(--font-mono)] text-xs font-semibold text-[#0B0F17]">
                  @{d.domain}
                </span>
                {d.entity_code && (
                  <span className="rounded bg-stone-100 px-1.5 py-0.5 font-[var(--font-mono)] text-[10px] text-stone-600">
                    {d.entity_code}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={!canManage}
                onClick={() => toggleDomain(d)}
                className={`min-h-[32px] rounded-md px-2.5 font-[var(--font-mono)] text-[10px] font-semibold uppercase tracking-wider ${
                  d.active
                    ? 'bg-[#0F766E]/10 text-[#0F766E]'
                    : 'bg-stone-100 text-stone-500'
                }`}
              >
                {d.active ? 'Active' : 'Disabled'}
              </button>
            </div>
          ))}
        </div>

        {canManage && (
          <form onSubmit={handleAddDomain} className="mt-4 flex flex-wrap gap-2 border-t border-stone-200 pt-4">
            <input
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
              placeholder="newdomain.com"
              className="min-h-[42px] flex-1 rounded-lg border border-stone-300 px-3 text-xs outline-none focus:border-[#0B0F17]"
            />
            <select
              value={domainEntityId}
              onChange={(e) => setDomainEntityId(e.target.value)}
              className="min-h-[42px] rounded-lg border border-stone-300 bg-white px-3 text-xs"
            >
              <option value="">All Entities</option>
              {entities.map((e) => (
                <option key={e.id} value={String(e.id)}>
                  {e.code}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#0B0F17] px-4 text-xs font-semibold text-white"
            >
              <Plus size={14} weight="bold" /> Add Domain
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
