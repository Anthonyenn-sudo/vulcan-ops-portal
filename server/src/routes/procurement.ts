import { Router } from 'express';
import multer from 'multer';
import type mysql from 'mysql2/promise';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { hasRole, requireAuth } from '../middleware/auth.js';
import { generateFinanceMemoPdf } from '../services/pdf.js';
import { computeStageDueAt, toSqlDateTime } from '../services/sla.js';
import { notifyProcurementStageChange, revokeRequestActionTokens } from '../services/mailer.js';
import {
  renameMemoPacketFolder,
  syncQuotesToDrive,
  uploadToMemoSubfolder,
} from '../services/googleDrive.js';

export const procurementRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes },
});

function nowSql(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

async function getFxRate(conn: mysql.Pool | mysql.PoolConnection): Promise<number> {
  const [rows] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT setting_value FROM app_settings WHERE setting_key = 'usd_to_ghs_rate'`
  );
  const val = Number(rows[0]?.setting_value ?? 15.5);
  return Number.isFinite(val) && val > 0 ? val : 15.5;
}

async function nextRefCode(
  conn: mysql.PoolConnection,
  entityCode: string
): Promise<string> {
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
    await conn.execute(`UPDATE ref_counters SET last_value = ? WHERE counter_key = ?`, [
      nextVal,
      key,
    ]);
  }
  return `${key}-${String(nextVal).padStart(3, '0')}`;
}

async function loadFullRequest(id: number): Promise<Record<string, unknown> | null> {
  const pool = getPool();
  const [reqRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT pr.*,
            e.code AS entity_code, e.name AS entity_name, e.accent_hex,
            mc.name AS category_name,
            u.name AS requester_name, u.job_title AS requester_title, u.avatar_url AS requester_avatar,
            ex.name AS exec_approver_name
     FROM procurement_requests pr
     LEFT JOIN entities e ON e.id = pr.entity_id
     LEFT JOIN memo_categories mc ON mc.id = pr.category_id
     JOIN users u ON u.id = pr.requester_id
     LEFT JOIN users ex ON ex.id = pr.exec_approver_id
     WHERE pr.id = ?`,
    [id]
  );
  const row = reqRows[0];
  if (!row) return null;

  const [quotes] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, request_id, vendor_name, currency, amount, notes, file_name, mime_type, storage_path,
            (file_data IS NOT NULL OR storage_path IS NOT NULL) AS has_file,
            created_at
     FROM vendor_quotes WHERE request_id = ? ORDER BY id ASC`,
    [id]
  );
  const [splits] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT pes.entity_id, pes.percentage, e.code, e.name, e.accent_hex
     FROM procurement_entity_splits pes
     JOIN entities e ON e.id = pes.entity_id
     WHERE pes.request_id = ?`,
    [id]
  );
  const [memoRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT fm.id, fm.request_id, fm.ref_code, fm.beneficiary_name, fm.payment_details, fm.memo_body,
            fm.approved_amount, fm.currency, fm.fx_rate_to_ghs, fm.gm_approver_id, fm.gm_approved_at,
            fm.gm_comment, fm.is_locked, fm.locked_pdf_path, fm.finance_paid_by, fm.finance_paid_at,
            fm.payment_reference, fm.receipt_file_name, fm.receipt_mime_type, fm.receipt_storage_path,
            (fm.receipt_data IS NOT NULL OR fm.receipt_storage_path IS NOT NULL) AS has_receipt,
            fm.contract_file_name, fm.contract_mime_type, fm.contract_uploaded_at,
            (fm.contract_data IS NOT NULL) AS has_contract,
            fm.created_at, fm.updated_at,
            gm.name AS gm_approver_name, fin.name AS finance_paid_by_name
     FROM finance_memos fm
     LEFT JOIN users gm ON gm.id = fm.gm_approver_id
     LEFT JOIN users fin ON fin.id = fm.finance_paid_by
     WHERE fm.request_id = ?`,
    [id]
  );
  const [audit] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT l.*, u.name AS actor_name
     FROM approval_audit_logs l
     JOIN users u ON u.id = l.actor_id
     WHERE l.module IN ('PROCUREMENT', 'FINANCE_MEMO') AND l.record_id = ?
     ORDER BY l.id ASC`,
    [id]
  );

  const memo = memoRows[0] ?? null;

  return {
    ...row,
    is_shared_split: Boolean(row.is_shared_split),
    sole_source_flag: Boolean(row.sole_source_flag),
    requires_contract: Boolean(row.requires_contract),
    quotes: quotes.map((q) => ({ ...q, amount: Number(q.amount), has_file: Boolean(q.has_file) })),
    splits: splits.map((s) => ({ ...s, percentage: Number(s.percentage) })),
    memo: memo
      ? {
          ...memo,
          is_locked: Boolean(memo.is_locked),
          has_receipt: Boolean(memo.has_receipt),
          has_contract: Boolean(memo.has_contract),
          approved_amount: memo.approved_amount != null ? Number(memo.approved_amount) : null,
          fx_rate_to_ghs: memo.fx_rate_to_ghs != null ? Number(memo.fx_rate_to_ghs) : null,
        }
      : null,
    audit,
  };
}

