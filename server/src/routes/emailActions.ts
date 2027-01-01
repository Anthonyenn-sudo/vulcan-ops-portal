import { Router } from 'express';
import type mysql from 'mysql2/promise';
import path from 'node:path';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { notifyProcurementStageChange, revokeRequestActionTokens } from '../services/mailer.js';
import { renameMemoPacketFolder } from '../services/googleDrive.js';
import { computeStageDueAt, toSqlDateTime } from '../services/sla.js';

export const emailActionsRouter = Router();

function nowSql(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderActionPage(opts: {
  title: string;
  eyebrow: string;
  bodyHtml: string;
  tone?: 'emerald' | 'rose' | 'slate';
}): string {
  const accent =
    opts.tone === 'rose' ? '#BE123C' : opts.tone === 'slate' ? '#0F172A' : '#065F46';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(opts.title)} — Vulcan Ops</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#eceef2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="width:100%;max-width:480px;background:#ffffff;border-radius:24px;overflow:hidden;box-shadow:0 24px 60px -20px rgba(15,23,42,0.22);border:1px solid #e2e8f0;">
    <div style="background:${accent};padding:20px 24px;color:#ffffff;">
      <div style="font-size:10px;letter-spacing:0.14em;text-transform:uppercase;opacity:0.85;font-weight:700;">${escapeHtml(opts.eyebrow)}</div>
      <h1 style="margin:6px 0 0;font-size:20px;font-weight:800;line-height:1.25;">${escapeHtml(opts.title)}</h1>
    </div>
    <div style="padding:24px;">
      ${opts.bodyHtml}
      <div style="margin-top:22px;padding-top:14px;border-top:1px solid #f1f5f9;font-size:11px;color:#94a3b8;text-align:center;">
        Vulcan Group Unified Operations Portal
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function getFxRate(conn: mysql.PoolConnection): Promise<number> {
  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT setting_value FROM app_settings WHERE setting_key = 'usd_to_ghs_rate'`
  );
  const val = Number(rows[0]?.setting_value ?? 15.5);
  return Number.isFinite(val) && val > 0 ? val : 15.5;
}

async function nextRefCode(conn: mysql.PoolConnection, entityCode: string): Promise<string> {
  const year = new Date().getUTCFullYear();
  const key = `${entityCode}-FM-${year}`;
  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT last_value FROM ref_counters WHERE counter_key = ? FOR UPDATE`,
    [key]
  );
  let nextVal = 1;
  if (rows.length === 0) {
    await conn.execute(`INSERT INTO ref_counters (counter_key, last_value) VALUES (?, 1)`, [key]);
  } else {
    nextVal = Number(rows[0].last_value) + 1;
    await conn.execute(`UPDATE ref_counters SET last_value = ? WHERE counter_key = ?`, [nextVal, key]);
  }
  return `${key}-${String(nextVal).padStart(3, '0')}`;
}

// Signed inline quote preview (valid until a decision is made on the request)
emailActionsRouter.get('/preview-quote/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token || '');
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT t.request_id, t.quote_id, t.revoked_at, pr.status,
              q.file_name, q.mime_type, q.file_data
       FROM email_action_tokens t
       JOIN procurement_requests pr ON pr.id = t.request_id
       JOIN vendor_quotes q ON q.id = t.quote_id
       WHERE t.token = ? AND t.action_type = 'VIEW_QUOTE'`,
      [token]
    );
    const row = rows[0];
    if (!row || row.revoked_at || row.status !== 'PENDING_QUOTE_SELECTION') {
      res
        .status(410)
        .send(
          renderActionPage({
            eyebrow: 'Link Closed',
            title: 'Preview link expired',
            tone: 'slate',
            bodyHtml: `<p style="font-size:13px;line-height:1.5;color:#475569;">A decision has already been made on this request. Sign in to the portal to view historical quote files.</p>
              <a href="${config.appUrl}/memos" style="display:inline-block;margin-top:12px;padding:10px 18px;border-radius:999px;background:#0f172a;color:#fff;text-decoration:none;font-size:12px;font-weight:600;">Open Portal</a>`,
          })
        );
      return;
    }
    if (!row.file_data) {
      res.status(404).send('No file data attached to this quote.');
      return;
    }
    const fileName = String(row.file_name || 'quote');
    const ext = path.extname(fileName).toLowerCase();
    const mime =
      row.mime_type ||
      (ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : 'image/jpeg');
    res.setHeader('Content-Type', String(mime));
    res.setHeader('Content-Disposition', `inline; filename="${fileName.replace(/"/g, '')}"`);
    res.send(Buffer.from(row.file_data));
  } catch (err) {
    next(err);
  }
});

