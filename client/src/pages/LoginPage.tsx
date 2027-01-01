import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Books,
  Briefcase,
  CheckCircle,
  LockKey,
  ShieldCheck,
  WarningCircle,
} from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (opts: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              width?: number;
              text?: 'signin_with' | 'continue_with' | 'signin';
            }
          ) => void;
        };
      };
    };
  }
}

interface AuthConfig {
  googleClientId: string;
  allowedDomains: string[];
}

const FEATURES = [
  {
    icon: Briefcase,
    title: 'Manage operations',
    desc: 'Projects, standalone quick tasks, and team handoffs across all 4 entities.',
  },
  {
    icon: CheckCircle,
    title: 'Approve faster',
    desc: '3-quote procurement, locked Finance Memos, and 2-step leave sign-offs.',
  },
  {
    icon: Books,
    title: 'Stay aligned',
    desc: 'Shared company SOPs, announcements, and one Google Workspace login.',
  },
];

const SUBSIDIARIES = [
  { code: 'SCL', name: 'Saahene Company Ltd', logo: '/logos/saahene.webp' },
  { code: 'VNR', name: 'VNR Ltd', logo: '/logos/vnr.png' },
  { code: 'ALP', name: 'American Legacy Paints', logo: '/logos/alp.webp' },
];

