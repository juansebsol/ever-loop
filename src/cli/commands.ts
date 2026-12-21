import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { CONFIG_FILE, listProjects, loadProject, parseProjectConfig, type LoadedProject } from "../config/load.ts";
import { maxRuns } from "../config/cron.ts";
import { paths as resolvePaths, projectStateDir, type Paths } from "../paths.ts";
import { readState, statePath } from "../state.ts";
import { createClient, credentialHint, describeApiError, sessionUrl } from "../anthropic/client.ts";
import { provision, renderAgentPrompt, seedMemory } from "../anthropic/provision.ts";
import { downloadOutputs, scheduleReservation, StartError, startSession, watchSession } from "../anthropic/sessions.ts";
import { applySchedule, planSchedule, setPaused } from "../anthropic/deployments.ts";
import { redact } from "../anthropic/resources.ts";
import { LocalMemoryBackend, mirror, RemoteMemoryBackend, type MemoryBackend } from "../memory/backend.ts";
import { auditLedger, loadLedger } from "../experiments/ledger.ts";
import { experimentJsonSchema } from "../experiments/schema.ts";
import { listAgentSessions, readExternalSpend, summarizeSpend } from "../budget/ledger.ts";
import { preflight, scheduleExposure } from "../budget/policy.ts";
import { buildProjectReport } from "../reports/render.ts";
import { createLocalSim, describeProviders, selectHardware } from "../providers/registry.ts";
import type { GpuJobSpec } from "../providers/types.ts";
import { c, confirm, duration, err, heading, kv, mark, money, out, statusText, table, UserError } from "./ui.ts";

export interface Flags {
  [key: string]: string | boolean | undefined;
}

export interface Ctx {
  paths: Paths;
  args: string[];
  flags: Flags;
}

let cachedClient: Anthropic | null = null;
function client(): Anthropic {
  cachedClient ??= createClient();
  return cachedClient;
}

function requireProject(ctx: Ctx, position = 0): LoadedProject {
  const name = ctx.args[position];
  if (!name) {
    const known = listProjects(ctx.paths);
    throw new UserError(`missing project name${known.length ? ` (projects: ${known.join(", ")})` : ""}`);
  }
  const project = loadProject(ctx.paths, name);
  const errors = project.findings.filter((f) => f.severity === "error");
  if (errors.length) {
    throw new UserError(`${project.file} has problems:\n${errors.map((f) => `  ${mark.fail()} ${f.message}`).join("\n")}`);
  }
  return project;
}

function labToken(project: LoadedProject): string | undefined {
  const env = project.config.lab_repository?.token_env;
  return env ? process.env[env] || undefined : undefined;
}

function localMemoryDir(p: Paths, project: string, kind: "mirror" | "demo"): string {
  return join(projectStateDir(p, project), kind === "mirror" ? "memory-mirror" : "demo-memory");
}

/** Memory backend for read commands: remote store, or a local copy with --local / --demo. */
function memoryFor(ctx: Ctx, project: LoadedProject): MemoryBackend {
  if (ctx.flags.demo) return new LocalMemoryBackend(localMemoryDir(ctx.paths, project.config.name, "demo"));
  if (ctx.flags.local) return new LocalMemoryBackend(localMemoryDir(ctx.paths, project.config.name, "mirror"));
  const state = readState(ctx.paths, project.config.name);
  if (!state.memory_store_id) {
    throw new UserError(`no memory store yet (run: everloop provision ${project.config.name}, or use --demo for the offline demo)`);
  }
  return new RemoteMemoryBackend(client(), state.memory_store_id);
}

function printFindings(project: LoadedProject): void {
  for (const f of project.findings) out(`  ${f.severity === "error" ? mark.fail() : mark.warn()} ${f.message}`);
}

// ---------------------------------------------------------------------------

export async function cmdInit(ctx: Ctx): Promise<void> {
  mkdirSync(ctx.paths.state, { recursive: true });
  heading("EverLoop workspace");
  kv([
    ["root", ctx.paths.root],
    ["projects", listProjects(ctx.paths).join(", ") || c.dim("none")],
    ["local state", ctx.paths.state],
    ["credentials", credentialHint()],
  ]);
  out();
  out("Next steps:");
  out(`  1. ${c.bold("ant auth login")}  (or export ANTHROPIC_API_KEY)`);
  out(`  2. ${c.bold("everloop doctor")}`);
  out(`  3. ${c.bold("everloop demo")}            offline run, no credentials needed`);
  out(`  4. ${c.bold("everloop provision <project>")} then ${c.bold("everloop run <project>")}`);
}

