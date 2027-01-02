import { JWT } from 'google-auth-library';
import type mysql from 'mysql2/promise';
import { config } from '../config.js';
import { getPool } from '../db/pool.js';

export type MemoSubfolder =
  | '01_Quotes'
  | '02_Contract'
  | '03_Official_Memo'
  | '04_Payment_Receipt';

let jwtClient: JWT | null = null;

function getAuthClient(): JWT {
  if (!jwtClient) {
    jwtClient = new JWT({
      email: config.drive.serviceAccountEmail,
      key: config.drive.serviceAccountPrivateKey,
      scopes: ['https://www.googleapis.com/auth/drive'],
    });
  }
  return jwtClient;
}

async function getAccessToken(): Promise<string> {
  const tokenResp = await getAuthClient().getAccessToken();
  if (!tokenResp?.token) {
    throw new Error('Could not obtain Google Drive access token.');
  }
  return tokenResp.token;
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function sanitizeFolderName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/**
 * Finds an existing subfolder by name under parentId, or creates it.
 * Uses supportsAllDrives=true so it works in both Shared Drives and shared folders.
 */
async function findOrCreateFolder(
  token: string,
  name: string,
  parentId: string
): Promise<{ id: string; webViewLink: string }> {
  const q = `name = '${escapeDriveQuery(name)}' and mimeType = 'application/vnd.google-apps.folder' and '${escapeDriveQuery(parentId)}' in parents and trashed = false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&includeItemsFromAllDrives=true&supportsAllDrives=true&pageSize=1`;

  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!searchRes.ok) {
    const body = await searchRes.text();
    throw new Error(`Drive search failed (${searchRes.status}): ${body.slice(0, 240)}`);
  }
  const searchJson = (await searchRes.json()) as {
    files?: { id: string; webViewLink?: string }[];
  };
  if (searchJson.files && searchJson.files.length > 0) {
    const existing = searchJson.files[0];
    return {
      id: existing.id,
      webViewLink: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    }
  );
  if (!createRes.ok) {
    const body = await createRes.text();
    throw new Error(`Drive folder create failed (${createRes.status}): ${body.slice(0, 240)}`);
  }
  const created = (await createRes.json()) as { id: string; webViewLink?: string };
  return {
    id: created.id,
    webViewLink: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

/**
 * Verifies access to the configured root "Finance Memos" folder.
 */
export async function testDriveConnection(): Promise<{
  ok: boolean;
  folderName?: string;
  folderId?: string;
  webViewLink?: string;
  error?: string;
}> {
  if (!config.isDriveConfigured()) {
    return { ok: false, error: 'Google Drive environment variables are not configured.' };
  }
  try {
    const token = await getAccessToken();
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(config.drive.rootFolderId)}?fields=id,name,webViewLink,mimeType&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) {
      const body = await res.text();
      return {
        ok: false,
        error: `Cannot access root folder (${res.status}). Confirm the service account is added as Content manager / Editor. Details: ${body.slice(0, 180)}`,
      };
    }
    const data = (await res.json()) as { id: string; name: string; webViewLink?: string };
    return {
      ok: true,
      folderId: data.id,
      folderName: data.name,
      webViewLink: data.webViewLink || `https://drive.google.com/drive/folders/${data.id}`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Ensures Finance Memos / [Year] / [Entity] / [REQ-XXXX — Title] exists and persists its ID/URL.
 */
export async function ensureMemoPacketFolder(
  requestId: number
): Promise<{ id: string; webViewLink: string } | null> {
  if (!config.isDriveConfigured()) return null;

  const pool = getPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT pr.id, pr.title, pr.is_shared_split, pr.drive_folder_id, pr.drive_folder_url,
            pr.created_at, e.code AS entity_code, fm.ref_code
     FROM procurement_requests pr
     LEFT JOIN entities e ON e.id = pr.entity_id
     LEFT JOIN finance_memos fm ON fm.request_id = pr.id
     WHERE pr.id = ?`,
    [requestId]
  );
  const pr = rows[0];
  if (!pr) return null;

  if (pr.drive_folder_id) {
    return {
      id: String(pr.drive_folder_id),
      webViewLink:
        String(pr.drive_folder_url || '') ||
        `https://drive.google.com/drive/folders/${pr.drive_folder_id}`,
    };
  }

  const token = await getAccessToken();
  const year = String(pr.created_at || new Date().toISOString()).slice(0, 4);
  const entityCode = pr.is_shared_split ? 'GRP' : String(pr.entity_code || 'VCH');
  const label = pr.ref_code ? String(pr.ref_code) : `REQ-${String(requestId).padStart(4, '0')}`;
  const folderName = sanitizeFolderName(`${label} — ${String(pr.title)}`);

  const yearFolder = await findOrCreateFolder(token, year, config.drive.rootFolderId);
  const entityFolder = await findOrCreateFolder(token, entityCode, yearFolder.id);
  const packetFolder = await findOrCreateFolder(token, folderName, entityFolder.id);

  await pool.execute(
    `UPDATE procurement_requests SET drive_folder_id = ?, drive_folder_url = ? WHERE id = ?`,
    [packetFolder.id, packetFolder.webViewLink, requestId]
  );

  return packetFolder;
}

/**
 * Renames the memo packet folder from REQ-XXXX to [VCH-FM-2027-001] — Title once quote is selected.
 */
export async function renameMemoPacketFolder(
  requestId: number,
  refCode: string,
  title: string
): Promise<void> {
  if (!config.isDriveConfigured()) return;
  const folder = await ensureMemoPacketFolder(requestId);
  if (!folder) return;

  const token = await getAccessToken();
  const newName = sanitizeFolderName(`${refCode} — ${title}`);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folder.id)}?supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: newName }),
    }
  );
  if (!res.ok) {
    console.error('[Drive Rename Error]', res.status, await res.text());
  }
}

