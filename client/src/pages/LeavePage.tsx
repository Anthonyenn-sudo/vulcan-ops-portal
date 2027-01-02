import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  CalendarBlank,
  CaretLeft,
  CaretRight,
  CheckCircle,
  Clock,
  DownloadSimple,
  FileArrowUp,
  FilePdf,
  Plus,
  Trash,
  UsersThree,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { cn, compressImageIfNeeded, formatShortDate, getInitials, hasRole } from '../lib/utils';
import type {
  EntityCode,
  LeaveBalance,
  LeaveEntitlementRow,
  LeaveRequest,
  LeaveStatus,
  LeaveType,
  PublicHoliday,
} from '../types';
import { ResponsiveSheet } from '../components/ResponsiveSheet';

interface LeavePayload {
  items: LeaveRequest[];
  balance: LeaveBalance;
  holidays: PublicHoliday[];
  users: { id: number; name: string; job_title: string; email: string; avatar_url: string | null }[];
  entitlements: LeaveEntitlementRow[];
  summary: {
    pendingAdmin: number;
    pendingExec: number;
    approvedCount: number;
    onLeaveToday: number;
  };
  year: number;
  calendarSyncedConfigured?: boolean;
}

const LEAVE_TYPE_META: Record<
  LeaveType,
  { label: string; short: string; barBg: string; barText: string; badgeBg: string; badgeText: string }
> = {
  ANNUAL: {
    label: 'Annual Leave',
    short: 'Annual',
    barBg: 'bg-emerald-500',
    barText: 'text-white',
    badgeBg: 'bg-emerald-50',
    badgeText: 'text-emerald-800',
  },
  SICK: {
    label: 'Sick Leave',
    short: 'Sick',
    barBg: 'bg-rose-500',
    barText: 'text-white',
    badgeBg: 'bg-rose-50',
    badgeText: 'text-rose-800',
  },
  CASUAL: {
    label: 'Casual / Emergency',
    short: 'Casual',
    barBg: 'bg-amber-500',
    barText: 'text-white',
    badgeBg: 'bg-amber-50',
    badgeText: 'text-amber-800',
  },
  BEREAVEMENT: {
    label: 'Bereavement Leave',
    short: 'Bereavement',
    barBg: 'bg-slate-600',
    barText: 'text-white',
    badgeBg: 'bg-slate-100',
    badgeText: 'text-slate-700',
  },
  MATERNITY_PATERNITY: {
    label: 'Maternity / Paternity',
    short: 'Parental',
    barBg: 'bg-violet-500',
    barText: 'text-white',
    badgeBg: 'bg-violet-50',
    badgeText: 'text-violet-800',
  },
  STUDY: {
    label: 'Study Leave',
    short: 'Study',
    barBg: 'bg-sky-500',
    barText: 'text-white',
    badgeBg: 'bg-sky-50',
    badgeText: 'text-sky-800',
  },
  UNPAID: {
    label: 'Unpaid Leave',
    short: 'Unpaid',
    barBg: 'bg-stone-500',
    barText: 'text-white',
    badgeBg: 'bg-stone-100',
    badgeText: 'text-stone-700',
  },
};

const STATUS_META: Record<LeaveStatus, { label: string; className: string }> = {
  PENDING_ADMIN: { label: 'Admin Review', className: 'bg-amber-100 text-amber-800' },
  PENDING_EXEC: { label: 'Exec Approval', className: 'bg-blue-100 text-blue-800' },
  APPROVED: { label: 'Approved', className: 'bg-emerald-100 text-emerald-800' },
  REJECTED: { label: 'Rejected', className: 'bg-rose-100 text-rose-800' },
  CANCELLED: { label: 'Cancelled', className: 'bg-slate-200 text-slate-600' },
};

const UNAVOIDABLE_TYPES: LeaveType[] = ['SICK', 'BEREAVEMENT', 'MATERNITY_PATERNITY'];

function countClientWorkingDays(start: string, end: string, holidaySet: Set<string>): number {
  if (!start || !end || end < start) return 0;
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  let count = 0;
  const cur = new Date(s.getTime());
  let guard = 0;
  while (cur <= e && guard < 400) {
    const day = cur.getUTCDay();
    const iso = cur.toISOString().slice(0, 10);
    if (day !== 0 && day !== 6 && !holidaySet.has(iso)) count += 1;
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard += 1;
  }
  return count;
}

