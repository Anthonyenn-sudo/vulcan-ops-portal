import { useState } from 'react';
import { cn } from '../lib/utils';

interface BrandMarkProps {
  src?: string;
  alt?: string;
  fallbackLabel?: string;
  accentHex?: string;
  size?: 'sm' | 'md' | 'lg';
  wordmark?: boolean;
  className?: string;
}

/**
 * Displays the real Vulcan Group parent logo (/logos/vulcan.webp) or subsidiary logo,
 * falling back cleanly to the typographic monogram if an image fails to load.
 */
export function BrandMark({
  src = '/logos/vulcan.webp',
  alt = 'Vulcan Group',
  fallbackLabel = 'V',
  accentHex = '#065F46',
  size = 'md',
  wordmark = false,
  className,
}: BrandMarkProps) {
  const [failed, setFailed] = useState(false);

  if (wordmark && !failed) {
    const heights = { sm: 'h-6', md: 'h-7', lg: 'h-9' };
    return (
      <img
        src={src}
        alt={alt}
        onError={() => setFailed(true)}
        className={cn('w-auto shrink-0 object-contain', heights[size], className)}
      />
    );
  }

  const dims = {
    sm: 'h-8 w-8 text-xs rounded-md',
    md: 'h-10 w-10 text-base rounded-lg',
    lg: 'h-12 w-12 text-lg rounded-lg',
  };

  if (!failed && src) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white px-1.5 ring-1 ring-stone-200',
          size === 'sm' ? 'h-8 w-16' : size === 'md' ? 'h-10 w-24' : 'h-12 w-28',
          className
        )}
      >
        <img
          src={src}
          alt={alt}
          onError={() => setFailed(true)}
          className="h-full w-full object-contain"
        />
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-[var(--font-display)] font-extrabold tracking-tight text-white transition-colors',
        dims[size],
        className
      )}
      style={{ backgroundColor: accentHex }}
      aria-label={alt}
    >
      {fallbackLabel}
    </span>
  );
}
