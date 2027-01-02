import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { AGENT_TOOLS, READY_MADE, type Ability, type AgentSettings, type ProjectConfig, type ReadyMade } from "../config/schema.ts";
import type { ProjectState } from "../state.ts";
import { GPU_KEY, MEDIA_KEY } from "../budget/ledger.ts";
import { usdToCents } from "../budget/policy.ts";
import { COLAB_MCP } from "../colab/google.ts";
import { offerOf, SERVICE_TEXT, type MediaChoice, type OfferId } from "../media/offers.ts";
import { ELEVENLABS, type Speaks, type Voice } from "../media/voices.ts";

/**
 * Pure functions that translate a topic's configuration into Managed Agents
 * API requests. Keeping them free of I/O makes the mapping testable and lets
 * `--dry-run` print exactly what would be sent.
 */

type AgentCreate = Anthropic.Beta.Agents.AgentCreateParams;
type EnvironmentCreate = Anthropic.Beta.Environments.EnvironmentCreateParams;
type MemoryStoreCreate = Anthropic.Beta.MemoryStores.MemoryStoreCreateParams;
type SessionCreate = Anthropic.Beta.Sessions.SessionCreateParams;
type DeploymentCreate = Anthropic.Beta.Deployments.DeploymentCreateParams;

/** Where the harness, or the files of a build, are mounted, below `/mnt/session/uploads`. */
export function attachmentMount(c: Pick<ProjectConfig, "mode">): string {
  return c.mode === "build" ? "/files.tar.gz" : "/harness.tar.gz";
}
/** The same for the files of a build, as the team sees it. */
export const FILES_PATH = `/mnt/session/uploads${attachmentMount({ mode: "build" })}`;
/** Below `/mnt/session/uploads` as well. */
export const MEDIA_MOUNT = "/media.py";
/** `tools/check_video.py`, which measures a finished video. */
export const CHECK_MOUNT = "/check_video.py";
/** `tools/pictures.py`, which finds free photos and cuts things out of them. */
export const PICTURES_MOUNT = "/pictures.py";
/** `tools/games.py`, which checks Godot games and plays them in a browser. */
export const GAMES_MOUNT = "/games.py";
export const RESULTS_MOUNT = "/workspace/results";

export const METADATA_KEYS = { topic: "everloop_topic", floor: "everloop_floor", role: "everloop_role", managedBy: "managed_by" } as const;

/** Whose a team is: of a floor, or of one topic or job. */
const ownerOf = (c: ProjectConfig): Record<string, string> => (c.whole_floor ? { [METADATA_KEYS.floor]: c.floor } : { [METADATA_KEYS.topic]: c.name });

/** Where the work of a build goes: into the clone of the repository it is published to. */
export function buildDir(c: ProjectConfig): string {
  const folder = c.build?.folder ?? ".";
  return folder === "." ? RESULTS_MOUNT : `${RESULTS_MOUNT}/${folder}`;
}

/**
 * The team comes from the floor. Sessions run the manager; it calls on the
 * others, several copies at a time if needed. All of them share one sandbox and
 * one budget. Everybody but the manager has a short id in the floor's file.
 */
export const MANAGER = "manager";

/** What somebody is: the manager, one of the ready-made roles, or null for an agent the owner described. */
export type Role = typeof MANAGER | ReadyMade;
export const ROLES = [MANAGER, ...READY_MADE] as const satisfies readonly Role[];

/** Whom the manager can call on. */
export function teamIds(c: ProjectConfig): string[] {
  return Object.keys(c.team.agents);
}

/** Everybody, the manager first. */
export function agentIds(c: ProjectConfig): string[] {
  return [MANAGER, ...teamIds(c)];
}

/** Settings of somebody the manager can call on. */
export function member(c: ProjectConfig, id: string): AgentSettings {
  const a = Object.hasOwn(c.team.agents, id) ? c.team.agents[id] : undefined;
  if (!a) throw new Error(`there is no agent "${id}" on this team (agents: ${agentIds(c).join(", ")})`);
  return a;
}

