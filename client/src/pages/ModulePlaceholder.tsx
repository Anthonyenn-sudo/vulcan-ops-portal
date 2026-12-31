import { Link } from 'react-router-dom';
import { ArrowLeft } from '@phosphor-icons/react';

export function ModulePlaceholder({
  num,
  title,
  description,
}: {
  num: string;
  title: string;
  description: string;
}) {
  return (
    <div className="mx-auto max-w-2xl py-12">
      <div className="rounded-xl border border-stone-300 bg-white p-8">
        <p className="font-[var(--font-mono)] text-[11px] font-semibold uppercase tracking-[0.16em] text-[#1E3A8A]">
          Module {num} · Scheduled Next
        </p>
        <h1 className="mt-2 font-[var(--font-display)] text-2xl font-extrabold tracking-tight text-[#0B0F17]">
          {title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">{description}</p>
        <div className="mt-6 border-t border-stone-200 pt-5">
          <Link
            to="/"
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-stone-300 px-4 text-xs font-semibold text-stone-700 hover:bg-stone-100"
          >
            <ArrowLeft size={14} /> Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
