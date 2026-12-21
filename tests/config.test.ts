import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { ConfigError, parseProjectConfig } from "../src/config/load.ts";
import { maxRuns, parseCron, CronError, remainingFires } from "../src/config/cron.ts";
import { checkBudgetConfig, preflight, usdToCents, scheduleExposure } from "../src/budget/policy.ts";
import { ROOT, projectConfig } from "./helpers.ts";

test("the video-upscaling project config is valid with no errors", () => {
  const text = readFileSync(join(ROOT, "projects", "video-upscaling", "everloop.yaml"), "utf8");
  const { config, findings } = parseProjectConfig(text);
  assert.equal(config.name, "video-upscaling");
  assert.deepEqual(findings.filter((f) => f.severity === "error"), []);
  assert.equal(config.compute.gpu_enabled, false);
  assert.equal(config.schedule.enabled, false);
});

test("unknown keys and bad names are rejected", () => {
  const base = { name: "ok-name", title: "t", objective: "x".repeat(30), research_question: "a question here", budget: { session_usd: 1, daily_usd: 2, monthly_usd: 10 } };
  assert.ok(parseProjectConfig(stringify(base)).config);
  assert.throws(() => parseProjectConfig(stringify({ ...base, surprise: 1 })), ConfigError);
  assert.throws(() => parseProjectConfig(stringify({ ...base, name: "Bad Name" })), ConfigError);
  assert.throws(() => parseProjectConfig(stringify({ ...base, budget: { ...base.budget, session_usd: 0.1 } })), ConfigError);
});

test("paid GPU providers are refused until implemented", () => {
  const text = stringify({
    name: "gpu-test", title: "t", objective: "x".repeat(30), research_question: "a question here",
    budget: { session_usd: 1, daily_usd: 2, monthly_usd: 10, gpu_monthly_usd: 5 },
    compute: { gpu_enabled: true, providers: ["modal"] },
  });
  const { findings } = parseProjectConfig(text);
  assert.ok(findings.some((f) => f.code === "compute.provider_unavailable" && f.severity === "error"));
});

test("cron parsing and worst-case run counts", () => {
  assert.deepEqual(maxRuns("0 6,18 * * *"), { perDay: 2, per31Days: 62 });
  assert.equal(maxRuns("30 1 * * *").perDay, 2, "fire time inside the DST fall-back hour gets a margin");
  assert.equal(maxRuns("*/30 * * * *").perDay, 49);
  assert.equal(maxRuns("0 9 * * 1-5").per31Days, 23);
  assert.throws(() => parseCron("@daily"), CronError);
  assert.throws(() => parseCron("0 0 L * *"), CronError);
  assert.throws(() => parseCron("61 * * * *"), CronError);
});

test("an enabled schedule must fit within the ceilings", () => {
  const ok = projectConfig((r) => (r.schedule.enabled = true));
  assert.deepEqual(checkBudgetConfig(ok).filter((f) => f.severity === "error"), []);
  const tooMany = projectConfig((r) => {
    r.schedule.enabled = true;
    r.schedule.cron = "0 */4 * * *";
  });
  const errors = checkBudgetConfig(tooMany).filter((f) => f.severity === "error").map((f) => f.code);
  assert.ok(errors.includes("schedule.daily_exceeds"));
  const exp = scheduleExposure(tooMany);
  assert.equal(exp.runsPerDay, 7);
  assert.equal(exp.dailyUsd, 35);
});

test("preflight assumes the new session spends its whole cap", () => {
  const c = projectConfig();
  assert.equal(preflight(c, { todayUsd: 5, monthUsd: 100, gpuMonthUsd: 0 }).allowed, true);
  const r = preflight(c, { todayUsd: 5.01, monthUsd: 100, gpuMonthUsd: 0 });
  assert.equal(r.allowed, false);
  assert.match(r.reasons[0]!, /daily ceiling/);
  assert.equal(preflight(c, { todayUsd: 0, monthUsd: 446, gpuMonthUsd: 0 }).allowed, false);
  assert.equal(preflight(c, { todayUsd: 0, monthUsd: 0, gpuMonthUsd: 0 }, { paused: true }).allowed, false);
});

test("budgets are sent as integer cent strings", () => {
  assert.equal(usdToCents(5), "500");
  assert.equal(usdToCents(2.5), "250");
  assert.equal(usdToCents(0.015), "2");
  assert.throws(() => usdToCents(0));
  assert.throws(() => usdToCents(Number.NaN));
});

test("remaining scheduled fires are counted in the schedule's timezone", () => {
  // 05:00 in Los Angeles on Dec 21 (13:00 UTC): 06:00 and 18:00 are still to come, then 10 more days.
  assert.deepEqual(remainingFires("0 6,18 * * *", "America/Los_Angeles", new Date("2026-12-21T13:00:00Z")), { today: 2, month: 22 });
  // 19:00 local: nothing left today.
  assert.deepEqual(remainingFires("0 6,18 * * *", "America/Los_Angeles", new Date("2026-12-22T03:00:00Z")), { today: 0, month: 20 });
});

test("manual runs must leave room for scheduled runs still to come", () => {
  const c = projectConfig();
  const spend = { todayUsd: 0, monthUsd: 100, gpuMonthUsd: 0 };
  assert.equal(preflight(c, spend).allowed, true);
  const r = preflight(c, spend, { reserved: { todayUsd: 10, monthUsd: 200 } });
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(" "), /reserved for scheduled runs/);
  assert.equal(preflight(c, spend, { reserved: { todayUsd: 5, monthUsd: 300 } }).allowed, true);
});