/**
 * Uploads a file buffer into Finance Memos/[Year]/[Entity]/[Packet]/[subfolder]/.
 */
export async function uploadToMemoSubfolder(opts: {
  requestId: number;
  subfolder: MemoSubfolder;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ id: string; webViewLink: string } | null> {
  if (!config.isDriveConfigured()) return null;

  const packetFolder = await ensureMemoPacketFolder(opts.requestId);
  if (!packetFolder) return null;

  const token = await getAccessToken();
  const subFolder = await findOrCreateFolder(token, opts.subfolder, packetFolder.id);

  const boundary = `vulcan_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const metadata = JSON.stringify({
    name: sanitizeFolderName(opts.fileName) || opts.fileName,
    parents: [subFolder.id],
  });

  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metadata}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${opts.mimeType || 'application/octet-stream'}\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const body = Buffer.concat([head, opts.buffer, tail]);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Drive upload failed (${res.status}): ${errText.slice(0, 240)}`);
  }
  const uploaded = (await res.json()) as { id: string; webViewLink?: string };
  return {
    id: uploaded.id,
    webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
  };
}

/**
 * Syncs newly uploaded vendor quotes into 01_Quotes/.
 */
export async function syncQuotesToDrive(requestId: number): Promise<void> {
  if (!config.isDriveConfigured()) return;
  try {
    await ensureMemoPacketFolder(requestId);
    const pool = getPool();
    const [quotes] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, vendor_name, file_name, mime_type, file_data
       FROM vendor_quotes
       WHERE request_id = ? AND file_data IS NOT NULL AND drive_file_id IS NULL
       ORDER BY id ASC`,
      [requestId]
    );
    let idx = 1;
    for (const q of quotes) {
      const ext = String(q.file_name || '').includes('.')
        ? `.${String(q.file_name).split('.').pop()}`
        : '';
      const cleanName = `Quote_${String(idx).padStart(2, '0')}_${String(q.vendor_name)}${ext}`;
      const uploaded = await uploadToMemoSubfolder({
        requestId,
        subfolder: '01_Quotes',
        fileName: cleanName,
        mimeType: String(q.mime_type || 'application/octet-stream'),
        buffer: Buffer.from(q.file_data),
      });
      if (uploaded) {
        await pool.execute(
          `UPDATE vendor_quotes SET drive_file_id = ?, drive_file_url = ? WHERE id = ?`,
          [uploaded.id, uploaded.webViewLink, q.id]
        );
      }
      idx += 1;
    }
  } catch (err) {
    console.error('[Drive Sync Quotes Error]', requestId, err instanceof Error ? err.message : err);
  }
}

/**
 * Syncs a leave request supporting document (sick note, etc.) into Google Drive:
 * <RootFolder> / Leave Records / [Year] / [Entity] / [Ref — Employee Name] / [fileName]
 */
export async function syncLeaveAttachmentToDrive(leaveId: number): Promise<void> {
  if (!config.isDriveConfigured()) return;
  try {
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT lr.id, lr.ref_code, lr.leave_type, lr.start_date, lr.attachment_name,
              lr.attachment_mime, lr.attachment_data, lr.drive_folder_id, lr.drive_folder_url,
              u.name AS employee_name, e.code AS entity_code
       FROM leave_requests lr
       JOIN users u ON u.id = lr.user_id
       JOIN entities e ON e.id = lr.entity_id
       WHERE lr.id = ? AND lr.attachment_data IS NOT NULL`,
      [leaveId]
    );
    const lr = rows[0];
    if (!lr) return;

    const token = await getAccessToken();
    const year = String(lr.start_date || new Date().toISOString()).slice(0, 4);
    const entityCode = String(lr.entity_code || 'VCH');
    const refLabel = String(lr.ref_code || `LV-${year}-${String(leaveId).padStart(4, '0')}`);

    let folderId = lr.drive_folder_id ? String(lr.drive_folder_id) : '';
    let folderUrl = lr.drive_folder_url ? String(lr.drive_folder_url) : '';

    if (!folderId) {
      const leaveRoot = await findOrCreateFolder(token, 'Leave Records', config.drive.rootFolderId);
      const yearFolder = await findOrCreateFolder(token, year, leaveRoot.id);
      const entityFolder = await findOrCreateFolder(token, entityCode, yearFolder.id);
      const reqFolder = await findOrCreateFolder(
        token,
        sanitizeFolderName(`${refLabel} — ${String(lr.employee_name)}`),
        entityFolder.id
      );
      folderId = reqFolder.id;
      folderUrl = reqFolder.webViewLink;
    }

    const rawName = String(lr.attachment_name || 'supporting_document');
    const cleanFileName =
      sanitizeFolderName(`${refLabel}_${String(lr.leave_type)}_${rawName}`) || rawName;

    const boundary = `vulcan_leave_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const metadata = JSON.stringify({
      name: cleanFileName,
      parents: [folderId],
    });
    const head = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${metadata}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${String(lr.attachment_mime || 'application/octet-stream')}\r\n\r\n`,
      'utf8'
    );
    const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const body = Buffer.concat([head, Buffer.from(lr.attachment_data), tail]);

    const res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    if (!res.ok) {
      throw new Error(`Drive leave upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    const uploaded = (await res.json()) as { id: string; webViewLink?: string };
    const fileUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;

    await pool.execute(
      `UPDATE leave_requests
       SET drive_folder_id = ?, drive_folder_url = ?, drive_file_id = ?, drive_file_url = ?
       WHERE id = ?`,
      [folderId, folderUrl, uploaded.id, fileUrl, leaveId]
    );
  } catch (err) {
    console.error('[Drive Sync Leave Error]', leaveId, err instanceof Error ? err.message : err);
  }
}

/**
 * Uploads the generated Official Leave Approval Slip PDF to:
 * <RootFolder> / Leave Records / [Year] / [Entity] / [Ref — Employee Name] / [Ref]_Leave_Approval_Slip.pdf
 */
export async function syncLeaveApprovalPdfToDrive(
  leaveId: number,
  pdfBuffer: Buffer
): Promise<void> {
  if (!config.isDriveConfigured()) return;
  try {
    const pool = getPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT lr.id, lr.ref_code, lr.start_date, lr.drive_folder_id, lr.drive_folder_url,
              u.name AS employee_name, e.code AS entity_code
       FROM leave_requests lr
       JOIN users u ON u.id = lr.user_id
       JOIN entities e ON e.id = lr.entity_id
       WHERE lr.id = ?`,
      [leaveId]
    );
    const lr = rows[0];
    if (!lr) return;

    const token = await getAccessToken();
    const year = String(lr.start_date || new Date().toISOString()).slice(0, 4);
    const entityCode = String(lr.entity_code || 'VCH');
    const refLabel = String(lr.ref_code || `LV-${year}-${String(leaveId).padStart(4, '0')}`);

    let folderId = lr.drive_folder_id ? String(lr.drive_folder_id) : '';
    let folderUrl = lr.drive_folder_url ? String(lr.drive_folder_url) : '';

    if (!folderId) {
      const leaveRoot = await findOrCreateFolder(token, 'Leave Records', config.drive.rootFolderId);
      const yearFolder = await findOrCreateFolder(token, year, leaveRoot.id);
      const entityFolder = await findOrCreateFolder(token, entityCode, yearFolder.id);
      const reqFolder = await findOrCreateFolder(
        token,
        sanitizeFolderName(`${refLabel} — ${String(lr.employee_name)}`),
        entityFolder.id
      );
      folderId = reqFolder.id;
      folderUrl = reqFolder.webViewLink;
    }

    const fileName = sanitizeFolderName(`${refLabel}_Leave_Approval_Slip.pdf`);
    const boundary = `vulcan_lvpdf_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const metadata = JSON.stringify({ name: fileName, parents: [folderId] });
    const head = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${metadata}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: application/pdf\r\n\r\n`,
      'utf8'
    );
    const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const body = Buffer.concat([head, pdfBuffer, tail]);

    const res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    if (!res.ok) {
      throw new Error(`Drive approval PDF upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    const uploaded = (await res.json()) as { id: string; webViewLink?: string };
    const pdfUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;

    await pool.execute(
      `UPDATE leave_requests
       SET drive_folder_id = ?, drive_folder_url = ?, approval_pdf_drive_id = ?, approval_pdf_drive_url = ?
       WHERE id = ?`,
      [folderId, folderUrl, uploaded.id, pdfUrl, leaveId]
    );
  } catch (err) {
    console.error('[Drive Sync Leave PDF Error]', leaveId, err instanceof Error ? err.message : err);
  }
}
