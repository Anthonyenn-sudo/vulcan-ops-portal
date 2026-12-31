import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type mysql from 'mysql2/promise';
import { closePool, getPool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveMigrationsDir(): string {
  const localDir = path.join(__dirname, 'migrations');
  if (fs.existsSync(localDir)) return localDir;
  // Fallback when running compiled dist/db/migrate.js without copied SQL assets
  return path.resolve(__dirname, '../../src/db/migrations');
}

export async function runMigrations(): Promise<string[]> {
  const pool = getPool();
  const migrationsDir = resolveMigrationsDir();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(190) PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  const [appliedRows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT filename FROM schema_migrations ORDER BY filename ASC'
  );
  const applied = new Set(appliedRows.map((r) => String(r.filename)));

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) {
      console.log(`  [skip] ${file} (already applied)`);
      continue;
    }
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    console.log(`  [run]  ${file}`);
    await pool.query(sql);
    await pool.execute('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
    newlyApplied.push(file);
  }

  console.log(
    newlyApplied.length === 0
      ? 'Migrations: all up to date.'
      : `Migrations: applied ${newlyApplied.length} file(s).`
  );
  return newlyApplied;
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  runMigrations()
    .catch((err) => {
      console.error('Migration failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