export function LoginPage() {
  const { setUser, toast } = useApp();
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const googleBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<AuthConfig>('/api/auth/config')
      .then((cfg) => setAuthConfig(cfg))
      .catch(() =>
        setAuthConfig({
          googleClientId: '',
          allowedDomains: [
            'vulcan.com.gh',
            'saahene.com',
            'vnrltd.com',
            'americanpaintsgh.com',
            'americanpaintsghana.com',
          ],
        })
      );
  }, []);

  useEffect(() => {
    if (!authConfig?.googleClientId || !googleBtnRef.current) return;

    const initGoogle = () => {
      if (!window.google?.accounts?.id || !googleBtnRef.current) return;
      window.google.accounts.id.initialize({
        client_id: authConfig.googleClientId,
        callback: async (response) => {
          if (!response.credential) {
            setError('No Google credential received.');
            return;
          }
          setError(null);
          setVerifying(true);
          try {
            const res = await api<{ user: import('../types').User; bootstrapped?: boolean }>(
              '/api/auth/google',
              {
                method: 'POST',
                body: JSON.stringify({ credential: response.credential }),
              }
            );
            setUser(res.user);
            toast(
              res.bootstrapped
                ? 'Workspace initialized'
                : `Welcome back, ${res.user.name.split(' ')[0]}`,
              res.bootstrapped
                ? 'You have been set up as the first System Administrator.'
                : res.user.primary_email
            );
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Sign-in failed.');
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
        width: 300,
        text: 'signin_with',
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
  }, [authConfig, setUser, toast]);

  return (
    <div
      className="relative flex min-h-screen items-center justify-center overflow-hidden p-4 sm:p-6 lg:p-10"
      style={{
        background:
          'radial-gradient(circle at 72% 14%, #0d9468 0%, #054430 38%, #02120d 78%, #010907 100%)',
      }}
    >
      {/* Subtle ambient glow accents */}
      <div
        className="pointer-events-none absolute -top-24 right-[15%] h-96 w-96 rounded-full opacity-25 blur-3xl"
        style={{ backgroundColor: '#10B981' }}
      />
      <div
        className="pointer-events-none absolute -bottom-24 left-[10%] h-80 w-80 rounded-full opacity-20 blur-3xl"
        style={{ backgroundColor: '#047857' }}
      />

      {/* Centered Split Shell */}
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 grid w-full max-w-[1040px] overflow-hidden rounded-[28px] bg-white p-2.5 shadow-[0_32px_90px_-20px_rgba(0,0,0,0.65)] lg:grid-cols-12"
      >
        {/* Left Emerald Brand Panel */}
        <div
          className="relative flex flex-col justify-between overflow-hidden rounded-[22px] p-7 text-white sm:p-10 lg:col-span-6"
          style={{
            background:
              'radial-gradient(circle at 82% 12%, #0fa373 0%, #065f46 42%, #022c22 100%)',
          }}
        >
          {/* Top Parent Logo */}
          <div>
            <div className="inline-flex items-center rounded-xl bg-white px-4 py-2.5 shadow-md shadow-black/15">
              <img
                src="/logos/vulcan.webp"
                alt="Vulcan Group"
                className="h-7 w-auto object-contain sm:h-8"
              />
            </div>

            <h1 className="mt-8 font-[var(--font-display)] text-3xl font-extrabold tracking-tight leading-[1.05] sm:text-[40px]">
              WELCOME BACK.
            </h1>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-emerald-50/85">
              Pick up where you left off across Vulcan Group and its operating companies.
            </p>

            {/* 3 Feature Rows */}
            <div className="mt-8 space-y-5">
              {FEATURES.map((f) => {
                const Icon = f.icon;
                return (
                  <div key={f.title} className="flex items-start gap-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100/90 text-[#064E3B] shadow-sm">
                      <Icon size={21} weight="fill" />
                    </span>
                    <div className="pt-0.5">
                      <p className="font-[var(--font-display)] text-sm font-bold text-white">
                        {f.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-emerald-50/75">
                        {f.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Operating Subsidiary Logos Strip */}
          <div className="mt-10 border-t border-white/15 pt-5">
            <p className="font-[var(--font-mono)] text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-100/70">
              Operating Companies
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {SUBSIDIARIES.map((sub) => (
                <div
                  key={sub.code}
                  title={sub.name}
                  className="flex h-11 items-center justify-center rounded-lg bg-white px-2.5 shadow-sm"
                >
                  <img
                    src={sub.logo}
                    alt={sub.name}
                    className="max-h-7 w-full object-contain"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Clean White Sign-In Panel */}
        <div className="flex flex-col items-center justify-center px-6 py-10 text-center sm:px-10 lg:col-span-6 lg:px-12">
          <div className="w-full max-w-sm">
            <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-[#065F46] ring-1 ring-emerald-200/80">
              <ShieldCheck size={14} weight="fill" />
              <span>Unified Operations Portal</span>
            </div>

            <h2 className="mt-4 font-[var(--font-display)] text-2xl font-extrabold tracking-tight text-[#0B0F17] sm:text-[28px] leading-tight">
              Welcome back to Vulcan Ops
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-stone-500">
              Sign in with your approved Google Workspace account. No passwords to remember.
            </p>

            {/* Primary Google Workspace Sign-In */}
            <div className="mt-8 flex min-h-[54px] items-center justify-center">
              {verifying ? (
                <div className="inline-flex h-11 items-center gap-2 rounded-full bg-[#064E3B] px-6 text-xs font-semibold text-white">
                  <LockKey size={15} weight="fill" className="animate-pulse" />
                  <span>Verifying Workspace domain…</span>
                </div>
              ) : (
                <div ref={googleBtnRef} className="flex justify-center" />
              )}
            </div>

            {error && (
              <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-left text-xs text-[#BE123C]">
                <WarningCircle size={17} weight="fill" className="mt-0.5 shrink-0" />
                <p className="leading-relaxed">{error}</p>
              </div>
            )}

            {/* Authorized Domain Badges */}
            <div className="mt-9 border-t border-stone-200 pt-5">
              <p className="font-[var(--font-mono)] text-[10px] font-medium uppercase tracking-[0.14em] text-stone-400">
                Authorized Workspace Domains
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {(
                  authConfig?.allowedDomains ?? [
                    'vulcan.com.gh',
                    'saahene.com',
                    'vnrltd.com',
                    'americanpaintsgh.com',
                    'americanpaintsghana.com',
                  ]
                ).map((d) => (
                  <span
                    key={d}
                    className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 font-[var(--font-mono)] text-[11px] font-medium text-stone-600"
                  >
                    @{d}
                  </span>
                ))}
              </div>
            </div>

            <div className="mt-7 text-[11px] leading-relaxed text-stone-500">
              <p>Need access? Contact your System Administrator:</p>
              <p className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
                <a
                  href="mailto:anthony.enninful@vulcan.com.gh?subject=Vulcan%20Ops%20Portal%20Access%20Request"
                  className="font-semibold text-[#065F46] hover:underline"
                >
                  anthony.enninful@vulcan.com.gh
                </a>
                <span className="text-stone-300">·</span>
                <a
                  href="https://wa.me/233245317199?text=Hi%20Anthony%2C%20I%20need%20access%20to%20the%20Vulcan%20Group%20Operations%20Portal."
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-[#065F46] hover:underline tabular-nums"
                >
                  +233 24 531 7199 (WhatsApp)
                </a>
              </p>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
