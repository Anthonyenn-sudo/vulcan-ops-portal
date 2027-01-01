export type EntityCode = 'VCH' | 'SCL' | 'VNR' | 'ALP';

export type Role = 'STAFF' | 'ADMIN' | 'GM' | 'SENIOR_MGMT' | 'FINANCE' | 'SYS_ADMIN';

export const ALL_ROLES: Role[] = ['STAFF', 'ADMIN', 'GM', 'SENIOR_MGMT', 'FINANCE', 'SYS_ADMIN'];

export type UserStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';

export interface AuthUser {
  id: number;
  primary_email: string;
  aliases: string[];
  name: string;
  job_title: string;
  avatar_url: string | null;
  active: boolean;
  status: UserStatus;
  entity_ids: number[];
  entity_codes: EntityCode[];
  roles: Role[];
  last_login_at: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionId?: string;
    }
  }
}
