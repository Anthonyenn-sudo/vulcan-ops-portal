import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PaperPlaneRight, Sparkle, WarningCircle } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { ResponsiveSheet } from './ResponsiveSheet';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  sources?: { label: string; href: string }[];
  docsAttached?: number;
}

const GENERAL_PROMPTS = [
  'Which memos are currently overdue and who is holding them?',
  'Break down our committed spend by subsidiary and category.',
  'Compare Overhead vs Project / Direct spend so far.',
];

const MEMO_PROMPTS = [
  'Compare the 3 vendor quotes — price, delivery, and warranty.',
  'Summarize the attached contract and flag any payment or risk clauses.',
  'Draft a concise Finance Memo narrative for this winning quote.',
];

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
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Vulcan AI Assistant"
      subtitle={
        focusTitle
          ? `Focused on: ${focusTitle} (${modelName})`
          : `Live database & document assistant · ${modelName}`
      }
      wide
    >
      <div className="flex h-[70vh] flex-col">
        {configured === false && (
          <div className="mb-3 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
            <WarningCircle size={18} weight="fill" className="shrink-0 text-amber-600" />
            <div>
              <p className="font-bold">Gemini API key not configured yet</p>
              <p className="mt-0.5 leading-relaxed">
                Get a key from Google AI Studio and add <code className="font-mono font-semibold">GEMINI_API_KEY</code> in Hostinger Environment Variables, then redeploy.
              </p>
            </div>
          </div>
        )}

        {/* Messages Area */}
        <div className="flex-1 space-y-3 overflow-y-auto pr-1">
          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center py-6 text-center">
              <div
                className="h-14 w-14 rounded-full shadow-[0_12px_28px_-8px_rgba(16,185,129,0.45)]"
                style={{
                  background:
                    'radial-gradient(circle at 32% 28%, #a7f3d0 0%, #34d399 42%, #059669 78%, #064e3b 100%)',
                }}
              />
              <p className="mt-4 font-[var(--font-display)] text-base font-bold text-slate-900">
                Ask anything about your live memos & documents
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Answers come straight from live MariaDB data{focusRequestId ? ' and this memo’s attached quote/contract files' : ''}, scoped to your role.
              </p>
              <div className="mt-5 flex w-full max-w-lg flex-col gap-2">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => ask(s)}
                    className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/50"
                  >
                    <Sparkle size={14} weight="fill" className="shrink-0 text-[#059669]" />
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
                className={`max-w-[88%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-[#064E3B] text-white font-medium'
                    : 'bg-slate-50 text-slate-800 ring-1 ring-slate-200/80'
                }`}
              >
                {m.content}
                {m.docsAttached ? (
                  <p className="mt-2 text-[10px] font-medium text-emerald-700">
                    Analyzed {m.docsAttached} attached document(s)
                  </p>
                ) : null}
                {m.sources && m.sources.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-200/70 pt-2">
                    {m.sources.map((src) => (
                      <button
                        key={src.href + src.label}
                        type="button"
                        onClick={() => {
                          onOpenChange(false);
                          navigate(src.href);
                        }}
                        className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#064E3B] ring-1 ring-slate-200 hover:bg-emerald-50"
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
              <div className="rounded-2xl bg-slate-50 px-4 py-3 text-xs text-slate-500 ring-1 ring-slate-200 animate-pulse">
                Checking live data & thinking…
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Input Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
          className="mt-3 flex items-center gap-2 border-t border-slate-200 pt-3"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              focusRequestId
                ? 'Ask about this memo, quotes, or contract…'
                : 'Ask about spend, overdue memos, vendors…'
            }
            className="min-h-[46px] flex-1 rounded-full border border-slate-300 bg-white px-4 text-sm outline-none focus:border-[#064E3B]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="Send"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#064E3B] text-white transition hover:bg-[#053d2b] disabled:opacity-50"
          >
            <PaperPlaneRight size={18} weight="fill" />
          </button>
        </form>
      </div>
    </ResponsiveSheet>
  );
}