// Confirmation page (safe against Gmail/Outlook pre-fetch scanners)
emailActionsRouter.get('/act/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token || '');
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT t.*, pr.title, pr.status, pr.justification,
              u.name AS actor_name, rq.name AS requester_name,
              q.vendor_name, q.currency, q.amount, q.notes AS quote_notes
       FROM email_action_tokens t
       JOIN procurement_requests pr ON pr.id = t.request_id
       JOIN users rq ON rq.id = pr.requester_id
       LEFT JOIN users u ON u.id = t.actor_user_id
       LEFT JOIN vendor_quotes q ON q.id = t.quote_id
       WHERE t.token = ?`,
      [token]
    );
    const row = rows[0];
    if (!row || row.revoked_at || row.used_at || row.status !== 'PENDING_QUOTE_SELECTION') {
      res.status(410).send(
        renderActionPage({
          eyebrow: 'Already Actioned',
          title: 'This decision link is closed',
          tone: 'slate',
          bodyHtml: `<p style="font-size:13px;line-height:1.5;color:#475569;">This procurement request has already been decided and its email action links are no longer active.</p>
            <a href="${config.appUrl}/memos" style="display:inline-block;margin-top:12px;padding:10px 18px;border-radius:999px;background:#0f172a;color:#fff;text-decoration:none;font-size:12px;font-weight:600;">View in Portal</a>`,
        })
      );
      return;
    }

    if (row.action_type === 'SELECT_QUOTE') {
      const amt = `${row.currency} ${Number(row.amount).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
      res.send(
        renderActionPage({
          eyebrow: 'Confirm Quote Selection',
          title: String(row.vendor_name),
          tone: 'emerald',
          bodyHtml: `
            <p style="font-size:13px;color:#475569;line-height:1.5;margin-top:0;">
              Request: <strong style="color:#0f172a;">${escapeHtml(String(row.title))}</strong><br/>
              Amount: <strong style="color:#065f46;">${escapeHtml(amt)}</strong><br/>
              Requester: ${escapeHtml(String(row.requester_name))}
            </p>
            <form method="POST" action="/api/email-actions/execute" style="margin-top:18px;">
              <input type="hidden" name="token" value="${escapeHtml(token)}" />
              <label style="display:block;font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Optional Approval Comment</label>
              <input type="text" name="comment" placeholder="Optional note for requester..." style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #cbd5e1;font-size:13px;" />
              <label style="display:flex;align-items:center;gap:8px;margin-top:12px;padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12px;color:#0f172a;cursor:pointer;">
                <input type="checkbox" name="requires_contract" value="1" style="width:16px;height:16px;accent-color:#065f46;" />
                <span><strong>Require Contract / Service Agreement</strong> before GM approval</span>
              </label>
              <button type="submit" style="margin-top:16px;width:100%;padding:12px;border:none;border-radius:999px;background:#065f46;color:#fff;font-size:14px;font-weight:700;cursor:pointer;">
                Confirm & Select This Quote
              </button>
            </form>
          `,
        })
      );
      return;
    }

    if (row.action_type === 'REJECT_QUOTES') {
      res.send(
        renderActionPage({
          eyebrow: 'Reject / Request New Quotes',
          title: String(row.title),
          tone: 'rose',
          bodyHtml: `
            <p style="font-size:13px;color:#475569;line-height:1.5;margin-top:0;">
              Tell <strong>${escapeHtml(String(row.requester_name))}</strong> why these quotes were rejected or what new quotes are needed.
            </p>
            <form method="POST" action="/api/email-actions/execute" style="margin-top:16px;">
              <input type="hidden" name="token" value="${escapeHtml(token)}" />
              <label style="display:block;font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Reason / Note (Required)</label>
              <textarea name="comment" required minlength="4" rows="3" placeholder="e.g. Price too high — please obtain quotes from 2 alternative suppliers." style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #fda4af;font-size:13px;font-family:inherit;"></textarea>
              <button type="submit" style="margin-top:14px;width:100%;padding:12px;border:none;border-radius:999px;background:#be123c;color:#fff;font-size:14px;font-weight:700;cursor:pointer;">
                Send Note & Return to Requester
              </button>
            </form>
          `,
        })
      );
      return;
    }

    res.status(400).send('Unsupported action.');
  } catch (err) {
    next(err);
  }
});

