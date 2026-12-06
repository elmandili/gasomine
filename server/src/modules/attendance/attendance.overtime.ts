import type { Db } from '../../db.js';
import type { AuthUser } from '../../types.js';
import { audit } from '../../utils/audit.js';
import { assert } from '../../utils/errors.js';
import { dateRange, dayKey } from '../../utils/time.js';
import { databaseInteger, safeInteger } from '../shifts/operations.shared.js';

export interface AttendanceDaySettings {
  timezone: string;
  dailyWorkMinutes: number;
}

/**
 * Overtime policy: all of a closed session's net work minutes, including an
 * overnight session, belong to its station-local CLOCK-IN day. Allocate daily
 * overtime chronologically (clockIn, then id), so summing the rows gives exactly
 * max(0, that day's closed-session work minutes - dailyWorkMinutes).
 *
 * Call within the attendance mutation's serialized transaction, after its times
 * and work minutes are saved. Corrections pass both the old and new clock-in;
 * the employee/date index restricts reads to those one or two local days. No
 * shift or financial snapshot is changed. Audit every changed derived row.
 */
export async function recomputeDailyOvertime(
  tx: Db,
  actor: AuthUser,
  employeeId: string,
  clockIns: Date[],
  station: AttendanceDaySettings,
  cause: string,
): Promise<number> {
  assert(
    clockIns.length > 0 && clockIns.length <= 2,
    'Recompute only the affected attendance days.',
  );
  assert(
    Number.isInteger(station.dailyWorkMinutes) && station.dailyWorkMinutes >= 0,
    'The daily work target is invalid.',
    409,
  );
  const keys = [...new Set(clockIns.map((clockIn) => dayKey(clockIn, station.timezone)))];
  const rows = await tx.attendance.findMany({
    where: {
      employeeId,
      employee: { stationId: actor.stationId },
      clockOut: { not: null },
      OR: keys.map((key) => ({ clockIn: dateRange(key, key, station.timezone) })),
    },
    orderBy: [{ clockIn: 'asc' }, { id: 'asc' }],
  });
  const workedByDay = new Map<string, bigint>();
  const target = BigInt(station.dailyWorkMinutes);
  let changed = 0;
  for (const before of rows) {
    assert(
      Number.isSafeInteger(before.workMinutes) && before.workMinutes >= 0,
      'Attendance contains invalid work minutes.',
      409,
    );
    const key = dayKey(before.clockIn, station.timezone);
    const previous = workedByDay.get(key) ?? 0n;
    const next = previous + BigInt(before.workMinutes);
    workedByDay.set(key, next);
    const previousOvertime = previous > target ? previous - target : 0n;
    const nextOvertime = next > target ? next - target : 0n;
    const overtimeMinutes = databaseInteger(safeInteger(nextOvertime - previousOvertime));
    if (before.overtimeMinutes === overtimeMinutes) continue;
    const after = await tx.attendance.update({
      where: { id: before.id },
      data: { overtimeMinutes },
    });
    await audit(
      tx,
      actor,
      'ATTENDANCE_OVERTIME_RECALCULATE',
      'Attendance',
      before.id,
      before,
      after,
      `Daily overtime for ${key} (${station.timezone}), grouped by clock-in day. ${cause}`,
    );
    changed++;
  }
  return changed;
}
