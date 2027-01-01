/**
 * Business-hours SLA calculator (Mon–Fri, 08:00–18:00 GMT — Ghana time, UTC+0).
 */

export const WORK_START_HOUR = 8;
export const WORK_END_HOUR = 18;

export type SlaPriority = 'STANDARD' | 'URGENT' | 'SCHEDULED';

export function isWorkingDay(date: Date): boolean {
  const day = date.getUTCDay();
  return day !== 0 && day !== 6;
}

export function isWithinBusinessHours(date: Date = new Date()): boolean {
  if (!isWorkingDay(date)) return false;
  const h = date.getUTCHours();
  return h >= WORK_START_HOUR && h < WORK_END_HOUR;
}

/**
 * Adds N working hours (Mon–Fri 08:00–18:00 GMT) to a starting UTC Date.
 */
export function addBusinessHours(start: Date, hoursToAdd: number): Date {
  const d = new Date(start.getTime());
  let remainingMs = Math.max(0, hoursToAdd) * 3_600_000;

  while (remainingMs > 0) {
    // Advance to next working day 08:00 if on weekend or after hours
    if (!isWorkingDay(d) || d.getUTCHours() >= WORK_END_HOUR) {
      d.setUTCDate(d.getUTCDate() + 1);
      d.setUTCHours(WORK_START_HOUR, 0, 0, 0);
      continue;
    }
    if (d.getUTCHours() < WORK_START_HOUR) {
      d.setUTCHours(WORK_START_HOUR, 0, 0, 0);
    }

    const endOfDay = new Date(d.getTime());
    endOfDay.setUTCHours(WORK_END_HOUR, 0, 0, 0);
    const availableTodayMs = endOfDay.getTime() - d.getTime();

    if (remainingMs <= availableTodayMs) {
      d.setTime(d.getTime() + remainingMs);
      remainingMs = 0;
    } else {
      remainingMs -= availableTodayMs;
      d.setUTCDate(d.getUTCDate() + 1);
      d.setUTCHours(WORK_START_HOUR, 0, 0, 0);
    }
  }
  return d;
}

/**
 * Computes SQL DATETIME (UTC) for stage_due_at based on priority.
 * - URGENT: 4 working hours
 * - STANDARD: 24 working hours (2.4 business days)
 * - SCHEDULED: 17:00 GMT on due_date if in the future, else 24 working hours
 */
export function computeStageDueAt(
  priority: string,
  dueDate?: string | null,
  from: Date = new Date()
): Date {
  if (priority === 'URGENT') return addBusinessHours(from, 4);
  if (priority === 'SCHEDULED' && dueDate) {
    const parsed = new Date(`${dueDate}T17:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > from.getTime()) {
      return parsed;
    }
  }
  return addBusinessHours(from, 24);
}

export function toSqlDateTime(d: Date): string {
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

export function formatUtcDateTime(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d.replace(' ', 'T') + 'Z') : d;
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'UTC',
  }) + ' GMT';
}
