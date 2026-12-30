import { maxRuns, CronError, isValidTimeZone } from "../config/cron.ts";
import type { ProjectConfig } from "../config/schema.ts";

/**
 * Budget policy: the math that turns the human-readable ceilings in lab.yaml
 * into checks EverLoop can enforce. The ceilings cover all topics together.
 *
 * Enforcement layers, strongest first:
 *  1. Organization / workspace spend limits and the credit balance (Console).
 *  2. Native session budget (`budget.max_list_cost`), hard, per session.
 *  3. Schedule math: runs_per_day × session cap ≤ daily ceiling, checked here
 *     before a deployment is created, so a schedule cannot exceed the ceiling
 *     even when no client is running.
 *  4. Preflight before a manual run: today's and this month's actual spend
 *     across all topics (from session usage), what every session at work may
 *     still spend, and one more session cap must fit.
 *  5. Agent instructions (experiment count, time box). Soft only.
 */

export type Severity = "error" | "warning";

export interface Finding {
  severity: Severity;
  code: string;
  message: string;
}

/** Convert dollars to the integer-cents string the API expects ("2.5" -> "250"). */
export function usdToCents(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) throw new RangeError(`budget must be a positive amount, got ${usd}`);
  const cents = Math.round(usd * 100);
  if (cents < 1) throw new RangeError(`budget rounds to zero cents: ${usd}`);
  return String(cents);
}

export function centsToUsd(amount: string | number): number {
  return Number(amount) / 100;
}

export function checkBudgetConfig(config: ProjectConfig): Finding[] {
  const f: Finding[] = [];
  const b = config.budget;

  if (b.session_usd > b.daily_usd) {
    f.push({
      severity: "error",
      code: "budget.session_gt_daily",
      message: `session cap $${b.session_usd} exceeds daily ceiling $${b.daily_usd}`,
    });
  }
  if (b.daily_usd > b.monthly_usd) {
    f.push({
      severity: "error",
      code: "budget.daily_gt_monthly",
      message: `daily ceiling $${b.daily_usd} exceeds monthly ceiling $${b.monthly_usd}`,
    });
  }
  if (b.anthropic_monthly_credits_usd !== undefined && b.monthly_usd > b.anthropic_monthly_credits_usd) {
    f.push({
      severity: "warning",
      code: "budget.monthly_gt_credits",
      message: `monthly ceiling $${b.monthly_usd} exceeds monthly credits $${b.anthropic_monthly_credits_usd}; spend beyond credits is billed to purchased balance if you have one`,
    });
  }

  if (config.compute.gpu_enabled && b.gpu_monthly_usd <= 0 && config.compute.providers.some((p) => p !== "local-sim" && p !== "local-rtx")) {
    f.push({
      severity: "error",
      code: "budget.gpu_without_budget",
      message: "gpu_enabled with a paid provider requires budget.gpu_monthly_usd > 0",
    });
  }

  if (!isValidTimeZone(config.schedule.timezone)) {
    f.push({ severity: "error", code: "schedule.timezone", message: `unknown IANA timezone "${config.schedule.timezone}"` });
  }

  let runs: { perDay: number; per31Days: number } | undefined;
  try {
    runs = maxRuns(config.schedule.cron);
  } catch (e) {
    if (e instanceof CronError) {
      f.push({ severity: "error", code: "schedule.cron", message: `invalid cron "${config.schedule.cron}": ${e.message}` });
    } else throw e;
  }

  if (runs) {
    const worstDaily = runs.perDay * b.session_usd;
    const worstMonthly = runs.per31Days * b.session_usd;
    const severity: Severity = config.schedule.enabled ? "error" : "warning";
    if (worstDaily > b.daily_usd) {
      f.push({
        severity,
        code: "schedule.daily_exceeds",
        message: `schedule can start ${runs.perDay} sessions/day × $${b.session_usd} = $${worstDaily.toFixed(2)} > daily ceiling $${b.daily_usd}`,
      });
    }
    if (worstMonthly > b.monthly_usd) {
      f.push({
        severity,
        code: "schedule.monthly_exceeds",
        message: `schedule can start ${runs.per31Days} sessions/31 days × $${b.session_usd} = $${worstMonthly.toFixed(2)} > monthly ceiling $${b.monthly_usd}`,
      });
    }
  }
  return f;
}

