import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { checkDbHealth, closePool, getPool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { procurementRouter } from './routes/procurement.js';
import { notificationsRouter } from './routes/notifications.js';
import { emailRouter } from './routes/email.js';
import { emailActionsRouter } from './routes/emailActions.js';
import { driveRouter } from './routes/drive.js';
import { assistantRouter } from './routes/assistant.js';
import { leaveRouter } from './routes/leave.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('trust proxy', 1);
app.use(
  cors({
    origin: config.isProd ? config.appUrl : [config.appUrl, 'http://localhost:5173'],
    credentials: true,
  })
);
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Live health check
app.get('/api/health', async (_req, res) => {
  const db = await checkDbHealth();
  res.status(db.status === 'error' ? 503 : 200).json({
    ok: db.status !== 'error',
    service: 'vulcan-unified-operations-portal',
    module: 'Module 01 — Identity, Shell & Auth',
    version: config.version,
    env: config.nodeEnv,
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    database: db,
  });
});

// Public entity list (names & brand colors only — used on Sign-In screen)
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
      error: 'Could not query entities.',
      details: err instanceof Error ? err.message : String(err),
    });
  }
});

// Module 01 & 02 APIs
app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/procurement', procurementRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/email', emailRouter);
app.use('/api/email-actions', emailActionsRouter);
app.use('/api/drive', driveRouter);
app.use('/api/assistant', assistantRouter);
app.use('/api/leave', leaveRouter);

// Serve compiled frontend in production
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// Error handler
app.use(
  (
    err: Error & { status?: number },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error('[API Error]', err.message);
    res.status(err.status ?? 500).json({ error: err.message || 'Internal server error' });
  }
);

async function start() {
  if (config.isDbConfigured()) {
    try {
      await runMigrations();
    } catch (err) {
      console.error(
        'Auto-migration failed on startup:',
        err instanceof Error ? err.message : err
      );
    }
  }

  const server = app.listen(config.port, () => {
    console.log(
      `Vulcan Ops Portal (Module 01) listening on http://localhost:${config.port} [env=${config.nodeEnv}]`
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
