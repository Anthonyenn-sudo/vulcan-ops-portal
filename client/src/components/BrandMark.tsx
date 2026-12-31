import { useState } from 'react';
import { cn } from '../lib/utils';

interface BrandMarkProps {
  src?: string;
  alt?: string;
  fallbackLabel?: string;
  accentHex?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Displays real company logo from /logos/*.svg (or .png) when present,
 * falling back cleanly to the Industrial-Editorial typographic monogram.
 */
export function BrandMark({
  src = '/logos/vulcan-group.svg',
  alt = 'Vulcan Group',
  fallbackLabel = 'V',
  accentHex = '#0B0F17',
  size = 'md',
  className,
}: BrandMarkProps) {
  const [failed, setFailed] = useState(false);
  const dims = {
    sm: 'h-8 w-8 text-xs rounded-md',
    md: 'h-10 w-10 text-base rounded-lg',
    lg: 'h-12 w-12 text-lg rounded-lg',
  };

  if (!failed && src) {
    return (
      <img
        src={src}
        alt={alt}
        onError={() => setFailed(true)}
        className={cn('shrink-0 object-contain', dims[size], className)}
      />
    );
  }

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-[var(--font-display)] font-extrabold tracking-tight text-[#F6F5F2] transition-colors',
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
