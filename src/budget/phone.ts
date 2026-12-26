import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Paths } from "../paths.ts";
import { localDate } from "./dates.ts";

/**
 * What the owner's calls and texts with single agents cost. They are answered
 * outside of any session, so no session's cap covers them: each answer is
 * written down here, and counts in the day and the month like everything else.
 */

export interface PhoneSpend {
  at: string;
  floor: string;
  usd: number;
}

/** What the owner allowed the phone to spend on one day, even if nothing else may start any more. */
interface Extra {
  day: string;
  usd: number;
  /** What the phone had cost that day by then. */
  from: number;
}

export const phoneDir = (p: Paths) => join(p.state, "phone");
const ledger = (p: Paths) => join(phoneDir(p), "spend.jsonl");
const extraFile = (p: Paths) => join(phoneDir(p), "extra.json");

export function recordPhoneSpend(p: Paths, entry: PhoneSpend): void {
  mkdirSync(phoneDir(p), { recursive: true });
  appendFileSync(ledger(p), JSON.stringify(entry) + "\n");
}

export function readPhoneSpend(p: Paths, floor?: string): PhoneSpend[] {
  if (!existsSync(ledger(p))) return [];
  return readFileSync(ledger(p), "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as PhoneSpend];
      } catch {
        return []; // the end, or cut off while it was written: a cent at most
      }
    })
    .filter((s) => !floor || s.floor === floor);
}

export function phoneTotals(spend: PhoneSpend[], timeZone: string, now = new Date()): { todayUsd: number; monthUsd: number } {
  const today = localDate(now, timeZone);
  let todayUsd = 0;
  let monthUsd = 0;
  for (const s of spend) {
    const day = localDate(s.at, timeZone);
    if (day === today) todayUsd += s.usd;
    if (day.startsWith(today.slice(0, 7))) monthUsd += s.usd;
  }
  return { todayUsd, monthUsd };
}

/** What is left today of what the owner allowed on top. */
export function phoneExtra(p: Paths, timeZone: string, now = new Date()): number {
  if (!existsSync(extraFile(p))) return 0;
  const e = JSON.parse(readFileSync(extraFile(p), "utf8")) as Extra;
  if (e.day !== localDate(now, timeZone)) return 0;
  return Math.max(0, e.usd - (phoneTotals(readPhoneSpend(p), timeZone, now).todayUsd - e.from));
}

/** The owner's yes to an amount, for today only. */
export function allowPhone(p: Paths, usd: number, timeZone: string, now = new Date()): void {
  const e: Extra = { day: localDate(now, timeZone), usd: phoneExtra(p, timeZone, now) + usd, from: phoneTotals(readPhoneSpend(p), timeZone, now).todayUsd };
  mkdirSync(phoneDir(p), { recursive: true });
  writeFileSync(extraFile(p), JSON.stringify(e) + "\n");
}
