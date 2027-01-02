import { JWT } from 'google-auth-library';
import type mysql from 'mysql2/promise';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';
import { LEAVE_TYPE_LABELS, type LeaveType, toDateOnlyString } from './leave.js';

let calJwtClient: JWT | null = null;

async function getCalendarToken(): Promise<string> {
  if (!calJwtClient) {
    calJwtClient = new JWT({
      email: config.drive.serviceAccountEmail,
      key: config.drive.serviceAccountPrivateKey,
      scopes: ['https://www.googleapis.com/auth/calendar.events'],
    });
  }
  const resp = await calJwtClient.getAccessToken();
  if (!resp?.token) throw new Error('Could not obtain Google Calendar access token.');
  return resp.token;
}

function addDaysIso(iso: string, days: number): string {
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Creates or updates an all-day event on the shared Vulcan Google Calendar
 * (requires GOOGLE_CALENDAR_ID + service account shared with "Make changes to events").
 */
export async function syncLeaveToGoogleCalendar(leaveId: number): Promise<void> {
  if (!config.isCalendarConfigured()) return;
  try {
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT lr.*, u.name AS employee_name, e.code AS entity_code, hu.name AS handover_name
       FROM leave_requests lr
       JOIN users u ON u.id = lr.user_id
       JOIN entities e ON e.id = lr.entity_id
       LEFT JOIN users hu ON hu.id = lr.handover_user_id
       WHERE lr.id = ? AND lr.status = 'APPROVED'`,
      [leaveId]
    );
    const lr = rows[0];
    if (!lr) return;

    const token = await getCalendarToken();
    const calId = encodeURIComponent(config.calendar.calendarId);
    const startIso = toDateOnlyString(lr.start_date);
    const endExclusiveIso = addDaysIso(toDateOnlyString(lr.end_date), 1);
    const typeLabel = LEAVE_TYPE_LABELS[String(lr.leave_type) as LeaveType] ?? String(lr.leave_type);
    const partSuffix =
      lr.day_part === 'HALF_AM' ? ' (Half Day AM)' : lr.day_part === 'HALF_PM' ? ' (Half Day PM)' : '';

    const payload = {
      summary: `[${lr.entity_code}] ${lr.employee_name} — ${typeLabel}${partSuffix}`,
      description: [
        `Reference: ${lr.ref_code}`,
        `Working Days: ${lr.working_days}`,
        lr.handover_name ? `Handover Cover: ${lr.handover_name}` : '',
        `Portal: ${config.appUrl}/leave`,
      ]
        .filter(Boolean)
        .join('\n'),
      start: { date: startIso },
      end: { date: endExclusiveIso },
      transparency: 'transparent',
    };

    const existingEventId = lr.gcal_event_id ? String(lr.gcal_event_id) : null;
    const url = existingEventId
      ? `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(existingEventId)}`
      : `https://www.googleapis.com/calendar/v3/calendars/${calId}/events`;

    const res = await fetch(url, {
      method: existingEventId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      console.error('[Google Calendar Sync Error]', res.status, (await res.text()).slice(0, 200));
      return;
    }

    const ev = (await res.json()) as { id?: string; htmlLink?: string };
    if (ev.id) {
      await pool.execute(
        `UPDATE leave_requests SET gcal_event_id = ?, gcal_event_url = ? WHERE id = ?`,
        [ev.id, ev.htmlLink || null, leaveId]
      );
    }
  } catch (err) {
    console.error('[Google Calendar Sync Error]', leaveId, err instanceof Error ? err.message : err);
  }
}

export async function deleteLeaveFromGoogleCalendar(leaveId: number): Promise<void> {
  if (!config.isCalendarConfigured()) return;
  try {
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT gcal_event_id FROM leave_requests WHERE id = ?`,
      [leaveId]
    );
    const eventId = rows[0]?.gcal_event_id ? String(rows[0].gcal_event_id) : null;
    if (!eventId) return;

    const token = await getCalendarToken();
    const calId = encodeURIComponent(config.calendar.calendarId);
    await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(eventId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    await pool.execute(`UPDATE leave_requests SET gcal_event_id = NULL, gcal_event_url = NULL WHERE id = ?`, [leaveId]);
  } catch (err) {
    console.error('[Google Calendar Delete Error]', leaveId, err instanceof Error ? err.message : err);
  }
}
