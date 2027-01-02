import type mysql from 'mysql2/promise';
import { getPool } from '../db/pool.js';

export type LeaveType =
  | 'ANNUAL'
  | 'SICK'
  | 'CASUAL'
  | 'BEREAVEMENT'
  | 'MATERNITY_PATERNITY'
  | 'STUDY'
  | 'UNPAID';

export const LEAVE_TYPES: LeaveType[] = [
  'ANNUAL',
  'SICK',
  'CASUAL',
  'BEREAVEMENT',
  'MATERNITY_PATERNITY',
  'STUDY',
  'UNPAID',
];

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  ANNUAL: 'Annual Leave',
  SICK: 'Sick Leave',
  CASUAL: 'Casual / Emergency',
  BEREAVEMENT: 'Bereavement Leave',
  MATERNITY_PATERNITY: 'Maternity / Paternity',
  STUDY: 'Study Leave',
  UNPAID: 'Unpaid Leave',
};

export const DEFAULT_ANNUAL_DAYS = 21;

export function toDateOnlyString(val: unknown): string {
  if (!val) return '';
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).slice(0, 10);
}

/**
 * Loads a Set of YYYY-MM-DD holiday strings overlapping the given date range.
 */
export async function getHolidaySet(startDate: string, endDate: string): Promise<Set<string>> {
  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT holiday_date FROM public_holidays WHERE holiday_date BETWEEN ? AND ?`,
    [startDate, endDate]
  );
  return new Set(rows.map((r) => toDateOnlyString(r.holiday_date)));
}

/**
 * Counts working days (Mon–Fri) between startDate and endDate inclusive,
 * excluding any Ghana statutory public holidays in holidaySet.
 */
export function calculateWorkingDays(
  startDate: string,
  endDate: string,
  holidaySet: Set<string>
): number {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return 0;
  }

  let count = 0;
  const cur = new Date(start.getTime());
  let guard = 0;
  while (cur <= end && guard < 400) {
    const day = cur.getUTCDay();
    const iso = cur.toISOString().slice(0, 10);
    if (day !== 0 && day !== 6 && !holidaySet.has(iso)) {
      count += 1;
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard += 1;
  }
  return count;
}

export interface UserLeaveBalance {
  year: number;
  annual_days: number;
  carry_over_days: number;
  total_entitled: number;
  used_annual: number;
  pending_annual: number;
  remaining_annual: number;
  used_sick: number;
  used_other: number;
}

export async function getUserLeaveBalance(
  userId: number,
  year: number = new Date().getUTCFullYear()
): Promise<UserLeaveBalance> {
  const pool = getPool();
  const [entRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT annual_days, carry_over_days FROM leave_entitlements WHERE user_id = ? AND year = ?`,
    [userId, year]
  );
  const annualDays = entRows[0] ? Number(entRows[0].annual_days) : DEFAULT_ANNUAL_DAYS;
  const carryOverDays = entRows[0] ? Number(entRows[0].carry_over_days) : 0;

  const [usageRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT leave_type, status, SUM(working_days) AS days
     FROM leave_requests
     WHERE user_id = ? AND YEAR(start_date) = ? AND status IN ('APPROVED', 'PENDING_ADMIN', 'PENDING_EXEC')
     GROUP BY leave_type, status`,
    [userId, year]
  );

  let usedAnnual = 0;
  let pendingAnnual = 0;
  let usedSick = 0;
  let usedOther = 0;

  for (const r of usageRows) {
    const type = String(r.leave_type);
    const status = String(r.status);
    const days = Number(r.days || 0);
    if (type === 'ANNUAL') {
      if (status === 'APPROVED') usedAnnual += days;
      else pendingAnnual += days;
    } else if (type === 'SICK' && status === 'APPROVED') {
      usedSick += days;
    } else if (status === 'APPROVED') {
      usedOther += days;
    }
  }

  const totalEntitled = annualDays + carryOverDays;
  return {
    year,
    annual_days: annualDays,
    carry_over_days: carryOverDays,
    total_entitled: totalEntitled,
    used_annual: usedAnnual,
    pending_annual: pendingAnnual,
    remaining_annual: Math.max(0, totalEntitled - usedAnnual - pendingAnnual),
    used_sick: usedSick,
    used_other: usedOther,
  };
}