export async function cmdLogin(_ctx: Ctx): Promise<void> {
  heading("Credentials");
  out("EverLoop does not store credentials. It uses whatever the official Anthropic SDK finds:");
  out(`  1. ${c.bold("ant auth login")}   browser sign-in to the Claude Console (recommended)`);
  out(`  2. ${c.bold("export ANTHROPIC_API_KEY=...")}   an API key from the Console`);
  out();
  out(`Detected: ${credentialHint()}`);
  out(c.dim("Use a dedicated, non-default Console workspace with its own spend limit for EverLoop (see docs/budget-management.md)."));
  out(c.dim("Set EVERLOOP_WORKSPACE to that workspace's ID so session links open in the right place."));
  if (credentialHint() !== "none found") {
    try {
      await client().models.retrieve("claude-opus-5-5");
      out(`${mark.ok()} API reachable and credentials accepted`);
    } catch (e) {
      out(`${mark.fail()} ${describeApiError(e)}`);
    }
  }
}

export async function cmdDoctor(ctx: Ctx): Promise<void> {
  heading("EverLoop doctor");
  const checks: Array<[boolean | "warn", string]> = [];
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  checks.push([nodeMajor >= 24, `Node ${process.versions.node} (needs >= 24 for native TypeScript)`]);
  try {
    execFileSync("tar", ["--version"], { stdio: "ignore" });
    checks.push([true, "tar available (harness packaging)"]);
  } catch {
    checks.push([false, "tar not found (needed to package the experiment harness)"]);
  }
  const py = findPython(ctx.paths);
  if (py) {
    const r = spawnSync(py, ["-c", "import sys, numpy; print(sys.version.split()[0], numpy.__version__)"], { encoding: "utf8" });
    checks.push(r.status === 0 ? [true, `Python ${r.stdout.trim().replace(" ", " with numpy ")} (${py})`] : ["warn", `${py} found but numpy is missing (run: npm run setup:python)`]);
  } else checks.push(["warn", "Python 3.10+ not found (only needed for the offline demo and harness tests)"]);

  const cred = credentialHint();
  if (cred === "none found") checks.push(["warn", "no Anthropic credentials found (run: ant auth login); offline demo still works"]);
  else {
    try {
      await client().models.retrieve("claude-opus-5-5");
      checks.push([true, `Anthropic API reachable (credentials: ${cred})`]);
    } catch (e) {
      checks.push([false, `Anthropic API: ${describeApiError(e)}`]);
    }
  }
  for (const [ok, msg] of checks) out(`  ${ok === true ? mark.ok() : ok === "warn" ? mark.warn() : mark.fail()} ${msg}`);

  const names = ctx.args[0] ? [ctx.args[0]] : listProjects(ctx.paths);
  for (const name of names) {
    out();
    heading(`Project ${name}`);
    try {
      const p = loadProject(ctx.paths, name);
      if (!p.findings.length) out(`  ${mark.ok()} configuration valid`);
      printFindings(p);
      const exp = scheduleExposure(p.config);
      out(
        `  ${mark.info()} schedule ${p.config.schedule.enabled ? "enabled" : "disabled"}: "${p.config.schedule.cron}" (${p.config.schedule.timezone}), worst case ${exp.runsPerDay} sessions/day = ${money(exp.dailyUsd)}/day, ${money(exp.monthlyUsd)}/month`,
      );
      const st = readState(ctx.paths, name);
      out(`  ${st.agent_id ? mark.ok() : mark.info()} ${st.agent_id ? `provisioned (agent ${st.agent_id} v${st.agent_version})` : "not provisioned"}`);
      if (p.config.lab_repository && !labToken(p)) out(`  ${mark.warn()} ${p.config.lab_repository.token_env} is not set; sessions will run without the lab repository`);
    } catch (e) {
      out(`  ${mark.fail()} ${(e as Error).message}`);
      if ((e as { issues?: string[] }).issues) for (const i of (e as { issues: string[] }).issues) out(`      ${i}`);
    }
  }
}

