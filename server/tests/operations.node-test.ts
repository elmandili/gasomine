/**
 * Run: npx tsx --test server/tests/operations.node-test.ts (from repository root).
 * Uses an online backup of the existing migrated SQLite schema, never writes to
 * the source database, and removes only its own temporary copy afterwards.
 * Source: OPERATIONS_TEST_SOURCE_DB, then DATABASE_URL, then prisma/dev.db.
 * Does not run migrations, reset, or the application seed.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import express, { type ErrorRequestHandler } from 'express';
import request from 'supertest';
import { z } from 'zod';
import type { AuthUser } from '../src/types.js';

await test(
  'employee operations integration (isolated SQLite copy)',
  { concurrency: false },
  async (t) => {
    const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const configuredSource = process.env.DATABASE_URL?.startsWith('file:')
      ? process.env.DATABASE_URL.slice(5)
      : './dev.db';
    const sourcePath = process.env.OPERATIONS_TEST_SOURCE_DB
      ? path.resolve(process.env.OPERATIONS_TEST_SOURCE_DB)
      : path.resolve(serverRoot, 'prisma', configuredSource);
    const tempRoot = process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Temp/opencode')
      : path.join(tmpdir(), 'opencode');
    await mkdir(tempRoot, { recursive: true });
    const directory = await mkdtemp(path.join(tempRoot, 'gsms-operations-'));
    const filename = path.join(directory, 'operations.db');
    const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
    try {
      await source.backup(filename);
    } finally {
      source.close();
    }
    const previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = `file:${filename.replaceAll('\\', '/')}`;
    const { prisma, transaction } = await import('../src/db.js');
    const createdUploads: string[] = [];
    t.after(async () => {
      await prisma.$disconnect();
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      await rm(directory, { recursive: true, force: true });
      for (const file of createdUploads) await rm(file, { force: true });
    });
    const attendance = await import('../src/modules/attendance/attendance.service.js');
    const shifts = await import('../src/modules/shifts/shifts.service.js');
    const tasks = await import('../src/modules/tasks/tasks.service.js');
    const handovers = await import('../src/modules/handovers/handovers.service.js');
    const suffix = randomUUID();
    const station = await prisma.station.create({
      data: { name: `Operations test ${suffix}`, timezone: 'UTC' },
    });
    const foreignStation = await prisma.station.create({
      data: { name: `Foreign test ${suffix}`, timezone: 'UTC' },
    });
    async function employee(
      role: AuthUser['role'],
      name: string,
      stationId = station.id,
    ): Promise<AuthUser> {
      const user = await prisma.user.create({
        data: {
          stationId,
          username: `${name}-${suffix}`,
          email: `${name}-${suffix}@operations.test`,
          fullName: name,
          role,
          passwordHash: 'TEST_HASH_MUST_NEVER_BE_EXPOSED',
          mustChangePassword: false,
        },
      });
      const profile = await prisma.employee.create({
        data: {
          stationId,
          userId: user.id,
          employeeCode: `TEST-${randomUUID()}`,
          phone: `PRIVATE_PHONE_${name}`,
          notes: `PRIVATE_NOTES_${name}`,
        },
      });
      return {
        id: user.id,
        stationId,
        username: user.username,
        email: user.email,
        fullName: name,
        role,
        isActive: true,
        mustChangePassword: false,
        employeeId: profile.id,
        sessionVersion: 1,
      };
    }
    const owner = await employee('OWNER', 'owner');
    const manager = await employee('MANAGER', 'manager');
    const a = await employee('EMPLOYEE', 'attendant-a');
    const b = await employee('EMPLOYEE', 'attendant-b');
    const unassigned = await employee('EMPLOYEE', 'unassigned');
    const foreign = await employee('EMPLOYEE', 'foreign', foreignStation.id);
    const now = Date.now();
    const startsAt = new Date(now - 60 * 60_000).toISOString();
    const endsAt = new Date(now + 4 * 60 * 60_000).toISOString();
    let shiftId = '';
    let completedShiftId = '';
    let attendanceA = '';
    let taskId = '';
    let templateId = '';

    function assertCoworkerPrivacy(value: unknown, actor: AuthUser): void {
      if (Array.isArray(value)) {
        for (const item of value) assertCoworkerPrivacy(item, actor);
        return;
      }
      if (!value || typeof value !== 'object') return;
      const record = value as Record<string, unknown>;
      if ('employeeCode' in record && 'user' in record && record.id !== actor.employeeId) {
        assert.deepEqual(
          Object.keys(record).sort(),
          ['id', 'position', 'employeeCode', 'user'].sort(),
          'Coworkers must be public employee projections.',
        );
        assert.deepEqual(
          Object.keys(record.user as object).sort(),
          ['id', 'fullName', 'role'].sort(),
          'Coworker users must not expose login, contact or account details.',
        );
      }
      for (const child of Object.values(record)) assertCoworkerPrivacy(child, actor);
    }

    await t.test('strict input validation and exact attendance/recurrence calculations', () => {
      assert.equal(
        shifts.openShiftInput.safeParse({ openingCash: '0', status: 'ACTIVE' }).success,
        false,
      );
      assert.equal(
        shifts.createShiftInput.safeParse({
          name: 'Test',
          startsAt: '2026-01-01T12:00:00',
          endsAt,
          employeeIds: [a.employeeId!],
        }).success,
        false,
      );
      assert.equal(
        tasks.createTaskInput.safeParse({
          title: 'Test',
          priority: 'MEDIUM',
          employeeIds: [a.employeeId!, a.employeeId!],
          checklist: [],
        }).success,
        false,
      );
      const start = new Date('2026-01-01T08:00:00Z');
      const end = new Date('2026-01-01T18:00:00Z');
      assert.deepEqual(
        attendance.attendanceTotals(start, end, [
          {
            startsAt: new Date('2026-01-01T12:00:00Z'),
            endsAt: new Date('2026-01-01T12:30:00Z'),
          },
        ]),
        { workMinutes: 570, breakMinutes: 30 },
      );
      assert.throws(
        () => attendance.attendanceTotals(start, end, [{ startsAt: start, endsAt: null }]),
        /active break/,
      );
      assert.throws(
        () =>
          attendance.attendanceTotals(start, end, [
            { startsAt: start, endsAt: new Date('2026-01-01T10:00:00Z') },
            {
              startsAt: new Date('2026-01-01T09:00:00Z'),
              endsAt: new Date('2026-01-01T11:00:00Z'),
            },
          ]),
        /overlap/,
      );
      assert.equal(
        tasks.recurrencePeriod(new Date('2026-12-06T23:30:00Z'), 'Asia/Tokyo', 'WEEKLY'),
        '2026-12-07',
      );
      assert.equal(tasks.aggregateTaskStatus(['COMPLETED', 'TODO'], null), 'IN_PROGRESS');
      assert.equal(tasks.aggregateTaskStatus(['COMPLETED', 'COMPLETED'], null), 'COMPLETED');
    });

    await t.test(
      'schedule authorization, station scoping, assignment and overlap guards',
      async () => {
        await assert.rejects(
          shifts.createShift(a, {
            name: 'Forbidden',
            startsAt,
            endsAt,
            employeeIds: [a.employeeId!],
          }),
          /permission/,
        );
        await assert.rejects(
          shifts.createShift(manager, {
            name: 'Foreign employee',
            startsAt,
            endsAt,
            employeeIds: [foreign.employeeId!],
          }),
          /belong to this station/,
        );
        const shift = await shifts.createShift(manager, {
          name: 'Operations test shift',
          startsAt,
          endsAt,
          employeeIds: [a.employeeId!, b.employeeId!],
        });
        shiftId = shift.id;
        await assert.rejects(
          shifts.createShift(manager, {
            name: 'Overlap',
            startsAt,
            endsAt,
            employeeIds: [a.employeeId!],
          }),
          /overlapping/,
        );
        await assert.rejects(
          shifts.openShift(unassigned, shiftId, { openingCash: '0' }),
          /not assigned/,
        );
        await assert.rejects(shifts.getShiftSummary(foreign, shiftId), /not found/);
        assert.deepEqual(await shifts.listShifts(unassigned), []);
      },
    );

    await t.test('shift tasks enforce assignment and cannot start before opening', async () => {
      await assert.rejects(
        tasks.createTask(manager, {
          title: 'Invalid shift assignment',
          priority: 'MEDIUM',
          employeeIds: [unassigned.employeeId!],
          checklist: [],
          shiftId,
        }),
        /not assigned/,
      );
      await assert.rejects(
        tasks.createTask(manager, {
          title: 'Foreign image',
          priority: 'MEDIUM',
          employeeIds: [a.employeeId!],
          checklist: [],
          referenceImage: `/api/uploads/${foreign.stationId}--${foreign.id}--other.png`,
        }),
        /uploaded to this station/,
      );
      const task = await tasks.createTask(manager, {
        title: 'Safety checklist',
        priority: 'HIGH',
        employeeIds: [a.employeeId!, b.employeeId!],
        checklist: ['Check extinguishers', 'Check spill kit'],
        shiftId,
      });
      taskId = task.id;
      await assert.rejects(
        tasks.progressTask(a, taskId, { status: 'IN_PROGRESS', checklist: [] }),
        /scheduled shift/,
      );
      const template = await tasks.createTemplate(manager, {
        name: 'Daily safety',
        instructions: 'Daily inspection',
        checklist: ['Inspect site'],
        recurrence: 'DAILY',
      });
      templateId = template.id;
      const opened = await shifts.openShift(a, shiftId, { openingCash: '0' });
      assertCoworkerPrivacy(opened, a);
      const coworker = opened.assignments.find(
        (assignment) => assignment.employeeId === b.employeeId,
      )!.employee;
      assert.deepEqual(
        Object.keys(coworker).sort(),
        ['id', 'position', 'employeeCode', 'user'].sort(),
      );
      await assert.rejects(shifts.openShift(a, shiftId, { openingCash: '0' }), /scheduled shift/);
      assert.equal(await prisma.task.count({ where: { templateId } }), 1);
      assert.deepEqual(await tasks.generateRecurringTasks(manager, shiftId), []);
      assert.equal(await prisma.task.count({ where: { templateId } }), 1);
    });

    await t.test(
      'clock-in and break races cannot create duplicates; clock-out ends active break',
      async () => {
        await assert.rejects(attendance.clockIn(unassigned, { shiftId }), /not assigned/);
        const attempts = await Promise.allSettled([
          attendance.clockIn(a, { shiftId }),
          attendance.clockIn(a, { shiftId }),
        ]);
        assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 1);
        const record = await prisma.attendance.findFirstOrThrow({
          where: { employeeId: a.employeeId!, shiftId },
        });
        attendanceA = record.id;
        const breaks = await Promise.allSettled([
          attendance.startBreak(a),
          attendance.startBreak(a),
        ]);
        assert.equal(breaks.filter((result) => result.status === 'fulfilled').length, 1);
        const ended = await attendance.clockOut(a);
        assert(ended.clockOut);
        assert(ended.breaks.every((pause) => pause.endsAt));
        await assert.rejects(attendance.clockOut(a), /not clocked in/);
        const resumed = await attendance.clockIn(a, { shiftId });
        assert.notEqual(resumed.id, ended.id);
        assert(resumed.clockIn >= ended.clockOut!);
        await assert.rejects(attendance.clockIn(a, { shiftId }), /already clocked in/);
        const secondEnded = await attendance.clockOut(a);
        assert.equal(
          await prisma.attendance.count({ where: { employeeId: a.employeeId!, shiftId } }),
          2,
        );
        await assert.rejects(
          attendance.correctAttendance(manager, secondEnded.id, {
            clockIn: record.clockIn.toISOString(),
            clockOut: secondEnded.clockOut!.toISOString(),
            reason: 'Invalid overlapping correction',
          }),
          /overlap/,
        );
        await attendance.clockIn(b, { shiftId });
        await assert.rejects(attendance.endBreak(b), /no active break/);
        assert.equal(
          (await attendance.listAttendance(a)).every((item) => item.employeeId === a.employeeId),
          true,
        );
        assert.deepEqual(await attendance.listAttendance(foreign), []);
      },
    );

    await t.test(
      'corrections are reasoned, manager-only, owner-protected and non-overlapping',
      async () => {
        const record = await prisma.attendance.findUniqueOrThrow({ where: { id: attendanceA } });
        const input = {
          clockIn: new Date(record.clockIn.getTime() - 1000).toISOString(),
          clockOut: record.clockOut!.toISOString(),
          reason: 'Corrected clock discrepancy',
        };
        await assert.rejects(attendance.correctAttendance(a, attendanceA, input), /permission/);
        await assert.rejects(
          attendance.correctAttendance(foreign, attendanceA, input),
          /permission/,
        );
        const corrected = await attendance.correctAttendance(manager, attendanceA, input);
        assert.equal(corrected.correctionReason, input.reason);
        const ownerRecord = await prisma.attendance.create({
          data: {
            employeeId: owner.employeeId!,
            clockIn: new Date(now - 20_000),
            clockOut: new Date(now - 10_000),
          },
        });
        await assert.rejects(
          attendance.correctAttendance(manager, ownerRecord.id, {
            clockIn: ownerRecord.clockIn.toISOString(),
            clockOut: ownerRecord.clockOut!.toISOString(),
            reason: 'Manager owner change',
          }),
          /owner/,
        );
        const before = await prisma.attendance.findUniqueOrThrow({ where: { id: attendanceA } });
        const request = await attendance.createAttendanceRequest(a, {
          type: 'CORRECTION',
          startsAt: new Date(now - 60_000).toISOString(),
          endsAt: new Date(now - 30_000).toISOString(),
          reason: 'Forgot original clock time',
        });
        await assert.rejects(
          attendance.createAttendanceRequest(a, {
            type: 'CORRECTION',
            startsAt: request.startsAt.toISOString(),
            endsAt: request.endsAt.toISOString(),
            reason: 'Duplicate clock correction',
          }),
          /overlapping/,
        );
        await attendance.reviewAttendanceRequest(manager, request.id, {
          status: 'APPROVED',
          reviewNote: 'Use the correction form after verification',
        });
        assert.deepEqual(
          await prisma.attendance.findUniqueOrThrow({ where: { id: attendanceA } }),
          before,
        );
        await assert.rejects(
          attendance.reviewAttendanceRequest(manager, request.id, { status: 'REJECTED' }),
          /already been reviewed/,
        );
        const ownRequest = await attendance.createAttendanceRequest(manager, {
          type: 'ABSENCE',
          startsAt: new Date(now + 86_400_000).toISOString(),
          endsAt: new Date(now + 2 * 86_400_000).toISOString(),
          reason: 'Planned leave',
        });
        await assert.rejects(
          attendance.reviewAttendanceRequest(manager, ownRequest.id, { status: 'APPROVED' }),
          /own attendance request/,
        );
      },
    );

    await t.test(
      'daily overtime accumulates 4h + 6h across sessions and correction audits later allocations without touching cash',
      async () => {
        const anchor = Date.now();
        // At least eleven hours have elapsed on this chosen local day regardless
        // of when the test runs; both historical sessions remain on that one day.
        const timezone = new Date(anchor).getUTCHours() >= 11 ? 'UTC' : 'Etc/GMT-12';
        const overtimeStation = await prisma.station.create({
          data: { name: `Daily overtime ${suffix}`, timezone, dailyWorkMinutes: 480 },
        });
        const worker = await employee('EMPLOYEE', 'overtime-worker', overtimeStation.id);
        const reviewer = await employee('MANAGER', 'overtime-reviewer', overtimeStation.id);
        const firstStart = new Date(anchor - 11 * 3_600_000);
        const firstEnd = new Date(anchor - 7 * 3_600_000);
        const financialShift = await prisma.shift.create({
          data: {
            stationId: overtimeStation.id,
            name: 'Locked financial snapshot',
            startsAt: firstStart,
            endsAt: firstEnd,
            status: 'COMPLETED',
            responsibleEmployeeId: worker.employeeId,
            openedAt: firstStart,
            closedAt: firstEnd,
            openingCashMinor: 1000,
            expectedCashMinor: 1000,
            actualCashMinor: 1000,
            discrepancyMinor: 0,
            assignments: { create: { employeeId: worker.employeeId! } },
          },
        });
        const first = await prisma.attendance.create({
          data: {
            employeeId: worker.employeeId!,
            shiftId: financialShift.id,
            clockIn: firstStart,
            clockOut: firstEnd,
            workMinutes: 240,
          },
        });
        const second = await prisma.attendance.create({
          data: { employeeId: worker.employeeId!, clockIn: new Date(anchor - 6 * 3_600_000) },
        });
        const untouched = await prisma.attendance.create({
          data: {
            employeeId: worker.employeeId!,
            clockIn: new Date(anchor - 72 * 3_600_000),
            clockOut: new Date(anchor - 63 * 3_600_000),
            workMinutes: 540,
            overtimeMinutes: 60,
          },
        });
        const ended = await attendance.clockOut(worker);
        assert.equal(ended.id, second.id);
        assert.equal(ended.workMinutes, 360);
        assert.equal(ended.overtimeMinutes, 120);
        assert.equal(
          (await prisma.attendance.findUniqueOrThrow({ where: { id: first.id } })).overtimeMinutes,
          0,
        );
        const clockOutAudit = await prisma.auditLog.findFirstOrThrow({
          where: { entityId: second.id, action: 'ATTENDANCE_CLOCK_OUT' },
        });
        assert.equal(JSON.parse(clockOutAudit.newValues!).overtimeMinutes, 120);
        const corrected = await attendance.correctAttendance(reviewer, first.id, {
          clockIn: firstStart.toISOString(),
          clockOut: new Date(firstStart.getTime() + 2 * 3_600_000).toISOString(),
          reason: 'Verified first session was two hours, not four',
        });
        assert.equal(corrected.workMinutes, 120);
        assert.equal(corrected.overtimeMinutes, 0);
        const reallocated = await prisma.attendance.findUniqueOrThrow({ where: { id: second.id } });
        assert.equal(reallocated.workMinutes, 360);
        assert.equal(reallocated.overtimeMinutes, 0);
        const derivedAudit = await prisma.auditLog.findFirstOrThrow({
          where: {
            entityId: second.id,
            action: 'ATTENDANCE_OVERTIME_RECALCULATE',
            reason: { contains: corrected.correctionReason! },
          },
        });
        assert.equal(JSON.parse(derivedAudit.previousValues!).overtimeMinutes, 120);
        assert.equal(JSON.parse(derivedAudit.newValues!).overtimeMinutes, 0);
        assert.deepEqual(
          await prisma.shift.findUniqueOrThrow({ where: { id: financialShift.id } }),
          financialShift,
        );
        assert.deepEqual(
          await prisma.attendance.findUniqueOrThrow({ where: { id: untouched.id } }),
          untouched,
        );
      },
    );

    await t.test(
      'overtime uses the local clock-in day across DST/overnight work and recomputes both days when a correction moves a session',
      async () => {
        const overtimeStation = await prisma.station.create({
          data: {
            name: `Overnight overtime ${suffix}`,
            timezone: 'America/New_York',
            dailyWorkMinutes: 480,
          },
        });
        const worker = await employee('EMPLOYEE', 'overnight-worker', overtimeStation.id);
        const reviewer = await employee('MANAGER', 'overnight-reviewer', overtimeStation.id);
        async function session(clockIn: string, clockOut: string) {
          return prisma.attendance.create({
            data: {
              employeeId: worker.employeeId!,
              clockIn: new Date(clockIn),
              clockOut: new Date(clockOut),
              workMinutes: (Date.parse(clockOut) - Date.parse(clockIn)) / 60_000,
            },
          });
        }
        // March 8, 2026 is a 23-hour local day (spring-forward). The late
        // session starts March 8 locally but March 9 UTC, and ends next local day.
        const first = await session('2026-03-08T05:00:00Z', '2026-03-08T09:00:00Z');
        const second = await session('2026-03-08T10:00:00Z', '2026-03-08T16:00:00Z');
        const overnight = await session('2026-03-09T02:00:00Z', '2026-03-09T05:00:00Z');
        const untouched = await session('2026-03-09T06:00:00Z', '2026-03-09T10:00:00Z');
        const destination = await session('2026-03-10T09:00:00Z', '2026-03-10T16:00:00Z');
        await attendance.correctAttendance(reviewer, first.id, {
          clockIn: first.clockIn.toISOString(),
          clockOut: first.clockOut!.toISOString(),
          reason: 'Verify original daily allocation',
        });
        assert.equal(
          (await prisma.attendance.findUniqueOrThrow({ where: { id: second.id } })).overtimeMinutes,
          120,
        );
        assert.equal(
          (await prisma.attendance.findUniqueOrThrow({ where: { id: overnight.id } }))
            .overtimeMinutes,
          180,
        );
        assert.deepEqual(
          await prisma.attendance.findUniqueOrThrow({ where: { id: untouched.id } }),
          untouched,
        );
        // Moving the first 4h session to March 10 must recalculate March 8's
        // remaining 9h AND March 10's 11h, but never the unrelated March 9.
        await attendance.correctAttendance(reviewer, first.id, {
          clockIn: '2026-03-10T04:00:00Z',
          clockOut: '2026-03-10T08:00:00Z',
          reason: 'Session belonged to a different local business day',
        });
        assert.equal(
          (await prisma.attendance.findUniqueOrThrow({ where: { id: second.id } })).overtimeMinutes,
          0,
        );
        assert.equal(
          (await prisma.attendance.findUniqueOrThrow({ where: { id: overnight.id } }))
            .overtimeMinutes,
          60,
        );
        assert.equal(
          (await prisma.attendance.findUniqueOrThrow({ where: { id: destination.id } }))
            .overtimeMinutes,
          180,
        );
        assert.deepEqual(
          await prisma.attendance.findUniqueOrThrow({ where: { id: untouched.id } }),
          untouched,
        );
        for (const id of [second.id, overnight.id, destination.id]) {
          const log = await prisma.auditLog.findFirstOrThrow({
            where: {
              entityId: id,
              action: 'ATTENDANCE_OVERTIME_RECALCULATE',
              reason: { contains: 'Session belonged to a different local business day' },
            },
          });
          assert.notEqual(
            JSON.parse(log.previousValues!).overtimeMinutes,
            JSON.parse(log.newValues!).overtimeMinutes,
          );
        }
      },
    );

    await t.test(
      'task progress is own-assignment only and completion requires every checklist item',
      async () => {
        await assert.rejects(
          tasks.progressTask(unassigned, taskId, {
            status: 'COMPLETED',
            checklist: ['Check extinguishers', 'Check spill kit'],
          }),
          /not assigned/,
        );
        await assert.rejects(
          tasks.progressTask(a, taskId, {
            status: 'COMPLETED',
            checklist: ['Check extinguishers'],
          }),
          /every required checklist/,
        );
        await assert.rejects(
          tasks.progressTask(a, taskId, {
            status: 'COMPLETED',
            checklist: ['Check extinguishers', 'Check spill kit'],
            evidenceImage: `/api/uploads/${station.id}--${b.id}--other.png`,
          }),
          /uploaded to this station/,
        );
        await tasks.progressTask(a, taskId, {
          status: 'IN_PROGRESS',
          checklist: ['Check extinguishers'],
          comment: 'Checking equipment',
        });
        const persistedProgress = (await tasks.listTasks(a)).find((task) => task.id === taskId)!;
        assert.deepEqual(persistedProgress.assignments[0].checklist, ['Check extinguishers']);
        assert.equal(persistedProgress.assignments[0].checklistJson, '["Check extinguishers"]');
        assert.deepEqual(
          (await tasks.listTasks(b)).find((task) => task.id === taskId)!.assignments[0].checklist,
          [],
        );
        await assert.rejects(
          tasks.updateTask(manager, taskId, { employeeIds: [b.employeeId!] }),
          /started a task/,
        );
        const afterA = await tasks.progressTask(a, taskId, {
          status: 'COMPLETED',
          checklist: ['Check extinguishers', 'Check spill kit'],
          notes: 'All equipment checked',
        });
        assertCoworkerPrivacy(afterA, a);
        assert.equal(afterA.status, 'IN_PROGRESS');
        assert.equal(afterA.assignments.length, 1);
        assert.equal(afterA.assignments[0].employeeId, a.employeeId);
        assert.equal(afterA.completions.length, 1);
        const forB = (await tasks.listTasks(b)).find((task) => task.id === taskId)!;
        assert.equal(forB.assignments.length, 1);
        assert.equal(forB.completions.length, 0);
        assert.deepEqual(await tasks.listTasks(unassigned), []);
        await assert.rejects(
          tasks.updateTask(manager, taskId, { status: 'COMPLETED' }),
          /Every assignee/,
        );
        const afterB = await tasks.progressTask(b, taskId, {
          status: 'COMPLETED',
          checklist: ['Check spill kit', 'Check extinguishers'],
        });
        assert.equal(afterB.status, 'COMPLETED');
        await assert.rejects(
          tasks.progressTask(a, taskId, { status: 'IN_PROGRESS', checklist: [] }),
          /read-only/,
        );
        await assert.rejects(
          tasks.updateTask(manager, taskId, { title: 'Changed final task' }),
          /read-only/,
        );
      },
    );

    await t.test(
      'closing locks financial snapshots but allows authorized audited attendance corrections',
      async () => {
        await attendance.startBreak(b);
        const closed = await shifts.closeShift(a, shiftId, { actualCash: '0', confirm: true });
        completedShiftId = shiftId;
        assert.equal(closed.status, 'COMPLETED');
        assertCoworkerPrivacy(closed, a);
        const record = await prisma.attendance.findFirstOrThrow({
          where: { employeeId: b.employeeId!, shiftId },
          include: { breaks: true },
        });
        assert(record.clockOut);
        assert(record.breaks.every((pause) => pause.endsAt));
        await assert.rejects(shifts.openShift(a, shiftId, { openingCash: '0' }), /scheduled shift/);
        await assert.rejects(
          shifts.updateShift(manager, shiftId, { name: 'Changed closed shift' }),
          /scheduled shifts/,
        );
        await assert.rejects(
          shifts.updateShift(manager, shiftId, { employeeIds: [a.employeeId!] }),
          /scheduled shifts/,
        );
        await assert.rejects(
          shifts.cancelShift(manager, shiftId, { reason: 'Invalid completed cancellation' }),
          /scheduled shifts/,
        );
        await assert.rejects(tasks.generateRecurringTasks(manager, shiftId), /active shift/);
        const recordA = await prisma.attendance.findUniqueOrThrow({ where: { id: attendanceA } });
        const shiftBeforeCorrection = await prisma.shift.findUniqueOrThrow({
          where: { id: shiftId },
        });
        const corrected = await attendance.correctAttendance(manager, attendanceA, {
          clockIn: new Date(recordA.clockIn.getTime() - 60_000).toISOString(),
          clockOut: recordA.clockOut!.toISOString(),
          reason: 'Verified closed-shift attendance correction',
        });
        assert.equal(corrected.correctionReason, 'Verified closed-shift attendance correction');
        assert.deepEqual(
          await prisma.shift.findUniqueOrThrow({ where: { id: shiftId } }),
          shiftBeforeCorrection,
        );
        const correctionAudit = await prisma.auditLog.findFirstOrThrow({
          where: {
            entityId: attendanceA,
            action: 'ATTENDANCE_CORRECT',
            reason: corrected.correctionReason,
          },
        });
        assert(correctionAudit.previousValues);
        assert(correctionAudit.newValues);
        await assert.rejects(
          attendance.correctAttendance(manager, attendanceA, {
            clockIn: corrected.clockIn.toISOString(),
            reason: ' ',
          }),
          /explanation/,
        );
        const recurring = await prisma.task.findFirstOrThrow({ where: { templateId } });
        await assert.rejects(
          tasks.progressTask(a, recurring.id, { status: 'COMPLETED', checklist: ['Inspect site'] }),
          /read-only/,
        );
      },
    );

    let pendingExpenseId = '';
    await t.test(
      'cash reconciliation uses gross cash, original-shift refunds, approved till expenses and withdrawals only',
      async () => {
        const shift = await shifts.createShift(manager, {
          name: 'Cash workflow shift',
          startsAt,
          endsAt,
          employeeIds: [a.employeeId!, b.employeeId!],
        });
        shiftId = shift.id;
        await shifts.openShift(a, shiftId, { openingCash: '100' });
        const fuel = await prisma.fuelType.create({
          data: {
            stationId: station.id,
            name: `Test fuel ${suffix}`,
            currentPriceTenThousandths: 10000,
          },
        });
        const tank = await prisma.fuelTank.create({
          data: {
            stationId: station.id,
            fuelTypeId: fuel.id,
            name: 'Test tank',
            capacityMl: 1_000_000,
            openingStockMl: 1_000_000,
            minimumStockMl: 0,
          },
        });
        for (const [method, totalMinor, reversed] of [
          ['CASH', 10_000, false],
          ['CASH', 5_000, true],
          ['CARD', 7_000, false],
          ['CARD', 2_000, true],
          ['CREDIT', 3_000, false],
          ['OTHER', 1_000, false],
        ] as const) {
          const sale = await prisma.sale.create({
            data: {
              employeeId: a.employeeId!,
              shiftId,
              fuelTypeId: fuel.id,
              tankId: tank.id,
              reference: randomUUID(),
              volumeMl: 1000,
              unitPriceTenThousandths: 10000,
              totalMinor,
              paymentMethod: method,
              occurredAt: new Date(),
            },
          });
          if (reversed)
            await prisma.saleReversal.create({
              data: {
                saleId: sale.id,
                reason: 'Test original-shift refund',
                reversedById: manager.id,
                refundFromShiftId: shiftId,
              },
            });
        }
        for (const [paymentMethod, paidFromTill, status, amountMinor] of [
          ['CASH', true, 'APPROVED', 2000],
          ['CARD', false, 'APPROVED', 5000],
          ['CASH', false, 'APPROVED', 3000],
          ['CASH', true, 'REJECTED', 4000],
          ['CASH', true, 'PENDING', 1000],
        ] as const) {
          const expense = await prisma.expense.create({
            data: {
              stationId: station.id,
              employeeId: b.employeeId!,
              shiftId,
              category: 'Test',
              description: 'Cash calculation test',
              amountMinor,
              paymentMethod,
              paidFromTill,
              status,
              spentAt: new Date(),
            },
          });
          if (status === 'PENDING') pendingExpenseId = expense.id;
        }
        await assert.rejects(
          shifts.cashWithdrawal(a, shiftId, { amount: '10', reason: 'Employee withdrawal' }),
          /permission/,
        );
        await assert.rejects(
          shifts.cashWithdrawal(manager, shiftId, {
            amount: '1000',
            reason: 'Excessive withdrawal',
          }),
          /exceeds available/,
        );
        await shifts.cashWithdrawal(manager, shiftId, {
          amount: '10',
          reason: 'Bank deposit withdrawal',
        });
        const summary = await transaction((tx) => shifts.shiftSummary(tx, shiftId, manager));
        assert.equal(summary.salesMinor, 21_000);
        assert.equal(summary.cashSalesMinor, 15_000);
        assert.equal(summary.cardSalesMinor, 7_000);
        assert.equal(summary.creditSalesMinor, 3_000);
        assert.equal(summary.otherSalesMinor, 1_000);
        assert.equal(summary.cashRefundsMinor, 5_000);
        assert.equal(summary.cashExpensesMinor, 2_000);
        assert.equal(summary.cashWithdrawalsMinor, 1_000);
        assert.equal(summary.expectedCashMinor, 17_000);
        assert.equal(summary.pendingExpenseCount, 1);
        assert.equal(summary.pendingExpenses.length, 1);
        assert.equal(summary.pendingExpenses[0].id, pendingExpenseId);
        assert.equal(summary.pendingExpenses[0].description, 'Cash calculation test');
        const ownerSummary = await shifts.getShiftSummary(owner, shiftId);
        assert.equal(ownerSummary.pendingExpenseCount, 1);
        assert.deepEqual(ownerSummary.pendingExpenses, summary.pendingExpenses);
        const employeeSummary = await shifts.getShiftSummary(a, shiftId);
        assertCoworkerPrivacy(employeeSummary, a);
        assert.equal(employeeSummary.pendingExpenseCount, 1);
        assert.deepEqual(employeeSummary.pendingExpenses, []);
        assert(!JSON.stringify(employeeSummary).includes(pendingExpenseId));
        assert(!JSON.stringify(employeeSummary).includes('Cash calculation test'));
        const submitterSummary = await shifts.getShiftSummary(b, shiftId);
        assert.equal(submitterSummary.pendingExpenseCount, 1);
        assert.equal(submitterSummary.pendingExpenses.length, 1);
        assert.equal(submitterSummary.pendingExpenses[0].id, pendingExpenseId);
        assert.equal(submitterSummary.pendingExpenses[0].amountMinor, 1_000);
        await assert.rejects(
          handovers.createHandover(a, {
            shiftId,
            incomingEmployeeId: b.employeeId!,
            cash: '170',
            notes: 'Pending expense handover',
          }),
          /pending till expense/,
        );
        const beforeLogs = await prisma.auditLog.count({ where: { stationId: station.id } });
        await assert.rejects(
          shifts.closeShift(a, shiftId, { actualCash: '170', confirm: true }),
          /pending expense/,
        );
        assert.equal(await prisma.auditLog.count({ where: { stationId: station.id } }), beforeLogs);
        assert.equal(
          (await prisma.shift.findUniqueOrThrow({ where: { id: shiftId } })).status,
          'ACTIVE',
        );
        await prisma.expense.update({
          where: { id: pendingExpenseId },
          data: { status: 'REJECTED' },
        });
      },
    );

    await t.test(
      'outgoing/incoming confirmations, rejection, pending blocking and accepted close are enforced',
      async () => {
        await attendance.clockIn(a, { shiftId });
        await attendance.clockIn(b, { shiftId });
        await assert.rejects(
          handovers.createHandover(a, {
            shiftId,
            incomingEmployeeId: foreign.employeeId!,
            cash: '170',
            notes: 'Foreign incoming employee',
          }),
          /belong to this station/,
        );
        await assert.rejects(
          handovers.createHandover(a, {
            shiftId,
            incomingEmployeeId: unassigned.employeeId!,
            cash: '170',
            notes: 'Unassigned incoming employee',
          }),
          /not assigned/,
        );
        await assert.rejects(
          handovers.createHandover(b, {
            shiftId,
            incomingEmployeeId: a.employeeId!,
            cash: '170',
            notes: 'Non-responsible submission',
          }),
          /responsible employee/,
        );
        await attendance.startBreak(a);
        await assert.rejects(
          handovers.createHandover(a, {
            shiftId,
            incomingEmployeeId: b.employeeId!,
            cash: '170',
            notes: 'Break submission',
          }),
          /active break/,
        );
        await attendance.endBreak(a);
        const first = await handovers.createHandover(a, {
          shiftId,
          incomingEmployeeId: b.employeeId!,
          cash: '170',
          notes: 'Cash counted and site inspected',
          pendingTasks: 'Daily safety task',
        });
        assertCoworkerPrivacy(first, a);
        assert.deepEqual(
          Object.keys(first.incomingEmployee).sort(),
          ['id', 'position', 'employeeCode', 'user'].sort(),
        );
        assert.equal(first.confirmations.length, 1);
        assert.equal(first.confirmations[0].employeeId, a.employeeId);
        await assert.rejects(
          shifts.closeShift(a, shiftId, { actualCash: '170', confirm: true }),
          /pending handover/,
        );
        await assert.rejects(
          handovers.confirmHandover(a, first.id, { accepted: true, cash: '170' }),
          /designated incoming/,
        );
        await assert.rejects(
          handovers.confirmHandover(b, first.id, { accepted: true, cash: '169' }),
          /differs/,
        );
        const rejected = await handovers.confirmHandover(b, first.id, {
          accepted: false,
          cash: '169',
          notes: 'Please recount the till',
        });
        assertCoworkerPrivacy(rejected, b);
        assert.equal(
          (await prisma.shift.findUniqueOrThrow({ where: { id: shiftId } })).status,
          'ACTIVE',
        );
        await assert.rejects(
          handovers.confirmHandover(b, first.id, { accepted: true, cash: '170' }),
          /already been confirmed/,
        );
        const second = await handovers.createHandover(a, {
          shiftId,
          incomingEmployeeId: b.employeeId!,
          cash: '170',
          notes: 'Recount completed together',
        });
        const accepted = await handovers.confirmHandover(b, second.id, {
          accepted: true,
          cash: '170',
          notes: 'Recount accepted',
        });
        assertCoworkerPrivacy(accepted, b);
        await assert.rejects(
          shifts.cashWithdrawal(manager, shiftId, { amount: '1', reason: 'After acceptance' }),
          /pending handover/,
        );
        await assert.rejects(
          shifts.closeShift(a, shiftId, {
            actualCash: '169',
            confirm: true,
            explanation: 'Different final count',
          }),
          /immutable accepted/,
        );
        await attendance.startBreak(a);
        const closed = await shifts.closeShift(a, shiftId, { actualCash: '170', confirm: true });
        assert.equal(closed.expectedCashMinor, 17_000);
        assert.equal(closed.actualCashMinor, 17_000);
        assert.equal(closed.discrepancyMinor, 0);
        assert.equal(
          (await prisma.handover.findUniqueOrThrow({ where: { id: second.id } })).status,
          'COMPLETED',
        );
        assert.equal(await prisma.attendance.count({ where: { shiftId, clockOut: null } }), 0);
        assert.deepEqual(await handovers.listHandovers(unassigned), []);
        await assert.rejects(
          handovers.createHandover(a, {
            shiftId,
            incomingEmployeeId: b.employeeId!,
            cash: '170',
            notes: 'Try reopening handover',
          }),
          /active shift/,
        );
      },
    );

    await t.test(
      'scheduled shift changes, cancellation and absence approval do not corrupt task history',
      async () => {
        const futureStart = new Date(now + 3 * 86_400_000).toISOString();
        const futureEnd = new Date(now + 3 * 86_400_000 + 8 * 60 * 60_000).toISOString();
        const scheduled = await shifts.createShift(manager, {
          name: 'Future shift',
          startsAt: futureStart,
          endsAt: futureEnd,
          employeeIds: [a.employeeId!, b.employeeId!],
        });
        const planned = await tasks.createTask(manager, {
          title: 'Future assigned work',
          priority: 'LOW',
          employeeIds: [a.employeeId!],
          checklist: [],
          shiftId: scheduled.id,
        });
        await assert.rejects(
          shifts.openShift(a, scheduled.id, { openingCash: '0' }),
          /scheduled period/,
        );
        await assert.rejects(
          shifts.updateShift(manager, scheduled.id, { employeeIds: [b.employeeId!] }),
          /linked task assignments/,
        );
        const absence = await attendance.createAttendanceRequest(a, {
          type: 'ABSENCE',
          startsAt: futureStart,
          endsAt: futureEnd,
          reason: 'Scheduled medical visit',
        });
        await assert.rejects(
          attendance.reviewAttendanceRequest(manager, absence.id, { status: 'APPROVED' }),
          /overlapping shifts/,
        );
        await tasks.updateTask(manager, planned.id, { status: 'CANCELLED' });
        await shifts.updateShift(manager, scheduled.id, { employeeIds: [b.employeeId!] });
        await attendance.reviewAttendanceRequest(manager, absence.id, { status: 'APPROVED' });
        await assert.rejects(
          shifts.updateShift(manager, scheduled.id, {
            employeeIds: [a.employeeId!, b.employeeId!],
          }),
          /approved absence/,
        );
        const secondTask = await tasks.createTask(manager, {
          title: 'Work to cancel with shift',
          priority: 'LOW',
          employeeIds: [b.employeeId!],
          checklist: [],
          shiftId: scheduled.id,
        });
        const cancelled = await shifts.cancelShift(manager, scheduled.id, {
          reason: 'Coverage no longer needed',
        });
        assert.equal(cancelled.status, 'CANCELLED');
        assert.equal(
          (await prisma.task.findUniqueOrThrow({ where: { id: secondTask.id } })).status,
          'CANCELLED',
        );
        await assert.rejects(
          shifts.updateShift(manager, scheduled.id, { name: 'Rescheduled cancelled shift' }),
          /scheduled shifts/,
        );
        await assert.rejects(
          shifts.openShift(b, scheduled.id, { openingCash: '0' }),
          /scheduled shift/,
        );
      },
    );

    await t.test(
      'cash discrepancies require explanations and later explanations preserve financial snapshots',
      async () => {
        const discrepancyShift = await shifts.createShift(manager, {
          name: 'Discrepancy shift',
          startsAt,
          endsAt,
          employeeIds: [a.employeeId!],
        });
        await shifts.openShift(a, discrepancyShift.id, { openingCash: '10' });
        await assert.rejects(
          shifts.closeShift(a, discrepancyShift.id, { actualCash: '9', confirm: true }),
          /Explain the cash discrepancy/,
        );
        const closed = await shifts.closeShift(a, discrepancyShift.id, {
          actualCash: '9',
          confirm: true,
          explanation: 'Coin count was short',
        });
        assert.equal(closed.discrepancyMinor, -100);
        await assert.rejects(
          shifts.explainDiscrepancy(a, discrepancyShift.id, { reason: 'Employee explanation' }),
          /permission/,
        );
        const explained = await shifts.explainDiscrepancy(manager, discrepancyShift.id, {
          reason: 'Reviewed and documented the shortage',
        });
        assert.equal(explained.actualCashMinor, closed.actualCashMinor);
        assert.equal(explained.expectedCashMinor, closed.expectedCashMinor);
        assert.equal(explained.discrepancyMinor, closed.discrepancyMinor);
        assert.equal(explained.closedAt?.toISOString(), closed.closedAt?.toISOString());
        assert.equal(explained.discrepancyExplanation, 'Reviewed and documented the shortage');
      },
    );

    await t.test(
      'a late transaction failure rolls back shift state, generated tasks, notifications and audit rows together',
      async () => {
        const malformed = await prisma.taskTemplate.create({
          data: {
            stationId: station.id,
            name: 'Malformed stored checklist',
            recurrence: 'DAILY',
            checklistJson: '{not-json',
          },
        });
        const scheduled = await shifts.createShift(manager, {
          name: 'Atomic open failure',
          startsAt,
          endsAt,
          employeeIds: [unassigned.employeeId!],
        });
        const logsBefore = await prisma.auditLog.count({ where: { stationId: station.id } });
        const noticesBefore = await prisma.notification.count({
          where: { user: { stationId: station.id } },
        });
        const tasksBefore = await prisma.task.count({ where: { stationId: station.id } });
        await assert.rejects(
          shifts.openShift(unassigned, scheduled.id, { openingCash: '20' }),
          /stored checklist is invalid/,
        );
        const unchanged = await prisma.shift.findUniqueOrThrow({ where: { id: scheduled.id } });
        assert.equal(unchanged.status, 'SCHEDULED');
        assert.equal(unchanged.openedAt, null);
        assert.equal(unchanged.responsibleEmployeeId, null);
        assert.equal(unchanged.openingCashMinor, 0);
        assert.equal(await prisma.auditLog.count({ where: { stationId: station.id } }), logsBefore);
        assert.equal(
          await prisma.notification.count({ where: { user: { stationId: station.id } } }),
          noticesBefore,
        );
        assert.equal(await prisma.task.count({ where: { stationId: station.id } }), tasksBefore);
        await tasks.updateTemplate(manager, malformed.id, { checklist: [], isActive: false });
        await shifts.cancelShift(manager, scheduled.id, { reason: 'Rollback test finished' });
      },
    );

    await t.test(
      'next-shift handovers require an adjacent assigned successor and expose only public eligibility',
      async () => {
        const outgoing = await shifts.createShift(manager, {
          name: 'Successor handover outgoing',
          startsAt,
          endsAt,
          employeeIds: [a.employeeId!],
        });
        const successor = await shifts.createShift(manager, {
          name: 'Adjacent successor',
          startsAt: endsAt,
          endsAt: new Date(Date.parse(endsAt) + 4 * 3_600_000).toISOString(),
          employeeIds: [unassigned.employeeId!],
        });
        const tooLate = await shifts.createShift(manager, {
          name: 'Too late successor',
          startsAt: new Date(Date.parse(endsAt) + 13 * 3_600_000).toISOString(),
          endsAt: new Date(Date.parse(endsAt) + 17 * 3_600_000).toISOString(),
          employeeIds: [b.employeeId!],
        });
        await shifts.openShift(a, outgoing.id, { openingCash: '10' });
        const eligible = await handovers.listEligibleHandoverEmployees(a, outgoing.id);
        assert(
          eligible.some(
            (entry) =>
              entry.employee.id === unassigned.employeeId &&
              entry.shift.id === successor.id &&
              !entry.sameShift,
          ),
        );
        assert(!eligible.some((entry) => entry.employee.id === b.employeeId));
        assertCoworkerPrivacy(eligible, a);
        await assert.rejects(
          handovers.createHandover(a, {
            shiftId: outgoing.id,
            incomingEmployeeId: b.employeeId!,
            cash: '9',
            notes: 'Unrelated later shift',
          }),
          /not assigned/,
        );
        const submitted = await handovers.createHandover(a, {
          shiftId: outgoing.id,
          incomingEmployeeId: unassigned.employeeId!,
          cash: '9',
          notes: 'Successor counted a shortage',
        });
        const accepted = await handovers.confirmHandover(unassigned, submitted.id, {
          accepted: true,
          cash: '9',
          notes: 'Both counted the same shortage',
        });
        assert.equal(accepted.status, 'ACCEPTED');
        assert.equal(accepted.confirmations.length, 2);
        assertCoworkerPrivacy(accepted, unassigned);
        const closed = await shifts.closeShift(a, outgoing.id, {
          actualCash: '9',
          confirm: true,
          explanation: 'Documented one-dirham shortage accepted by both employees',
        });
        assert.equal(closed.discrepancyMinor, -100);
        assert.equal(
          (await prisma.shift.findUniqueOrThrow({ where: { id: successor.id } })).status,
          'SCHEDULED',
        );
        await shifts.cancelShift(manager, successor.id, { reason: 'Successor test complete' });
        await shifts.cancelShift(manager, tooLate.id, { reason: 'Late shift test complete' });
      },
    );

    await t.test(
      'managers transfer or cancel closed-shift unfinished tasks without changing old evidence or cash snapshots',
      async () => {
        const original = await shifts.createShift(manager, {
          name: 'Carry-forward origin',
          startsAt,
          endsAt,
          employeeIds: [a.employeeId!, b.employeeId!],
        });
        await shifts.openShift(a, original.id, { openingCash: '0' });
        const moving = await tasks.createTask(manager, {
          title: 'Carry-forward task',
          priority: 'HIGH',
          shiftId: original.id,
          employeeIds: [a.employeeId!, b.employeeId!],
          checklist: ['First', 'Second'],
        });
        const cancelling = await tasks.createTask(manager, {
          title: 'Cancel historical open work',
          priority: 'LOW',
          shiftId: original.id,
          employeeIds: [b.employeeId!],
          checklist: [],
        });
        await tasks.progressTask(a, moving.id, {
          status: 'COMPLETED',
          checklist: ['First', 'Second'],
          notes: 'Original team evidence',
        });
        await tasks.progressTask(b, moving.id, {
          status: 'IN_PROGRESS',
          checklist: ['First'],
          comment: 'Original partial progress',
        });
        await shifts.closeShift(a, original.id, { actualCash: '0', confirm: true });
        const financialSnapshot = await prisma.shift.findUniqueOrThrow({
          where: { id: original.id },
        });
        const originalEvidence = await prisma.taskCompletion.findUniqueOrThrow({
          where: { taskId_employeeId: { taskId: moving.id, employeeId: a.employeeId! } },
        });
        await assert.rejects(
          tasks.progressTask(b, moving.id, { status: 'COMPLETED', checklist: ['First', 'Second'] }),
          /read-only/,
        );
        await assert.rejects(
          tasks.updateTask(manager, moving.id, { title: 'Silent historical edit' }),
          /transferred or cancelled/,
        );
        await assert.rejects(
          tasks.updateTask(a, moving.id, { shiftId: completedShiftId }),
          /permission/,
        );
        await tasks.updateTask(manager, cancelling.id, { status: 'CANCELLED' });
        const target = await shifts.createShift(manager, {
          name: 'Carry-forward target',
          startsAt,
          endsAt,
          employeeIds: [unassigned.employeeId!],
        });
        await shifts.openShift(unassigned, target.id, { openingCash: '0' });
        const transferred = await tasks.updateTask(manager, moving.id, {
          shiftId: target.id,
          employeeIds: [unassigned.employeeId!],
          dueAt: endsAt,
        });
        assert.equal(transferred.shiftId, target.id);
        const archived = transferred.assignments.find(
          (assignment) => assignment.employeeId === b.employeeId,
        )!;
        assert.equal(archived.status, 'CANCELLED');
        assert.deepEqual(archived.checklist, ['First']);
        assert.equal(archived.comment, 'Original partial progress');
        assert.deepEqual(
          await prisma.taskCompletion.findUniqueOrThrow({ where: { id: originalEvidence.id } }),
          originalEvidence,
        );
        await assert.rejects(
          tasks.progressTask(b, moving.id, { status: 'COMPLETED', checklist: ['First', 'Second'] }),
          /no longer assigned|read-only/,
        );
        const completed = await tasks.progressTask(unassigned, moving.id, {
          status: 'COMPLETED',
          checklist: ['First', 'Second'],
        });
        assert.equal(completed.status, 'COMPLETED');
        assert.deepEqual(
          await prisma.shift.findUniqueOrThrow({ where: { id: original.id } }),
          financialSnapshot,
        );
        const transferAudit = await prisma.auditLog.findFirstOrThrow({
          where: { entityId: moving.id, action: 'TASK_TRANSFER' },
        });
        assert(transferAudit.previousValues?.includes(original.id));
        assert(transferAudit.newValues?.includes(target.id));
        await shifts.closeShift(unassigned, target.id, { actualCash: '0', confirm: true });
      },
    );

    await t.test(
      'read-time overdue status and status filters include untouched due tasks',
      async () => {
        const task = await tasks.createTask(manager, {
          title: 'Untouched overdue task',
          priority: 'MEDIUM',
          employeeIds: [a.employeeId!],
          checklist: [],
          dueAt: new Date(Date.now() + 60_000).toISOString(),
        });
        await prisma.task.update({
          where: { id: task.id },
          data: { dueAt: new Date(Date.now() - 60_000) },
        });
        const overdue = (await tasks.listTasks(a, { status: 'OVERDUE' })).find(
          (item) => item.id === task.id,
        )!;
        assert(overdue);
        assert.equal(overdue.status, 'OVERDUE');
        assert.equal(overdue.assignments[0].status, 'OVERDUE');
        assert(!(await tasks.listTasks(a, { status: 'TODO' })).some((item) => item.id === task.id));
        assert.equal(
          (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status,
          'TODO',
        );
      },
    );

    await t.test(
      'task reference and evidence attachments require an existing owned uploaded file',
      async () => {
        const absent = `/api/uploads/${station.id}--${manager.id}--${randomUUID()}.png`;
        await assert.rejects(
          tasks.createTask(manager, {
            title: 'Missing reference',
            priority: 'LOW',
            employeeIds: [a.employeeId!],
            checklist: [],
            referenceImage: absent,
          }),
          /does not exist/,
        );
        const uploadDir = path.join(serverRoot, 'uploads');
        await mkdir(uploadDir, { recursive: true });
        const referenceName = `${station.id}--${manager.id}--${randomUUID()}.png`;
        const evidenceName = `${station.id}--${a.id}--${randomUUID()}.png`;
        for (const name of [referenceName, evidenceName]) {
          const file = path.join(uploadDir, name);
          createdUploads.push(file);
          await writeFile(
            file,
            Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
              'base64',
            ),
            { flag: 'wx' },
          );
        }
        const attached = await tasks.createTask(manager, {
          title: 'Existing uploaded reference',
          priority: 'LOW',
          employeeIds: [a.employeeId!],
          checklist: [],
          referenceImage: `/api/uploads/${referenceName}`,
        });
        await assert.rejects(
          tasks.progressTask(a, attached.id, {
            status: 'COMPLETED',
            checklist: [],
            evidenceImage: `/api/uploads/${station.id}--${a.id}--${randomUUID()}.png`,
          }),
          /does not exist/,
        );
        const completed = await tasks.progressTask(a, attached.id, {
          status: 'COMPLETED',
          checklist: [],
          evidenceImage: `/api/uploads/${evidenceName}`,
        });
        assert.equal(completed.completions[0].evidenceImage, `/api/uploads/${evidenceName}`);
      },
    );

    await t.test(
      'employee lists and summaries project coworkers without reducing manager or self access',
      async () => {
        for (const actor of [a, b]) {
          const outputs = [
            await shifts.listShifts(actor),
            await shifts.getShiftSummary(actor, shiftId),
            await tasks.listTasks(actor),
            await handovers.listHandovers(actor),
          ];
          assertCoworkerPrivacy(outputs, actor);
          const serialized = JSON.stringify(outputs);
          const coworker = actor.id === a.id ? b : a;
          assert(!serialized.includes(`PRIVATE_PHONE_${coworker.fullName}`));
          assert(!serialized.includes(`PRIVATE_NOTES_${coworker.fullName}`));
          assert(!serialized.includes(coworker.username));
          assert(!serialized.includes(coworker.email!));
          assert(
            serialized.includes(`PRIVATE_PHONE_${actor.fullName}`),
            'Employees retain their own profile details.',
          );
        }
        const managerOutputs = JSON.stringify([
          await shifts.listShifts(manager),
          await shifts.getShiftSummary(manager, shiftId),
          await tasks.listTasks(manager),
          await handovers.listHandovers(manager),
        ]);
        assert(managerOutputs.includes('PRIVATE_PHONE_attendant-a'));
        assert(managerOutputs.includes('PRIVATE_NOTES_attendant-b'));
        assert(managerOutputs.includes(a.email!));
      },
    );

    await t.test(
      'HTTP routers match the API contract and do not accept actor spoofing or reopen endpoints',
      async () => {
        const { AppError } = await import('../src/utils/errors.js');
        const { attendanceRouter } = await import('../src/modules/attendance/attendance.routes.js');
        const { shiftsRouter } = await import('../src/modules/shifts/shifts.routes.js');
        const { tasksRouter } = await import('../src/modules/tasks/tasks.routes.js');
        const { handoversRouter } = await import('../src/modules/handovers/handovers.routes.js');
        const actors = new Map(
          [owner, manager, a, b, unassigned, foreign].map((actor) => [actor.id, actor]),
        );
        const app = express();
        app.use(express.json());
        // Parent mounts these routers after authentication. Supply fixtures only in this isolated test app.
        app.use((req, res, next) => {
          req.user = actors.get(req.get('X-Test-Actor') ?? '');
          if (!req.user) {
            res.status(401).json({ message: 'Authentication required.' });
            return;
          }
          next();
        });
        app.use('/api/attendance', attendanceRouter);
        app.use('/api/shifts', shiftsRouter);
        app.use('/api/tasks', tasksRouter);
        app.use('/api/handovers', handoversRouter);
        const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
          res
            .status(
              error instanceof AppError ? error.status : error instanceof z.ZodError ? 400 : 500,
            )
            .json({ message: error.message });
        };
        app.use(errorHandler);
        await request(app).get('/api/attendance').expect(401);
        for (const endpoint of ['attendance', 'shifts', 'tasks', 'handovers']) {
          const response = await request(app)
            .get(`/api/${endpoint}`)
            .set('X-Test-Actor', manager.id)
            .expect(200);
          assert(Array.isArray(response.body), `${endpoint} must return a direct array`);
          assert.doesNotMatch(
            JSON.stringify(response.body),
            /passwordHash|TEST_HASH_MUST_NEVER_BE_EXPOSED/,
          );
          const employeeResponse = await request(app)
            .get(`/api/${endpoint}`)
            .set('X-Test-Actor', a.id)
            .expect(200);
          assertCoworkerPrivacy(employeeResponse.body, a);
        }
        await request(app).get('/api/tasks/templates').set('X-Test-Actor', a.id).expect(403);
        const templates = await request(app)
          .get('/api/tasks/templates')
          .set('X-Test-Actor', manager.id)
          .expect(200);
        assert(Array.isArray(templates.body));
        await request(app)
          .post('/api/attendance/clock-in')
          .set('X-Test-Actor', a.id)
          .send({ employeeId: b.employeeId })
          .expect(400);
        await request(app)
          .post(`/api/shifts/${shiftId}/close`)
          .set('X-Test-Actor', a.id)
          .send({ actualCash: '170', confirm: false })
          .expect(400);
        await request(app)
          .post(`/api/shifts/${shiftId}/reopen`)
          .set('X-Test-Actor', manager.id)
          .send({})
          .expect(404);
        const summary = await request(app)
          .get(`/api/shifts/${shiftId}/summary`)
          .set('X-Test-Actor', a.id)
          .expect(200);
        assertCoworkerPrivacy(summary.body, a);
        assert.deepEqual(
          Object.keys(summary.body).sort(),
          [
            'shift',
            'salesMinor',
            'cashSalesMinor',
            'cardSalesMinor',
            'creditSalesMinor',
            'otherSalesMinor',
            'cashRefundsMinor',
            'cashExpensesMinor',
            'cashWithdrawalsMinor',
            'expectedCashMinor',
            'pendingExpenseCount',
            'pendingExpenses',
          ].sort(),
        );
        await request(app)
          .get(`/api/shifts/${shiftId}/summary`)
          .set('X-Test-Actor', unassigned.id)
          .expect(403);
        await request(app)
          .patch('/api/attendance/requests/not-found')
          .set('X-Test-Actor', manager.id)
          .send({ status: 'APPROVED' })
          .expect(404);
        const created = await request(app)
          .post('/api/tasks')
          .set('X-Test-Actor', manager.id)
          .send({
            title: 'HTTP general task',
            priority: 'LOW',
            employeeIds: [a.employeeId!],
            checklist: [],
          })
          .expect(201);
        assert.equal(created.body.title, 'HTTP general task');
        assert(created.body.id);
        const completed = await request(app)
          .post(`/api/tasks/${created.body.id}/progress`)
          .set('X-Test-Actor', a.id)
          .send({ status: 'COMPLETED', checklist: [], notes: 'HTTP completion' })
          .expect(200);
        assert.equal(completed.body.status, 'COMPLETED');
        assert.equal(completed.body.completions[0].notes, 'HTTP completion');
      },
    );

    await t.test('operational history never silently truncates at 500 records', async () => {
      const historyStation = await prisma.station.create({ data: { name: `History ${suffix}` } });
      const actor = await employee('OWNER', 'history-owner', historyStation.id);
      const incoming = await employee('EMPLOYEE', 'history-incoming', historyStation.id);
      const indices = Array.from({ length: 501 }, (_, index) => index);
      const start = (index: number) => new Date(now - (502 - index) * 86_400_000);
      const end = (index: number) => new Date(start(index).getTime() + 3_600_000);
      const shiftKey = (index: number) => `${suffix}-history-shift-${index}`;
      const taskKey = (index: number) => `${suffix}-history-task-${index}`;
      await prisma.shift.createMany({
        data: indices.map((index) => ({
          id: shiftKey(index),
          stationId: historyStation.id,
          name: `History ${index}`,
          startsAt: start(index),
          endsAt: end(index),
        })),
      });
      await prisma.shiftAssignment.createMany({
        data: indices.map((index) => ({ shiftId: shiftKey(index), employeeId: actor.employeeId! })),
      });
      await prisma.attendance.createMany({
        data: indices.map((index) => ({
          employeeId: actor.employeeId!,
          clockIn: start(index),
          clockOut: end(index),
          workMinutes: 60,
        })),
      });
      await prisma.attendanceRequest.createMany({
        data: indices.map((index) => ({
          employeeId: actor.employeeId!,
          type: 'ABSENCE',
          startsAt: start(index),
          endsAt: end(index),
          reason: 'Historical request fixture',
          status: 'REJECTED',
        })),
      });
      await prisma.task.createMany({
        data: indices.map((index) => ({
          id: taskKey(index),
          stationId: historyStation.id,
          title: `Historical task ${index}`,
          createdById: actor.id,
          dueAt: start(index),
        })),
      });
      await prisma.taskAssignment.createMany({
        data: indices.map((index) => ({ taskId: taskKey(index), employeeId: actor.employeeId! })),
      });
      await prisma.handover.createMany({
        data: indices.map((index) => ({
          shiftId: shiftKey(index),
          outgoingEmployeeId: actor.employeeId!,
          incomingEmployeeId: incoming.employeeId!,
          cashMinor: 0,
          notes: 'Historical rejected fixture',
          status: 'REJECTED',
        })),
      });
      const own = { ...actor, role: 'EMPLOYEE' as const };
      for (const rows of [
        await shifts.listShifts(own),
        await attendance.listAttendance(own),
        await attendance.listAttendanceRequests(own),
        await tasks.listTasks(own),
        await handovers.listHandovers(own),
      ])
        assert.equal(rows.length, 501);
    });

    await t.test(
      'all operational response trees omit password hashes and all mutations retain audit trails',
      async () => {
        const outputs = [
          await attendance.listAttendance(manager),
          await attendance.listAttendanceRequests(manager),
          await shifts.listShifts(manager),
          await tasks.listTasks(manager),
          await handovers.listHandovers(manager),
          await shifts.getShiftSummary(manager, shiftId),
        ];
        assert.doesNotMatch(
          JSON.stringify(outputs),
          /passwordHash|TEST_HASH_MUST_NEVER_BE_EXPOSED/,
        );
        const logs = await prisma.auditLog.findMany({ where: { stationId: station.id } });
        for (const action of [
          'SHIFT_CREATE',
          'SHIFT_OPEN',
          'SHIFT_CLOSE',
          'ATTENDANCE_CLOCK_IN',
          'ATTENDANCE_CLOCK_OUT',
          'ATTENDANCE_BREAK_START',
          'ATTENDANCE_BREAK_END',
          'ATTENDANCE_CORRECT',
          'ATTENDANCE_REQUEST_REVIEW',
          'TASK_COMPLETION_CREATE',
          'TASK_TEMPLATE_GENERATE',
          'SHIFT_CASH_WITHDRAWAL',
          'HANDOVER_OUTGOING_CONFIRM',
          'HANDOVER_INCOMING_CONFIRM',
          'HANDOVER_COMPLETE',
        ]) {
          assert(
            logs.some((log) => log.action === action),
            `Missing audit action ${action}`,
          );
        }
        assert(
          (await prisma.notification.count({ where: { user: { stationId: station.id } } })) > 0,
        );
        assert.equal(
          (await prisma.shift.findUniqueOrThrow({ where: { id: completedShiftId } })).status,
          'COMPLETED',
        );
      },
    );
  },
);
