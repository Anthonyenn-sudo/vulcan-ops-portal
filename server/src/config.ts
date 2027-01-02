import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const isProd = process.env.NODE_ENV === 'production';

// Public Google Identity Services Client ID (safe default — not a secret)
const DEFAULT_GOOGLE_CLIENT_ID =
  '105800083368-4b8ivht5nda692m29319ce0oim9afd4s.apps.googleusercontent.com';

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd,
  port: Number(process.env.PORT ?? 4000),
  appUrl: process.env.APP_URL ?? 'http://localhost:5173',
  version: '0.3.0',
  uploadDir: path.resolve(
    process.env.LOCAL_UPLOAD_DIR ?? path.resolve(__dirname, '../../data/uploads')
  ),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB ?? 15) * 1024 * 1024,
  cronSecret: process.env.CRON_SECRET ?? '',
  smtp: {
    host: process.env.SMTP_HOST ?? 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT ?? 465),
    secure: (process.env.SMTP_SECURE ?? 'true').toLowerCase() === 'true',
    user: process.env.SMTP_USER ?? 'buy@americanpaintsghana.com',
    pass: process.env.SMTP_PASS ?? '',
    from:
      process.env.SMTP_FROM ??
      process.env.SMTP_USER ??
      'Vulcan Ops Portal <buy@americanpaintsghana.com>',
  },
  isSmtpConfigured(): boolean {
    return Boolean(this.smtp.host && this.smtp.user && this.smtp.pass);
  },
  drive: {
    rootFolderId: (process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID ?? '').trim(),
    serviceAccountEmail: (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? '').trim(),
    serviceAccountPrivateKey: (process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ?? '')
      .replace(/^["']|["']$/g, '')
      .replace(/\\n/g, '\n')
      .trim(),
  },
  isDriveConfigured(): boolean {
    return Boolean(
      this.drive.rootFolderId &&
        this.drive.serviceAccountEmail &&
        this.drive.serviceAccountPrivateKey
    );
  },
  calendar: {
    calendarId: (process.env.GOOGLE_CALENDAR_ID ?? '').trim(),
  },
  isCalendarConfigured(): boolean {
    return Boolean(
      this.calendar.calendarId &&
        this.drive.serviceAccountEmail &&
        this.drive.serviceAccountPrivateKey
    );
  },
  gemini: {
    apiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
    model: (process.env.GEMINI_MODEL ?? 'gemini-2.5-flash').trim(),
  },
  isGeminiConfigured(): boolean {
    return Boolean(this.gemini.apiKey);
  },
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? 'vulcan_session',
  sessionMaxAgeMs: 1000 * 60 * 60 * 24 * 7, // 7 days
  googleClientId: process.env.GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID,
  db: {
    host: process.env.DB_HOST ?? '',
    port: Number(process.env.DB_PORT ?? 3306),
    database: process.env.DB_NAME ?? '',
    user: process.env.DB_USER ?? '',
    password: process.env.DB_PASSWORD ?? '',
    ssl: (process.env.DB_SSL ?? 'false').toLowerCase() === 'true',
  },
  isDbConfigured(): boolean {
    return Boolean(this.db.host && this.db.database && this.db.user);
  },
};
