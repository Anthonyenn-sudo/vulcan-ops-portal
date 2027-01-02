import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  ArrowSquareOut,
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle,
  DownloadSimple,
  FilePdf,
  LockSimple,
  Plus,
  Receipt,
  Sparkle,
  WarningCircle,
} from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import {
  cn,
  compressImageIfNeeded,
  formatMoney,
  formatShortDate,
  getInitials,
  hasRole,
  humanizeAction,
} from '../lib/utils';
import type { CostType, EntityCode, MemoCategory, ProcurementRequest, ProcurementStatus } from '../types';
import { ResponsiveSheet } from '../components/ResponsiveSheet';
import { VulcanAssistantSheet } from '../components/VulcanAssistantSheet';

interface ProcurementPayload {
  items: ProcurementRequest[];
  fxRate: number;
  stageCounts: Record<string, number>;
  byEntity: Record<string, { count: number; committedGhs: number }>;
  byCategory?: Record<string, { count: number; committedGhs: number }>;
  byCostType?: Record<string, { count: number; committedGhs: number }>;
  totalCount: number;
}

const STAGES: {
  key: ProcurementStatus;
  short: string;
  barClass: string;
  pillText: string;
  colIndex: number;
}[] = [
  {
    key: 'PENDING_QUOTE_SELECTION',
    short: 'Quotes',
    barClass: 'from-amber-400 to-amber-500 text-amber-950 shadow-amber-200/80',
    pillText: 'Quotes',
    colIndex: 0,
  },
  {
    key: 'QUOTE_SELECTED',
    short: 'Drafting',
    barClass: 'from-sky-400 to-sky-500 text-white shadow-sky-200/80',
    pillText: 'Drafting',
    colIndex: 1,
  },
  {
    key: 'PENDING_GM_APPROVAL',
    short: 'GM Review',
    barClass: 'from-indigo-400 to-violet-500 text-white shadow-indigo-200/80',
    pillText: 'GM Review',
    colIndex: 2,
  },
  {
    key: 'WITH_FINANCE',
    short: 'Finance',
    barClass: 'from-violet-500 to-purple-500 text-white shadow-purple-200/80',
    pillText: 'Finance',
    colIndex: 3,
  },
  {
    key: 'PAID_CLOSED',
    short: 'Paid',
    barClass: 'from-emerald-400 to-emerald-600 text-white shadow-emerald-200/80',
    pillText: 'Paid',
    colIndex: 4,
  },
];

const STAGE_LABELS: Record<string, string> = {
  PENDING_QUOTE_SELECTION: 'Awaiting Quotes',
  QUOTE_SELECTED: 'Drafting Memo',
  PENDING_GM_APPROVAL: 'GM Review',
  RETURNED_FOR_EDIT: 'Returned',
  WITH_FINANCE: 'With Finance',
  PAID_CLOSED: 'Paid & Closed',
  REJECTED: 'Rejected',
};

const ENTITY_LOGOS: Record<EntityCode, { name: string; logo: string; hex: string }> = {
  VCH: { name: 'Vulcan Holdings', logo: '/logos/vulcan.webp', hex: '#1E3A8A' },
  SCL: { name: 'Saahene Ltd', logo: '/logos/saahene.webp', hex: '#B45309' },
  VNR: { name: 'VNR Ltd', logo: '/logos/vnr.png', hex: '#0F766E' },
  ALP: { name: 'American Legacy', logo: '/logos/alp.webp', hex: '#BE123C' },
};

function getStageMeta(status: ProcurementStatus) {
  const found = STAGES.find((s) => s.key === status);
  if (found) return found;
  if (status === 'RETURNED_FOR_EDIT') {
    return {
      key: status,
      short: 'Returned',
      barClass: 'from-orange-400 to-amber-500 text-white shadow-orange-200/80',
      pillText: 'Returned',
      colIndex: 1,
    };
  }
  return {
    key: status,
    short: 'Closed',
    barClass: 'from-rose-400 to-rose-500 text-white shadow-rose-200/80',
    pillText: 'Rejected',
    colIndex: 2,
  };
}

