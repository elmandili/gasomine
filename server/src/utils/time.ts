import { assert } from './errors.js';

export function dayKey(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
export function dateRange(from?: unknown, to?: unknown, timezone = 'UTC') {
  const parse = (value: unknown) => {
    assert(
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(value),
      'Use a valid ISO date.',
    );
    const raw = new Date(value);
    assert(!Number.isNaN(raw.getTime()), 'Invalid date.');
    assert(
      value.length !== 10 || raw.toISOString().slice(0, 10) === value,
      'Invalid calendar date.',
    );
    const d = value.length === 10 ? zonedMidnight(value, timezone) : new Date(value);
    assert(!Number.isNaN(d.getTime()), 'Invalid date.');
    return d;
  };
  const gte = from ? parse(from) : undefined;
  let lt = to ? parse(to) : undefined;
  if (lt && String(to).length === 10) {
    const next = new Date(`${String(to)}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    lt = zonedMidnight(next.toISOString().slice(0, 10), timezone);
  }
  assert(!gte || !lt || gte < lt, 'End date must follow the start date.');
  return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
}
/** A station-local YYYY-MM-DD boundary, including timezone/DST offset. */
export function zonedMidnight(key: string, timezone: string): Date {
  const target = new Date(`${key}T00:00:00Z`);
  let guess = target.getTime();
  for (let i = 0; i < 4; i++) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess));
    const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const represented = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    const correction = target.getTime() - represented;
    guess += correction;
    if (!correction) break;
  }
  return new Date(guess);
}
