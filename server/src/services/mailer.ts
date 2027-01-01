import nodemailer, { type Transporter } from 'nodemailer';
import type mysql from 'mysql2/promise';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { formatUtcDateTime, isWithinBusinessHours } from './sla.js';

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!config.isSmtpConfigured()) return null;
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: {
        user: config.smtp.user,
        pass: config.smtp.pass,
      },
    });
  }
  return cachedTransporter;
}

export function buildBrandedEmail(opts: {
  eyebrow: string;
  headline: string;
  intro: string;
  rows?: { label: string; value: string }[];
  ctaLabel?: string;
  ctaUrl?: string;
  tone?: 'default' | 'warning' | 'urgent';
}): string {
  const accent =
    opts.tone === 'urgent' ? '#BE123C' : opts.tone === 'warning' ? '#B45309' : '#065F46';
  const rowsHtml = (opts.rows ?? [])
    .map(
      (r) => `
      <tr>
        <td style="padding:8px 0;color:#64748b;font-size:12px;width:36%;border-bottom:1px solid #f1f5f9;">${r.label}</td>
        <td style="padding:8px 0;color:#0f172a;font-size:13px;font-weight:600;border-bottom:1px solid #f1f5f9;">${r.value}</td>
      </tr>`
    )
    .join('');

  const ctaHtml =
    opts.ctaUrl && opts.ctaLabel
      ? `<div style="margin-top:24px;">
           <a href="${opts.ctaUrl}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:12px 22px;border-radius:999px;">
             ${opts.ctaLabel} &rarr;
           </a>
         </div>`
      : '';

  return `
  <!doctype html>
  <html>
    <body style="margin:0;padding:0;background:#eceef2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 14px;">
        <tr>
          <td align="center">
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e2e8f0;">
              <tr>
                <td style="background:${accent};padding:18px 26px;color:#ffffff;">
                  <div style="font-size:10px;letter-spacing:0.14em;text-transform:uppercase;opacity:0.85;font-weight:700;">${opts.eyebrow}</div>
                  <div style="font-size:19px;font-weight:800;margin-top:4px;line-height:1.25;">${opts.headline}</div>
                </td>
              </tr>
              <tr>
                <td style="padding:24px 26px;">
                  <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#334155;">${opts.intro}</p>
                  ${rowsHtml ? `<table width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>` : ''}
                  ${ctaHtml}
                  <p style="margin:26px 0 0;padding-top:14px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;">
                    Vulcan Group Unified Operations Portal &middot; Automated notification
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
  </html>`;
}

export async function sendLoggedEmail(opts: {
  module: string;
  recordId: number;
  stageKey: string;
  reminderType: 'INSTANT' | 'NUDGE_50' | 'WARNING_2H' | 'OVERDUE_ESCALATION' | 'DIGEST' | 'TEST';
  to: string;
  cc?: string[];
  subject: string;
  html: string;
  skipDedupe?: boolean;
}): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
  const pool = getPool();
  const recipient = opts.to.toLowerCase().trim();
  if (!recipient) return { sent: false, error: 'Empty recipient' };

  if (!opts.skipDedupe) {
    const [existing] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM email_logs
       WHERE module = ? AND record_id = ? AND stage_key = ? AND reminder_type = ? AND recipient_email = ?`,
      [opts.module, opts.recordId, opts.stageKey, opts.reminderType, recipient]
    );
    if (existing.length > 0) return { sent: false, skipped: true };
  }

  const transporter = getTransporter();
  if (!transporter) {
    await pool.execute(
      `INSERT IGNORE INTO email_logs (module, record_id, stage_key, reminder_type, recipient_email, subject, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, 'SKIPPED_NO_SMTP', 'SMTP credentials not configured')`,
      [opts.module, opts.recordId, opts.stageKey, opts.reminderType, recipient, opts.subject]
    );
    return { sent: false, skipped: true, error: 'SMTP not configured' };
  }

  try {
    await transporter.sendMail({
      from: config.smtp.from,
      to: recipient,
      cc: opts.cc && opts.cc.length > 0 ? opts.cc : undefined,
      subject: opts.subject,
      html: opts.html,
    });
    await pool.execute(
      `INSERT IGNORE INTO email_logs (module, record_id, stage_key, reminder_type, recipient_email, subject, status)
       VALUES (?, ?, ?, ?, ?, ?, 'SENT')`,
      [opts.module, opts.recordId, opts.stageKey, opts.reminderType, recipient, opts.subject]
    );
    return { sent: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[Mailer Error]', recipient, message);
    await pool.execute(
      `INSERT IGNORE INTO email_logs (module, record_id, stage_key, reminder_type, recipient_email, subject, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, 'FAILED', ?)`,
      [opts.module, opts.recordId, opts.stageKey, opts.reminderType, recipient, opts.subject, message]
    );
    return { sent: false, error: message };
  }
}

async function getUsersByRole(role: string): Promise<{ id: number; name: string; email: string }[]> {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT u.id, u.name, u.primary_email AS email
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     WHERE ur.role = ? AND u.active = 1 AND u.status = 'ACTIVE'`,
    [role]
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name), email: String(r.email) }));
}

