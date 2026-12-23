import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import type { Paths } from "../paths.ts";
import { readState, writeState, type ProjectState } from "../state.ts";
import { RemoteMemoryBackend, type MemoryBackend } from "../memory/backend.ts";
import { syncLayout } from "../memory/layout.ts";
import { readApproval } from "../builds.ts";
import { readDirection } from "../topics.ts";
import { renderRolePrompt } from "./prompt.ts";
import { attachmentOf, contentHash, pack, upload } from "./attachment.ts";
import {
  agentName,
  buildAgentParams,
  buildEnvironmentParams,
  buildMemoryStoreParams,
  fingerprint,
  attachmentMount,
  RESULTS_MOUNT,
  ROLES,
  TEAM_ROLES,
  type Role,
} from "./resources.ts";

/**
 * Idempotent provisioning: create the topic's environment, memory store and
 * team once, then update them in place when the configuration or a prompt
 * changes. Agents are versioned by the platform, so an update creates
 * a new version and running sessions keep the version they started with.
 *
 * Nothing here is billable by itself: resources cost nothing until a session
 * runs.
 */

export type Action = "create" | "update" | "unchanged" | "upload";

export interface Step {
  resource: string;
  action: Action;
  id?: string;
  detail?: string;
}

export interface ProvisionOptions {
  client: Anthropic;
  paths: Paths;
  project: LoadedProject;
  dryRun?: boolean;
  onStep?: (s: Step) => void;
}

export function renderAgentPrompt(paths: Paths, project: LoadedProject, role: Role): string {
  const c = project.config;
  return renderRolePrompt(paths.prompts, c, role, {
    attachmentPath: attachmentOf(paths, project) ? `/mnt/session/uploads${attachmentMount(c)}` : null,
    resultsMountPath: c.results_repository ? RESULTS_MOUNT : null,
    agentNames: { researcher: agentName(c, "researcher"), developer: agentName(c, "developer") },
  });
}

/** Files under topics/<name>/memory-seed/ are copied into memory once (never overwritten). */
export function readMemorySeed(projectDir: string): Record<string, string> {
  const root = join(projectDir, "memory-seed");
  const out: Record<string, string> = {};
  if (!existsSync(root)) return out;
  const walk = (dir: string) => {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, d.name);
      if (d.isDirectory()) walk(full);
      else if (d.isFile() && /\.(md|json|txt)$/.test(d.name)) {
        out["/" + relative(root, full).split(sep).join("/")] = readFileSync(full, "utf8");
      }
    }
  };
  walk(root);
  return out;
}

export async function seedMemory(backend: MemoryBackend, project: LoadedProject): Promise<Record<string, string>> {
  // Topic seed files first, so they take precedence over the generic
  // defaults (both are written only when absent). CLI-owned files are always
  // rewritten by syncLayout afterwards.
  const results: Record<string, string> = {};
  for (const [path, content] of Object.entries(readMemorySeed(project.dir))) {
    results[path] = await backend.write(path, content, { ifAbsent: true });
  }
  Object.assign(results, await syncLayout(backend, project.config, { direction: readDirection(project.dir), approval: readApproval(project.dir) }));
  return results;
}

/**
 * What no longer matches the configuration, prompts or attached files since the last
 * provision. A session would run with the old version, for example with a
 * manager that has not been told about a newly connected results repository.
 */
export function staleResources(paths: Paths, project: LoadedProject): string[] {
  const c = project.config;
  const state = readState(paths, c.name);
  const stale: string[] = [];
  if (state.pushed.environment !== fingerprint(buildEnvironmentParams(c))) stale.push("environment");
  const attached = attachmentOf(paths, project);
  if (attached && state.harness?.sha256 !== contentHash(attached)) stale.push(attached.kind);
  for (const role of ROLES) {
    if (state.pushed[role] !== fingerprint(buildAgentParams(c, role, renderAgentPrompt(paths, project, role), state.team))) stale.push(role);
  }
  return stale;
}

