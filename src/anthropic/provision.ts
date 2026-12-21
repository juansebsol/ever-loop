import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import type { Paths } from "../paths.ts";
import { readState, writeState, type ProjectState } from "../state.ts";
import { RemoteMemoryBackend, type MemoryBackend } from "../memory/backend.ts";
import { syncLayout } from "../memory/layout.ts";
import { renderSystemPrompt } from "./prompt.ts";
import { contentHash, packHarness, uploadHarness } from "./harness.ts";
import {
  buildAgentParams,
  buildEnvironmentParams,
  buildMemoryStoreParams,
  fingerprint,
  HARNESS_MOUNT_ABSOLUTE,
  LAB_REPO_MOUNT,
} from "./resources.ts";

/**
 * Idempotent provisioning: create the project's environment, memory store
 * and agent once, then update them in place when the project file or the
 * prompt changes. Agents are versioned by the platform, so an update creates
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

export function renderAgentPrompt(paths: Paths, project: LoadedProject): string {
  const c = project.config;
  return renderSystemPrompt(paths.prompts, c, {
    harnessMountPath: c.harness ? HARNESS_MOUNT_ABSOLUTE : null,
    labRepoMountPath: c.lab_repository ? LAB_REPO_MOUNT : null,
  });
}

/** Files under projects/<name>/memory-seed/ are copied into memory once (never overwritten). */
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
  // Project seed files first, so they take precedence over the generic
  // defaults (both are written only when absent). CLI-owned files are always
  // rewritten by syncLayout afterwards.
  const results: Record<string, string> = {};
  for (const [path, content] of Object.entries(readMemorySeed(project.dir))) {
    results[path] = await backend.write(path, content, { ifAbsent: true });
  }
  Object.assign(results, await syncLayout(backend, project.config));
  return results;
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
    step({ resource: "environment", action: "update", id: state.environment_id, detail: "applies to new sessions only" });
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

  // 4. Harness upload (only when its content changed)
  if (c.harness) {
    const dir = join(paths.root, c.harness.path);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`harness directory not found: ${c.harness.path}`);
    const sha = contentHash(dir);
    if (state.harness?.sha256 === sha) step({ resource: "harness", action: "unchanged", id: state.harness.file_id });
    else if (opts.dryRun) step({ resource: "harness", action: "upload", detail: `content ${sha.slice(0, 12)}` });
    else {
      const packed = packHarness(dir);
      try {
        const fileId = await uploadHarness(client, packed);
        state.harness = { file_id: fileId, sha256: sha, bytes: packed.bytes, uploaded_at: new Date().toISOString() };
        save();
        step({ resource: "harness", action: "upload", id: fileId, detail: `${(packed.bytes / 1024).toFixed(0)} KB` });
      } finally {
        packed.cleanup();
      }
    }
  }

  // 5. Agent (versioned; update creates a new version)
  const agentParams = buildAgentParams(c, renderAgentPrompt(paths, project));
  const agentFp = fingerprint(agentParams);
  if (!state.agent_id) {
    if (opts.dryRun) step({ resource: "agent", action: "create", detail: `${agentParams.name} (${c.agent.model}, effort ${c.agent.effort})` });
    else {
      const agent = await client.beta.agents.create(agentParams);
      state.agent_id = agent.id;
      state.agent_version = agent.version;
      state.pushed.agent = agentFp;
      save();
      step({ resource: "agent", action: "create", id: agent.id, detail: `version ${agent.version}` });
    }
  } else if (state.pushed.agent !== agentFp) {
    if (opts.dryRun) step({ resource: "agent", action: "update", id: state.agent_id });
    else {
      const agent = await client.beta.agents.update(state.agent_id, {
        ...(state.agent_version ? { version: state.agent_version } : {}),
        name: agentParams.name,
        description: agentParams.description ?? null,
        model: agentParams.model,
        system: agentParams.system ?? null,
        tools: agentParams.tools ?? [],
        metadata: agentParams.metadata ?? {},
      });
      state.agent_version = agent.version;
      state.pushed.agent = agentFp;
      save();
      step({ resource: "agent", action: "update", id: agent.id, detail: `now version ${agent.version}` });
    }
  } else step({ resource: "agent", action: "unchanged", id: state.agent_id, detail: `version ${state.agent_version}` });

  if (state.deployment_id && steps.some((s) => (s.resource === "agent" || s.resource === "harness") && s.action !== "unchanged")) {
    step({
      resource: "deployment",
      action: "unchanged",
      id: state.deployment_id,
      detail: "still pinned to the previous agent version / harness; run `everloop schedule --apply` to move it",
    });
  }
  return { state, steps };
}