export async function cmdCreate(ctx: Ctx): Promise<void> {
  const name = ctx.args[0];
  if (!name) throw new UserError("usage: everloop create <name> [--title \"...\"]");
  const dir = join(ctx.paths.projects, name);
  const file = join(dir, CONFIG_FILE);
  if (existsSync(file)) throw new UserError(`${file} already exists`);
  const title = typeof ctx.flags.title === "string" ? ctx.flags.title : name.replace(/-/g, " ");
  const template = readFileSync(join(ctx.paths.root, "configs", "project-template.yaml"), "utf8")
    .replaceAll("{{name}}", name)
    .replaceAll("{{title}}", title);
  // Validate before writing so a bad name fails early.
  const { findings } = parseProjectConfig(template, file);
  mkdirSync(join(dir, "memory-seed", "state"), { recursive: true });
  writeFileSync(file, template);
  out(`${mark.ok()} created ${file}`);
  for (const f of findings) out(`  ${f.severity === "error" ? mark.fail() : mark.warn()} ${f.message}`);
  out(`Edit the objective and constraints, add hypotheses to memory-seed/state/backlog.md, then run: everloop provision ${name}`);
}

export async function cmdProjects(ctx: Ctx): Promise<void> {
  const rows = listProjects(ctx.paths).map((name) => {
    try {
      const p = loadProject(ctx.paths, name);
      const st = readState(ctx.paths, name);
      return [name, p.config.title, st.agent_id ? "provisioned" : "local only", st.paused ? c.yellow("paused") : p.config.schedule.enabled ? "scheduled" : "manual"];
    } catch (e) {
      return [name, c.red((e as Error).message), "", ""];
    }
  });
  if (!rows.length) return out("No projects. Create one with: everloop create <name>");
  table(["PROJECT", "TITLE", "RESOURCES", "MODE"], rows, { maxWidth: [24, 60, 12, 10] });
}

export async function cmdAgents(_ctx: Ctx): Promise<void> {
  const rows: string[][] = [];
  for await (const a of client().beta.agents.list()) {
    if (a.metadata?.managed_by !== "everloop") continue;
    rows.push([a.id, a.name, String(a.version), typeof a.model === "string" ? a.model : a.model.id, a.updated_at?.slice(0, 16) ?? ""]);
  }
  if (!rows.length) return out("No EverLoop agents in this workspace yet.");
  table(["AGENT", "NAME", "VERSION", "MODEL", "UPDATED"], rows);
}

export async function cmdPrompt(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  out(renderAgentPrompt(ctx.paths, project));
}

export async function cmdProvision(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const dryRun = Boolean(ctx.flags["dry-run"]);
  heading(`${dryRun ? "Plan for" : "Provisioning"} ${project.config.name}`);
  printFindings(project);
  await provision({
    client: client(),
    paths: ctx.paths,
    project,
    dryRun,
    onStep: (s) => {
      const action = s.action === "unchanged" ? c.dim(s.action) : c.cyan(s.action);
      out(`  ${s.action === "unchanged" ? mark.info() : mark.ok()} ${s.resource.padEnd(14)} ${action.padEnd(9)} ${s.id ?? ""} ${s.detail ? c.dim(s.detail) : ""}`);
    },
  });
  if (!dryRun) out(c.dim(`State saved to ${statePath(ctx.paths, project.config.name)}. Provisioning is free; sessions are billed.`));
}

export async function cmdRun(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const name = project.config.name;
  const dryRun = Boolean(ctx.flags["dry-run"]);
  const token = labToken(project);
  if (project.config.lab_repository && !token) out(`${mark.warn()} ${project.config.lab_repository.token_env} not set: running without the lab repository`);
  let result;
  try {
    const provisioned = Boolean(readState(ctx.paths, name).agent_id);
    result = await startSession({
      client: dryRun && !provisioned ? null : client(),
      paths: ctx.paths,
      project,
      dryRun,
      note: typeof ctx.flags.note === "string" ? ctx.flags.note : undefined,
      labRepoToken: token,
    });
  } catch (e) {
    if (e instanceof StartError) throw new UserError(e.message);
    throw e;
  }
  const pf = result.preflight;
  heading(`${dryRun ? "Dry run" : "Session"} for ${name}`);
  kv([
    ["session cap", money(project.config.budget.session_usd)],
    ["left today", result.spendKnown ? `${money(pf.remainingTodayUsd)} of ${money(project.config.budget.daily_usd)}` : c.dim("unknown until provisioned")],
    ["left this month", result.spendKnown ? `${money(pf.remainingMonthUsd)} of ${money(project.config.budget.monthly_usd)}` : c.dim("unknown until provisioned")],
    ["preflight", pf.allowed ? c.green("ok") : c.red(pf.reasons.join("; "))],
  ]);
  if (dryRun) {
    out();
    out(JSON.stringify(result.request, null, 2));
    return;
  }
  const sid = result.sessionId!;
  out(`  ${mark.ok()} started ${c.bold(sid)}`);
  out(`  ${c.dim(sessionUrl(sid))}`);
  out(c.dim("  The session runs in Anthropic's cloud; you can close this terminal at any time."));
  if (ctx.flags["no-watch"]) return;
  out();
  await followSession(ctx, name, sid);
}

