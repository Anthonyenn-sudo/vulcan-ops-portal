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
        href: l.module === 'PROCUREMENT' || l.module === 'FINANCE_MEMO' ? `/memos?id=${l.record_id}` : '/',
        createdAt: String(l.created_at),
        urgent: false,
      });
    }

    res.json({ actionCount, items });
  } catch (err) {
    next(err);
  }
});