function buildGoogleCalendarTemplateUrl(lv: LeaveRequest): string {
  const start = lv.start_date.replace(/-/g, '');
  const endDt = new Date(`${lv.end_date}T00:00:00Z`);
  endDt.setUTCDate(endDt.getUTCDate() + 1);
  const end = endDt.toISOString().slice(0, 10).replace(/-/g, '');
  const title = `[${lv.entity_code}] ${lv.employee_name} — ${LEAVE_TYPE_META[lv.leave_type].label}`;
  const details = `Ref: ${lv.ref_code}\nWorking Days: ${lv.working_days}${lv.handover_name ? `\nHandover Cover: ${lv.handover_name}` : ''}`;
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${start}/${end}&details=${encodeURIComponent(details)}`;
}

export function LeavePage() {
  const { user, entities, entityFilter, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState<LeavePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'CALENDAR' | 'REQUESTS' | 'MINE' | 'MANAGE'>('CALENDAR');

  // Month navigation for Overlap Calendar
  const [viewDate, setViewDate] = useState(() => {
    const now = new Date();
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() };
  });
  const [pickerDate, setPickerDate] = useState(() => {
    const now = new Date();
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() };
  });

  // List filters
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [entitySel, setEntitySel] = useState<string>('ALL');

  // Sheets
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<LeaveRequest | null>(null);
  const [busy, setBusy] = useState(false);

  // Create form state
  const [formEntityId, setFormEntityId] = useState<number>(entities[0]?.id ?? 1);
  const [leaveType, setLeaveType] = useState<LeaveType>('ANNUAL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [dayPart, setDayPart] = useState<'FULL' | 'HALF_AM' | 'HALF_PM'>('FULL');
  const [pickingEnd, setPickingEnd] = useState(false);
  const [reason, setReason] = useState('');
  const [handoverUserId, setHandoverUserId] = useState<string>('');
  const [handoverNotes, setHandoverNotes] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);

  // Decision & Admin Recall state
  const [decisionNote, setDecisionNote] = useState('');
  const [extraDoc, setExtraDoc] = useState<File | null>(null);
  const [recallMode, setRecallMode] = useState<'CANCEL' | 'EARLY_RETURN'>('CANCEL');
  const [recallEndDate, setRecallEndDate] = useState('');
  const [recallReason, setRecallReason] = useState('');

  // Admin holiday/entitlement state
  const [newHolidayDate, setNewHolidayDate] = useState('');
  const [newHolidayName, setNewHolidayName] = useState('');
  const [editEnt, setEditEnt] = useState<Record<number, { annual: string; carry: string }>>({});

  const isAdmin = hasRole(user?.roles, 'ADMIN');
  const isExec = hasRole(user?.roles, 'SENIOR_MGMT');
  const canManage = hasRole(user?.roles, 'ADMIN', 'SYS_ADMIN');
  const canExport = hasRole(user?.roles, 'ADMIN', 'FINANCE', 'SYS_ADMIN', 'SENIOR_MGMT');

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        params.set('year', String(viewDate.year));
        if (entityFilter !== 'ALL') params.set('entity', entityFilter);
        const res = await api<LeavePayload>(`/api/leave?${params.toString()}`);
        setData(res);
      } catch (err) {
        toast('Could not load leave data', err instanceof Error ? err.message : undefined, 'error');
      } finally {
        setLoading(false);
      }
    },
    [entityFilter, toast, viewDate.year]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onFocus = () => void load(true);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  // Open detail sheet automatically when navigated via ?id=<leaveId> (from bell or email)
  useEffect(() => {
    const qId = Number(searchParams.get('id'));
    if (!qId || !data?.items) return;
    const found = data.items.find((i) => i.id === qId);
    if (found) {
      setDecisionNote('');
      setRecallReason('');
      setSelected(found);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('id');
        return next;
      }, { replace: true });
    }
  }, [data?.items, searchParams, setSearchParams]);

  const holidayMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of data?.holidays ?? []) {
      map.set(h.holiday_date, h.name);
    }
    return map;
  }, [data?.holidays]);

  const holidaySet = useMemo(() => new Set(holidayMap.keys()), [holidayMap]);

  const liveWorkingDays = useMemo(() => {
    const effEnd = endDate || startDate;
    const base = countClientWorkingDays(startDate, effEnd, holidaySet);
    if (startDate && effEnd === startDate && dayPart !== 'FULL' && base === 1) return 0.5;
    return base;
  }, [dayPart, endDate, holidaySet, startDate]);

  const needsSickNote = leaveType === 'SICK' && liveWorkingDays > 2;
  const isUnavoidable = UNAVOIDABLE_TYPES.includes(leaveType);

  // Days ALREADY BOOKED by the current user (ALWAYS blocked for all leave types)
  const ownBookedMap = useMemo(() => {
    const map = new Map<string, { ref_code: string; status: LeaveStatus }>();
    for (const item of data?.items ?? []) {
      if (item.user_id !== user?.id) continue;
      if (!['PENDING_ADMIN', 'PENDING_EXEC', 'APPROVED'].includes(item.status)) continue;
      const s = new Date(`${item.start_date}T00:00:00Z`);
      const e = new Date(`${item.end_date}T00:00:00Z`);
      const cur = new Date(s.getTime());
      let guard = 0;
      while (cur <= e && guard < 180) {
        const iso = cur.toISOString().slice(0, 10);
        map.set(iso, { ref_code: item.ref_code, status: item.status });
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard += 1;
      }
    }
    return map;
  }, [data?.items, user?.id]);

  // Days blocked by another colleague in the SELECTED subsidiary (entity_id)
  const subsidiaryBlockedMap = useMemo(() => {
    const map = new Map<string, { employee_name: string; ref_code: string; status: LeaveStatus }[]>();
    for (const item of data?.items ?? []) {
      if (item.entity_id !== formEntityId) continue;
      if (item.user_id === user?.id) continue;
      if (!['PENDING_ADMIN', 'PENDING_EXEC', 'APPROVED'].includes(item.status)) continue;
      const s = new Date(`${item.start_date}T00:00:00Z`);
      const e = new Date(`${item.end_date}T00:00:00Z`);
      const cur = new Date(s.getTime());
      let guard = 0;
      while (cur <= e && guard < 180) {
        const iso = cur.toISOString().slice(0, 10);
        const existing = map.get(iso) ?? [];
        existing.push({ employee_name: item.employee_name, ref_code: item.ref_code, status: item.status });
        map.set(iso, existing);
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard += 1;
      }
    }
    return map;
  }, [data?.items, formEntityId, user?.id]);

  // Conflicts within currently chosen [startDate, endDate]
  const rangeConflicts = useMemo(() => {
    if (!startDate || !endDate || endDate < startDate) return [];
    const seen = new Set<string>();
    const out: { employee_name: string; ref_code: string }[] = [];
    const s = new Date(`${startDate}T00:00:00Z`);
    const e = new Date(`${endDate}T00:00:00Z`);
    const cur = new Date(s.getTime());
    let guard = 0;
    while (cur <= e && guard < 180) {
      const iso = cur.toISOString().slice(0, 10);
      for (const b of subsidiaryBlockedMap.get(iso) ?? []) {
        if (!seen.has(b.ref_code)) {
          seen.add(b.ref_code);
          out.push({ employee_name: b.employee_name, ref_code: b.ref_code });
        }
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard += 1;
    }
    return out;
  }, [endDate, startDate, subsidiaryBlockedMap]);

  // Calendar grid for the interactive Request Leave date picker
  const pickerDays = useMemo(() => {
    const firstDow = new Date(Date.UTC(pickerDate.year, pickerDate.month, 1)).getUTCDay();
    const total = new Date(Date.UTC(pickerDate.year, pickerDate.month + 1, 0)).getUTCDate();
    const leadingBlanks = (firstDow + 6) % 7; // Monday-first grid
    const cells: (
      | { empty: true }
      | {
          empty: false;
          iso: string;
          dayNum: number;
          isWeekend: boolean;
          holiday?: string;
          ownBooked?: { ref_code: string; status: LeaveStatus };
          blocked: { employee_name: string; ref_code: string; status: LeaveStatus }[];
        }
    )[] = [];
    for (let i = 0; i < leadingBlanks; i++) cells.push({ empty: true });
    for (let d = 1; d <= total; d++) {
      const dt = new Date(Date.UTC(pickerDate.year, pickerDate.month, d));
      const iso = dt.toISOString().slice(0, 10);
      const dow = dt.getUTCDay();
      cells.push({
        empty: false,
        iso,
        dayNum: d,
        isWeekend: dow === 0 || dow === 6,
        holiday: holidayMap.get(iso),
        ownBooked: ownBookedMap.get(iso),
        blocked: subsidiaryBlockedMap.get(iso) ?? [],
      });
    }
    return cells;
  }, [holidayMap, ownBookedMap, pickerDate.month, pickerDate.year, subsidiaryBlockedMap]);

  const pickerMonthLabel = new Date(Date.UTC(pickerDate.year, pickerDate.month, 1)).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  const handlePickerDayClick = (iso: string, isOwnBooked: boolean, isBlocked: boolean) => {
    if (isOwnBooked) {
      const own = ownBookedMap.get(iso);
      toast('Already booked', `You already have an active request (${own?.ref_code}) covering ${iso}.`, 'error');
      return;
    }
    if (isBlocked && !isUnavoidable) {
      const names = (subsidiaryBlockedMap.get(iso) ?? []).map((b) => b.employee_name).join(', ');
      toast('Date blocked', `${names} in this subsidiary is already off on ${iso}.`, 'error');
      return;
    }
    if (!startDate || !pickingEnd) {
      setStartDate(iso);
      setEndDate(iso);
      setPickingEnd(true);
    } else if (iso < startDate) {
      setStartDate(iso);
      setEndDate(iso);
      setPickingEnd(true);
    } else if (iso === startDate) {
      setEndDate(iso);
      setPickingEnd(false);
    } else {
      // Check every day in range for self-overlap (ALWAYS blocked) & colleague overlap (planned leave)
      const s = new Date(`${startDate}T00:00:00Z`);
      const e = new Date(`${iso}T00:00:00Z`);
      const cur = new Date(s.getTime());
      let guard = 0;
      while (cur <= e && guard < 180) {
        const checkIso = cur.toISOString().slice(0, 10);
        const own = ownBookedMap.get(checkIso);
        if (own) {
          toast(
            'Range includes your booked date',
            `You already have an active request (${own.ref_code}) covering ${checkIso}.`,
            'error'
          );
          return;
        }
        if (!isUnavoidable) {
          const b = subsidiaryBlockedMap.get(checkIso);
          if (b && b.length > 0) {
            toast(
              'Range includes blocked date',
              `${b[0].employee_name} is already off on ${checkIso}. Pick an unblocked range.`,
              'error'
            );
            return;
          }
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard += 1;
      }
      setEndDate(iso);
      setDayPart('FULL');
      setPickingEnd(false);
    }
  };

  // Calendar grid dates for active month
  const daysInMonth = useMemo(() => {
    const days: { iso: string; dayNum: number; weekday: string; isWeekend: boolean; holiday?: string }[] = [];
    const total = new Date(Date.UTC(viewDate.year, viewDate.month + 1, 0)).getUTCDate();
    for (let d = 1; d <= total; d++) {
      const dt = new Date(Date.UTC(viewDate.year, viewDate.month, d));
      const iso = dt.toISOString().slice(0, 10);
      const dow = dt.getUTCDay();
      days.push({
        iso,
        dayNum: d,
        weekday: dt.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }),
        isWeekend: dow === 0 || dow === 6,
        holiday: holidayMap.get(iso),
      });
    }
    return days;
  }, [holidayMap, viewDate.month, viewDate.year]);

  const monthStartIso = daysInMonth[0]?.iso ?? '';
  const monthEndIso = daysInMonth[daysInMonth.length - 1]?.iso ?? '';
  const monthLabel = new Date(Date.UTC(viewDate.year, viewDate.month, 1)).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const todayIso = new Date().toISOString().slice(0, 10);

  // Active leave items overlapping the displayed month
  const monthItems = useMemo(
    () =>
      (data?.items ?? []).filter(
        (i) =>
          ['APPROVED', 'PENDING_ADMIN', 'PENDING_EXEC'].includes(i.status) &&
          i.start_date <= monthEndIso &&
          i.end_date >= monthStartIso
      ),
    [data?.items, monthEndIso, monthStartIso]
  );

  // Group calendar rows by employee
  const calendarRows = useMemo(() => {
    const map = new Map<
      number,
      { userId: number; name: string; title: string; entity: EntityCode; leaves: LeaveRequest[] }
    >();
    for (const item of monthItems) {
      if (!map.has(item.user_id)) {
        map.set(item.user_id, {
          userId: item.user_id,
          name: item.employee_name,
          title: item.employee_title || item.entity_code,
          entity: item.entity_code,
          leaves: [],
        });
      }
      map.get(item.user_id)!.leaves.push(item);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [monthItems]);

  // Detect days with 2+ employees overlapping
  const overlapDays = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const day of daysInMonth) {
      if (day.isWeekend || day.holiday) continue;
      let c = 0;
      for (const row of calendarRows) {
        if (row.leaves.some((l) => l.start_date <= day.iso && l.end_date >= day.iso)) c += 1;
      }
      if (c >= 2) counts[day.iso] = c;
    }
    return counts;
  }, [calendarRows, daysInMonth]);

  const filteredRequests = useMemo(() => {
    const base = tab === 'MINE' ? (data?.items ?? []).filter((i) => i.user_id === user?.id) : data?.items ?? [];
    return base.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (typeFilter !== 'ALL' && item.leave_type !== typeFilter) return false;
      if (entitySel !== 'ALL' && item.entity_code !== entitySel) return false;
      return true;
    });
  }, [data?.items, entitySel, statusFilter, tab, typeFilter, user?.id]);

  const resetCreateForm = () => {
    setFormEntityId(user?.entity_ids[0] ?? entities[0]?.id ?? 1);
    setLeaveType('ANNUAL');
    setStartDate('');
    setEndDate('');
    setDayPart('FULL');
    setPickingEnd(false);
    setReason('');
    setHandoverUserId('');
    setHandoverNotes('');
    setDocFile(null);
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const effEnd = endDate || startDate;
    if (!startDate || !effEnd) {
      toast('Select dates', 'Please choose start and end dates.', 'error');
      return;
    }
    if (needsSickNote && !docFile) {
      toast('Medical note required', 'Sick leave over 2 working days requires a supporting document.', 'error');
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('entity_id', String(formEntityId));
      fd.append('leave_type', leaveType);
      fd.append('start_date', startDate);
      fd.append('end_date', effEnd);
      fd.append('day_part', startDate === effEnd ? dayPart : 'FULL');
      fd.append('reason', reason);
      if (handoverUserId) fd.append('handover_user_id', handoverUserId);
      if (handoverNotes) fd.append('handover_notes', handoverNotes);
      if (docFile) fd.append('attachment', await compressImageIfNeeded(docFile));

      const res = await api<{ ref_code: string; working_days: number }>('/api/leave', {
        method: 'POST',
        body: fd,
      });
      toast('Leave submitted', `${res.ref_code} (${res.working_days} working day(s)) sent to Admin Manager.`);
      setCreateOpen(false);
      resetCreateForm();
      await load(true);
    } catch (err) {
      toast('Could not submit leave', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDecision = async (step: 'admin' | 'exec', decision: 'APPROVE' | 'REJECT') => {
    if (!selected) return;
    if (decision === 'REJECT' && !decisionNote.trim()) {
      toast('Note required', 'Please enter a reason before rejecting.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api(`/api/leave/${selected.id}/${step}-decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, comment: decisionNote.trim() }),
      });
      toast(decision === 'APPROVE' ? 'Approved' : 'Rejected', `${selected.ref_code} updated.`);
      setSelected(null);
      setDecisionNote('');
      await load(true);
    } catch (err) {
      toast('Action failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await api(`/api/leave/${selected.id}/cancel`, { method: 'POST' });
      toast('Leave cancelled', `${selected.ref_code} has been cancelled.`);
      setSelected(null);
      await load(true);
    } catch (err) {
      toast('Cancel failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRecall = async () => {
    if (!selected) return;
    if (!recallReason.trim()) {
      toast('Reason required', 'Please explain why this approved leave is being recalled or shortened.', 'error');
      return;
    }
    if (recallMode === 'EARLY_RETURN' && !recallEndDate) {
      toast('End date required', 'Select the new earlier end date.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api(`/api/leave/${selected.id}/recall`, {
        method: 'POST',
        body: JSON.stringify({
          mode: recallMode,
          new_end_date: recallMode === 'EARLY_RETURN' ? recallEndDate : undefined,
          reason: recallReason.trim(),
        }),
      });
      toast(
        recallMode === 'CANCEL' ? 'Approved leave recalled' : 'Early return recorded',
        `${selected.ref_code} updated & leave balance restored.`
      );
      setSelected(null);
      setRecallReason('');
      setRecallEndDate('');
      await load(true);
    } catch (err) {
      toast('Recall failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadExtraDoc = async () => {
    if (!selected || !extraDoc) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('attachment', await compressImageIfNeeded(extraDoc));
      await api(`/api/leave/${selected.id}/attachment`, { method: 'POST', body: fd });
      toast('Document uploaded', 'Saved securely and syncing to Google Drive.');
      setExtraDoc(null);
      await load(true);
      setSelected((prev) => (prev ? { ...prev, has_attachment: true, attachment_name: extraDoc.name } : null));
    } catch (err) {
      toast('Upload failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEntitlement = async (row: LeaveEntitlementRow) => {
    const draft = editEnt[row.user_id];
    const annualDays = Number(draft?.annual ?? row.annual_days);
    const carryDays = Number(draft?.carry ?? row.carry_over_days);
    setBusy(true);
    try {
      await api(`/api/leave/entitlements/${row.user_id}`, {
        method: 'PUT',
        body: JSON.stringify({ year: viewDate.year, annual_days: annualDays, carry_over_days: carryDays }),
      });
      toast('Balance updated', `${row.name} set to ${annualDays}d (+${carryDays} carry-over).`);
      await load(true);
    } catch (err) {
      toast('Update failed', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHolidayDate || !newHolidayName.trim()) return;
    setBusy(true);
    try {
      await api('/api/leave/holidays', {
        method: 'POST',
        body: JSON.stringify({ holiday_date: newHolidayDate, name: newHolidayName.trim() }),
      });
      toast('Holiday added', `${newHolidayName.trim()} (${newHolidayDate})`);
      setNewHolidayDate('');
      setNewHolidayName('');
      await load(true);
    } catch (err) {
      toast('Could not add holiday', err instanceof Error ? err.message : undefined, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHoliday = async (id: number) => {
    try {
      await api(`/api/leave/holidays/${id}`, { method: 'DELETE' });
      toast('Holiday removed');
      await load(true);
    } catch (err) {
      toast('Delete failed', err instanceof Error ? err.message : undefined, 'error');
    }
  };

  const balance = data?.balance;
  const pctUsed =
    balance && balance.total_entitled > 0
      ? Math.min(100, Math.round(((balance.used_annual + balance.pending_annual) / balance.total_entitled) * 100))
      : 0;

  return (
    <div className="rounded-[28px] bg-[#ECEEF2]/85 p-3 sm:p-5 space-y-4">
      {/* Top Pill Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-full bg-white px-2.5 py-2 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.12)] ring-1 ring-slate-200/70">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {[
            { id: 'CALENDAR', label: 'Overlap Calendar' },
            { id: 'REQUESTS', label: 'All Requests' },
            { id: 'MINE', label: 'My Leave' },
            ...(canManage ? [{ id: 'MANAGE', label: 'Balances & Holidays' }] : []),
          ].map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as typeof tab)}
                className={cn(
                  'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition',
                  active ? 'bg-[#0F172A] text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('APPROVED');
                setTab('REQUESTS');
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 shadow-xs transition hover:bg-amber-100"
              title="View approved leaves to recall or record an early return"
            >
              <ArrowCounterClockwise size={15} weight="bold" />
              <span className="hidden sm:inline">Recall / Early Return</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              resetCreateForm();
              setCreateOpen(true);
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#064E3B] px-4 text-xs font-semibold text-white shadow-sm hover:bg-[#053d2b]"
            aria-label="Request Leave"
          >
            <Plus size={15} weight="bold" />
            <span className="hidden sm:inline">Request Leave</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-[22px] bg-white p-4 shadow-[0_8px_24px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70">
          <p className="text-[11px] font-semibold text-slate-500">My Annual Balance ({balance?.year ?? viewDate.year})</p>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-[var(--font-display)] text-2xl font-extrabold text-[#064E3B] tabular-nums">
              {balance?.remaining_annual ?? 21}
            </span>
            <span className="text-xs font-medium text-slate-400">
              / {balance?.total_entitled ?? 21} days left
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-[#064E3B] transition-all" style={{ width: `${pctUsed}%` }} />
          </div>
          <p className="mt-1.5 text-[10px] text-slate-400 tabular-nums">
            Used: {balance?.used_annual ?? 0}d · Pending: {balance?.pending_annual ?? 0}d · Sick: {balance?.used_sick ?? 0}d
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('PENDING_ADMIN');
            setTab('REQUESTS');
          }}
          className="rounded-[22px] bg-white p-4 text-left shadow-[0_8px_24px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70 transition hover:ring-amber-300"
        >
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-slate-500">Step 1 · Admin Review</p>
            <Clock size={16} className="text-amber-500" weight="duotone" />
          </div>
          <p className="mt-1 font-[var(--font-display)] text-2xl font-extrabold text-slate-900 tabular-nums">
            {data?.summary.pendingAdmin ?? 0}
          </p>
          <p className="mt-1 text-[10px] text-slate-400">Awaiting Admin Manager</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('PENDING_EXEC');
            setTab('REQUESTS');
          }}
          className="rounded-[22px] bg-white p-4 text-left shadow-[0_8px_24px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70 transition hover:ring-blue-300"
        >
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-slate-500">Step 2 · Exec Approval</p>
            <CheckCircle size={16} className="text-blue-500" weight="duotone" />
          </div>
          <p className="mt-1 font-[var(--font-display)] text-2xl font-extrabold text-slate-900 tabular-nums">
            {data?.summary.pendingExec ?? 0}
          </p>
          <p className="mt-1 text-[10px] text-slate-400">Awaiting Senior Management</p>
        </button>

        <div className="rounded-[22px] bg-white p-4 shadow-[0_8px_24px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-slate-500">On Leave Today</p>
            <UsersThree size={16} className="text-emerald-600" weight="duotone" />
          </div>
          <p className="mt-1 font-[var(--font-display)] text-2xl font-extrabold text-slate-900 tabular-nums">
            {data?.summary.onLeaveToday ?? 0}
          </p>
          <p className="mt-1 text-[10px] text-slate-400">Across all 4 subsidiaries</p>
        </div>
      </div>

      {/* TAB 1: LIVE TEAM OVERLAP CALENDAR */}
      {tab === 'CALENDAR' && (
        <section className="rounded-[24px] bg-white p-5 shadow-[0_10px_30px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-[var(--font-display)] text-xl font-bold text-slate-900">
                Planned Absences
              </h2>
              <p className="text-xs text-slate-500">
                Live team overlap visibility · Weekends & Ghana public holidays excluded from leave deductions.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setViewDate((v) =>
                    v.month === 0 ? { year: v.year - 1, month: 11 } : { year: v.year, month: v.month - 1 }
                  )
                }
                className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50"
                aria-label="Previous month"
              >
                <CaretLeft size={14} weight="bold" />
              </button>
              <span className="min-w-[130px] text-center text-xs font-bold text-slate-900">{monthLabel}</span>
              <button
                type="button"
                onClick={() =>
                  setViewDate((v) =>
                    v.month === 11 ? { year: v.year + 1, month: 0 } : { year: v.year, month: v.month + 1 }
                  )
                }
                className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50"
                aria-label="Next month"
              >
                <CaretRight size={14} weight="bold" />
              </button>
            </div>
          </div>

          {Object.keys(overlapDays).length > 0 && (
            <div className="mt-3 flex items-center gap-2 rounded-2xl bg-amber-50 px-3.5 py-2 text-xs text-amber-900 ring-1 ring-amber-200/70">
              <WarningCircle size={16} weight="fill" className="shrink-0 text-amber-600" />
              <span>
                <strong>{Object.keys(overlapDays).length} day(s)</strong> this month have 2+ team members overlapping on leave.
              </span>
            </div>
          )}

          {/* Horizontal Scrollable Matrix */}
          <div className="mt-4 overflow-x-auto pb-2">
            {loading ? (
              <div className="py-12 text-center text-xs text-slate-400">Loading leave calendar…</div>
            ) : calendarRows.length === 0 ? (
              <div className="rounded-2xl bg-slate-50 p-8 text-center">
                <CalendarBlank size={28} weight="duotone" className="mx-auto text-slate-400" />
                <p className="mt-2 text-sm font-bold text-slate-700">No absences scheduled in {monthLabel}</p>
                <p className="mt-0.5 text-xs text-slate-500">All team members are available this month.</p>
              </div>
            ) : (
              <div className="min-w-[900px]">
                {/* Header Row */}
                <div className="flex items-end border-b border-slate-100 pb-2">
                  <div className="w-[180px] shrink-0 pr-3 text-[11px] font-semibold text-slate-400">
                    Employees
                  </div>
                  <div className="grid flex-1 gap-0.5" style={{ gridTemplateColumns: `repeat(${daysInMonth.length}, minmax(26px, 1fr))` }}>
                    {daysInMonth.map((d) => {
                      const isToday = d.iso === todayIso;
                      const overlapCount = overlapDays[d.iso];
                      return (
                        <button
                          key={d.iso}
                          type="button"
                          onClick={() => {
                            if (d.holiday) {
                              toast(d.holiday, `Ghana Statutory Public Holiday · ${d.iso}`);
                              return;
                            }
                            const own = ownBookedMap.get(d.iso);
                            if (own) {
                              toast('Already booked', `You already booked ${d.iso} (${own.ref_code}).`, 'error');
                              return;
                            }
                            resetCreateForm();
                            setStartDate(d.iso);
                            setEndDate(d.iso);
                            setPickingEnd(true);
                            setPickerDate({ year: viewDate.year, month: viewDate.month });
                            setCreateOpen(true);
                          }}
                          title={
                            d.holiday
                              ? `Ghana Holiday: ${d.holiday}`
                              : overlapCount
                                ? `${overlapCount} people off`
                                : `Click to request leave starting ${d.iso}`
                          }
                          className={cn(
                            'flex flex-col items-center rounded-lg py-1 text-[9px] font-semibold transition hover:ring-1 hover:ring-[#064E3B]/40',
                            isToday
                              ? 'bg-[#064E3B] text-white'
                              : d.holiday
                                ? 'bg-amber-100 text-amber-900'
                                : d.isWeekend
                                  ? 'bg-slate-100 text-slate-400'
                                  : 'text-slate-600'
                          )}
                        >
                          <span>{d.weekday[0]}</span>
                          <span className="text-[10px] font-bold tabular-nums">{d.dayNum}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Employee Rows */}
                <div className="divide-y divide-slate-100">
                  {calendarRows.map((row) => (
                    <div key={row.userId} className="flex items-center py-2">
                      <div className="flex w-[180px] shrink-0 items-center gap-2.5 pr-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10px] font-bold text-white">
                          {getInitials(row.name)}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-slate-900">{row.name}</p>
                          <p className="truncate text-[10px] text-slate-400">
                            {row.entity} · {row.title}
                          </p>
                        </div>
                      </div>

                      <div
                        className="relative grid h-9 flex-1 gap-0.5"
                        style={{ gridTemplateColumns: `repeat(${daysInMonth.length}, minmax(26px, 1fr))` }}
                      >
                        {daysInMonth.map((d) => (
                          <div
                            key={d.iso}
                            className={cn(
                              'rounded-md',
                              d.holiday
                                ? 'bg-amber-50/90'
                                : d.isWeekend
                                  ? 'bg-[repeating-linear-gradient(135deg,#f1f5f9,#f1f5f9_4px,#e2e8f0_4px,#e2e8f0_8px)]'
                                  : overlapDays[d.iso]
                                    ? 'bg-amber-50/40'
                                    : 'bg-slate-50/60'
                            )}
                          />
                        ))}

                        {/* Overlay Leave Bars */}
                        {row.leaves.map((lv) => {
                          const startIdx = daysInMonth.findIndex((d) => d.iso >= lv.start_date);
                          const endIdx =
                            lv.end_date >= monthEndIso
                              ? daysInMonth.length - 1
                              : daysInMonth.findIndex((d) => d.iso === lv.end_date);
                          const s = startIdx < 0 ? 0 : startIdx;
                          const e = endIdx < 0 ? daysInMonth.length - 1 : endIdx;
                          if (e < s) return null;
                          const leftPct = (s / daysInMonth.length) * 100;
                          const widthPct = ((e - s + 1) / daysInMonth.length) * 100;
                          const meta = LEAVE_TYPE_META[lv.leave_type];
                          const isPending = lv.status !== 'APPROVED';

                          return (
                            <button
                              key={lv.id}
                              type="button"
                              onClick={() => {
                                setDecisionNote('');
                                setSelected(lv);
                              }}
                              title={`${lv.employee_name} · ${meta.label} (${lv.start_date} → ${lv.end_date})`}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                              className={cn(
                                'absolute top-1 bottom-1 flex items-center justify-between gap-1 overflow-hidden rounded-lg px-2 text-[10px] font-bold shadow-xs transition hover:brightness-95',
                                meta.barBg,
                                meta.barText,
                                isPending && 'opacity-75 ring-2 ring-white/80'
                              )}
                            >
                              <span className="truncate">{meta.short}</span>
                              {widthPct > 10 && (
                                <span className="shrink-0 rounded-full bg-white/90 px-1.5 py-0.5 text-[9px] font-bold text-slate-800">
                                  {lv.status === 'APPROVED' ? 'Approved' : 'Pending'}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Legend */}
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-[10px] font-semibold text-slate-500">
            {(['ANNUAL', 'SICK', 'CASUAL', 'MATERNITY_PATERNITY', 'STUDY', 'BEREAVEMENT', 'UNPAID'] as LeaveType[]).map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <span className={cn('h-2.5 w-2.5 rounded-full', LEAVE_TYPE_META[t].barBg)} />
                {LEAVE_TYPE_META[t].short}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-200" /> Ghana Holiday
            </span>
          </div>

          {/* Interactive Ghana Statutory Public Holidays Strip */}
          {(data?.holidays ?? []).filter((h) => h.year === viewDate.year).length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Ghana Statutory Public Holidays ({viewDate.year}) — click to jump to month
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {(data?.holidays ?? [])
                  .filter((h) => h.year === viewDate.year)
                  .map((h) => {
                    const monthIdx = Number(h.holiday_date.slice(5, 7)) - 1;
                    const isActiveMonth = monthIdx === viewDate.month;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => setViewDate({ year: h.year, month: monthIdx })}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold transition',
                          isActiveMonth
                            ? 'bg-amber-200 text-amber-950 ring-1 ring-amber-400'
                            : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                        )}
                      >
                        <span className="font-[var(--font-mono)] text-[10px] opacity-80">
                          {h.holiday_date.slice(5)}
                        </span>
                        <span>{h.name}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2 & 3: ALL REQUESTS / MY LEAVE */}
      {(tab === 'REQUESTS' || tab === 'MINE') && (
        <section className="rounded-[24px] bg-white p-5 shadow-[0_10px_30px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-[var(--font-display)] text-lg font-bold text-slate-900">
              {tab === 'MINE' ? 'My Leave Requests' : 'Leave Requests'}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING_ADMIN">Admin Review</option>
                <option value="PENDING_EXEC">Exec Approval</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
              >
                <option value="ALL">All Types</option>
                {(Object.keys(LEAVE_TYPE_META) as LeaveType[]).map((t) => (
                  <option key={t} value={t}>
                    {LEAVE_TYPE_META[t].label}
                  </option>
                ))}
              </select>
              <select
                value={entitySel}
                onChange={(e) => setEntitySel(e.target.value)}
                className="min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-semibold text-slate-700 outline-none focus:border-[#064E3B]"
              >
                <option value="ALL">All Entities</option>
                {(['VCH', 'SCL', 'VNR', 'ALP'] as EntityCode[]).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              {(statusFilter !== 'ALL' || typeFilter !== 'ALL' || entitySel !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('ALL');
                    setTypeFilter('ALL');
                    setEntitySel('ALL');
                  }}
                  className="text-[11px] font-semibold text-[#064E3B] hover:underline px-1.5"
                >
                  Reset
                </button>
              )}
              {canExport && tab === 'REQUESTS' && (
                <a
                  href={`/api/leave/export.csv?kind=requests&year=${viewDate.year}&entity=${entitySel}`}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <DownloadSimple size={13} /> CSV
                </a>
              )}
            </div>
          </div>

          {canManage && tab === 'REQUESTS' && statusFilter === 'APPROVED' && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
              <div className="flex items-center gap-2">
                <ArrowCounterClockwise size={16} weight="bold" className="shrink-0 text-amber-700" />
                <span>
                  <strong>Admin Recall &amp; Early Return:</strong> Click any Approved leave below to cancel it or shorten its end date and restore unused days.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100"
              >
                Show all statuses
              </button>
            </div>
          )}

          <div className="mt-4 divide-y divide-slate-100">
            {filteredRequests.length === 0 ? (
              <div className="rounded-2xl bg-slate-50 p-8 text-center text-xs text-slate-500">
                No leave requests match the current filter.
              </div>
            ) : (
              filteredRequests.map((item) => {
                const tMeta = LEAVE_TYPE_META[item.leave_type];
                const sMeta = STATUS_META[item.status];
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setDecisionNote('');
                      setSelected(item);
                    }}
                    className="flex w-full flex-wrap items-center justify-between gap-3 py-3 text-left transition hover:bg-slate-50/70 rounded-xl px-2"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white">
                        {getInitials(item.employee_name)}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {item.employee_name}{' '}
                          <span className="font-[var(--font-mono)] text-[10px] font-medium text-slate-400">
                            {item.ref_code}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500">
                          {item.entity_code} · {item.start_date} → {item.end_date} ({item.working_days}d)
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn('rounded-full px-2.5 py-0.5 text-[10px] font-bold', tMeta.badgeBg, tMeta.badgeText)}>
                        {tMeta.short}
                      </span>
                      <span className={cn('rounded-full px-2.5 py-0.5 text-[10px] font-bold', sMeta.className)}>
                        {sMeta.label}
                      </span>
                      {canManage && item.status === 'APPROVED' && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-900">
                          <ArrowCounterClockwise size={11} weight="bold" /> Recall / Early Return
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* TAB 4: ADMIN BALANCES & GHANA HOLIDAYS */}
      {tab === 'MANAGE' && canManage && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-[24px] bg-white p-5 shadow-[0_10px_30px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-[var(--font-display)] text-lg font-bold text-slate-900">
                  Employee Entitlements ({viewDate.year})
                </h2>
                <p className="text-xs text-slate-500">Default is 21 working days/yr. Override individual allowances or carry-over below.</p>
              </div>
              {canExport && (
                <a
                  href={`/api/leave/export.csv?kind=balances&year=${viewDate.year}`}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <DownloadSimple size={14} /> Payroll CSV
                </a>
              )}
            </div>
            <div className="mt-4 divide-y divide-slate-100">
              {(data?.entitlements ?? []).map((row) => {
                const draft = editEnt[row.user_id];
                return (
                  <div key={row.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-slate-900">{row.name}</p>
                      <p className="text-[10px] text-slate-400">
                        Used {row.used_annual}d · Remaining {row.remaining_annual}d
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <label className="text-[10px] text-slate-400">Base</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={draft?.annual ?? String(row.annual_days)}
                        onChange={(e) =>
                          setEditEnt((p) => ({
                            ...p,
                            [row.user_id]: { annual: e.target.value, carry: p[row.user_id]?.carry ?? String(row.carry_over_days) },
                          }))
                        }
                        className="w-14 rounded-lg border border-slate-200 px-2 py-1 text-xs tabular-nums"
                      />
                      <label className="text-[10px] text-slate-400">Carry</label>
                      <input
                        type="number"
                        step="0.5"
                        value={draft?.carry ?? String(row.carry_over_days)}
                        onChange={(e) =>
                          setEditEnt((p) => ({
                            ...p,
                            [row.user_id]: { annual: p[row.user_id]?.annual ?? String(row.annual_days), carry: e.target.value },
                          }))
                        }
                        className="w-14 rounded-lg border border-slate-200 px-2 py-1 text-xs tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveEntitlement(row)}
                        className="rounded-lg bg-[#064E3B] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#053d2b]"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-[24px] bg-white p-5 shadow-[0_10px_30px_-16px_rgba(15,23,42,0.14)] ring-1 ring-slate-200/70">
            <h2 className="font-[var(--font-display)] text-lg font-bold text-slate-900">
              Ghana Public Holidays
            </h2>
            <p className="text-xs text-slate-500">These dates are automatically excluded from working-day deductions.</p>

            <form onSubmit={handleAddHoliday} className="mt-3 flex flex-wrap gap-2">
              <input
                type="date"
                required
                value={newHolidayDate}
                onChange={(e) => setNewHolidayDate(e.target.value)}
                className="min-h-[36px] rounded-xl border border-slate-200 px-2.5 text-xs"
              />
              <input
                type="text"
                required
                placeholder="Holiday name…"
                value={newHolidayName}
                onChange={(e) => setNewHolidayName(e.target.value)}
                className="min-h-[36px] flex-1 rounded-xl border border-slate-200 px-3 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[36px] rounded-xl bg-[#064E3B] px-3.5 text-xs font-semibold text-white hover:bg-[#053d2b]"
              >
                Add
              </button>
            </form>

            <div className="mt-4 max-h-[360px] divide-y divide-slate-100 overflow-y-auto">
              {(data?.holidays ?? []).map((h) => (
                <div key={h.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <p className="font-semibold text-slate-800">{h.name}</p>
                    <p className="font-[var(--font-mono)] text-[10px] text-slate-400">{h.holiday_date}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteHoliday(h.id)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Remove holiday"
                  >
                    <Trash size={14} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* CREATE LEAVE REQUEST SHEET */}
      <ResponsiveSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Request Leave"
        subtitle="Step 1: Admin Manager review → Step 2: Senior Management approval"
      >
        <form onSubmit={handleSubmitLeave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700">
              Subsidiary
              <select
                value={formEntityId}
                onChange={(e) => {
                  setFormEntityId(Number(e.target.value));
                  setStartDate('');
                  setEndDate('');
                }}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-[#064E3B]"
              >
                {entities.map((en) => (
                  <option key={en.id} value={en.id}>
                    {en.code} — {en.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-slate-700">
              Leave Type
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-[#064E3B]"
              >
                {(Object.keys(LEAVE_TYPE_META) as LeaveType[]).map((t) => (
                  <option key={t} value={t}>
                    {LEAVE_TYPE_META[t].label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Interactive Subsidiary-Aware Leave Date Picker */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-800">
                Select Dates{' '}
                <span className="font-normal text-slate-500">
                  ({startDate ? `${startDate}${endDate ? ` → ${endDate}` : ' (pick end date)'}` : 'click start date'})
                </span>
              </p>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setPickerDate((v) =>
                      v.month === 0 ? { year: v.year - 1, month: 11 } : { year: v.year, month: v.month - 1 }
                    )
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  aria-label="Previous picker month"
                >
                  <CaretLeft size={12} weight="bold" />
                </button>
                <span className="min-w-[105px] text-center text-[11px] font-bold text-slate-800">
                  {pickerMonthLabel}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPickerDate((v) =>
                      v.month === 11 ? { year: v.year + 1, month: 0 } : { year: v.year, month: v.month + 1 }
                    )
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  aria-label="Next picker month"
                >
                  <CaretRight size={12} weight="bold" />
                </button>
              </div>
            </div>

            <div className="mt-2.5 grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-400">
              {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((wd) => (
                <div key={wd}>{wd}</div>
              ))}
            </div>
            <div className="mt-1 grid grid-cols-7 gap-1">
              {pickerDays.map((cell, idx) => {
                if (cell.empty) return <div key={`e-${idx}`} />;
                const isOwnBooked = Boolean(cell.ownBooked);
                const isBlocked = cell.blocked.length > 0;
                const isSelectedStart = startDate === cell.iso;
                const isSelectedEnd = endDate === cell.iso;
                const inRange =
                  Boolean(startDate && endDate) && cell.iso >= startDate && cell.iso <= endDate;
                const disabledForPlanned = isOwnBooked || (isBlocked && !isUnavoidable);
                const titleParts: string[] = [cell.iso];
                if (cell.holiday) titleParts.push(`Ghana Holiday: ${cell.holiday}`);
                if (cell.ownBooked) titleParts.push(`Already booked by you (${cell.ownBooked.ref_code})`);
                if (isBlocked) titleParts.push(`Booked: ${cell.blocked.map((b) => b.employee_name).join(', ')}`);

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    title={titleParts.join(' · ')}
                    onClick={() => handlePickerDayClick(cell.iso, isOwnBooked, isBlocked)}
                    className={cn(
                      'relative flex h-9 flex-col items-center justify-center rounded-lg text-[11px] font-bold transition tabular-nums',
                      isSelectedStart || isSelectedEnd
                        ? 'bg-[#064E3B] text-white shadow-xs'
                        : inRange
                          ? 'bg-emerald-100 text-emerald-950'
                          : isOwnBooked
                            ? 'cursor-not-allowed bg-[repeating-linear-gradient(135deg,#e2e8f0,#e2e8f0_4px,#cbd5e1_4px,#cbd5e1_8px)] text-slate-600'
                            : disabledForPlanned
                              ? 'cursor-not-allowed bg-[repeating-linear-gradient(135deg,#fee2e2,#fee2e2_4px,#fecaca_4px,#fecaca_8px)] text-rose-700'
                              : isBlocked && isUnavoidable
                                ? 'bg-amber-100 text-amber-900 ring-1 ring-amber-300'
                                : cell.holiday
                                  ? 'bg-amber-100/90 text-amber-900'
                                  : cell.isWeekend
                                    ? 'bg-slate-200/60 text-slate-400'
                                    : 'bg-white text-slate-700 hover:bg-emerald-50'
                    )}
                  >
                    <span>{cell.dayNum}</span>
                    {cell.holiday && <span className="h-1 w-1 rounded-full bg-amber-600" />}
                    {!cell.holiday && (isOwnBooked || isBlocked) && (
                      <span className={cn('h-1 w-1 rounded-full', isOwnBooked ? 'bg-slate-700' : 'bg-rose-600')} />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[10px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" /> Your booked dates
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-rose-200" /> Colleague booked
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-200" /> Ghana Holiday
              </span>
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  className="ml-auto font-semibold text-[#064E3B] hover:underline"
                >
                  Clear dates
                </button>
              )}
            </div>
          </div>

          {startDate && (
            <div className="space-y-2.5">
              {/* Half-Day selector when booking a single day */}
              {(!endDate || startDate === endDate) && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                  <span className="text-xs font-semibold text-slate-700">Duration</span>
                  <div className="flex items-center rounded-full bg-slate-100 p-0.5 text-[11px] font-semibold">
                    {(
                      [
                        { id: 'FULL', label: 'Full Day (1d)' },
                        { id: 'HALF_AM', label: 'Morning (0.5d)' },
                        { id: 'HALF_PM', label: 'Afternoon (0.5d)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDayPart(opt.id)}
                        className={cn(
                          'rounded-full px-2.5 py-1 transition',
                          dayPart === opt.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 ring-1 ring-slate-200">
                <strong>{liveWorkingDays} working day(s)</strong>{' '}
                <span className="text-slate-500">(weekends & Ghana holidays excluded)</span>
                {leaveType === 'ANNUAL' && balance && liveWorkingDays > balance.remaining_annual && (
                  <p className="mt-1 font-semibold text-rose-600">
                    Exceeds your remaining balance of {balance.remaining_annual} day(s).
                  </p>
                )}
                {rangeConflicts.length > 0 && isUnavoidable && (
                  <p className="mt-1 font-semibold text-amber-800">
                    Overlap warning: {rangeConflicts.map((c) => `${c.employee_name} (${c.ref_code})`).join(', ')} is also scheduled off. Allowed for urgent/unavoidable leave — Admin & Senior Management will be notified.
                  </p>
                )}
              </div>
            </div>
          )}

          <label className="block text-xs font-semibold text-slate-700">
            Reason
            <textarea
              required
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Briefly state the reason for your leave…"
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs outline-none focus:border-[#064E3B]"
            />
          </label>

          <label className="block text-xs font-semibold text-slate-700">
            Handover / Cover Person <span className="font-normal text-slate-400">(optional, notified on approval)</span>
            <select
              value={handoverUserId}
              onChange={(e) => setHandoverUserId(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs outline-none focus:border-[#064E3B]"
            >
              <option value="">No cover assigned</option>
              {(data?.users ?? [])
                .filter((u) => u.id !== user?.id)
                .map((u) => (
                  <option key={u.id} value={String(u.id)}>
                    {u.name} {u.job_title ? `— ${u.job_title}` : ''}
                  </option>
                ))}
            </select>
          </label>

          {handoverUserId && (
            <label className="block text-xs font-semibold text-slate-700">
              Handover Notes
              <textarea
                rows={2}
                value={handoverNotes}
                onChange={(e) => setHandoverNotes(e.target.value)}
                placeholder="Key tasks or contacts for your cover…"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs outline-none focus:border-[#064E3B]"
              />
            </label>
          )}

          <label className="block text-xs font-semibold text-slate-700">
            Supporting Document / Medical Note{' '}
            {needsSickNote ? (
              <span className="text-rose-600">* Required (Sick &gt; 2 days)</span>
            ) : (
              <span className="font-normal text-slate-400">(optional · auto-synced to Google Drive)</span>
            )}
            <input
              type="file"
              accept=".pdf,image/*"
              required={needsSickNote}
              onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
              className="mt-1.5 block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-200 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-800 hover:file:bg-slate-300"
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] w-full rounded-xl bg-[#064E3B] text-sm font-bold text-white shadow-sm hover:bg-[#053d2b] disabled:opacity-60"
          >
            {busy ? 'Submitting…' : 'Submit Leave Request'}
          </button>
        </form>
      </ResponsiveSheet>

      {/* DETAIL / APPROVAL SHEET */}
      <ResponsiveSheet
        open={Boolean(selected)}
        onOpenChange={(v) => !v && setSelected(null)}
        title={selected ? `${selected.ref_code} · ${selected.employee_name}` : 'Leave Request'}
        subtitle={
          selected
            ? `${LEAVE_TYPE_META[selected.leave_type].label} · ${selected.start_date} → ${selected.end_date} (${selected.working_days}d)`
            : ''
        }
      >
        {selected && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('rounded-full px-3 py-1 text-[11px] font-bold', STATUS_META[selected.status].className)}>
                {STATUS_META[selected.status].label}
              </span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700">
                {selected.entity_code}
              </span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-600">
                Submitted {formatShortDate(selected.created_at)}
              </span>
            </div>

            <div className="rounded-2xl bg-slate-50 p-4 text-xs text-slate-700 space-y-2">
              <p>
                <strong>Reason:</strong> {selected.reason}
              </p>
              {selected.handover_name && (
                <p>
                  <strong>Handover Cover:</strong> {selected.handover_name}
                  {selected.handover_notes ? ` — ${selected.handover_notes}` : ''}
                </p>
              )}
              {selected.admin_approver_name && (
                <p>
                  <strong>Step 1 (Admin):</strong> {selected.admin_approver_name}
                  {selected.admin_comment ? ` — "${selected.admin_comment}"` : ''}
                </p>
              )}
              {selected.exec_approver_name && (
                <p>
                  <strong>Step 2 (Exec):</strong> {selected.exec_approver_name}
                  {selected.exec_comment ? ` — "${selected.exec_comment}"` : ''}
                </p>
              )}
              {selected.day_part && selected.day_part !== 'FULL' && (
                <p>
                  <strong>Half-Day Slot:</strong> {selected.day_part === 'HALF_AM' ? 'Morning (0.5d)' : 'Afternoon (0.5d)'}
                </p>
              )}
              {selected.recall_reason && (
                <p className="text-amber-800">
                  <strong>Admin Recall / Update:</strong> {selected.recall_reason}
                </p>
              )}
            </div>

            {/* Official Approval Slip PDF & Google Calendar (for APPROVED requests) */}
            {selected.status === 'APPROVED' && (
              <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
                <p className="text-xs font-bold text-emerald-950">Official Approval & Calendar</p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/leave/${selected.id}/approval-pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#064E3B] px-3.5 text-xs font-semibold text-white hover:bg-[#053d2b]"
                  >
                    <FilePdf size={15} weight="fill" /> View Approval Slip PDF
                  </a>
                  {selected.approval_pdf_drive_url && (
                    <a
                      href={selected.approval_pdf_drive_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-[#064E3B] ring-1 ring-emerald-200 hover:bg-emerald-50"
                    >
                      <ArrowSquareOut size={14} /> PDF on Google Drive
                    </a>
                  )}
                  <a
                    href={selected.gcal_event_url || buildGoogleCalendarTemplateUrl(selected)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                  >
                    <CalendarBlank size={14} /> {selected.gcal_event_url ? 'View on Google Calendar' : 'Add to Google Calendar'}
                  </a>
                </div>
              </div>
            )}

            {/* Supporting Document & Google Drive */}
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-800">Supporting Document</p>
              <div className="flex flex-wrap items-center gap-2">
                {selected.has_attachment && (
                  <a
                    href={`/api/leave/${selected.id}/attachment`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <ArrowSquareOut size={14} /> View Document
                  </a>
                )}
                {selected.drive_file_url && (
                  <a
                    href={selected.drive_file_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-50 px-3.5 text-xs font-semibold text-[#064E3B] ring-1 ring-emerald-200 hover:bg-emerald-100"
                  >
                    <ArrowSquareOut size={14} /> Open in Google Drive
                  </a>
                )}
                {!selected.has_attachment && (
                  <span className="text-xs text-slate-400">No document attached yet.</span>
                )}
              </div>

              {(selected.user_id === user?.id || canManage) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="file"
                    accept=".pdf,image/*"
                    onChange={(e) => setExtraDoc(e.target.files?.[0] ?? null)}
                    className="text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-2.5 file:py-1 file:text-xs file:font-semibold"
                  />
                  {extraDoc && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleUploadExtraDoc()}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#064E3B] px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <FileArrowUp size={14} /> Upload & Sync
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Step 1: Strict ADMIN Action */}
            {selected.status === 'PENDING_ADMIN' && isAdmin && (
              <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
                <p className="text-xs font-bold text-amber-900">Step 1 — Admin Manager Review</p>
                <textarea
                  rows={2}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder="Optional comment for approval, required reason for rejection…"
                  className="w-full rounded-xl border border-amber-200 bg-white p-2.5 text-xs outline-none focus:border-[#064E3B]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecision('admin', 'APPROVE')}
                    className="flex-1 min-h-[40px] rounded-xl bg-[#064E3B] text-xs font-bold text-white hover:bg-[#053d2b]"
                  >
                    Approve & Forward to Exec
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecision('admin', 'REJECT')}
                    className="min-h-[40px] rounded-xl bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700"
                  >
                    Reject
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Strict SENIOR_MGMT Action */}
            {selected.status === 'PENDING_EXEC' && isExec && (
              <div className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50/60 p-4">
                <p className="text-xs font-bold text-blue-900">Step 2 — Final Executive Approval</p>
                <textarea
                  rows={2}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder="Optional comment for approval, required reason for rejection…"
                  className="w-full rounded-xl border border-blue-200 bg-white p-2.5 text-xs outline-none focus:border-[#064E3B]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecision('exec', 'APPROVE')}
                    className="flex-1 min-h-[40px] rounded-xl bg-[#064E3B] text-xs font-bold text-white hover:bg-[#053d2b]"
                  >
                    Final Approve Leave
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecision('exec', 'REJECT')}
                    className="min-h-[40px] rounded-xl bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700"
                  >
                    Reject
                  </button>
                </div>
              </div>
            )}

            {/* Admin Recall / Early Return for APPROVED Leave */}
            {selected.status === 'APPROVED' && canManage && (
              <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-amber-950">Admin Override — Recall or Early Return</p>
                  <div className="flex rounded-full bg-white p-0.5 text-[10px] font-semibold ring-1 ring-amber-200">
                    <button
                      type="button"
                      onClick={() => setRecallMode('CANCEL')}
                      className={cn(
                        'rounded-full px-2.5 py-0.5',
                        recallMode === 'CANCEL' ? 'bg-rose-600 text-white' : 'text-slate-600'
                      )}
                    >
                      Full Cancel
                    </button>
                    {selected.start_date < selected.end_date && (
                      <button
                        type="button"
                        onClick={() => setRecallMode('EARLY_RETURN')}
                        className={cn(
                          'rounded-full px-2.5 py-0.5',
                          recallMode === 'EARLY_RETURN' ? 'bg-amber-600 text-white' : 'text-slate-600'
                        )}
                      >
                        Early Return
                      </button>
                    )}
                  </div>
                </div>
                {recallMode === 'EARLY_RETURN' && (
                  <label className="block text-xs font-semibold text-amber-900">
                    New Last Day of Leave (before {selected.end_date})
                    <input
                      type="date"
                      min={selected.start_date}
                      max={selected.end_date}
                      value={recallEndDate}
                      onChange={(e) => setRecallEndDate(e.target.value)}
                      className="mt-1 min-h-[38px] w-full rounded-xl border border-amber-200 bg-white px-3 text-xs"
                    />
                  </label>
                )}
                <textarea
                  rows={2}
                  value={recallReason}
                  onChange={(e) => setRecallReason(e.target.value)}
                  placeholder="Required reason (e.g. Recalled early for site mobilization; unused days restored)…"
                  className="w-full rounded-xl border border-amber-200 bg-white p-2.5 text-xs outline-none focus:border-[#064E3B]"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRecall()}
                  className="min-h-[38px] w-full rounded-xl bg-amber-700 text-xs font-bold text-white hover:bg-amber-800"
                >
                  {recallMode === 'CANCEL'
                    ? 'Recall & Restore Full Balance'
                    : 'Confirm Early Return & Restore Unused Days'}
                </button>
              </div>
            )}

            {/* Requester Cancel */}
            {selected.user_id === user?.id && ['PENDING_ADMIN', 'PENDING_EXEC'].includes(selected.status) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancel()}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 hover:bg-rose-100"
              >
                <XCircle size={15} /> Cancel Request
              </button>
            )}
          </div>
        )}
      </ResponsiveSheet>
    </div>
  );
}
