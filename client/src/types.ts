export type EntityCode = 'VCH' | 'SCL' | 'VNR' | 'ALP';
export type EntityFilter = 'ALL' | EntityCode;
export type Role = 'STAFF' | 'ADMIN' | 'GM' | 'SENIOR_MGMT' | 'FINANCE' | 'SYS_ADMIN';

export const ALL_ROLES: Role[] = ['STAFF', 'ADMIN', 'GM', 'SENIOR_MGMT', 'FINANCE', 'SYS_ADMIN'];

export interface Entity {
  id: number;
  code: EntityCode;
  name: string;
  accent_hex: string;
  scope_summary: string;
}

export interface User {
  id: number;
  primary_email: string;
  aliases: string[];
  name: string;
  job_title: string;
  avatar_url: string | null;
  active: boolean;
  entity_ids: number[];
  entity_codes: EntityCode[];
  roles: Role[];
  last_login_at: string | null;
}

export interface AllowedDomain {
  id: number;
  domain: string;
  entity_id: number | null;
  entity_code: EntityCode | null;
  active: boolean;
}