async function followSession(ctx: Ctx, project: string, sid: string): Promise<void> {
  const interactive = process.stdin.isTTY && !ctx.flags["no-approve"];
  const ac = new AbortController();
  const onSigint = () => {
    out(c.dim("\nDetached. The session keeps running; re-attach with: everloop watch " + project + " " + sid));
    ac.abort();
  };
  process.once("SIGINT", onSigint);
  try {
    const summary = await watchSession(
      client(),
      sid,
      {
        line: (t) => out(t),
        ...(interactive ? { approve: (call) => confirm(`  Allow ${call.name}: ${call.summary}?`) } : {}),
      },
      { signal: ac.signal },
    );
    if (ac.signal.aborted) return;
    out();
    heading("Session finished");
    kv([
      ["stop reason", summary.stopReason],
      ["status", summary.status],
      ["spend", money(summary.listCostUsd)],
      ["active time", duration(summary.activeSeconds)],
      ["tool calls", `${summary.toolCalls} (${summary.toolErrors} errors)`],
    ]);
    const files = await downloadOutputs(client(), ctx.paths, project, sid);
    if (files.length) out(`  ${mark.ok()} downloaded ${files.length} output file(s) to ${join(projectStateDir(ctx.paths, project), "sessions", sid, "outputs")}`);
    out(c.dim(`  Next: everloop report ${project}`));
  } finally {
    process.off("SIGINT", onSigint);
  }
}

export async function cmdWatch(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  let sid = ctx.args[1];
  if (!sid) {
    const st = readState(ctx.paths, project.config.name);
    if (!st.agent_id) throw new UserError("project not provisioned");
    const sessions = await listAgentSessions(client(), st.agent_id, 7);
    sid = sessions[0]?.id;
    if (!sid) throw new UserError("no sessions in the last 7 days");
  }
  out(c.dim(sessionUrl(sid)));
  await followSession(ctx, project.config.name, sid);
}

export async function cmdStatus(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const cfg = project.config;
  const st = readState(ctx.paths, cfg.name);
  heading(`${cfg.title}`);
  kv([
    ["project", cfg.name],
    ["model", `${cfg.agent.model} (effort ${cfg.agent.effort})`],
    ["agent", st.agent_id ? `${st.agent_id} v${st.agent_version}` : null],
    ["environment", st.environment_id],
    ["memory store", st.memory_store_id],
    ["harness", st.harness ? `${st.harness.file_id} (${st.harness.sha256.slice(0, 12)})` : null],
    ["schedule", st.deployment_id ? `${st.deployment_id} ${cfg.schedule.enabled ? `"${cfg.schedule.cron}" ${cfg.schedule.timezone}` : "(manual only)"}` : cfg.schedule.enabled ? "configured, not applied" : "disabled"],
    ["paused", st.paused ? c.yellow("yes") : "no"],
  ]);
  printFindings(project);
  if (!st.agent_id) return;
  const sessions = await listAgentSessions(client(), st.agent_id);
  const spend = summarizeSpend(sessions, readExternalSpend(ctx.paths, cfg.name), cfg.schedule.timezone);
  out();
  heading("Budget");
  kv([
    ["today", `${money(spend.todayUsd)} of ${money(cfg.budget.daily_usd)} (${spend.sessionsToday} sessions)`],
    ["this month", `${money(spend.monthUsd)} of ${money(cfg.budget.monthly_usd)} (${spend.sessionsThisMonth} sessions)`],
    ["GPU this month", `${money(spend.gpuMonthUsd)} of ${money(cfg.budget.gpu_monthly_usd)}`],
    ["next session", preflight(cfg, spend, { paused: st.paused, reserved: scheduleReservation(cfg, st) }).allowed ? c.green("allowed") : c.red("blocked by budget, scheduled-run reservation or pause")],
  ]);
  if (st.deployment_id) {
    try {
      const d = await client().beta.deployments.retrieve(st.deployment_id);
      out();
      heading("Schedule");
      kv([
        ["status", d.status + (d.paused_reason ? ` (${JSON.stringify(d.paused_reason)})` : "")],
        ["next runs", (d.schedule?.upcoming_runs_at ?? []).slice(0, 3).join(", ") || null],
        ["last run", d.schedule?.last_run_at ?? null],
      ]);
    } catch (e) {
      out(`  ${mark.warn()} deployment: ${describeApiError(e)}`);
    }
  }
  out();
  heading("Recent sessions");
  if (!sessions.length) return out("  none yet");
  table(
    ["SESSION", "CREATED", "STATUS", "SPEND", "CAP", "ACTIVE", "TRIGGER"],
    sessions.slice(0, 10).map((s) => [s.id, s.createdAt.slice(0, 16).replace("T", " "), statusText(s.status), money(s.listCostUsd), money(s.budgetUsd), duration(s.activeSeconds), s.deploymentId ? "scheduled" : "manual"]),
  );
}

