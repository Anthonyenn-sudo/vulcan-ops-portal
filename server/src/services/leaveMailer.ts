import crypto from 'node:crypto';
import type mysql from 'mysql2/promise';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { LEAVE_TYPE_LABELS, type LeaveType, toDateOnlyString } from './leave.js';
import { sendLoggedEmail } from './mailer.js';

function esc(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

function wrapEmail(title: string, subtitle: string, bodyHtml: string): string {
  return `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
    <div style="background:#064E3B;color:#ffffff;padding:20px 24px;">
      <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;opacity:0.8;font-weight:700;">Vulcan Group · Leave Management</div>
      <div style="font-size:20px;font-weight:800;margin-top:4px;">${esc(title)}</div>
      <div style="font-size:13px;opacity:0.85;margin-top:2px;">${esc(subtitle)}</div>
    </div>
    <div style="padding:24px;">
      ${bodyHtml}
    </div>
    <div style="background:#f8fafc;padding:14px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      Vulcan Group Unified Operations Portal · <a href="${config.appUrl}/leave" style="color:#064E3B;font-weight:600;text-decoration:none;">Open Leave Tracker</a>
    </div>
  </div>
</body></html>`;
}

async function createLeaveActionToken(
  leaveId: number,
  step: 'STEP_ADMIN' | 'STEP_EXEC' | 'VIEW_DOC',
  actionType: 'APPROVE' | 'REJECT' | 'VIEW_DOC',
  actorUserId: number | null
): Promise<string> {
  const token = makeToken();
  await getPool().execute(
    `INSERT INTO leave_email_tokens (token, leave_id, step, action_type, actor_user_id)
     VALUES (?, ?, ?, ?, ?)`,
    [token, leaveId, step, actionType, actorUserId]
  );
  return token;
}

export async function revokeLeaveTokensForStep(
  leaveId: number,
  step?: 'STEP_ADMIN' | 'STEP_EXEC'
): Promise<void> {
  if (step) {
    await getPool().execute(
      `UPDATE leave_email_tokens SET revoked_at = NOW() WHERE leave_id = ? AND step = ? AND revoked_at IS NULL`,
      [leaveId, step]
    );
  } else {
    await getPool().execute(
      `UPDATE leave_email_tokens SET revoked_at = NOW() WHERE leave_id = ? AND step IN ('STEP_ADMIN','STEP_EXEC') AND revoked_at IS NULL`,
      [leaveId]
    );
  }
}

async function loadLeaveForEmail(leaveId: number) {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT lr.*, u.name AS employee_name, u.primary_email AS employee_email, u.job_title AS employee_title,
            e.code AS entity_code, e.name AS entity_name,
            hu.name AS handover_name, hu.primary_email AS handover_email,
            (lr.attachment_data IS NOT NULL) AS has_attachment
     FROM leave_requests lr
     JOIN users u ON u.id = lr.user_id
     JOIN entities e ON e.id = lr.entity_id
     LEFT JOIN users hu ON hu.id = lr.handover_user_id
     WHERE lr.id = ?`,
    [leaveId]
  );
  return rows[0] ?? null;
}

async function getRecipientsByRole(role: 'ADMIN' | 'SENIOR_MGMT') {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT DISTINCT u.id, u.name, u.primary_email
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     WHERE ur.role = ? AND u.active = 1`,
    [role]
  );
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    email: String(r.primary_email),
  }));
}

