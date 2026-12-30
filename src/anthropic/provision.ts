import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { NotFoundError, toFile } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import type { Paths } from "../paths.ts";
import { readSkillUploads, readState, writeFloorTeam, writeSkillUploads, writeState, type ProjectState, type SkillUploads, type TeamState } from "../state.ts";
import { readTeam, teamOf } from "../teams.ts";
import { RemoteMemoryBackend, type MemoryBackend } from "../memory/backend.ts";
import { syncLayout } from "../memory/layout.ts";
import { readApproval } from "../builds.ts";
import { readRules } from "../rules.ts";
import { readDirection } from "../topics.ts";
import { contentsOf, readSkill, requireSkill } from "../skills.ts";
import { renderInstructions } from "./prompt.ts";
import { attachmentOf, contentHash, pack, upload } from "./attachment.ts";
import {
  buildAgentParams,
  buildEnvironmentParams,
  buildMemoryStoreParams,
  agentIds,
  fingerprint,
  attachmentMount,
  MANAGER,
  RESULTS_MOUNT,
  ROLES,
  skillsOf,
  teamIds,
} from "./resources.ts";

/**
 * Idempotent provisioning: create the memory store of a topic or job, and the
 * team with its environment, once, then update them in place when the configuration
 * or a prompt changes. All jobs of a floor share its team (`teams.ts`). Agents are versioned by the platform, so an update creates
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

/** `c`: what its team is made from, if that is known already. */
export function renderAgentPrompt(paths: Paths, project: LoadedProject, id: string, c = teamOf(paths, project)): string {
  return renderInstructions(paths.prompts, c, id, {
    attachmentPath: c.mode !== "build" && attachmentOf(paths, project) ? `/mnt/session/uploads${attachmentMount(c)}` : null,
    resultsMountPath: c.results_repository ? RESULTS_MOUNT : null,
    rules: Object.fromEntries(ROLES.map((r) => [r, readRules(paths, r)])),
    skills: Object.fromEntries(allSkills(c).map((s) => [s, readSkill(paths, s)?.about ?? ""])),
  });
}

/** Everything somebody on the team has. */
const allSkills = (c: LoadedProject["config"]) => [...new Set(agentIds(c).flatMap((id) => skillsOf(c, id)))].sort();

type SkillRef = Anthropic.Beta.Agents.BetaManagedAgentsSkillParams;

/** The hash of what is in the folder of a skill now, or null if it is gone. */
const skillHash = (paths: Paths, id: string) => (readSkill(paths, id) ? contentHash(contentsOf(paths, id)) : null);

/**
 * The skills of a team as the platform wants them, by their id here. They are
 * pinned to the version uploaded last, so an agent never changes without an update of its
 * team. One that has changed since gets a text no agent was made with, which makes the
 * agents that have it out of date.
 */
export function skillRefs(paths: Paths, c: LoadedProject["config"], uploads: SkillUploads): Map<string, SkillRef> {
  return new Map(
    allSkills(c).map((id): [string, SkillRef] => {
      const known = uploads[id];
      const current = known && known.sha256 === skillHash(paths, id);
      return [id, { type: "custom", skill_id: known?.skill_id ?? `<${id}, after upload>`, version: current ? known.version : "<new version, after upload>" }];
    }),
  );
}

