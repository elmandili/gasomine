import { Router } from 'express';
import { prisma } from '../../db.js';
import { requireRole } from '../../middleware/auth.js';
import { dateRange } from '../../utils/time.js';

export const auditRouter = Router();
auditRouter.use(requireRole('OWNER'));
auditRouter.get('/', async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '';
  const station = await prisma.station.findUniqueOrThrow({
    where: { id: req.user!.stationId },
    select: { timezone: true },
  });
  res.json(
    await prisma.auditLog.findMany({
      where: {
        stationId: req.user!.stationId,
        createdAt: dateRange(req.query.from, req.query.to, station.timezone),
        ...(search
          ? {
              OR: [
                { action: { contains: search } },
                { entityType: { contains: search } },
                { reason: { contains: search } },
                { user: { fullName: { contains: search } } },
              ],
            }
          : {}),
      },
      include: { user: { select: { id: true, fullName: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    }),
  );
});