function detailsTableHtml(lr: mysql.RowDataPacket, docLink: string | null): string {
  const typeLabel = LEAVE_TYPE_LABELS[String(lr.leave_type) as LeaveType] ?? String(lr.leave_type);
  const start = toDateOnlyString(lr.start_date);
  const end = toDateOnlyString(lr.end_date);
  return `
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin:12px 0;">
      <tr><td style="padding:7px 0;color:#64748b;width:130px;">Reference</td><td style="padding:7px 0;font-weight:700;">${esc(lr.ref_code)}</td></tr>
      <tr><td style="padding:7px 0;color:#64748b;">Employee</td><td style="padding:7px 0;font-weight:600;">${esc(lr.employee_name)} (${esc(lr.entity_code)})</td></tr>
      <tr><td style="padding:7px 0;color:#64748b;">Leave Type</td><td style="padding:7px 0;font-weight:700;color:#064E3B;">${esc(typeLabel)}</td></tr>
      <tr><td style="padding:7px 0;color:#64748b;">Dates</td><td style="padding:7px 0;font-weight:600;">${esc(start)} → ${esc(end)} (${esc(lr.working_days)} working day${Number(lr.working_days) === 1 ? '' : 's'})</td></tr>
      ${lr.handover_name ? `<tr><td style="padding:7px 0;color:#64748b;">Handover Cover</td><td style="padding:7px 0;">${esc(lr.handover_name)}</td></tr>` : ''}
      <tr><td style="padding:7px 0;color:#64748b;vertical-align:top;">Reason</td><td style="padding:7px 0;">${esc(lr.reason)}</td></tr>
      ${lr.handover_notes ? `<tr><td style="padding:7px 0;color:#64748b;vertical-align:top;">Handover Notes</td><td style="padding:7px 0;">${esc(lr.handover_notes)}</td></tr>` : ''}
      ${docLink ? `<tr><td style="padding:7px 0;color:#64748b;">Document</td><td style="padding:7px 0;"><a href="${docLink}" style="color:#064E3B;font-weight:700;text-decoration:underline;">View Supporting Document (${esc(lr.attachment_name || 'file')})</a></td></tr>` : ''}
    </table>
  `;
}

/**
 * Step 1: Notify Admin Manager(s) with signed Approve / Reject buttons.
 */
export async function sendLeaveSubmittedToAdmin(leaveId: number): Promise<void> {
  const lr = await loadLeaveForEmail(leaveId);
  if (!lr) return;
  const admins = await getRecipientsByRole('ADMIN');
  if (admins.length === 0) return;

  const docToken = lr.has_attachment ? await createLeaveActionToken(leaveId, 'VIEW_DOC', 'VIEW_DOC', null) : null;
  const docLink = docToken ? `${config.appUrl}/api/leave/email-action/${docToken}` : null;

  for (const admin of admins) {
    const approveTok = await createLeaveActionToken(leaveId, 'STEP_ADMIN', 'APPROVE', admin.id);
    const rejectTok = await createLeaveActionToken(leaveId, 'STEP_ADMIN', 'REJECT', admin.id);
    const html = wrapEmail(
      'New Leave Request — Step 1 Review',
      `${lr.employee_name} requested ${lr.working_days} working day(s)`,
      `<p style="font-size:14px;margin:0 0 12px;">Hi ${esc(admin.name.split(' ')[0])},</p>
       <p style="font-size:13px;color:#334155;margin:0 0 12px;">Please review this leave request for <strong>Step 1 (Admin Manager Review)</strong>. Once approved, it will automatically move to Senior Management for final approval.</p>
       ${detailsTableHtml(lr, docLink)}
       <div style="margin-top:20px;display:flex;gap:10px;">
         <a href="${config.appUrl}/api/leave/email-action/${approveTok}" style="display:inline-block;background:#064E3B;color:#ffffff;padding:11px 20px;border-radius:10px;text-decoration:none;font-size:13px;font-weight:700;margin-right:8px;">Approve & Forward to Exec</a>
         <a href="${config.appUrl}/api/leave/email-action/${rejectTok}" style="display:inline-block;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:11px 20px;border-radius:10px;text-decoration:none;font-size:13px;font-weight:700;">Reject with Note</a>
       </div>`
    );
    await sendLoggedEmail({
      module: 'leave',
      recordId: leaveId,
      stageKey: 'STEP_ADMIN',
      reminderType: 'INSTANT',
      to: admin.email,
      subject: `[Leave Review] ${lr.ref_code} — ${lr.employee_name} (${lr.working_days}d)`,
      html,
      skipDedupe: true,
    }).catch((err) => console.error('[Leave Mail Admin Error]', err));
  }
}

/**
 * Step 2: Notify Senior Management with signed final Approve / Reject buttons.
 */