// Executes the confirmed email action atomically & invalidates all tokens for this request
emailActionsRouter.post('/execute', async (req, res, next) => {
  try {
    const token = String(req.body?.token || '').trim();
    const comment = String(req.body?.comment || '').trim();
    const requiresContract = req.body?.requires_contract === '1' || req.body?.requires_contract === true;
    const pool = getPool();

    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT t.*, pr.status, pr.title, pr.justification, pr.entity_id, pr.is_shared_split,
              pr.priority, pr.due_date, e.code AS entity_code,
              rq.name AS requester_name,
              q.vendor_name, q.currency, q.amount
       FROM email_action_tokens t
       JOIN procurement_requests pr ON pr.id = t.request_id
       JOIN users rq ON rq.id = pr.requester_id
       LEFT JOIN entities e ON e.id = pr.entity_id
       LEFT JOIN vendor_quotes q ON q.id = t.quote_id
       WHERE t.token = ?`,
      [token]
    );
    const row = rows[0];
    if (!row || row.revoked_at || row.used_at || row.status !== 'PENDING_QUOTE_SELECTION') {
      res.status(410).send(
        renderActionPage({
          eyebrow: 'Already Actioned',
          title: 'This decision was already recorded',
          tone: 'slate',
          bodyHtml: `<p style="font-size:13px;color:#475569;">No further action was taken because this request has already moved forward.</p>`,
        })
      );
      return;
    }

    const requestId = Number(row.request_id);
    const actorId = Number(row.actor_user_id);
    const now = nowSql();

    if (row.action_type === 'SELECT_QUOTE') {
      const conn = await pool.getConnection();
      let mintedRefCode = '';
      try {
        await conn.beginTransaction();
        const nextDue = toSqlDateTime(
          computeStageDueAt(
            String(row.priority || 'STANDARD'),
            row.due_date ? String(row.due_date) : null
          )
        );
        const [upd] = await conn.execute<mysql.ResultSetHeader>(
          `UPDATE procurement_requests
           SET status = 'QUOTE_SELECTED', selected_quote_id = ?, exec_approver_id = ?, exec_decided_at = ?, exec_comment = ?,
               requires_contract = CASE WHEN ? = 1 THEN 1 ELSE requires_contract END,
               stage_entered_at = ?, stage_due_at = ?, updated_at = ?
           WHERE id = ? AND status = 'PENDING_QUOTE_SELECTION'`,
          [row.quote_id, actorId, now, comment || null, requiresContract ? 1 : 0, now, nextDue, now, requestId]
        );
        if (upd.affectedRows === 0) {
          await conn.rollback();
          res.status(409).send(
            renderActionPage({
              eyebrow: 'Already Actioned',
              title: 'Another executive already decided',
              tone: 'slate',
              bodyHtml: `<p style="font-size:13px;color:#475569;">Your co-approver completed this selection first.</p>`,
            })
          );
          return;
        }

        const entityCode = row.is_shared_split ? 'GRP' : String(row.entity_code || 'VCH');
        const refCode = await nextRefCode(conn, entityCode);
        mintedRefCode = refCode;
        const fxRate = row.currency === 'USD' ? await getFxRate(conn) : 1;

        await conn.execute(
          `INSERT INTO finance_memos (request_id, ref_code, beneficiary_name, payment_details, memo_body, approved_amount, currency, fx_rate_to_ghs)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            requestId,
            refCode,
            String(row.vendor_name),
            `Bank transfer / cheque payable to ${row.vendor_name}. (Add account details before submitting to GM.)`,
            `Following Senior Management selection of ${row.vendor_name} (${row.currency} ${Number(row.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}) for "${row.title}", please review and approve payment processing. ${row.justification ?? ''}`.trim(),
            Number(row.amount),
            String(row.currency),
            fxRate,
          ]
        );

        await conn.execute(
          `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
           VALUES ('PROCUREMENT', ?, ?, 'QUOTE_SELECTED_VIA_EMAIL', 0, ?, ?)`,
          [
            requestId,
            actorId,
            `Selected ${row.vendor_name} (${row.currency} ${row.amount}). Drafted ${refCode}. ${comment}`.trim(),
            now,
          ]
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }

      if (mintedRefCode) {
        renameMemoPacketFolder(requestId, mintedRefCode, String(row.title)).catch((e) =>
          console.error('[Drive Rename]', e)
        );
      }
      await revokeRequestActionTokens(requestId);
      notifyProcurementStageChange(requestId).catch((e) => console.error('[Notify]', e));

      res.send(
        renderActionPage({
          eyebrow: 'Decision Recorded',
          title: 'Winning quote selected!',
          tone: 'emerald',
          bodyHtml: `<p style="font-size:13px;line-height:1.55;color:#334155;">You selected <strong>${escapeHtml(String(row.vendor_name))}</strong> for <strong>${escapeHtml(String(row.title))}</strong>.</p>
            <p style="font-size:13px;line-height:1.55;color:#475569;">We have notified <strong>${escapeHtml(String(row.requester_name))}</strong> to complete and submit the Finance Memo draft to the General Manager. All email links for this request are now closed.</p>`,
        })
      );
      return;
    }

    if (row.action_type === 'REJECT_QUOTES') {
      if (comment.length < 4) {
        res.status(400).send('Please provide a brief reason (minimum 4 characters).');
        return;
      }
      const [upd] = await pool.execute<mysql.ResultSetHeader>(
        `UPDATE procurement_requests SET status = 'RETURNED_FOR_EDIT', exec_comment = ?, stage_entered_at = ?, stage_due_at = ?, updated_at = ?
         WHERE id = ? AND status = 'PENDING_QUOTE_SELECTION'`,
        [comment, now, toSqlDateTime(computeStageDueAt('STANDARD')), now, requestId]
      );
      if (upd.affectedRows === 0) {
        res.status(409).send('Already actioned.');
        return;
      }
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
         VALUES ('PROCUREMENT', ?, ?, 'REQUESTED_NEW_QUOTES_VIA_EMAIL', 0, ?, ?)`,
        [requestId, actorId, comment, now]
      );
      await revokeRequestActionTokens(requestId);
      notifyProcurementStageChange(requestId).catch((e) => console.error('[Notify]', e));

      res.send(
        renderActionPage({
          eyebrow: 'Decision Recorded',
          title: 'Returned for new quotes',
          tone: 'rose',
          bodyHtml: `<p style="font-size:13px;line-height:1.55;color:#334155;">Your note has been emailed to <strong>${escapeHtml(String(row.requester_name))}</strong>:</p>
            <blockquote style="margin:12px 0;padding:10px 14px;border-left:3px solid #be123c;background:#fff1f2;font-size:13px;color:#881337;">${escapeHtml(comment)}</blockquote>`,
        })
      );
      return;
    }

    res.status(400).send('Unsupported action.');
  } catch (err) {
    next(err);
  }
});
