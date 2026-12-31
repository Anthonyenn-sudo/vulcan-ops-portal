import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ShieldCheck, WarningCircle } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { ENTITY_META } from '../lib/utils';
import type { EntityCode } from '../types';
import { BrandMark } from '../components/BrandMark';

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
          allowedDomains: ['vulcan.com.gh', 'saahene.com', 'vnrltd.com', 'americanpaintsgh.com'],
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
              res.bootstrapped ? 'Workspace initialized' : `Welcome back, ${res.user.name.split(' ')[0]}`,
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
        shape: 'rectangular',
        width: 320,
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
    <div className="min-h-screen bg-[#F6F5F2] editorial-grid flex flex-col">
      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center px-5 py-12 sm:px-8">
        <div className="grid w-full gap-10 lg:grid-cols-12 lg:items-center">
          {/* Left Masthead */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="lg:col-span-7"
          >
            <div className="flex items-center gap-3.5">
              <BrandMark size="lg" />
              <div>
                <p className="font-[var(--font-display)] text-lg font-extrabold tracking-tight leading-tight">
                  Vulcan Group
                </p>
                <p className="font-[var(--font-mono)] text-[11px] uppercase tracking-[0.16em] text-stone-500">
                  Unified Operations Portal
                </p>
              </div>
            </div>

            <h1 className="mt-8 font-[var(--font-display)] text-3xl font-extrabold tracking-tight leading-[1.1] text-[#0B0F17] sm:text-5xl">
              One desk for all four companies.
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-stone-600 sm:text-base">
              Procurement approvals, Finance Memos, leave balances, project tracking, and company SOPs — unified under your Google Workspace identity.
            </p>

            {/* 4 Subsidiary Identity Blocks */}
            <div className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-stone-300/90 bg-stone-300/90">
              {(['VCH', 'SCL', 'VNR', 'ALP'] as EntityCode[]).map((code) => {
                const meta = ENTITY_META[code];
                return (
                  <div key={code} className="flex items-center gap-3 bg-white p-3.5">
                    <span
                      className="h-8 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: meta.hex }}
                    />
                    <div className="min-w-0">
                      <p className="font-[var(--font-mono)] text-xs font-semibold text-[#0B0F17]">
                        {code}
                      </p>
                      <p className="truncate text-[11px] text-stone-500">{meta.name}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>

          {/* Right Sign-In Card */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.08 }}
            className="lg:col-span-5"
          >
            <div className="rounded-xl border border-stone-300 bg-white p-6 shadow-sm sm:p-7">
              <div className="flex items-center gap-2 text-[#1E3A8A]">
                <ShieldCheck size={18} weight="fill" />
                <span className="font-[var(--font-mono)] text-[11px] font-semibold uppercase tracking-[0.14em]">
                  Workspace Sign-In
                </span>
              </div>

              <h2 className="mt-3 font-[var(--font-display)] text-xl font-bold text-[#0B0F17]">
                Sign in to continue
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-stone-500">
                Use your corporate Google account to access your assigned subsidiaries.
              </p>

              {/* Real Google Identity Services Button */}
              <div className="mt-6 flex min-h-[48px] items-center justify-center rounded-lg border border-stone-200 bg-[#F6F5F2] p-3">
                {verifying ? (
                  <p className="font-[var(--font-mono)] text-xs text-stone-600">
                    Verifying Workspace domain…
                  </p>
                ) : (
                  <div ref={googleBtnRef} className="flex justify-center" />
                )}
              </div>

              {error && (
                <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-[#BE123C]">
                  <WarningCircle size={17} weight="fill" className="shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{error}</p>
                </div>
              )}

              <div className="mt-6 border-t border-stone-200 pt-4">
                <p className="font-[var(--font-mono)] text-[10px] uppercase tracking-[0.14em] text-stone-400">
                  Authorized Domains Only
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {(authConfig?.allowedDomains ?? []).map((d) => (
                    <span
                      key={d}
                      className="rounded border border-stone-200 bg-[#F6F5F2] px-2 py-1 font-[var(--font-mono)] text-[11px] text-stone-700"
                    >
                      @{d}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-5 pb-6 font-[var(--font-mono)] text-[11px] text-stone-500 sm:px-8">
        <span>Vulcan Group · Ghana</span>
        <span>Protected by Google Workspace OAuth</span>
      </footer>
    </div>
  );
}
