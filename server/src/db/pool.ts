import mysql from 'mysql2/promise';
import { config } from '../config.js';

let pool: mysql.Pool | null = null;

export function getPool(): mysql.Pool {
  if (!config.isDbConfigured()) {
    throw new Error('MySQL is not configured. Set DB_HOST, DB_NAME, DB_USER, and DB_PASSWORD in .env.');
  }
  if (!pool) {
    pool = mysql.createPool({
      host: config.db.host,
      port: config.db.port,
      database: config.db.database,
      user: config.db.user,
      password: config.db.password,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      multipleStatements: true,
      dateStrings: true,
      ssl: config.db.ssl ? { rejectUnauthorized: true } : undefined,
    });
  }
  return pool;
}

export interface DbHealth {
  status: 'connected' | 'unconfigured' | 'error';
  host?: string;
  database?: string;
  serverVersion?: string;
  latencyMs?: number;
  appliedMigrations?: string[];
  error?: string;
}

export async function checkDbHealth(): Promise<DbHealth> {
  if (!config.isDbConfigured()) {
    return { status: 'unconfigured', error: 'DB_HOST, DB_NAME, or DB_USER is not set.' };
  }
  const started = Date.now();
  try {
    const p = getPool();
    const [[versionRow]] = await p.query<mysql.RowDataPacket[]>(
      'SELECT VERSION() AS version, DATABASE() AS db_name'
    );
    const latencyMs = Date.now() - started;

    let appliedMigrations: string[] = [];
    try {
      const [rows] = await p.query<mysql.RowDataPacket[]>(
        'SELECT filename FROM schema_migrations ORDER BY filename ASC'
      );
      appliedMigrations = rows.map((r) => String(r.filename));
    } catch {
      // schema_migrations table not yet created — migrations pending
    }

    return {
      status: 'connected',
      host: config.db.host,
      database: String(versionRow?.db_name ?? config.db.database),
      serverVersion: String(versionRow?.version ?? 'unknown'),
      latencyMs,
      appliedMigrations,
    };
  } catch (err) {
    return {
      status: 'error',
      host: config.db.host,
      database: config.db.database,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
