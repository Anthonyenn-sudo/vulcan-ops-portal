import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle, Info, WarningCircle, X } from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';

export function ToastStack() {
  const { toasts, dismissToast } = useApp();

  return (
    <div className="pointer-events-none fixed bottom-20 left-4 right-4 z-[80] flex flex-col gap-2 md:bottom-6 md:left-auto md:right-6 md:w-96">
      <AnimatePresence>
        {toasts.map((t) => {
          const icon =
            t.tone === 'error' ? (
              <WarningCircle size={18} weight="fill" className="text-[#BE123C] shrink-0 mt-0.5" />
            ) : t.tone === 'info' ? (
              <Info size={18} weight="fill" className="text-[#1E3A8A] shrink-0 mt-0.5" />
            ) : (
              <CheckCircle size={18} weight="fill" className="text-[#0F766E] shrink-0 mt-0.5" />
            );
          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              className="pointer-events-auto flex items-start gap-3 rounded-lg border border-stone-300 bg-white p-3.5 shadow-lg"
            >
              {icon}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#0B0F17]">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs text-stone-600">{t.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                aria-label="Dismiss"
              >
                <X size={14} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