export async function cmdExperiments(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const ledger = await loadLedger(memoryFor(ctx, project));
  if (ctx.flags.json) return out(JSON.stringify(ledger.records, null, 2));
  if (!ledger.records.length && !ledger.invalid.length) return out("No experiments recorded yet.");
  table(
    ["ID", "DATE", "STATUS", "EVIDENCE", "VERDICT", "QUESTION"],
    ledger.records.map((r) => [r.id, r.created_at.slice(0, 10), statusText(r.status), r.evidence_level, statusText(r.outcome.verdict), r.research_question]),
    { maxWidth: [10, 10, 12, 12, 14, 70] },
  );
  const audit = auditLedger(ledger);
  if (audit.length || ctx.flags.audit) {
    out();
    heading("Integrity checks");
    if (!audit.length) out(`  ${mark.ok()} no problems found`);
    for (const f of audit) out(`  ${f.severity === "error" ? mark.fail() : mark.warn()} ${f.experiment}: ${f.message}`);
  }
}

export async function cmdResults(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const id = ctx.args[1];
  if (!id) throw new UserError("usage: everloop results <project> <EXP-NNNN>");
  const ledger = await loadLedger(memoryFor(ctx, project));
  const r = ledger.records.find((x) => x.id === id);
  if (!r) throw new UserError(`no valid record ${id}`);
  if (ctx.flags.json) return out(JSON.stringify(r, null, 2));
  heading(`${r.id}: ${r.research_question}`);
  kv([
    ["status", statusText(r.status)],
    ["verdict", statusText(r.outcome.verdict)],
    ["evidence", r.evidence_level],
    ["created", r.created_at],
    ["session", r.session_id],
    ["harness", `${r.source_revision.harness_version} (${r.source_revision.code_sha256.slice(0, 12)})`],
    ["platform", `${r.environment.platform}, ${r.environment.hardware.logical_cpus ?? "?"} CPUs, ${r.environment.hardware.ram_gb ?? "?"} GB`],
    ["wall time", duration(r.resources.wall_time_s)],
  ]);
  out();
  out(`  ${c.bold("Hypothesis")}  ${r.hypothesis.statement}`);
  out(`  ${c.bold("Falsified if")}  ${r.hypothesis.falsified_if}`);
  out();
  heading("Criteria (frozen at proposal)");
  table(
    ["ID", "METRIC", "SCOPE", "THRESHOLD", "OBSERVED", "RESULT"],
    r.success_criteria.map((cr) => {
      const res = r.outcome.criteria_results.find((x) => x.id === cr.id);
      return [cr.id, cr.metric, cr.scope, `${cr.op} ${cr.threshold}`, res?.observed?.toFixed(4) ?? null, res?.passed === true ? c.green("pass") : res?.passed === false ? c.red("fail") : c.dim("n/a")];
    }),
  );
  if (!r.outcome.criteria_intact) out(`  ${mark.fail()} criteria changed after proposal`);
  out();
  out(`  ${r.outcome.summary}`);
  if (r.conclusions.length) {
    out();
    heading("Conclusions");
    for (const x of r.conclusions) out(`  - ${x}`);
  }
  if (r.limitations.length) {
    out();
    heading("Limitations");
    for (const x of r.limitations) out(`  - ${x}`);
  }
  const groups = Object.keys(r.summary);
  if (groups.length) {
    out();
    heading("Summary by strategy and scenario group");
    const metrics = ["reuse_ratio", "work_saved_vs_tiled", "time_fraction_vs_tiled", "min:psnr_vs_full_db", "max:max_seam_excess_255", "ghost_mae_255"];
    const rows: Array<Array<string | null>> = [];
    for (const strategy of groups) {
      for (const [group, m] of Object.entries(r.summary[strategy]!)) {
        rows.push([strategy, group, ...metrics.map((k) => (m[k] === undefined || m[k] === null ? null : m[k]!.toFixed(3)))]);
      }
    }
    table(["STRATEGY", "GROUP", ...metrics.map((m) => m.replace(/_255$/, "").replace(/^(min|max):/, "$1 ").toUpperCase())], rows);
  }
}

