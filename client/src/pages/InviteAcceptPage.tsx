import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { CheckCircle, EnvelopeSimpleOpen, LockKey, WarningCircle } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatShortDate, ROLE_LABELS } from '../lib/utils';
import type { Role, User } from '../types';

interface InviteDetails {
  name: string;
  primary_email: string;
  aliases: string[];
  job_title: string;
  expires_at: string | null;
  entities: { code: string; name: string; accent_hex: string }[];
  roles: Role[];
}

export function InviteAcceptPage() {
  const { token } = useParams<{ token: string }>();
  const { setUser, toast } = useApp();
  const navigate = useNavigate();

  const [googleClientId, setGoogleClientId] = useState('');
  const [invite, setInvite] = useState<InviteDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const googleBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    api<{ googleClientId: string; invite: InviteDetails }>(`/api/auth/invite/${token}`)
      .then((res) => {
        setGoogleClientId(res.googleClientId);
        setInvite(res.invite);
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Invite link is invalid or expired.');
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (!googleClientId || !invite || !googleBtnRef.current) return;

    const initGoogle = () => {
      if (!window.google?.accounts?.id || !googleBtnRef.current) return;
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (response) => {
          if (!response.credential) {
            setAcceptError('No Google sign-in credential received.');
            return;
          }
          setAcceptError(null);
          setVerifying(true);
          try {
            const res = await api<{ user: User }>('/api/auth/invite/accept', {
              method: 'POST',
              body: JSON.stringify({ token, credential: response.credential }),
            });
            setUser(res.user);
            toast('Invite accepted!', `Welcome to Vulcan Ops, ${res.user.name.split(' ')[0]}.`);
            navigate('/', { replace: true });
          } catch (err) {
            setAcceptError(err instanceof Error ? err.message : 'Could not accept invite.');
          } finally {
            setVerifying(false);
          }
        },
      });
      googleBtnRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        width: 310,
        text: 'continue_with',
      });
    };

    if (window.google?.accounts?.id) {
      initGoogle();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = initGoogle;
    document.head.appendChild(script);
  }, [googleClientId, invite, token, setUser, toast, navigate]);

  return (
    <div
      className="relative flex min-h-screen items-center justify-center overflow-hidden p-4 sm:p-6"
      style={{
        background:
          'radial-gradient(circle at 72% 14%, #0d9468 0%, #054430 38%, #02120d 78%, #010907 100%)',
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-lg overflow-hidden rounded-[28px] bg-white p-7 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.65)] sm:p-9"
      >
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 pb-5">
          <img src="/logos/vulcan.webp" alt="Vulcan Group" className="h-7 w-auto object-contain" />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#065F46] ring-1 ring-emerald-200">
            <EnvelopeSimpleOpen size={13} weight="fill" /> Invite-Only Access
          </span>
        </div>

        {loading ? (
          <div className="py-12 text-center text-xs text-stone-500">Checking your invite…</div>
        ) : loadError || !invite ? (
          <div className="py-8 text-center">
            <WarningCircle size={36} weight="duotone" className="mx-auto text-[#BE123C]" />
            <h1 className="mt-3 font-[var(--font-display)] text-xl font-bold text-slate-900">
              Invite Unavailable
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-stone-600">{loadError}</p>
            <div className="mt-6 flex flex-col gap-2">
              <Link
                to="/"
                className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#064E3B] px-5 text-xs font-semibold text-white"
              >
                Go to Sign-In Page
              </Link>
              <a
                href="mailto:anthony.enninful@vulcan.com.gh?subject=Vulcan%20Ops%20New%20Invite%20Request"
                className="text-xs font-semibold text-[#065F46] hover:underline"
              >
                Request a new invite from Anthony
              </a>
            </div>
          </div>
        ) : (
          <div className="mt-6">
            <h1 className="font-[var(--font-display)] text-2xl font-extrabold tracking-tight text-[#0B0F17]">
              You’re invited, {invite.name.split(' ')[0]}
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
              Accept this invitation to activate your single Vulcan Group Operations Portal account.
            </p>

            {/* Invite Summary Card */}
            <div className="mt-5 space-y-3 rounded-2xl border border-stone-200 bg-[#F6F5F2] p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-stone-500">Invited Email</span>
                <span className="font-[var(--font-mono)] font-semibold text-[#0B0F17]">
                  {invite.primary_email}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-stone-500">Title</span>
                <span className="font-semibold text-[#0B0F17]">{invite.job_title}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-stone-500">Companies</span>
                <div className="flex flex-wrap gap-1">
                  {invite.entities.map((e) => (
                    <span
                      key={e.code}
                      className="rounded px-2 py-0.5 font-[var(--font-mono)] text-[10px] font-bold text-white"
                      style={{ backgroundColor: e.accent_hex }}
                    >
                      {e.code}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-stone-500">Roles</span>
                <div className="flex flex-wrap gap-1">
                  {invite.roles.map((r) => (
                    <span
                      key={r}
                      className="rounded bg-white px-2 py-0.5 text-[10px] font-semibold text-stone-700 ring-1 ring-stone-200"
                    >
                      {ROLE_LABELS[r] ?? r}
                    </span>
                  ))}
                </div>
              </div>
              {invite.expires_at && (
                <div className="flex items-center justify-between gap-2 border-t border-stone-200 pt-2.5 text-[11px] text-stone-500">
                  <span>Expires</span>
                  <span className="tabular-nums font-medium">{formatShortDate(invite.expires_at)}</span>
                </div>
              )}
            </div>

            <div className="mt-6 flex min-h-[54px] items-center justify-center">
              {verifying ? (
                <div className="inline-flex h-11 items-center gap-2 rounded-full bg-[#064E3B] px-6 text-xs font-semibold text-white">
                  <LockKey size={15} weight="fill" className="animate-pulse" />
                  <span>Activating your account…</span>
                </div>
              ) : (
                <div ref={googleBtnRef} className="flex justify-center" />
              )}
            </div>

            {acceptError && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-[#BE123C]">
                <WarningCircle size={17} weight="fill" className="mt-0.5 shrink-0" />
                <p className="leading-relaxed">{acceptError}</p>
              </div>
            )}

            <p className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-stone-500">
              <CheckCircle size={14} weight="fill" className="text-[#0F766E]" />
              <span>Sign in with <strong>{invite.primary_email}</strong> to accept.</span>
            </p>
          </div>
        )}
      </motion.div>
    </div>
  );
}
