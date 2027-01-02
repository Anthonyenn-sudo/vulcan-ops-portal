import { Router } from 'express';
import multer from 'multer';
import type mysql from 'mysql2/promise';
import { getPool } from '../db/pool.js';
import { hasRole, requireAuth, requireRole } from '../middleware/auth.js';
import { computeStageDueAt, toSqlDateTime } from '../services/sla.js';
import { syncLeaveAttachmentToDrive } from '../services/googleDrive.js';
import { generateAndPersistLeaveApprovalPdf } from '../services/leavePdf.js';
import { deleteLeaveFromGoogleCalendar, syncLeaveToGoogleCalendar } from '../services/googleCalendar.js';
import {
  calculateWorkingDays,
  DEFAULT_ANNUAL_DAYS,
  getHolidaySet,
  getUserLeaveBalance,
  LEAVE_TYPE_LABELS,
  LEAVE_TYPES,
  type LeaveType,
  toDateOnlyString,
} from '../services/leave.js';
import {
  revokeLeaveTokensForStep,
  sendLeaveDecisionEmail,
  sendLeaveForwardedToExec,
  sendLeaveRecallEmail,
  sendLeaveSubmittedToAdmin,
} from '../services/leaveMailer.js';
import { config } from '../config.js';

export const leaveRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

