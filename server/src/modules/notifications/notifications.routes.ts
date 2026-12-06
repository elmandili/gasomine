import { Router } from 'express';
import { z } from 'zod';
import { prisma, transaction } from '../../db.js';
import { requireRole } from '../../middleware/auth.js';
import { assert } from '../../utils/errors.js';
import { audit, notify } from '../../utils/audit.js';
import { id, reason } from '../../utils/validation.js';

export const notificationsRouter = Router();
notificationsRouter.get('/', async (req, res) =>
  res.json(
    await prisma.notification.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
  ),
);
notificationsRouter.post('/read-all', async (req, res) => {
  await prisma.notification.updateMany({
    where: { userId: req.user!.id, readAt: null },
    data: { readAt: new Date() },
  });
  res.json({ message: 'All notifications marked as read.' });
});
notificationsRouter.post('/:id/read', async (req, res) => {
  await prisma.notification.updateMany({
    where: { userId: req.user!.id, id: String(req.params.id) },
    data: { readAt: new Date() },
  });
  res.json({ message: 'Notification marked as read.' });
});

export const announcementsRouter = Router();
announcementsRouter.get('/', async (req, res) => {
  const rows = await prisma.announcement.findMany({
    where: { stationId: req.user!.stationId },
    include: {
      author: { select: { fullName: true } },
      acknowledgements: { where: { userId: req.user!.id }, select: { acknowledgedAt: true } },
      _count: { select: { acknowledgements: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  res.json(
    rows
      .filter(
        (a) =>
          req.user!.role !== 'EMPLOYEE' ||
          ((!a.targetRole || a.targetRole === req.user!.role) &&
            (!JSON.parse(a.targetUserIdsJson).length ||
              JSON.parse(a.targetUserIdsJson).includes(req.user!.id))),
      )
      .map((a) => ({ ...a, acknowledged: a.acknowledgements.length > 0 })),
  );
});
announcementsRouter.post('/', requireRole('OWNER', 'MANAGER'), async (req, res) => {
  const input = z
    .object({
      title: z.string().trim().min(2).max(150),
      message: reason,
      important: z.boolean().default(false),
      targetRole: z.enum(['OWNER', 'MANAGER', 'EMPLOYEE']).nullable().optional(),
      targetUserIds: z.array(id).max(100).default([]),
    })
    .parse(req.body);
  const created = await transaction(async (tx) => {
    const users = await tx.user.findMany({
      where: {
        stationId: req.user!.stationId,
        isActive: true,
        ...(input.targetRole ? { role: input.targetRole } : {}),
        ...(input.targetUserIds.length ? { id: { in: input.targetUserIds } } : {}),
      },
      select: { id: true },
    });
    if (input.targetUserIds.length)
      assert(
        (await tx.user.count({
          where: { stationId: req.user!.stationId, id: { in: input.targetUserIds } },
        })) === new Set(input.targetUserIds).size,
        'Invalid announcement recipients.',
      );
    const announcement = await tx.announcement.create({
      data: {
        stationId: req.user!.stationId,
        authorId: req.user!.id,
        title: input.title,
        message: input.message,
        important: input.important,
        targetRole: input.targetRole || null,
        targetUserIdsJson: JSON.stringify([...new Set(input.targetUserIds)]),
      },
    });
    for (const u of users)
      await notify(
        tx,
        u.id,
        input.title,
        input.important
          ? 'Important station announcement: acknowledgement requested.'
          : input.message.slice(0, 160),
        '/announcements',
      );
    await audit(
      tx,
      req.user!,
      'ANNOUNCEMENT_CREATED',
      'Announcement',
      announcement.id,
      undefined,
      announcement,
    );
    return announcement;
  });
  res.status(201).json(created);
});
announcementsRouter.post('/:id/acknowledge', async (req, res) => {
  const row = await transaction(async (tx) => {
    const a = await tx.announcement.findFirst({
      where: { id: String(req.params.id), stationId: req.user!.stationId },
    });
    assert(a, 'Announcement not found.', 404);
    const recipients = JSON.parse(a.targetUserIdsJson) as string[];
    assert(
      (!a.targetRole || a.targetRole === req.user!.role) &&
        (!recipients.length || recipients.includes(req.user!.id)),
      'This announcement is not addressed to you.',
      403,
    );
    return tx.announcementAcknowledgement.upsert({
      where: { announcementId_userId: { announcementId: a.id, userId: req.user!.id } },
      create: { announcementId: a.id, userId: req.user!.id },
      update: {},
    });
  });
  res.json(row);
});