/** Worst-case spend implied by the schedule (what a deployment could cost if every session hit its cap). */
export function scheduleExposure(config: ProjectConfig): { runsPerDay: number; runsPer31Days: number; dailyUsd: number; monthlyUsd: number } {
  const runs = maxRuns(config.schedule.cron);
  return {
    runsPerDay: runs.perDay,
    runsPer31Days: runs.per31Days,
    dailyUsd: runs.perDay * config.budget.session_usd,
    monthlyUsd: runs.per31Days * config.budget.session_usd,
  };
}

export interface SpendSnapshot {
  todayUsd: number;
  monthUsd: number;
  gpuMonthUsd: number;
}

export interface PreflightResult {
  allowed: boolean;
  reasons: string[];
  remainingTodayUsd: number;
  remainingMonthUsd: number;
}

/**
 * Before starting a session: would one more session at its cap still fit
 * within the ceilings? Conservative by design: assumes that the new session,
 * and every session at work, spends its whole cap.
 */
export function preflight(
  config: ProjectConfig,
  spend: SpendSnapshot,
  opts: {
    paused?: boolean;
    /** Spend set aside for scheduled runs that have not happened yet (see remainingFires). */
    reserved?: { todayUsd: number; monthUsd: number };
    /** What sessions at work may still spend under their caps. */
    runningUsd?: number;
    /** Cap for this session when it differs from budget.session_usd. */
    capUsd?: number;
    /** The owner chose to go over today's ceiling for this start. The monthly ceiling still applies. */
    ignoreDaily?: boolean;
  } = {},
): PreflightResult {
  const b = config.budget;
  const cap = opts.capUsd ?? b.session_usd;
  const reasons: string[] = [];
  const running = opts.runningUsd ?? 0;
  const rToday = opts.reserved?.todayUsd ?? 0;
  const rMonth = opts.reserved?.monthUsd ?? 0;
  const remainingTodayUsd = round2(b.daily_usd - spend.todayUsd - running - rToday);
  const remainingMonthUsd = round2(b.monthly_usd - spend.monthUsd - running - rMonth);
  const plus = (usd: number, what: string) => (usd > 0 ? ` + $${usd.toFixed(2)} ${what}` : "");
  /** Why a session does not fit any more, for the owner. */
  const full = (when: string, limit: number, spent: number, scheduled: number, left: number) => {
    const gone = `$${spent.toFixed(2)} is spent${plus(running, "that sessions at work may still spend")}${plus(scheduled, "reserved for scheduled runs still to come")}`;
    return `${when}'s limit is $${limit}, and ${gone}. ${left >= 0.01 ? `Only $${left.toFixed(2)} is left, but this session may cost up to $${cap}` : "Nothing is left"}`;
  };
  if (opts.paused) reasons.push("topic is paused (everloop resume to continue)");
  if (!opts.ignoreDaily && spend.todayUsd + running + rToday + cap > b.daily_usd + 1e-9) {
    reasons.push(`${full("today", b.daily_usd, spend.todayUsd, rToday, remainingTodayUsd)} (to go ahead anyway, add --ignore-daily)`);
  }
  if (spend.monthUsd + running + rMonth + cap > b.monthly_usd + 1e-9) {
    reasons.push(`${full("this month", b.monthly_usd, spend.monthUsd, rMonth, remainingMonthUsd)} (to raise the limit, run: everloop limits)`);
  }
  return { allowed: reasons.length === 0, reasons, remainingTodayUsd, remainingMonthUsd };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
