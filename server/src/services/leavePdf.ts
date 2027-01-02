import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type mysql from 'mysql2/promise';
import { getPool } from '../db/pool.js';
import { LEAVE_TYPE_LABELS, type LeaveType, toDateOnlyString } from './leave.js';
import { syncLeaveApprovalPdfToDrive } from './googleDrive.js';

function cleanAscii(text: unknown): string {
  return String(text ?? '')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapLines(text: string, maxChars: number): string[] {
  const words = cleanAscii(text).split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ` ${w}`;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : ['-'];
}

function dayPartLabel(part: unknown): string {
  const p = String(part || 'FULL');
  if (p === 'HALF_AM') return 'Half Day (Morning)';
  if (p === 'HALF_PM') return 'Half Day (Afternoon)';
  return 'Full Day(s)';
}

/**
 * Generates an Official Leave Approval Slip PDF, saves it to MariaDB LONGBLOB,
 * and asynchronously syncs it to Google Drive under Leave Records/[Year]/[Entity]/[Ref — Name]/.
 */
export async function generateAndPersistLeaveApprovalPdf(leaveId: number): Promise<Buffer | null> {
  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT lr.*,
            u.name AS employee_name, u.job_title AS employee_title, u.primary_email AS employee_email,
            e.code AS entity_code, e.name AS entity_name,
            hu.name AS handover_name,
            au.name AS admin_approver_name,
            eu.name AS exec_approver_name
     FROM leave_requests lr
     JOIN users u ON u.id = lr.user_id
     JOIN entities e ON e.id = lr.entity_id
     LEFT JOIN users hu ON hu.id = lr.handover_user_id
     LEFT JOIN users au ON au.id = lr.admin_approver_id
     LEFT JOIN users eu ON eu.id = lr.exec_approver_id
     WHERE lr.id = ?`,
    [leaveId]
  );
  const lr = rows[0];
  if (!lr) return null;

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const emerald = rgb(6 / 255, 78 / 255, 59 / 255);
  const dark = rgb(15 / 255, 23 / 255, 42 / 255);
  const muted = rgb(100 / 255, 116 / 255, 139 / 255);
  const border = rgb(226 / 255, 232 / 255, 240 / 255);
  const lightBg = rgb(248 / 255, 250 / 255, 252 / 255);

  // Header band
  page.drawRectangle({ x: 0, y: height - 110, width, height: 110, color: emerald });
  page.drawText('VULCAN GROUP', {
    x: 44,
    y: height - 42,
    size: 10,
    font: fontBold,
    color: rgb(167 / 255, 243 / 255, 208 / 255),
  });
  page.drawText('OFFICIAL LEAVE APPROVAL SLIP', {
    x: 44,
    y: height - 68,
    size: 20,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(cleanAscii(`${lr.entity_name} (${lr.entity_code})`), {
    x: 44,
    y: height - 88,
    size: 11,
    font: fontRegular,
    color: rgb(209 / 255, 250 / 255, 229 / 255),
  });

  // Ref badge on right
  const refCode = cleanAscii(lr.ref_code || `LV-${leaveId}`);
  page.drawRectangle({
    x: width - 178,
    y: height - 74,
    width: 134,
    height: 34,
    color: rgb(1, 1, 1),
  });
  page.drawText(refCode, {
    x: width - 166,
    y: height - 61,
    size: 12,
    font: fontBold,
    color: emerald,
  });

  let y = height - 146;

  const drawSectionTitle = (label: string) => {
    page.drawText(label.toUpperCase(), {
      x: 44,
      y,
      size: 9,
      font: fontBold,
      color: emerald,
    });
    page.drawLine({
      start: { x: 44, y: y - 6 },
      end: { x: width - 44, y: y - 6 },
      thickness: 1,
      color: border,
    });
    y -= 24;
  };

  const drawRow = (label: string, value: string) => {
    page.drawText(cleanAscii(label), { x: 44, y, size: 10, font: fontBold, color: muted });
    const lines = wrapLines(value, 58);
    for (const line of lines) {
      page.drawText(line, { x: 185, y, size: 10.5, font: fontRegular, color: dark });
      y -= 16;
    }
    y -= 4;
  };

  drawSectionTitle('Employee & Leave Schedule');
  drawRow('Employee Name', String(lr.employee_name || ''));
  drawRow('Job Title / Email', `${lr.employee_title || 'Team Member'} (${lr.employee_email || ''})`);
  drawRow('Subsidiary', `${lr.entity_name} (${lr.entity_code})`);
  drawRow('Leave Category', LEAVE_TYPE_LABELS[String(lr.leave_type) as LeaveType] ?? String(lr.leave_type));
  drawRow(
    'Approved Dates',
    `${toDateOnlyString(lr.start_date)} to ${toDateOnlyString(lr.end_date)} (${Number(lr.working_days)} working day${Number(lr.working_days) === 1 ? '' : 's'} - ${dayPartLabel(lr.day_part)})`
  );
  drawRow('Reason', String(lr.reason || ''));
  if (lr.handover_name) {
    drawRow(
      'Handover Cover',
      `${lr.handover_name}${lr.handover_notes ? ` - ${lr.handover_notes}` : ''}`
    );
  }
  if (lr.attachment_name) {
    drawRow('Supporting Doc', String(lr.attachment_name));
  }

  y -= 10;
  drawSectionTitle('2-Step Authorization Record');

  // Sign-off cards
  const boxY = y - 82;
  const boxW = (width - 104) / 2;
  page.drawRectangle({ x: 44, y: boxY, width: boxW, height: 86, color: lightBg, borderColor: border, borderWidth: 1 });
  page.drawRectangle({ x: 60 + boxW, y: boxY, width: boxW, height: 86, color: lightBg, borderColor: border, borderWidth: 1 });

  page.drawText('STEP 1: ADMIN MANAGER REVIEW', { x: 56, y: boxY + 66, size: 8.5, font: fontBold, color: emerald });
  page.drawText(cleanAscii(lr.admin_approver_name || 'Admin Manager'), { x: 56, y: boxY + 46, size: 11, font: fontBold, color: dark });
  page.drawText(cleanAscii(`Approved: ${lr.admin_decided_at ? String(lr.admin_decided_at).slice(0, 16) + ' UTC' : '-'}`), {
    x: 56,
    y: boxY + 30,
    size: 8.5,
    font: fontRegular,
    color: muted,
  });
  if (lr.admin_comment) {
    page.drawText(cleanAscii(`Note: ${String(lr.admin_comment).slice(0, 42)}`), {
      x: 56,
      y: boxY + 14,
      size: 8,
      font: fontRegular,
      color: muted,
    });
  }

  page.drawText('STEP 2: SENIOR MANAGEMENT', { x: 72 + boxW, y: boxY + 66, size: 8.5, font: fontBold, color: emerald });
  page.drawText(cleanAscii(lr.exec_approver_name || 'Senior Management'), { x: 72 + boxW, y: boxY + 46, size: 11, font: fontBold, color: dark });
  page.drawText(cleanAscii(`Approved: ${lr.exec_decided_at ? String(lr.exec_decided_at).slice(0, 16) + ' UTC' : '-'}`), {
    x: 72 + boxW,
    y: boxY + 30,
    size: 8.5,
    font: fontRegular,
    color: muted,
  });
  if (lr.exec_comment) {
    page.drawText(cleanAscii(`Note: ${String(lr.exec_comment).slice(0, 42)}`), {
      x: 72 + boxW,
      y: boxY + 14,
      size: 8,
      font: fontRegular,
      color: muted,
    });
  }

  // Footer
  page.drawLine({ start: { x: 44, y: 66 }, end: { x: width - 44, y: 66 }, thickness: 1, color: border });
  page.drawText(
    cleanAscii(`Generated electronically by Vulcan Group Operations Portal on ${new Date().toISOString().slice(0, 16)} UTC.`),
    { x: 44, y: 48, size: 8.5, font: fontRegular, color: muted }
  );

  const bytes = await pdfDoc.save();
  const buffer = Buffer.from(bytes);

  await pool.execute(`UPDATE leave_requests SET approval_pdf_data = ? WHERE id = ?`, [buffer, leaveId]);
  void syncLeaveApprovalPdfToDrive(leaveId, buffer);

  return buffer;
}