export async function cmdMemory(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const mem = memoryFor(ctx, project);
  const sub = ctx.args[1] ?? "ls";
  if (sub === "ls") {
    const prefix = ctx.args[2] ?? "/";
    const entries = await mem.list(prefix);
    table(["PATH", "BYTES", "UPDATED"], entries.map((e) => [e.path, e.bytes, e.updatedAt?.slice(0, 16).replace("T", " ") ?? null]));
    return;
  }
  if (sub === "cat") {
    const path = ctx.args[2];
    if (!path) throw new UserError("usage: everloop memory <project> cat <path>");
    const text = await mem.read(path);
    if (text === null) throw new UserError(`no memory at ${path}`);
    process.stdout.write(text.endsWith("\n") ? text : text + "\n");
    return;
  }
  if (sub === "seed") {
    const results = await seedMemory(mem, project);
    for (const [path, r] of Object.entries(results)) out(`  ${r === "created" || r === "updated" ? mark.ok() : mark.info()} ${path} ${c.dim(r)}`);
    return;
  }
  throw new UserError("usage: everloop memory <project> [ls [prefix] | cat <path> | seed] [--local|--demo]");
}

export async function cmdSync(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const name = project.config.name;
  const st = readState(ctx.paths, name);
  if (!st.memory_store_id || !st.agent_id) throw new UserError("project not provisioned");
  const dir = localMemoryDir(ctx.paths, name, "mirror");
  const counts = await mirror(new RemoteMemoryBackend(client(), st.memory_store_id), new LocalMemoryBackend(dir));
  out(`${mark.ok()} memory mirrored to ${dir}: ${counts.created} new, ${counts.updated} updated, ${counts.unchanged} unchanged`);
  out(c.dim("  The mirror keeps files after the store's 30-day version retention; commit it to keep a permanent record."));
  const sessions = await listAgentSessions(client(), st.agent_id, 31);
  let total = 0;
  for (const s of sessions.filter((x) => x.status !== "running")) {
    const target = join(projectStateDir(ctx.paths, name), "sessions", s.id, "outputs");
    if (existsSync(target)) continue;
    total += (await downloadOutputs(client(), ctx.paths, name, s.id)).length;
  }
  out(`${mark.ok()} downloaded ${total} new output file(s) from ${sessions.length} recent session(s)`);
}

export async function cmdCosts(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const cfg = project.config;
  const st = readState(ctx.paths, cfg.name);
  const exp = scheduleExposure(cfg);
  heading(`Costs for ${cfg.name}`);
  kv([
    ["session cap", `${money(cfg.budget.session_usd)} (hard, platform-enforced)`],
    ["daily ceiling", money(cfg.budget.daily_usd)],
    ["monthly ceiling", money(cfg.budget.monthly_usd)],
    ["GPU monthly", money(cfg.budget.gpu_monthly_usd)],
    ["schedule exposure", `${exp.runsPerDay}/day → ${money(exp.dailyUsd)}/day, ${money(exp.monthlyUsd)}/31 days${cfg.schedule.enabled ? "" : c.dim(" (schedule disabled)")}`],
  ]);
  if (!st.agent_id) return;
  const sessions = await listAgentSessions(client(), st.agent_id);
  const spend = summarizeSpend(sessions, readExternalSpend(ctx.paths, cfg.name), cfg.schedule.timezone);
  out();
  kv([
    ["spent today", money(spend.todayUsd)],
    ["spent this month", money(spend.monthUsd)],
    ["external GPU", money(spend.gpuMonthUsd)],
    ...(spend.unpricedSessions ? ([["note", `${spend.unpricedSessions} session(s) not priced yet; counted at their cap`]] as Array<[string, string]>) : []),
  ]);
  if (cfg.budget.anthropic_monthly_credits_usd !== undefined) {
    out(c.dim(`  Organization credits: ${money(cfg.budget.anthropic_monthly_credits_usd)}/month. The credit balance is not exposed by the API; check Console → Billing.`));
  }
  out();
  table(
    ["SESSION", "DATE", "SPEND", "INPUT", "OUTPUT", "CACHE READ", "ACTIVE"],
    sessions.map((s) => [s.id, s.createdAt.slice(0, 10), money(s.listCostUsd), s.inputTokens, s.outputTokens, s.cacheReadTokens, duration(s.activeSeconds)]),
  );
}