/** Send a skill to the owner's account, as a new one or a new version of it. */
async function uploadSkill(client: Anthropic, paths: Paths, id: string, known: SkillUploads[string] | undefined): Promise<{ skill_id: string; version: string }> {
  const { files } = requireSkill(paths, id);
  const { dir } = contentsOf(paths, id);
  // The platform tells the files apart by their path, which has to begin with one folder for all.
  const body = { files: await Promise.all(files.map((f) => toFile(readFileSync(join(dir, f)), `${id}/${f}`))) };
  if (known) {
    try {
      return { skill_id: known.skill_id, version: (await client.skills.versions.create(known.skill_id, body)).id };
    } catch (e) {
      if (!(e instanceof NotFoundError)) throw e; // it was deleted in the account, so it is made again
    }
  }
  const skill = await client.skills.create(body);
  return { skill_id: skill.id, version: skill.latest_version_id };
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

export async function seedMemory(backend: MemoryBackend, paths: Paths, project: LoadedProject): Promise<Record<string, string>> {
  // Topic seed files first, so they take precedence over the generic
  // defaults (both are written only when absent). CLI-owned files are always
  // rewritten by syncLayout afterwards.
  const results: Record<string, string> = {};
  for (const [path, content] of Object.entries(readMemorySeed(project.dir))) {
    results[path] = await backend.write(path, content, { ifAbsent: true });
  }
  Object.assign(results, await syncLayout(backend, project.config, { direction: readDirection(project.dir), approval: readApproval(project), files: attachmentOf(paths, project) !== null }));
  return results;
}

/**
 * What no longer matches the settings, prompts or attached files since the team was
 * last brought up to date, or is not there yet. A session would run with the old version, for
 * example with a manager that has not been told about a new colleague.
 */
export function staleResources(paths: Paths, project: LoadedProject): string[] {
  const c = teamOf(paths, project);
  const crew = readTeam(paths, project, c);
  const stale: string[] = [];
  if (crew.pushed.environment !== fingerprint(buildEnvironmentParams(c))) stale.push("environment");
  const attached = attachmentOf(paths, project);
  if (attached && readState(paths, project.config.name).harness?.sha256 !== contentHash(attached)) stale.push(attached.kind);
  const refs = skillRefs(paths, c, readSkillUploads(paths));
  for (const id of agentIds(c)) {
    const skills = skillsOf(c, id).map((s) => refs.get(s)!);
    if (crew.pushed[id] !== fingerprint(buildAgentParams(c, id, renderAgentPrompt(paths, project, id, c), crew.team, skills))) stale.push(id);
  }
  return stale;
}

/** Whether everything a session needs was created once. */
export function isSetUp(paths: Paths, project: LoadedProject): boolean {
  const { agent_id, environment_id } = readTeam(paths, project);
  return Boolean(agent_id && environment_id && readState(paths, project.config.name).memory_store_id);
}

/**
 * Get the team ready for a session: set it up if it is not there, and bring it up
 * to date if something changed. That is free and nobody is asked, because
 * the people on the floor are the ones the owner chose. A second try does nothing.
 */
export async function readyTeam(opts: Omit<ProvisionOptions, "dryRun">): Promise<Step[]> {
  const { client, paths, project } = opts;
  if (isSetUp(paths, project) && !staleResources(paths, project).length) {
    // It can have been removed on another computer. Then it is made again.
    const manager = await client.beta.agents.retrieve(readTeam(paths, project).agent_id!);
    if (!manager.archived_at) return [];
  }
  return (await provision(opts)).steps;
}

/** Agents that were removed from the account cannot be brought back, so new ones take their place. */
async function forgetRemoved(client: Anthropic, crew: TeamState): Promise<void> {
  const known = [...Object.entries(crew.team).map(([id, a]) => [id, a.id] as const), ...(crew.agent_id ? [[MANAGER, crew.agent_id] as const] : [])];
  const now = await Promise.all(known.map(async ([id, agentId]) => ({ id, gone: Boolean((await client.beta.agents.retrieve(agentId)).archived_at) })));
  for (const { id, gone } of now) {
    if (!gone) continue;
    delete crew.pushed[id];
    delete crew.team[id];
    if (id === MANAGER) crew.agent_id = crew.agent_version = undefined;
  }
}

/** Two jobs of one floor can start at the same moment, and must not both create its team. */
const atWork = new Map<string, Promise<unknown>>();

export async function provision(opts: ProvisionOptions): Promise<{ state: ProjectState; crew: TeamState; steps: Step[] }> {
  const c = teamOf(opts.paths, opts.project);
  const key = `${opts.paths.root} ${c.whole_floor} ${c.name}`;
  const mine = (atWork.get(key) ?? Promise.resolve()).catch(() => {}).then(() => bringUpToDate(opts));
  atWork.set(key, mine);
  try {
    return await mine;
  } finally {
    if (atWork.get(key) === mine) atWork.delete(key);
  }
}

async function bringUpToDate(opts: ProvisionOptions): Promise<{ state: ProjectState; crew: TeamState; steps: Step[] }> {
  const { client, paths, project } = opts;
  // The notes and files belong to this job or topic. The team can belong to the floor.
  const own = project.config;
  const c = teamOf(paths, project);
  const state = readState(paths, own.name);
  const crew: TeamState = c.whole_floor ? readTeam(paths, project, c) : state;
  const steps: Step[] = [];
  const step = (s: Step) => {
    steps.push(s);
    opts.onStep?.(s);
  };
  const save = () => {
    if (opts.dryRun) return;
    writeState(paths, own.name, state);
    if (c.whole_floor) writeFloorTeam(paths, c.floor, crew);
  };

  // 1. Environment
  const envParams = buildEnvironmentParams(c);
  const envFp = fingerprint(envParams);
  if (!crew.environment_id) {
    if (opts.dryRun) step({ resource: "environment", action: "create", detail: envParams.name });
    else {
      const env = await client.beta.environments.create(envParams);
      crew.environment_id = env.id;
      crew.pushed.environment = envFp;
      save();
      step({ resource: "environment", action: "create", id: env.id });
    }
  } else if (crew.pushed.environment !== envFp) {
    if (!opts.dryRun) {
      await client.beta.environments.update(crew.environment_id, { config: envParams.config, description: envParams.description ?? null });
      crew.pushed.environment = envFp;
      save();
    }
    step({ resource: "environment", action: "update", id: crew.environment_id, detail: "network or package settings changed" });
  } else step({ resource: "environment", action: "unchanged", id: crew.environment_id });

  // 2. Memory store
  const storeParams = buildMemoryStoreParams(own);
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
    const results = await seedMemory(new RemoteMemoryBackend(client, state.memory_store_id), paths, project);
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

  // 5. The skills that somebody on the team has. All topics share them, so one may be there already.
  const uploads = readSkillUploads(paths);
  for (const id of allSkills(c)) {
    requireSkill(paths, id);
    const resource = `skill ${id}`;
    const sha = skillHash(paths, id)!;
    const known = uploads[id];
    if (known?.sha256 === sha) step({ resource, action: "unchanged", id: known.skill_id });
    else if (opts.dryRun) step({ resource, action: "upload", detail: `content ${sha.slice(0, 12)}` });
    else {
      uploads[id] = { ...(await uploadSkill(client, paths, id, known)), sha256: sha, uploaded_at: new Date().toISOString() };
      writeSkillUploads(paths, uploads);
      step({ resource, action: "upload", id: uploads[id].skill_id, detail: known ? "new version" : undefined });
    }
  }
  const refs = skillRefs(paths, c, uploads);

  if (!opts.dryRun) await forgetRemoved(client, crew);

  // 6. The team first, then the manager, whose definition pins the team's versions.
  // Agents are versioned: an update creates a new version, so changing a team
  // member also updates the manager.
  const syncAgent = async (id: string, current: { id: string; version: number } | undefined): Promise<{ id: string; version: number } | undefined> => {
    const params = buildAgentParams(c, id, renderAgentPrompt(paths, project, id, c), crew.team, skillsOf(c, id).map((s) => refs.get(s)!));
    const fp = fingerprint(params);
    const model = params.model as { id: string; effort?: unknown };
    const about = `${model.id}, effort ${String(model.effort)}`;
    if (!current) {
      if (opts.dryRun) {
        step({ resource: id, action: "create", detail: `${params.name} (${about})` });
        return undefined;
      }
      const agent = await client.beta.agents.create(params);
      crew.pushed[id] = fp;
      step({ resource: id, action: "create", id: agent.id, detail: about });
      return { id: agent.id, version: agent.version };
    }
    // In a dry run the team's versions have not moved yet, so infer the manager's update from theirs.
    const teamChanges = opts.dryRun && id === MANAGER && steps.some((s) => teamIds(c).includes(s.resource) && s.action !== "unchanged");
    if (crew.pushed[id] === fp && !teamChanges) {
      step({ resource: id, action: "unchanged", id: current.id, detail: `version ${current.version}` });
      return current;
    }
    if (opts.dryRun) {
      step({ resource: id, action: "update", id: current.id });
      return current;
    }
    const change = (version: number) => client.beta.agents.update(current.id, {
      version,
      name: params.name,
      description: params.description ?? null,
      model: params.model,
      system: params.system ?? null,
      tools: params.tools ?? [],
      mcp_servers: params.mcp_servers ?? [],
      skills: params.skills ?? [],
      ...(params.multiagent ? { multiagent: params.multiagent } : {}),
      metadata: params.metadata ?? {},
    });
    const agent = await change(current.version).catch(async (e: unknown) => {
      // After an older backup was brought back, the account can be further than the version that is known here.
      const now = await client.beta.agents.retrieve(current.id).catch(() => null);
      if (!now || now.version === current.version) throw e;
      return change(now.version);
    });
    crew.pushed[id] = fp;
    step({ resource: id, action: "update", id: agent.id, detail: `now version ${agent.version}` });
    return { id: agent.id, version: agent.version };
  };

  for (const id of teamIds(c)) {
    const agent = await syncAgent(id, crew.team[id]);
    if (agent) crew.team[id] = agent;
    save();
  }
  const manager = await syncAgent(MANAGER, crew.agent_id ? { id: crew.agent_id, version: crew.agent_version ?? 1 } : undefined);
  if (manager) {
    crew.agent_id = manager.id;
    crew.agent_version = manager.version;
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
  return { state, crew, steps };
}
