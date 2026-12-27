import type Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import type { Paths } from "../paths.ts";
import { readAllStates, readState, writeState } from "../state.ts";
import { checkBudgetConfig, scheduleExposure } from "../budget/policy.ts";
import { RemoteMemoryBackend } from "../memory/backend.ts";
import { DIRECTION_PATH, renderSessionContext } from "../memory/layout.ts";
import { otherTopics, readDirection, TopicError } from "../topics.ts";
import { renderKickoff } from "./prompt.ts";
import { staleResources } from "./provision.ts";
import { buildDeploymentParams, fingerprint, redact, trustedGpu } from "./resources.ts";

/**
 * Native scheduled deployments: Anthropic fires a session on the cron
 * schedule with no client running. Each fired session gets the deployment's
 * budget as its own hard cap; the schedule math (runs/day × cap) is checked
 * here before anything is created, because the platform has no cumulative
 * cap per deployment.
 */

export interface SchedulePlan {
  request: Anthropic.Beta.Deployments.DeploymentCreateParams;
  exposure: ReturnType<typeof scheduleExposure>;
  action: "create" | "update" | "unchanged";
  errors: string[];
}

/** Whether sessions of a topic start by themselves, in a word. */
export function automaticState(paths: Paths, topic: string): "On" | "Off" | "Paused" {
  const { paused, deployment_id, schedule } = readState(paths, topic);
  return paused ? "Paused" : deployment_id && schedule ? "On" : "Off";
}

/**
 * Another topic whose schedule is running. The ceilings are shared, and only
 * one schedule's worst case is checked against them, so there may be only one.
 */
function otherActiveSchedule(paths: Paths, topic: string): string | null {
  return readAllStates(paths).find((s) => s.topic !== topic && s.state.deployment_id && s.state.schedule && !s.state.paused)?.topic ?? null;
}

export function planSchedule(paths: Paths, project: LoadedProject, resultsToken?: string): SchedulePlan {
  const c = project.config;
  const state = readState(paths, c.name);
  const errors = checkBudgetConfig({ ...c, schedule: { ...c.schedule, enabled: true } })
    .filter((f) => f.severity === "error")
    .map((f) => f.message);
  if (!state.agent_id || !state.environment_id || !state.memory_store_id) errors.push(`not provisioned (run: everloop provision ${c.name})`);
  else {
    const stale = staleResources(paths, project);
    if (stale.length) errors.push(`${stale.join(", ")} changed since the last provision (run: everloop provision ${c.name})`);
  }
  if (c.mode === "build") errors.push(`${c.name} is a build. Its sessions start only when you start them`);
  if (project.floor.closed) errors.push(`the floor ${project.floor.name} is closed (run: everloop floor open ${project.floor.id})`);
  if (c.results_repository && !resultsToken) errors.push(`results_repository is configured but ${c.results_repository.token_env} is not set`);
  const other = otherActiveSchedule(paths, c.name);
  if (c.schedule.enabled && other) errors.push(`topic ${other} already has an active schedule (run: everloop pause ${other})`);

  const request = buildDeploymentParams(c, {
    agentId: state.agent_id ?? "agent_(not provisioned)",
    agentVersion: state.agent_version,
    environmentId: state.environment_id ?? "env_(not provisioned)",
    memoryStoreId: state.memory_store_id ?? "memstore_(not provisioned)",
    attachmentId: state.harness?.file_id,
    resultsToken,
    kickoff: renderKickoff(paths.prompts, c, { trigger: "scheduled", otherTopics: otherTopics(paths, c.name) }),
  });
  const fp = fingerprint(request);
  const action = !state.deployment_id ? "create" : state.pushed.deployment === fp ? "unchanged" : "update";
  return { request, exposure: scheduleExposure(c), action, errors };
}

export async function applySchedule(client: Anthropic, paths: Paths, project: LoadedProject, resultsToken?: string): Promise<{ id: string; upcoming: string[]; action: string }> {
  const plan = planSchedule(paths, project, resultsToken);
  if (plan.errors.length) throw new Error(`schedule not applied:\n  - ${plan.errors.join("\n  - ")}`);
  const c = project.config;
  const state = readState(paths, c.name);

  // Scheduled runs read the same files; give the session context schedule-level numbers.
  const memory = new RemoteMemoryBackend(client, state.memory_store_id!);
  await memory.write(DIRECTION_PATH, readDirection(project.dir));
  await memory.write(
    "/state/session-context.md",
    renderSessionContext({
      sessionBudgetUsd: c.budget.session_usd,
      remainingTodayUsd: null,
      remainingMonthUsd: null,
      maxExperiments: c.limits.max_experiments_per_session,
      maxMinutes: c.limits.max_session_minutes,
      // Nobody checks the owner's limit for GPU time when a session starts by itself.
      gpu: c.compute.colab ? "none in automatic sessions. Do not try the colab tools; plan with the CPU only" : trustedGpu(c),
      generatedAt: new Date().toISOString(),
      trigger: "scheduled",
    }),
  );

  let deployment: Anthropic.Beta.Deployments.BetaManagedAgentsDeployment;
  if (plan.action === "create") {
    deployment = await client.beta.deployments.create(plan.request);
  } else {
    deployment = await client.beta.deployments.update(state.deployment_id!, {
      agent: plan.request.agent,
      budget: plan.request.budget ?? null,
      resources: plan.request.resources ?? [],
      schedule: plan.request.schedule ?? null,
      initial_events: plan.request.initial_events,
      ...(plan.request.async_tools ? { async_tools: plan.request.async_tools } : {}),
    });
  }
  state.deployment_id = deployment.id;
  state.pushed.deployment = fingerprint(plan.request);
  state.schedule = c.schedule.enabled ? { cron: c.schedule.cron, timezone: c.schedule.timezone, session_usd: c.budget.session_usd } : undefined;
  writeState(paths, c.name, state);
  if (state.paused) {
    await client.beta.deployments.pause(deployment.id);
  }
  const upcoming = deployment.schedule?.upcoming_runs_at ?? [];
  return { id: deployment.id, upcoming, action: plan.action };
}

export async function setPaused(client: Anthropic | null, paths: Paths, project: string, paused: boolean): Promise<{ deploymentId: string | null }> {
  const state = readState(paths, project);
  const other = !paused && state.deployment_id && state.schedule ? otherActiveSchedule(paths, project) : null;
  if (other) throw new TopicError(`${project} has a schedule, and only one may be active at a time (run: everloop pause ${other})`);
  // Platform first: if this call fails, a schedule that is still running must not be recorded as paused.
  if (client && state.deployment_id) {
    if (paused) await client.beta.deployments.pause(state.deployment_id);
    else await client.beta.deployments.unpause(state.deployment_id);
  }
  state.paused = paused;
  writeState(paths, project, state);
  return { deploymentId: state.deployment_id ?? null };
}

export { redact };