export async function cmdReport(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const mem = memoryFor(ctx, project);
  let spend: { todayUsd: number; monthUsd: number } | undefined;
  const st = readState(ctx.paths, project.config.name);
  if (mem.kind === "remote" && st.agent_id) {
    const s = summarizeSpend(await listAgentSessions(client(), st.agent_id), readExternalSpend(ctx.paths, project.config.name), project.config.schedule.timezone);
    spend = { todayUsd: s.todayUsd, monthUsd: s.monthUsd };
  }
  const report = await buildProjectReport(project.config, mem, { spend });
  if (ctx.flags.json) return out(JSON.stringify(report.json, null, 2));
  if (typeof ctx.flags.out === "string") {
    writeFileSync(ctx.flags.out, report.markdown);
    writeFileSync(ctx.flags.out.replace(/\.md$/, "") + ".json", JSON.stringify(report.json, null, 2));
    out(`${mark.ok()} wrote ${ctx.flags.out} and its .json`);
    return;
  }
  out(report.markdown);
}

export async function cmdSchedule(ctx: Ctx): Promise<void> {
  const project = requireProject(ctx);
  const cfg = project.config;
  const plan = planSchedule(ctx.paths, project, labToken(project));
  heading(`Schedule for ${cfg.name}`);
  const runs = maxRuns(cfg.schedule.cron);
  kv([
    ["cron", `"${cfg.schedule.cron}" in ${cfg.schedule.timezone}${cfg.schedule.enabled ? "" : c.dim(" (disabled: deployment would be manual-only)")}`],
    ["worst case", `${runs.perDay} sessions/day × ${money(cfg.budget.session_usd)} = ${money(plan.exposure.dailyUsd)}/day; ${money(plan.exposure.monthlyUsd)} per 31 days`],
    ["ceilings", `${money(cfg.budget.daily_usd)}/day, ${money(cfg.budget.monthly_usd)}/month`],
    ["action", plan.action],
  ]);
  for (const e of plan.errors) out(`  ${mark.fail()} ${e}`);
  if (!ctx.flags.apply) {
    out();
    out(c.dim("Nothing was created. A scheduled deployment starts billable sessions on its own; review the plan, then run:"));
    out(`  everloop schedule ${cfg.name} --apply`);
    if (ctx.flags.verbose) out(JSON.stringify(redact(plan.request), null, 2));
    return;
  }
  if (plan.errors.length) throw new UserError("fix the problems above first");
  if (cfg.schedule.enabled && !ctx.flags.yes) {
    const ok = await confirm(`Create a recurring deployment that can spend up to ${money(plan.exposure.monthlyUsd)} per month?`);
    if (!ok) throw new UserError("cancelled");
  }
  const r = await applySchedule(client(), ctx.paths, project, labToken(project));
  out(`${mark.ok()} deployment ${r.id} ${r.action === "create" ? "created" : "updated"}`);
  if (r.upcoming.length) out(`  next runs: ${r.upcoming.slice(0, 3).join(", ")}`);
}

export async function cmdPause(ctx: Ctx, paused: boolean): Promise<void> {
  const project = requireProject(ctx);
  const st = readState(ctx.paths, project.config.name);
  const r = await setPaused(st.deployment_id ? client() : null, ctx.paths, project.config.name, paused);
  out(`${mark.ok()} ${project.config.name} ${paused ? "paused" : "resumed"}${r.deploymentId ? ` (deployment ${r.deploymentId} ${paused ? "paused" : "unpaused"})` : ""}`);
  if (!paused && r.deploymentId) out(c.dim("  Missed scheduled runs are not backfilled."));
}

export async function cmdProviders(ctx: Ctx): Promise<void> {
  if (ctx.args[0] === "simulate") return simulateJob(ctx);
  const providers = await describeProviders(ctx.paths);
  for (const p of providers) {
    out(`${p.implemented ? mark.ok() : mark.info()} ${c.bold(p.displayName)} ${c.dim(`(${p.id})`)}  ${p.status}`);
    table(
      ["HARDWARE", "GPU", "VRAM", "$/HOUR", "OVERHEAD", "BACKENDS", "PRICE SOURCE"],
      p.offers.map((o) => [o.id, o.gpu?.model ?? "cpu", o.gpu ? `${o.gpu.vramGb} GB` : null, o.usdPerHour.toFixed(3), `${o.overheadSeconds}s`, o.backends.join(","), o.priceSource]),
      { maxWidth: [14, 22, 6, 7, 8, 24, 48] },
    );
    out();
  }
  out(c.dim("Paid providers stay disabled until a provider-side spend cap is configured (docs/infrastructure.md)."));
}

