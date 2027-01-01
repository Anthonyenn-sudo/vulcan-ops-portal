import crypto from 'node:crypto';
import { Router } from 'express';
import type mysql from 'mysql2/promise';
import { z } from 'zod';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { loadAuthUser, parseAliases, requireAuth, requireRole } from '../middleware/auth.js';
import { sendInviteEmail } from '../services/mailer.js';

export const adminRouter = Router();

const INVITE_TTL_DAYS = 7;

function makeInviteExpirySql(): string {
  return new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
}

function makeInviteToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

function buildInviteUrl(req: import('express').Request, token: string): string {
  const origin = config.isProd
    ? config.appUrl.replace(/\/$/, '')
    : (req.headers.origin as string) || config.appUrl.replace(/\/$/, '');
  return `${origin}/invite/${token}`;
}

/**
 * Ensures an email (primary or alias) is not already bound to another user account.
 */
async function findEmailConflict(
  emails: string[],
  excludeUserId?: number
): Promise<{ email: string; existingName: string } | null> {
  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, name, primary_email, aliases_json FROM users`
  );
  const targets = new Set(emails.map((e) => e.toLowerCase().trim()).filter(Boolean));
  for (const r of rows) {
    if (excludeUserId && Number(r.id) === excludeUserId) continue;
    const primary = String(r.primary_email).toLowerCase();
    const aliases = parseAliases(r.aliases_json).map((a) => a.toLowerCase());
    for (const candidate of [primary, ...aliases]) {
      if (targets.has(candidate)) {
        return { email: candidate, existingName: String(r.name) };
      }
    }
  }
  return null;
}

// Reference entities for authenticated users
adminRouter.get('/entities', requireAuth, async (_req, res, next) => {
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id, code, name, accent_hex, scope_summary FROM entities ORDER BY id ASC`
    );
    res.json({ entities: rows });
  } catch (err) {
    next(err);
  }
});