export async function getStageRecipients(
  status: string,
  requesterId: number
): Promise<{ name: string; email: string }[]> {
  if (status === 'PENDING_QUOTE_SELECTION') return getUsersByRole('SENIOR_MGMT');
  if (status === 'PENDING_GM_APPROVAL') return getUsersByRole('GM');
  if (status === 'WITH_FINANCE') return getUsersByRole('FINANCE');
  if (status === 'QUOTE_SELECTED' || status === 'RETURNED_FOR_EDIT') {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT name, primary_email AS email FROM users WHERE id = ? AND active = 1`,
      [requesterId]
    );
    return rows.map((r) => ({ name: String(r.name), email: String(r.email) }));
  }
  return [];
}

function stageActionLabel(status: string): string {
  switch (status) {
    case 'PENDING_QUOTE_SELECTION':
      return 'Select Winning Quote';
    case 'QUOTE_SELECTED':
      return 'Complete Finance Memo Draft';
    case 'RETURNED_FOR_EDIT':
      return 'Revise & Resubmit Request';
    case 'PENDING_GM_APPROVAL':
      return 'GM Review & Lock PDF';
    case 'WITH_FINANCE':
      return 'Process Payment & Close';
    default:
      return 'Review Memo';
  }
}

/**
 * Fires T=0 instant email to the next approver(s) when a procurement request advances stage.
 */
export async function notifyProcurementStageChange(requestId: number): Promise<void> {
  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT pr.id, pr.title, pr.status, pr.priority, pr.requester_id, pr.stage_due_at,
            u.name AS requester_name, e.code AS entity_code, fm.ref_code
     FROM procurement_requests pr
     JOIN users u ON u.id = pr.requester_id
     LEFT JOIN entities e ON e.id = pr.entity_id
     LEFT JOIN finance_memos fm ON fm.request_id = pr.id
     WHERE pr.id = ?`,
    [requestId]
  );
  const pr = rows[0];
  if (!pr) return;

  const recipients = await getStageRecipients(String(pr.status), Number(pr.requester_id));
  if (recipients.length === 0) return;

  const code = pr.ref_code ? String(pr.ref_code) : pr.entity_code ? String(pr.entity_code) : 'GRP';
  const actionLabel = stageActionLabel(String(pr.status));
  const deepUrl = `${config.appUrl.replace(/\/$/, '')}/memos?id=${pr.id}`;
  const dueText = pr.stage_due_at ? formatUtcDateTime(String(pr.stage_due_at)) : 'Within 24 working hours';
  const isUrgent = pr.priority === 'URGENT';

  const html = buildBrandedEmail({
    eyebrow: `${code} · ${isUrgent ? 'URGENT' : 'ACTION REQUIRED'}`,
    headline: actionLabel,
    intro: `A procurement item is waiting on your action in the Vulcan Group Operations Portal.`,
    rows: [
      { label: 'Request', value: String(pr.title) },
      { label: 'Entity / Ref', value: code },
      { label: 'Requested By', value: String(pr.requester_name) },
      { label: 'Priority', value: String(pr.priority) },
      { label: 'Stage Due By', value: dueText },
    ],
    ctaLabel: 'Open Request',
    ctaUrl: deepUrl,
    tone: isUrgent ? 'urgent' : 'default',
  });

  const subject = `[${code}]${isUrgent ? ' URGENT:' : ''} ${actionLabel} — ${pr.title}`;
  await Promise.all(
    recipients.map((rec) =>
      sendLoggedEmail({
        module: 'PROCUREMENT',
        recordId: Number(pr.id),
        stageKey: `${pr.status}`,
        reminderType: 'INSTANT',
        to: rec.email,
        subject,
        html,
      })
    )
  );
}

