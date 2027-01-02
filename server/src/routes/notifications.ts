import { Router } from 'express';
import type mysql from 'mysql2/promise';
import { getPool } from '../db/pool.js';
import { hasRole, requireAuth } from '../middleware/auth.js';

export const notificationsRouter = Router();

export interface NotificationItem {
  id: string;
  kind: 'ACTION' | 'ACTIVITY';
  module: string;
  recordId: number;
  title: string;
  subtitle: string;
  href: string;
  createdAt: string;
  urgent: boolean;
}

notificationsRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const pool = getPool();
    const user = req.user!;
    const isAdmin = hasRole(user, 'ADMIN');
    const isExec = hasRole(user, 'SENIOR_MGMT');
    const isGm = hasRole(user, 'GM');
    const isFinance = hasRole(user, 'FINANCE');

    const items: NotificationItem[] = [];

    // 1. Role-aware actionable procurement items
    const [prRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT pr.id, pr.title, pr.status, pr.requester_id, pr.updated_at,
              u.name AS requester_name, e.code AS entity_code, fm.ref_code
       FROM procurement_requests pr
       JOIN users u ON u.id = pr.requester_id
       LEFT JOIN entities e ON e.id = pr.entity_id
       LEFT JOIN finance_memos fm ON fm.request_id = pr.id
       WHERE pr.status IN ('PENDING_QUOTE_SELECTION', 'QUOTE_SELECTED', 'PENDING_GM_APPROVAL', 'RETURNED_FOR_EDIT', 'WITH_FINANCE')
       ORDER BY pr.updated_at DESC
       LIMIT 30`
    );

    let actionCount = 0;
    for (const r of prRows) {
      const id = Number(r.id);
      const status = String(r.status);
      const label = r.ref_code ? String(r.ref_code) : r.entity_code ? String(r.entity_code) : 'GRP';

      if (status === 'PENDING_QUOTE_SELECTION' && isExec) {
        actionCount += 1;
        items.push({
          id: `act-pr-${id}`,
          kind: 'ACTION',
          module: 'PROCUREMENT',
          recordId: id,
          title: `Select quote: ${r.title}`,
          subtitle: `${label} · Submitted by ${r.requester_name}`,
          href: `/memos?id=${id}`,
          createdAt: String(r.updated_at),
          urgent: true,
        });
      } else if (status === 'PENDING_GM_APPROVAL' && (isGm || isExec)) {
        actionCount += 1;
        items.push({
          id: `act-gm-${id}`,
          kind: 'ACTION',
          module: 'FINANCE_MEMO',
          recordId: id,
          title: `GM approval needed: ${r.title}`,
          subtitle: `${label} · Ready to lock PDF`,
          href: `/memos?id=${id}`,
          createdAt: String(r.updated_at),
          urgent: true,
        });
      } else if (status === 'WITH_FINANCE' && isFinance) {
        actionCount += 1;
        items.push({
          id: `act-fin-${id}`,
          kind: 'ACTION',
          module: 'FINANCE_MEMO',
          recordId: id,
          title: `Ready for payment: ${r.title}`,
          subtitle: `${label} · Locked & GM approved`,
          href: `/memos?id=${id}`,
          createdAt: String(r.updated_at),
          urgent: true,
        });
      } else if (
        (status === 'QUOTE_SELECTED' || status === 'RETURNED_FOR_EDIT') &&
        Number(r.requester_id) === user.id
      ) {
        actionCount += 1;
        items.push({
          id: `act-req-${id}`,
          kind: 'ACTION',
          module: 'FINANCE_MEMO',
          recordId: id,
          title:
            status === 'RETURNED_FOR_EDIT'
              ? `Revision requested: ${r.title}`
              : `Complete memo draft: ${r.title}`,
          subtitle: `${label} · Action required by you`,
          href: `/memos?id=${id}`,
          createdAt: String(r.updated_at),
          urgent: true,
        });
      }
    }

    // 1b. Role-aware actionable Leave requests (Strict 2-step: ADMIN -> SENIOR_MGMT)
    if (isAdmin || isExec) {
      const [lvRows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT lr.id, lr.ref_code, lr.leave_type, lr.start_date, lr.end_date, lr.working_days,
                lr.status, lr.updated_at, u.name AS employee_name, e.code AS entity_code
         FROM leave_requests lr
         JOIN users u ON u.id = lr.user_id
         JOIN entities e ON e.id = lr.entity_id
         WHERE lr.status IN ('PENDING_ADMIN', 'PENDING_EXEC')
         ORDER BY lr.updated_at DESC
         LIMIT 25`
      );
      for (const lv of lvRows) {
        const lid = Number(lv.id);
        const st = String(lv.status);
        const ref = lv.ref_code ? String(lv.ref_code) : `LV-${lid}`;
        const startStr = lv.start_date instanceof Date ? lv.start_date.toISOString().slice(0, 10) : String(lv.start_date).slice(0, 10);
        if (st === 'PENDING_ADMIN' && isAdmin) {
          actionCount += 1;
          items.push({
            id: `act-lv-adm-${lid}`,
            kind: 'ACTION',
            module: 'LEAVE',
            recordId: lid,
            title: `Leave review: ${lv.employee_name} (${lv.working_days}d)`,
            subtitle: `${ref} · ${lv.entity_code} · Starts ${startStr}`,
            href: `/leave?id=${lid}`,
            createdAt: String(lv.updated_at),
            urgent: true,
          });
        } else if (st === 'PENDING_EXEC' && isExec) {
          actionCount += 1;
          items.push({
            id: `act-lv-exec-${lid}`,
            kind: 'ACTION',
            module: 'LEAVE',
            recordId: lid,
            title: `Final leave approval: ${lv.employee_name} (${lv.working_days}d)`,
            subtitle: `${ref} · ${lv.entity_code} · Admin endorsed`,
            href: `/leave?id=${lid}`,
            createdAt: String(lv.updated_at),
            urgent: true,
          });
        }
      }
    }

    // 2. Recent audit log activity
    const [logs] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT l.id, l.module, l.record_id, l.action, l.comment, l.created_at, u.name AS actor_name
       FROM approval_audit_logs l
       JOIN users u ON u.id = l.actor_id
       ORDER BY l.id DESC
       LIMIT 8`
    );

    for (const l of logs) {
      const actionLabel = String(l.action)
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
      items.push({
        id: `log-${l.id}`,
        kind: 'ACTIVITY',
        module: String(l.module),
        recordId: Number(l.record_id),
        title: `${l.actor_name} · ${actionLabel}`,
        subtitle: l.comment ? String(l.comment) : `${l.module}`,
        href:
          l.module === 'PROCUREMENT' || l.module === 'FINANCE_MEMO'
            ? `/memos?id=${l.record_id}`
            : String(l.module).toLowerCase() === 'leave'
              ? `/leave?id=${l.record_id}`
              : '/',
        createdAt: String(l.created_at),
        urgent: false,
      });
    }

    res.json({ actionCount, items });
  } catch (err) {
    next(err);
  }
});
