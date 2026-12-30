import { NotFoundError } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import type { SessionSpend } from "../budget/ledger.ts";
import { listProjects, loadProject } from "../config/load.ts";
import { allFloors, managerName } from "../floors.ts";
import type { Paths } from "../paths.ts";
import { readAllStates, readFloorTeams, readState, writeFloorTeam, writeState, type TeamState } from "../state.ts";
import { teamOf } from "../teams.ts";
import { displayName, MANAGER, METADATA_KEYS } from "./resources.ts";
import { isActive } from "./sessions.ts";

/**
 * Every agent that EverLoop made in the owner's account, and whether somebody
 * still needs it. Until December 2026 each job made agents of its own, and those stay
 * there until they are removed. They cost nothing. The platform
 * can only archive an agent, which cannot be undone.
 */

export interface AccountAgent {
  id: string;
  /** Its id on the floor, such as `researcher`. */
  is: string;
  /** What it is called there. */
  name: string;
}

export interface AccountTeam {
  title: string;
  /** The topic, job or floor it was made for. */
  of: string;
  /** It is a floor. */
  floor: boolean;
  agents: AccountAgent[];
  /** Why it stays, although nobody here needs it. */
  busy?: string;
}

/**
 * `inUse`: it works on a floor or a topic here. `leftOver`: a job of this building had it
 * for itself. `elsewhere`: nothing here knows it, so it belongs to EverLoop on another
 * computer or website with the same account, or to a building that is gone.
 */
export type TeamGroup = "inUse" | "leftOver" | "elsewhere";
export type AccountTeams = Record<TeamGroup, AccountTeam[]>;

const idsIn = (s: TeamState) => [...(s.agent_id ? [s.agent_id] : []), ...Object.values(s.team).map((a) => a.id)];

const capitalized = (name: string) => name.replace(/-/g, " ").replace(/^./, (ch) => ch.toUpperCase());

/** `sessions`: those of the last weeks, to leave alone who is at work. */
export async function accountTeams(client: Anthropic, paths: Paths, sessions: SessionSpend[]): Promise<AccountTeams> {
  const known = new Map<string, { group: TeamGroup; title: string; of: string; nameOf(is: string): string }>();
  const floors = allFloors(paths);
  for (const { floor: id, state } of readFloorTeams(paths)) {
    const floor = floors.find((f) => f.id === id);
    const nameOf = (is: string) => (floor && is === MANAGER ? managerName(floor) : (floor?.agents[is]?.name ?? capitalized(is)));
    for (const agent of idsIn(state)) known.set(agent, { group: floor ? "inUse" : "leftOver", title: floor?.name ?? capitalized(id), of: id, nameOf });
  }
  const projects = listProjects(paths);
  for (const { topic, state } of readAllStates(paths)) {
    let title = capitalized(topic);
    let group: TeamGroup = "leftOver";
    let nameOf = capitalized;
    if (projects.includes(topic)) {
      try {
        const project = loadProject(paths, topic);
        title = project.config.title;
        nameOf = (is) => (is === MANAGER ? managerName(project.floor) : is in project.config.team.agents ? displayName(project.config, is) : capitalized(is));
        if (!teamOf(paths, project).whole_floor) group = "inUse";
      } catch {
        group = "inUse"; // its settings have a problem, so nobody can tell
      }
    }
    for (const agent of idsIn(state)) if (!known.has(agent)) known.set(agent, { group, title, of: topic, nameOf });
  }

  const teams = new Map<string, { group: TeamGroup; team: AccountTeam }>();
  for await (const a of client.beta.agents.list()) {
    if (a.metadata?.managed_by !== "everloop") continue;
    const is = a.metadata[METADATA_KEYS.role] ?? MANAGER;
    const topic = a.metadata[METADATA_KEYS.topic];
    const of = topic ?? a.metadata[METADATA_KEYS.floor] ?? "";
    const here = known.get(a.id) ?? { group: "elsewhere" as const, title: capitalized(of), of, nameOf: capitalized };
    const key = `${here.group} ${topic ? "topic" : "floor"} ${here.of}`;
    const { team } = teams.get(key) ?? teams.set(key, { group: here.group, team: { title: here.title, of: here.of, floor: !topic, agents: [] } }).get(key)!;
    team.agents.push({ id: a.id, is, name: here.nameOf(is) });
  }

  const working = new Set(sessions.filter(isActive).map((s) => s.agentId));
  const scheduled = new Set<string>();
  if ([...teams.values()].some((t) => t.group !== "inUse")) for await (const d of client.beta.deployments.list()) scheduled.add(d.agent.id);
  const out: AccountTeams = { inUse: [], leftOver: [], elsewhere: [] };
  for (const { group, team } of teams.values()) {
    // The manager first, as on the floor.
    team.agents.sort((a, b) => Number(b.is === MANAGER) - Number(a.is === MANAGER));
    if (group !== "inUse") {
      if (team.agents.some((a) => working.has(a.id))) team.busy = "At work now";
      else if (team.agents.some((a) => scheduled.has(a.id))) team.busy = "Starts by itself";
    }
    out[group].push(team);
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.title.localeCompare(b.title));
  return out;
}

/** How many agents would go. */
export const removable = (teams: AccountTeam[]): AccountTeam[] => teams.filter((t) => !t.busy);
export const countAgents = (teams: AccountTeam[]): number => teams.reduce((n, t) => n + t.agents.length, 0);

/** Remove what nobody here needs from the account, for good. Returns how many agents that were. */
export async function removeTeams(client: Anthropic, paths: Paths, group: Exclude<TeamGroup, "inUse">, sessions: SessionSpend[]): Promise<number> {
  const teams = removable((await accountTeams(client, paths, sessions))[group]);
  const gone = new Set<string>();
  const remove = async (a: AccountAgent) => {
    try {
      await client.beta.agents.archive(a.id);
    } catch (e) {
      if (!(e instanceof NotFoundError)) throw e;
    }
    gone.add(a.id);
  };
  try {
    // A manager lists the others, so it goes first.
    for (const t of teams) for (const a of t.agents) await remove(a);
  } finally {
    forget(paths, gone);
  }
  return gone.size;
}

/** What was removed is not looked for any more. The notes and results of the jobs stay. */
function forget(paths: Paths, gone: ReadonlySet<string>): void {
  const without = <T extends TeamState>(s: T): T | null => {
    if (!idsIn(s).some((id) => gone.has(id))) return null;
    const team = Object.fromEntries(Object.entries(s.team).filter(([, a]) => !gone.has(a.id)));
    const manager = s.agent_id && gone.has(s.agent_id);
    const left = (key: string) => key in team || !(key in s.team || (manager && key === MANAGER));
    return { ...s, team, pushed: Object.fromEntries(Object.entries(s.pushed).filter(([key]) => left(key))), ...(manager ? { agent_id: undefined, agent_version: undefined } : {}) };
  };
  for (const { topic } of readAllStates(paths)) {
    const s = without(readState(paths, topic));
    if (s) writeState(paths, topic, s);
  }
  for (const { floor, state } of readFloorTeams(paths)) {
    const s = without(state);
    if (s) writeFloorTeam(paths, floor, s);
  }
}
