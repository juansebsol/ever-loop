import { instantOf, localDate } from "../budget/dates.ts";

/**
 * Minimal 5-field POSIX cron support, matching what Managed Agents scheduled
 * deployments accept (no seconds, no L/W/#/?, no @daily macros).
 *
 * EverLoop uses this only for budget math: how many sessions can a schedule
 * start per day / per month, so `runs × session_cap` can be checked against
 * the daily and monthly ceilings before a deployment is created, and for the
 * calendar of the office. The platform remains the source of truth for actual fire times (`schedule.upcoming_runs_at`).
 */

export interface CronSchedule {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  /** POSIX semantics: if both DOM and DOW are restricted, a day matches if either matches. */
  domRestricted: boolean;
  dowRestricted: boolean;
}

const FIELDS: ReadonlyArray<{ name: string; min: number; max: number }> = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day-of-month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day-of-week", min: 0, max: 7 },
];

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DOW_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export class CronError extends Error {}

function parseValue(raw: string, fieldIndex: number): number {
  const lower = raw.toLowerCase();
  if (fieldIndex === 3) {
    const i = MONTH_NAMES.indexOf(lower);
    if (i >= 0) return i + 1;
  }
  if (fieldIndex === 4) {
    const i = DOW_NAMES.indexOf(lower);
    if (i >= 0) return i;
  }
  if (!/^\d+$/.test(raw)) throw new CronError(`invalid value "${raw}" in ${FIELDS[fieldIndex]!.name} field`);
  return Number(raw);
}

function parseField(field: string, fieldIndex: number): Set<number> {
  const { min, max, name } = FIELDS[fieldIndex]!;
  const out = new Set<number>();
  for (const part of field.split(",")) {
    if (part === "") throw new CronError(`empty list item in ${name} field`);
    const [rangePart, stepPart, extra] = part.split("/");
    if (extra !== undefined) throw new CronError(`invalid step syntax "${part}" in ${name} field`);
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1) throw new CronError(`invalid step "${stepPart}" in ${name} field`);

    let lo: number;
    let hi: number;
    if (rangePart === "*") {
      lo = min;
      hi = fieldIndex === 4 ? 6 : max;
    } else if (rangePart!.includes("-")) {
      const [a, b] = rangePart!.split("-");
      lo = parseValue(a!, fieldIndex);
      hi = parseValue(b!, fieldIndex);
    } else {
      lo = parseValue(rangePart!, fieldIndex);
      hi = stepPart === undefined ? lo : fieldIndex === 4 ? 6 : max;
    }
    if (lo < min || hi > max || lo > hi) throw new CronError(`value out of range in ${name} field: "${part}" (allowed ${min}-${max})`);
    for (let v = lo; v <= hi; v += step) out.add(fieldIndex === 4 && v === 7 ? 0 : v);
  }
  return out;
}

export function parseCron(expression: string): CronSchedule {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new CronError(`expected 5 fields (minute hour day-of-month month day-of-week), got ${fields.length}`);
  }
  if (fields.some((f) => /[LW#?@]/i.test(f) && !/^[a-z]+$/i.test(f))) {
    throw new CronError("L, W, #, ? and @ macros are not supported by scheduled deployments");
  }
  const [mi, ho, dom, mo, dow] = fields as [string, string, string, string, string];
  return {
    minutes: parseField(mi, 0),
    hours: parseField(ho, 1),
    daysOfMonth: parseField(dom, 2),
    months: parseField(mo, 3),
    daysOfWeek: parseField(dow, 4),
    domRestricted: dom !== "*",
    dowRestricted: dow !== "*",
  };
}

function dayMatches(s: CronSchedule, dayOfMonth: number, month: number, dayOfWeek: number): boolean {
  if (!s.months.has(month)) return false;
  const domOk = s.daysOfMonth.has(dayOfMonth);
  const dowOk = s.daysOfWeek.has(dayOfWeek);
  if (s.domRestricted && s.dowRestricted) return domOk || dowOk;
  if (s.domRestricted) return domOk;
  if (s.dowRestricted) return dowOk;
  return true;
}

/** Number of fires within one matching day. */
export function firesPerMatchingDay(s: CronSchedule): number {
  return s.minutes.size * s.hours.size;
}

/**
 * Upper bound on fires in any single calendar day and any 31-day window.
 *
 * Counted on wall-clock days, plus one fire of margin when a fire time sits
 * where an extra run per calendar day is possible:
 *  - 00:00-03:59, where DST fall-back repeats an hour in most zones, and
 *  - 23:50-23:59, where scheduling jitter (up to 9 minutes) can move a run
 *    into the next calendar day.
 */
export function maxRuns(expression: string): { perDay: number; per31Days: number } {
  const s = parseCron(expression);
  const perMatchingDay = firesPerMatchingDay(s);
  // Scan a full 4-year cycle (covers leap years) and take the worst 31-day window.
  const start = Date.UTC(2028, 0, 1);
  const days: number[] = [];
  for (let d = 0; d < 366 * 4; d++) {
    const date = new Date(start + d * 86_400_000);
    days.push(dayMatches(s, date.getUTCDate(), date.getUTCMonth() + 1, date.getUTCDay()) ? perMatchingDay : 0);
  }
  let window = 0;
  let worst = 0;
  for (let i = 0; i < days.length; i++) {
    window += days[i]!;
    if (i >= 31) window -= days[i - 31]!;
    worst = Math.max(worst, window);
  }
  const nearDayBoundary =
    [...s.hours].some((h) => h <= 3) || (s.hours.has(23) && [...s.minutes].some((m) => m >= 50));
  const dstMargin = perMatchingDay > 0 && nearDayBoundary ? 1 : 0;
  return { perDay: perMatchingDay > 0 ? perMatchingDay + dstMargin : 0, per31Days: worst + dstMargin };
}

/** Whether a timezone string is a valid IANA zone for this runtime. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Fires still to come today and until the end of this month, in the
 * schedule's timezone, counting from `now`. Fires in the last 10 minutes
 * count as still to come (deployment jitter can delay a run up to 9 minutes).
 * Used to reserve budget for scheduled runs before starting a manual one.
 */
export function remainingFires(expression: string, timeZone: string, now: Date = new Date()): { today: number; month: number } {
  const s = parseCron(expression);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const nowMinutes = Number(parts.hour) * 60 + Number(parts.minute) - 10;
  const fireTimes = [...s.hours].flatMap((h) => [...s.minutes].map((m) => h * 60 + m));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let today = 0;
  let rest = 0;
  for (let d = day; d <= daysInMonth; d++) {
    const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    if (!dayMatches(s, d, month, dow)) continue;
    if (d === day) today = fireTimes.filter((t) => t >= nowMinutes).length;
    else rest += fireTimes.length;
  }
  return { today, month: today + rest };
}

/** When it fires in the next days, at most this many times. The clock of its own timezone counts. */
export function nextFires(expression: string, timeZone: string, days: number, most: number, now: Date = new Date()): Date[] {
  const s = parseCron(expression);
  const times = [...s.hours].flatMap((h) => [...s.minutes].map((m) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`)).sort();
  const noon = Date.parse(`${localDate(now, timeZone)}T12:00:00Z`);
  const out: Date[] = [];
  for (let d = 0; d < days && out.length < most; d++) {
    const date = new Date(noon + d * 86_400_000);
    if (!dayMatches(s, date.getUTCDate(), date.getUTCMonth() + 1, date.getUTCDay())) continue;
    out.push(...times.map((time) => instantOf(date.toISOString().slice(0, 10), time, timeZone)).filter((at) => at > now));
  }
  return out.slice(0, most);
}
