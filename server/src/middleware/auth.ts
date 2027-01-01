import type { NextFunction, Request, Response } from 'express';
import type mysql from 'mysql2/promise';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import type { AuthUser, EntityCode, Role, UserStatus } from '../types.js';

export function parseAliases(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export async function loadAuthUser(userId: number): Promise<AuthUser | undefined> {
  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, primary_email, aliases_json, name, job_title, avatar_url, active, status, last_login_at
     FROM users WHERE id = ?`,
    [userId]
  );
  const row = rows[0];
  if (!row || !row.active) return undefined;

  const [entities] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT e.id, e.code
     FROM user_entities ue
     JOIN entities e ON e.id = ue.entity_id
     WHERE ue.user_id = ?
     ORDER BY e.id ASC`,
    [userId]
  );

  const [roles] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT role FROM user_roles WHERE user_id = ? ORDER BY role ASC`,
    [userId]
  );

  return {
    id: Number(row.id),
    primary_email: String(row.primary_email),
    aliases: parseAliases(row.aliases_json),
    name: String(row.name),
    job_title: String(row.job_title),
    avatar_url: row.avatar_url ? String(row.avatar_url) : null,
    active: Boolean(row.active),
    status: (row.status ? String(row.status) : 'ACTIVE') as UserStatus,
    entity_ids: entities.map((e) => Number(e.id)),
    entity_codes: entities.map((e) => String(e.code) as EntityCode),
    roles: roles.map((r) => String(r.role) as Role),
    last_login_at: row.last_login_at ? String(row.last_login_at) : null,
  };
}

export function hasRole(user: AuthUser, ...roles: Role[]): boolean {
  return roles.some((r) => user.roles.includes(r));
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const sessionId = req.cookies?.[config.sessionCookieName];
    if (!sessionId || typeof sessionId !== 'string') {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, user_id, expires_at FROM sessions WHERE id = ?`,
      [sessionId]
    );
    const session = rows[0];
    if (!session || new Date(String(session.expires_at)).getTime() < Date.now()) {
      res.clearCookie(config.sessionCookieName, { path: '/' });
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    const user = await loadAuthUser(Number(session.user_id));
    if (!user) {
      res.clearCookie(config.sessionCookieName, { path: '/' });
      res.status(401).json({ error: 'Account inactive or not found.' });
      return;
    }

    req.user = user;
    req.sessionId = String(session.id);
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasRole(req.user, ...roles)) {
      res.status(403).json({ error: `Requires role: ${roles.join(' or ')}` });
      return;
    }
    next();
  };
}