function esc(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Vulcan Group</title>
<style>
  body { margin:0; padding:24px; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#f1f5f9; color:#0f172a; }
  .card { max-width:520px; margin:40px auto; background:#fff; border-radius:20px; padding:28px; box-shadow:0 12px 32px -12px rgba(15,23,42,0.16); border:1px solid #e2e8f0; }
  .badge { display:inline-block; font-size:10px; font-weight:700; letter-spacing:0.12em; text-transform:uppercase; color:#064E3B; background:#ecfdf5; padding:4px 10px; border-radius:999px; }
  h1 { font-size:20px; margin:12px 0 6px; }
  p { font-size:13px; color:#475569; line-height:1.5; }
  textarea { width:100%; box-sizing:border-box; border:1px solid #cbd5e1; border-radius:12px; padding:10px 12px; font-size:13px; min-height:90px; margin:12px 0; font-family:inherit; }
  button { width:100%; border:0; border-radius:12px; padding:12px 16px; font-size:14px; font-weight:700; cursor:pointer; }
  .btn-approve { background:#064E3B; color:#fff; }
  .btn-reject { background:#b91c1c; color:#fff; }
  .meta { background:#f8fafc; border-radius:12px; padding:12px 14px; font-size:13px; margin:14px 0; }
  a.link { display:inline-block; margin-top:16px; color:#064E3B; font-size:13px; font-weight:600; text-decoration:none; }
</style></head><body><div class="card">${body}</div></body></html>`;
}

async function createNotification(
  userId: number,
  title: string,
  body: string,
  linkPath: string = '/leave'
) {
  await getPool()
    .execute(
      `INSERT INTO notifications (user_id, title, body, link_path) VALUES (?, ?, ?, ?)`,
      [userId, title, body, linkPath]
    )
    .catch(() => {});
}

async function notifyRole(role: 'ADMIN' | 'SENIOR_MGMT', title: string, body: string) {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id WHERE ur.role = ? AND u.active = 1`,
    [role]
  );
  for (const r of rows) {
    await createNotification(Number(r.id), title, body, '/leave');
  }
}

function serializeLeaveRow(r: mysql.RowDataPacket) {
  return {
    id: Number(r.id),
    ref_code: r.ref_code ? String(r.ref_code) : `LV-${r.id}`,
    user_id: Number(r.user_id),
    employee_name: String(r.employee_name || ''),
    employee_title: r.employee_title ? String(r.employee_title) : null,
    employee_avatar: r.employee_avatar ? String(r.employee_avatar) : null,
    entity_id: Number(r.entity_id),
    entity_code: String(r.entity_code || ''),
    entity_name: String(r.entity_name || ''),
    accent_hex: String(r.accent_hex || '#064E3B'),
    leave_type: String(r.leave_type) as LeaveType,
    start_date: toDateOnlyString(r.start_date),
    end_date: toDateOnlyString(r.end_date),
    working_days: Number(r.working_days || 0),
    day_part: String(r.day_part || 'FULL') as 'FULL' | 'HALF_AM' | 'HALF_PM',
    reason: String(r.reason || ''),
    handover_user_id: r.handover_user_id ? Number(r.handover_user_id) : null,
    handover_name: r.handover_name ? String(r.handover_name) : null,
    handover_notes: r.handover_notes ? String(r.handover_notes) : null,
    status: String(r.status),
    admin_approver_name: r.admin_approver_name ? String(r.admin_approver_name) : null,
    admin_decided_at: r.admin_decided_at ? String(r.admin_decided_at) : null,
    admin_comment: r.admin_comment ? String(r.admin_comment) : null,
    exec_approver_name: r.exec_approver_name ? String(r.exec_approver_name) : null,
    exec_decided_at: r.exec_decided_at ? String(r.exec_decided_at) : null,
    exec_comment: r.exec_comment ? String(r.exec_comment) : null,
    recalled_at: r.recalled_at ? String(r.recalled_at) : null,
    recall_reason: r.recall_reason ? String(r.recall_reason) : null,
    attachment_name: r.attachment_name ? String(r.attachment_name) : null,
    has_attachment: Boolean(r.has_attachment),
    has_approval_pdf: Boolean(r.has_approval_pdf),
    drive_folder_url: r.drive_folder_url ? String(r.drive_folder_url) : null,
    drive_file_url: r.drive_file_url ? String(r.drive_file_url) : null,
    approval_pdf_drive_url: r.approval_pdf_drive_url ? String(r.approval_pdf_drive_url) : null,
    gcal_event_url: r.gcal_event_url ? String(r.gcal_event_url) : null,
    stage_due_at: r.stage_due_at ? String(r.stage_due_at) : null,
    created_at: String(r.created_at),
  };
}

// =============================================================================
// PUBLIC SIGNED IN-EMAIL ACTION ROUTES (no login required — token scoped)
// =============================================================================

leaveRouter.get('/email-action/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token || '');
    const pool = getPool();
    const [tokRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT t.*, lr.ref_code, lr.leave_type, lr.start_date, lr.end_date, lr.working_days,
              lr.reason, lr.status, lr.attachment_name, lr.attachment_mime, lr.attachment_data,
              u.name AS employee_name, e.code AS entity_code
       FROM leave_email_tokens t
       JOIN leave_requests lr ON lr.id = t.leave_id
       JOIN users u ON u.id = lr.user_id
       JOIN entities e ON e.id = lr.entity_id
       WHERE t.token = ?`,
      [token]
    );
    const row = tokRows[0];
    if (!row) {
      res.status(404).send(htmlPage('Link Not Found', `<span class="badge">Leave</span><h1>Invalid Link</h1><p>This action link does not exist or has expired.</p><a class="link" href="${config.appUrl}/leave">Open Leave Tracker →</a>`));
      return;
    }

    if (row.action_type === 'VIEW_DOC') {
      if (!row.attachment_data) {
        res.status(404).send('Document not found.');
        return;
      }
      res.setHeader('Content-Type', String(row.attachment_mime || 'application/octet-stream'));
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(String(row.attachment_name || 'document'))}"`);
      res.send(Buffer.from(row.attachment_data));
      return;
    }

    if (row.used_at || row.revoked_at) {
      res.status(409).send(htmlPage('Already Handled', `<span class="badge">Leave</span><h1>Decision Already Recorded</h1><p>This leave request (${esc(row.ref_code)}) has already been acted upon or cancelled. Current status: <strong>${esc(row.status)}</strong>.</p><a class="link" href="${config.appUrl}/leave">Open Leave Tracker →</a>`));
      return;
    }

    const expectedStatus = row.step === 'STEP_ADMIN' ? 'PENDING_ADMIN' : 'PENDING_EXEC';
    if (String(row.status) !== expectedStatus) {
      res.status(409).send(htmlPage('Stage Moved', `<span class="badge">Leave</span><h1>Already Moved to Next Stage</h1><p>${esc(row.ref_code)} is currently <strong>${esc(row.status)}</strong>.</p><a class="link" href="${config.appUrl}/leave">Open Leave Tracker →</a>`));
      return;
    }

    const isApprove = row.action_type === 'APPROVE';
    const stepLabel = row.step === 'STEP_ADMIN' ? 'Step 1 — Admin Manager Review' : 'Step 2 — Final Executive Approval';
    const typeLabel = LEAVE_TYPE_LABELS[String(row.leave_type) as LeaveType] ?? String(row.leave_type);

    res.send(
      htmlPage(
        isApprove ? 'Confirm Leave Approval' : 'Reject Leave Request',
        `<span class="badge">${esc(stepLabel)}</span>
         <h1>${isApprove ? 'Confirm Approval' : 'Reject Leave Request'}</h1>
         <div class="meta">
           <strong>${esc(row.ref_code)}</strong> · ${esc(row.employee_name)} (${esc(row.entity_code)})<br>
           ${esc(typeLabel)} · ${esc(toDateOnlyString(row.start_date))} → ${esc(toDateOnlyString(row.end_date))} (${esc(row.working_days)}d)<br>
           <span style="color:#64748b;">Reason: ${esc(row.reason)}</span>
         </div>
         <form method="POST" action="/api/leave/email-action/execute">
           <input type="hidden" name="token" value="${esc(token)}">
           <label style="font-size:12px;font-weight:700;color:#334155;">${isApprove ? 'Optional comment' : 'Reason for rejection (required)'}</label>
           <textarea name="comment" ${isApprove ? '' : 'required'} placeholder="${isApprove ? 'Add a brief note if needed…' : 'Explain why this leave cannot be approved…'}"></textarea>
           <button type="submit" class="${isApprove ? 'btn-approve' : 'btn-reject'}">${isApprove ? (row.step === 'STEP_ADMIN' ? 'Approve & Forward to Senior Mgmt' : 'Confirm Final Approval') : 'Confirm Rejection'}</button>
         </form>
         <a class="link" href="${config.appUrl}/leave">Open in Portal instead →</a>`
      )
    );
  } catch (err) {
    next(err);
  }
});

leaveRouter.post('/email-action/execute', async (req, res, next) => {
  try {
    const token = String(req.body?.token || '');
    const comment = String(req.body?.comment || '').trim();
    const pool = getPool();

    const [tokRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT t.*, lr.status, lr.ref_code, lr.user_id AS owner_id, lr.working_days, u.name AS actor_name
       FROM leave_email_tokens t
       JOIN leave_requests lr ON lr.id = t.leave_id
       LEFT JOIN users u ON u.id = t.actor_user_id
       WHERE t.token = ?`,
      [token]
    );
    const row = tokRows[0];
    if (!row || row.used_at || row.revoked_at) {
      res.status(409).send(htmlPage('Link Expired', `<span class="badge">Leave</span><h1>Action Already Completed</h1><p>This link has already been used or revoked.</p><a class="link" href="${config.appUrl}/leave">Open Leave Tracker →</a>`));
      return;
    }

    const leaveId = Number(row.leave_id);
    const actorId = row.actor_user_id ? Number(row.actor_user_id) : null;
    const isApprove = row.action_type === 'APPROVE';

    if (!isApprove && !comment) {
      res.status(400).send(htmlPage('Note Required', `<h1>Rejection note required</h1><p>Please go back and enter a brief reason.</p>`));
      return;
    }

    const nowSql = toSqlDateTime(new Date());
    const dueSql = toSqlDateTime(computeStageDueAt('STANDARD'));

    if (row.step === 'STEP_ADMIN') {
      if (String(row.status) !== 'PENDING_ADMIN') {
        res.status(409).send(htmlPage('Already Handled', `<h1>Already processed</h1><p>Current status: ${esc(row.status)}</p>`));
        return;
      }
      if (isApprove) {
        await pool.execute(
          `UPDATE leave_requests SET status='PENDING_EXEC', admin_approver_id=?, admin_decided_at=?, admin_comment=?, stage_entered_at=?, stage_due_at=? WHERE id=?`,
          [actorId, nowSql, comment || null, nowSql, dueSql, leaveId]
        );
        await pool.execute(`UPDATE leave_email_tokens SET used_at = NOW() WHERE token = ?`, [token]);
        await revokeLeaveTokensForStep(leaveId, 'STEP_ADMIN');
        await pool.execute(
          `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment) VALUES ('leave', ?, ?, 'ADMIN_APPROVED', 0, ?)`,
          [leaveId, actorId ?? Number(row.owner_id), comment || 'Approved via email']
        );
        notifyRole('SENIOR_MGMT', 'Leave Final Approval Needed', `${row.ref_code} is ready for final approval.`);
        void sendLeaveForwardedToExec(leaveId);
        res.send(htmlPage('Forwarded to Senior Management', `<span class="badge">Step 1 Complete</span><h1>Approved & Forwarded</h1><p>${esc(row.ref_code)} has been forwarded to Senior Management for final approval.</p><a class="link" href="${config.appUrl}/leave">Open Leave Tracker →</a>`));
        return;
      } else {
        await pool.execute(
          `UPDATE leave_requests SET status='REJECTED', admin_approver_id=?, admin_decided_at=?, admin_comment=? WHERE id=?`,
          [actorId, nowSql, comment, leaveId]
        );
        await pool.execute(`UPDATE leave_email_tokens SET used_at = NOW() WHERE token = ?`, [token]);
        await revokeLeaveTokensForStep(leaveId);
        await pool.execute(
          `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment) VALUES ('leave', ?, ?, 'ADMIN_REJECTED', 0, ?)`,
          [leaveId, actorId ?? Number(row.owner_id), comment]
        );
        createNotification(Number(row.owner_id), 'Leave Request Rejected', `${row.ref_code} was rejected during Admin review.`);
        void sendLeaveDecisionEmail(leaveId, 'REJECTED', comment);
        res.send(htmlPage('Leave Rejected', `<span class="badge">Rejected</span><h1>Decision Recorded</h1><p>${esc(row.ref_code)} has been rejected and the employee notified.</p><a class="link" href="${config.appUrl}/leave">Open Leave Tracker →</a>`));
        return;
      }
    }

    if (row.step === 'STEP_EXEC') {
      if (String(row.status) !== 'PENDING_EXEC') {
        res.status(409).send(htmlPage('Already Handled', `<h1>Already processed</h1><p>Current status: ${esc(row.status)}</p>`));
        return;
      }
      if (isApprove) {
        await pool.execute(
          `UPDATE leave_requests SET status='APPROVED', exec_approver_id=?, exec_decided_at=?, exec_comment=? WHERE id=?`,
          [actorId, nowSql, comment || null, leaveId]
        );
        await pool.execute(`UPDATE leave_email_tokens SET used_at = NOW() WHERE token = ?`, [token]);
        await revokeLeaveTokensForStep(leaveId, 'STEP_EXEC');
        await pool.execute(
          `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment) VALUES ('leave', ?, ?, 'EXEC_APPROVED', 0, ?)`,
          [leaveId, actorId ?? Number(row.owner_id), comment || 'Approved via email']
        );
        createNotification(Number(row.owner_id), 'Leave Approved', `${row.ref_code} has received final approval.`);
        void generateAndPersistLeaveApprovalPdf(leaveId);
        void syncLeaveToGoogleCalendar(leaveId);
        void sendLeaveDecisionEmail(leaveId, 'APPROVED', comment);
        res.send(htmlPage('Leave Approved', `<span class="badge">Approved</span><h1>Leave Request Approved</h1><p>${esc(row.ref_code)} is now approved. Official approval PDF synced to Drive, and the employee &amp; handover contact have been notified.</p><a class="link" href="${config.appUrl}/leave">Open Leave Tracker →</a>`));
        return;
      } else {
        await pool.execute(
          `UPDATE leave_requests SET status='REJECTED', exec_approver_id=?, exec_decided_at=?, exec_comment=? WHERE id=?`,
          [actorId, nowSql, comment, leaveId]
        );
        await pool.execute(`UPDATE leave_email_tokens SET used_at = NOW() WHERE token = ?`, [token]);
        await revokeLeaveTokensForStep(leaveId);
        await pool.execute(
          `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment) VALUES ('leave', ?, ?, 'EXEC_REJECTED', 0, ?)`,
          [leaveId, actorId ?? Number(row.owner_id), comment]
        );
        createNotification(Number(row.owner_id), 'Leave Request Rejected', `${row.ref_code} was rejected by Senior Management.`);
        void sendLeaveDecisionEmail(leaveId, 'REJECTED', comment);
        res.send(htmlPage('Leave Rejected', `<span class="badge">Rejected</span><h1>Decision Recorded</h1><p>${esc(row.ref_code)} has been rejected and the employee notified.</p><a class="link" href="${config.appUrl}/leave">Open Leave Tracker →</a>`));
        return;
      }
    }

    res.status(400).send('Unsupported action step.');
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// AUTHENTICATED ROUTES
// =============================================================================

leaveRouter.use(requireAuth);

leaveRouter.get('/', async (req, res, next) => {
  try {
    const pool = getPool();
    const user = req.user!;
    const year = Number(req.query.year) || new Date().getUTCFullYear();
    const entity = String(req.query.entity || 'ALL').toUpperCase();
    const status = String(req.query.status || 'ALL').toUpperCase();
    const leaveType = String(req.query.type || 'ALL').toUpperCase();

    const params: unknown[] = [];
    const where: string[] = ['1=1'];
    if (entity !== 'ALL') {
      where.push('e.code = ?');
      params.push(entity);
    }
    if (status !== 'ALL') {
      where.push('lr.status = ?');
      params.push(status);
    }
    if (leaveType !== 'ALL') {
      where.push('lr.leave_type = ?');
      params.push(leaveType);
    }

    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT lr.id, lr.ref_code, lr.user_id, lr.entity_id, lr.leave_type, lr.start_date, lr.end_date,
              lr.working_days, lr.day_part, lr.reason, lr.handover_user_id, lr.handover_notes, lr.status,
              lr.admin_decided_at, lr.admin_comment, lr.exec_decided_at, lr.exec_comment,
              lr.recalled_at, lr.recall_reason,
              lr.attachment_name, (lr.attachment_data IS NOT NULL) AS has_attachment,
              (lr.approval_pdf_data IS NOT NULL) AS has_approval_pdf,
              lr.drive_folder_url, lr.drive_file_url, lr.approval_pdf_drive_url, lr.gcal_event_url,
              lr.stage_due_at, lr.created_at,
              u.name AS employee_name, u.job_title AS employee_title, u.avatar_url AS employee_avatar,
              e.code AS entity_code, e.name AS entity_name, e.accent_hex,
              hu.name AS handover_name,
              au.name AS admin_approver_name,
              eu.name AS exec_approver_name
       FROM leave_requests lr
       JOIN users u ON u.id = lr.user_id
       JOIN entities e ON e.id = lr.entity_id
       LEFT JOIN users hu ON hu.id = lr.handover_user_id
       LEFT JOIN users au ON au.id = lr.admin_approver_id
       LEFT JOIN users eu ON eu.id = lr.exec_approver_id
       WHERE ${where.join(' AND ')}
       ORDER BY lr.created_at DESC
       LIMIT 300`,
      params
    );

    const balance = await getUserLeaveBalance(user.id, year);

    const [holidayRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, holiday_date, name, year FROM public_holidays WHERE year IN (?, ?) ORDER BY holiday_date ASC`,
      [year, year + 1]
    );
    const holidays = holidayRows.map((h) => ({
      id: Number(h.id),
      holiday_date: toDateOnlyString(h.holiday_date),
      name: String(h.name),
      year: Number(h.year),
    }));

    const [userRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, name, job_title, primary_email, avatar_url FROM users WHERE active = 1 ORDER BY name ASC`
    );
    const users = userRows.map((u) => ({
      id: Number(u.id),
      name: String(u.name),
      job_title: String(u.job_title || ''),
      email: String(u.primary_email),
      avatar_url: u.avatar_url ? String(u.avatar_url) : null,
    }));

    const todayIso = new Date().toISOString().slice(0, 10);
    const items = rows.map(serializeLeaveRow);
    const summary = {
      pendingAdmin: items.filter((i) => i.status === 'PENDING_ADMIN').length,
      pendingExec: items.filter((i) => i.status === 'PENDING_EXEC').length,
      approvedCount: items.filter((i) => i.status === 'APPROVED').length,
      onLeaveToday: items.filter(
        (i) => i.status === 'APPROVED' && i.start_date <= todayIso && i.end_date >= todayIso
      ).length,
    };

    let entitlements: {
      user_id: number;
      name: string;
      email: string;
      annual_days: number;
      carry_over_days: number;
      used_annual: number;
      remaining_annual: number;
      notes: string | null;
    }[] = [];

    if (hasRole(user, 'ADMIN', 'SYS_ADMIN')) {
      const [entRows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT u.id AS user_id, u.name, u.primary_email,
                COALESCE(le.annual_days, ?) AS annual_days,
                COALESCE(le.carry_over_days, 0) AS carry_over_days,
                le.notes,
                COALESCE((
                  SELECT SUM(working_days) FROM leave_requests lr
                  WHERE lr.user_id = u.id AND YEAR(lr.start_date) = ?
                    AND lr.leave_type = 'ANNUAL' AND lr.status = 'APPROVED'
                ), 0) AS used_annual,
                COALESCE((
                  SELECT SUM(working_days) FROM leave_requests lr
                  WHERE lr.user_id = u.id AND YEAR(lr.start_date) = ?
                    AND lr.leave_type = 'ANNUAL' AND lr.status IN ('PENDING_ADMIN','PENDING_EXEC')
                ), 0) AS pending_annual
         FROM users u
         LEFT JOIN leave_entitlements le ON le.user_id = u.id AND le.year = ?
         WHERE u.active = 1
         ORDER BY u.name ASC`,
        [DEFAULT_ANNUAL_DAYS, year, year, year]
      );
      entitlements = entRows.map((r) => {
        const annual = Number(r.annual_days);
        const carry = Number(r.carry_over_days);
        const used = Number(r.used_annual);
        const pending = Number(r.pending_annual);
        return {
          user_id: Number(r.user_id),
          name: String(r.name),
          email: String(r.primary_email),
          annual_days: annual,
          carry_over_days: carry,
          used_annual: used,
          remaining_annual: Math.max(0, annual + carry - used - pending),
          notes: r.notes ? String(r.notes) : null,
        };
      });
    }

    res.json({
      items,
      balance,
      holidays,
      users,
      entitlements,
      summary,
      year,
      calendarSyncedConfigured: config.isCalendarConfigured(),
    });
  } catch (err) {
    next(err);
  }
});

// CSV Export for HR & Payroll (requests or employee balances including Unpaid Leave)
leaveRouter.get(
  '/export.csv',
  requireRole('ADMIN', 'FINANCE', 'SYS_ADMIN', 'SENIOR_MGMT'),
  async (req, res, next) => {
    try {
      const pool = getPool();
      const year = Number(req.query.year) || new Date().getUTCFullYear();
      const kind = String(req.query.kind || 'requests').toLowerCase();
      const entity = String(req.query.entity || 'ALL').toUpperCase();

      const csvCell = (v: unknown) => {
        const s = String(v ?? '').replace(/"/g, '""');
        return /[",\n\r]/.test(s) ? `"${s}"` : s;
      };

      if (kind === 'balances') {
        const [rows] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT u.name, u.primary_email, u.job_title,
                  COALESCE(le.annual_days, ?) AS annual_days,
                  COALESCE(le.carry_over_days, 0) AS carry_over_days,
                  COALESCE((SELECT SUM(working_days) FROM leave_requests lr WHERE lr.user_id = u.id AND YEAR(lr.start_date) = ? AND lr.leave_type = 'ANNUAL' AND lr.status = 'APPROVED'), 0) AS annual_used,
                  COALESCE((SELECT SUM(working_days) FROM leave_requests lr WHERE lr.user_id = u.id AND YEAR(lr.start_date) = ? AND lr.leave_type = 'SICK' AND lr.status = 'APPROVED'), 0) AS sick_used,
                  COALESCE((SELECT SUM(working_days) FROM leave_requests lr WHERE lr.user_id = u.id AND YEAR(lr.start_date) = ? AND lr.leave_type = 'UNPAID' AND lr.status = 'APPROVED'), 0) AS unpaid_used,
                  COALESCE((SELECT SUM(working_days) FROM leave_requests lr WHERE lr.user_id = u.id AND YEAR(lr.start_date) = ? AND lr.leave_type NOT IN ('ANNUAL','SICK','UNPAID') AND lr.status = 'APPROVED'), 0) AS other_used
           FROM users u
           LEFT JOIN leave_entitlements le ON le.user_id = u.id AND le.year = ?
           WHERE u.active = 1
           ORDER BY u.name ASC`,
          [DEFAULT_ANNUAL_DAYS, year, year, year, year, year]
        );
        const header = [
          'Employee',
          'Email',
          'Job Title',
          'Year',
          'Annual Allowance',
          'Carry Over',
          'Annual Used',
          'Annual Remaining',
          'Sick Days',
          'Unpaid Days (Payroll)',
          'Other Leave Days',
        ];
        const lines = [header.join(',')];
        for (const r of rows) {
          const rem = Math.max(0, Number(r.annual_days) + Number(r.carry_over_days) - Number(r.annual_used));
          lines.push(
            [
              r.name,
              r.primary_email,
              r.job_title,
              year,
              r.annual_days,
              r.carry_over_days,
              r.annual_used,
              rem,
              r.sick_used,
              r.unpaid_used,
              r.other_used,
            ]
              .map(csvCell)
              .join(',')
          );
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="vulcan-leave-balances-${year}.csv"`);
        res.send(lines.join('\r\n'));
        return;
      }

      const params: unknown[] = [year];
      let entityWhere = '';
      if (entity !== 'ALL') {
        entityWhere = 'AND e.code = ?';
        params.push(entity);
      }

      const [rows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT lr.ref_code, u.name AS employee_name, u.primary_email, e.code AS entity_code,
                lr.leave_type, lr.start_date, lr.end_date, lr.working_days, lr.day_part,
                lr.status, hu.name AS handover_name, au.name AS admin_name, eu.name AS exec_name,
                lr.reason, lr.created_at
         FROM leave_requests lr
         JOIN users u ON u.id = lr.user_id
         JOIN entities e ON e.id = lr.entity_id
         LEFT JOIN users hu ON hu.id = lr.handover_user_id
         LEFT JOIN users au ON au.id = lr.admin_approver_id
         LEFT JOIN users eu ON eu.id = lr.exec_approver_id
         WHERE YEAR(lr.start_date) = ? ${entityWhere}
         ORDER BY lr.start_date DESC`,
        params
      );

      const header = [
        'Ref Code',
        'Employee',
        'Email',
        'Subsidiary',
        'Leave Type',
        'Start Date',
        'End Date',
        'Working Days',
        'Day Part',
        'Status',
        'Handover Cover',
        'Admin Approver',
        'Exec Approver',
        'Reason',
        'Submitted At',
      ];
      const lines = [header.join(',')];
      for (const r of rows) {
        lines.push(
          [
            r.ref_code,
            r.employee_name,
            r.primary_email,
            r.entity_code,
            LEAVE_TYPE_LABELS[String(r.leave_type) as LeaveType] ?? r.leave_type,
            toDateOnlyString(r.start_date),
            toDateOnlyString(r.end_date),
            r.working_days,
            r.day_part || 'FULL',
            r.status,
            r.handover_name || '',
            r.admin_name || '',
            r.exec_name || '',
            r.reason,
            String(r.created_at),
          ]
            .map(csvCell)
            .join(',')
        );
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="vulcan-leave-requests-${year}${entity !== 'ALL' ? `-${entity}` : ''}.csv"`
      );
      res.send(lines.join('\r\n'));
    } catch (err) {
      next(err);
    }
  }
);

// Official Leave Approval Slip PDF (inline preview; auto-generates if missing for approved leave)
leaveRouter.get('/:id/approval-pdf', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT ref_code, status, approval_pdf_data FROM leave_requests WHERE id = ?`,
      [id]
    );
    const row = rows[0];
    if (!row) {
      res.status(404).json({ error: 'Leave request not found.' });
      return;
    }
    if (String(row.status) !== 'APPROVED') {
      res.status(409).json({ error: 'Approval slip is only available once final approval is granted.' });
      return;
    }
    let pdfBuf: Buffer | null = row.approval_pdf_data ? Buffer.from(row.approval_pdf_data) : null;
    if (!pdfBuf) {
      pdfBuf = await generateAndPersistLeaveApprovalPdf(id);
    }
    if (!pdfBuf) {
      res.status(500).json({ error: 'Could not generate approval PDF.' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(String(row.ref_code || `LV-${id}`))}_Approval_Slip.pdf"`
    );
    res.send(pdfBuf);
  } catch (err) {
    next(err);
  }
});

leaveRouter.get('/:id/attachment', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT attachment_name, attachment_mime, attachment_data FROM leave_requests WHERE id = ?`,
      [id]
    );
    const row = rows[0];
    if (!row || !row.attachment_data) {
      res.status(404).json({ error: 'No supporting document attached.' });
      return;
    }
    res.setHeader('Content-Type', String(row.attachment_mime || 'application/octet-stream'));
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(String(row.attachment_name || 'document'))}"`
    );
    res.send(Buffer.from(row.attachment_data));
  } catch (err) {
    next(err);
  }
});