/**
 * Business-hours SLA sweep (50% nudge, 2h warning, overdue escalation w/ CC to requester + exec).
 */
export async function runSlaReminderSweep(opts?: { forceOutsideHours?: boolean }): Promise<{
  checked: number;
  sent: number;
  skippedOutsideHours?: boolean;
}> {
  const now = new Date();
  if (!opts?.forceOutsideHours && !isWithinBusinessHours(now)) {
    return { checked: 0, sent: 0, skippedOutsideHours: true };
  }

  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT pr.id, pr.title, pr.status, pr.priority, pr.requester_id, pr.stage_entered_at, pr.stage_due_at,
            u.name AS requester_name, u.primary_email AS requester_email,
            e.code AS entity_code, fm.ref_code
     FROM procurement_requests pr
     JOIN users u ON u.id = pr.requester_id
     LEFT JOIN entities e ON e.id = pr.entity_id
     LEFT JOIN finance_memos fm ON fm.request_id = pr.id
     WHERE pr.status IN ('PENDING_QUOTE_SELECTION', 'QUOTE_SELECTED', 'PENDING_GM_APPROVAL', 'RETURNED_FOR_EDIT', 'WITH_FINANCE')
       AND pr.stage_due_at IS NOT NULL`
  );

  let sent = 0;
  const execs = await getUsersByRole('SENIOR_MGMT');

  for (const pr of rows) {
    const enteredMs = pr.stage_entered_at
      ? new Date(String(pr.stage_entered_at).replace(' ', 'T') + 'Z').getTime()
      : now.getTime() - 3_600_000;
    const dueMs = new Date(String(pr.stage_due_at).replace(' ', 'T') + 'Z').getTime();
    if (Number.isNaN(dueMs)) continue;

    const totalMs = Math.max(3_600_000, dueMs - enteredMs);
    const remainingMs = dueMs - now.getTime();
    const elapsedRatio = (now.getTime() - enteredMs) / totalMs;

    let reminderType: 'NUDGE_50' | 'WARNING_2H' | 'OVERDUE_ESCALATION' | null = null;
    let headline = '';
    let tone: 'default' | 'warning' | 'urgent' = 'default';

    if (remainingMs <= 0) {
      reminderType = 'OVERDUE_ESCALATION';
      headline = `Overdue: ${stageActionLabel(String(pr.status))}`;
      tone = 'urgent';
    } else if (remainingMs <= 2 * 3_600_000) {
      reminderType = 'WARNING_2H';
      headline = `Due in under 2 hours: ${stageActionLabel(String(pr.status))}`;
      tone = 'warning';
    } else if (elapsedRatio >= 0.5) {
      reminderType = 'NUDGE_50';
      headline = `Reminder: ${stageActionLabel(String(pr.status))}`;
      tone = 'default';
    }

    if (!reminderType) continue;

    const recipients = await getStageRecipients(String(pr.status), Number(pr.requester_id));
    const code = pr.ref_code ? String(pr.ref_code) : pr.entity_code ? String(pr.entity_code) : 'GRP';
    const deepUrl = `${config.appUrl.replace(/\/$/, '')}/memos?id=${pr.id}`;
    const cc =
      reminderType === 'OVERDUE_ESCALATION'
        ? Array.from(
            new Set([
              String(pr.requester_email).toLowerCase(),
              ...execs.map((ex) => ex.email.toLowerCase()),
            ])
          )
        : undefined;

    const html = buildBrandedEmail({
      eyebrow: `${code} · ${reminderType.replace(/_/g, ' ')}`,
      headline,
      intro:
        reminderType === 'OVERDUE_ESCALATION'
          ? `This item has passed its approval SLA. Requester and Senior Management have been CC'd to help unblock it.`
          : `Friendly reminder that this procurement item is still waiting on your action.`,
      rows: [
        { label: 'Request', value: String(pr.title) },
        { label: 'Entity / Ref', value: code },
        { label: 'Requested By', value: String(pr.requester_name) },
        { label: 'Stage Due By', value: formatUtcDateTime(String(pr.stage_due_at)) },
      ],
      ctaLabel: 'Take Action Now',
      ctaUrl: deepUrl,
      tone,
    });

    const subject = `[${code}] ${headline} — ${pr.title}`;
    for (const rec of recipients) {
      const r = await sendLoggedEmail({
        module: 'PROCUREMENT',
        recordId: Number(pr.id),
        stageKey: String(pr.status),
        reminderType,
        to: rec.email,
        cc: cc?.filter((c) => c !== rec.email.toLowerCase()),
        subject,
        html,
      });
      if (r.sent) sent += 1;
    }
  }

  return { checked: rows.length, sent };
}

