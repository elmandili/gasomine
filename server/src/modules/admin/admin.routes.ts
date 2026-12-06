import { Router } from 'express';
import path from 'node:path';
import { requireRole } from '../../middleware/auth.js';
import { transaction } from '../../db.js';
import { audit } from '../../utils/audit.js';
import { backupDatabase } from './backup.js';
import { assert } from '../../utils/errors.js';

export const adminRouter = Router();
adminRouter.use(requireRole('OWNER'));
adminRouter.post('/backup', async (req, res) => {
  await transaction(async (tx) => {
    assert(
      (await tx.station.count()) === 1,
      'A full-file backup is restricted to a single-station database. Use offline administrator backup for multiple stations.',
      409,
    );
    await audit(tx, req.user!, 'DATABASE_BACKUP', 'Station', req.user!.stationId);
  });
  const file = await backupDatabase();
  res.download(file, path.basename(file));
});