leaveRouter.post('/', upload.single('attachment'), async (req, res, next) => {
  try {
    const pool = getPool();
    const user = req.user!;
    const entityId = Number(req.body.entity_id || user.entity_ids[0] || 1);
    const leaveType = String(req.body.leave_type || 'ANNUAL').toUpperCase() as LeaveType;
    const startDate = String(req.body.start_date || '').slice(0, 10);
    const endDate = String(req.body.end_date || '').slice(0, 10);
    const reason = String(req.body.reason || '').trim();
    const handoverUserId = req.body.handover_user_id ? Number(req.body.handover_user_id) : null;
    const handoverNotes = String(req.body.handover_notes || '').trim() || null;

    if (!LEAVE_TYPES.includes(leaveType)) {
      res.status(400).json({ error: 'Invalid leave type.' });
      return;
    }
    if (!startDate || !endDate || endDate < startDate) {
      res.status(400).json({ error: 'Please select a valid start and end date.' });
      return;
    }
    if (!reason) {
      res.status(400).json({ error: 'Please provide a brief reason for your leave.' });
      return;
    }

    const holidaySet = await getHolidaySet(startDate, endDate);
    const rawDayPart = String(req.body.day_part || 'FULL').toUpperCase();
    const dayPart: 'FULL' | 'HALF_AM' | 'HALF_PM' =
      startDate === endDate && (rawDayPart === 'HALF_AM' || rawDayPart === 'HALF_PM')
        ? rawDayPart
        : 'FULL';

    let workingDays = calculateWorkingDays(startDate, endDate, holidaySet);
    if (workingDays <= 0) {
      res.status(400).json({
        error: 'Selected dates only fall on weekends or public holidays (0 working days).',
      });
      return;
    }
    if (dayPart !== 'FULL' && workingDays === 1) {
      workingDays = 0.5;
    }

    // Sick leave > 2 working days requires medical note / supporting document
    if (leaveType === 'SICK' && workingDays > 2 && !req.file) {
      res.status(400).json({
        error: 'A medical note / supporting document is required for Sick Leave exceeding 2 working days.',
      });
      return;
    }

    // Annual leave balance check
    if (leaveType === 'ANNUAL') {
      const year = Number(startDate.slice(0, 4));
      const balance = await getUserLeaveBalance(user.id, year);
      if (workingDays > balance.remaining_annual) {
        res.status(400).json({
          error: `Insufficient annual leave balance. Requested ${workingDays} day(s), available ${balance.remaining_annual} day(s) for ${year}.`,
        });
        return;
      }
    }

    // Transactional overlap checks & insert so double-clicks or errors can never create duplicates
    const UNAVOIDABLE_TYPES: LeaveType[] = ['SICK', 'BEREAVEMENT', 'MATERNITY_PATERNITY'];
    const isUnavoidable = UNAVOIDABLE_TYPES.includes(leaveType);
    const nowSql = toSqlDateTime(new Date());
    const dueSql = toSqlDateTime(computeStageDueAt('STANDARD'));

    const conn = await pool.getConnection();
    let leaveId = 0;
    let refCode = '';
    try {
      await conn.beginTransaction();

      // 1. Self-overlap hard block (ALWAYS — a user can never book the same date twice)
      const [selfConflicts] = await conn.query<mysql.RowDataPacket[]>(
        `SELECT id, ref_code, start_date, end_date, status
         FROM leave_requests
         WHERE user_id = ?
           AND status IN ('PENDING_ADMIN', 'PENDING_EXEC', 'APPROVED')
           AND start_date <= ?
           AND end_date >= ?
         ORDER BY start_date ASC
         FOR UPDATE`,
        [user.id, endDate, startDate]
      );
      if (selfConflicts.length > 0) {
        await conn.rollback();
        const sc = selfConflicts[0];
        res.status(409).json({
          error: `You already booked these dates (${String(sc.ref_code || `LV-${sc.id}`)}: ${toDateOnlyString(sc.start_date)} to ${toDateOnlyString(sc.end_date)}). A date can only be booked once.`,
        });
        return;
      }

      // 2. Same-subsidiary colleague no-overlap policy:
      // Hard-block planned leave types; warn-only for urgent/unavoidable types.
      const [conflicts] = await conn.query<mysql.RowDataPacket[]>(
        `SELECT lr.id, lr.ref_code, lr.start_date, lr.end_date, lr.status, u.name AS employee_name
         FROM leave_requests lr
         JOIN users u ON u.id = lr.user_id
         WHERE lr.entity_id = ?
           AND lr.user_id <> ?
           AND lr.status IN ('PENDING_ADMIN', 'PENDING_EXEC', 'APPROVED')
           AND lr.start_date <= ?
           AND lr.end_date >= ?
         ORDER BY lr.start_date ASC
         FOR UPDATE`,
        [entityId, user.id, endDate, startDate]
      );

      if (conflicts.length > 0 && !isUnavoidable) {
        await conn.rollback();
        const c = conflicts[0];
        res.status(409).json({
          error: `These dates are blocked: ${String(c.employee_name)} (${String(c.ref_code || '')}) is already scheduled off from ${toDateOnlyString(c.start_date)} to ${toDateOnlyString(c.end_date)}. Only one colleague per subsidiary can be on planned leave at a time.`,
        });
        return;
      }

      const overlapNote =
        conflicts.length > 0
          ? ` [OVERLAP WARNING: overlaps with ${conflicts
              .map((c) => `${String(c.employee_name)} (${toDateOnlyString(c.start_date)}→${toDateOnlyString(c.end_date)})`)
              .join(', ')}]`
          : '';

      const [result] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO leave_requests
          (user_id, entity_id, leave_type, start_date, end_date, working_days, day_part, reason,
           handover_user_id, handover_notes, status,
           attachment_name, attachment_mime, attachment_data,
           stage_entered_at, stage_due_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_ADMIN', ?, ?, ?, ?, ?)`,
        [
          user.id,
          entityId,
          leaveType,
          startDate,
          endDate,
          workingDays,
          dayPart,
          reason,
          handoverUserId || null,
          handoverNotes,
          req.file ? req.file.originalname : null,
          req.file ? req.file.mimetype : null,
          req.file ? req.file.buffer : null,
          nowSql,
          dueSql,
        ]
      );

      leaveId = result.insertId;
      const yearStr = startDate.slice(0, 4);
      refCode = `LV-${yearStr}-${String(leaveId).padStart(4, '0')}`;
      await conn.execute(`UPDATE leave_requests SET ref_code = ? WHERE id = ?`, [refCode, leaveId]);

      await conn.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment)
         VALUES ('leave', ?, ?, 'SUBMITTED', 0, ?)`,
        [
          leaveId,
          user.id,
          `${LEAVE_TYPE_LABELS[leaveType]}: ${startDate} to ${endDate} (${workingDays}d)${overlapNote}`,
        ]
      );

      await conn.commit();
    } catch (txErr) {
      await conn.rollback();
      throw txErr;
    } finally {
      conn.release();
    }

    // Sync attachment to Google Drive asynchronously
    if (req.file) {
      void syncLeaveAttachmentToDrive(leaveId);
    }

    // Notify Admin Manager(s) in-app & by email
    await notifyRole('ADMIN', 'New Leave Request', `${user.name} requested ${workingDays}d (${refCode}).`);
    void sendLeaveSubmittedToAdmin(leaveId);

    res.status(201).json({ id: leaveId, ref_code: refCode, working_days: workingDays });
  } catch (err) {
    next(err);
  }
});

// Upload or replace supporting document (auto-syncs to Google Drive)
leaveRouter.post('/:id/attachment', upload.single('attachment'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const user = req.user!;
    if (!req.file) {
      res.status(400).json({ error: 'Please attach a file.' });
      return;
    }
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT user_id FROM leave_requests WHERE id = ?`,
      [id]
    );
    if (!rows[0]) {
      res.status(404).json({ error: 'Leave request not found.' });
      return;
    }
    if (Number(rows[0].user_id) !== user.id && !hasRole(user, 'ADMIN', 'SYS_ADMIN')) {
      res.status(403).json({ error: 'Only the requester or Admin can upload supporting documents.' });
      return;
    }
    await pool.execute(
      `UPDATE leave_requests SET attachment_name=?, attachment_mime=?, attachment_data=? WHERE id=?`,
      [req.file.originalname, req.file.mimetype, req.file.buffer, id]
    );
    void syncLeaveAttachmentToDrive(id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Step 1: Strict ADMIN role decision
leaveRouter.post('/:id/admin-decision', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const user = req.user!;
    const decision = String(req.body.decision || '').toUpperCase();
    const comment = String(req.body.comment || '').trim();
    const pool = getPool();

    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, ref_code, user_id, status FROM leave_requests WHERE id = ?`,
      [id]
    );
    const lr = rows[0];
    if (!lr) {
      res.status(404).json({ error: 'Leave request not found.' });
      return;
    }
    if (String(lr.status) !== 'PENDING_ADMIN') {
      res.status(409).json({ error: `Cannot complete Step 1 review while status is ${lr.status}.` });
      return;
    }

    const nowSql = toSqlDateTime(new Date());
    const dueSql = toSqlDateTime(computeStageDueAt('STANDARD'));

    if (decision === 'APPROVE') {
      await pool.execute(
        `UPDATE leave_requests SET status='PENDING_EXEC', admin_approver_id=?, admin_decided_at=?, admin_comment=?, stage_entered_at=?, stage_due_at=? WHERE id=?`,
        [user.id, nowSql, comment || null, nowSql, dueSql, id]
      );
      await revokeLeaveTokensForStep(id, 'STEP_ADMIN');
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment)
         VALUES ('leave', ?, ?, 'ADMIN_APPROVED', 0, ?)`,
        [id, user.id, comment || 'Forwarded to Senior Management']
      );
      await notifyRole('SENIOR_MGMT', 'Leave Final Approval Needed', `${lr.ref_code} is ready for final approval.`);
      void sendLeaveForwardedToExec(id);
      res.json({ ok: true, status: 'PENDING_EXEC' });
      return;
    }

    if (decision === 'REJECT') {
      if (!comment) {
        res.status(400).json({ error: 'Please include a reason for rejecting this request.' });
        return;
      }
      await pool.execute(
        `UPDATE leave_requests SET status='REJECTED', admin_approver_id=?, admin_decided_at=?, admin_comment=? WHERE id=?`,
        [user.id, nowSql, comment, id]
      );
      await revokeLeaveTokensForStep(id);
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment)
         VALUES ('leave', ?, ?, 'ADMIN_REJECTED', 0, ?)`,
        [id, user.id, comment]
      );
      await createNotification(Number(lr.user_id), 'Leave Request Rejected', `${lr.ref_code} was rejected by Admin.`);
      void sendLeaveDecisionEmail(id, 'REJECTED', comment);
      res.json({ ok: true, status: 'REJECTED' });
      return;
    }

    res.status(400).json({ error: 'Invalid decision.' });
  } catch (err) {
    next(err);
  }
});

// Step 2: Strict SENIOR_MGMT final approval
leaveRouter.post('/:id/exec-decision', requireRole('SENIOR_MGMT'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const user = req.user!;
    const decision = String(req.body.decision || '').toUpperCase();
    const comment = String(req.body.comment || '').trim();
    const pool = getPool();

    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, ref_code, user_id, status FROM leave_requests WHERE id = ?`,
      [id]
    );
    const lr = rows[0];
    if (!lr) {
      res.status(404).json({ error: 'Leave request not found.' });
      return;
    }
    if (String(lr.status) !== 'PENDING_EXEC') {
      res.status(409).json({ error: `Cannot give final approval while status is ${lr.status}.` });
      return;
    }

    const nowSql = toSqlDateTime(new Date());

    if (decision === 'APPROVE') {
      await pool.execute(
        `UPDATE leave_requests SET status='APPROVED', exec_approver_id=?, exec_decided_at=?, exec_comment=? WHERE id=?`,
        [user.id, nowSql, comment || null, id]
      );
      await revokeLeaveTokensForStep(id, 'STEP_EXEC');
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment)
         VALUES ('leave', ?, ?, 'EXEC_APPROVED', 0, ?)`,
        [id, user.id, comment || 'Final approval granted']
      );
      await createNotification(Number(lr.user_id), 'Leave Approved', `${lr.ref_code} has been approved.`);
      void generateAndPersistLeaveApprovalPdf(id);
      void syncLeaveToGoogleCalendar(id);
      void sendLeaveDecisionEmail(id, 'APPROVED', comment);
      res.json({ ok: true, status: 'APPROVED' });
      return;
    }

    if (decision === 'REJECT') {
      if (!comment) {
        res.status(400).json({ error: 'Please include a reason for rejecting this request.' });
        return;
      }
      await pool.execute(
        `UPDATE leave_requests SET status='REJECTED', exec_approver_id=?, exec_decided_at=?, exec_comment=? WHERE id=?`,
        [user.id, nowSql, comment, id]
      );
      await revokeLeaveTokensForStep(id);
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment)
         VALUES ('leave', ?, ?, 'EXEC_REJECTED', 0, ?)`,
        [id, user.id, comment]
      );
      await createNotification(Number(lr.user_id), 'Leave Request Rejected', `${lr.ref_code} was rejected by Senior Management.`);
      void sendLeaveDecisionEmail(id, 'REJECTED', comment);
      res.json({ ok: true, status: 'REJECTED' });
      return;
    }

    res.status(400).json({ error: 'Invalid decision.' });
  } catch (err) {
    next(err);
  }
});

