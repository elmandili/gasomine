import type { Attendance } from './types';

export function attendanceMinutes(record: Pick<Attendance, 'clockIn' | 'clockOut'>) {
  if (!record.clockOut) return 0;
  return Math.max(
    0,
    Math.floor((Date.parse(record.clockOut) - Date.parse(record.clockIn)) / 60000),
  );
}

export function attendanceDuration(record: Pick<Attendance, 'clockIn' | 'clockOut'>) {
  if (!record.clockOut) return 'In progress';
  const minutes = attendanceMinutes(record);
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