// GET /api/procurement/categories — active reporting categories
procurementRouter.get('/categories', requireAuth, async (_req, res, next) => {
  try {
    const [rows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT id, name, default_cost_type, sort_order FROM memo_categories WHERE active = 1 ORDER BY sort_order ASC, name ASC`
    );
    res.json({ categories: rows });
  } catch (err) {
    next(err);
  }
});

// GET /api/procurement — list + real live dashboard summary stats
procurementRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const pool = getPool();
    const entityFilter =
      typeof req.query.entity === 'string' && req.query.entity !== 'ALL' ? req.query.entity : null;
    const statusFilter =
      typeof req.query.status === 'string' && req.query.status !== 'ALL' ? req.query.status : null;
    const costTypeFilter =
      typeof req.query.costType === 'string' && req.query.costType !== 'ALL'
        ? req.query.costType
        : null;
    const categoryFilter =
      typeof req.query.categoryId === 'string' && req.query.categoryId !== 'ALL'
        ? Number(req.query.categoryId)
        : null;

    const fxRate = await getFxRate(pool);
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT pr.id, e.code AS entity_code, pr.is_shared_split, pr.status
       FROM procurement_requests pr
       LEFT JOIN entities e ON e.id = pr.entity_id
       ORDER BY pr.id DESC`
    );

    const allItems = (await Promise.all(rows.map((r) => loadFullRequest(Number(r.id))))).filter(
      Boolean
    ) as Record<string, unknown>[];

    // Summary stats across filtered entity (before status filter)
    const entityScoped = allItems.filter((it) => {
      if (!entityFilter) return true;
      return it.entity_code === entityFilter || Boolean(it.is_shared_split);
    });

    const stageCounts: Record<string, number> = {
      PENDING_QUOTE_SELECTION: 0,
      QUOTE_SELECTED: 0,
      PENDING_GM_APPROVAL: 0,
      RETURNED_FOR_EDIT: 0,
      WITH_FINANCE: 0,
      PAID_CLOSED: 0,
      REJECTED: 0,
    };
    const byEntity: Record<string, { count: number; committedGhs: number }> = {
      VCH: { count: 0, committedGhs: 0 },
      SCL: { count: 0, committedGhs: 0 },
      VNR: { count: 0, committedGhs: 0 },
      ALP: { count: 0, committedGhs: 0 },
    };
    const byCategory: Record<string, { count: number; committedGhs: number }> = {};
    const byCostType: Record<string, { count: number; committedGhs: number }> = {
      OVERHEAD: { count: 0, committedGhs: 0 },
      PROJECT: { count: 0, committedGhs: 0 },
    };

    for (const it of allItems) {
      const st = String(it.status);
      if (stageCounts[st] !== undefined) stageCounts[st] += 1;
      const code = it.entity_code ? String(it.entity_code) : null;
      const memo = it.memo as Record<string, unknown> | null;
      const amtGhs =
        memo && memo.approved_amount != null
          ? Number(memo.approved_amount) *
            (memo.currency === 'USD' ? Number(memo.fx_rate_to_ghs || fxRate) : 1)
          : 0;
      const committed = st === 'WITH_FINANCE' || st === 'PAID_CLOSED';
      const catName = it.category_name ? String(it.category_name) : 'Uncategorized';
      if (!byCategory[catName]) byCategory[catName] = { count: 0, committedGhs: 0 };
      byCategory[catName].count += 1;
      if (committed) byCategory[catName].committedGhs += amtGhs;
      const ct = it.cost_type ? String(it.cost_type) : null;
      if (ct && byCostType[ct]) {
        byCostType[ct].count += 1;
        if (committed) byCostType[ct].committedGhs += amtGhs;
      }
      if (code && byEntity[code]) {
        byEntity[code].count += 1;
        if (committed) byEntity[code].committedGhs += amtGhs;
      } else if (Boolean(it.is_shared_split)) {
        const splits = (it.splits as { code: string; percentage: number }[]) ?? [];
        for (const sp of splits) {
          if (byEntity[sp.code]) {
            byEntity[sp.code].count += 1;
            if (committed) byEntity[sp.code].committedGhs += amtGhs * (sp.percentage / 100);
          }
        }
      }
    }

    const items = entityScoped.filter((it) => {
      if (statusFilter && it.status !== statusFilter) return false;
      if (costTypeFilter && it.cost_type !== costTypeFilter) return false;
      if (categoryFilter && Number(it.category_id) !== categoryFilter) return false;
      return true;
    });

    res.json({
      items,
      fxRate,
      stageCounts,
      byEntity,
      byCategory,
      byCostType,
      totalCount: entityScoped.length,
    });
  } catch (err) {
    next(err);
  }
});