// Requester cancel while pending
leaveRouter.post('/:id/cancel', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const user = req.user!;
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, user_id, status FROM leave_requests WHERE id = ?`,
      [id]
    );
    const lr = rows[0];
    if (!lr) {
      res.status(404).json({ error: 'Leave request not found.' });
      return;
    }
    if (Number(lr.user_id) !== user.id) {
      res.status(403).json({ error: 'Only the requester can cancel this leave request.' });
      return;
    }
    if (!['PENDING_ADMIN', 'PENDING_EXEC'].includes(String(lr.status))) {
      res.status(409).json({ error: 'Only pending leave requests can be cancelled.' });
      return;
    }
    await pool.execute(`UPDATE leave_requests SET status='CANCELLED' WHERE id=?`, [id]);
    await revokeLeaveTokensForStep(id);
    await pool.execute(
      `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment)
       VALUES ('leave', ?, ?, 'CANCELLED', 0, 'Cancelled by requester')`,
      [id, user.id]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Admin/SYS_ADMIN: Recall (Cancel) or Early Return (Shorten) an APPROVED leave — restores balance & frees dates
leaveRouter.post('/:id/recall', requireRole('ADMIN', 'SYS_ADMIN'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const user = req.user!;
    const mode = String(req.body.mode || 'CANCEL').toUpperCase() as 'CANCEL' | 'EARLY_RETURN';
    const reason = String(req.body.reason || '').trim();
    const newEndDate = String(req.body.new_end_date || '').slice(0, 10);

    if (!reason) {
      res.status(400).json({ error: 'Please provide a reason for recalling or shortening this leave.' });
      return;
    }

    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, ref_code, user_id, start_date, end_date, working_days, day_part, status
       FROM leave_requests WHERE id = ?`,
      [id]
    );
    const lr = rows[0];
    if (!lr) {
      res.status(404).json({ error: 'Leave request not found.' });
      return;
    }
    if (String(lr.status) !== 'APPROVED') {
      res.status(409).json({ error: 'Only approved leave requests can be recalled or shortened.' });
      return;
    }

    const startIso = toDateOnlyString(lr.start_date);
    const currentEndIso = toDateOnlyString(lr.end_date);
    const nowSql = toSqlDateTime(new Date());

    if (mode === 'CANCEL') {
      await pool.execute(
        `UPDATE leave_requests SET status='CANCELLED', recalled_by=?, recalled_at=?, recall_reason=? WHERE id=?`,
        [user.id, nowSql, reason, id]
      );
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment)
         VALUES ('leave', ?, ?, 'ADMIN_RECALLED_CANCELLED', 0, ?)`,
        [id, user.id, `Recalled/Cancelled approved leave: ${reason}`]
      );
      void deleteLeaveFromGoogleCalendar(id);
      void sendLeaveRecallEmail(id, 'CANCEL', reason);
      res.json({ ok: true, status: 'CANCELLED' });
      return;
    }

    if (mode === 'EARLY_RETURN') {
      if (!newEndDate || newEndDate < startIso || newEndDate >= currentEndIso) {
        res.status(400).json({
          error: `Early return date must be between ${startIso} and the day before ${currentEndIso}.`,
        });
        return;
      }
      const holidaySet = await getHolidaySet(startIso, newEndDate);
      let updatedDays = calculateWorkingDays(startIso, newEndDate, holidaySet);
      if (updatedDays <= 0) {
        res.status(400).json({ error: 'Updated range has 0 working days; use Full Recall / Cancel instead.' });
        return;
      }
      if (String(lr.day_part || 'FULL') !== 'FULL' && startIso === newEndDate && updatedDays === 1) {
        updatedDays = 0.5;
      }

      await pool.execute(
        `UPDATE leave_requests
         SET end_date=?, working_days=?, recalled_by=?, recalled_at=?, recall_reason=?
         WHERE id=?`,
        [newEndDate, updatedDays, user.id, nowSql, reason, id]
      );
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment)
         VALUES ('leave', ?, ?, 'ADMIN_EARLY_RETURN', 0, ?)`,
        [
          id,
          user.id,
          `Shortened end date from ${currentEndIso} to ${newEndDate} (${lr.working_days}d -> ${updatedDays}d): ${reason}`,
        ]
      );
      void generateAndPersistLeaveApprovalPdf(id);
      void syncLeaveToGoogleCalendar(id);
      void sendLeaveRecallEmail(id, 'EARLY_RETURN', reason);
      res.json({ ok: true, end_date: newEndDate, working_days: updatedDays });
      return;
    }

    res.status(400).json({ error: 'Invalid recall mode.' });
  } catch (err) {
    next(err);
  }
});