export async function sendLeaveForwardedToExec(leaveId: number): Promise<void> {
  const lr = await loadLeaveForEmail(leaveId);
  if (!lr) return;
  const execs = await getRecipientsByRole('SENIOR_MGMT');
  if (execs.length === 0) return;

  const docToken = lr.has_attachment ? await createLeaveActionToken(leaveId, 'VIEW_DOC', 'VIEW_DOC', null) : null;
  const docLink = docToken ? `${config.appUrl}/api/leave/email-action/${docToken}` : null;

  for (const exec of execs) {
    const approveTok = await createLeaveActionToken(leaveId, 'STEP_EXEC', 'APPROVE', exec.id);
    const rejectTok = await createLeaveActionToken(leaveId, 'STEP_EXEC', 'REJECT', exec.id);
    const html = wrapEmail(
      'Leave Request — Final Exec Approval',
      `Admin-reviewed · ${lr.employee_name} (${lr.working_days}d)`,
      `<p style="font-size:14px;margin:0 0 12px;">Hi ${esc(exec.name.split(' ')[0])},</p>
       <p style="font-size:13px;color:#334155;margin:0 0 12px;">Admin Manager has reviewed and endorsed this leave request. Please give your <strong>Final Approval</strong> below.</p>
       ${lr.admin_comment ? `<p style="background:#f0fdf4;border-left:3px solid #059669;padding:8px 12px;font-size:12px;color:#065f46;margin:0 0 12px;"><strong>Admin Note:</strong> ${esc(lr.admin_comment)}</p>` : ''}
       ${detailsTableHtml(lr, docLink)}
       <div style="margin-top:20px;">
         <a href="${config.appUrl}/api/leave/email-action/${approveTok}" style="display:inline-block;background:#064E3B;color:#ffffff;padding:11px 20px;border-radius:10px;text-decoration:none;font-size:13px;font-weight:700;margin-right:8px;">Approve Leave</a>
         <a href="${config.appUrl}/api/leave/email-action/${rejectTok}" style="display:inline-block;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:11px 20px;border-radius:10px;text-decoration:none;font-size:13px;font-weight:700;">Reject with Note</a>
       </div>`
    );
    await sendLoggedEmail({
      module: 'leave',
      recordId: leaveId,
      stageKey: 'STEP_EXEC',
      reminderType: 'INSTANT',
      to: exec.email,
      subject: `[Final Approval] Leave ${lr.ref_code} — ${lr.employee_name} (${lr.working_days}d)`,
      html,
      skipDedupe: true,
    }).catch((err) => console.error('[Leave Mail Exec Error]', err));
  }
}

/**
 * Notify employee (and optional handover cover person) on final approval or rejection.
 */
