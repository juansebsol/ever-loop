import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  agentName,
  buildAgentParams,
  buildDeploymentParams,
  buildEnvironmentParams,
  buildSessionParams,
  buildToolset,
  redact,
  ROLES,
  type Role,
} from "../src/anthropic/resources.ts";
import { renderKickoff, renderRolePrompt, renderTemplate } from "../src/anthropic/prompt.ts";
import { renderReadme } from "../src/memory/layout.ts";
import { ROOT, projectConfig } from "./helpers.ts";

const PROMPTS = join(ROOT, "prompts");
const inputs = { agentId: "agent_x", agentVersion: 3, environmentId: "env_x", memoryStoreId: "memstore_x", harnessFileId: "file_x", kickoff: "go", title: "t", trigger: "manual" as const };

function prompt(c: ReturnType<typeof projectConfig>, role: Role, repo = false): string {
  return renderRolePrompt(PROMPTS, c, role, {
    harnessMountPath: c.harness ? "/mnt/session/uploads/harness.tar.gz" : null,
    resultsMountPath: repo ? "/workspace/results" : null,
    agentNames: { researcher: agentName(c, "researcher"), developer: agentName(c, "developer") },
  });
}

test("sessions carry a native budget, the memory store and the harness", () => {
  const p = buildSessionParams(projectConfig(), inputs);
  assert.deepEqual(p.budget, { type: "limit", max_list_cost: { amount: "1000", currency: "USD" } });
  assert.deepEqual(p.agent, { type: "agent", id: "agent_x", version: 3 });
  assert.deepEqual((p.resources ?? []).map((r) => r.type), ["memory_store", "file"]);
  assert.equal(p.metadata?.everloop_topic, "video-upscaling");
  assert.equal(buildSessionParams(projectConfig(), { ...inputs, capUsd: 4 }).budget?.max_list_cost.amount, "400");
});

test("the results repository is attached only when a token is provided, and redacted in output", () => {
  const c = projectConfig((r) => (r.results_repository = { url: "https://github.com/example/results" }));
  assert.equal(buildSessionParams(c, inputs).resources?.some((r) => r.type === "github_repository"), false);
  const withRepo = buildSessionParams(c, { ...inputs, resultsToken: "secret-token" });
  assert.ok(withRepo.resources?.some((r) => r.type === "github_repository"));
  assert.ok(!JSON.stringify(redact(withRepo)).includes("secret-token"));
});

test("a disabled schedule yields a manual-only deployment", () => {
  const off = buildDeploymentParams(projectConfig(), inputs);
  assert.equal("schedule" in off, false);
  const on = buildDeploymentParams(projectConfig((r) => (r.schedule.enabled = true)), inputs);
  assert.deepEqual(on.schedule, { type: "cron", expression: "0 6 * * 1-5", timezone: "America/Los_Angeles" });
  assert.equal(on.budget?.max_list_cost.amount, "1000");
});

test("toolsets: researchers cannot run code, web follows config, approvals map to always_ask", () => {
  const cfg = (t: ReturnType<typeof buildToolset>) => Object.fromEntries((t.configs ?? []).map((c) => [c.name, c]));
  const enabled = (role: Role, c = projectConfig()) => Object.values(cfg(buildToolset(c, role))).filter((t) => t.enabled).map((t) => t.name).sort();
  assert.deepEqual(enabled("manager"), ["bash", "edit", "glob", "grep", "read", "web_fetch", "web_search", "write"]);
  assert.deepEqual(enabled("researcher"), ["edit", "glob", "grep", "read", "web_fetch", "web_search", "write"]);
  assert.deepEqual(enabled("developer"), ["bash", "edit", "glob", "grep", "read", "web_fetch", "write"]);
  assert.equal(buildToolset(projectConfig(), "researcher").default_config?.enabled, false, "tools not listed stay off");
  const noWeb = projectConfig((r) => (r.agent.web_research = false));
  for (const role of ROLES) assert.ok(!enabled(role, noWeb).some((t) => t?.startsWith("web_")), role);
  const ask = cfg(buildToolset(projectConfig((r) => (r.approvals = { require_for: ["bash"] })), "developer"));
  assert.deepEqual(ask.bash?.permission_policy, { type: "always_ask" });
});

