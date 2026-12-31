import { motion } from 'motion/react';

const SUB_DOTS = [
  { code: 'VCH', color: '#1E3A8A' },
  { code: 'SCL', color: '#B45309' },
  { code: 'VNR', color: '#0F766E' },
  { code: 'ALP', color: '#BE123C' },
];

export function SplashLoader() {
  return (
    <div
      className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6"
      style={{
        background:
          'radial-gradient(circle at 50% 35%, #0d7a57 0%, #053d2b 42%, #02120d 85%, #010907 100%)',
      }}
      role="status"
      aria-label="Loading Vulcan Group Operations Portal"
    >
      {/* Subtle breathing ambient glow behind logo */}
      <motion.div
        animate={{ scale: [0.92, 1.12, 0.92], opacity: [0.22, 0.42, 0.22] }}
        transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
        className="pointer-events-none absolute h-64 w-64 rounded-full blur-3xl"
        style={{ backgroundColor: '#10B981' }}
      />

      {/* Logo Card with Sheen Sweep */}
      <motion.div
        initial={{ opacity: 0, scale: 0.88, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
        className="relative overflow-hidden rounded-2xl bg-white px-8 py-5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)] ring-1 ring-white/40"
      >
        <motion.img
          src="/logos/vulcan.webp"
          alt="Vulcan Group"
          animate={{ scale: [1, 1.03, 1] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
          className="relative z-10 h-10 w-auto object-contain sm:h-12"
        />

        {/* Diagonal light sheen sweep */}
        <motion.span
          aria-hidden="true"
          initial={{ x: '-140%' }}
          animate={{ x: '240%' }}
          transition={{ duration: 1.8, repeat: Infinity, repeatDelay: 0.8, ease: 'easeInOut' }}
          className="pointer-events-none absolute inset-y-0 left-0 z-20 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-emerald-200/45 to-transparent"
        />
      </motion.div>

      {/* Progress Shimmer Bar */}
      <div className="mt-7 h-[2px] w-44 overflow-hidden rounded-full bg-white/15">
        <motion.div
          initial={{ x: '-100%' }}
          animate={{ x: '100%' }}
          transition={{ duration: 1.35, repeat: Infinity, ease: 'easeInOut' }}
          className="h-full w-2/3 rounded-full bg-gradient-to-r from-transparent via-emerald-300 to-transparent"
        />
      </div>

      {/* Caption & 4 Subsidiary Sequential Dots */}
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.15, duration: 0.4 }}
        className="mt-4 flex flex-col items-center gap-3"
      >
        <p className="font-[var(--font-mono)] text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-100/80">
          Unified Operations Portal
        </p>

        <div className="flex items-center gap-2">
          {SUB_DOTS.map((d, i) => (
            <motion.span
              key={d.code}
              title={d.code}
              animate={{ scale: [0.85, 1.3, 0.85], opacity: [0.55, 1, 0.55] }}
              transition={{
                duration: 1.4,
                repeat: Infinity,
                delay: i * 0.18,
                ease: 'easeInOut',
              }}
              className="h-2 w-2 rounded-full ring-1 ring-white/40"
              style={{ backgroundColor: d.color }}
            />
          ))}
        </div>
      </motion.div>
    </div>
  );
}