// Admin/SYS_ADMIN: Manage per-employee annual leave entitlement
leaveRouter.put('/entitlements/:userId', requireRole('ADMIN', 'SYS_ADMIN'), async (req, res, next) => {
  try {
    const targetUserId = Number(req.params.userId);
    const year = Number(req.body.year) || new Date().getUTCFullYear();
    const annualDays = Math.max(0, Number(req.body.annual_days ?? DEFAULT_ANNUAL_DAYS));
    const carryOverDays = Number(req.body.carry_over_days ?? 0);
    const notes = String(req.body.notes || '').trim() || null;
    await getPool().execute(
      `INSERT INTO leave_entitlements (user_id, year, annual_days, carry_over_days, notes, updated_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE annual_days=VALUES(annual_days), carry_over_days=VALUES(carry_over_days), notes=VALUES(notes), updated_by=VALUES(updated_by)`,
      [targetUserId, year, annualDays, carryOverDays, notes, req.user!.id]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Admin/SYS_ADMIN: Manage Ghana public holidays
leaveRouter.post('/holidays', requireRole('ADMIN', 'SYS_ADMIN'), async (req, res, next) => {
  try {
    const holidayDate = String(req.body.holiday_date || '').slice(0, 10);
    const name = String(req.body.name || '').trim();
    if (!holidayDate || !name) {
      res.status(400).json({ error: 'Date and holiday name are required.' });
      return;
    }
    const year = Number(holidayDate.slice(0, 4));
    await getPool().execute(
      `INSERT INTO public_holidays (holiday_date, name, year) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), year=VALUES(year)`,
      [holidayDate, name, year]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

leaveRouter.delete('/holidays/:id', requireRole('ADMIN', 'SYS_ADMIN'), async (req, res, next) => {
  try {
    await getPool().execute(`DELETE FROM public_holidays WHERE id = ?`, [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
