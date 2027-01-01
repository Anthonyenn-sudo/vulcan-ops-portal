import { Router } from 'express';
import { config } from '../config.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { testDriveConnection } from '../services/googleDrive.js';

export const driveRouter = Router();

driveRouter.get('/status', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (_req, res) => {
  res.json({
    configured: config.isDriveConfigured(),
    serviceAccountEmail: config.drive.serviceAccountEmail || null,
    rootFolderId: config.drive.rootFolderId || null,
  });
});

driveRouter.post('/test', requireAuth, requireRole('SYS_ADMIN', 'SENIOR_MGMT'), async (_req, res) => {
  const result = await testDriveConnection();
  if (!result.ok) {
    res.status(config.isDriveConfigured() ? 502 : 503).json(result);
    return;
  }
  res.json(result);
});
