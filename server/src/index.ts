import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { checkDbHealth, closePool, getPool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('trust proxy', 1);
app.use(
  cors({
    origin: config.isProd ? config.appUrl : [config.appUrl, 'http://localhost:5173'],
    credentials: true,
  })
);
app.use(express.json());

// Module 0 live health check — used by Hostinger, CI smoke checks, and status page
app.get('/api/health', async (_req, res) => {
  const db = await checkDbHealth();
  res.status(db.status === 'error' ? 503 : 200).json({
    ok: db.status !== 'error',
    service: 'vulcan-unified-operations-portal',
    module: 'Module 0 — Foundation',
    version: config.version,
    env: config.nodeEnv,
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    database: db,
  });
});

// Returns the seeded entities from MySQL when connected & migrated
app.get('/api/entities', async (_req, res) => {
  const db = await checkDbHealth();
  if (db.status !== 'connected') {
    res.status(503).json({ error: 'Database not connected', database: db });
    return;
  }
  try {
    const [rows] = await getPool().query(
      'SELECT id, code, name, accent_hex, scope_summary FROM entities ORDER BY id ASC'
    );
    res.json({ entities: rows });
  } catch (err) {
    res.status(500).json({
      error: 'Could not query entities. Have you run npm run db:migrate?',
      details: err instanceof Error ? err.message : String(err),
    });
  }
});

// Serve compiled frontend in production
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

async function start() {
  if (config.isDbConfigured()) {
    try {
      await runMigrations();
    } catch (err) {
      console.error(
        'Auto-migration failed on startup (server will still start for /api/health diagnostics):',
        err instanceof Error ? err.message : err
      );
    }
  }

  const server = app.listen(config.port, () => {
    console.log(
      `Vulcan Ops Portal (Module 0) listening on http://localhost:${config.port} [env=${config.nodeEnv}]`
    );
  });

  const shutdown = async () => {
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start();
