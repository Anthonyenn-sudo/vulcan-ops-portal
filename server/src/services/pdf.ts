import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export interface FinanceMemoPdfInput {
  refCode: string;
  entityName: string;
  entityCode: string;
  accentHex: string;
  title: string;
  requesterName: string;
  isSharedSplit: boolean;
  splits: { code: string; name: string; percentage: number }[];
  soleSourceFlag: boolean;
  soleSourceReason?: string | null;
  contractFileName?: string | null;
  quotes: {
    vendor_name: string;
    currency: string;
    amount: number;
    notes?: string | null;
    selected: boolean;
  }[];
  beneficiaryName: string;
  approvedAmount: number;
  currency: string;
  fxRateToGhs: number;
  paymentDetails: string;
  memoBody: string;
  execApproverName: string;
  execDecidedAt: string;
  gmApproverName: string;
  gmApprovedAt: string;
}

function formatMoney(currency: string, amount: number): string {
  return `${currency} ${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function hexToRgb(hex: string) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2) || '06', 16) / 255;
  const g = parseInt(clean.slice(2, 4) || '5F', 16) / 255;
  const b = parseInt(clean.slice(4, 6) || '46', 16) / 255;
  return rgb(r, g, b);
}

function wrapText(text: string, maxChars: number): string[] {
  const paragraphs = text.replace(/\r/g, '').split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      if ((current + ' ' + word).trim().length <= maxChars) {
        current = (current + ' ' + word).trim();
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Pure-JS Official Finance Memo PDF generator (safe on Hostinger shared hosting).
 */
export async function generateFinanceMemoPdf(input: FinanceMemoPdfInput): Promise<{
  buffer: Uint8Array;
  fileName: string;
  storagePath: string;
}> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const accent = hexToRgb(input.accentHex);
  const dark = rgb(0.04, 0.06, 0.09);
  const muted = rgb(0.39, 0.45, 0.52);
  const border = rgb(0.86, 0.88, 0.91);
  const softBg = rgb(0.96, 0.97, 0.98);

  // Header band
  page.drawRectangle({ x: 0, y: height - 92, width, height: 92, color: accent });
  page.drawText('OFFICIAL FINANCE MEMO', {
    x: 42,
    y: height - 38,
    size: 18,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`${input.entityName} (${input.entityCode}) — Vulcan Group`, {
    x: 42,
    y: height - 60,
    size: 11,
    font,
    color: rgb(0.92, 0.96, 0.95),
  });
  page.drawText(input.refCode, {
    x: width - 42 - bold.widthOfTextAtSize(input.refCode, 13),
    y: height - 40,
    size: 13,
    font: bold,
    color: rgb(1, 1, 1),
  });
  const badge = input.gmApprovedAt === 'DRAFT' ? 'DRAFT MEMO' : 'LOCKED & APPROVED';
  page.drawText(badge, {
    x: width - 42 - bold.widthOfTextAtSize(badge, 9),
    y: height - 58,
    size: 9,
    font: bold,
    color: rgb(0.85, 0.98, 0.9),
  });

  let y = height - 122;

  const drawField = (x: number, label: string, value: string, yPos: number) => {
    page.drawText(label.toUpperCase(), { x, y: yPos, size: 7.5, font: bold, color: muted });
    page.drawText(value.slice(0, 46), { x, y: yPos - 14, size: 10.5, font: bold, color: dark });
  };

  // Summary box
  page.drawRectangle({
    x: 42,
    y: y - 58,
    width: width - 84,
    height: 68,
    color: softBg,
    borderColor: border,
    borderWidth: 1,
  });
  drawField(56, 'Subject / Request', input.title, y - 8);
  drawField(330, 'Approved Amount', formatMoney(input.currency, input.approvedAmount), y - 8);
  drawField(56, 'Requested By', input.requesterName, y - 40);
  drawField(330, 'Beneficiary / Vendor', input.beneficiaryName, y - 40);
  y -= 82;

  const contextParts: string[] = [];
  if (input.isSharedSplit && input.splits.length > 0) {
    contextParts.push(`Shared Split: ${input.splits.map((s) => `${s.code} ${s.percentage}%`).join(', ')}`);
  }
  if (input.currency === 'USD') {
    contextParts.push(
      `Locked FX: 1 USD = ${input.fxRateToGhs.toFixed(2)} GHS (${formatMoney('GHS', input.approvedAmount * input.fxRateToGhs)})`
    );
  }
  if (input.contractFileName) {
    contextParts.push(`Contract: ATTACHED & APPROVED (${input.contractFileName.slice(0, 32)})`);
  }
  if (contextParts.length > 0) {
    page.drawText(contextParts.join('   |   ').slice(0, 96), { x: 42, y, size: 8.5, font, color: muted });
    y -= 20;
  }

  // Memo narrative
  page.drawText('MEMORANDUM NARRATIVE', { x: 42, y, size: 9, font: bold, color: accent });
  y -= 14;
  for (const line of wrapText(input.memoBody, 88).slice(0, 14)) {
    page.drawText(line, { x: 42, y, size: 9.5, font, color: dark });
    y -= 13;
  }

  y -= 10;
  page.drawText('PAYMENT DETAILS', { x: 42, y, size: 9, font: bold, color: accent });
  y -= 14;
  for (const line of wrapText(input.paymentDetails, 88).slice(0, 6)) {
    page.drawText(line, { x: 42, y, size: 9.5, font, color: dark });
    y -= 13;
  }

  y -= 12;
  page.drawText(
    input.soleSourceFlag ? 'VENDOR QUOTE (SOLE-SOURCE JUSTIFIED)' : '3-QUOTE VENDOR COMPARISON',
    { x: 42, y, size: 9, font: bold, color: accent }
  );
  y -= 10;
  if (input.soleSourceFlag && input.soleSourceReason) {
    y -= 6;
    page.drawText(`Justification: ${input.soleSourceReason.slice(0, 95)}`, {
      x: 42,
      y,
      size: 8.5,
      font,
      color: muted,
    });
    y -= 10;
  }

  y -= 8;
  page.drawRectangle({
    x: 42,
    y: y - 16,
    width: width - 84,
    height: 22,
    color: softBg,
    borderColor: border,
    borderWidth: 0.7,
  });
  page.drawText('VENDOR', { x: 52, y: y - 9, size: 8, font: bold, color: muted });
  page.drawText('AMOUNT', { x: 260, y: y - 9, size: 8, font: bold, color: muted });
  page.drawText('STATUS', { x: 465, y: y - 9, size: 8, font: bold, color: muted });
  y -= 18;

  for (const q of input.quotes) {
    y -= 20;
    page.drawRectangle({
      x: 42,
      y: y - 4,
      width: width - 84,
      height: 22,
      color: q.selected ? rgb(0.92, 0.99, 0.96) : rgb(1, 1, 1),
      borderColor: border,
      borderWidth: 0.5,
    });
    page.drawText(q.vendor_name.slice(0, 34), {
      x: 52,
      y: y + 3,
      size: 9,
      font: q.selected ? bold : font,
      color: dark,
    });
    page.drawText(formatMoney(q.currency, q.amount), {
      x: 260,
      y: y + 3,
      size: 9,
      font: q.selected ? bold : font,
      color: dark,
    });
    page.drawText(q.selected ? 'SELECTED' : 'Reviewed', {
      x: 465,
      y: y + 3,
      size: 8.5,
      font: q.selected ? bold : font,
      color: q.selected ? rgb(0.02, 0.37, 0.27) : muted,
    });
  }

  // Digital approval audit stamps
  const stampY = 128;
  page.drawLine({
    start: { x: 42, y: stampY + 46 },
    end: { x: width - 42, y: stampY + 46 },
    thickness: 1,
    color: border,
  });
  page.drawText('DIGITAL APPROVAL AUDIT STAMPS', {
    x: 42,
    y: stampY + 30,
    size: 8.5,
    font: bold,
    color: accent,
  });

  page.drawRectangle({
    x: 42,
    y: stampY - 38,
    width: 245,
    height: 60,
    color: softBg,
    borderColor: border,
    borderWidth: 0.8,
  });
  page.drawText('1. SENIOR MANAGEMENT QUOTE SELECTION', {
    x: 54,
    y: stampY + 8,
    size: 7,
    font: bold,
    color: muted,
  });
  page.drawText(input.execApproverName.slice(0, 32), {
    x: 54,
    y: stampY - 9,
    size: 10,
    font: bold,
    color: dark,
  });
  page.drawText(`Timestamp: ${input.execDecidedAt} UTC`, {
    x: 54,
    y: stampY - 25,
    size: 8,
    font,
    color: muted,
  });

  page.drawRectangle({
    x: width - 42 - 245,
    y: stampY - 38,
    width: 245,
    height: 60,
    color: softBg,
    borderColor: border,
    borderWidth: 0.8,
  });
  page.drawText('2. GENERAL MANAGER LOCK & APPROVAL', {
    x: width - 42 - 233,
    y: stampY + 8,
    size: 7,
    font: bold,
    color: muted,
  });
  page.drawText(input.gmApproverName.slice(0, 32), {
    x: width - 42 - 233,
    y: stampY - 9,
    size: 10,
    font: bold,
    color: dark,
  });
  page.drawText(`Timestamp: ${input.gmApprovedAt} UTC`, {
    x: width - 42 - 233,
    y: stampY - 25,
    size: 8,
    font,
    color: muted,
  });

  page.drawText(
    `Generated by Vulcan Group Unified Operations Portal • Immutable Record • Ref: ${input.refCode}`,
    { x: 42, y: 46, size: 7.5, font, color: muted }
  );

  const buffer = await pdfDoc.save();
  const safeRef = input.refCode.replace(/[^A-Za-z0-9-_]/g, '_');
  const fileName = `${safeRef}.pdf`;
  const pdfDir = path.join(config.uploadDir, 'memos');
  fs.mkdirSync(pdfDir, { recursive: true });
  const storagePath = path.join('memos', fileName);
  fs.writeFileSync(path.join(config.uploadDir, storagePath), buffer);

  return { buffer, fileName, storagePath };
}
