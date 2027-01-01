import { Router } from 'express';
import type mysql from 'mysql2/promise';
import { z } from 'zod';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  buildBrandedEmail,
  runMorningDigest,
  runSlaReminderSweep,
  sendLoggedEmail,
} from '../services/mailer.js';

export const emailRouter = Router();

// Admin: view SMTP status & recent email log
emailRouter.get('/status', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (_req, res, next) => {
  try {
    const [logs] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id, module, record_id, stage_key, reminder_type, recipient_email, subject, status, error_message, created_at
       FROM email_logs
       ORDER BY id DESC
       LIMIT 25`
    );
    res.json({
      configured: config.isSmtpConfigured(),
      host: config.smtp.host || null,
      port: config.smtp.port,
      user: config.smtp.user || null,
      from: config.smtp.from,
      cronProtected: Boolean(config.cronSecret),
      recentLogs: logs,
    });
  } catch (err) {
    next(err);
  }
});

// Admin: send a live test email
emailRouter.post('/test', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (req, res) => {
  const parsed = z.object({ to: z.string().email().optional() }).safeParse(req.body ?? {});
  const to = parsed.success && parsed.data.to ? parsed.data.to : req.user!.primary_email;
  const html = buildBrandedEmail({
    eyebrow: 'SMTP Verification Test',
    headline: 'Vulcan Ops Email is Live',
    intro: `This is a test notification sent from the Vulcan Group Unified Operations Portal via Google Workspace SMTP.`,
    rows: [
      { label: 'Sender', value: config.smtp.from },
      { label: 'Recipient', value: to },
      { label: 'Environment', value: config.nodeEnv },
    ],
    ctaLabel: 'Open Operations Portal',
    ctaUrl: config.appUrl,
  });

  const result = await sendLoggedEmail({
    module: 'SYSTEM',
    recordId: 0,
    stageKey: String(Date.now()),
    reminderType: 'TEST',
    to,
    subject: '[Vulcan Ops] SMTP Test Email',
    html,
    skipDedupe: true,
  });

  if (!result.sent) {
    res.status(result.skipped ? 503 : 500).json({ error: result.error || 'Could not send test email.' });
    return;
  }
  res.json({ ok: true, to });
});

// Manual trigger from Admin console
emailRouter.post('/sweep', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (_req, res, next) => {
  try {
    const result = await runSlaReminderSweep({ forceOutsideHours: true });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

emailRouter.post('/digest', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (_req, res, next) => {
  try {
    const result = await runMorningDigest();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Cron-protected endpoints (for Hostinger hPanel Cron Jobs using ?secret= or x-cron-secret header)
function verifyCronSecret(req: import('express').Request, res: import('express').Response): boolean {
  if (!config.cronSecret) {
    res.status(503).json({ error: 'CRON_SECRET is not configured on the server.' });
    return false;
  }
  const provided = String(req.headers['x-cron-secret'] || req.query.secret || '');
  if (provided !== config.cronSecret) {
    res.status(401).json({ error: 'Invalid cron secret.' });
    return false;
  }
  return true;
}

emailRouter.all('/cron/sla-sweep', async (req, res, next) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json(await runSlaReminderSweep());
  } catch (err) {
    next(err);
  }
});

emailRouter.all('/cron/morning-digest', async (req, res, next) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json(await runMorningDigest());
  } catch (err) {
    next(err);
  }
});