export async function sendLeaveDecisionEmail(
  leaveId: number,
  outcome: 'APPROVED' | 'REJECTED',
  stageNote?: string | null
): Promise<void> {
  const lr = await loadLeaveForEmail(leaveId);
  if (!lr) return;

  const isApproved = outcome === 'APPROVED';
  const html = wrapEmail(
    isApproved ? 'Your Leave Is Approved' : 'Leave Request Not Approved',
    `${lr.ref_code} · ${lr.working_days} working day(s)`,
    `<p style="font-size:14px;margin:0 0 12px;">Hi ${esc(String(lr.employee_name).split(' ')[0])},</p>
     <p style="font-size:13px;color:#334155;margin:0 0 12px;">
       ${isApproved ? 'Your leave request has received final approval from Senior Management.' : 'Your leave request was rejected.'}
     </p>
     ${stageNote ? `<p style="background:${isApproved ? '#f0fdf4' : '#fef2f2'};border-left:3px solid ${isApproved ? '#059669' : '#dc2626'};padding:8px 12px;font-size:12px;margin:0 0 12px;"><strong>Decision Note:</strong> ${esc(stageNote)}</p>` : ''}
     ${detailsTableHtml(lr, null)}`
  );

  await sendLoggedEmail({
    module: 'leave',
    recordId: leaveId,
    stageKey: `DECISION_${outcome}`,
    reminderType: 'INSTANT',
    to: String(lr.employee_email),
    subject: `[${isApproved ? 'Approved' : 'Rejected'}] Leave ${lr.ref_code}`,
    html,
    skipDedupe: true,
  }).catch((err) => console.error('[Leave Mail Employee Error]', err));

  // Notify handover / cover person when finally approved
  if (isApproved && lr.handover_email) {
    const coverHtml = wrapEmail(
      'You Are Listed as Leave Cover',
      `${lr.employee_name} · ${toDateOnlyString(lr.start_date)} → ${toDateOnlyString(lr.end_date)}`,
      `<p style="font-size:14px;margin:0 0 12px;">Hi ${esc(String(lr.handover_name || '').split(' ')[0])},</p>
       <p style="font-size:13px;color:#334155;margin:0 0 12px;">${esc(lr.employee_name)}'s leave has been <strong>approved</strong> and you are listed as their handover/cover contact during this period.</p>
       ${detailsTableHtml(lr, null)}`
    );
    await sendLoggedEmail({
      module: 'leave',
      recordId: leaveId,
      stageKey: 'HANDOVER_NOTICE',
      reminderType: 'INSTANT',
      to: String(lr.handover_email),
      subject: `[Handover Notice] Covering for ${lr.employee_name} (${lr.ref_code})`,
      html: coverHtml,
      skipDedupe: true,
    }).catch((err) => console.error('[Leave Mail Cover Error]', err));
  }
}

/**
 * Notify employee (and handover cover if assigned) when Admin recalls or shortens an approved leave.
 */
export async function sendLeaveRecallEmail(
  leaveId: number,
  mode: 'CANCEL' | 'EARLY_RETURN',
  reason: string
): Promise<void> {
  const lr = await loadLeaveForEmail(leaveId);
  if (!lr) return;

  const isCancel = mode === 'CANCEL';
  const html = wrapEmail(
    isApprovedHeadline(isCancel),
    `${lr.ref_code} · Updated by Admin`,
    `<p style="font-size:14px;margin:0 0 12px;">Hi ${esc(String(lr.employee_name).split(' ')[0])},</p>
     <p style="font-size:13px;color:#334155;margin:0 0 12px;">
       ${
         isCancel
           ? 'Your previously approved leave has been <strong>recalled / cancelled</strong> by Admin. Your full leave balance has been restored and those dates are open again.'
           : `Your approved leave has been <strong>shortened (Early Return)</strong> by Admin. Updated dates: <strong>${esc(toDateOnlyString(lr.start_date))} → ${esc(toDateOnlyString(lr.end_date))}</strong> (${esc(lr.working_days)} working day(s)). Unused leave days have been restored to your balance.`
       }
     </p>
     <p style="background:#fffbeb;border-left:3px solid #d97706;padding:8px 12px;font-size:12px;color:#92400e;margin:0 0 12px;"><strong>Reason:</strong> ${esc(reason)}</p>
     ${detailsTableHtml(lr, null)}`
  );

  await sendLoggedEmail({
    module: 'leave',
    recordId: leaveId,
    stageKey: `RECALL_${mode}`,
    reminderType: 'INSTANT',
    to: String(lr.employee_email),
    subject: `[Leave ${isCancel ? 'Recalled' : 'Updated — Early Return'}] ${lr.ref_code}`,
    html,
    skipDedupe: true,
  }).catch((err) => console.error('[Leave Recall Mail Error]', err));

  if (lr.handover_email) {
    await sendLoggedEmail({
      module: 'leave',
      recordId: leaveId,
      stageKey: `RECALL_COVER_${mode}`,
      reminderType: 'INSTANT',
      to: String(lr.handover_email),
      subject: `[Handover Update] ${lr.employee_name} (${lr.ref_code})`,
      html,
      skipDedupe: true,
    }).catch(() => {});
  }
}

function isApprovedHeadline(isCancel: boolean): string {
  return isCancel ? 'Approved Leave Recalled / Cancelled' : 'Approved Leave Shortened (Early Return)';
}