export function roleOf(c: ProjectConfig, id: string): Role | null {
  return id === MANAGER ? MANAGER : (member(c, id).like ?? null);
}

export function displayName(c: ProjectConfig, id: string): string {
  return id === MANAGER ? "Manager" : member(c, id).name;
}

/** Tools per role. Researchers get no shell, so they cannot run code or push to the results repository. Testers judge what is there. */
const ROLE_TOOLS: Record<Role, readonly string[]> = {
  manager: AGENT_TOOLS,
  researcher: ["read", "write", "edit", "glob", "grep", "web_fetch", "web_search"],
  designer: AGENT_TOOLS,
  developer: ["bash", "read", "write", "edit", "glob", "grep", "web_fetch"],
  tester: ["bash", "read", "write", "glob", "grep"],
};

const ABILITY_TOOLS: Record<Ability, readonly string[]> = { web: ["web_search", "web_fetch"], files: ["write", "edit"], programs: ["bash"] };

/** Everybody can read what the others made. The rest is for the owner to say. */
export function toolsOf(c: ProjectConfig, id: string): ReadonlySet<string> {
  const role = roleOf(c, id);
  return new Set(role ? ROLE_TOOLS[role] : ["read", "glob", "grep", ...(member(c, id).can ?? []).flatMap((a) => ABILITY_TOOLS[a])]);
}

/** Whether an agent could use the programs of a skill. */
export function runsPrograms(a: Pick<AgentSettings, "like" | "can"> | null): boolean {
  return a === null || (a.like ? ROLE_TOOLS[a.like].includes("bash") : (a.can ?? []).includes("programs"));
}

/** The endpoint for GPUs, as agents know it. */
const COLAB = "colab";

/**
 * What somebody can do with GPU machines in Google Colab. Whoever runs code can start one. The
 * manager can only stop them, in case somebody was cut off. Nobody can list the
 * machines of the account, because some may be the owner's own.
 */
export function colabTools(c: ProjectConfig, id: string): string[] {
  if (!c.compute.colab) return [];
  if (id === MANAGER) return teamIds(c).some((x) => colabTools(c, x).length) ? ["delete_runtime"] : [];
  const role = roleOf(c, id);
  return role ? (role === "developer" ? COLAB_ALL : []) : runsPrograms(member(c, id)) ? COLAB_ALL : [];
}
const COLAB_ALL = ["create_runtime", "get_runtime", "execute_code", "delete_runtime"];

/**
 * What somebody makes clips, pictures and music with, as far as a service for it is
 * connected. Null: they work without one.
 */
export function mediaOf(c: ProjectConfig, id: string): MediaChoice | null {
  const a = id === MANAGER ? null : member(c, id);
  if (!a?.media || !runsPrograms(a)) return null;
  const on = Object.entries(a.media).filter(([, offer]) => offer && c.media_services.includes(offerOf(offer).service));
  return on.length ? (Object.fromEntries(on) as MediaChoice) : null;
}

/** Everything the team uses for that. */
export const mediaOffers = (c: ProjectConfig): OfferId[] => teamIds(c).flatMap((id) => Object.values(mediaOf(c, id) ?? {}));

/** Who speaks in the videos of this job. Null: nothing was said about it, or nobody here makes any. */
export const speaksIn = (c: ProjectConfig): Speaks | null => (mediaOffers(c).length ? (c.build?.speaks ?? null) : null);

/** The voice that reads the script, if there is a narrator. */
export function narratorOf(c: ProjectConfig): Voice | null {
  const speaks = speaksIn(c);
  return speaks === "clips" ? null : speaks;
}

/** The skills of somebody, by their ids. */
export function skillsOf(c: ProjectConfig, id: string): string[] {
  return (id === MANAGER ? c.team.manager.skills : member(c, id).skills) ?? [];
}

