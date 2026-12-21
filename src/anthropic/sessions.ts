import { mkdirSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import { projectStateDir, type Paths } from "../paths.ts";
import { readState } from "../state.ts";
import { preflight, type PreflightResult } from "../budget/policy.ts";
import { remainingFires } from "../config/cron.ts";
import { listAgentSessions, readExternalSpend, summarizeSpend } from "../budget/ledger.ts";
import { RemoteMemoryBackend } from "../memory/backend.ts";
import { renderSessionContext } from "../memory/layout.ts";
import { renderKickoff } from "./prompt.ts";
import { buildSessionParams, redact } from "./resources.ts";

/** A session could not be started; the message is meant for the user. */
export class StartError extends Error {}

export class PreflightError extends StartError {
  readonly result: PreflightResult;
  constructor(result: PreflightResult) {
    super(`session not started:\n  - ${result.reasons.join("\n  - ")}`);
    this.result = result;
  }
}

export interface StartOptions {
  /** May be null only for a dry run of a project that is not provisioned yet. */
  client: Anthropic | null;
  paths: Paths;
  project: LoadedProject;
  note?: string;
  dryRun?: boolean;
  labRepoToken?: string;
}

export interface StartResult {
  sessionId: string | null;
  request: Anthropic.Beta.Sessions.SessionCreateParams;
  preflight: PreflightResult;
  /** False when spend could not be read (dry run before provisioning). */
  spendKnown: boolean;
}

const ACTIVE = new Set(["running", "rescheduling"]);

/**
 * While a schedule is active, manual runs must leave room for the scheduled
 * runs still to come, or manual plus scheduled spend could exceed the
 * ceilings: EverLoop cannot stop a scheduled run once the deployment fires.
 */
export function scheduleReservation(c: LoadedProject["config"], state: { deployment_id?: string; paused?: boolean }): { todayUsd: number; monthUsd: number } {
  if (!state.deployment_id || state.paused || !c.schedule.enabled) return { todayUsd: 0, monthUsd: 0 };
  const left = remainingFires(c.schedule.cron, c.schedule.timezone);
  return { todayUsd: left.today * c.budget.session_usd, monthUsd: left.month * c.budget.session_usd };
}

export async function startSession(opts: StartOptions): Promise<StartResult> {
  const { client, paths, project } = opts;
  const c = project.config;
  const state = readState(paths, c.name);
  const provisioned = Boolean(state.agent_id && state.environment_id && state.memory_store_id);
  if (!provisioned && !opts.dryRun) throw new StartError(`project ${c.name} is not provisioned yet (run: everloop provision ${c.name})`);
  if (provisioned && c.harness && !state.harness) throw new StartError(`harness not uploaded (run: everloop provision ${c.name})`);

  // Budget preflight from authoritative platform usage.
  let pf: PreflightResult;
  let spendKnown = false;
  if (provisioned && client) {
    const sessions = await listAgentSessions(client, state.agent_id!);
    const spend = summarizeSpend(sessions, readExternalSpend(paths, c.name), c.schedule.timezone);
    pf = preflight(c, spend, { paused: state.paused, reserved: scheduleReservation(c, state) });
    const active = sessions.filter((s) => ACTIVE.has(s.status));
    if (active.length > 0) pf.reasons.push(`session ${active[0]!.id} is still ${active[0]!.status}; one session at a time per project`);
    pf.allowed = pf.reasons.length === 0;
    spendKnown = true;
  } else {
    pf = preflight(c, { todayUsd: 0, monthUsd: 0, gpuMonthUsd: 0 }, { paused: state.paused });
  }

  const kickoff = renderKickoff(paths.prompts, c, { trigger: "manual", extra: opts.note });
  const request = buildSessionParams(c, {
    agentId: state.agent_id ?? "<agent id, after provision>",
    agentVersion: state.agent_version,
    environmentId: state.environment_id ?? "<environment id, after provision>",
    memoryStoreId: state.memory_store_id ?? "<memory store id, after provision>",
    harnessFileId: state.harness?.file_id ?? (c.harness ? "<harness file id, after provision>" : undefined),
    labRepoToken: opts.labRepoToken,
    kickoff,
    title: `${c.name} ${new Date().toISOString().slice(0, 16).replace("T", " ")} (manual)`,
    trigger: "manual",
  });

  if (opts.dryRun) return { sessionId: null, request: redact(request), preflight: pf, spendKnown };
  if (!pf.allowed) throw new PreflightError(pf);
  if (!client) throw new StartError("no API client");

  // Tell the agent this session's money and limits through memory.
  await new RemoteMemoryBackend(client, state.memory_store_id!).write(
    "/state/session-context.md",
    renderSessionContext({
      sessionBudgetUsd: c.budget.session_usd,
      remainingTodayUsd: pf.remainingTodayUsd,
      remainingMonthUsd: pf.remainingMonthUsd,
      maxExperiments: c.limits.max_experiments_per_session,
      maxMinutes: c.limits.max_session_minutes,
      gpuEnabled: c.compute.gpu_enabled,
      gpuProviders: c.compute.providers,
      generatedAt: new Date().toISOString(),
      trigger: "manual",
    }),
  );

  const session = await client.beta.sessions.create(request);
  return { sessionId: session.id, request: redact(request), preflight: pf, spendKnown };
}

// ---------------------------------------------------------------------------
// Watching a session

export interface WatchHandlers {
  line(text: string): void;
  /** Return true to allow a paused tool call. Absent: leave the call pending. */
  approve?(call: { id: string; name: string; summary: string }): Promise<boolean>;
}

export interface WatchSummary {
  stopReason: string;
  status: string;
  listCostUsd: number | null;
  activeSeconds: number | null;
  toolCalls: number;
  toolErrors: number;
}

function summarizeInput(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const pick = i.command ?? i.file_path ?? i.path ?? i.pattern ?? i.query ?? i.url ?? "";
  const text = typeof pick === "string" ? pick : JSON.stringify(pick);
  const first = text.split("\n")[0] ?? "";
  return first.length > 110 ? `${first.slice(0, 109)}…` : first || name;
}

/**
 * Follow a session until its turn ends. Reconnects when the stream drops or
 * ends early, replays history on each connect and de-duplicates by event id
 * (the SSE stream has no replay of its own).
 */
export async function watchSession(client: Anthropic, sessionId: string, h: WatchHandlers, opts: { signal?: AbortSignal } = {}): Promise<WatchSummary> {
  const seen = new Set<string>();
  const answered = new Set<string>();
  let toolCalls = 0;
  let toolErrors = 0;
  let done: string | null = null;

  const handle = async (event: Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents): Promise<void> => {
    const id = "id" in event ? (event.id as string) : undefined;
    if (id) {
      if (seen.has(id)) return;
      if ("processed_at" in event && !event.processed_at) return; // queued; arrives again when processed
      seen.add(id);
    }
    switch (event.type) {
      case "agent.message":
        for (const block of event.content) if (block.type === "text" && block.text.trim()) h.line(`\n${block.text.trim()}\n`);
        break;
      case "agent.tool_use":
      case "agent.mcp_tool_use":
      case "agent.custom_tool_use": {
        toolCalls++;
        const name = event.name;
        const summary = summarizeInput(name, event.input);
        const perm = event.evaluated_permission;
        h.line(`  ${perm === "deny" ? "x" : ">"} ${name.padEnd(10)} ${summary}${perm === "deny" ? "  (denied)" : ""}`);
        if (perm === "ask" && !answered.has(event.id) && h.approve) {
          answered.add(event.id);
          const ok = await h.approve({ id: event.id, name, summary });
          await client.beta.sessions.events.send(sessionId, {
            events: [{ type: "user.tool_confirmation", tool_use_id: event.id, result: ok ? "allow" : "deny" }],
          });
        } else if (perm === "ask" && !h.approve) {
          h.line(`    waiting for approval (run: everloop watch with a terminal attached)`);
        }
        break;
      }
      case "agent.tool_result":
        if (event.is_error) {
          toolErrors++;
          h.line(`    tool error`);
        }
        break;
      case "agent.thread_context_compacted":
        h.line("  ~ context compacted");
        break;
      case "session.error":
        h.line(`  ! session error: ${JSON.stringify(event).slice(0, 300)}`);
        break;
      case "session.usage": {
        const cost = event.usage.list_cost ? Number(event.usage.list_cost.amount) / 100 : null;
        if (cost !== null) h.line(`  $ spend so far: $${cost.toFixed(2)}`);
        break;
      }
      case "session.status_running":
        if (done !== "terminated") done = null;
        h.line("  - running");
        break;
      case "session.status_rescheduled":
        h.line("  - rescheduling after a retryable error");
        break;
      case "session.status_idle":
        if (event.stop_reason.type !== "requires_action") done = event.stop_reason.type;
        break;
      case "session.status_terminated":
        done = "terminated";
        break;
      default:
        break;
    }
  };

  while (!done && !opts.signal?.aborted) {
    let stream: Awaited<ReturnType<typeof client.beta.sessions.events.stream>> | undefined;
    try {
      stream = await client.beta.sessions.events.stream(sessionId);
      const current = await client.beta.sessions.retrieve(sessionId);
      if (current.status === "terminated") done = "terminated";
      // Replay history in order; a later status_running clears an earlier idle,
      // so `done` ends up reflecting only the latest status.
      const history: Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents[] = [];
      for await (const e of client.beta.sessions.events.list(sessionId)) {
        history.push(e as Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents);
      }
      // Calls already confirmed or closed must not be offered for approval again.
      for (const e of history) {
        if (e.type === "user.tool_confirmation") answered.add(e.tool_use_id);
        if (e.type === "agent.tool_result") answered.add(e.tool_use_id);
        if (e.type === "agent.mcp_tool_result") answered.add(e.mcp_tool_use_id);
        if (e.type === "user.custom_tool_result") answered.add(e.custom_tool_use_id);
      }
      for (const e of history) await handle(e);
      if (done) break;
      for await (const e of stream) {
        await handle(e);
        if (done || opts.signal?.aborted) break;
      }
    } catch (e) {
      if (e instanceof Anthropic.APIError && e.status && e.status < 500 && ![408, 409, 429].includes(e.status)) throw e;
      if (!(e instanceof Anthropic.APIError) && !(e instanceof Error && /terminated|aborted|socket|network|fetch/i.test(e.message))) throw e;
      h.line("  ~ stream interrupted, reconnecting");
    } finally {
      stream?.controller.abort();
    }
    if (!done) await sleep(1000);
  }

  const s = await client.beta.sessions.retrieve(sessionId);
  return {
    stopReason: done ?? "detached",
    status: s.status,
    listCostUsd: s.usage?.list_cost ? Number(s.usage.list_cost.amount) / 100 : null,
    activeSeconds: s.usage?.active_seconds ?? null,
    toolCalls,
    toolErrors,
  };
}

/** Download everything a session wrote to /mnt/session/outputs/. */
export async function downloadOutputs(client: Anthropic, paths: Paths, project: string, sessionId: string): Promise<string[]> {
  const dir = join(projectStateDir(paths, project), "sessions", sessionId, "outputs");
  const saved: string[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    for await (const f of client.beta.files.list({ scope_id: sessionId, betas: ["managed-agents-2026-04-01"] })) {
      if (!f.downloadable) continue;
      mkdirSync(dir, { recursive: true });
      const target = join(dir, basename(f.filename));
      const res = await client.beta.files.download(f.id);
      writeFileSync(target, Buffer.from(await res.arrayBuffer()));
      saved.push(target);
    }
    if (saved.length) break;
    await sleep(2000); // outputs are indexed a few seconds after the session goes idle
  }
  return saved;
}
