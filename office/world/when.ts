import { localDate } from "../../src/budget/dates.ts";

/** Days and times, the way people say them. */

const time = (at: string, timeZone: string) => new Date(at).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });

/** "today", "tomorrow", "Friday", "Jan 15". Both days are written like 2027-01-15. */
export function dayName(date: string, today: string): string {
  const at = new Date(`${date}T12:00:00Z`);
  const days = Math.round((at.getTime() - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  const near: Record<number, string> = { [-1]: "yesterday", 0: "today", 1: "tomorrow" };
  if (near[days]) return near[days];
  if (days > 1 && days < 7) return at.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });
  return at.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(date.slice(0, 4) === today.slice(0, 4) || Math.abs(days) < 180 ? {} : { year: "numeric" }) });
}

/** "Tomorrow at 6:00 PM", as a line of its own. Null is now. */
export const whenShort = (when: string | null, timeZone: string, now = Date.now()): string => (when === null ? "Now" : capital(`${dayName(localDate(when, timeZone), localDate(new Date(now), timeZone))} at ${time(when, timeZone)}`));

/** The same inside a sentence: "tomorrow at 6:00 PM", "on Friday at 6:00 PM". */
export function whenText(when: string | null, timeZone: string, now = Date.now()): string {
  const text = whenShort(when, timeZone, now);
  return /^(Now|Today|Tomorrow|Yesterday)/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : `on ${text}`;
}

/** When a backup was made, from the name of its folder: "today at 2:30 PM". */
export function backupTime(folder: string, today = localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone)): string {
  const [day, clock] = folder.split(" ") as [string, string];
  const at = new Date(`${day}T${clock.replaceAll("-", ":")}${clock.length > 5 ? "" : ":00"}Z`);
  return `${dayName(day, today)} at ${at.toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit", ...(clock.length > 5 && { second: "2-digit" }) })}`;
}

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The next days, today first. */
export const nextDays = (count: number, timeZone: string, now = Date.now()): string[] => {
  const noon = Date.parse(`${localDate(new Date(now), timeZone)}T12:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(noon + i * 86_400_000).toISOString().slice(0, 10));
};

/** The week begins on a Sunday, like the times and dates here are American. */
export const WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

/** A month, counted from the one of `today`: its days as dates, and how many days of the week are before the first one. */
export function monthAround(today: string, shift: number): { title: string; lead: number; days: string[] } {
  const [year, month] = today.split("-").map(Number) as [number, number];
  const at = (day: number) => new Date(Date.UTC(year, month - 1 + shift, day, 12));
  const first = at(1);
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return {
    title: first.toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" }),
    lead: first.getUTCDay(),
    days: Array.from({ length: count }, (_, i) => at(i + 1).toISOString().slice(0, 10)),
  };
}

/** "Friday, January 15". */
export const dateText = (date: string): string => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
