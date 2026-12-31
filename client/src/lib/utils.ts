import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { EntityCode, Role } from '../types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const ENTITY_META: Record<EntityCode, { name: string; hex: string; scope: string }> = {
  VCH: {
    name: 'Vulcan Companies / Holdings',
    hex: '#1E3A8A',
    scope: 'Project Advisory, Structuring, Financing & Stakeholder Management',
  },
  SCL: {
    name: 'Saahene Company Ltd',
    hex: '#B45309',
    scope: 'Civil Engineering, Pipeline Construction & Structural Works',
  },
  VNR: {
    name: 'VNR Ltd',
    hex: '#0F766E',
    scope: 'Specialty Coatings, Field Joint Wrapping, Corrosion Control & MRO',
  },
  ALP: {
    name: 'American Legacy Paints',
    hex: '#BE123C',
    scope: 'Architectural & Industrial Coatings Supply & Technical Specification',
  },
};

export const ROLE_LABELS: Record<Role, string> = {
  STAFF: 'Staff',
  ADMIN: 'Admin Mgr',
  GM: 'General Mgr',
  SENIOR_MGMT: 'Executive',
  FINANCE: 'Finance',
  SYS_ADMIN: 'Sys Admin',
};

export function hasRole(roles: Role[] | undefined, ...needed: Role[]): boolean {
  if (!roles) return false;
  return needed.some((r) => roles.includes(r));
}

export function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

export function formatMoney(currency: string | null | undefined, amount: number | null | undefined): string {
  const c = currency || 'GHS';
  const n = Number(amount ?? 0);
  return `${c} ${n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr.length === 10 ? `${dateStr}T00:00:00` : dateStr.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function humanizeAction(action: string): string {
  return action
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function compressImageIfNeeded(file: File, maxDim = 1600, quality = 0.78): Promise<File> {
  if (!file.type.startsWith('image/') || file.size < 350_000) return file;
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(file);
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) return resolve(file);
          resolve(new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }));
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}
