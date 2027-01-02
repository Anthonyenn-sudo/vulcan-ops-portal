import crypto from 'node:crypto';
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

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function createActionToken(opts: {
  requestId: number;
  quoteId?: number | null;
  actionType: 'SELECT_QUOTE' | 'REJECT_QUOTES' | 'VIEW_QUOTE';
  actorUserId?: number | null;
}): Promise<string> {
  const token = crypto.randomBytes(24).toString('hex');
  await getPool().execute(
    `INSERT INTO email_action_tokens (token, request_id, quote_id, action_type, actor_user_id)
     VALUES (?, ?, ?, ?, ?)`,
    [token, opts.requestId, opts.quoteId ?? null, opts.actionType, opts.actorUserId ?? null]
  );
  return token;
}

export async function revokeRequestActionTokens(requestId: number): Promise<void> {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  await getPool().execute(
    `UPDATE email_action_tokens SET revoked_at = ? WHERE request_id = ? AND revoked_at IS NULL`,
    [now, requestId]
  );
}

export function buildBrandedEmail(opts: {
  eyebrow: string;
  headline: string;
  intro: string;
  rows?: { label: string; value: string }[];
  extraHtml?: string;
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
        <td style="padding:8px 0;color:#64748b;font-size:12px;width:36%;border-bottom:1px solid #f1f5f9;">${escapeHtml(r.label)}</td>
        <td style="padding:8px 0;color:#0f172a;font-size:13px;font-weight:600;border-bottom:1px solid #f1f5f9;">${escapeHtml(r.value)}</td>
      </tr>`
    )
    .join('');

  const ctaHtml =
    opts.ctaUrl && opts.ctaLabel
      ? `<div style="margin-top:24px;">
           <a href="${opts.ctaUrl}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;padding:12px 22px;border-radius:999px;">
             ${escapeHtml(opts.ctaLabel)} &rarr;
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
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e2e8f0;">
              <tr>
                <td style="background:${accent};padding:18px 26px;color:#ffffff;">
                  <div style="font-size:10px;letter-spacing:0.14em;text-transform:uppercase;opacity:0.85;font-weight:700;">${escapeHtml(opts.eyebrow)}</div>
                  <div style="font-size:19px;font-weight:800;margin-top:4px;line-height:1.25;">${escapeHtml(opts.headline)}</div>
                </td>
              </tr>
              <tr>
                <td style="padding:24px 26px;">
                  <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#334155;">${escapeHtml(opts.intro)}</p>
                  ${rowsHtml ? `<table width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>` : ''}
                  ${opts.extraHtml ?? ''}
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
  reminderType: 'INSTANT' | 'NUDGE_50' | 'WARNING_2H' | 'OVERDUE_ESCALATION' | 'DIGEST' | 'INVITE' | 'TEST';
  to: string;
  cc?: string[];
  subject: string;
  html: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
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
      attachments: opts.attachments,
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

export async function sendInviteEmail(opts: {
  name: string;
  to: string;
  inviteUrl: string;
  expiresAt: string;
  isResend?: boolean;
}): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
  const html = buildBrandedEmail({
    eyebrow: opts.isResend ? 'Vulcan Group · New Activation Link' : 'Vulcan Group · You Are Invited',
    headline: opts.isResend ? 'Your Fresh Portal Invite Link' : `Welcome to Vulcan Ops, ${opts.name.split(' ')[0]}`,
    intro: opts.isResend
      ? `Here is a fresh single-use activation link for your Vulcan Group Operations Portal account. Sign in with ${opts.to} to activate your access.`
      : `You have been invited to join the Vulcan Group Unified Operations Portal. Click below and sign in with your corporate Google Workspace account (${opts.to}) to accept.`,
    rows: [
      { label: 'Invited Account', value: opts.to },
      { label: 'Link Expires', value: formatUtcDateTime(opts.expiresAt) },
    ],
    ctaLabel: 'Accept Invitation',
    ctaUrl: opts.inviteUrl,
    tone: 'default',
  });

  return sendLoggedEmail({
    module: 'INVITE',
    recordId: 0,
    stageKey: `${Date.now()}`,
    reminderType: 'INVITE',
    to: opts.to,
    subject: opts.isResend
      ? '[Vulcan Ops] New Activation Link'
      : '[Vulcan Ops] You are invited to the Operations Portal',
    html,
    skipDedupe: true,
  });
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
): Promise<{ id?: number; name: string; email: string }[]> {
  if (status === 'PENDING_QUOTE_SELECTION') return getUsersByRole('SENIOR_MGMT');
  if (status === 'PENDING_GM_APPROVAL') return getUsersByRole('GM');
  if (status === 'WITH_FINANCE') return getUsersByRole('FINANCE');
  if (status === 'QUOTE_SELECTED' || status === 'RETURNED_FOR_EDIT') {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id, name, primary_email AS email FROM users WHERE id = ? AND active = 1`,
      [requesterId]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      email: String(r.email),
    }));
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
    case 'PAID_CLOSED':
      return 'Payment Completed & Closed';
    case 'REJECTED':
      return 'Memo Rejected';
    default:
      return 'Review Memo';
  }
}

/**
 * Fires T=0 instant email to the next responsible role at every memo stage.
 * - PENDING_QUOTE_SELECTION: rich email to SENIOR_MGMT with inline quote cards, View Quote, Select Quote, and Reject w/ Note buttons.
 * - QUOTE_SELECTED: notifies Requester to draft memo.
 * - PENDING_GM_APPROVAL: notifies GM to approve/return/reject.
 * - WITH_FINANCE: notifies BOTH Finance AND Requester (with locked Official PDF attached!).
 * - PAID_CLOSED: notifies Requester (CC: GM) that payment is complete.
 */
export async function notifyProcurementStageChange(
  requestId: number,
  opts?: {
    attachments?: { filename: string; content: Buffer; contentType?: string }[];
  }
): Promise<void> {
  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT pr.id, pr.title, pr.justification, pr.sole_source_flag, pr.sole_source_reason, pr.requires_contract,
            pr.status, pr.priority, pr.requester_id, pr.selected_quote_id, pr.exec_comment, pr.stage_due_at,
            u.name AS requester_name, u.primary_email AS requester_email,
            e.code AS entity_code, fm.ref_code, fm.gm_comment, fm.payment_reference,
            fm.approved_amount, fm.currency, fm.beneficiary_name, fm.contract_file_name
     FROM procurement_requests pr
     JOIN users u ON u.id = pr.requester_id
     LEFT JOIN entities e ON e.id = pr.entity_id
     LEFT JOIN finance_memos fm ON fm.request_id = pr.id
     WHERE pr.id = ?`,
    [requestId]
  );
  const pr = rows[0];
  if (!pr) return;

  const status = String(pr.status);
  const baseUrl = config.appUrl.replace(/\/$/, '');
  const code = pr.ref_code ? String(pr.ref_code) : pr.entity_code ? String(pr.entity_code) : 'GRP';
  const deepUrl = `${baseUrl}/memos?id=${pr.id}`;
  const dueText = pr.stage_due_at ? formatUtcDateTime(String(pr.stage_due_at)) : 'Within 24 working hours';
  const isUrgent = pr.priority === 'URGENT';

  // 1. Rich Executive Quote Selection Email (with direct preview & signed action links)
  if (status === 'PENDING_QUOTE_SELECTION') {
    const execs = await getUsersByRole('SENIOR_MGMT');
    if (execs.length === 0) return;

    const [quotes] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, vendor_name, currency, amount, notes, file_name,
              (file_data IS NOT NULL OR storage_path IS NOT NULL) AS has_file
       FROM vendor_quotes WHERE request_id = ? ORDER BY id ASC`,
      [requestId]
    );

    const viewTokens = new Map<number, string>();
    for (const q of quotes) {
      if (q.has_file) {
        viewTokens.set(
          Number(q.id),
          await createActionToken({
            requestId,
            quoteId: Number(q.id),
            actionType: 'VIEW_QUOTE',
          })
        );
      }
    }

    for (const exec of execs) {
      const rejectToken = await createActionToken({
        requestId,
        actionType: 'REJECT_QUOTES',
        actorUserId: exec.id,
      });

      const quoteCards: string[] = [];
      for (const q of quotes) {
        const selectToken = await createActionToken({
          requestId,
          quoteId: Number(q.id),
          actionType: 'SELECT_QUOTE',
          actorUserId: exec.id,
        });
        const vTok = viewTokens.get(Number(q.id));
        const amt = `${q.currency} ${Number(q.amount).toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;
        quoteCards.push(`
          <div style="margin-top:12px;border:1px solid #e2e8f0;border-radius:14px;padding:14px 16px;background:#f8fafc;">
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="font-size:14px;font-weight:700;color:#0f172a;">${escapeHtml(String(q.vendor_name))}</td>
                <td align="right" style="font-size:15px;font-weight:800;color:#065f46;">${escapeHtml(amt)}</td>
              </tr>
            </table>
            <div style="margin-top:6px;font-size:12px;color:#475569;">
              <strong>Delivery / Warranty:</strong> ${escapeHtml(q.notes ? String(q.notes) : 'No note provided')}
            </div>
            <div style="margin-top:12px;">
              ${
                vTok
                  ? `<a href="${baseUrl}/api/email-actions/preview-quote/${vTok}" style="display:inline-block;margin-right:8px;margin-bottom:6px;padding:8px 14px;border-radius:999px;background:#ffffff;border:1px solid #cbd5e1;color:#0f172a;text-decoration:none;font-size:12px;font-weight:600;">View Quote</a>`
                  : ''
              }
              <a href="${baseUrl}/api/email-actions/act/${selectToken}" style="display:inline-block;margin-bottom:6px;padding:8px 16px;border-radius:999px;background:#065f46;color:#ffffff;text-decoration:none;font-size:12px;font-weight:700;">Select This Quote</a>
            </div>
          </div>
        `);
      }

      const extraHtml = `
        ${
          pr.justification
            ? `<div style="margin-top:16px;padding:12px 14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;">
                 <div style="font-size:10px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#64748b;">Brief Justification</div>
                 <div style="margin-top:4px;font-size:13px;color:#1e293b;line-height:1.5;">${escapeHtml(String(pr.justification))}</div>
               </div>`
            : ''
        }
        ${
          pr.sole_source_flag
            ? `<div style="margin-top:12px;padding:12px 14px;border-radius:12px;background:#fffbeb;border:1px solid #fcd34d;font-size:12px;color:#92400e;">
                 <strong>Sole-Source Request:</strong> ${escapeHtml(String(pr.sole_source_reason || ''))}
               </div>`
            : ''
        }
        <div style="margin-top:18px;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#64748b;">
          Vendor Quotes (${quotes.length})
        </div>
        ${quoteCards.join('')}
        <div style="margin-top:16px;">
          <a href="${baseUrl}/api/email-actions/act/${rejectToken}" style="display:inline-block;padding:10px 18px;border-radius:999px;background:#fff1f2;border:1px solid #fda4af;color:#be123c;text-decoration:none;font-size:12px;font-weight:700;">
            Reject / Request New Quotes with Note
          </a>
        </div>
      `;

      const html = buildBrandedEmail({
        eyebrow: `${code} · ${isUrgent ? 'URGENT · ' : ''}QUOTE SELECTION`,
        headline: String(pr.title),
        intro: `${pr.requester_name} submitted ${quotes.length} vendor quote(s) for your selection. Review and decide directly below — links expire automatically once a decision is made.`,
        rows: [
          { label: 'Entity', value: code },
          { label: 'Requested By', value: String(pr.requester_name) },
          { label: 'Priority', value: String(pr.priority) },
          { label: 'Stage Due By', value: dueText },
        ],
        extraHtml,
        ctaLabel: 'Open in Portal',
        ctaUrl: deepUrl,
        tone: isUrgent ? 'urgent' : 'default',
      });

      await sendLoggedEmail({
        module: 'PROCUREMENT',
        recordId: requestId,
        stageKey: `${status}`,
        reminderType: 'INSTANT',
        to: exec.email,
        subject: `[${code}]${isUrgent ? ' URGENT:' : ''} Quote Selection Needed — ${pr.title}`,
        html,
      });
    }
    return;
  }

  // 2. GM Approved -> Notify BOTH Finance AND Requester (with Official PDF attached)
  if (status === 'WITH_FINANCE') {
    const financeTeam = await getUsersByRole('FINANCE');
    const recipients = [
      ...financeTeam.map((f) => ({ name: f.name, email: f.email })),
      { name: String(pr.requester_name), email: String(pr.requester_email) },
    ];
    const amtText =
      pr.approved_amount != null
        ? `${pr.currency || 'GHS'} ${Number(pr.approved_amount).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`
        : '—';

    const html = buildBrandedEmail({
      eyebrow: `${code} · GM APPROVED & LOCKED`,
      headline: `Finance Memo Ready for Payment`,
      intro: `The General Manager has approved and permanently locked ${code}. Finance may now process payment and attach the receipt to close this request.`,
      rows: [
        { label: 'Memo Ref', value: code },
        { label: 'Request', value: String(pr.title) },
        { label: 'Beneficiary', value: String(pr.beneficiary_name || '—') },
        { label: 'Approved Amount', value: amtText },
        { label: 'Requested By', value: String(pr.requester_name) },
      ],
      ctaLabel: 'Open Memo in Portal',
      ctaUrl: deepUrl,
      tone: 'default',
    });

    const seen = new Set<string>();
    for (const rec of recipients) {
      const key = rec.email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      await sendLoggedEmail({
        module: 'PROCUREMENT',
        recordId: requestId,
        stageKey: status,
        reminderType: 'INSTANT',
        to: rec.email,
        subject: `[${code}] Approved & Locked — Ready for Payment: ${pr.title}`,
        html,
        attachments: opts?.attachments,
      });
    }
    return;
  }

  // 3. Paid & Closed -> Notify Requester (CC: GM)
  if (status === 'PAID_CLOSED') {
    const gms = await getUsersByRole('GM');
    const html = buildBrandedEmail({
      eyebrow: `${code} · PAID & CLOSED`,
      headline: 'Payment Completed',
      intro: `Finance has marked your request as Paid & Closed. You can view the receipt and official memo in the portal anytime.`,
      rows: [
        { label: 'Memo Ref', value: code },
        { label: 'Request', value: String(pr.title) },
        { label: 'Payment Ref', value: String(pr.payment_reference || '—') },
      ],
      ctaLabel: 'View Closed Memo',
      ctaUrl: deepUrl,
      tone: 'default',
    });
    await sendLoggedEmail({
      module: 'PROCUREMENT',
      recordId: requestId,
      stageKey: status,
      reminderType: 'INSTANT',
      to: String(pr.requester_email),
      cc: gms.map((g) => g.email),
      subject: `[${code}] Paid & Closed — ${pr.title}`,
      html,
    });
    return;
  }

  // 4. All other stages (QUOTE_SELECTED, RETURNED_FOR_EDIT, PENDING_GM_APPROVAL, REJECTED)
  const recipients =
    status === 'REJECTED'
      ? [{ name: String(pr.requester_name), email: String(pr.requester_email) }]
      : await getStageRecipients(status, Number(pr.requester_id));
  if (recipients.length === 0) return;

  const actionLabel = stageActionLabel(status);
  const note =
    status === 'RETURNED_FOR_EDIT' || status === 'REJECTED'
      ? String(pr.gm_comment || pr.exec_comment || '')
      : '';

  const html = buildBrandedEmail({
    eyebrow: `${code} · ${status === 'REJECTED' ? 'REJECTED' : isUrgent ? 'URGENT' : 'ACTION REQUIRED'}`,
    headline: actionLabel,
    intro:
      status === 'QUOTE_SELECTED'
        ? `A winning quote has been selected by Senior Management. Please complete your Finance Memo draft and submit it to the General Manager.`
        : note
        ? `Note from reviewer: "${note}"`
        : `A procurement item is waiting on your action in the Vulcan Group Operations Portal.`,
    rows: [
      { label: 'Request', value: String(pr.title) },
      { label: 'Entity / Ref', value: code },
      { label: 'Requested By', value: String(pr.requester_name) },
      { label: 'Priority', value: String(pr.priority) },
      ...(pr.requires_contract || pr.contract_file_name
        ? [
            {
              label: 'Contract',
              value: pr.contract_file_name
                ? `Attached (${String(pr.contract_file_name)})`
                : 'Required before GM approval',
            },
          ]
        : []),
      ...(status !== 'REJECTED' ? [{ label: 'Stage Due By', value: dueText }] : []),
    ],
    ctaLabel: 'Open Request',
    ctaUrl: deepUrl,
    tone: status === 'REJECTED' || isUrgent ? 'urgent' : 'default',
  });

  const subject = `[${code}]${isUrgent ? ' URGENT:' : ''} ${actionLabel} — ${pr.title}`;
  await Promise.all(
    recipients.map((rec) =>
      sendLoggedEmail({
        module: 'PROCUREMENT',
        recordId: requestId,
        stageKey: status,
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

  // Also check pending Leave requests (PENDING_ADMIN -> ADMIN, PENDING_EXEC -> SENIOR_MGMT)
  const [leaveRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT lr.id, lr.ref_code, lr.leave_type, lr.start_date, lr.end_date, lr.working_days,
            lr.status, lr.stage_entered_at, lr.stage_due_at,
            u.name AS employee_name, u.primary_email AS employee_email, e.code AS entity_code
     FROM leave_requests lr
     JOIN users u ON u.id = lr.user_id
     JOIN entities e ON e.id = lr.entity_id
     WHERE lr.status IN ('PENDING_ADMIN', 'PENDING_EXEC') AND lr.stage_due_at IS NOT NULL`
  );

  const admins = await getUsersByRole('ADMIN');
  for (const lv of leaveRows) {
    const enteredMs = lv.stage_entered_at
      ? new Date(String(lv.stage_entered_at).replace(' ', 'T') + 'Z').getTime()
      : now.getTime() - 3_600_000;
    const dueMs = new Date(String(lv.stage_due_at).replace(' ', 'T') + 'Z').getTime();
    if (Number.isNaN(dueMs)) continue;

    const totalMs = Math.max(3_600_000, dueMs - enteredMs);
    const remainingMs = dueMs - now.getTime();
    const elapsedRatio = (now.getTime() - enteredMs) / totalMs;

    let reminderType: 'NUDGE_50' | 'WARNING_2H' | 'OVERDUE_ESCALATION' | null = null;
    let tone: 'default' | 'warning' | 'urgent' = 'default';
    if (remainingMs <= 0) {
      reminderType = 'OVERDUE_ESCALATION';
      tone = 'urgent';
    } else if (remainingMs <= 2 * 3_600_000) {
      reminderType = 'WARNING_2H';
      tone = 'warning';
    } else if (elapsedRatio >= 0.5) {
      reminderType = 'NUDGE_50';
      tone = 'default';
    }
    if (!reminderType) continue;

    const st = String(lv.status);
    const stepLabel = st === 'PENDING_ADMIN' ? 'Admin Leave Review' : 'Final Exec Leave Approval';
    const recipients = st === 'PENDING_ADMIN' ? admins : execs;
    const ref = String(lv.ref_code || `LV-${lv.id}`);
    const startStr = lv.start_date instanceof Date ? lv.start_date.toISOString().slice(0, 10) : String(lv.start_date).slice(0, 10);
    const endStr = lv.end_date instanceof Date ? lv.end_date.toISOString().slice(0, 10) : String(lv.end_date).slice(0, 10);
    const cc =
      reminderType === 'OVERDUE_ESCALATION'
        ? Array.from(new Set([String(lv.employee_email).toLowerCase(), ...execs.map((e) => e.email.toLowerCase())]))
        : undefined;

    const html = buildBrandedEmail({
      eyebrow: `${ref} · LEAVE ${reminderType.replace(/_/g, ' ')}`,
      headline: `${reminderType === 'OVERDUE_ESCALATION' ? 'Overdue' : 'Reminder'}: ${stepLabel}`,
      intro:
        reminderType === 'OVERDUE_ESCALATION'
          ? 'This leave request has passed its approval SLA. Please review so the employee can finalize plans.'
          : 'Friendly reminder that this leave request is waiting on your review.',
      rows: [
        { label: 'Employee', value: `${lv.employee_name} (${lv.entity_code})` },
        { label: 'Leave Type', value: String(lv.leave_type) },
        { label: 'Dates', value: `${startStr} → ${endStr} (${lv.working_days}d)` },
        { label: 'Due By', value: formatUtcDateTime(String(lv.stage_due_at)) },
      ],
      ctaLabel: 'Review Leave Request',
      ctaUrl: `${config.appUrl.replace(/\/$/, '')}/leave?id=${lv.id}`,
      tone,
    });

    for (const rec of recipients) {
      const r = await sendLoggedEmail({
        module: 'LEAVE',
        recordId: Number(lv.id),
        stageKey: st,
        reminderType,
        to: rec.email,
        cc: cc?.filter((c) => c !== rec.email.toLowerCase()),
        subject: `[${ref}] ${reminderType === 'OVERDUE_ESCALATION' ? 'Overdue' : 'Reminder'}: ${stepLabel} — ${lv.employee_name}`,
        html,
      });
      if (r.sent) sent += 1;
    }
  }

  return { checked: rows.length + leaveRows.length, sent };
}

/**
 * Daily 7:30 AM GMT Morning Action Digest — ONE consolidated email per user with open items.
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

  const byRecipient = new Map<
    string,
    { name: string; items: { label: string; value: string }[] }
  >();
  for (const pr of rows) {
    const recs = await getStageRecipients(String(pr.status), Number(pr.requester_id));
    const code = pr.ref_code ? String(pr.ref_code) : pr.entity_code ? String(pr.entity_code) : 'GRP';
    const overdue =
      pr.stage_due_at &&
      new Date(String(pr.stage_due_at).replace(' ', 'T') + 'Z').getTime() < Date.now();
    for (const rec of recs) {
      const key = rec.email.toLowerCase();
      if (!byRecipient.has(key)) byRecipient.set(key, { name: rec.name, items: [] });
      byRecipient.get(key)!.items.push({
        label: `${code}${overdue ? ' · OVERDUE' : ''}`,
        value: `${pr.title} (${stageActionLabel(String(pr.status))})`,
      });
    }
  }

  // Pending Leave approvals for ADMIN / SENIOR_MGMT
  const [pendingLeaves] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT lr.id, lr.ref_code, lr.status, lr.working_days, lr.start_date, lr.stage_due_at,
            u.name AS employee_name, e.code AS entity_code
     FROM leave_requests lr
     JOIN users u ON u.id = lr.user_id
     JOIN entities e ON e.id = lr.entity_id
     WHERE lr.status IN ('PENDING_ADMIN', 'PENDING_EXEC')
     ORDER BY lr.start_date ASC`
  );
  const digestAdmins = await getUsersByRole('ADMIN');
  const digestExecs = await getUsersByRole('SENIOR_MGMT');
  for (const lv of pendingLeaves) {
    const recs = String(lv.status) === 'PENDING_ADMIN' ? digestAdmins : digestExecs;
    const ref = String(lv.ref_code || `LV-${lv.id}`);
    const overdue =
      lv.stage_due_at &&
      new Date(String(lv.stage_due_at).replace(' ', 'T') + 'Z').getTime() < Date.now();
    const startStr =
      lv.start_date instanceof Date ? lv.start_date.toISOString().slice(0, 10) : String(lv.start_date).slice(0, 10);
    for (const rec of recs) {
      const key = rec.email.toLowerCase();
      if (!byRecipient.has(key)) byRecipient.set(key, { name: rec.name, items: [] });
      byRecipient.get(key)!.items.push({
        label: `${ref}${overdue ? ' · OVERDUE' : ''}`,
        value: `Leave (${lv.status === 'PENDING_ADMIN' ? 'Admin Review' : 'Final Exec'}): ${lv.employee_name} (${lv.entity_code}, ${lv.working_days}d from ${startStr})`,
      });
    }
  }

  // Who is on leave today / starting tomorrow across Vulcan Group
  const todayKey = new Date().toISOString().slice(0, 10);
  const tomorrowKey = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const [awayRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT lr.ref_code, lr.leave_type, lr.start_date, lr.end_date,
            u.name AS employee_name, e.code AS entity_code, hu.name AS handover_name
     FROM leave_requests lr
     JOIN users u ON u.id = lr.user_id
     JOIN entities e ON e.id = lr.entity_id
     LEFT JOIN users hu ON hu.id = lr.handover_user_id
     WHERE lr.status = 'APPROVED' AND lr.start_date <= ? AND lr.end_date >= ?
     ORDER BY lr.start_date ASC`,
    [tomorrowKey, todayKey]
  );

  const awaySummaryRows = awayRows.slice(0, 6).map((a) => {
    const startStr = a.start_date instanceof Date ? a.start_date.toISOString().slice(0, 10) : String(a.start_date).slice(0, 10);
    const endStr = a.end_date instanceof Date ? a.end_date.toISOString().slice(0, 10) : String(a.end_date).slice(0, 10);
    const tag = startStr > todayKey ? 'Starts Tomorrow' : 'On Leave Today';
    return {
      label: tag,
      value: `${a.employee_name} (${a.entity_code}) · ${startStr} → ${endStr}${a.handover_name ? ` · Cover: ${a.handover_name}` : ''}`,
    };
  });

  let usersEmailed = 0;

  for (const [email, payload] of byRecipient.entries()) {
    const summaryRows = [...payload.items.slice(0, 10), ...awaySummaryRows];

    const html = buildBrandedEmail({
      eyebrow: `Morning Action Digest · ${todayKey}`,
      headline: `Good morning, ${payload.name.split(' ')[0]}`,
      intro: `You have ${payload.items.length} open action${payload.items.length === 1 ? '' : 's'} (Memos & Leave) waiting on you today.${awayRows.length > 0 ? ` ${awayRows.length} colleague(s) are away today or starting tomorrow.` : ''}`,
      rows: summaryRows,
      ctaLabel: 'Open Vulcan Portal',
      ctaUrl: `${config.appUrl.replace(/\/$/, '')}/`,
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

  return { usersEmailed, totalOpenItems: rows.length + pendingLeaves.length };
}
