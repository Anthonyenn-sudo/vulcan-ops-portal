import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import type mysql from 'mysql2/promise';
import { z } from 'zod';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { loadAuthUser, parseAliases, requireAuth } from '../middleware/auth.js';

export const authRouter = Router();

const googleClient = new OAuth2Client(config.googleClientId);

function nowSql(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

async function createSession(userId: number): Promise<string> {
  const pool = getPool();
  const sessionId = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + config.sessionMaxAgeMs)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);
  await pool.execute(
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    [sessionId, userId, expiresAt, nowSql()]
  );
  return sessionId;
}

function setSessionCookie(res: Response, sessionId: string) {
  res.cookie(config.sessionCookieName, sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: config.sessionMaxAgeMs,
    path: '/',
  });
}

// Public auth configuration
authRouter.get('/config', async (_req, res) => {
  if (!config.isDbConfigured()) {
    res.json({
      googleClientId: config.googleClientId,
      allowedDomains: [
        'vulcan.com.gh',
        'saahene.com',
        'vnrltd.com',
        'americanpaintsgh.com',
        'americanpaintsghana.com',
      ],
    });
    return;
  }
  try {
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT domain FROM allowed_domains WHERE active = 1 ORDER BY domain ASC`
    );
    res.json({
      googleClientId: config.googleClientId,
      allowedDomains: rows.map((r) => String(r.domain)),
    });
  } catch {
    res.json({
      googleClientId: config.googleClientId,
      allowedDomains: [
        'vulcan.com.gh',
        'saahene.com',
        'vnrltd.com',
        'americanpaintsgh.com',
        'americanpaintsghana.com',
      ],
    });
  }
});

// Public preview of a pending invite token (for /invite/:token acceptance page)
authRouter.get('/invite/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token || '').trim();
    if (token.length < 16) {
      res.status(404).json({ error: 'Invalid invite link.' });
      return;
    }
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, name, primary_email, aliases_json, job_title, status, invite_expires_at
       FROM users WHERE invite_token = ?`,
      [token]
    );
    const u = rows[0];
    if (!u) {
      res.status(404).json({ error: 'This invite link is invalid or has already been used.' });
      return;
    }
    const expired =
      u.invite_expires_at && new Date(String(u.invite_expires_at)).getTime() < Date.now();
    if (expired) {
      res.status(410).json({ error: 'This invite link has expired. Ask your System Admin to resend it.' });
      return;
    }
    if (u.status !== 'INVITED') {
      res.status(409).json({ error: 'This invite is no longer active.' });
      return;
    }

    const [ents] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT e.code, e.name, e.accent_hex FROM user_entities ue JOIN entities e ON e.id = ue.entity_id WHERE ue.user_id = ? ORDER BY e.id ASC`,
      [u.id]
    );
    const [roles] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT role FROM user_roles WHERE user_id = ? ORDER BY role ASC`,
      [u.id]
    );

    res.json({
      googleClientId: config.googleClientId,
      invite: {
        name: String(u.name),
        primary_email: String(u.primary_email),
        aliases: parseAliases(u.aliases_json),
        job_title: String(u.job_title),
        expires_at: u.invite_expires_at ? String(u.invite_expires_at) : null,
        entities: ents,
        roles: roles.map((r) => String(r.role)),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Accept an invite by signing in with the matching Google Workspace account
authRouter.post('/invite/accept', async (req, res) => {
  try {
    const parsed = z
      .object({ token: z.string().min(16), credential: z.string().min(20) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Missing invite token or Google sign-in credential.' });
      return;
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: parsed.data.credential,
      audience: config.googleClientId,
    });
    const payload = ticket.getPayload();
    if (!payload?.email || !payload.email_verified) {
      res.status(401).json({ error: 'Your Google account email is not verified.' });
      return;
    }

    const email = payload.email.toLowerCase();
    const domain = email.split('@')[1] ?? '';
    const pool = getPool();

    const [domainRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM allowed_domains WHERE LOWER(domain) = ? AND active = 1`,
      [domain]
    );
    if (domainRows.length === 0) {
      res.status(403).json({
        error: `Access denied: @${domain} is not an authorized Vulcan Group Workspace domain.`,
      });
      return;
    }

    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, primary_email, aliases_json, status, invite_expires_at FROM users WHERE invite_token = ?`,
      [parsed.data.token]
    );
    const invited = rows[0];
    if (!invited || invited.status !== 'INVITED') {
      res.status(404).json({ error: 'This invite link is invalid or has already been used.' });
      return;
    }
    if (
      invited.invite_expires_at &&
      new Date(String(invited.invite_expires_at)).getTime() < Date.now()
    ) {
      res.status(410).json({ error: 'This invite link has expired. Ask your System Admin to resend it.' });
      return;
    }

    const allowedEmails = [
      String(invited.primary_email).toLowerCase(),
      ...parseAliases(invited.aliases_json).map((a) => a.toLowerCase()),
    ];
    if (!allowedEmails.includes(email)) {
      res.status(403).json({
        error: `You signed in with ${email}, but this invite is for ${invited.primary_email}. Please sign in with the invited Google Workspace account (or ask Admin to add your email as an alias).`,
      });
      return;
    }

    const now = nowSql();
    await pool.execute(
      `UPDATE users
       SET status = 'ACTIVE', active = 1, google_sub = ?, avatar_url = COALESCE(?, avatar_url),
           invite_token = NULL, invite_expires_at = NULL, accepted_at = ?, last_login_at = ?
       WHERE id = ? AND status = 'INVITED'`,
      [payload.sub ?? null, payload.picture ?? null, now, now, invited.id]
    );

    const user = await loadAuthUser(Number(invited.id));
    if (!user) {
      res.status(500).json({ error: 'Could not activate account.' });
      return;
    }

    const sessionId = await createSession(user.id);
    setSessionCookie(res, sessionId);
    res.json({ user });
  } catch (err) {
    console.error('[Invite Accept Error]', err instanceof Error ? err.message : err);
    res.status(401).json({ error: 'Invite verification failed. Please try again.' });
  }
});

// Standard sign-in for already-ACTIVE users (first user ever bootstraps as System Admin)
authRouter.post('/google', async (req, res) => {
  try {
    const parsed = z.object({ credential: z.string().min(20) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Missing Google sign-in credential.' });
      return;
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: parsed.data.credential,
      audience: config.googleClientId,
    });
    const payload = ticket.getPayload();
    if (!payload?.email || !payload.email_verified) {
      res.status(401).json({ error: 'Your Google account email is not verified.' });
      return;
    }

    const email = payload.email.toLowerCase();
    const domain = email.split('@')[1] ?? '';
    const pool = getPool();

    const [domainRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM allowed_domains WHERE LOWER(domain) = ? AND active = 1`,
      [domain]
    );
    if (domainRows.length === 0) {
      res.status(403).json({
        error: `Access denied: @${domain} is not an authorized Vulcan Group Workspace domain.`,
      });
      return;
    }

    const [countRows] = await pool.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS cnt FROM users`);
    const totalUsers = Number(countRows[0]?.cnt ?? 0);

    let matchedUserId: number | null = null;

    if (totalUsers === 0) {
      const [allEntities] = await pool.query<mysql.RowDataPacket[]>(`SELECT id FROM entities`);
      const now = nowSql();
      const [insertRes] = await pool.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (google_sub, primary_email, aliases_json, name, job_title, avatar_url, active, status, accepted_at, last_login_at)
         VALUES (?, ?, '[]', ?, 'System Administrator', ?, 1, 'ACTIVE', ?, ?)`,
        [
          payload.sub ?? null,
          email,
          payload.name ?? email.split('@')[0],
          payload.picture ?? null,
          now,
          now,
        ]
      );
      matchedUserId = insertRes.insertId;
      for (const e of allEntities) {
        await pool.execute(`INSERT INTO user_entities (user_id, entity_id) VALUES (?, ?)`, [
          matchedUserId,
          Number(e.id),
        ]);
      }
      for (const role of ['STAFF', 'SENIOR_MGMT', 'SYS_ADMIN']) {
        await pool.execute(`INSERT INTO user_roles (user_id, role) VALUES (?, ?)`, [
          matchedUserId,
          role,
        ]);
      }
    } else {
      const [allUsers] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT id, google_sub, primary_email, aliases_json, active, status FROM users`
      );
      const found = allUsers.find(
        (u) =>
          (payload.sub && u.google_sub === payload.sub) ||
          String(u.primary_email).toLowerCase() === email ||
          parseAliases(u.aliases_json).some((a) => a.toLowerCase() === email)
      );

      if (!found) {
        res.status(403).json({
          error: `This platform is invite-only. ${email} has not been invited yet — please contact your System Admin.`,
        });
        return;
      }
      if (found.status === 'INVITED') {
        res.status(403).json({
          error: `Your account has a pending invite. Please open the invite link sent by your System Admin to accept and activate your access.`,
        });
        return;
      }
      if (!found.active || found.status === 'DISABLED') {
        res.status(403).json({ error: 'This account has been deactivated. Contact System Admin.' });
        return;
      }

      matchedUserId = Number(found.id);
      await pool.execute(
        `UPDATE users SET google_sub = COALESCE(google_sub, ?), avatar_url = COALESCE(?, avatar_url), last_login_at = ? WHERE id = ?`,
        [payload.sub ?? null, payload.picture ?? null, nowSql(), matchedUserId]
      );
    }

    const user = await loadAuthUser(matchedUserId);
    if (!user) {
      res.status(403).json({ error: 'Unable to load user profile.' });
      return;
    }

    const sessionId = await createSession(user.id);
    setSessionCookie(res, sessionId);
    res.json({ user, bootstrapped: totalUsers === 0 });
  } catch (err) {
    console.error('[Auth Error]', err instanceof Error ? err.message : err);
    res.status(401).json({ error: 'Google sign-in verification failed. Please try again.' });
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const sessionId = req.cookies?.[config.sessionCookieName];
    if (sessionId && config.isDbConfigured()) {
      await getPool().execute(`DELETE FROM sessions WHERE id = ?`, [sessionId]);
    }
    res.clearCookie(config.sessionCookieName, { path: '/' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
