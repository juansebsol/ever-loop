import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAgentParams, buildDeploymentParams, buildEnvironmentParams, buildSessionParams, buildToolset, redact } from "../src/anthropic/resources.ts";
import { renderTemplate, renderSystemPrompt } from "../src/anthropic/prompt.ts";
import { join } from "node:path";
import { ROOT, projectConfig } from "./helpers.ts";

const inputs = { agentId: "agent_x", agentVersion: 3, environmentId: "env_x", memoryStoreId: "memstore_x", harnessFileId: "file_x", kickoff: "go", title: "t", trigger: "manual" as const };

test("sessions carry a native budget, the memory store and the harness", () => {
  const p = buildSessionParams(projectConfig(), inputs);
  assert.deepEqual(p.budget, { type: "limit", max_list_cost: { amount: "500", currency: "USD" } });
  assert.deepEqual(p.agent, { type: "agent", id: "agent_x", version: 3 });
  const types = (p.resources ?? []).map((r) => r.type);
  assert.deepEqual(types, ["memory_store", "file"]);
  assert.equal(p.metadata?.everloop_project, "video-upscaling");
});

test("a lab repository is attached only when a token is provided, and redacted in output", () => {
  const c = projectConfig((r) => (r.lab_repository = { url: "https://github.com/example/lab" }));
  assert.equal(buildSessionParams(c, inputs).resources?.some((r) => r.type === "github_repository"), false);
  const withRepo = buildSessionParams(c, { ...inputs, labRepoToken: "secret-token" });
  assert.ok(withRepo.resources?.some((r) => r.type === "github_repository"));
  assert.ok(!JSON.stringify(redact(withRepo)).includes("secret-token"));
});

test("a disabled schedule yields a manual-only deployment", () => {
  const off = buildDeploymentParams(projectConfig(), inputs);
  assert.equal("schedule" in off, false);
  const on = buildDeploymentParams(projectConfig((r) => (r.schedule.enabled = true)), inputs);
  assert.deepEqual(on.schedule, { type: "cron", expression: "0 6,18 * * *", timezone: "America/Los_Angeles" });
  assert.equal(on.budget?.max_list_cost.amount, "500");
});

test("toolset: web tools follow config, approvals map to always_ask", () => {
  const cfg = (t: ReturnType<typeof buildToolset>) => Object.fromEntries((t.configs ?? []).map((c) => [c.name, c]));
  const noWeb = cfg(buildToolset(projectConfig((r) => (r.agent.web_research = false))));
  assert.equal(noWeb.web_search?.enabled, false);
  assert.equal(noWeb.web_fetch?.enabled, false);
  assert.equal(noWeb.bash?.enabled, true);
  const ask = cfg(buildToolset(projectConfig((r) => (r.approvals = { require_for: ["bash"] }))));
  assert.deepEqual(ask.bash?.permission_policy, { type: "always_ask" });
});

test("environment is cloud, limited networking, no MCP egress", () => {
  const e = buildEnvironmentParams(projectConfig());
  assert.equal(e.config?.type, "cloud");
  const net = (e.config as any).networking;
  assert.equal(net.type, "limited");
  assert.equal(net.allow_mcp_servers, false);
  assert.ok(net.allowed_hosts.includes("arxiv.org"));
});

test("the system prompt renders with no unfilled placeholders", () => {
  const c = projectConfig();
  const prompt = renderSystemPrompt(join(ROOT, "prompts"), c, { harnessMountPath: "/mnt/session/uploads/harness.tar.gz", labRepoMountPath: null });
  assert.ok(!/\{\{\w+\}\}/.test(prompt));
  assert.match(prompt, /video-upscaling/);
  assert.deepEqual(buildAgentParams(c, prompt).model, { id: "claude-opus-5-5", effort: "high" });
  assert.throws(() => renderTemplate("{{missing}}", {}));
});