// Allowed Workspace domains
adminRouter.get('/domains', requireAuth, async (_req, res, next) => {
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT d.id, d.domain, d.entity_id, d.active, e.code AS entity_code
       FROM allowed_domains d
       LEFT JOIN entities e ON e.id = d.entity_id
       ORDER BY d.active DESC, d.domain ASC`
    );
    res.json({ domains: rows.map((r) => ({ ...r, active: Boolean(r.active) })) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/domains', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (req, res, next) => {
  try {
    const parsed = z
      .object({
        domain: z.string().min(3).max(120),
        entity_id: z.number().int().positive().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid corporate domain.' });
      return;
    }
    const clean = parsed.data.domain.replace(/^@/, '').trim().toLowerCase();
    await getPool().execute(
      `INSERT INTO allowed_domains (domain, entity_id, active) VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE active = 1, entity_id = VALUES(entity_id)`,
      [clean, parsed.data.entity_id ?? null]
    );
    res.status(201).json({ domain: clean });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/domains/:id', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!parsed.success || !Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid input.' });
      return;
    }
    await getPool().execute(`UPDATE allowed_domains SET active = ? WHERE id = ?`, [
      parsed.data.active ? 1 : 0,
      id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// List all users (including invite status & link metadata)
adminRouter.get('/users', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT', 'ADMIN'), async (req, res, next) => {
  try {
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM users ORDER BY active DESC, name ASC`
    );
    const users = await Promise.all(
      rows.map(async (r) => {
        const [uRows] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT id, primary_email, aliases_json, name, job_title, avatar_url, active, status,
                  invite_token, invite_expires_at, accepted_at, last_login_at
           FROM users WHERE id = ?`,
          [r.id]
        );
        const u = uRows[0];
        const [ents] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT e.id, e.code FROM user_entities ue JOIN entities e ON e.id = ue.entity_id WHERE ue.user_id = ? ORDER BY e.id ASC`,
          [r.id]
        );
        const [roles] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT role FROM user_roles WHERE user_id = ? ORDER BY role ASC`,
          [r.id]
        );
        const token = u.invite_token ? String(u.invite_token) : null;
        return {
          id: Number(u.id),
          primary_email: String(u.primary_email),
          aliases: parseAliases(u.aliases_json),
          name: String(u.name),
          job_title: String(u.job_title),
          avatar_url: u.avatar_url ? String(u.avatar_url) : null,
          active: Boolean(u.active),
          status: u.status ? String(u.status) : 'ACTIVE',
          invite_url: token ? buildInviteUrl(req, token) : null,
          invite_expires_at: u.invite_expires_at ? String(u.invite_expires_at) : null,
          accepted_at: u.accepted_at ? String(u.accepted_at) : null,
          last_login_at: u.last_login_at ? String(u.last_login_at) : null,
          entity_ids: ents.map((e) => Number(e.id)),
          entity_codes: ents.map((e) => String(e.code)),
          roles: roles.map((ro) => String(ro.role)),
        };
      })
    );
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

const roleEnum = z.enum(['STAFF', 'ADMIN', 'GM', 'SENIOR_MGMT', 'FINANCE', 'SYS_ADMIN']);

const createUserSchema = z.object({
  primary_email: z.string().email(),
  aliases: z.array(z.string().email()).default([]),
  name: z.string().min(2).max(140),
  job_title: z.string().min(2).max(140).default('Team Member'),
  entity_ids: z.array(z.number().int().positive()).min(1),
  roles: z.array(roleEnum).min(1),
});

// Invite-only onboarding: creates an INVITED record + single-use 7-day invite token
adminRouter.post('/users', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Check name, email, entities, and roles.' });
      return;
    }
    const d = parsed.data;
    const email = d.primary_email.toLowerCase().trim();
    const aliases = d.aliases.map((a) => a.toLowerCase().trim()).filter((a) => a !== email);
    const domain = email.split('@')[1] ?? '';
    const pool = getPool();

    const [domainCheck] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM allowed_domains WHERE LOWER(domain) = ? AND active = 1`,
      [domain]
    );
    if (domainCheck.length === 0) {
      res.status(400).json({ error: `@${domain} is not an active allowed Workspace domain.` });
      return;
    }

    // Check alias domains too
    for (const alias of aliases) {
      const aDomain = alias.split('@')[1] ?? '';
      const [aCheck] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT id FROM allowed_domains WHERE LOWER(domain) = ? AND active = 1`,
        [aDomain]
      );
      if (aCheck.length === 0) {
        res.status(400).json({ error: `Alias domain @${aDomain} is not an active allowed Workspace domain.` });
        return;
      }
    }

    // Prevent duplicate accounts across BOTH primary emails and aliases
    const conflict = await findEmailConflict([email, ...aliases]);
    if (conflict) {
      res.status(409).json({
        error: `${conflict.email} is already linked to ${conflict.existingName}. One person can only have one account — add secondary addresses as aliases on their existing profile.`,
      });
      return;
    }

    const token = makeInviteToken();
    const expiresAt = makeInviteExpirySql();

    const [insertRes] = await pool.execute<mysql.ResultSetHeader>(
      `INSERT INTO users (primary_email, aliases_json, name, job_title, active, status, invite_token, invite_expires_at, invited_by)
       VALUES (?, ?, ?, ?, 1, 'INVITED', ?, ?, ?)`,
      [email, JSON.stringify(aliases), d.name.trim(), d.job_title.trim(), token, expiresAt, req.user!.id]
    );
    const uid = insertRes.insertId;
    for (const eid of d.entity_ids) {
      await pool.execute(`INSERT INTO user_entities (user_id, entity_id) VALUES (?, ?)`, [uid, eid]);
    }
    for (const role of d.roles) {
      await pool.execute(`INSERT INTO user_roles (user_id, role) VALUES (?, ?)`, [uid, role]);
    }

    const inviteUrl = buildInviteUrl(req, token);
    const emailResult = await sendInviteEmail({
      name: d.name.trim(),
      to: email,
      inviteUrl,
      expiresAt,
      isResend: false,
    });
    res.status(201).json({
      user: await loadAuthUser(uid),
      inviteUrl,
      expiresAt,
      emailSent: emailResult.sent,
    });
  } catch (err) {
    next(err);
  }
});

// Regenerate invite link for an INVITED (or DISABLED) user
adminRouter.post('/users/:id/resend-invite', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (req, res, next) => {
  try {
    const uid = Number(req.params.id);
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, status, name, primary_email FROM users WHERE id = ?`,
      [uid]
    );
    const target = rows[0];
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.status === 'ACTIVE') {
      res.status(409).json({ error: 'This user has already accepted their invite and is active.' });
      return;
    }

    const token = makeInviteToken();
    const expiresAt = makeInviteExpirySql();
    await pool.execute(
      `UPDATE users SET status = 'INVITED', active = 1, invite_token = ?, invite_expires_at = ?, invited_by = ? WHERE id = ?`,
      [token, expiresAt, req.user!.id, uid]
    );
    const inviteUrl = buildInviteUrl(req, token);
    const emailResult = await sendInviteEmail({
      name: String(target.name),
      to: String(target.primary_email),
      inviteUrl,
      expiresAt,
      isResend: true,
    });
    res.json({
      inviteUrl,
      expiresAt,
      name: String(target.name),
      primary_email: String(target.primary_email),
      emailSent: emailResult.sent,
    });
  } catch (err) {
    next(err);
  }
});

