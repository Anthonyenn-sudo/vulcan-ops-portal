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