// Allow Requester, GM, Finance, or Sys Admin to correct Cost Type / Category before closure
procurementRouter.patch('/:id/category', requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = z
      .object({
        cost_type: z.enum(['OVERHEAD', 'PROJECT']),
        category_id: z.coerce.number().int().positive(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid cost type and category required.' });
      return;
    }
    const pool = getPool();
    const [prRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT requester_id FROM procurement_requests WHERE id = ?`,
      [id]
    );
    if (!prRows[0]) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }
    const canEdit =
      Number(prRows[0].requester_id) === req.user!.id ||
      hasRole(req.user!, 'GM', 'FINANCE', 'SYS_ADMIN');
    if (!canEdit) {
      res.status(403).json({ error: 'Not authorized to change category.' });
      return;
    }
    await pool.execute(
      `UPDATE procurement_requests SET cost_type = ?, category_id = ? WHERE id = ?`,
      [parsed.data.cost_type, parsed.data.category_id, id]
    );
    res.json({ item: await loadFullRequest(id) });
  } catch (err) {
    next(err);
  }
});

procurementRouter.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const item = await loadFullRequest(Number(req.params.id));
    if (!item) {
      res.status(404).json({ error: 'Procurement request not found.' });
      return;
    }
    res.json({ item });
  } catch (err) {
    next(err);
  }
});

const quoteSchema = z.object({
  vendor_name: z.string().min(2),
  currency: z.enum(['GHS', 'USD']).default('GHS'),
  amount: z.coerce.number().positive(),
  notes: z.string().optional(),
});

const createRequestSchema = z.object({
  title: z.string().min(3).max(220),
  justification: z.string().optional(),
  entity_id: z.coerce.number().int().positive().nullable().optional(),
  is_shared_split: z.boolean().default(false),
  splits: z
    .array(
      z.object({
        entity_id: z.coerce.number().int().positive(),
        percentage: z.coerce.number().positive().max(100),
      })
    )
    .optional(),
  sole_source_flag: z.boolean().default(false),
  sole_source_reason: z.string().optional(),
  requires_contract: z.boolean().default(false),
  cost_type: z.enum(['OVERHEAD', 'PROJECT']),
  category_id: z.coerce.number().int().positive(),
  priority: z.enum(['STANDARD', 'URGENT', 'SCHEDULED']).default('STANDARD'),
  due_date: z.string().nullable().optional(),
  quotes: z.array(quoteSchema).min(1).max(5),
});

// Create new 3-quote request
procurementRouter.post('/', requireAuth, upload.array('quoteFiles', 5), async (req, res, next) => {
  try {
    const raw = typeof req.body.payload === 'string' ? JSON.parse(req.body.payload) : req.body;
    const parsed = createRequestSchema.safeParse(raw);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete the required request and quote fields.' });
      return;
    }
    const d = parsed.data;
    if (!d.sole_source_flag && d.quotes.length < 3) {
      res.status(400).json({
        error: 'Attach 3 vendor quotes or enable Sole-Source with written justification.',
      });
      return;
    }
    if (d.sole_source_flag && (!d.sole_source_reason || d.sole_source_reason.trim().length < 8)) {
      res.status(400).json({ error: 'Sole-source requests require a written justification.' });
      return;
    }
    if (!d.is_shared_split && !d.entity_id) {
      res.status(400).json({ error: 'Select a paying entity or enable Shared Group Split.' });
      return;
    }

    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const pool = getPool();
    const conn = await pool.getConnection();
    let newId = 0;

    try {
      await conn.beginTransaction();
      const now = nowSql();
      const stageDueAt = toSqlDateTime(computeStageDueAt(d.priority, d.due_date));
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO procurement_requests
         (entity_id, is_shared_split, requester_id, title, justification, sole_source_flag, sole_source_reason, requires_contract, cost_type, category_id, status, priority, due_date, stage_entered_at, stage_due_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_QUOTE_SELECTION', ?, ?, ?, ?, ?, ?)`,
        [
          d.is_shared_split ? null : d.entity_id ?? null,
          d.is_shared_split ? 1 : 0,
          req.user!.id,
          d.title.trim(),
          d.justification?.trim() ?? null,
          d.sole_source_flag ? 1 : 0,
          d.sole_source_reason?.trim() ?? null,
          d.requires_contract ? 1 : 0,
          d.cost_type,
          d.category_id,
          d.priority,
          d.due_date || null,
          now,
          stageDueAt,
          now,
          now,
        ]
      );
      newId = r.insertId;

      if (d.is_shared_split && d.splits?.length) {
        for (const sp of d.splits) {
          await conn.execute(
            `INSERT INTO procurement_entity_splits (request_id, entity_id, percentage) VALUES (?, ?, ?)`,
            [newId, sp.entity_id, sp.percentage]
          );
        }
      }

      const fileIndices: number[] = Array.isArray(raw.quoteFileIndices)
        ? raw.quoteFileIndices.map(Number)
        : [];
      for (let i = 0; i < d.quotes.length; i++) {
        const q = d.quotes[i];
        const filePos = fileIndices.length > 0 ? fileIndices.indexOf(i) : i;
        const f = filePos >= 0 ? files[filePos] : undefined;
        await conn.execute(
          `INSERT INTO vendor_quotes (request_id, vendor_name, currency, amount, notes, file_name, mime_type, storage_path, file_data)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
          [
            newId,
            q.vendor_name.trim(),
            q.currency,
            q.amount,
            q.notes?.trim() ?? null,
            f?.originalname ?? null,
            f?.mimetype ?? null,
            f?.buffer ?? null,
          ]
        );
      }

      await conn.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
         VALUES ('PROCUREMENT', ?, ?, ?, 0, ?, ?)`,
        [
          newId,
          req.user!.id,
          d.sole_source_flag ? 'SUBMITTED_SOLE_SOURCE' : 'SUBMITTED_FOR_QUOTE_SELECTION',
          `${d.quotes.length} vendor quote(s) attached.`,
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

    syncQuotesToDrive(newId).catch((e) => console.error('[Drive Quotes]', e));
    notifyProcurementStageChange(newId).catch((e) => console.error('[Notify]', e));
    res.status(201).json({ item: await loadFullRequest(newId) });
  } catch (err) {
    next(err);
  }
});

// CEO or Director single sign-off quote selection (atomic guard)
procurementRouter.post('/:id/select-quote', requireAuth, async (req, res, next) => {
  try {
    if (!hasRole(req.user!, 'SENIOR_MGMT')) {
      res.status(403).json({
        error: 'Only Senior Management (CEO or Director) can select the winning quote.',
      });
      return;
    }
    const id = Number(req.params.id);
    const parsed = z
      .object({
        quote_id: z.number().int().positive(),
        comment: z.string().optional(),
        requires_contract: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid quote_id required.' });
      return;
    }

    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      const [qRows] = await conn.query<mysql.RowDataPacket[]>(
        `SELECT id, vendor_name, currency, amount FROM vendor_quotes WHERE id = ? AND request_id = ?`,
        [parsed.data.quote_id, id]
      );
      const quote = qRows[0];
      if (!quote) throw Object.assign(new Error('Quote not found on this request.'), { status: 404 });

      const now = nowSql();
      const [prMetaRows] = await conn.query<mysql.RowDataPacket[]>(
        `SELECT priority, due_date FROM procurement_requests WHERE id = ?`,
        [id]
      );
      const nextDue = toSqlDateTime(
        computeStageDueAt(
          String(prMetaRows[0]?.priority || 'STANDARD'),
          prMetaRows[0]?.due_date ? String(prMetaRows[0].due_date) : null
        )
      );
      const [upd] = await conn.execute<mysql.ResultSetHeader>(
        `UPDATE procurement_requests
         SET status = 'QUOTE_SELECTED', selected_quote_id = ?, exec_approver_id = ?, exec_decided_at = ?, exec_comment = ?,
             requires_contract = CASE WHEN ? = 1 THEN 1 ELSE requires_contract END,
             stage_entered_at = ?, stage_due_at = ?, updated_at = ?
         WHERE id = ? AND status = 'PENDING_QUOTE_SELECTION'`,
        [
          quote.id,
          req.user!.id,
          now,
          parsed.data.comment ?? null,
          parsed.data.requires_contract ? 1 : 0,
          now,
          nextDue,
          now,
          id,
        ]
      );
      if (upd.affectedRows === 0) {
        throw Object.assign(new Error('Already actioned by another approver.'), { status: 409 });
      }

      const [prRows] = await conn.query<mysql.RowDataPacket[]>(
        `SELECT e.code AS entity_code, pr.is_shared_split, pr.title, pr.justification
         FROM procurement_requests pr
         LEFT JOIN entities e ON e.id = pr.entity_id
         WHERE pr.id = ?`,
        [id]
      );
      const pr = prRows[0];
      const entityCode = pr?.is_shared_split ? 'GRP' : String(pr?.entity_code || 'VCH');
      const refCode = await nextRefCode(conn, entityCode);
      const fxRate = quote.currency === 'USD' ? await getFxRate(conn) : 1;

      await conn.execute(
        `INSERT INTO finance_memos (request_id, ref_code, beneficiary_name, payment_details, memo_body, approved_amount, currency, fx_rate_to_ghs)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          refCode,
          String(quote.vendor_name),
          `Bank transfer / cheque payable to ${quote.vendor_name}. (Add account details before submitting to GM.)`,
          `Following Senior Management selection of ${quote.vendor_name} (${quote.currency} ${Number(quote.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}) for "${pr?.title}", please review and approve payment processing. ${pr?.justification ?? ''}`.trim(),
          Number(quote.amount),
          String(quote.currency),
          fxRate,
        ]
      );

      await conn.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
         VALUES ('PROCUREMENT', ?, ?, 'QUOTE_SELECTED', 0, ?, ?)`,
        [
          id,
          req.user!.id,
          `Selected ${quote.vendor_name} (${quote.currency} ${quote.amount}). Drafted ${refCode}.`,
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

    const [refRows] = await getPool().query<mysql.RowDataPacket[]>(
      `SELECT fm.ref_code, pr.title FROM finance_memos fm JOIN procurement_requests pr ON pr.id = fm.request_id WHERE fm.request_id = ?`,
      [id]
    );
    if (refRows[0]?.ref_code) {
      renameMemoPacketFolder(id, String(refRows[0].ref_code), String(refRows[0].title)).catch((e) =>
        console.error('[Drive Rename]', e)
      );
    }
    await revokeRequestActionTokens(id);
    notifyProcurementStageChange(id).catch((e) => console.error('[Notify]', e));
    res.json({ item: await loadFullRequest(id) });
  } catch (err) {
    next(err);
  }
});

// Exec: Request New Quotes
procurementRouter.post('/:id/request-new-quotes', requireAuth, async (req, res, next) => {
  try {
    if (!hasRole(req.user!, 'SENIOR_MGMT')) {
      res.status(403).json({ error: 'Only Senior Management can request new quotes.' });
      return;
    }
    const id = Number(req.params.id);
    const comment = String(req.body?.comment ?? '').trim();
    if (comment.length < 4) {
      res.status(400).json({ error: 'Provide a short reason for requesting new quotes.' });
      return;
    }
    const pool = getPool();
    const now = nowSql();
    const [upd] = await pool.execute<mysql.ResultSetHeader>(
      `UPDATE procurement_requests SET status = 'RETURNED_FOR_EDIT', exec_comment = ?, stage_entered_at = ?, stage_due_at = ?, updated_at = ?
       WHERE id = ? AND status = 'PENDING_QUOTE_SELECTION'`,
      [comment, now, toSqlDateTime(computeStageDueAt('STANDARD')), now, id]
    );
    if (upd.affectedRows === 0) {
      res.status(409).json({ error: 'Request is no longer awaiting quote selection.' });
      return;
    }
    await pool.execute(
      `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
       VALUES ('PROCUREMENT', ?, ?, 'REQUESTED_NEW_QUOTES', 0, ?, ?)`,
      [id, req.user!.id, comment, now]
    );
    await revokeRequestActionTokens(id);
    notifyProcurementStageChange(id).catch((e) => console.error('[Notify]', e));
    res.json({ item: await loadFullRequest(id) });
  } catch (err) {
    next(err);
  }
});

// Submit auto-drafted memo (+ optional/required Contract / Service Agreement) to GM
procurementRouter.post('/:id/submit-memo', requireAuth, upload.single('contract'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const raw = typeof req.body?.payload === 'string' ? JSON.parse(req.body.payload) : req.body;
    const parsed = z
      .object({
        payment_details: z.string().min(5),
        memo_body: z.string().min(10),
        beneficiary_name: z.string().min(2).optional(),
      })
      .safeParse(raw);
    if (!parsed.success) {
      res.status(400).json({ error: 'Payment details and memo narrative are required.' });
      return;
    }
    const pool = getPool();
    const now = nowSql();
    const [prRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT status, requester_id, requires_contract FROM procurement_requests WHERE id = ?`,
      [id]
    );
    if (!prRows[0] || !['QUOTE_SELECTED', 'RETURNED_FOR_EDIT'].includes(String(prRows[0].status))) {
      res.status(409).json({ error: 'Memo cannot be submitted from its current stage.' });
      return;
    }
    if (Number(prRows[0].requester_id) !== req.user!.id && !hasRole(req.user!, 'SYS_ADMIN')) {
      res.status(403).json({
        error: 'Only the requester who initiated this procurement request can complete and submit the Finance Memo draft.',
      });
      return;
    }

    const contractFile = req.file;
    if (prRows[0].requires_contract && !contractFile) {
      const [fmCheck] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT (contract_data IS NOT NULL) AS has_contract FROM finance_memos WHERE request_id = ?`,
        [id]
      );
      if (!fmCheck[0]?.has_contract) {
        res.status(400).json({
          error: 'This memo requires a Contract / Service Agreement attached before submitting to the General Manager.',
        });
        return;
      }
    }

    if (contractFile) {
      await pool.execute(
        `UPDATE finance_memos
         SET payment_details = ?, memo_body = ?, beneficiary_name = COALESCE(?, beneficiary_name),
             contract_file_name = ?, contract_mime_type = ?, contract_data = ?, contract_uploaded_at = ?, updated_at = ?
         WHERE request_id = ? AND is_locked = 0`,
        [
          parsed.data.payment_details,
          parsed.data.memo_body,
          parsed.data.beneficiary_name ?? null,
          contractFile.originalname,
          contractFile.mimetype,
          contractFile.buffer,
          now,
          now,
          id,
        ]
      );
    } else {
      await pool.execute(
        `UPDATE finance_memos SET payment_details = ?, memo_body = ?, beneficiary_name = COALESCE(?, beneficiary_name), updated_at = ?
         WHERE request_id = ? AND is_locked = 0`,
        [parsed.data.payment_details, parsed.data.memo_body, parsed.data.beneficiary_name ?? null, now, id]
      );
    }
    await pool.execute(
      `UPDATE procurement_requests SET status = 'PENDING_GM_APPROVAL', stage_entered_at = ?, stage_due_at = ?, updated_at = ? WHERE id = ?`,
      [now, toSqlDateTime(computeStageDueAt('STANDARD')), now, id]
    );
    await pool.execute(
      `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
       VALUES ('FINANCE_MEMO', ?, ?, 'SUBMITTED_TO_GM', 0, ?, ?)`,
      [
        id,
        req.user!.id,
        contractFile
          ? `Submitted Finance Memo + Contract (${contractFile.originalname}) for GM review.`
          : 'Submitted Finance Memo draft for GM review.',
        now,
      ]
    );
    if (contractFile) {
      uploadToMemoSubfolder({
        requestId: id,
        subfolder: '02_Contract',
        fileName: contractFile.originalname,
        mimeType: contractFile.mimetype,
        buffer: contractFile.buffer,
      })
        .then(async (uploaded) => {
          if (uploaded) {
            await getPool().execute(
              `UPDATE finance_memos SET contract_drive_file_id = ? WHERE request_id = ?`,
              [uploaded.id, id]
            );
          }
        })
        .catch((e) => console.error('[Drive Contract]', e));
    }
    notifyProcurementStageChange(id).catch((e) => console.error('[Notify]', e));
    res.json({ item: await loadFullRequest(id) });
  } catch (err) {
    next(err);
  }
});

// GM decision — STRICTLY General Manager (GM) only
procurementRouter.post('/:id/gm-decision', requireAuth, async (req, res, next) => {
  try {
    if (!hasRole(req.user!, 'GM')) {
      res.status(403).json({
        error: 'Only the General Manager (GM) can approve, return, or reject Finance Memos.',
      });
      return;
    }
    const id = Number(req.params.id);
    const parsed = z
      .object({
        decision: z.enum(['APPROVE', 'RETURN', 'REJECT']),
        comment: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid decision required.' });
      return;
    }
    const { decision, comment } = parsed.data;
    if (decision !== 'APPROVE' && (!comment || comment.trim().length < 4)) {
      res.status(400).json({ error: 'A comment is required when returning or rejecting a memo.' });
      return;
    }

    const pool = getPool();
    const now = nowSql();
    const attachments: { filename: string; content: Buffer; contentType?: string }[] = [];

    if (decision === 'APPROVE') {
      const full = await loadFullRequest(id);
      if (!full || full.status !== 'PENDING_GM_APPROVAL' || !full.memo) {
        res.status(409).json({ error: 'Memo is not awaiting GM approval.' });
        return;
      }
      const memoObj = full.memo as Record<string, unknown>;
      const quotes = full.quotes as { id: number; vendor_name: string; currency: string; amount: number; notes?: string }[];
      const splits = full.splits as { code: string; name: string; percentage: number }[];
      const pdfResult = await generateFinanceMemoPdf({
        refCode: String(memoObj.ref_code),
        entityName: String(full.entity_name || 'Shared Group Split'),
        entityCode: String(full.entity_code || 'GRP'),
        accentHex: String(full.accent_hex || '#065F46'),
        title: String(full.title),
        requesterName: String(full.requester_name),
        isSharedSplit: Boolean(full.is_shared_split),
        splits,
        soleSourceFlag: Boolean(full.sole_source_flag),
        soleSourceReason: full.sole_source_reason ? String(full.sole_source_reason) : null,
        contractFileName: memoObj.contract_file_name ? String(memoObj.contract_file_name) : null,
        quotes: quotes.map((q) => ({
          ...q,
          selected: q.id === Number(full.selected_quote_id),
        })),
        beneficiaryName: String(memoObj.beneficiary_name || ''),
        approvedAmount: Number(memoObj.approved_amount || 0),
        currency: String(memoObj.currency || 'GHS'),
        fxRateToGhs: Number(memoObj.fx_rate_to_ghs || 1),
        paymentDetails: String(memoObj.payment_details || ''),
        memoBody: String(memoObj.memo_body || ''),
        execApproverName: String(full.exec_approver_name || 'Senior Management'),
        execDecidedAt: String(full.exec_decided_at || now),
        gmApproverName: req.user!.name,
        gmApprovedAt: now,
      });
      attachments.push({
        filename: pdfResult.fileName,
        content: Buffer.from(pdfResult.buffer),
        contentType: 'application/pdf',
      });

      // Attach Contract / Service Agreement PDF alongside the Official Memo PDF
      const [cRows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT contract_file_name, contract_mime_type, contract_data FROM finance_memos WHERE request_id = ?`,
        [id]
      );
      if (cRows[0]?.contract_data) {
        const cBuf = Buffer.from(cRows[0].contract_data);
        if (cBuf.length > 0 && cBuf.length <= 15 * 1024 * 1024) {
          attachments.push({
            filename: String(cRows[0].contract_file_name || 'contract.pdf'),
            content: cBuf,
            contentType: String(cRows[0].contract_mime_type || 'application/pdf'),
          });
        }
      }

      await pool.execute(
        `UPDATE procurement_requests SET status = 'WITH_FINANCE', stage_entered_at = ?, stage_due_at = ?, updated_at = ?
         WHERE id = ? AND status = 'PENDING_GM_APPROVAL'`,
        [now, toSqlDateTime(computeStageDueAt('STANDARD')), now, id]
      );
      await pool.execute(
        `UPDATE finance_memos
         SET gm_approver_id = ?, gm_approved_at = ?, gm_comment = ?, is_locked = 1, locked_pdf_path = ?, updated_at = ?
         WHERE request_id = ?`,
        [req.user!.id, now, comment ?? null, pdfResult.storagePath, now, id]
      );
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
         VALUES ('FINANCE_MEMO', ?, ?, 'GM_APPROVED_AND_LOCKED', 0, ?, ?)`,
        [id, req.user!.id, `${pdfResult.fileName} locked for Finance.`, now]
      );

      uploadToMemoSubfolder({
        requestId: id,
        subfolder: '03_Official_Memo',
        fileName: pdfResult.fileName,
        mimeType: 'application/pdf',
        buffer: Buffer.from(pdfResult.buffer),
      })
        .then(async (uploaded) => {
          if (uploaded) {
            await getPool().execute(
              `UPDATE finance_memos SET memo_pdf_drive_file_id = ? WHERE request_id = ?`,
              [uploaded.id, id]
            );
          }
        })
        .catch((e) => console.error('[Drive Official Memo]', e));
    } else {
      const nextStatus = decision === 'RETURN' ? 'RETURNED_FOR_EDIT' : 'REJECTED';
      await pool.execute(
        `UPDATE procurement_requests SET status = ?, updated_at = ? WHERE id = ? AND status = 'PENDING_GM_APPROVAL'`,
        [nextStatus, now, id]
      );
      await pool.execute(
        `UPDATE finance_memos SET gm_comment = ?, updated_at = ? WHERE request_id = ?`,
        [comment ?? null, now, id]
      );
      await pool.execute(
        `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
         VALUES ('FINANCE_MEMO', ?, ?, ?, 0, ?, ?)`,
        [
          id,
          req.user!.id,
          decision === 'RETURN' ? 'GM_RETURNED_FOR_EDIT' : 'GM_REJECTED',
          comment ?? null,
          now,
        ]
      );
    }

    notifyProcurementStageChange(id, { attachments: attachments.length ? attachments : undefined }).catch(
      (e) => console.error('[Notify]', e)
    );
    res.json({ item: await loadFullRequest(id) });
  } catch (err) {
    next(err);
  }
});

// Stream Official Finance Memo PDF
procurementRouter.get('/:id/pdf', requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const full = await loadFullRequest(id);
    if (!full || !full.memo) {
      res.status(404).json({ error: 'Finance Memo not found.' });
      return;
    }
    const memoObj = full.memo as Record<string, unknown>;
    const rel = memoObj.locked_pdf_path ? String(memoObj.locked_pdf_path) : null;
    const abs = rel ? path.join(config.uploadDir, rel) : null;
    if (abs && fs.existsSync(abs)) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${memoObj.ref_code}.pdf"`);
      fs.createReadStream(abs).pipe(res);
      return;
    }
    const quotes = full.quotes as { id: number; vendor_name: string; currency: string; amount: number; notes?: string }[];
    const splits = full.splits as { code: string; name: string; percentage: number }[];
    const pdfResult = await generateFinanceMemoPdf({
      refCode: String(memoObj.ref_code),
      entityName: String(full.entity_name || 'Shared Group Split'),
      entityCode: String(full.entity_code || 'GRP'),
      accentHex: String(full.accent_hex || '#065F46'),
      title: String(full.title),
      requesterName: String(full.requester_name),
      isSharedSplit: Boolean(full.is_shared_split),
      splits,
      soleSourceFlag: Boolean(full.sole_source_flag),
      soleSourceReason: full.sole_source_reason ? String(full.sole_source_reason) : null,
      quotes: quotes.map((q) => ({ ...q, selected: q.id === Number(full.selected_quote_id) })),
      beneficiaryName: String(memoObj.beneficiary_name || ''),
      approvedAmount: Number(memoObj.approved_amount || 0),
      currency: String(memoObj.currency || 'GHS'),
      fxRateToGhs: Number(memoObj.fx_rate_to_ghs || 1),
      paymentDetails: String(memoObj.payment_details || ''),
      memoBody: String(memoObj.memo_body || ''),
      execApproverName: String(full.exec_approver_name || 'Senior Management'),
      execDecidedAt: String(full.exec_decided_at || nowSql()),
      gmApproverName: String(memoObj.gm_approver_name || 'Pending GM Approval'),
      gmApprovedAt: String(memoObj.gm_approved_at || 'DRAFT'),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdfResult.fileName}"`);
    res.send(Buffer.from(pdfResult.buffer));
  } catch (err) {
    next(err);
  }
});

// Finance: Mark Paid & attach receipt — STRICTLY Finance Team only
procurementRouter.post('/:id/mark-paid', requireAuth, upload.single('receipt'), async (req, res, next) => {
  try {
    if (!hasRole(req.user!, 'FINANCE')) {
      res.status(403).json({ error: 'Only the Finance Team can mark memos as Paid & Closed.' });
      return;
    }
    const id = Number(req.params.id);
    const paymentRef = String(req.body?.payment_reference ?? '').trim() || `PAY-${Date.now()}`;
    const file = req.file;
    const now = nowSql();
    const pool = getPool();

    const [upd] = await pool.execute<mysql.ResultSetHeader>(
      `UPDATE procurement_requests SET status = 'PAID_CLOSED', updated_at = ?
       WHERE id = ? AND status = 'WITH_FINANCE'`,
      [now, id]
    );
    if (upd.affectedRows === 0) {
      res.status(409).json({ error: 'Memo is not in WITH_FINANCE status.' });
      return;
    }
    await pool.execute(
      `UPDATE finance_memos
       SET finance_paid_by = ?, finance_paid_at = ?, payment_reference = ?, receipt_file_name = ?, receipt_mime_type = ?, receipt_storage_path = NULL, receipt_data = ?, updated_at = ?
       WHERE request_id = ?`,
      [
        req.user!.id,
        now,
        paymentRef,
        file?.originalname ?? null,
        file?.mimetype ?? null,
        file?.buffer ?? null,
        now,
        id,
      ]
    );
    await pool.execute(
      `INSERT INTO approval_audit_logs (module, record_id, actor_id, action, is_exec_override, comment, created_at)
       VALUES ('FINANCE_MEMO', ?, ?, 'MARKED_PAID_CLOSED', 0, ?, ?)`,
      [id, req.user!.id, `Payment ref: ${paymentRef}`, now]
    );
    if (file) {
      uploadToMemoSubfolder({
        requestId: id,
        subfolder: '04_Payment_Receipt',
        fileName: `Receipt_${paymentRef}_${file.originalname}`,
        mimeType: file.mimetype,
        buffer: file.buffer,
      })
        .then(async (uploaded) => {
          if (uploaded) {
            await getPool().execute(
              `UPDATE finance_memos SET receipt_drive_file_id = ? WHERE request_id = ?`,
              [uploaded.id, id]
            );
          }
        })
        .catch((e) => console.error('[Drive Receipt]', e));
    }
    notifyProcurementStageChange(id).catch((e) => console.error('[Notify]', e));
    res.json({ item: await loadFullRequest(id) });
  } catch (err) {
    next(err);
  }
});

// Preview (inline) or download quote scan / receipt file (reads from DB blob first, falls back to disk)
procurementRouter.get('/file/:kind/:id', requireAuth, async (req, res, next) => {
  try {
    const pool = getPool();
    const kind = req.params.kind;
    const targetId = Number(req.params.id);
    const forceDownload = req.query.download === '1';
    let relPath: string | null = null;
    let fileName = 'attachment';
    let mimeType: string | null = null;
    let blobData: Buffer | null = null;

    if (kind === 'quote') {
      const [rows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT storage_path, file_name, mime_type, file_data FROM vendor_quotes WHERE id = ?`,
        [targetId]
      );
      relPath = rows[0]?.storage_path ? String(rows[0].storage_path) : null;
      fileName = rows[0]?.file_name ? String(rows[0].file_name) : 'quote-scan';
      mimeType = rows[0]?.mime_type ? String(rows[0].mime_type) : null;
      blobData = rows[0]?.file_data ? Buffer.from(rows[0].file_data) : null;
    } else if (kind === 'receipt') {
      const [rows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_data FROM finance_memos WHERE request_id = ?`,
        [targetId]
      );
      relPath = rows[0]?.receipt_storage_path ? String(rows[0].receipt_storage_path) : null;
      fileName = rows[0]?.receipt_file_name ? String(rows[0].receipt_file_name) : 'receipt';
      mimeType = rows[0]?.receipt_mime_type ? String(rows[0].receipt_mime_type) : null;
      blobData = rows[0]?.receipt_data ? Buffer.from(rows[0].receipt_data) : null;
    } else if (kind === 'contract') {
      const [rows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT contract_file_name, contract_mime_type, contract_data FROM finance_memos WHERE request_id = ?`,
        [targetId]
      );
      fileName = rows[0]?.contract_file_name ? String(rows[0].contract_file_name) : 'contract.pdf';
      mimeType = rows[0]?.contract_mime_type ? String(rows[0].contract_mime_type) : null;
      blobData = rows[0]?.contract_data ? Buffer.from(rows[0].contract_data) : null;
    }

    const ext = path.extname(fileName || relPath || '').toLowerCase();
    const inferredMime =
      mimeType ||
      (ext === '.pdf'
        ? 'application/pdf'
        : ext === '.png'
        ? 'image/png'
        : ext === '.webp'
        ? 'image/webp'
        : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : 'application/octet-stream');

    const safeName = fileName.replace(/"/g, '');
    res.setHeader('Content-Type', inferredMime);
    res.setHeader(
      'Content-Disposition',
      `${forceDownload ? 'attachment' : 'inline'}; filename="${safeName}"`
    );

    if (blobData && blobData.length > 0) {
      res.send(blobData);
      return;
    }

    if (!relPath) {
      res.status(404).json({ error: 'No uploaded file attached.' });
      return;
    }
    const abs = path.join(config.uploadDir, relPath);
    if (!fs.existsSync(abs)) {
      res.status(404).json({
        error: 'This older file was cleared by a previous deploy. Please re-upload it so it is stored permanently in the database.',
      });
      return;
    }
    fs.createReadStream(abs).pipe(res);
  } catch (err) {
    next(err);
  }
});
