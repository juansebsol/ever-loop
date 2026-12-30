import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { checkCapabilities, ConfigError, listTopics, loadProject, parseProjectConfig } from "../src/config/load.ts";
import { paths } from "../src/paths.ts";
import { maxRuns, parseCron, CronError, remainingFires } from "../src/config/cron.ts";
import { checkBudgetConfig, preflight, usdToCents, scheduleExposure } from "../src/budget/policy.ts";
import { ROOT, copyWorkspace, projectConfig, tempDir } from "./helpers.ts";

/** Without shared settings and floors. */
const EMPTY = paths(tempDir());
const LAB = readFileSync(join(ROOT, "defaults", "lab.yaml"), "utf8");

test("the topics in the repository are valid, with nothing to warn about", () => {
  const p = paths(copyWorkspace());
  assert.deepEqual(listTopics(p), ["exploration", "video-upscaling"]);
  for (const name of listTopics(p)) {
    const { config, findings } = loadProject(p, name);
    assert.equal(config.name, name);
    assert.deepEqual(findings, [], name);
    assert.equal(config.compute.gpu_enabled, false);
    assert.equal(config.schedule.enabled, false);
  }
});

test("topic settings override lab settings key by key, lists as a whole", () => {
  const topic = {
    name: "small-topic", title: "t", objective: "x".repeat(30), research_question: "a question here",
    budget: { session_usd: 3 }, team: { agents: { developer: { count: 2 }, tester: { count: 3 } } }, environment: { allowed_hosts: ["example.org"] },
  };
  const { config } = parseProjectConfig(EMPTY, stringify(topic), "topic", LAB);
  assert.equal(config.budget.session_usd, 3);
  assert.equal(config.budget.monthly_usd, 100);
  assert.deepEqual(config.team.agents.developer, { name: "Developer", like: "developer", count: 2, model: "claude-opus-5-6", effort: "high" });
  assert.equal(config.team.agents.researcher!.count, 1);
  assert.equal(config.team.agents.tester, undefined, "a topic cannot bring in somebody its floor does not have");
  assert.deepEqual(config.environment.allowed_hosts, ["example.org"]);
  assert.throws(() => parseProjectConfig(EMPTY, stringify(topic), "topic", "surprise: 1\n"), ConfigError);
});

test("the results repository may not be a read-only subject", () => {
  const same = (url: string) => {
    const c = projectConfig((r) => (r.results_repository = { url }));
    return checkCapabilities(c).some((f) => f.code === "results.is_subject" && f.severity === "error");
  };
  assert.equal(same("https://github.com/juansebsol/re-pixel"), true);
  assert.equal(same("https://github.com/JuanSebSol/Re-Pixel.git"), true);
  assert.equal(same("https://github.com/juansebsol/ever-loop-results"), false);
});

test("unknown keys and bad names are rejected", () => {
  const base = { name: "ok-name", title: "t", objective: "x".repeat(30), research_question: "a question here", budget: { session_usd: 1, daily_usd: 2, monthly_usd: 10 } };
  assert.ok(parseProjectConfig(EMPTY, stringify(base)).config);
  assert.throws(() => parseProjectConfig(EMPTY, stringify({ ...base, surprise: 1 })), ConfigError);
  assert.throws(() => parseProjectConfig(EMPTY, stringify({ ...base, name: "Bad Name" })), ConfigError);
  assert.throws(() => parseProjectConfig(EMPTY, stringify({ ...base, budget: { ...base.budget, session_usd: 0.1 } })), ConfigError);
});

test("paid GPU providers are refused until implemented", () => {
  const text = stringify({
    name: "gpu-test", title: "t", objective: "x".repeat(30), research_question: "a question here",
    budget: { session_usd: 1, daily_usd: 2, monthly_usd: 10, gpu_monthly_usd: 5 },
    compute: { gpu_enabled: true, providers: ["modal"] },
  });
  const { findings } = parseProjectConfig(EMPTY, text);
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
    r.budget.session_usd = 5;
    r.schedule.cron = "0 */4 * * *";
  });
  const errors = checkBudgetConfig(tooMany).filter((f) => f.severity === "error").map((f) => f.code);
  assert.ok(errors.includes("schedule.daily_exceeds"));
  const exp = scheduleExposure(tooMany);
  assert.equal(exp.runsPerDay, 7);
  assert.equal(exp.dailyUsd, 35);
});

test("preflight assumes the new session spends its whole cap", () => {
  const c = projectConfig((r) => (r.budget = { session_usd: 5, daily_usd: 10, monthly_usd: 450 }));
  assert.equal(preflight(c, { todayUsd: 5, monthUsd: 100, gpuMonthUsd: 0 }).allowed, true);
  const r = preflight(c, { todayUsd: 5.01, monthUsd: 100, gpuMonthUsd: 0 });
  assert.equal(r.allowed, false);
  assert.match(r.reasons[0]!, /today's limit is/);
  assert.equal(preflight(c, { todayUsd: 5.01, monthUsd: 100, gpuMonthUsd: 0 }, { capUsd: 4 }).allowed, true, "a smaller cap can still fit");
  assert.equal(preflight(c, { todayUsd: 0, monthUsd: 446, gpuMonthUsd: 0 }).reasons[0], "this month's limit is $450, and $446.00 is spent. Only $4.00 is left, but this session may cost up to $5 (to raise the limit, run: everloop limits)");
  assert.match(preflight(c, { todayUsd: 0, monthUsd: 478.19, gpuMonthUsd: 0 }).reasons[0]!, /\$478\.19 is spent\. Nothing is left/);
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
  const c = projectConfig((r) => (r.budget = { session_usd: 5, daily_usd: 10, monthly_usd: 450 }));
  const spend = { todayUsd: 0, monthUsd: 100, gpuMonthUsd: 0 };
  assert.equal(preflight(c, spend).allowed, true);
  const r = preflight(c, spend, { reserved: { todayUsd: 10, monthUsd: 200 } });
  assert.equal(r.allowed, false);
  assert.match(r.reasons.join(" "), /reserved for scheduled runs/);
  assert.equal(preflight(c, spend, { reserved: { todayUsd: 5, monthUsd: 300 } }).allowed, true);
});
