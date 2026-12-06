import { transaction } from './db.js';
import { notify } from './utils/audit.js';

/** Local, idempotent reminders. Nothing leaves the workstation. */
export async function processReminders() {
  await transaction(async (tx) => {
    const now = new Date();
    const soon = new Date(now.getTime() + 60 * 60_000);
    const stations = await tx.station.findMany({ select: { id: true } });
    for (const station of stations) {
      const tasks = await tx.task.findMany({
        where: {
          stationId: station.id,
          status: { notIn: ['COMPLETED', 'CANCELLED'] },
          dueAt: { lte: soon },
        },
        include: {
          assignments: {
            where: { status: { notIn: ['COMPLETED', 'CANCELLED'] } },
            include: { employee: { select: { userId: true } } },
          },
        },
      });
      for (const task of tasks) {
        const key = `reminder:task:${task.id}:${task.dueAt!.toISOString()}`;
        if (
          await tx.appSetting.findUnique({
            where: { stationId_key: { stationId: station.id, key } },
          })
        )
          continue;
        for (const a of task.assignments)
          await notify(
            tx,
            a.employee.userId,
            task.dueAt! < now ? 'Task is overdue' : 'Task deadline approaching',
            task.title,
            '/tasks',
          );
        await tx.appSetting.create({
          data: { stationId: station.id, key, value: now.toISOString() },
        });
      }
    }
    await tx.session.deleteMany({ where: { expiresAt: { lt: now } } });
  });
}