export async function provision(opts: ProvisionOptions): Promise<{ state: ProjectState; steps: Step[] }> {
  const { client, paths, project } = opts;
  const c = project.config;
  const state = readState(paths, c.name);
  const steps: Step[] = [];
  const step = (s: Step) => {
    steps.push(s);
    opts.onStep?.(s);
  };
  const save = () => {
    if (!opts.dryRun) writeState(paths, c.name, state);
  };

  // 1. Environment
  const envParams = buildEnvironmentParams(c);
  const envFp = fingerprint(envParams);
  if (!state.environment_id) {
    if (opts.dryRun) step({ resource: "environment", action: "create", detail: envParams.name });
    else {
      const env = await client.beta.environments.create(envParams);
      state.environment_id = env.id;
      state.pushed.environment = envFp;
      save();
      step({ resource: "environment", action: "create", id: env.id });
    }
  } else if (state.pushed.environment !== envFp) {
    if (!opts.dryRun) {
      await client.beta.environments.update(state.environment_id, { config: envParams.config, description: envParams.description ?? null });
      state.pushed.environment = envFp;
      save();
    }
    step({ resource: "environment", action: "update", id: state.environment_id, detail: "network or package settings changed" });
  } else step({ resource: "environment", action: "unchanged", id: state.environment_id });

  // 2. Memory store
  const storeParams = buildMemoryStoreParams(c);
  if (!state.memory_store_id) {
    if (opts.dryRun) step({ resource: "memory store", action: "create", detail: storeParams.name });
    else {
      const store = await client.beta.memoryStores.create(storeParams);
      state.memory_store_id = store.id;
      state.pushed.memory_store = fingerprint(storeParams);
      save();
      step({ resource: "memory store", action: "create", id: store.id });
    }
  } else step({ resource: "memory store", action: "unchanged", id: state.memory_store_id });

  // 3. Memory layout and seed (CLI-owned files refreshed, agent files untouched)
  if (state.memory_store_id && !opts.dryRun) {
    const results = await seedMemory(new RemoteMemoryBackend(client, state.memory_store_id), project);
    const changed = Object.values(results).filter((r) => r === "created" || r === "updated").length;
    step({ resource: "memory layout", action: changed ? "update" : "unchanged", detail: `${changed} file(s) written` });
  } else if (opts.dryRun) step({ resource: "memory layout", action: "update", detail: "seed after the store exists" });

  // 4. Harness, or the files the owner attached to a build (uploaded only when their content changed)
  const attached = attachmentOf(paths, project);
  if (attached) {
    if (!existsSync(attached.dir)) throw new Error(`${attached.kind} directory not found: ${attached.dir}`);
    const resource = attached.kind;
    const sha = contentHash(attached);
    if (state.harness?.sha256 === sha) step({ resource, action: "unchanged", id: state.harness.file_id });
    else if (opts.dryRun) step({ resource, action: "upload", detail: `content ${sha.slice(0, 12)}` });
    else {
      const packed = pack(attached);
      try {
        const fileId = await upload(client, attached, packed);
        state.harness = { file_id: fileId, sha256: sha, bytes: packed.bytes, uploaded_at: new Date().toISOString() };
        save();
        step({ resource, action: "upload", id: fileId, detail: `${(packed.bytes / 1024).toFixed(0)} KB` });
      } finally {
        packed.cleanup();
      }
    }
  }

  // 5. The team first, then the manager, whose definition pins the team's versions.
  // Agents are versioned: an update creates a new version, so changing a team
  // member also updates the manager.
  const syncAgent = async (role: Role, current: { id: string; version: number } | undefined): Promise<{ id: string; version: number } | undefined> => {
    const params = buildAgentParams(c, role, renderAgentPrompt(paths, project, role), state.team);
    const fp = fingerprint(params);
    const model = params.model as { id: string; effort?: unknown };
    const about = `${model.id}, effort ${String(model.effort)}`;
    if (!current) {
      if (opts.dryRun) {
        step({ resource: role, action: "create", detail: `${params.name} (${about})` });
        return undefined;
      }
      const agent = await client.beta.agents.create(params);
      state.pushed[role] = fp;
      step({ resource: role, action: "create", id: agent.id, detail: about });
      return { id: agent.id, version: agent.version };
    }
    // In a dry run the team's versions have not moved yet, so infer the manager's update from theirs.
    const teamChanges = opts.dryRun && role === "manager" && steps.some((s) => s.resource !== "manager" && (TEAM_ROLES as readonly string[]).includes(s.resource) && s.action !== "unchanged");
    if (state.pushed[role] === fp && !teamChanges) {
      step({ resource: role, action: "unchanged", id: current.id, detail: `version ${current.version}` });
      return current;
    }
    if (opts.dryRun) {
      step({ resource: role, action: "update", id: current.id });
      return current;
    }
    const agent = await client.beta.agents.update(current.id, {
      version: current.version,
      name: params.name,
      description: params.description ?? null,
      model: params.model,
      system: params.system ?? null,
      tools: params.tools ?? [],
      ...(params.multiagent ? { multiagent: params.multiagent } : {}),
      metadata: params.metadata ?? {},
    });
    state.pushed[role] = fp;
    step({ resource: role, action: "update", id: agent.id, detail: `now version ${agent.version}` });
    return { id: agent.id, version: agent.version };
  };

  for (const role of TEAM_ROLES) {
    const agent = await syncAgent(role, state.team[role]);
    if (agent) state.team[role] = agent;
    save();
  }
  const manager = await syncAgent("manager", state.agent_id ? { id: state.agent_id, version: state.agent_version ?? 1 } : undefined);
  if (manager) {
    state.agent_id = manager.id;
    state.agent_version = manager.version;
  }
  save();

  if (state.deployment_id && steps.some((s) => (s.resource === "manager" || s.resource === "harness") && s.action !== "unchanged")) {
    step({
      resource: "deployment",
      action: "unchanged",
      id: state.deployment_id,
      detail: "still uses the previous team or harness; run `everloop schedule --apply` to move it",
    });
  }
  return { state, steps };
}