async function simulateJob(ctx: Ctx): Promise<void> {
  const sim = createLocalSim(ctx.paths);
  const spec: GpuJobSpec = {
    jobId: `sim-${Date.now()}`,
    project: "video-upscaling",
    experimentId: "EXP-0000",
    benchmark: { id: "vreuse-sim-check", version: "0.0.1" },
    params: { model: "realesr-general-x4v3", frames: 48, tile_core: 128, strategies: ["full", "reuse_exact"] },
    requirements: { minVramGb: 4, backends: ["cuda", "vulkan"], estimatedMinutes: 5, timeoutMinutes: 15, maxUsd: 0.5 },
    inputs: [],
  };
  const { selected, rejected } = selectHardware(await sim.listHardware(), spec, 10);
  if (!selected) throw new UserError(`no hardware fits: ${rejected.map((r) => r.reason).join("; ")}`);
  out(`${mark.info()} selected ${selected.offer.id}: ${selected.reason}`);
  const queued = await sim.submit(spec, selected.offer);
  out(`${mark.ok()} submitted ${queued.jobId} (estimate ${money(queued.estimatedUsd)}, deadline ${queued.deadline})`);
  const done = await sim.processNext();
  out(`${mark.ok()} worker finished: ${done?.state} (${done?.message}), cost ${money(done?.actualUsd)} ${c.dim("[simulated]")}`);
  const res = await sim.results(spec.jobId);
  out(`  metrics ${JSON.stringify(res?.metrics)}`);
}

export function findPython(p: Paths): string | null {
  const candidates = [process.env.EVERLOOP_PYTHON, join(p.root, ".venv", "bin", "python"), join(p.root, ".venv", "Scripts", "python.exe"), "python3", "python"].filter(Boolean) as string[];
  for (const py of candidates) {
    const r = spawnSync(py, ["-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)"], { stdio: "ignore" });
    if (r.status === 0) return py;
  }
  return null;
}

export async function cmdDemo(ctx: Ctx): Promise<void> {
  const name = ctx.args[0] ?? "video-upscaling";
  const project = loadProject(ctx.paths, name);
  if (!project.config.harness) throw new UserError(`project ${name} has no harness`);
  const py = findPython(ctx.paths);
  if (!py) throw new UserError("Python 3.10+ with numpy is required for the demo (run: npm run setup:python)");
  const memDir = localMemoryDir(ctx.paths, name, "demo");
  const outputs = join(projectStateDir(ctx.paths, name), "demo-outputs");
  const memory = new LocalMemoryBackend(memDir);
  heading(`Offline demo: ${project.config.title}`);
  out(c.dim("No API calls. The harness runs locally and writes to a local copy of the research memory,"));
  out(c.dim("exactly as the agent does in the cloud sandbox. No agent reasoning happens here."));
  out();
  await seedMemory(memory, project);
  out(`  ${mark.ok()} memory seeded at ${memDir}`);
  const harnessDir = join(ctx.paths.root, project.config.harness.path);
  const args = ["-m", "vreuse", "demo", "--memory", memDir, "--outputs", outputs, "--session-id", `local-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}`];
  if (typeof ctx.flags.frames === "string") args.push("--frames", ctx.flags.frames);
  if (ctx.flags.quick) args.push("--quick");
  out(`  ${mark.info()} ${py} ${args.join(" ")}`);
  out();
  const r = spawnSync(py, args, { cwd: harnessDir, stdio: "inherit", env: { ...process.env, PYTHONPATH: join(harnessDir, "src") } });
  if (r.status !== 0) throw new UserError(`harness exited with status ${r.status}`);
  out();
  const report = await buildProjectReport(project.config, memory);
  writeFileSync(join(outputs, "project-report.md"), report.markdown);
  writeFileSync(join(outputs, "project-report.json"), JSON.stringify(report.json, null, 2));
  out(`${mark.ok()} report: ${join(outputs, "project-report.md")}`);
  out(c.dim(`  Inspect with: everloop experiments ${name} --demo   ·   everloop results ${name} EXP-0001 --demo`));
}

export async function cmdSchema(ctx: Ctx): Promise<void> {
  const dir = join(ctx.paths.root, "schemas");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "experiment.schema.json");
  writeFileSync(file, JSON.stringify(experimentJsonSchema(), null, 2) + "\n");
  out(`${mark.ok()} wrote ${file}`);
}

export function resolveCtxPaths(): Paths {
  return resolvePaths();
}

export { err };
