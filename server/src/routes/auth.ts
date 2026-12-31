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

// Public auth configuration (Client ID + allowed corporate domains)
authRouter.get('/config', async (_req, res) => {
  if (!config.isDbConfigured()) {
    res.json({
      googleClientId: config.googleClientId,
      allowedDomains: ['vulcan.com.gh', 'saahene.com', 'vnrltd.com', 'americanpaintsgh.com'],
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
      allowedDomains: ['vulcan.com.gh', 'saahene.com', 'vnrltd.com', 'americanpaintsgh.com'],
    });
  }
});

// Verify Google Identity Services ID token & enforce Workspace domain allowlist
authRouter.post('/google', async (req, res, next) => {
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

    // Strict Workspace domain allowlist check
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

    // Check if this is the very first user ever signing in (bootstrap System Admin)
    const [countRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM users`
    );
    const totalUsers = Number(countRows[0]?.cnt ?? 0);

    let matchedUserId: number | null = null;

    if (totalUsers === 0) {
      const [allEntities] = await pool.query<mysql.RowDataPacket[]>(`SELECT id FROM entities`);
      const [insertRes] = await pool.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (google_sub, primary_email, aliases_json, name, job_title, avatar_url, active, last_login_at)
         VALUES (?, ?, '[]', ?, 'System Administrator', ?, 1, ?)`,
        [
          payload.sub ?? null,
          email,
          payload.name ?? email.split('@')[0],
          payload.picture ?? null,
          nowSql(),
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
        `SELECT id, google_sub, primary_email, aliases_json, active FROM users`
      );
      const found = allUsers.find(
        (u) =>
          (payload.sub && u.google_sub === payload.sub) ||
          String(u.primary_email).toLowerCase() === email ||
          parseAliases(u.aliases_json).some((a) => a.toLowerCase() === email)
      );

      if (!found) {
        res.status(403).json({
          error: `${email} is not provisioned yet. Ask your System Admin to add your email in the portal.`,
        });
        return;
      }
      if (!found.active) {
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