// Revoke a pending invite or deactivate user
adminRouter.post('/users/:id/revoke-invite', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (req, res, next) => {
  try {
    const uid = Number(req.params.id);
    if (uid === req.user!.id) {
      res.status(400).json({ error: 'You cannot revoke your own active account.' });
      return;
    }
    await getPool().execute(
      `UPDATE users SET status = 'DISABLED', active = 0, invite_token = NULL, invite_expires_at = NULL WHERE id = ?`,
      [uid]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/users/:id', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (req, res, next) => {
  try {
    const uid = Number(req.params.id);
    const parsed = createUserSchema
      .partial()
      .extend({ active: z.boolean().optional() })
      .safeParse(req.body);
    if (!parsed.success || !Number.isInteger(uid)) {
      res.status(400).json({ error: 'Invalid update payload.' });
      return;
    }
    const d = parsed.data;
    const pool = getPool();

    if (d.aliases) {
      const conflict = await findEmailConflict(d.aliases, uid);
      if (conflict) {
        res.status(409).json({
          error: `${conflict.email} is already linked to ${conflict.existingName}.`,
        });
        return;
      }
    }

    if (d.name !== undefined || d.job_title !== undefined || d.active !== undefined || d.aliases !== undefined) {
      const [rows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT name, job_title, active, aliases_json FROM users WHERE id = ?`,
        [uid]
      );
      const cur = rows[0];
      if (!cur) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      await pool.execute(
        `UPDATE users SET name = ?, job_title = ?, active = ?, aliases_json = ? WHERE id = ?`,
        [
          d.name ?? cur.name,
          d.job_title ?? cur.job_title,
          d.active === undefined ? cur.active : d.active ? 1 : 0,
          d.aliases ? JSON.stringify(d.aliases.map((a) => a.toLowerCase().trim())) : cur.aliases_json,
          uid,
        ]
      );
    }

    if (d.entity_ids) {
      await pool.execute(`DELETE FROM user_entities WHERE user_id = ?`, [uid]);
      for (const eid of d.entity_ids) {
        await pool.execute(`INSERT INTO user_entities (user_id, entity_id) VALUES (?, ?)`, [uid, eid]);
      }
    }

    if (d.roles) {
      await pool.execute(`DELETE FROM user_roles WHERE user_id = ?`, [uid]);
      for (const role of d.roles) {
        await pool.execute(`INSERT INTO user_roles (user_id, role) VALUES (?, ?)`, [uid, role]);
      }
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