/** What the owner gives to a floor: a build where software is made, a job everywhere else. */
export function jobWord(c: Pick<ProjectConfig, "work">): "build" | "job" {
  return c.work === "anything" ? "job" : "build";
}

export function resourceName(c: ProjectConfig): string {
  return `everloop-${c.name}`;
}

/** The manager sees these names and uses them to pick whom to call. */
export function agentName(c: ProjectConfig, id: string): string {
  return `${resourceName(c)}-${id}`;
}

/**
 * Who is meant by a name such as `everloop-production-video-editor`. `owners`
 * are the floor and the topic or job that a team can be named after. Without them,
 * only the ready-made roles can be told apart.
 */
export function agentIdIn(name: string, owners: ReadonlyArray<string | null | undefined> = [], c: ProjectConfig | null = null): string {
  const ids = owners.flatMap((o) => (o && name.startsWith(`everloop-${o}-`) ? [name.slice(`everloop-${o}-`.length)] : []));
  // One of these names can begin with the other. Then it is the one that leaves somebody who exists.
  return ids.find((id) => id === MANAGER || (c && Object.hasOwn(c.team.agents, id))) ?? ids.sort((a, b) => a.length - b.length)[0] ?? ROLES.find((r) => name.endsWith(`-${r}`)) ?? name;
}

/**
 * What to call the agents of a session: by their names on the floor today, or
 * by their id when somebody is no longer there.
 */
export function namesFor(topic: string | null, c: ProjectConfig | null): (agentName: string | null | undefined) => string {
  return (agentName) => {
    if (!agentName) return "Agent";
    const id = agentIdIn(agentName, [topic, c?.floor], c);
    if (id === agentName) return "Agent";
    if (c && id !== MANAGER && Object.hasOwn(c.team.agents, id)) return displayName(c, id);
    return id.replace(/-/g, " ").replace(/^./, (ch) => ch.toUpperCase());
  };
}

export function modelOf(c: ProjectConfig, id: string): ProjectConfig["team"]["manager"] {
  const { model, effort } = id === MANAGER ? c.team.manager : member(c, id);
  return { model, effort };
}