test("the manager may call only the pinned team; team members cannot call anyone", () => {
  const c = projectConfig();
  const team = { researcher: { id: "agent_r", version: 2 }, developer: { id: "agent_d", version: 5 } };
  const manager = buildAgentParams(c, "manager", "x", team);
  assert.deepEqual(manager.model, { id: "claude-opus-5-6", effort: "high" });
  assert.deepEqual(manager.multiagent, {
    type: "multiagent_20261001",
    subagents: {
      type: "enabled",
      predefined_agents: [{ type: "agent", id: "agent_r", version: 2 }, { type: "agent", id: "agent_d", version: 5 }],
      inline_agents: { type: "disabled" },
    },
    workflows: { type: "disabled" },
  });
  const researcher = buildAgentParams(c, "researcher", "x", team);
  assert.deepEqual(researcher.model, { id: "claude-sonnet-5-6", effort: "medium" });
  assert.equal("multiagent" in researcher, false);
  assert.equal("multiagent" in buildAgentParams(c, "developer", "x", team), false);
  assert.deepEqual(ROLES.map((r) => agentName(c, r)).sort(), ["developer", "manager", "researcher"].map((r) => `everloop-video-upscaling-${r}`));
});

test("environment is cloud, limited networking, no MCP egress", () => {
  const e = buildEnvironmentParams(projectConfig());
  assert.equal(e.config?.type, "cloud");
  const net = (e.config as any).networking;
  assert.equal(net.type, "limited");
  assert.equal(net.allow_mcp_servers, false);
  assert.ok(net.allowed_hosts.includes("arxiv.org"));
});

test("every prompt renders with no unfilled placeholders, for every role, mode and repository setting", () => {
  for (const topic of ["video-upscaling", "exploration"]) {
    const c = projectConfig(() => {}, topic);
    for (const role of ROLES) {
      for (const repo of [false, true]) {
        const text = prompt(c, role, repo);
        assert.ok(!/\{\{\w+\}\}/.test(text), `${topic} ${role}`);
        assert.ok(!/undefined|\[object/.test(text), `${topic} ${role}`);
        assert.match(text, new RegExp(c.title));
      }
    }
    assert.match(renderKickoff(PROMPTS, c, { trigger: "manual", capUsd: 4, otherTopics: ["a: A"] }), /\$4\.00/);
  }
  assert.throws(() => renderTemplate("{{missing}}", {}));
});

test("prompts keep the manager's context small and wake it only for finished work", () => {
  const c = projectConfig();
  const manager = prompt(c, "manager");
  assert.match(manager, /one report per task, when it is finished/);
  assert.match(manager, /Do not read source code to get to know it/);
  assert.match(manager, /decide on a probe before anything runs/);
  assert.match(manager, /`cancelled` with verdict `not_evaluated`/);
  assert.match(manager, /Create it as soon as you know what this session will do/);
  assert.match(manager, /Do this after each review, before the next piece of work/);
  const developer = prompt(c, "developer");
  assert.match(developer, /Do not send the manager progress messages/);
  assert.match(developer, /progress\.md/);
  assert.match(developer, /under about 250 words/);
});

test("the manager's prompt names the team, the direction file and where results go", () => {
  const c = projectConfig();
  const manager = prompt(c, "manager", true);
  assert.match(manager, /everloop-video-upscaling-researcher/);
  assert.match(manager, /everloop-video-upscaling-developer/);
  assert.match(manager, /direction\.md/);
  assert.match(manager, /cloned at `\/workspace\/results`/);
  assert.match(manager, /git config user\.name "EverLoop"/);
  assert.match(prompt(c, "manager"), /No results repository is connected/);
  const explore = projectConfig(() => {}, "exploration");
  for (const repo of [false, true]) {
    const text = prompt(explore, "manager", repo);
    assert.match(text, /ideas\/shortlist\.json/);
    assert.doesNotMatch(text, /criteria_sha256|artifacts\/<EXP-id>|at most \d+ experiments/, "exploration does not run experiments");
  }
  assert.match(renderKickoff(PROMPTS, explore, { trigger: "manual", otherTopics: ["video-upscaling: X"] }), /- video-upscaling: X/);
});

test("exploration starts from papers, uses its budget, and knows the owner's taste", () => {
  const explore = projectConfig(() => {}, "exploration");
  const manager = prompt(explore, "manager");
  assert.match(manager, /\/workspace\/tools\/papers\.py scan --seen <memory directory>\/papers\/seen\.txt/);
  assert.match(manager, /tar -xzf \/mnt\/session\/uploads\/harness\.tar\.gz -C \/workspace\/tools/);
  assert.match(manager, /ideas\/feedback\.json/);
  assert.match(manager, /Do not stop after the first round/);
  assert.doesNotMatch(manager, /Unused budget is fine/);
  assert.match(prompt(projectConfig(), "manager"), /Unused budget is fine/);
  assert.ok(explore.environment.allowed_hosts.includes("hn.algolia.com"), "the paper tool searches Hacker News");
  const readme = renderReadme(explore);
  assert.match(readme.split("## Layout")[0]!, /`\/ideas\/feedback\.json`/);
  assert.doesNotMatch(readme.split("## Layout")[0]!, /seen\.txt/, "the long list of papers is not read at the start");
});
