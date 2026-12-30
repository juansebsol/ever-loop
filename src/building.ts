import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parse, parseDocument } from "yaml";
import { scheduleReservation } from "./anthropic/sessions.ts";
import { floorSpend, isActive, otherSpend, runningReserve, sessionsOn, summarizeSpend, type FloorSpend, type SessionSpend } from "./budget/ledger.ts";
import { phoneExtra, phoneTotals, readPhoneSpend } from "./budget/phone.ts";
import { projectsOn, type LoadedProject } from "./config/load.ts";
import { allFloors, asItCame, changeKind, closeFloor, FloorError, readFloor, type Floor, type NewKind } from "./floors.ts";
import type { Paths } from "./paths.ts";
import type { TeamKind } from "./people.ts";
import { readAllStates } from "./state.ts";

/**
 * The whole building: which floors are at work, what each one spent, and the
 * limits all of them share. The limits are in `lab.yaml`.
 */

export interface Limits {
  /** The most one session may cost, unless its floor says otherwise. */
  sessionUsd: number;
  dailyUsd: number;
  monthlyUsd: number;
  timeZone: string;
}

export function readLimits(p: Paths): Limits {
  const lab = (existsSync(p.lab) ? parse(readFileSync(p.lab, "utf8")) : null) as { budget?: Record<string, number>; schedule?: { timezone?: string } } | null;
  const b = lab?.budget;
  if (!b || ![b.session_usd, b.daily_usd, b.monthly_usd].every((usd) => typeof usd === "number")) throw new FloorError("building/lab.yaml has no complete budget (session_usd, daily_usd and monthly_usd)");
  return { sessionUsd: b.session_usd!, dailyUsd: b.daily_usd!, monthlyUsd: b.monthly_usd!, timeZone: lab?.schedule?.timezone ?? "UTC" };
}

const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** Change the limits of the building. The comments in `lab.yaml` stay. */
export function changeLimits(p: Paths, c: Partial<Pick<Limits, "sessionUsd" | "dailyUsd" | "monthlyUsd">>): Limits {
  const next = { ...readLimits(p), ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) } as Limits;
  if (!(next.sessionUsd >= 0.5 && next.sessionUsd <= 100)) throw new FloorError("one session may cost between $0.50 and $100");
  if (![next.dailyUsd, next.monthlyUsd].every((n) => Number.isFinite(n) && n <= 100_000)) throw new FloorError("a limit has to be an amount in dollars");
  if (next.dailyUsd < next.sessionUsd) throw new FloorError(`the limit for a day (${usd(next.dailyUsd)}) must be at least that of one session (${usd(next.sessionUsd)}), or nothing could start`);
  if (next.monthlyUsd < next.dailyUsd) throw new FloorError(`the limit for a month (${usd(next.monthlyUsd)}) must be at least that of a day (${usd(next.dailyUsd)})`);
  for (const f of allFloors(p)) {
    if ((f.budget.session_usd ?? 0) > next.dailyUsd) throw new FloorError(`one session on the floor ${f.name} may cost ${usd(f.budget.session_usd!)}, more than a day then allows. Change that first`);
  }
  const doc = parseDocument(readFileSync(p.lab, "utf8"));
  doc.setIn(["budget", "session_usd"], next.sessionUsd);
  doc.setIn(["budget", "daily_usd"], next.dailyUsd);
  doc.setIn(["budget", "monthly_usd"], next.monthlyUsd);
  writeFileSync(`${p.lab}.tmp`, doc.toString({ lineWidth: 0 }));
  renameSync(`${p.lab}.tmp`, p.lab);
  return next;
}

export interface FloorStatus {
  floor: Floor;
  /** Its topics and builds. */
  projects: string[];
  /** Whether it ever had work. Only a floor without any can be removed. */
  used: boolean;
  /** Clocked in: the sessions that can spend money right now. */
  atWork: SessionSpend[];
  spend: FloorSpend;
}

export interface BuildingStatus {
  /** From the ground up, the closed ones last. */
  floors: FloorStatus[];
  limits: Limits;
  todayUsd: number;
  monthUsd: number;
  /** What all sessions at work may still spend. */
  runningUsd: number;
  scheduled: { todayUsd: number; monthUsd: number };
  /** What is left for something new. */
  leftTodayUsd: number;
  leftMonthUsd: number;
}