export function fingerprint(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex").slice(0, 16);
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const COLAB_HOSTS = ["*.colab.dev", "*.prod.colab.dev"];

export function buildEnvironmentParams(c: ProjectConfig): EnvironmentCreate {
  const env = c.environment;
  const packages = Object.fromEntries(Object.entries(env.packages).filter(([, list]) => list.length > 0));
  const hasPackages = Object.keys(packages).length > 0;
  return {
    name: resourceName(c),
    description: c.whole_floor ? "The EverLoop sandbox for every job of one floor" : `EverLoop sandbox for topic ${c.name}`,
    config: {
      type: "cloud",
      networking:
        env.networking === "unrestricted"
          ? { type: "unrestricted" }
          : {
              type: "limited",
              // Files go directly between the sandbox and a GPU machine, and from the services for media.
              allowed_hosts: [...env.allowed_hosts, ...(c.compute.colab ? COLAB_HOSTS : []), ...(mediaOffers(c).length ? c.media_services.flatMap((s) => SERVICE_TEXT[s].hosts) : []), ...(narratorOf(c)?.service === "elevenlabs" ? ELEVENLABS.hosts : [])],
              allow_package_managers: env.allow_package_managers,
              allow_mcp_servers: c.compute.colab,
            },
      ...(hasPackages ? { packages: { type: "packages", ...packages } } : {}),
    },
    metadata: { ...ownerOf(c), [METADATA_KEYS.managedBy]: "everloop" },
  };
}

export function buildMemoryStoreParams(c: ProjectConfig): MemoryStoreCreate {
  return {
    name: resourceName(c),
    description:
      c.mode === "build"
        ? `Long-term memory of the EverLoop ${jobWord(c)} "${c.name}": what the owner wants, the plan and whether it is approved, state, notes, decisions and session journal. Start with README.md.`
        : `Long-term research memory for EverLoop topic "${c.name}": objective, direction, state, hypothesis backlog, ` +
          "experiment records and index, failures, discoveries, literature notes, decisions and session journal. " +
          "Start with README.md.",
    metadata: { [METADATA_KEYS.topic]: c.name, [METADATA_KEYS.managedBy]: "everloop" },
  };
}

/** Permission policy per tool: sandbox-local tools run without prompts unless the topic requires approval. */
export function buildToolset(c: ProjectConfig, id: string): Anthropic.Beta.Agents.BetaManagedAgentsAgentToolset20260401Params {
  const requireApproval = new Set(c.approvals.require_for);
  const tools = toolsOf(c, id);
  const configs = AGENT_TOOLS.map((name) => {
    const isWeb = name === "web_fetch" || name === "web_search";
    const enabled = tools.has(name) && (!isWeb || c.agent.web_research);
    const policy = requireApproval.has(name) ? { type: "always_ask" as const } : { type: c.approvals.default_policy };
    return { name, type: name, enabled, permission_policy: policy };
  });
  return {
    type: "agent_toolset_20260401",
    default_config: { enabled: false, permission_policy: { type: c.approvals.default_policy } },
    configs,
  } as Anthropic.Beta.Agents.BetaManagedAgentsAgentToolset20260401Params;
}

/** The tools for GPUs, where somebody has any. */
function buildColab(c: ProjectConfig, id: string): { mcp_servers: NonNullable<AgentCreate["mcp_servers"]>; toolset: Anthropic.Beta.Agents.BetaManagedAgentsMCPToolsetParams } | null {
  const tools = colabTools(c, id);
  if (!tools.length) return null;
  const permission_policy = { type: c.approvals.default_policy };
  return {
    mcp_servers: [{ type: "url", name: COLAB, url: COLAB_MCP }],
    toolset: { type: "mcp_toolset", mcp_server_name: COLAB, default_config: { enabled: false, permission_policy }, configs: tools.map((name) => ({ name, enabled: true, permission_policy })) },
  };
}

const BUILD_DESCRIPTIONS: Record<Role, (c: ProjectConfig) => string> = {
  manager: () => "Leads the team on every job it gets. Plans, delegates, checks results by using them and publishes.",
  researcher: () =>
    "Finds out what a decision needs: comparable products, documentation, tools, facts. Cannot run code. " +
    "Give it one self-contained question, what to read or avoid, a limit on the number of sources, and the file to write.",
  designer: () =>
    "Decides how the product looks, reads and feels: first screens to choose from, the design developers follow, and a look at finished screens. " +
    "Give it who the product is for, the owner's wishes and files, the briefs to read, and what to deliver.",
  developer: () =>
    "Builds one part of the product completely, tries it out and reports what works. " +
    "Give it the folder, what the part must do, the files it may change, the design to follow, and how to check it.",
  tester: () =>
    "Tries out a finished part as its user would and reports what is wrong. Did not build it and changes nothing. " +
    "Give it how to start the product, what the part is for, the checklist items to try, and the design to compare with.",
};

const DESCRIPTIONS: Partial<typeof BUILD_DESCRIPTIONS> = {
  manager: (c) => `Research manager for: ${c.title}. Plans, delegates, checks results and publishes.`,
  researcher: () =>
    "Reads papers, documentation, datasets and existing code, and writes a cited brief. Cannot run code. " +
    "Give it one self-contained question, what to read or avoid, a limit on the number of sources, and the file to write.",
  developer: () =>
    "Implements and runs one experiment or feasibility check and reports measured results. " +
    "Give it the experiment id, the frozen definition, the brief to read, its working directory, and the time limit.",
};

/** The manager reads this when it chooses whom to call. */
function describe(c: ProjectConfig, id: string): string {
  const role = roleOf(c, id);
  const job = id === MANAGER ? undefined : member(c, id).job;
  const own = job ? `${job} ` : "";
  if (!role) return `${own.slice(0, 1700)}Give it one self-contained task: the goal, the files to read, where to write, and what to report.`;
  return own.slice(0, 1200) + ((c.mode === "build" ? undefined : DESCRIPTIONS[role]) ?? BUILD_DESCRIPTIONS[role])(c);
}

export function buildAgentParams(c: ProjectConfig, id: string, systemPrompt: string, team: ProjectState["team"] = {}, skills: NonNullable<AgentCreate["skills"]> = []): AgentCreate {
  const { model, effort } = modelOf(c, id);
  const colab = buildColab(c, id);
  return {
    name: agentName(c, id),
    description: describe(c, id).slice(0, 2048),
    model: { id: model, effort },
    system: systemPrompt,
    tools: [buildToolset(c, id), ...(colab ? [colab.toolset] : [])],
    ...(colab ? { mcp_servers: colab.mcp_servers } : {}),
    ...(skills.length ? { skills } : {}),
    ...(id === MANAGER ? { multiagent: buildTeam(c, team) } : {}),
    metadata: { ...ownerOf(c), [METADATA_KEYS.role]: id, [METADATA_KEYS.managedBy]: "everloop" },
  };
}

/**
 * The manager may call only on the listed agents, at pinned versions. Agents
 * it would invent itself and dynamic workflows are switched off, because both
 * can start many more agents than the team in the configuration. A manager
 * alone on its floor may call nobody.
 */
function buildTeam(c: ProjectConfig, team: ProjectState["team"]): NonNullable<AgentCreate["multiagent"]> {
  const ids = teamIds(c);
  return {
    type: "multiagent_20261001",
    subagents: ids.length
      ? {
          type: "enabled",
          predefined_agents: ids.map((id) => {
            const agent = team[id];
            return agent ? { type: "agent" as const, id: agent.id, version: agent.version } : `<${id} id, after provision>`;
          }),
          inline_agents: { type: "disabled" },
        }
      : { type: "disabled" },
    workflows: { type: "disabled" },
  };
}

/** What a session needs to make clips, pictures and music. */
export interface SessionMedia {
  vaultId: string;
  /** `tools/media.py`, as a file in the owner's account. */
  toolId: string;
}

export interface SessionInputs {
  agentId: string;
  agentVersion?: number;
  environmentId: string;
  memoryStoreId: string;
  /** The uploaded harness, or the files of a build. */
  attachmentId?: string;
  resultsToken?: string;
  /** Where the owner's sign-in to Google is, if the team may use its GPUs in this session. */
  gpuVaultId?: string;
  /** For clips, pictures and music: where the owner's key is, and the program that uses it. */
  media?: SessionMedia;
  /** The program that measures a finished video, for teams that make some. */
  checkId?: string;
  /** The program that finds free photos and cuts things out, for teams with a designer or for games. */
  picturesId?: string;
  /** The program that checks and plays games, for teams that make some. */
  gamesId?: string;
  /** Overrides budget.session_usd for one session. */
  capUsd?: number;
  kickoff: string;
  title: string;
  trigger: "manual" | "scheduled";
}

export function buildResources(c: ProjectConfig, s: Pick<SessionInputs, "memoryStoreId" | "attachmentId" | "resultsToken" | "media" | "checkId" | "picturesId" | "gamesId">): NonNullable<SessionCreate["resources"]> {
  const resources: NonNullable<SessionCreate["resources"]> = [
    {
      type: "memory_store",
      memory_store_id: s.memoryStoreId,
      access: "read_write",
      instructions:
        `The ${c.mode === "build" ? `memory of this ${jobWord(c)}` : "topic's research memory"}. Read README.md first: it lists what to read before anything else and who ` +
        "writes which file. Update it as you work.",
    },
  ];
  if (s.attachmentId) {
    resources.push({ type: "file", file_id: s.attachmentId, mount_path: attachmentMount(c) });
  }
  if (s.media) resources.push({ type: "file", file_id: s.media.toolId, mount_path: MEDIA_MOUNT });
  if (s.checkId) resources.push({ type: "file", file_id: s.checkId, mount_path: CHECK_MOUNT });
  if (s.picturesId) resources.push({ type: "file", file_id: s.picturesId, mount_path: PICTURES_MOUNT });
  if (s.gamesId) resources.push({ type: "file", file_id: s.gamesId, mount_path: GAMES_MOUNT });
  if (c.results_repository && s.resultsToken) {
    resources.push({
      type: "github_repository",
      url: c.results_repository.url,
      authorization_token: s.resultsToken,
      mount_path: RESULTS_MOUNT,
      checkout: { type: "branch", name: c.results_repository.branch },
    });
  }
  return resources;
}

export function buildSessionParams(c: ProjectConfig, s: SessionInputs): SessionCreate {
  const vaults = [s.gpuVaultId, s.media?.vaultId].filter((id) => id !== undefined);
  return {
    agent: s.agentVersion ? { type: "agent", id: s.agentId, version: s.agentVersion } : s.agentId,
    environment_id: s.environmentId,
    title: s.title,
    budget: { type: "limit", max_list_cost: { amount: usdToCents(s.capUsd ?? c.budget.session_usd), currency: "USD" } },
    ...(c.agent.async_tools ? { async_tools: { type: "enabled" as const } } : {}),
    resources: buildResources(c, s),
    ...(vaults.length ? { vault_ids: vaults } : {}),
    metadata: { [METADATA_KEYS.topic]: c.name, trigger: s.trigger, [METADATA_KEYS.managedBy]: "everloop", ...(s.gpuVaultId ? { [GPU_KEY]: "colab" } : {}), ...(s.media ? { [MEDIA_KEY]: "on" } : {}) },
    initial_events: [{ type: "user.message", content: [{ type: "text", text: s.kickoff }] }],
  };
}

export function buildDeploymentParams(c: ProjectConfig, s: Omit<SessionInputs, "title" | "trigger" | "capUsd" | "gpuVaultId" | "media" | "checkId" | "picturesId" | "gamesId">): DeploymentCreate {
  return {
    name: `${resourceName(c)}-schedule`,
    description: `Scheduled research sessions for ${c.name}. Each run is capped at $${c.budget.session_usd}.`,
    agent: s.agentVersion ? { type: "agent", id: s.agentId, version: s.agentVersion } : s.agentId,
    environment_id: s.environmentId,
    ...(c.agent.async_tools ? { async_tools: { type: "enabled" as const } } : {}),
    budget: { type: "limit", max_list_cost: { amount: usdToCents(c.budget.session_usd), currency: "USD" } },
    resources: buildResources(c, s),
    // Without `schedule` the deployment is manual-only: it never fires on its own.
    ...(c.schedule.enabled ? { schedule: { type: "cron" as const, expression: c.schedule.cron, timezone: c.schedule.timezone } } : {}),
    initial_events: [{ type: "user.message", content: [{ type: "text", text: s.kickoff }] }],
    metadata: { [METADATA_KEYS.topic]: c.name, trigger: "scheduled", [METADATA_KEYS.managedBy]: "everloop" },
  };
}

/** GPU jobs for trusted benchmarks only, which is another way than Google Colab. */
export const trustedGpu = (c: ProjectConfig): string | null => (c.compute.gpu_enabled ? `enabled (${c.compute.providers.join(", ")})` : null);

/** Remove secrets from a request before printing it (dry runs, logs). */
export function redact<T>(params: T): T {
  return JSON.parse(
    JSON.stringify(params, (key, value) => (key === "authorization_token" && typeof value === "string" ? "[redacted]" : value)),
  ) as T;
}