export function MemosPage() {
  const { user, entities, entityFilter, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState<ProcurementPayload | null>(null);
  const [allMemosForStats, setAllMemosForStats] = useState<ProcurementRequest[]>([]);
  const [categories, setCategories] = useState<MemoCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [costTypeFilter, setCostTypeFilter] = useState<string>('ALL');
  const [subDateRange, setSubDateRange] = useState<'ALL' | 'MONTH' | '30D' | 'QUARTER' | 'YEAR'>('ALL');
  const [subCostType, setSubCostType] = useState<'ALL' | 'OVERHEAD' | 'PROJECT'>('ALL');
  const [subCategoryId, setSubCategoryId] = useState<string>('ALL');
  const [pendingStage, setPendingStage] = useState<
    'ALL' | 'PENDING_QUOTE_SELECTION' | 'QUOTE_SELECTED' | 'PENDING_GM_APPROVAL' | 'WITH_FINANCE'
  >('ALL');
  const [pendingEntity, setPendingEntity] = useState<'ALL' | EntityCode>('ALL');
  const [pendingCostType, setPendingCostType] = useState<'ALL' | 'OVERHEAD' | 'PROJECT'>('ALL');
  const [selected, setSelected] = useState<ProcurementRequest | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiFocusId, setAiFocusId] = useState<number | null>(null);
  const [aiFocusTitle, setAiFocusTitle] = useState<string | null>(null);
  const [aiInitialQuestion, setAiInitialQuestion] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Detail action states
  const [execComment, setExecComment] = useState('');
  const [gmComment, setGmComment] = useState('');
  const [beneficiaryName, setBeneficiaryName] = useState('');
  const [paymentDetails, setPaymentDetails] = useState('');
  const [memoBody, setMemoBody] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [contractFile, setContractFile] = useState<File | null>(null);
  const [execRequireContract, setExecRequireContract] = useState(false);

  // Create form states
  const [title, setTitle] = useState('');
  const [justification, setJustification] = useState('');
  const [costType, setCostType] = useState<CostType>('OVERHEAD');
  const [categoryId, setCategoryId] = useState<string>('');
  const [requiresContract, setRequiresContract] = useState(false);
  const [priority, setPriority] = useState<'STANDARD' | 'URGENT' | 'SCHEDULED'>('STANDARD');
  const [dueDate, setDueDate] = useState('');
  const [entityId, setEntityId] = useState<number>(entities[0]?.id ?? 1);
  const [isSharedSplit, setIsSharedSplit] = useState(false);
  const [soleSource, setSoleSource] = useState(false);
  const [soleReason, setSoleReason] = useState('');
  const [quotes, setQuotes] = useState([
    { vendor_name: '', currency: 'GHS' as 'GHS' | 'USD', amount: '', notes: '', file: null as File | null },
    { vendor_name: '', currency: 'GHS' as 'GHS' | 'USD', amount: '', notes: '', file: null as File | null },
    { vendor_name: '', currency: 'GHS' as 'GHS' | 'USD', amount: '', notes: '', file: null as File | null },
  ]);

  const isExec = hasRole(user?.roles, 'SENIOR_MGMT');
  const isGm = hasRole(user?.roles, 'GM');
  const isFinance = hasRole(user?.roles, 'FINANCE');

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [res, allRes, catRes] = await Promise.all([
        api<ProcurementPayload>(
          `/api/procurement?entity=${entityFilter}&status=${statusFilter}&costType=${costTypeFilter}`
        ),
        api<ProcurementPayload>('/api/procurement?entity=ALL&status=ALL&costType=ALL').catch(() => null),
        categories.length
          ? Promise.resolve({ categories })
          : api<{ categories: MemoCategory[] }>('/api/procurement/categories').catch(() => ({
              categories: [],
            })),
      ]);
      setData(res);
      setAllMemosForStats(allRes ? allRes.items : res.items);
      if (catRes.categories.length && categories.length === 0) {
        setCategories(catRes.categories);
      }
      const deepId = searchParams.get('id');
      if (deepId) {
        const match = res.items.find((i) => i.id === Number(deepId));
        if (match) openDetail(match);
        searchParams.delete('id');
        setSearchParams(searchParams, { replace: true });
      }
    } catch (err) {
      toast('Could not load memos', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // Refresh automatically when user returns to this tab (e.g. after approving via email)
    const onFocus = () => load(true);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityFilter, statusFilter, costTypeFilter, searchParams.get('id')]);

  const openDetail = (item: ProcurementRequest) => {
    setSelected(item);
    setExecComment('');
    setGmComment('');
    setBeneficiaryName(item.memo?.beneficiary_name ?? '');
    setPaymentDetails(item.memo?.payment_details ?? '');
    setMemoBody(item.memo?.memo_body ?? '');
    setPaymentRef('');
    setReceiptFile(null);
    setContractFile(null);
    setExecRequireContract(Boolean(item.requires_contract));
  };

  const handleQuoteFile = async (idx: number, file: File | null) => {
    if (!file) return;
    const compressed = await compressImageIfNeeded(file);
    setQuotes((prev) => prev.map((q, i) => (i === idx ? { ...q, file: compressed } : q)));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeQuotes = soleSource ? quotes.slice(0, 1) : quotes;
    if (activeQuotes.some((q) => !q.vendor_name.trim() || !Number(q.amount))) {
      toast('Complete vendor quotes', 'Enter vendor name and amount for each quote.', 'error');
      return;
    }
    if (!categoryId) {
      toast('Select a category', 'Choose a reporting category for this memo.', 'error');
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append(
        'payload',
        JSON.stringify({
          title: title.trim(),
          justification: justification.trim() || undefined,
          cost_type: costType,
          category_id: Number(categoryId),
          entity_id: isSharedSplit ? null : entityId || entities[0]?.id,
          is_shared_split: isSharedSplit,
          splits: isSharedSplit
            ? entities.map((ent) => ({ entity_id: ent.id, percentage: 100 / entities.length }))
            : undefined,
          sole_source_flag: soleSource,
          sole_source_reason: soleSource ? soleReason.trim() : undefined,
          requires_contract: requiresContract,
          priority,
          due_date: priority === 'SCHEDULED' && dueDate ? dueDate : null,
          quoteFileIndices: activeQuotes
            .map((q, i) => (q.file ? i : -1))
            .filter((i) => i >= 0),
          quotes: activeQuotes.map((q) => ({
            vendor_name: q.vendor_name.trim(),
            currency: q.currency,
            amount: Number(q.amount),
            notes: q.notes.trim() || undefined,
          })),
        })
      );
      activeQuotes.forEach((q) => {
        if (q.file) fd.append('quoteFiles', q.file);
      });
      const res = await api<{ item: ProcurementRequest }>('/api/procurement', {
        method: 'POST',
        body: fd,
      });
      toast('Submitted for quote selection', 'CEO & Director can now review the quotes.');
      setCreateOpen(false);
      setTitle('');
      setJustification('');
      setCategoryId('');
      setCostType('OVERHEAD');
      setRequiresContract(false);
      setPriority('STANDARD');
      setDueDate('');
      setSoleReason('');
      setQuotes([
        { vendor_name: '', currency: 'GHS', amount: '', notes: '', file: null },
        { vendor_name: '', currency: 'GHS', amount: '', notes: '', file: null },
        { vendor_name: '', currency: 'GHS', amount: '', notes: '', file: null },
      ]);
      await load(true);
      openDetail(res.item);
    } catch (err) {
      toast('Submission failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectQuote = async (quoteId: number) => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await api<{ item: ProcurementRequest }>(
        `/api/procurement/${selected.id}/select-quote`,
        {
          method: 'POST',
          body: JSON.stringify({
            quote_id: quoteId,
            comment: execComment,
            requires_contract: execRequireContract,
          }),
        }
      );
      toast(
        'Winning quote selected',
        `Draft ${res.item.memo?.ref_code ?? ''} handed back to ${res.item.requester_name} to complete.`
      );
      openDetail(res.item);
      await load(true);
    } catch (err) {
      toast('Action failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestNewQuotes = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await api<{ item: ProcurementRequest }>(
        `/api/procurement/${selected.id}/request-new-quotes`,
        { method: 'POST', body: JSON.stringify({ comment: execComment }) }
      );
      toast('Returned for new quotes');
      openDetail(res.item);
      await load(true);
    } catch (err) {
      toast('Failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitMemo = async () => {
    if (!selected) return;
    if (selected.requires_contract && !contractFile && !selected.memo?.has_contract) {
      toast(
        'Contract required',
        'Please attach the Service Agreement / Contract before submitting to the GM.',
        'error'
      );
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append(
        'payload',
        JSON.stringify({
          beneficiary_name: beneficiaryName,
          payment_details: paymentDetails,
          memo_body: memoBody,
        })
      );
      if (contractFile) {
        fd.append('contract', await compressImageIfNeeded(contractFile));
      }
      const res = await api<{ item: ProcurementRequest }>(
        `/api/procurement/${selected.id}/submit-memo`,
        {
          method: 'POST',
          body: fd,
        }
      );
      toast('Memo submitted to GM', 'Awaiting review and PDF lock.');
      setContractFile(null);
      openDetail(res.item);
      await load(true);
    } catch (err) {
      toast('Submit failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleGmDecision = async (decision: 'APPROVE' | 'RETURN' | 'REJECT') => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await api<{ item: ProcurementRequest }>(
        `/api/procurement/${selected.id}/gm-decision`,
        { method: 'POST', body: JSON.stringify({ decision, comment: gmComment }) }
      );
      toast(
        decision === 'APPROVE'
          ? 'Approved & Official PDF locked'
          : decision === 'RETURN'
          ? 'Returned for edit'
          : 'Memo rejected'
      );
      openDetail(res.item);
      await load(true);
    } catch (err) {
      toast('Decision failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('payment_reference', paymentRef || `PAY-${Date.now()}`);
      if (receiptFile) fd.append('receipt', await compressImageIfNeeded(receiptFile));
      const res = await api<{ item: ProcurementRequest }>(
        `/api/procurement/${selected.id}/mark-paid`,
        { method: 'POST', body: fd }
      );
      toast('Marked Paid & Closed');
      openDetail(res.item);
      await load(true);
    } catch (err) {
      toast('Failed to close', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items ?? [];
  const priorityItems = items.filter((i) =>
    ['PENDING_QUOTE_SELECTION', 'PENDING_GM_APPROVAL', 'WITH_FINANCE', 'QUOTE_SELECTED'].includes(
      i.status
    )
  );
  const filterTabs = [
    { id: 'ALL', label: 'All Memos' },
    { id: 'PENDING_QUOTE_SELECTION', label: 'Quotes' },
    { id: 'QUOTE_SELECTED', label: 'Drafting' },
    { id: 'PENDING_GM_APPROVAL', label: 'GM Review' },
    { id: 'WITH_FINANCE', label: 'Finance' },
    { id: 'PAID_CLOSED', label: 'Paid' },
  ];

  return (
    <div className="rounded-[28px] bg-[#ECEEF2]/85 p-3 sm:p-5 space-y-4">
      {/* Top Pill Toolbar (inspired layout) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-full bg-white px-2.5 py-2 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.12)] ring-1 ring-slate-200/70">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {filterTabs.map((tab) => {
            const active = statusFilter === tab.id;
            const count =
              tab.id === 'ALL'
                ? data?.totalCount ?? 0
                : data?.stageCounts[tab.id] ?? 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  'relative flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition whitespace-nowrap',
                  active
                    ? 'bg-slate-100 text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                )}
              >
                <span>{tab.label}</span>
                {count > 0 && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums',
                      active ? 'bg-white text-slate-700' : 'bg-slate-100 text-slate-500'
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0 pr-1">
          <div className="hidden items-center -space-x-1.5 sm:flex">
            {(['VCH', 'SCL', 'VNR', 'ALP'] as EntityCode[]).map((code) => (
              <span
                key={code}
                title={ENTITY_LOGOS[code].name}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[9px] font-bold text-white ring-2 ring-white"
                style={{ backgroundColor: ENTITY_LOGOS[code].hex }}
              >
                {code.slice(0, 1)}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setEntityId(entities[0]?.id ?? 1);
              setCreateOpen(true);
            }}
            aria-label="New Request"
            className="inline-flex h-10 w-10 items-center justify-center gap-1.5 rounded-full bg-[#064E3B] text-xs font-semibold text-white shadow-sm transition hover:bg-[#053d2b] active:scale-[0.98] sm:h-auto sm:min-h-[38px] sm:w-auto sm:px-4"
          >
            <Plus size={16} weight="bold" />
            <span className="hidden sm:inline">New Request</span>
          </button>
        </div>
      </div>

      {/* HERO WIDE CARD — Procurement Pipeline Tracker (inspired timeline matrix) */}
      <section className="rounded-[24px] bg-white p-5 shadow-[0_10px_30px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-[var(--font-display)] text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">
              Procurement Pipeline
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Live 3-quote approvals & Finance Memos across all subsidiaries.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-full bg-slate-100 p-0.5 text-[11px] font-semibold">
              {(['ALL', 'OVERHEAD', 'PROJECT'] as const).map((ct) => (
                <button
                  key={ct}
                  type="button"
                  onClick={() => setCostTypeFilter(ct)}
                  className={cn(
                    'rounded-full px-2.5 py-1 transition',
                    costTypeFilter === ct
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  )}
                >
                  {ct === 'ALL' ? 'All' : ct === 'OVERHEAD' ? 'Overhead' : 'Project'}
                </button>
              ))}
            </div>
            {statusFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                View all <ArrowUpRight size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Desktop Stage Column Matrix */}
        <div className="mt-5 hidden md:block">
          <div className="grid grid-cols-12 items-center gap-2 pb-2.5 text-[11px] font-semibold text-slate-400">
            <div className="col-span-4 pl-1">Request & Requester</div>
            <div className="col-span-8 grid grid-cols-5 gap-2 text-center">
              {STAGES.map((st) => (
                <div key={st.key} className="rounded-lg bg-slate-50 py-1.5 text-slate-600">
                  {st.short}
                </div>
              ))}
            </div>
          </div>

          {loading && items.length === 0 ? (
            <div className="space-y-3 py-6">
              <div className="h-12 animate-pulse rounded-2xl bg-slate-100" />
              <div className="h-12 animate-pulse rounded-2xl bg-slate-100" />
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 py-12 text-center">
              <Receipt size={32} weight="duotone" className="text-slate-300" />
              <p className="mt-2 font-[var(--font-display)] text-sm font-bold text-slate-700">
                No procurement requests yet
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Submit your first 3-quote request to light up the pipeline.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {items.map((item) => {
                const stMeta = getStageMeta(item.status);
                const selectedQuote = item.quotes.find((q) => q.id === item.selected_quote_id);
                const amountText = selectedQuote
                  ? formatMoney(selectedQuote.currency, selectedQuote.amount)
                  : item.quotes[0]
                  ? formatMoney(item.quotes[0].currency, item.quotes[0].amount)
                  : '—';
                const accent = item.accent_hex || '#065F46';

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openDetail(item)}
                    className="grid w-full grid-cols-12 items-center gap-2 py-3 text-left transition hover:bg-slate-50/80 rounded-xl px-1"
                  >
                    <div className="col-span-4 flex items-center gap-3 min-w-0 pr-2">
                      {item.requester_avatar ? (
                        <img
                          src={item.requester_avatar}
                          alt={item.requester_name}
                          className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-white shadow-xs"
                        />
                      ) : (
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-[var(--font-display)] text-xs font-bold text-white shadow-xs"
                          style={{ backgroundColor: accent }}
                        >
                          {getInitials(item.requester_name)}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">{item.title}</p>
                        <p className="truncate text-[11px] text-slate-500">
                          {item.requester_name} ·{' '}
                          <span className="font-[var(--font-mono)] font-semibold">
                            {item.memo?.ref_code ?? (item.is_shared_split ? 'GRP' : item.entity_code)}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="col-span-8 grid grid-cols-5 gap-2">
                      {STAGES.map((cell, cIdx) => {
                        const isActive = cIdx === stMeta.colIndex;
                        const isDone = cIdx < stMeta.colIndex || item.status === 'PAID_CLOSED';
                        if (isActive) {
                          return (
                            <motion.div
                              key={cell.key}
                              whileHover={{ scale: 1.03 }}
                              className={cn(
                                'col-span-1 flex h-10 items-center justify-between gap-1 rounded-xl bg-gradient-to-r px-2.5 shadow-md',
                                stMeta.barClass
                              )}
                            >
                              <span className="truncate text-[10px] font-bold">{stMeta.pillText}</span>
                              <span className="hidden xl:inline rounded-full bg-white/90 px-1.5 py-0.5 text-[9px] font-bold text-slate-800 tabular-nums">
                                {amountText.replace('.00', '').replace('GHS ', '₵').replace('USD ', '$')}
                              </span>
                            </motion.div>
                          );
                        }
                        if (isDone) {
                          return (
                            <div
                              key={cell.key}
                              className="flex h-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"
                            >
                              <Check size={14} weight="bold" />
                            </div>
                          );
                        }
                        return (
                          <div
                            key={cell.key}
                            className="h-10 rounded-xl border border-slate-100 hatched-cell"
                          />
                        );
                      })}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Mobile Card Stack */}
        <div className="mt-4 space-y-2.5 md:hidden">
          {items.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500">
              No procurement requests yet.
            </p>
          ) : (
            items.map((item) => {
              const stMeta = getStageMeta(item.status);
              const q = item.quotes.find((x) => x.id === item.selected_quote_id) ?? item.quotes[0];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openDetail(item)}
                  className="w-full rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-left active:scale-[0.98]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-[var(--font-mono)] text-[10px] font-bold text-slate-500">
                      {item.memo?.ref_code ?? (item.is_shared_split ? 'GRP' : item.entity_code)}
                    </span>
                    <span
                      className={cn(
                        'rounded-full bg-gradient-to-r px-2.5 py-0.5 text-[10px] font-bold shadow-xs',
                        stMeta.barClass
                      )}
                    >
                      {stMeta.pillText}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm font-bold text-slate-900">{item.title}</p>
                  <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                    <span>{item.requester_name}</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      {q ? formatMoney(q.currency, q.amount) : '—'}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* 2-COLUMN BENTO ROW: Pending Actions & By Subsidiary */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Card 1: Priority Approvals (Yellow Spotlight + Stacked Items + Filters) */}
        <section className="rounded-[24px] bg-white p-5 shadow-[0_10px_30px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-[var(--font-display)] text-lg font-bold text-slate-900">
              Pending Actions
            </h2>
            <button
              type="button"
              onClick={() => setStatusFilter(pendingStage === 'ALL' ? 'PENDING_QUOTE_SELECTION' : pendingStage)}
              className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
            >
              View all <ArrowUpRight size={12} />
            </button>
          </div>

          {/* Filters: Stage, Subsidiary, Memo Type */}
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            <select
              value={pendingStage}
              onChange={(e) => setPendingStage(e.target.value as typeof pendingStage)}
              aria-label="Filter pending actions by stage"
              className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
            >
              <option value="ALL">All Stages</option>
              <option value="PENDING_QUOTE_SELECTION">Quotes</option>
              <option value="QUOTE_SELECTED">Drafting</option>
              <option value="PENDING_GM_APPROVAL">GM Review</option>
              <option value="WITH_FINANCE">Finance</option>
            </select>
            <select
              value={pendingEntity}
              onChange={(e) => setPendingEntity(e.target.value as typeof pendingEntity)}
              aria-label="Filter pending actions by subsidiary"
              className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
            >
              <option value="ALL">All Entities</option>
              {(['VCH', 'SCL', 'VNR', 'ALP'] as EntityCode[]).map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
            <select
              value={pendingCostType}
              onChange={(e) => setPendingCostType(e.target.value as typeof pendingCostType)}
              aria-label="Filter pending actions by memo type"
              className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
            >
              <option value="ALL">All Types</option>
              <option value="OVERHEAD">Overhead</option>
              <option value="PROJECT">Project</option>
            </select>
          </div>

          {(() => {
            const basePending = (allMemosForStats.length > 0 ? allMemosForStats : priorityItems).filter((i) =>
              ['PENDING_QUOTE_SELECTION', 'PENDING_GM_APPROVAL', 'WITH_FINANCE', 'QUOTE_SELECTED'].includes(
                i.status
              )
            );
            const filteredPending = basePending.filter((item) => {
              if (pendingStage !== 'ALL' && item.status !== pendingStage) return false;
              if (pendingCostType !== 'ALL' && item.cost_type !== pendingCostType) return false;
              if (pendingEntity !== 'ALL') {
                const matchesDirect = item.entity_code === pendingEntity;
                const matchesSplit =
                  item.is_shared_split && item.splits.some((sp) => sp.code === pendingEntity);
                if (!matchesDirect && !matchesSplit) return false;
              }
              return true;
            });
            const hasPendingFilter =
              pendingStage !== 'ALL' || pendingEntity !== 'ALL' || pendingCostType !== 'ALL';

            return (
              <>
                <div className="mt-3 space-y-2.5">
                  {filteredPending.length === 0 ? (
                    <div className="rounded-2xl bg-slate-50 p-6 text-center text-xs text-slate-500">
                      <CheckCircle size={26} weight="duotone" className="mx-auto text-emerald-500" />
                      <p className="mt-1.5 font-semibold text-slate-700">
                        {hasPendingFilter ? 'No matching pending actions' : 'Queue is clear'}
                      </p>
                      <p>
                        {hasPendingFilter
                          ? 'Try adjusting or resetting your filters.'
                          : 'No approvals waiting right now.'}
                      </p>
                      {hasPendingFilter && (
                        <button
                          type="button"
                          onClick={() => {
                            setPendingStage('ALL');
                            setPendingEntity('ALL');
                            setPendingCostType('ALL');
                          }}
                          className="mt-2.5 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#064E3B] ring-1 ring-slate-200 hover:bg-slate-100"
                        >
                          Reset filters
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredPending.slice(0, 4).map((item, i) => {
                      const q = item.quotes.find((x) => x.id === item.selected_quote_id) ?? item.quotes[0];
                      const spotlight = i === 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => openDetail(item)}
                          className={cn(
                            'w-full rounded-2xl p-4 text-left transition active:scale-[0.98]',
                            spotlight
                              ? 'bg-[#FDE047] text-slate-900 shadow-sm hover:bg-[#FACC15]'
                              : 'bg-slate-50 text-slate-900 hover:bg-slate-100'
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-bold leading-snug line-clamp-1">{item.title}</p>
                            <span
                              className={cn(
                                'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold',
                                spotlight ? 'bg-white/90 text-slate-900' : 'bg-white text-slate-600'
                              )}
                            >
                              {STAGE_LABELS[item.status] ?? item.status}
                            </span>
                          </div>
                          <p className={cn('mt-1 text-xs', spotlight ? 'text-slate-800/80' : 'text-slate-500')}>
                            {item.requester_name} · {item.entity_code ?? 'Shared'} · {item.quotes.length} quote(s)
                          </p>
                          <div className="mt-3 flex items-center gap-2">
                            <span
                              className={cn(
                                'rounded-full px-2.5 py-1 text-[10px] font-bold tabular-nums',
                                spotlight ? 'bg-white/80 text-slate-900' : 'bg-white text-slate-700'
                              )}
                            >
                              {q ? formatMoney(q.currency, q.amount) : '—'}
                            </span>
                            <span
                              className={cn(
                                'rounded-full px-2.5 py-1 text-[10px] font-medium tabular-nums',
                                spotlight ? 'bg-white/60 text-slate-800' : 'bg-white text-slate-500'
                              )}
                            >
                              {formatShortDate(item.created_at)}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {hasPendingFilter && filteredPending.length > 0 && (
                  <div className="mt-2.5 flex items-center justify-between border-t border-slate-200 pt-2.5 text-xs">
                    <span className="font-semibold text-slate-500">
                      Showing {Math.min(filteredPending.length, 4)} of {filteredPending.length} matching
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingStage('ALL');
                        setPendingEntity('ALL');
                        setPendingCostType('ALL');
                      }}
                      className="text-[10px] font-semibold text-[#064E3B] hover:underline"
                    >
                      Reset
                    </button>
                  </div>
                )}
              </>
            );
          })()}
        </section>

        {/* Card 2: By Subsidiary — Filterable List View */}
        <section className="rounded-[24px] bg-white p-5 shadow-[0_10px_30px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-[var(--font-display)] text-lg font-bold text-slate-900">
              By Subsidiary
            </h2>
            <span className="rounded-full bg-slate-100 px-3 py-1 font-[var(--font-mono)] text-[10px] font-semibold text-slate-600">
              GHS Norm.
            </span>
          </div>

          {/* Filters: Date Range, Memo Type, Category */}
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            <select
              value={subDateRange}
              onChange={(e) => setSubDateRange(e.target.value as typeof subDateRange)}
              aria-label="Filter by date range"
              className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
            >
              <option value="ALL">All Time</option>
              <option value="MONTH">This Month</option>
              <option value="30D">Last 30d</option>
              <option value="QUARTER">This Qtr</option>
              <option value="YEAR">This Year</option>
            </select>
            <select
              value={subCostType}
              onChange={(e) => setSubCostType(e.target.value as typeof subCostType)}
              aria-label="Filter by memo type"
              className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
            >
              <option value="ALL">All Types</option>
              <option value="OVERHEAD">Overhead</option>
              <option value="PROJECT">Project</option>
            </select>
            <select
              value={subCategoryId}
              onChange={(e) => setSubCategoryId(e.target.value)}
              aria-label="Filter by category"
              className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
            >
              <option value="ALL">All Cat.</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {(() => {
            const fx = data?.fxRate ?? 15.5;
            const now = new Date();
            const matched = allMemosForStats.filter((m) => {
              if (subCostType !== 'ALL' && m.cost_type !== subCostType) return false;
              if (subCategoryId !== 'ALL' && String(m.category_id ?? '') !== subCategoryId) return false;
              if (subDateRange !== 'ALL') {
                const dt = new Date(String(m.created_at).replace(' ', 'T'));
                if (Number.isNaN(dt.getTime())) return false;
                if (subDateRange === 'MONTH') {
                  if (dt.getUTCFullYear() !== now.getUTCFullYear() || dt.getUTCMonth() !== now.getUTCMonth()) return false;
                } else if (subDateRange === '30D') {
                  if (now.getTime() - dt.getTime() > 30 * 86_400_000) return false;
                } else if (subDateRange === 'QUARTER') {
                  const qNow = Math.floor(now.getUTCMonth() / 3);
                  if (dt.getUTCFullYear() !== now.getUTCFullYear() || Math.floor(dt.getUTCMonth() / 3) !== qNow) return false;
                } else if (subDateRange === 'YEAR') {
                  if (dt.getUTCFullYear() !== now.getUTCFullYear()) return false;
                }
              }
              return true;
            });

            const totals: Record<EntityCode, { count: number; committedGhs: number }> = {
              VCH: { count: 0, committedGhs: 0 },
              SCL: { count: 0, committedGhs: 0 },
              VNR: { count: 0, committedGhs: 0 },
              ALP: { count: 0, committedGhs: 0 },
            };

            for (const m of matched) {
              const committed = m.status === 'WITH_FINANCE' || m.status === 'PAID_CLOSED';
              const amtGhs =
                m.memo && m.memo.approved_amount != null
                  ? Number(m.memo.approved_amount) *
                    (m.memo.currency === 'USD' ? Number(m.memo.fx_rate_to_ghs || fx) : 1)
                  : 0;
              if (m.entity_code && totals[m.entity_code]) {
                totals[m.entity_code].count += 1;
                if (committed) totals[m.entity_code].committedGhs += amtGhs;
              } else if (m.is_shared_split && m.splits.length > 0) {
                for (const sp of m.splits) {
                  if (totals[sp.code]) {
                    totals[sp.code].count += 1;
                    if (committed) totals[sp.code].committedGhs += amtGhs * (sp.percentage / 100);
                  }
                }
              }
            }

            const grandTotalGhs = (['VCH', 'SCL', 'VNR', 'ALP'] as EntityCode[]).reduce(
              (acc, c) => acc + totals[c].committedGhs,
              0
            );
            const hasActiveFilter = subDateRange !== 'ALL' || subCostType !== 'ALL' || subCategoryId !== 'ALL';

            return (
              <>
                <div className="mt-3 divide-y divide-slate-100">
                  {(['VCH', 'SCL', 'VNR', 'ALP'] as EntityCode[]).map((code) => {
                    const meta = ENTITY_LOGOS[code];
                    const stat = totals[code];
                    const pct = grandTotalGhs > 0 ? Math.round((stat.committedGhs / grandTotalGhs) * 100) : 0;
                    return (
                      <div key={code} className="py-2.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-16 shrink-0 items-center justify-center rounded-lg bg-slate-50 px-1.5 ring-1 ring-slate-200/70">
                            <img
                              src={meta.logo}
                              alt={meta.name}
                              className="max-h-5 w-full object-contain"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <p className="truncate text-xs font-bold text-slate-900">
                                {meta.name}{' '}
                                <span className="font-[var(--font-mono)] text-[10px] font-medium text-slate-400">
                                  ({stat.count})
                                </span>
                              </p>
                              <p className="shrink-0 font-[var(--font-display)] text-xs font-extrabold text-slate-900 tabular-nums">
                                ₵{stat.committedGhs.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                              </p>
                            </div>
                            <div className="mt-1.5 flex items-center gap-2">
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{ width: `${pct}%`, backgroundColor: meta.hex }}
                                />
                              </div>
                              <span className="w-8 text-right font-[var(--font-mono)] text-[10px] text-slate-400 tabular-nums">
                                {pct}%
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-2 flex items-center justify-between border-t border-slate-200 pt-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-500">Total Committed</span>
                    {hasActiveFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setSubDateRange('ALL');
                          setSubCostType('ALL');
                          setSubCategoryId('ALL');
                        }}
                        className="text-[10px] font-semibold text-[#064E3B] hover:underline"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <span className="font-[var(--font-display)] text-sm font-extrabold text-slate-900 tabular-nums">
                    ₵{grandTotalGhs.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                  </span>
                </div>
              </>
            );
          })()}
        </section>
      </div>

      {/* DETAIL / APPROVAL SHEET */}
      <ResponsiveSheet
        open={Boolean(selected)}
        onOpenChange={(v) => !v && setSelected(null)}
        title={selected?.title ?? 'Procurement Request'}
        subtitle={
          selected?.memo?.ref_code
            ? `Ref: ${selected.memo.ref_code}`
            : `Submitted by ${selected?.requester_name ?? ''}`
        }
        wide
      >
        {selected && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-full px-3 py-1 font-[var(--font-mono)] text-[11px] font-bold text-white"
                style={{ backgroundColor: selected.accent_hex || '#064E3B' }}
              >
                {selected.is_shared_split ? 'SHARED SPLIT' : selected.entity_code}
              </span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-bold text-slate-800">
                {STAGE_LABELS[selected.status] ?? selected.status}
              </span>
              {selected.category_name && (
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-700">
                  {selected.cost_type === 'PROJECT' ? 'Project' : 'Overhead'} · {selected.category_name}
                </span>
              )}
              {selected.priority === 'URGENT' && (
                <span className="rounded-full bg-rose-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-rose-700">
                  URGENT · 4H SLA
                </span>
              )}
              {selected.stage_due_at && !['PAID_CLOSED', 'REJECTED'].includes(selected.status) && (() => {
                const ms = new Date(selected.stage_due_at.replace(' ', 'T') + 'Z').getTime() - Date.now();
                const overdue = ms <= 0;
                const hrs = Math.max(1, Math.round(Math.abs(ms) / 3_600_000));
                return (
                  <span
                    className={cn(
                      'rounded-full px-2.5 py-1 text-[10px] font-bold tabular-nums',
                      overdue ? 'bg-rose-600 text-white' : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                    )}
                  >
                    {overdue ? `Overdue ${hrs}h` : `SLA due in ${hrs}h`}
                  </span>
                );
              })()}
              {selected.memo?.is_locked && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white">
                  <LockSimple size={12} weight="fill" /> Locked
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setAiFocusId(selected.id);
                  setAiFocusTitle(selected.title);
                  setAiInitialQuestion(null);
                  setAiOpen(true);
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 text-xs font-semibold text-[#064E3B] ring-1 ring-emerald-200 hover:bg-emerald-100"
              >
                <Sparkle size={14} weight="fill" /> Ask AI
              </button>
              {selected.drive_folder_url && (
                <a
                  href={selected.drive_folder_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <ArrowSquareOut size={15} weight="bold" /> Open in Drive
                </a>
              )}
              {selected.memo && (
                <a
                  href={`/api/procurement/${selected.id}/pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 text-xs font-semibold text-[#064E3B] hover:bg-emerald-50"
                >
                  <FilePdf size={16} weight="duotone" /> Official PDF <DownloadSimple size={13} />
                </a>
              )}
            </div>

            {selected.justification && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-xs">
                <p className="font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Brief Justification
                </p>
                <p className="mt-1.5 leading-relaxed text-slate-700">{selected.justification}</p>
              </div>
            )}

            {selected.sole_source_flag && (
              <div className="flex gap-2.5 rounded-2xl bg-amber-50 p-3.5 text-xs text-amber-950 ring-1 ring-amber-200">
                <WarningCircle size={18} weight="fill" className="shrink-0 text-amber-600" />
                <div>
                  <p className="font-bold">Sole-Source Justification</p>
                  <p className="mt-0.5">{selected.sole_source_reason}</p>
                </div>
              </div>
            )}

            {/* Quotes Comparison */}
            <div>
              <p className="font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Vendor Quotes ({selected.quotes.length})
              </p>
              <div className="mt-2.5 flex gap-3 overflow-x-auto pb-2 md:grid md:grid-cols-3 md:overflow-visible">
                {selected.quotes.map((q) => {
                  const isWinner = q.id === selected.selected_quote_id;
                  return (
                    <div
                      key={q.id}
                      className={cn(
                        'min-w-[230px] shrink-0 rounded-2xl border p-4 md:min-w-0',
                        isWinner
                          ? 'border-emerald-400 bg-emerald-50/50 ring-2 ring-emerald-200'
                          : 'border-slate-200 bg-slate-50/40'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-bold text-slate-900">{q.vendor_name}</p>
                        {isWinner && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                            <Check size={11} weight="bold" /> Winner
                          </span>
                        )}
                      </div>
                      <p className="mt-2 font-[var(--font-display)] text-lg font-extrabold tabular-nums text-slate-900">
                        {formatMoney(q.currency, q.amount)}
                      </p>
                      <div className="mt-2 rounded-xl bg-white/80 px-2.5 py-2 text-[11px] ring-1 ring-slate-200/70">
                        <p className="font-[var(--font-mono)] text-[9px] font-bold uppercase tracking-wider text-slate-400">
                          Delivery / Warranty
                        </p>
                        <p className="mt-0.5 text-slate-700 leading-snug">
                          {q.notes?.trim() || 'No note provided'}
                        </p>
                      </div>
                      {(q.has_file || q.storage_path || q.file_name) && (
                        <a
                          href={`/api/procurement/file/quote/${q.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-[#064E3B] ring-1 ring-emerald-200/80 transition hover:bg-emerald-100"
                        >
                          <ArrowSquareOut size={13} weight="bold" /> View Quote
                        </a>
                      )}
                      {selected.status === 'PENDING_QUOTE_SELECTION' && isExec && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSelectQuote(q.id)}
                          className="mt-3 min-h-[42px] w-full rounded-full bg-[#064E3B] text-xs font-semibold text-white hover:bg-[#053d2b]"
                        >
                          Select Quote
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {selected.status === 'PENDING_QUOTE_SELECTION' && isExec && (
                <div className="mt-3 space-y-2.5 rounded-2xl bg-slate-50 p-3">
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-slate-200">
                    <input
                      type="checkbox"
                      checked={execRequireContract}
                      onChange={(e) => setExecRequireContract(e.target.checked)}
                      className="h-4 w-4 accent-[#064E3B]"
                    />
                    <span className="font-semibold text-slate-800">
                      Require Contract / Service Agreement before GM approval
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={execComment}
                      onChange={(e) => setExecComment(e.target.value)}
                      placeholder="Comment (required to request new quotes)..."
                      className="min-h-[40px] flex-1 rounded-full border border-slate-200 bg-white px-4 text-xs outline-none"
                    />
                    <button
                      type="button"
                      disabled={busy || execComment.trim().length < 4}
                      onClick={handleRequestNewQuotes}
                      className="min-h-[40px] rounded-full border border-rose-200 bg-white px-4 text-xs font-semibold text-rose-700 disabled:opacity-50"
                    >
                      Request New Quotes
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Finance Memo Stage */}
            {selected.memo && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-[var(--font-display)] text-sm font-bold">
                    Finance Memo ({selected.memo.ref_code})
                  </h3>
                  <span className="font-[var(--font-display)] text-sm font-extrabold tabular-nums">
                    {formatMoney(selected.memo.currency, selected.memo.approved_amount)}
                  </span>
                </div>

                {selected.status === 'QUOTE_SELECTED' || selected.status === 'RETURNED_FOR_EDIT' ? (
                  selected.requester_id === user?.id || hasRole(user?.roles, 'SYS_ADMIN') ? (
                    <div className="space-y-3">
                      <p className="text-[11px] font-medium text-emerald-800">
                        Winning quote selected. Complete payment details and narrative below, then submit to the General Manager.
                      </p>
                      <input
                        value={beneficiaryName}
                        onChange={(e) => setBeneficiaryName(e.target.value)}
                        placeholder="Beneficiary / Payee"
                        className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                      />
                      <textarea
                        rows={2}
                        value={paymentDetails}
                        onChange={(e) => setPaymentDetails(e.target.value)}
                        placeholder="Bank name, account number, payment terms..."
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                      <textarea
                        rows={3}
                        value={memoBody}
                        onChange={(e) => setMemoBody(e.target.value)}
                        placeholder="Memo narrative..."
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                      <label
                        className={cn(
                          'flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed px-4 text-xs font-semibold transition',
                          selected.requires_contract && !contractFile && !selected.memo?.has_contract
                            ? 'border-amber-400 bg-amber-50 text-amber-900'
                            : 'border-slate-300 bg-white text-slate-700 hover:border-emerald-400'
                        )}
                      >
                        <Camera size={16} />
                        <span className="truncate">
                          {contractFile
                            ? contractFile.name
                            : selected.memo?.has_contract
                            ? `Contract attached (${selected.memo.contract_file_name}) — tap to replace`
                            : selected.requires_contract
                            ? 'Attach Contract / Service Agreement (Required)'
                            : 'Attach Contract / Service Agreement (Optional)'}
                        </span>
                        <input
                          type="file"
                          accept="application/pdf,image/*"
                          className="hidden"
                          onChange={(e) => setContractFile(e.target.files?.[0] ?? null)}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleSubmitMemo}
                        className="min-h-[48px] w-full rounded-full bg-[#064E3B] text-sm font-semibold text-white"
                      >
                        Submit Memo to General Manager
                      </button>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-white p-3.5 text-xs text-slate-600 ring-1 ring-slate-200/80">
                      <p className="font-semibold text-slate-900">
                        {selected.status === 'RETURNED_FOR_EDIT'
                          ? 'Returned for revision'
                          : 'Quote selected — awaiting memo draft'}
                      </p>
                      <p className="mt-1 leading-relaxed">
                        Waiting for <span className="font-semibold text-slate-800">{selected.requester_name}</span> to complete and submit the Finance Memo draft to the General Manager.
                      </p>
                    </div>
                  )
                ) : (
                  <div className="space-y-1.5 text-xs text-slate-700">
                    <p><span className="font-bold">Beneficiary:</span> {selected.memo.beneficiary_name}</p>
                    <p><span className="font-bold">Payment:</span> {selected.memo.payment_details}</p>
                    <p className="leading-relaxed"><span className="font-bold">Narrative:</span> {selected.memo.memo_body}</p>
                    {selected.memo.has_contract && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2.5 ring-1 ring-slate-200">
                        <div>
                          <p className="font-[var(--font-mono)] text-[9px] font-bold uppercase tracking-wider text-slate-400">
                            Contract / Service Agreement
                          </p>
                          <p className="text-xs font-semibold text-slate-900">
                            {selected.memo.contract_file_name || 'Attached Agreement'}
                          </p>
                        </div>
                        <a
                          href={`/api/procurement/file/contract/${selected.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-[#064E3B] ring-1 ring-emerald-200 hover:bg-emerald-100"
                        >
                          <ArrowSquareOut size={13} weight="bold" /> View Contract
                        </a>
                      </div>
                    )}
                  </div>
                )}

                {selected.status === 'PENDING_GM_APPROVAL' && isGm && (
                  <div className="border-t border-slate-200 pt-3 space-y-2.5">
                    <input
                      value={gmComment}
                      onChange={(e) => setGmComment(e.target.value)}
                      placeholder="Comment (required to return or reject)..."
                      className="min-h-[42px] w-full rounded-full border border-slate-300 bg-white px-4 text-xs"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleGmDecision('APPROVE')}
                        className="min-h-[44px] rounded-full bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Approve & Lock PDF
                      </button>
                      <button
                        type="button"
                        disabled={busy || gmComment.trim().length < 4}
                        onClick={() => handleGmDecision('RETURN')}
                        className="min-h-[44px] rounded-full border border-amber-300 bg-white text-xs font-semibold text-amber-800 disabled:opacity-50"
                      >
                        Return
                      </button>
                      <button
                        type="button"
                        disabled={busy || gmComment.trim().length < 4}
                        onClick={() => handleGmDecision('REJECT')}
                        className="min-h-[44px] rounded-full border border-rose-300 bg-white text-xs font-semibold text-rose-700 disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                )}

                {selected.status === 'WITH_FINANCE' && isFinance && (
                  <div className="border-t border-slate-200 pt-3 space-y-2.5">
                    <input
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="Payment voucher / bank reference"
                      className="min-h-[42px] w-full rounded-full border border-slate-300 bg-white px-4 text-xs"
                    />
                    <label className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-slate-300 bg-white px-4 text-xs font-medium text-slate-600">
                      <Camera size={16} />
                      <span>{receiptFile ? receiptFile.name : 'Attach Payment Receipt'}</span>
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleMarkPaid}
                      className="min-h-[48px] w-full rounded-full bg-emerald-700 text-sm font-semibold text-white"
                    >
                      Mark Paid & Closed
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Audit Trail */}
            <div>
              <p className="font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Audit Trail
              </p>
              <div className="mt-2 space-y-2">
                {selected.audit.map((a) => (
                  <div key={a.id} className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {a.actor_name}{' '}
                        <span className="font-normal text-slate-600">{humanizeAction(a.action)}</span>
                        {a.is_exec_override ? (
                          <span className="ml-1.5 rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold text-rose-700">
                            OVERRIDE
                          </span>
                        ) : null}
                      </span>
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {formatShortDate(a.created_at)}
                      </span>
                    </div>
                    {a.comment && <p className="mt-0.5 text-slate-500">{a.comment}</p>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </ResponsiveSheet>

      {/* NEW 3-QUOTE REQUEST SHEET */}
      <ResponsiveSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="New 3-Quote Procurement Request"
        subtitle="Camera scans auto-compress before upload"
        wide
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Request title (e.g. Safety Helmets & Harnesses)"
            className="min-h-[48px] w-full rounded-xl border border-slate-300 px-3.5 text-sm outline-none focus:border-[#064E3B]"
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <select
              disabled={isSharedSplit}
              value={entityId}
              onChange={(e) => setEntityId(Number(e.target.value))}
              className="min-h-[48px] rounded-xl border border-slate-300 bg-white px-3 text-sm disabled:opacity-50"
            >
              {entities.map((ent) => (
                <option key={ent.id} value={ent.id}>
                  {ent.code} — {ent.name}
                </option>
              ))}
            </select>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-slate-50 px-3.5 py-2 text-xs ring-1 ring-slate-200">
              <input
                type="checkbox"
                checked={isSharedSplit}
                onChange={(e) => setIsSharedSplit(e.target.checked)}
                className="h-4 w-4 accent-[#064E3B]"
              />
              <span className="font-semibold text-slate-800">Shared Group Split (25% × 4)</span>
            </label>
          </div>

          <input
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            placeholder="Brief business justification"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3.5 text-sm"
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Category (Required)
              </label>
              <select
                required
                value={categoryId}
                onChange={(e) => {
                  const id = e.target.value;
                  setCategoryId(id);
                  const found = categories.find((c) => String(c.id) === id);
                  if (found) setCostType(found.default_cost_type);
                }}
                className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">Select category…</option>
                {categories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Cost Type (Required)
              </label>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
                {(['OVERHEAD', 'PROJECT'] as CostType[]).map((ct) => (
                  <button
                    key={ct}
                    type="button"
                    onClick={() => setCostType(ct)}
                    className={cn(
                      'min-h-[38px] rounded-lg text-xs font-semibold transition',
                      costType === ct
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    )}
                  >
                    {ct === 'OVERHEAD' ? 'Overhead' : 'Project / Direct'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Approval SLA / Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'STANDARD' | 'URGENT' | 'SCHEDULED')}
                className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="STANDARD">Standard — 24 working hrs per stage</option>
                <option value="URGENT">Urgent — 4 working hrs per stage</option>
                <option value="SCHEDULED">Scheduled — Custom due date</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-[var(--font-mono)] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Target Due Date {priority === 'SCHEDULED' ? '(required)' : '(optional)'}
              </label>
              <input
                type="date"
                required={priority === 'SCHEDULED'}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-slate-50 p-3 text-xs ring-1 ring-slate-200">
            <input
              type="checkbox"
              checked={requiresContract}
              onChange={(e) => setRequiresContract(e.target.checked)}
              className="h-4 w-4 accent-[#064E3B]"
            />
            <span className="font-semibold text-slate-900">
              Requires Contract / Service Agreement (attached when drafting memo)
            </span>
          </label>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-amber-50 p-3 text-xs ring-1 ring-amber-200">
            <input
              type="checkbox"
              checked={soleSource}
              onChange={(e) => setSoleSource(e.target.checked)}
              className="h-4 w-4 accent-amber-700"
            />
            <span className="font-semibold text-amber-950">
              Sole-Source / Fewer than 3 Quotes (written justification required)
            </span>
          </label>

          {soleSource && (
            <textarea
              required
              rows={2}
              value={soleReason}
              onChange={(e) => setSoleReason(e.target.value)}
              placeholder="Explain why 3 competitive quotes could not be obtained..."
              className="w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3.5 py-2 text-sm"
            />
          )}

          <div className="space-y-3">
            {(soleSource ? quotes.slice(0, 1) : quotes).map((q, idx) => (
              <div key={idx} className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="grid gap-2 sm:grid-cols-12">
                  <input
                    required
                    placeholder={`Vendor ${idx + 1} name`}
                    value={q.vendor_name}
                    onChange={(e) =>
                      setQuotes((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, vendor_name: e.target.value } : x))
                      )
                    }
                    className="sm:col-span-5 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  />
                  <select
                    value={q.currency}
                    onChange={(e) =>
                      setQuotes((prev) =>
                        prev.map((x, i) =>
                          i === idx ? { ...x, currency: e.target.value as 'GHS' | 'USD' } : x
                        )
                      )
                    }
                    className="sm:col-span-3 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="GHS">GHS</option>
                    <option value="USD">USD</option>
                  </select>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0.01"
                    placeholder="Amount"
                    value={q.amount}
                    onChange={(e) =>
                      setQuotes((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x))
                      )
                    }
                    className="sm:col-span-4 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums"
                  />
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    placeholder="Delivery / warranty note"
                    value={q.notes}
                    onChange={(e) =>
                      setQuotes((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, notes: e.target.value } : x))
                      )
                    }
                    className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs"
                  />
                  <label className="flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white px-3 text-xs font-medium text-slate-600">
                    <Camera size={15} />
                    <span className="truncate">{q.file ? q.file.name : 'Snap / Upload Quote'}</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(e) => handleQuoteFile(idx, e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="min-h-[48px] rounded-full px-5 text-sm font-medium text-slate-600 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[48px] rounded-full bg-[#064E3B] px-6 text-sm font-semibold text-white hover:bg-[#053d2b] disabled:opacity-60"
            >
              {busy ? 'Submitting…' : 'Submit for Quote Selection'}
            </button>
          </div>
        </form>
      </ResponsiveSheet>

      <VulcanAssistantSheet
        open={aiOpen}
        onOpenChange={(v) => {
          setAiOpen(v);
          if (!v) setAiInitialQuestion(null);
        }}
        focusRequestId={aiFocusId}
        focusTitle={aiFocusTitle}
        initialQuestion={aiInitialQuestion}
      />
    </div>
  );
}