export function buildingStatus(p: Paths, sessions: SessionSpend[], now = new Date()): BuildingStatus {
  const limits = readLimits(p);
  const { todayUsd, monthUsd } = summarizeSpend(sessions, { gpu: [], phone: readPhoneSpend(p) }, limits.timeZone, now);
  const runningUsd = runningReserve(sessions);
  const scheduled = scheduleReservation(p, now);
  return {
    floors: allFloors(p).map((floor) => ({
      floor,
      projects: projectsOn(p, floor.id),
      used: wasUsed(p, floor.id, sessions),
      atWork: sessionsOn(p, sessions, floor.id).filter(isActive),
      spend: floorSpend(p, sessions, floor.id, limits.timeZone, now),
    })),
    limits,
    todayUsd,
    monthUsd,
    runningUsd,
    scheduled,
    leftTodayUsd: Math.max(0, limits.dailyUsd - todayUsd - runningUsd - scheduled.todayUsd),
    leftMonthUsd: Math.max(0, limits.monthlyUsd - monthUsd - runningUsd - scheduled.monthUsd),
  };
}

export interface MoneyLeft {
  today: number;
  month: number;
  spent: number;
  daily: number;
  monthly: number;
  /** What other sessions at work may still spend. */
  running: number;
}

/** What is left for work on a topic or build. `except` is a session whose cap is about to change. */
export function moneyLeft(p: Paths, project: LoadedProject, sessions: SessionSpend[], except?: string, now = new Date()): MoneyLeft {
  const c = project.config;
  const others = sessions.filter((s) => s.id !== except);
  const zone = c.schedule.timezone;
  const spend = summarizeSpend(sessions, otherSpend(p, c.name), zone, now);
  const reserved = scheduleReservation(p, now);
  const running = runningReserve(others);
  const month = c.budget.monthly_usd - spend.monthUsd - reserved.monthUsd - running;
  return { today: c.budget.daily_usd - spend.todayUsd - reserved.todayUsd - running, month, spent: spend.todayUsd, daily: c.budget.daily_usd, monthly: c.budget.monthly_usd, running };
}

export interface PhoneMoney {
  /** What the phone may still spend. */
  leftUsd: number;
  todayUsd: number;
  monthUsd: number;
  /** The most the owner could allow on top today. Nothing goes over the month. */
  mayAddUsd: number;
}

/**
 * A session at work has its whole cap set aside, so nothing may be left for
 * today while it runs. The owner can then allow the phone an amount of its own.
 */
export function phoneMoney(p: Paths, sessions: SessionSpend[], now = new Date()): PhoneMoney {
  const b = buildingStatus(p, sessions, now);
  const extra = phoneExtra(p, b.limits.timeZone, now);
  const leftUsd = Math.min(Math.max(b.leftTodayUsd, extra), b.leftMonthUsd);
  return { leftUsd, ...phoneTotals(readPhoneSpend(p), b.limits.timeZone, now), mayAddUsd: Math.max(0, b.leftMonthUsd - leftUsd) };
}

/** Whether a floor ever had work. What it came with does not count until somebody does something with it. */
const wasUsed = (p: Paths, id: string, sessions: SessionSpend[]): boolean => projectsOn(p, id).some((name) => !asItCame(p, name)) || sessionsOn(p, sessions, id).length > 0;

/** Make a floor something else, unless its team is at work: what it hands in would find nobody. */
export function changeKindSafely(p: Paths, id: string, to: TeamKind, how: NewKind, sessions: SessionSpend[]): ReturnType<typeof changeKind> {
  if (sessionsOn(p, sessions, id).some(isActive)) throw new FloorError(`the team on ${readFloor(p, id).name} is at work. Wrap it up or stop it first`);
  return changeKind(p, id, to, how);
}

/** Close a floor, unless something on it can still spend money. */
export function closeFloorSafely(p: Paths, id: string, sessions: SessionSpend[]): "closed" | "removed" {
  const floor = readFloor(p, id);
  const projects = projectsOn(p, id);
  if (sessionsOn(p, sessions, id).some(isActive)) throw new FloorError(`the team on ${floor.name} is at work. Wrap it up or stop it first`);
  const scheduled = readAllStates(p).find((s) => projects.includes(s.topic) && s.state.deployment_id && s.state.schedule && !s.state.paused);
  if (scheduled) throw new FloorError(`${scheduled.topic} starts sessions on its own. Pause that first (run: everloop pause ${scheduled.topic})`);
  return closeFloor(p, id, wasUsed(p, id, sessions));
}
