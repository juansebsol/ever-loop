import type Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import type { Paths } from "../paths.ts";
import { readState, writeState } from "../state.ts";
import { checkBudgetConfig, scheduleExposure } from "../budget/policy.ts";
import { RemoteMemoryBackend } from "../memory/backend.ts";
import { renderSessionContext } from "../memory/layout.ts";
import { renderKickoff } from "./prompt.ts";
import { buildDeploymentParams, fingerprint, redact } from "./resources.ts";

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

export function planSchedule(paths: Paths, project: LoadedProject, labRepoToken?: string): SchedulePlan {
  const c = project.config;
  const state = readState(paths, c.name);
  const errors = checkBudgetConfig({ ...c, schedule: { ...c.schedule, enabled: true } })
    .filter((f) => f.severity === "error")
    .map((f) => f.message);
  if (!state.agent_id || !state.environment_id || !state.memory_store_id) errors.push(`not provisioned (run: everloop provision ${c.name})`);
  if (c.lab_repository && !labRepoToken) errors.push(`lab_repository is configured but ${c.lab_repository.token_env} is not set`);

  const request = buildDeploymentParams(c, {
    agentId: state.agent_id ?? "agent_(not provisioned)",
    agentVersion: state.agent_version,
    environmentId: state.environment_id ?? "env_(not provisioned)",
    memoryStoreId: state.memory_store_id ?? "memstore_(not provisioned)",
    harnessFileId: state.harness?.file_id,
    labRepoToken,
    kickoff: renderKickoff(paths.prompts, c, { trigger: "scheduled" }),
  });
  const fp = fingerprint(request);
  const action = !state.deployment_id ? "create" : state.pushed.deployment === fp ? "unchanged" : "update";
  return { request, exposure: scheduleExposure(c), action, errors };
}

export async function applySchedule(client: Anthropic, paths: Paths, project: LoadedProject, labRepoToken?: string): Promise<{ id: string; upcoming: string[]; action: string }> {
  const plan = planSchedule(paths, project, labRepoToken);
  if (plan.errors.length) throw new Error(`schedule not applied:\n  - ${plan.errors.join("\n  - ")}`);
  const c = project.config;
  const state = readState(paths, c.name);

  // Scheduled runs read the same session-context file; give it schedule-level numbers.
  await new RemoteMemoryBackend(client, state.memory_store_id!).write(
    "/state/session-context.md",
    renderSessionContext({
      sessionBudgetUsd: c.budget.session_usd,
      remainingTodayUsd: null,
      remainingMonthUsd: null,
      maxExperiments: c.limits.max_experiments_per_session,
      maxMinutes: c.limits.max_session_minutes,
      gpuEnabled: c.compute.gpu_enabled,
      gpuProviders: c.compute.providers,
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
  writeState(paths, c.name, state);
  if (state.paused) {
    await client.beta.deployments.pause(deployment.id);
  }
  const upcoming = deployment.schedule?.upcoming_runs_at ?? [];
  return { id: deployment.id, upcoming, action: plan.action };
}

export async function setPaused(client: Anthropic | null, paths: Paths, project: string, paused: boolean): Promise<{ deploymentId: string | null }> {
  const state = readState(paths, project);
  state.paused = paused;
  writeState(paths, project, state);
  if (client && state.deployment_id) {
    if (paused) await client.beta.deployments.pause(state.deployment_id);
    else await client.beta.deployments.unpause(state.deployment_id);
  }
  return { deploymentId: state.deployment_id ?? null };
}

export { redact };
