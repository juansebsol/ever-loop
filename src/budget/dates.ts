/** Calendar date (YYYY-MM-DD) of an instant in a timezone. */
export function localDate(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** What clocks in a timezone show at an instant, read as if it were UTC. */
function shown(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(at);
  const [year, month, day, hour, minute, second] = ["year", "month", "day", "hour", "minute", "second"].map((type) => Number(parts.find((p) => p.type === type)!.value));
  return Date.UTC(year!, month! - 1, day, hour, minute, second);
}

/** The instant at which clocks in a timezone show this date (YYYY-MM-DD) and time (HH:MM). */
export function instantOf(date: string, time: string, timeZone: string): Date {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let at = wanted;
  // The second round counts when the clocks change in between.
  for (let i = 0; i < 2; i++) at += wanted - shown(at, timeZone);
  return new Date(at);
}

/** The time (HH:MM) clocks in a timezone show at an instant. */
export function localTime(iso: string | Date, timeZone: string): string {
  return new Date(shown(new Date(iso).setMilliseconds(0), timeZone)).toISOString().slice(11, 16);
}
