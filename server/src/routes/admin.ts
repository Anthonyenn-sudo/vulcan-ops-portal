import { Router } from 'express';
import type mysql from 'mysql2/promise';
import { z } from 'zod';
import { getPool } from '../db/pool.js';
import { loadAuthUser, requireAuth, requireRole } from '../middleware/auth.js';

export const adminRouter = Router();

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

// List all users (Admin / Exec / Admin Mgr)
adminRouter.get('/users', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT', 'ADMIN'), async (_req, res, next) => {
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id FROM users ORDER BY active DESC, name ASC`
    );
    const users = await Promise.all(
      rows.map(async (r) => {
        const pool = getPool();
        const [uRows] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT id, primary_email, aliases_json, name, job_title, avatar_url, active, last_login_at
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
        return {
          id: Number(u.id),
          primary_email: String(u.primary_email),
          aliases: JSON.parse(String(u.aliases_json || '[]')),
          name: String(u.name),
          job_title: String(u.job_title),
          avatar_url: u.avatar_url ? String(u.avatar_url) : null,
          active: Boolean(u.active),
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

adminRouter.post('/users', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Check name, email, entities, and roles.' });
      return;
    }
    const d = parsed.data;
    const email = d.primary_email.toLowerCase().trim();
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

    const [insertRes] = await pool.execute<mysql.ResultSetHeader>(
      `INSERT INTO users (primary_email, aliases_json, name, job_title, active) VALUES (?, ?, ?, ?, 1)`,
      [email, JSON.stringify(d.aliases.map((a) => a.toLowerCase().trim())), d.name.trim(), d.job_title.trim()]
    );
    const uid = insertRes.insertId;
    for (const eid of d.entity_ids) {
      await pool.execute(`INSERT INTO user_entities (user_id, entity_id) VALUES (?, ?)`, [uid, eid]);
    }
    for (const role of d.roles) {
      await pool.execute(`INSERT INTO user_roles (user_id, role) VALUES (?, ?)`, [uid, role]);
    }

    res.status(201).json({ user: await loadAuthUser(uid) });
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
