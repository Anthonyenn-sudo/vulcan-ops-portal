import { useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  Check,
  Copy,
  EnvelopeSimple,
  FolderOpen,
  Globe,
  Plus,
  Prohibit,
  UserPlus,
  WhatsappLogo,
} from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { formatShortDate, hasRole, ROLE_LABELS } from '../lib/utils';
import { ALL_ROLES, type AllowedDomain, type Role, type User } from '../types';

interface PendingShare {
  name: string;
  email: string;
  inviteUrl: string;
  expiresAt: string;
}

interface EmailStatus {
  configured: boolean;
  host: string | null;
  port: number;
  user: string | null;
  from: string;
  cronProtected: boolean;
  recentLogs: {
    id: number;
    module: string;
    reminder_type: string;
    recipient_email: string;
    subject: string;
    status: string;
    error_message: string | null;
    created_at: string;
  }[];
}

interface DriveStatus {
  configured: boolean;
  serviceAccountEmail: string | null;
  rootFolderId: string | null;
}

export function AdminPage() {
  const { user, entities, toast } = useApp();
  const [users, setUsers] = useState<User[]>([]);
  const [domains, setDomains] = useState<AllowedDomain[]>([]);
  const [emailStatus, setEmailStatus] = useState<EmailStatus | null>(null);
  const [driveStatus, setDriveStatus] = useState<DriveStatus | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [shareCard, setShareCard] = useState<PendingShare | null>(null);
  const [copied, setCopied] = useState(false);

  // Invite user form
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
      const [uRes, dRes, eRes, drvRes] = await Promise.all([
        api<{ users: User[] }>('/api/admin/users'),
        api<{ domains: AllowedDomain[] }>('/api/admin/domains'),
        api<EmailStatus>('/api/email/status').catch(() => null),
        api<DriveStatus>('/api/drive/status').catch(() => null),
      ]);
      setUsers(uRes.users);
      setDomains(dRes.domains);
      if (eRes) setEmailStatus(eRes);
      if (drvRes) setDriveStatus(drvRes);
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

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast('Invite link copied', 'Send it via Email or WhatsApp.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('Copy failed', url, 'info');
    }
  };

  const handleInviteUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSavingUser(true);
    try {
      const aliases = aliasesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api<{
        user: User;
        inviteUrl: string;
        expiresAt: string;
        emailSent?: boolean;
      }>('/api/admin/users', {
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
      setShareCard({
        name: name.trim(),
        email: email.trim(),
        inviteUrl: res.inviteUrl,
        expiresAt: res.expiresAt,
      });
      toast(
        res.emailSent ? 'Invite emailed automatically' : 'Invite created',
        res.emailSent
          ? `Sent activation link to ${email.trim()}.`
          : `Share the single-use link with ${name.trim()}.`
      );
      setName('');
      setEmail('');
      setJobTitle('Team Member');
      setAliasesText('');
      setRoles(['STAFF']);
      await reload();
    } catch (err) {
      toast('Could not create invite', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setSavingUser(false);
    }
  };

  const handleResendInvite = async (target: User) => {
    try {
      const res = await api<{
        inviteUrl: string;
        expiresAt: string;
        name: string;
        primary_email: string;
        emailSent?: boolean;
      }>(`/api/admin/users/${target.id}/resend-invite`, { method: 'POST' });
      setShareCard({
        name: res.name,
        email: res.primary_email,
        inviteUrl: res.inviteUrl,
        expiresAt: res.expiresAt,
      });
      toast(
        res.emailSent ? 'Activation link emailed' : 'Fresh invite link generated',
        res.emailSent ? `Sent to ${res.primary_email}.` : 'Expires in 7 days.'
      );
      await reload();
    } catch (err) {
      toast('Could not resend invite', err instanceof Error ? err.message : undefined, 'error');
    }
  };

  const handleRevoke = async (target: User) => {
    try {
      await api(`/api/admin/users/${target.id}/revoke-invite`, { method: 'POST' });
      toast('Access revoked', target.name);
      await reload();
    } catch (err) {
      toast('Could not revoke', err instanceof Error ? err.message : undefined, 'error');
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

  const sendTestEmail = async () => {
    setEmailBusy(true);
    try {
      const res = await api<{ to: string }>('/api/email/test', { method: 'POST', body: JSON.stringify({}) });
      toast('Test email sent', `Delivered to ${res.to}`);
      await reload();
    } catch (err) {
      toast('Test email failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setEmailBusy(false);
    }
  };

  const runManualSweep = async () => {
    setEmailBusy(true);
    try {
      const res = await api<{ checked: number; sent: number }>('/api/email/sweep', { method: 'POST' });
      toast('SLA sweep completed', `Checked ${res.checked} item(s), sent ${res.sent} email(s).`);
      await reload();
    } catch (err) {
      toast('SLA sweep failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setEmailBusy(false);
    }
  };

  const testDrive = async () => {
    setDriveBusy(true);
    try {
      const res = await api<{ ok: boolean; folderName?: string; webViewLink?: string }>(
        '/api/drive/test',
        { method: 'POST' }
      );
      toast('Google Drive connected!', `Root folder: ${res.folderName || 'Finance Memos'}`);
    } catch (err) {
      toast('Drive connection failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setDriveBusy(false);
    }
  };

  const runManualDigest = async () => {
    setEmailBusy(true);
    try {
      const res = await api<{ usersEmailed: number; totalOpenItems: number }>('/api/email/digest', { method: 'POST' });
      toast('Morning digest sent', `Emailed ${res.usersEmailed} user(s) about ${res.totalOpenItems} item(s).`);
      await reload();
    } catch (err) {
      toast('Digest failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setEmailBusy(false);
    }
  };

  const emailHref = (s: PendingShare) =>
    `mailto:${encodeURIComponent(s.email)}?subject=${encodeURIComponent(
      'You are invited to the Vulcan Group Operations Portal'
    )}&body=${encodeURIComponent(
      `Hi ${s.name},\n\nYou have been invited to join the Vulcan Group Unified Operations Portal.\n\nOpen this single-use link to accept and sign in with ${s.email}:\n${s.inviteUrl}\n\nThis link expires in 7 days.`
    )}`;

  const whatsappHref = (s: PendingShare) =>
    `https://wa.me/?text=${encodeURIComponent(
      `Hi ${s.name}, you've been invited to the Vulcan Group Operations Portal. Accept your invite using your ${s.email} Google account here: ${s.inviteUrl}`
    )}`;

  return (
    <div className="space-y-6">
      <div className="border-b border-stone-300/80 pb-5">
        <p className="font-[var(--font-mono)] text-[11px] uppercase tracking-[0.14em] text-stone-500">
          Invite-Only Access · Administration
        </p>
        <h1 className="mt-1 font-[var(--font-display)] text-2xl font-extrabold tracking-tight sm:text-3xl">
          Team Invites & Workspace Domains
        </h1>
        <p className="mt-1 text-xs text-stone-600">
          1 human = 1 account. Users must accept a single-use invite link with their assigned corporate Google email before accessing the portal.
        </p>
      </div>

      {/* Shareable Invite Link Banner */}
      {shareCard && (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50/90 p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-[#065F46]">
                Invite Ready · Expires {formatShortDate(shareCard.expiresAt)}
              </p>
              <p className="mt-1 font-[var(--font-display)] text-sm font-bold text-slate-900">
                Send this single-use link to {shareCard.name} ({shareCard.email})
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShareCard(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              Dismiss
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              readOnly
              value={shareCard.inviteUrl}
              className="min-h-[42px] flex-1 min-w-[220px] rounded-xl border border-emerald-200 bg-white px-3 font-[var(--font-mono)] text-xs text-slate-700"
            />
            <button
              type="button"
              onClick={() => copyLink(shareCard.inviteUrl)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#064E3B] px-4 text-xs font-semibold text-white hover:bg-[#053d2b]"
            >
              {copied ? <Check size={14} weight="bold" /> : <Copy size={14} weight="bold" />}
              {copied ? 'Copied' : 'Copy Link'}
            </button>
            <a
              href={emailHref(shareCard)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 text-xs font-semibold text-[#064E3B] hover:bg-emerald-100/60"
            >
              <EnvelopeSimple size={15} weight="bold" /> Email
            </a>
            <a
              href={whatsappHref(shareCard)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 text-xs font-semibold text-[#064E3B] hover:bg-emerald-100/60"
            >
              <WhatsappLogo size={16} weight="fill" /> WhatsApp
            </a>
          </div>
        </div>
      )}

      {/* Invite Team Member Form */}
      {canManage && (
        <section className="rounded-2xl border border-stone-300 bg-white p-5 sm:p-6">
          <div className="flex items-center gap-2 border-b border-stone-200 pb-3">
            <UserPlus size={18} weight="duotone" className="text-[#0B0F17]" />
            <h2 className="font-[var(--font-display)] text-sm font-bold">Invite Team Member</h2>
          </div>

          <form onSubmit={handleInviteUser} className="mt-4 space-y-4">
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
                Secondary Domain Aliases (optional — prevents duplicate accounts)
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
                className="min-h-[44px] rounded-full bg-[#064E3B] px-6 text-xs font-semibold text-white transition hover:bg-[#053d2b] disabled:opacity-50"
              >
                {savingUser ? 'Creating invite…' : 'Create Invite Link'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Existing Users & Pending Invites */}
      <section className="overflow-hidden rounded-2xl border border-stone-300 bg-white">
        <div className="border-b border-stone-200 px-5 py-3.5">
          <h2 className="font-[var(--font-display)] text-sm font-bold">
            Users & Pending Invites ({users.length})
          </h2>
        </div>
        {loading ? (
          <p className="p-6 text-xs text-stone-500">Loading users…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-stone-200 bg-[#F6F5F2] font-[var(--font-mono)] text-[10px] uppercase tracking-wider text-stone-500">
                <tr>
                  <th className="px-5 py-3">User & Status</th>
                  <th className="px-3 py-3">Entities</th>
                  <th className="px-3 py-3">Roles</th>
                  <th className="px-5 py-3 text-right">Invite Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {users.map((u) => {
                  const status = u.status ?? (u.active ? 'ACTIVE' : 'DISABLED');
                  return (
                    <tr key={u.id}>
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-[#0B0F17]">{u.name}</p>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                              status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                                : status === 'INVITED'
                                ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                                : 'bg-stone-100 text-stone-500 ring-1 ring-stone-200'
                            }`}
                          >
                            {status === 'INVITED' ? 'Pending Invite' : status}
                          </span>
                        </div>
                        <p className="font-[var(--font-mono)] text-[11px] text-stone-500">
                          {u.primary_email}
                        </p>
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
                                  active
                                    ? 'text-white'
                                    : 'border border-stone-200 text-stone-400 hover:bg-stone-100'
                                }`}
                                style={active ? { backgroundColor: ent.accent_hex } : undefined}
                              >
                                {ent.code}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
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
                      <td className="px-5 py-3.5 text-right">
                        {canManage && status === 'INVITED' && (
                          <div className="inline-flex items-center gap-1.5">
                            {u.invite_url && (
                              <button
                                type="button"
                                onClick={() => copyLink(u.invite_url!)}
                                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 hover:bg-stone-100"
                              >
                                <Copy size={12} /> Copy
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleResendInvite(u)}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-[11px] font-semibold text-[#064E3B] hover:bg-emerald-50"
                            >
                              <ArrowsClockwise size={12} /> Resend
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevoke(u)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              <Prohibit size={12} /> Revoke
                            </button>
                          </div>
                        )}
                        {canManage && status === 'DISABLED' && (
                          <button
                            type="button"
                            onClick={() => handleResendInvite(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-[11px] font-semibold text-[#064E3B] hover:bg-emerald-50"
                          >
                            <ArrowsClockwise size={12} /> Re-invite
                          </button>
                        )}
                        {status === 'ACTIVE' && (
                          <span className="text-[11px] text-stone-400">
                            {u.accepted_at ? `Joined ${formatShortDate(u.accepted_at)}` : 'Joined'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Email & SLA Reminders Engine */}
      {canManage && emailStatus && (
        <section className="rounded-2xl border border-stone-300 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-3">
            <div className="flex items-center gap-2">
              <EnvelopeSimple size={18} weight="duotone" className="text-[#065F46]" />
              <div>
                <h2 className="font-[var(--font-display)] text-sm font-bold">
                  Email Notifications & SLA Reminders
                </h2>
                <p className="text-[11px] text-stone-500">
                  Single Google Workspace SMTP sender · Business-hours escalation (Mon–Fri, 08:00–18:00 GMT) + 7:30 AM digest.
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-1 font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider ${
                emailStatus.configured
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
              }`}
            >
              {emailStatus.configured ? 'SMTP Connected' : 'Pending SMTP Env'}
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5 text-stone-600">
              <p>
                Sender: <span className="font-[var(--font-mono)] font-semibold text-slate-900">{emailStatus.from}</span>
              </p>
              <p>
                Host: <span className="font-[var(--font-mono)]">{emailStatus.host || 'smtp.gmail.com (not set)'}:{emailStatus.port}</span>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={emailBusy || !emailStatus.configured}
                onClick={sendTestEmail}
                className="min-h-[38px] rounded-full bg-[#064E3B] px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                Send Test Email
              </button>
              <button
                type="button"
                disabled={emailBusy || !emailStatus.configured}
                onClick={runManualSweep}
                className="min-h-[38px] rounded-full border border-stone-300 bg-white px-3.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              >
                Run SLA Check
              </button>
              <button
                type="button"
                disabled={emailBusy || !emailStatus.configured}
                onClick={runManualDigest}
                className="min-h-[38px] rounded-full border border-stone-300 bg-white px-3.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              >
                Send Digest Now
              </button>
            </div>
          </div>

          {emailStatus.recentLogs.length > 0 && (
            <div className="mt-4 border-t border-stone-200 pt-3">
              <p className="mb-2 font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Recent Delivery Log
              </p>
              <div className="max-h-48 overflow-y-auto divide-y divide-stone-100 text-[11px]">
                {emailStatus.recentLogs.slice(0, 10).map((log) => (
                  <div key={log.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">{log.subject}</p>
                      <p className="truncate text-stone-500">
                        {log.recipient_email} · {log.reminder_type}
                        {log.error_message ? ` · ${log.error_message}` : ''}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 font-[var(--font-mono)] text-[9px] font-bold ${
                        log.status === 'SENT'
                          ? 'bg-emerald-50 text-emerald-700'
                          : log.status === 'FAILED'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-stone-100 text-stone-500'
                      }`}
                    >
                      {log.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Google Shared Drive Integration */}
      {canManage && driveStatus && (
        <section className="rounded-2xl border border-stone-300 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-3">
            <div className="flex items-center gap-2">
              <FolderOpen size={18} weight="duotone" className="text-[#1E3A8A]" />
              <div>
                <h2 className="font-[var(--font-display)] text-sm font-bold">
                  Google Shared Drive Sync
                </h2>
                <p className="text-[11px] text-stone-500">
                  Auto-creates Finance Memos / Year / Entity / Ref / 01_Quotes · 02_Contract · 03_Official_Memo · 04_Payment_Receipt.
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-1 font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider ${
                driveStatus.configured
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
              }`}
            >
              {driveStatus.configured ? 'Configured' : 'Pending Drive Env'}
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5 text-stone-600">
              <p>
                Service Account:{' '}
                <span className="font-[var(--font-mono)] font-semibold text-slate-900">
                  {driveStatus.serviceAccountEmail || 'Not set'}
                </span>
              </p>
              <p>
                Root Folder ID:{' '}
                <span className="font-[var(--font-mono)]">
                  {driveStatus.rootFolderId || 'Not set'}
                </span>
              </p>
            </div>
            <button
              type="button"
              disabled={driveBusy || !driveStatus.configured}
              onClick={testDrive}
              className="min-h-[38px] rounded-full bg-[#1E3A8A] px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              {driveBusy ? 'Testing…' : 'Test Drive Connection'}
            </button>
          </div>
        </section>
      )}

      {/* Allowed Domains Allowlist */}
      <section className="rounded-2xl border border-stone-300 bg-white p-5 sm:p-6">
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
                  d.active ? 'bg-[#0F766E]/10 text-[#0F766E]' : 'bg-stone-100 text-stone-500'
                }`}
              >
                {d.active ? 'Active' : 'Disabled'}
              </button>
            </div>
          ))}
        </div>

        {canManage && (
          <form
            onSubmit={handleAddDomain}
            className="mt-4 flex flex-wrap gap-2 border-t border-stone-200 pt-4"
          >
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
