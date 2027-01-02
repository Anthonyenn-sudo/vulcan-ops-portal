import type mysql from 'mysql2/promise';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { hasRole } from '../middleware/auth.js';
import type { AuthUser } from '../types.js';
import { getUserLeaveBalance, toDateOnlyString } from './leave.js';

export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantSource {
  label: string;
  href: string;
}

async function getFxRate(): Promise<number> {
  const [rows] = await getPool().query<mysql.RowDataPacket[]>(
    `SELECT setting_value FROM app_settings WHERE setting_key = 'usd_to_ghs_rate'`
  );
  const val = Number(rows[0]?.setting_value ?? 15.5);
  return Number.isFinite(val) && val > 0 ? val : 15.5;
}

/**
 * Builds a live, role-scoped read-only snapshot from MariaDB/MySQL
 * so Gemini answers with real-time accuracy and zero SQL-injection risk.
 */
async function buildLiveContext(
  user: AuthUser,
  focusRequestId?: number | null
): Promise<{
  contextText: string;
  sources: AssistantSource[];
  inlineParts: { inlineData: { mimeType: string; data: string } }[];
}> {
  const pool = getPool();
  const fxRate = await getFxRate();
  const isPrivileged = hasRole(user, 'SENIOR_MGMT', 'GM', 'FINANCE', 'SYS_ADMIN', 'ADMIN');
  const now = new Date();

  const [entities] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT code, name, scope_summary FROM entities ORDER BY id ASC`
  );

  const [prRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT pr.id, pr.title, pr.justification, pr.status, pr.priority, pr.due_date,
            pr.stage_due_at, pr.requires_contract, pr.sole_source_flag, pr.sole_source_reason,
            pr.cost_type, pr.is_shared_split, pr.requester_id, pr.selected_quote_id,
            pr.created_at, pr.drive_folder_url,
            e.code AS entity_code, mc.name AS category_name,
            u.name AS requester_name, ex.name AS exec_approver_name,
            fm.ref_code, fm.beneficiary_name, fm.approved_amount, fm.currency, fm.fx_rate_to_ghs,
            fm.payment_reference, fm.contract_file_name, fm.gm_approved_at, fm.finance_paid_at
     FROM procurement_requests pr
     LEFT JOIN entities e ON e.id = pr.entity_id
     LEFT JOIN memo_categories mc ON mc.id = pr.category_id
     JOIN users u ON u.id = pr.requester_id
     LEFT JOIN users ex ON ex.id = pr.exec_approver_id
     LEFT JOIN finance_memos fm ON fm.request_id = pr.id
     ORDER BY pr.id DESC
     LIMIT 60`
  );

  // Scope visibility strictly to user's role / entity assignment / own requests
  const visible = prRows.filter((r) => {
    if (isPrivileged) return true;
    if (Number(r.requester_id) === user.id) return true;
    if (r.is_shared_split) return true;
    if (r.entity_code && user.entity_codes.includes(r.entity_code)) return true;
    return false;
  });

  const ids = visible.map((r) => Number(r.id));
  const quotesByReq = new Map<number, mysql.RowDataPacket[]>();
  if (ids.length > 0) {
    const [qRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, request_id, vendor_name, currency, amount, notes, file_name
       FROM vendor_quotes
       WHERE request_id IN (?)
       ORDER BY id ASC`,
      [ids]
    );
    for (const q of qRows) {
      const rid = Number(q.request_id);
      if (!quotesByReq.has(rid)) quotesByReq.set(rid, []);
      quotesByReq.get(rid)!.push(q);
    }
  }

  // Spend rollups (committed = WITH_FINANCE or PAID_CLOSED)
  const spendByEntity: Record<string, number> = {};
  const spendByCategory: Record<string, number> = {};
  const spendByCostType: Record<string, number> = { OVERHEAD: 0, PROJECT: 0, UNSPECIFIED: 0 };
  const overdueItems: string[] = [];

  const memoSummaries = visible.map((r) => {
    const rid = Number(r.id);
    const code = r.ref_code
      ? String(r.ref_code)
      : r.is_shared_split
      ? 'GRP'
      : String(r.entity_code || 'VCH');
    const st = String(r.status);
    const isCommitted = st === 'WITH_FINANCE' || st === 'PAID_CLOSED';
    const amtGhs =
      r.approved_amount != null
        ? Number(r.approved_amount) *
          (r.currency === 'USD' ? Number(r.fx_rate_to_ghs || fxRate) : 1)
        : 0;

    if (isCommitted && amtGhs > 0) {
      const eKey = r.is_shared_split ? 'GRP' : String(r.entity_code || 'OTHER');
      spendByEntity[eKey] = (spendByEntity[eKey] ?? 0) + amtGhs;
      const cKey = r.category_name ? String(r.category_name) : 'Uncategorized';
      spendByCategory[cKey] = (spendByCategory[cKey] ?? 0) + amtGhs;
      const ctKey = r.cost_type === 'PROJECT' ? 'PROJECT' : r.cost_type === 'OVERHEAD' ? 'OVERHEAD' : 'UNSPECIFIED';
      spendByCostType[ctKey] = (spendByCostType[ctKey] ?? 0) + amtGhs;
    }

    const stageDueMs = r.stage_due_at
      ? new Date(String(r.stage_due_at).replace(' ', 'T') + 'Z').getTime()
      : null;
    const isOpen = !['PAID_CLOSED', 'REJECTED'].includes(st);
    const isOverdue = Boolean(isOpen && stageDueMs && stageDueMs < now.getTime());
    if (isOverdue) {
      overdueItems.push(`${code} "${r.title}" (status=${st}, due=${r.stage_due_at})`);
    }

    const quotes = (quotesByReq.get(rid) ?? []).map((q) => {
      const selected = Number(q.id) === Number(r.selected_quote_id) ? ' [SELECTED]' : '';
      return `  - ${q.vendor_name}: ${q.currency} ${Number(q.amount).toLocaleString('en-US', {
        minimumFractionDigits: 2,
      })}${selected} | Notes: ${q.notes || 'none'}${q.file_name ? ` | File: ${q.file_name}` : ''}`;
    });

    return [
      `• [${code}] #${rid} "${r.title}" | Status: ${st}${isOverdue ? ' [OVERDUE]' : ''} | Priority: ${r.priority}`,
      `  Cost Type: ${r.cost_type || 'Unspecified'} | Category: ${r.category_name || 'Uncategorized'} | Requester: ${r.requester_name}`,
      r.justification ? `  Justification: ${r.justification}` : '',
      r.sole_source_flag ? `  Sole-Source Reason: ${r.sole_source_reason}` : '',
      r.approved_amount != null
        ? `  Memo Amount: ${r.currency} ${Number(r.approved_amount).toFixed(2)} (Beneficiary: ${r.beneficiary_name || '—'})`
        : '',
      r.contract_file_name ? `  Contract Attached: ${r.contract_file_name}` : r.requires_contract ? `  Contract: REQUIRED (not yet attached)` : '',
      r.payment_reference ? `  Payment Ref: ${r.payment_reference}` : '',
      r.drive_folder_url ? `  Drive Folder: ${r.drive_folder_url}` : '',
      quotes.length ? `  Quotes:\n${quotes.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  });

  // Collect clickable sources (prioritize focusRequestId)
  const sources: AssistantSource[] = [];
  if (focusRequestId) {
    const f = visible.find((r) => Number(r.id) === focusRequestId);
    if (f) {
      sources.push({
        label: `${f.ref_code || f.entity_code || 'REQ'}: ${String(f.title).slice(0, 32)}`,
        href: `/memos?id=${f.id}`,
      });
    }
  } else {
    for (const r of visible.slice(0, 4)) {
      sources.push({
        label: `${r.ref_code || r.entity_code || 'REQ'}: ${String(r.title).slice(0, 28)}`,
        href: `/memos?id=${r.id}`,
      });
    }
  }

  // If the user is asking about a specific memo, attach its Contract PDF and/or quote PDFs (within size limits) for multimodal reading
  const inlineParts: { inlineData: { mimeType: string; data: string } }[] = [];
  if (focusRequestId && visible.some((r) => Number(r.id) === focusRequestId)) {
    const [contractRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT contract_file_name, contract_mime_type, contract_data FROM finance_memos WHERE request_id = ? AND contract_data IS NOT NULL`,
      [focusRequestId]
    );
    if (contractRows[0]?.contract_data) {
      const buf = Buffer.from(contractRows[0].contract_data);
      const mime = String(contractRows[0].contract_mime_type || 'application/pdf');
      if (buf.length > 0 && buf.length <= 4 * 1024 * 1024 && (mime.includes('pdf') || mime.startsWith('image/'))) {
        inlineParts.push({ inlineData: { mimeType: mime, data: buf.toString('base64') } });
      }
    }
    const [qFileRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT mime_type, file_data FROM vendor_quotes WHERE request_id = ? AND file_data IS NOT NULL LIMIT 3`,
      [focusRequestId]
    );
    for (const qf of qFileRows) {
      const buf = Buffer.from(qf.file_data);
      const mime = String(qf.mime_type || 'application/pdf');
      if (buf.length > 0 && buf.length <= 3 * 1024 * 1024 && (mime.includes('pdf') || mime.startsWith('image/'))) {
        inlineParts.push({ inlineData: { mimeType: mime, data: buf.toString('base64') } });
      }
    }
  }

  // Live Leave Management snapshot (user's balance + team schedule + upcoming Ghana public holidays)
  const currentYear = now.getUTCFullYear();
  let leaveContextSection = '';
  try {
    const myBal = await getUserLeaveBalance(user.id, currentYear);
    const [leaveRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT lr.id, lr.ref_code, lr.leave_type, lr.start_date, lr.end_date, lr.working_days, lr.day_part,
              lr.status, u.name AS employee_name, e.code AS entity_code, hu.name AS handover_name
       FROM leave_requests lr
       JOIN users u ON u.id = lr.user_id
       JOIN entities e ON e.id = lr.entity_id
       LEFT JOIN users hu ON hu.id = lr.handover_user_id
       WHERE lr.status IN ('PENDING_ADMIN', 'PENDING_EXEC', 'APPROVED')
       ORDER BY lr.start_date DESC
       LIMIT 40`
    );
    const [holRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT holiday_date, name FROM public_holidays WHERE holiday_date >= CURDATE() ORDER BY holiday_date ASC LIMIT 12`
    );
    const leaveLines = leaveRows.map(
      (l) =>
        `• [${l.ref_code}] ${l.employee_name} (${l.entity_code}) | ${l.leave_type} | ${toDateOnlyString(l.start_date)} → ${toDateOnlyString(l.end_date)} (${l.working_days}d${l.day_part && l.day_part !== 'FULL' ? ` ${l.day_part}` : ''}) | Status: ${l.status}${l.handover_name ? ` | Cover: ${l.handover_name}` : ''}`
    );
    const holLines = holRows.map((h) => `${toDateOnlyString(h.holiday_date)}: ${h.name}`).join('; ');
    leaveContextSection = [
      `Signed-in User's ${currentYear} Leave Balance: Total Entitled=${myBal.total_entitled}d (Base=${myBal.annual_days}d, CarryOver=${myBal.carry_over_days}d), Used Annual=${myBal.used_annual}d, Pending Annual=${myBal.pending_annual}d, Remaining Annual=${myBal.remaining_annual}d, Sick Used=${myBal.used_sick}d.`,
      `Upcoming Ghana Public Holidays: ${holLines || 'None loaded'}`,
      `Active & Upcoming Team Leave Requests (${leaveLines.length}):\n${leaveLines.join('\n') || 'None'}`,
    ].join('\n');
  } catch {
    leaveContextSection = '';
  }

  const contextText = [
    `Current UTC Time: ${now.toISOString()}`,
    `Signed-in User: ${user.name} (${user.job_title}) | Roles: ${user.roles.join(', ')} | Entities: ${user.entity_codes.join(', ')}`,
    `Reference FX Rate: 1 USD = ${fxRate.toFixed(2)} GHS`,
    `Subsidiaries:\n${entities.map((e) => `- ${e.code}: ${e.name} (${e.scope_summary})`).join('\n')}`,
    `Committed Spend by Entity (GHS norm, WITH_FINANCE + PAID_CLOSED): ${JSON.stringify(spendByEntity)}`,
    `Committed Spend by Cost Type (GHS norm): ${JSON.stringify(spendByCostType)}`,
    `Committed Spend by Category (GHS norm): ${JSON.stringify(spendByCategory)}`,
    `Overdue Open Requests (${overdueItems.length}): ${overdueItems.join('; ') || 'None'}`,
    leaveContextSection,
    focusRequestId ? `Focus Request ID: #${focusRequestId} (attached files, if any, are included as multimodal documents below).` : '',
    `Visible Procurement & Finance Memos (${memoSummaries.length}):\n${memoSummaries.join('\n\n') || 'No memos recorded yet.'}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { contextText, sources, inlineParts };
}

export async function askVulcanAssistant(opts: {
  user: AuthUser;
  question: string;
  history?: AssistantMessage[];
  focusRequestId?: number | null;
}): Promise<{ answer: string; sources: AssistantSource[]; model: string; docsAttached: number }> {
  if (!config.isGeminiConfigured()) {
    throw Object.assign(
      new Error('Gemini API is not configured yet. Add GEMINI_API_KEY in Hostinger Environment Variables.'),
      { status: 503 }
    );
  }

  const { contextText, sources, inlineParts } = await buildLiveContext(opts.user, opts.focusRequestId);

  const systemInstruction = {
    parts: [
      {
        text: [
          `You are Vulcan AI, the internal operations assistant for Vulcan Group (Ghana) — covering VCH, SCL, VNR, and ALP.`,
          `Be concise, crisp, and practical. Use exact numbers, GHS/USD formatting, vendor names, and memo reference codes from the live database snapshot below.`,
          `Never invent memos, amounts, or contract terms that are not in the snapshot or attached documents. If a document or data point isn't present, say so clearly.`,
          `Remember strict role separation: SENIOR_MGMT selects winning quotes, the original requester drafts the Finance Memo, GM approves/locks the memo PDF, and FINANCE marks Paid & Closed.`,
          `For Leave Management: default entitlement is 21 working days/yr (excluding weekends & Ghana statutory holidays), strict 2-step approval (ADMIN → SENIOR_MGMT), and only one colleague per subsidiary may be on planned leave at a time.`,
          `When summarizing attached quotes or contracts, highlight key prices, warranties, payment terms, delivery timelines, and cancellation/risk clauses.`,
          `\n--- LIVE VULCAN DATABASE SNAPSHOT ---\n${contextText}`,
        ].join('\n'),
      },
    ],
  };

  const contents = [
    ...(opts.history ?? []).slice(-6).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    {
      role: 'user',
      parts: [{ text: opts.question }, ...inlineParts],
    },
  ];

  const candidateModels = Array.from(
    new Set([
      config.gemini.model,
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
      'gemini-1.5-flash',
    ])
  );

  const payloadBody = JSON.stringify({
    systemInstruction,
    contents,
    generationConfig: {
      temperature: 0.25,
      maxOutputTokens: 1024,
    },
  });

  let usedModel = candidateModels[0];
  let res: Response | null = null;
  let lastStatus = 404;
  let lastErrorText = '';

  const tryModel = async (model: string): Promise<boolean> => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(config.gemini.apiKey)}`;
    const attempt = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payloadBody,
    });
    if (attempt.ok) {
      res = attempt;
      usedModel = model;
      return true;
    }
    lastStatus = attempt.status;
    lastErrorText = await attempt.text();
    console.error(`[Gemini API Error] model=${model} status=${attempt.status}`, lastErrorText.slice(0, 260));
    // Retry next model on 404 (not found) or 503 (temporary high demand)
    if (attempt.status !== 404 && attempt.status !== 503) {
      throw Object.assign(
        new Error(`Gemini API error (${attempt.status}): ${lastErrorText.slice(0, 180)}`),
        { status: 502 }
      );
    }
    return false;
  };

  for (const model of candidateModels) {
    if (await tryModel(model)) break;
  }

  // Last resort: query ListModels and try up to 4 available flash/gemini models
  if (!res) {
    try {
      const listRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
          config.gemini.apiKey
        )}`
      );
      if (listRes.ok) {
        const listJson = (await listRes.json()) as {
          models?: { name: string; supportedGenerationMethods?: string[] }[];
        };
        const available = (listJson.models ?? [])
          .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
          .map((m) => m.name.replace(/^models\//, ''))
          .filter((n) => n.startsWith('gemini-') && !n.includes('tts') && !n.includes('image') && !candidateModels.includes(n));
        const ordered = [
          ...available.filter((n) => n.includes('flash')),
          ...available.filter((n) => !n.includes('flash')),
        ].slice(0, 4);

        for (const model of ordered) {
          if (await tryModel(model)) break;
        }
      }
    } catch (e) {
      console.error('[Gemini ListModels Error]', e);
    }
  }

  if (!res) {
    throw Object.assign(
      new Error(
        lastStatus === 503
          ? 'Gemini is experiencing temporary high demand right now. Please try again in a moment.'
          : `Gemini API error (${lastStatus}): ${lastErrorText.slice(0, 180)}`
      ),
      { status: 502 }
    );
  }

  const finalRes = res as Response;
  const json = (await finalRes.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const answer =
    json.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim() || 'I could not generate a response for that question.';

  return {
    answer,
    sources,
    model: usedModel,
    docsAttached: inlineParts.length,
  };
}