/**
 * Daily 7:30 AM GMT Morning Action Digest — sends ONE consolidated email per user with open items.
 */
export async function runMorningDigest(): Promise<{ usersEmailed: number; totalOpenItems: number }> {
  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT pr.id, pr.title, pr.status, pr.priority, pr.requester_id, pr.stage_due_at,
            e.code AS entity_code, fm.ref_code
     FROM procurement_requests pr
     LEFT JOIN entities e ON e.id = pr.entity_id
     LEFT JOIN finance_memos fm ON fm.request_id = pr.id
     WHERE pr.status IN ('PENDING_QUOTE_SELECTION', 'QUOTE_SELECTED', 'PENDING_GM_APPROVAL', 'RETURNED_FOR_EDIT', 'WITH_FINANCE')
     ORDER BY COALESCE(pr.stage_due_at, '9999-12-31') ASC`
  );

  const byRecipient = new Map<string, { name: string; items: mysql.RowDataPacket[] }>();
  for (const pr of rows) {
    const recs = await getStageRecipients(String(pr.status), Number(pr.requester_id));
    for (const rec of recs) {
      const key = rec.email.toLowerCase();
      if (!byRecipient.has(key)) byRecipient.set(key, { name: rec.name, items: [] });
      byRecipient.get(key)!.items.push(pr);
    }
  }

  const todayKey = new Date().toISOString().slice(0, 10);
  let usersEmailed = 0;

  for (const [email, payload] of byRecipient.entries()) {
    const summaryRows = payload.items.slice(0, 10).map((it) => {
      const code = it.ref_code ? String(it.ref_code) : it.entity_code ? String(it.entity_code) : 'GRP';
      const overdue =
        it.stage_due_at &&
        new Date(String(it.stage_due_at).replace(' ', 'T') + 'Z').getTime() < Date.now();
      return {
        label: `${code}${overdue ? ' · OVERDUE' : ''}`,
        value: `${it.title} (${stageActionLabel(String(it.status))})`,
      };
    });

    const html = buildBrandedEmail({
      eyebrow: `Morning Action Digest · ${todayKey}`,
      headline: `Good morning, ${payload.name.split(' ')[0]}`,
      intro: `You have ${payload.items.length} procurement item${payload.items.length === 1 ? '' : 's'} waiting on your action today.`,
      rows: summaryRows,
      ctaLabel: 'Open Memos Dashboard',
      ctaUrl: `${config.appUrl.replace(/\/$/, '')}/memos`,
      tone: 'default',
    });

    const res = await sendLoggedEmail({
      module: 'DIGEST',
      recordId: 0,
      stageKey: todayKey,
      reminderType: 'DIGEST',
      to: email,
      subject: `[Vulcan Ops] Morning Digest — ${payload.items.length} action(s) pending`,
      html,
    });
    if (res.sent) usersEmailed += 1;
  }

  return { usersEmailed, totalOpenItems: rows.length };
}
