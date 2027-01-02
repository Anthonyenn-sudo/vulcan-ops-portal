import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { PaperPlaneRight, Sparkle, WarningCircle, X } from '@phosphor-icons/react';
import { api } from '../lib/api';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  sources?: { label: string; href: string }[];
  docsAttached?: number;
}

const GENERAL_PROMPTS = [
  'Which memos are overdue right now?',
  'Spend by subsidiary & category.',
  'Overhead vs Project spend so far.',
];

const MEMO_PROMPTS = [
  'Compare the 3 vendor quotes.',
  'Summarize the attached contract.',
  'Draft a memo narrative for this quote.',
];

/**
 * Compact floating AI chat modal (anchored bottom-right on desktop, compact floating card on mobile).
 */
export function VulcanAssistantSheet({
  open,
  onOpenChange,
  focusRequestId,
  focusTitle,
  initialQuestion,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  focusRequestId?: number | null;
  focusTitle?: string | null;
  initialQuestion?: string | null;
}) {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [modelName, setModelName] = useState('gemini-2.5-flash');
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    api<{ configured: boolean; model: string }>('/api/assistant/status')
      .then((s) => {
        setConfigured(s.configured);
        setModelName(s.model);
      })
      .catch(() => setConfigured(false));
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const ask = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setError(null);
    const nextHistory = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
    setInput('');
    setLoading(true);
    try {
      const res = await api<{
        answer: string;
        sources: { label: string; href: string }[];
        model: string;
        docsAttached: number;
      }>('/api/assistant/ask', {
        method: 'POST',
        body: JSON.stringify({
          question: trimmed,
          focusRequestId: focusRequestId ?? null,
          history: nextHistory.slice(-6),
        }),
      });
      setModelName(res.model);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.answer,
          sources: res.sources,
          docsAttached: res.docsAttached,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant request failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && initialQuestion && initialQuestion.trim()) {
      ask(initialQuestion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialQuestion]);

  const suggestions = focusRequestId ? MEMO_PROMPTS : GENERAL_PROMPTS;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 14, scale: 0.95 }}
          transition={{ type: 'spring', stiffness: 360, damping: 28 }}
          className="fixed bottom-20 right-3 left-3 z-[60] flex h-[500px] max-h-[75vh] flex-col overflow-hidden rounded-[24px] bg-white shadow-[0_24px_70px_-15px_rgba(15,23,42,0.32)] ring-1 ring-slate-200/90 sm:left-auto sm:right-5 sm:bottom-20 sm:w-[390px] lg:bottom-24 lg:right-6"
        >
          {/* Compact Emerald Header */}
          <div
            className="flex items-center justify-between gap-3 px-4 py-3.5 text-white"
            style={{
              background: 'linear-gradient(135deg, #065f46 0%, #064e3b 100%)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-300/25 ring-1 ring-white/25">
                <Sparkle size={16} weight="fill" className="text-emerald-100" />
              </span>
              <div className="min-w-0">
                <p className="font-[var(--font-display)] text-sm font-bold leading-tight truncate">
                  Vulcan AI
                </p>
                <p className="text-[10px] text-emerald-100/80 truncate">
                  {focusTitle ? focusTitle : `Live data · ${modelName}`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close chat"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
            >
              <X size={16} weight="bold" />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-2.5 overflow-y-auto bg-[#F8FAFC] p-3.5">
            {configured === false && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-950">
                <WarningCircle size={16} weight="fill" className="shrink-0 text-amber-600 mt-0.5" />
                <p>
                  Add <code className="font-mono font-semibold">GEMINI_API_KEY</code> in Hostinger Environment Variables to enable live AI answers.
                </p>
              </div>
            )}

            {messages.length === 0 && (
              <div className="flex flex-col items-center py-4 text-center">
                <div
                  className="h-12 w-12 rounded-full shadow-[0_10px_24px_-6px_rgba(16,185,129,0.45)]"
                  style={{
                    background:
                      'radial-gradient(circle at 32% 28%, #a7f3d0 0%, #34d399 42%, #059669 78%, #064e3b 100%)',
                  }}
                />
                <p className="mt-3 font-[var(--font-display)] text-sm font-bold text-slate-900">
                  How can I help?
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Ask about memos, spend{focusRequestId ? ', or attached files' : ''}.
                </p>
                <div className="mt-4 flex w-full flex-col gap-1.5">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => ask(s)}
                      className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-[11px] font-medium text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/50"
                    >
                      <Sparkle size={12} weight="fill" className="shrink-0 text-[#059669]" />
                      <span>{s}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) => (
              <div
                key={i}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-[#064E3B] text-white font-medium'
                      : 'bg-white text-slate-800 shadow-xs ring-1 ring-slate-200/80'
                  }`}
                >
                  {m.content}
                  {m.docsAttached ? (
                    <p className="mt-1.5 text-[10px] font-medium text-emerald-700">
                      Read {m.docsAttached} attached file(s)
                    </p>
                  ) : null}
                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1 border-t border-slate-100 pt-1.5">
                      {m.sources.map((src) => (
                        <button
                          key={src.href + src.label}
                          type="button"
                          onClick={() => {
                            onOpenChange(false);
                            navigate(src.href);
                          }}
                          className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-[#064E3B] hover:bg-emerald-50"
                        >
                          {src.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="rounded-2xl bg-white px-3.5 py-2.5 text-[11px] text-slate-500 ring-1 ring-slate-200 animate-pulse">
                  Thinking…
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                {error}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
            className="flex items-center gap-2 border-t border-slate-200 bg-white px-3 py-2.5"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Vulcan AI…"
              className="min-h-[40px] flex-1 rounded-full border border-slate-200 bg-slate-50 px-3.5 text-xs outline-none focus:border-[#064E3B] focus:bg-white"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#064E3B] text-white transition hover:bg-[#053d2b] disabled:opacity-50"
            >
              <PaperPlaneRight size={16} weight="fill" />
            </button>
          </form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
