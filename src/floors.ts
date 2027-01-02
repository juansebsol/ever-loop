import { cpSync, type Dirent, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { AGENT_COLORS, agentsSchema, houseRules, managerSchema, RESERVED_IDS, WORK, type AgentSettings, type Work } from "./config/schema.ts";
import { finishesVideos, makesMedia } from "./desk/writer.ts";
import { servicesOn } from "./media/connection.ts";
import { STILLS, USUAL, type MediaChoice } from "./media/offers.ts";
import { projectStateDir, type Paths } from "./paths.ts";
import { changeChannel, handsIn, hasChannel, readSettings } from "./posts/channel.ts";
import { AGENT_TYPES, agentType, canBecome, changeOfTeam, kindOf, KINDS, mediaFor, outgrown, type AgentTypeId, type TeamKind } from "./people.ts";
import { requireSkill } from "./skills.ts";

/**
 * Floors: each has a team of its own, with a manager and the agents the owner
 * wants there, and takes one kind of work. A topic or build belongs to a floor
 * and gets its team from it. An empty floor costs nothing.
 */

/** Problem with what the owner asked for; the message is meant for them. */
export class FloorError extends Error {}

const money = z.number().finite().min(0.5).max(100_000);

const floorSchema = z
  .object({
    name: z.string().trim().min(2).max(40),
    /** From the ground up. */
    order: z.number().int().min(1),
    work: z.enum(WORK),
    house_rules: houseRules.optional(),
    budget: z
      .object({
        /** The most one session on this floor may cost, instead of the shared limit. */
        session_usd: money.max(100).optional(),
        /** The most this floor may spend in a month, within the limit of the building. */
      })
      .strict()
      .default({}),
    manager: managerSchema,
    agents: agentsSchema,
    /** Since when it is closed. It keeps its team and its work, and starts nothing. */
    closed: z.string().optional(),
  })
  .strict();

export type FloorSettings = z.infer<typeof floorSchema>;
export type Floor = FloorSettings & { id: string };

// ---------------------------------------------------------------------------
// Ready-made teams

type Team = Pick<FloorSettings, "work" | "manager" | "agents">;

/** One of the types, as they start on a floor. */
function one(id: AgentTypeId, more: Partial<AgentSettings> = {}): AgentSettings {
  const { name, like, job, can, skills, model, effort, color } = agentType(id);
  return { name, ...(like ? { like } : { job, can }), ...(skills ? { skills: [...skills] } : {}), count: 1, model, effort, ...(color ? { color } : {}), ...more };
}

const manager = { model: "claude-opus-5-6", effort: "high" } as const;

const ready = (kind: TeamKind, work: Work): { title: string; about: string; team: Team } => {
  const { title, about, people } = KINDS[kind];
  return { title, about, team: { work, manager, agents: Object.fromEntries(people.map((id) => [id, one(id)])) } };
};

export const TEAMS = { software: ready("software", "software"), games: ready("games", "software"), research: ready("research", "research"), production: ready("production", "anything"), custom: ready("custom", "anything") } satisfies Record<TeamKind, unknown>;

/** The two floors that work belongs to when it names none, from before a floor was chosen for everything. */
const HOMES: Record<string, { name: string; kind: TeamKind }> = { websites: { name: "Websites", kind: "software" }, research: { name: "Research", kind: "research" } };
export const RESEARCH_FLOOR = "research";

/** What everybody starts with: a manager on a floor that is not saved yet. The first one that is added takes its place. */
export const FIRST_FLOOR = "first-floor";
const FIRST: FloorSettings = { name: "First floor", order: 1, budget: {}, ...structuredClone(TEAMS.custom.team) };

/** Whether no floor was chosen yet. */
export const isNew = (p: Paths): boolean => !existsSync(p.floors);

/** Where work belongs that names no floor. */
export function starterFloor(mode: unknown): string {
  return mode === "build" ? "websites" : "research";
}

// ---------------------------------------------------------------------------
// Reading

const fileOf = (p: Paths, id: string) => join(p.floors, `${id}.yaml`);

function parseFloor(text: string, file: string): FloorSettings {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (e) {
    throw new FloorError(`${file}: invalid YAML: ${(e as Error).message}`);
  }
  const r = floorSchema.safeParse(withoutStudioManager(raw));
  if (!r.success) throw new FloorError(`${file}: ${problems(r.error)}`);
  return r.data;
}

/** What every Studio Manager was told who worked under a manager. Until the end of December 2026 there was one on a floor for videos, as an agent or as the name of its manager. */
const FORMER_JOB = "Looks after the YouTube channel. Writes a title that says what the video shows, a short description, and a note for the owner. Checks every video before handing it in: nothing is cut off, picture and sound fit together, and the license of music, clips and voices allows it. Sends back what looks mass-produced or promises what it does not show.";

/** Every floor is led by a Manager now. Somebody the owner gave a job or AI media of their own stays, as any other agent. */
function withoutStudioManager(raw: unknown): unknown {
  const f = raw as { manager?: Record<string, unknown>; agents?: Record<string, { job?: string; media?: unknown; skills?: string[] }> } | null;
  if (typeof f?.manager !== "object" || !f.manager) return raw;
  const { name: _, ...manager } = f.manager;
  const former = Object.entries(f.agents ?? {}).find(([, a]) => a?.job === FORMER_JOB && !a.media);
  if (!former) return { ...f, manager };
  const skills = [...new Set([...((manager.skills as string[] | undefined) ?? []), ...(former[1].skills ?? [])])].sort();
  return { ...f, manager: { ...manager, ...(skills.length ? { skills } : {}) }, agents: Object.fromEntries(Object.entries(f.agents!).filter(([id]) => id !== former[0])) };
}

const problems = (e: z.ZodError) => e.issues.map((i) => (i.path.length && i.code !== "custom" ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");

/** All floors from the ground up, the closed ones last. */
export function allFloors(p: Paths): Floor[] {
  const floors = existsSync(p.floors)
    ? readdirSync(p.floors).filter((f) => f.endsWith(".yaml")).map((f) => ({ id: f.slice(0, -5), ...parseFloor(readFileSync(join(p.floors, f), "utf8"), join(p.floors, f)) }))
    : [{ id: FIRST_FLOOR, ...structuredClone(FIRST) }];
  return floors.sort((a, b) => Number(Boolean(a.closed)) - Number(Boolean(b.closed)) || a.order - b.order || a.id.localeCompare(b.id));
}

/** The floors that are open. */
export function listFloors(p: Paths): Floor[] {
  return allFloors(p).filter((f) => !f.closed);
}

/** A floor by its id, also a closed one. Two exist even without a file, because work may belong to them. */
export function readFloor(p: Paths, id: string): Floor {
  const file = fileOf(p, id);
  if (existsSync(file)) return { id, ...parseFloor(readFileSync(file, "utf8"), file) };
  if (id === FIRST_FLOOR && isNew(p)) return allFloors(p)[0]!;
  const home = Object.hasOwn(HOMES, id) ? HOMES[id] : undefined;
  if (home) return { id, name: home.name, order: 1, budget: {}, ...structuredClone(TEAMS[home.kind].team), closed: "deleted" };
  throw new FloorError(`there is no floor "${id}" (floors: ${allFloors(p).map((f) => f.id).join(", ")})`);
}

/** What a topic or build gets from its floor, in the form of its own settings. */
export function floorAsConfig(f: Floor): Record<string, unknown> {
  return {
    floor: f.id,
    work: f.work,
    ...(f.house_rules ? { house_rules: f.house_rules } : {}),
    team: { manager: f.manager, agents: f.agents },
    budget: f.budget.session_usd ? { session_usd: f.budget.session_usd } : {},
  };
}

// ---------------------------------------------------------------------------
// Changing

/** Everything is checked before it is written, so a mistake leaves the floor as it was. */
function write(p: Paths, { id, ...settings }: Floor): Floor {
  const r = floorSchema.safeParse(settings);
  if (!r.success) throw new FloorError(problems(r.error));
  mkdirSync(p.floors, { recursive: true });
  save(p, id, r.data);
  return { id, ...r.data };
}

function save(p: Paths, id: string, settings: FloorSettings): void {
  const file = fileOf(p, id);
  const text = `# A floor of the building: its team, and how much it may spend. You can change
# it in the office, in the live screen or here. The office rewrites this file.
${stringify(settings, { lineWidth: 80 })}`;
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

/** "Social media" becomes "social-media", or "social-media-2" if that is taken. */
function idFor(name: string, taken: readonly string[], fallback: "floor" | "agent"): string {
  const words = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-$/g, "").slice(0, 40).replace(/-$/, "");
  const base = words.length > 1 ? words : `${fallback}${words && `-${words}`}`;
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

/** `everloop floor <word>` means something else for these. */
const COMMAND_WORDS = ["new", "set", "close", "open", "hire", "change", "dismiss"];

function nameTaken(p: Paths, name: string, except?: string): void {
  const same = allFloors(p).find((f) => f.id !== except && f.name.toLowerCase() === name.trim().toLowerCase());
  if (same) throw new FloorError(`there is already a floor called ${same.name}${same.closed ? ", which is closed. You can open it again" : ""}`);
}

/** Whether a floor of a kind can be added. Research has one floor, because its topics share it. */
export const canAdd = (p: Paths, kind: TeamKind): boolean => kind !== "research" || !existsSync(fileOf(p, RESEARCH_FLOOR));

export function addFloor(p: Paths, name: string, kind: TeamKind): Floor {
  const all = isNew(p) ? [] : allFloors(p);
  if (!canAdd(p, kind)) {
    const f = readFloor(p, RESEARCH_FLOOR);
    throw new FloorError(`research has a floor already, ${f.name}${f.closed ? ". It is closed, and you can open it again" : ""}`);
  }
  if (all.length) nameTaken(p, name);
  const team = structuredClone(TEAMS[kind].team);
  for (const a of Object.values(team.agents)) getMedia(p, a, kind);
  const home = Object.keys(HOMES).find((id) => HOMES[id]!.kind === kind && !existsSync(fileOf(p, id)));
  const id = home ?? idFor(name, [...all.map((f) => f.id), ...Object.keys(HOMES), ...COMMAND_WORDS], "floor");
  if (kind === "research") bringTopic(p, WITH_RESEARCH);
  const f = write(p, { id, name: name.trim(), order: Math.max(0, ...all.map((x) => x.order)) + 1, budget: {}, ...team });
  if (kind === "production") handIn(p, id, true);
  return f;
}

/** Whoever makes pictures and clips starts with a connected service. It costs nothing by itself: every job gets an amount of its own. */
function getMedia(p: Paths, a: AgentSettings, kind: TeamKind): void {
  if (servicesOn(p).length && makesMedia(a)) a.media = { ...usualFor(kind) };
}

/** What a maker uses first. A game has no clips. */
export const usualFor = (kind: TeamKind): MediaChoice => (kind === "games" ? STILLS : USUAL);

/** Whether the team hands in videos for the channel. The owner still says yes to each one: with "Nobody asks" on, no floor joins by itself. */
function handIn(p: Paths, floor: string, on: boolean, chosen = false): void {
  try {
    const c = readSettings(p);
    if (c.connected && c.floors.includes(floor) !== on && !(on && c.unasked && !chosen)) changeChannel(p, { floors: on ? [...c.floors, floor] : c.floors.filter((id) => id !== floor) });
  } catch {
    // The page about the channel says what is wrong with it.
  }
}

/** The owner's own choice for one floor. */
export function handInVideos(p: Paths, id: string, on: boolean): Floor {
  const f = readFloor(p, id);
  if (f.work === "research") throw new FloorError(`${f.name} only does research`);
  if (!hasChannel(p)) throw new FloorError("connect YouTube first");
  handIn(p, id, on, true);
  return f;
}

/** Finding new topics is a topic itself, and every research floor starts with it. */
const WITH_RESEARCH = "exploration";

/** A topic that comes with EverLoop. One that is there already stays as it is. */
function bringTopic(p: Paths, name: string): void {
  const [from, to] = [join(p.defaults, "topics", name), join(p.topics, name)];
  if (existsSync(from) && !existsSync(to)) cpSync(from, to, { recursive: true });
}

/** Whether a topic came with EverLoop, and neither the owner nor a team did anything with it. */
export function asItCame(p: Paths, name: string): boolean {
  const from = join(p.defaults, "topics", name);
  return existsSync(from) && !existsSync(projectStateDir(p, name)) && sameFiles(from, join(p.topics, name));
}

function sameFiles(a: string, b: string): boolean {
  const [x, y] = [a, b].map((dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).sort((m, n) => m.name.localeCompare(n.name)) : [])) as [Dirent[], Dirent[]];
  return x.length === y.length && x.every((f, i) => {
    const [m, n] = [join(a, f.name), join(b, f.name)];
    if (f.name !== y[i]!.name || f.isDirectory() !== y[i]!.isDirectory()) return false;
    return f.isDirectory() ? sameFiles(m, n) : readFileSync(m).equals(readFileSync(n));
  });
}

export interface FloorChanges {
  name?: string;
  /** Empty removes them. */
  houseRules?: string;
  /** Null: no limit of its own. */
  sessionUsd?: number | null;
}

export function changeFloor(p: Paths, id: string, c: FloorChanges): Floor {
  const f = readFloor(p, id);
  if (c.name !== undefined) {
    nameTaken(p, c.name, id);
    f.name = c.name.trim();
  }
  if (c.houseRules !== undefined) f.house_rules = c.houseRules.trim() || undefined;
  if (c.sessionUsd !== undefined) f.budget.session_usd = c.sessionUsd ?? undefined;
  return write(p, f);
}

export interface NewKind {
  /** Ids of those who would leave, but should not. */
  keep?: string[];
  /** Only the work changes, and everybody stays: the owner chose these people one by one. */
  asIs?: boolean;
}

/** How a floor was, to undo a change of what it is for. */
export interface Former {
  floor: Floor;
  handsIn: boolean;
}

/** Make a floor something else: its work, its team and whether it hands in videos. What was made there stays with it. */
export function changeKind(p: Paths, id: string, to: TeamKind, { keep = [], asIs = false }: NewKind = {}): { floor: Floor; before: Former } {
  const f = readFloor(p, id);
  if (f.closed) throw new FloorError(`${f.name} is closed. Open it first`);
  if (f.work === "research" || to === "research") throw new FloorError("research works with topics and experiments, so it has a floor of its own");
  if (asIs && outgrown(f) !== to) throw new FloorError(`the team on ${f.name} is another one by now`);
  if (!canBecome(f).includes(to)) throw new FloorError(`${f.name} is a ${TEAMS[kindOf(f)].title} floor already`);
  const before = { floor: structuredClone(f), handsIn: handsIn(p, id) };
  const { leave, join } = asIs ? { leave: [], join: [] } : changeOfTeam(f, to);
  const stay = Object.fromEntries(Object.entries(f.agents).filter(([x]) => !leave.includes(x) || keep.includes(x)));
  const joined: Record<string, AgentSettings> = {};
  for (const type of join) {
    const { id: x, color } = seat({ ...joined, ...stay }, agentType(type).name);
    joined[x] = one(type, agentType(type).color ? { color } : {});
    getMedia(p, joined[x], to);
  }
  const floor = write(p, { ...f, work: TEAMS[to].team.work, agents: { ...joined, ...stay } });
  if (to !== "custom") handIn(p, id, to === "production");
  return { floor, before };
}

/** Put a floor back as it was before it became something else. */
export function undoKind(p: Paths, { floor, handsIn }: Former): Floor {
  readFloor(p, floor.id);
  const f = write(p, floor);
  handIn(p, floor.id, handsIn, true);
  return f;
}

/** `used`: whether it ever had work. A floor without any is removed, because there is nothing to keep. */
export function closeFloor(p: Paths, id: string, used: boolean, now = new Date()): "closed" | "removed" {
  const f = readFloor(p, id);
  if (f.closed) throw new FloorError(`${f.name} is closed already`);
  if (listFloors(p).length === 1) throw new FloorError("this is the only floor, and a building needs one. Add another one first");
  if (!used) {
    rmSync(fileOf(p, id));
    if (f.work === "research" && asItCame(p, WITH_RESEARCH)) rmSync(join(p.topics, WITH_RESEARCH), { recursive: true });
    return "removed";
  }
  write(p, { ...f, closed: now.toISOString().slice(0, 10) });
  return "closed";
}

/** Put a floor back as it was right before it was closed or removed. */
export function bringBack(p: Paths, before: Floor): Floor {
  const now = allFloors(p).find((f) => f.id === before.id);
  if (now && !now.closed) throw new FloorError(`${now.name} is open already`);
  nameTaken(p, before.name, before.id);
  if (before.work === "research") bringTopic(p, WITH_RESEARCH);
  return write(p, before);
}

/** It becomes the top floor. */
export function openFloor(p: Paths, id: string): Floor {
  const { closed, ...f } = readFloor(p, id);
  if (!closed) throw new FloorError(`${f.name} is open already`);
  return write(p, { ...f, order: Math.max(0, ...listFloors(p).map((x) => x.order)) + 1 });
}

export type AgentChanges = Partial<Pick<AgentSettings, "name" | "job" | "can" | "count" | "model" | "effort" | "skills" | "media">>;

/** Those it had already may stay, even if one cannot be used any more. */
function chosenSkills(p: Paths, wanted: string[], had: string[] = []): string[] | undefined {
  for (const id of wanted) if (!had.includes(id)) requireSkill(p, id);
  return wanted.length ? [...new Set(wanted)].sort() : undefined;
}

/** Change an agent, or the manager, who has only a model, a thinking level and skills. */
export function changeAgent(p: Paths, floorId: string, id: string, c: AgentChanges): Floor {
  const f = readFloor(p, floorId);
  if (id === "manager") {
    if (c.name !== undefined || c.job !== undefined || c.can !== undefined || c.count !== undefined || c.media !== undefined) throw new FloorError("only the model, the thinking level and the skills of a manager can be changed. What it must do is in its rules");
    f.manager = { ...f.manager, model: c.model ?? f.manager.model, effort: c.effort ?? f.manager.effort, skills: c.skills ? chosenSkills(p, c.skills, f.manager.skills) : f.manager.skills };
    return write(p, f);
  }
  const before = f.agents[id];
  if (!before) throw new FloorError(`there is no agent "${id}" on this floor (agents: ${["manager", ...Object.keys(f.agents)].join(", ")})`);
  const next = { ...before, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) };
  if (next.like) delete next.can; // its tools come with its role
  if (!next.job) delete next.job;
  // Somebody without it stays as they were. A designer has it from the start, so their no is written down.
  if (!next.media || (!Object.values(next.media).some(Boolean) && !mediaFor({ like: next.like }, f.work))) delete next.media;
  if (c.skills) next.skills = chosenSkills(p, c.skills, before.skills);
  f.agents[id] = next;
  return write(p, f);
}

export type NewAgent = Pick<AgentSettings, "name" | "model" | "effort"> & Partial<Pick<AgentSettings, "like" | "job" | "can" | "count" | "skills">>;

/** An id and a color for somebody who comes to a team. */
function seat(agents: Record<string, AgentSettings>, name: string): { id: string; color: AgentSettings["color"] } {
  const used = Object.values(agents).map((x) => x.color);
  const usual = AGENT_TYPES.find((t) => t.name === name)?.color;
  const color = [...(usual ? [usual] : []), ...AGENT_COLORS].find((c) => !used.includes(c)) ?? AGENT_COLORS[used.length % AGENT_COLORS.length];
  return { id: idFor(name, [...RESERVED_IDS, ...Object.keys(agents)], "agent"), color };
}

export function addAgent(p: Paths, floorId: string, a: NewAgent): { floor: Floor; id: string } {
  const f = readFloor(p, floorId);
  const { id, color } = seat(f.agents, a.name.trim());
  f.agents[id] = {
    name: a.name.trim(),
    ...(a.like ? { like: a.like } : {}),
    ...(a.job?.trim() ? { job: a.job.trim() } : {}),
    ...(a.like ? {} : { can: a.can ?? ["web", "files"], color }),
    count: a.count ?? 1,
    model: a.model,
    effort: a.effort,
    skills: chosenSkills(p, a.skills ?? []),
  };
  getMedia(p, f.agents[id]!, kindOf(f));
  const floor = write(p, f);
  if (f.work === "anything" && finishesVideos(f.agents[id]!)) handIn(p, floorId, true);
  return { floor, id };
}

/** Add one of the types. If somebody of it is there already, one more works beside them. */
export function hireType(p: Paths, floorId: string, type: AgentTypeId, more: Partial<Pick<AgentSettings, "model" | "effort" | "count">> = {}): { floor: Floor; id: string } {
  const f = readFloor(p, floorId);
  const t = agentType(type);
  const here = Object.entries(f.agents).find(([, a]) => a.name === t.name);
  if (here) return { floor: changeAgent(p, floorId, here[0], { count: here[1].count + (more.count ?? 1) }), id: here[0] };
  return addAgent(p, floorId, { name: t.name, like: t.like, job: t.job, can: t.can, model: more.model ?? t.model, effort: more.effort ?? t.effort, count: more.count });
}

/** What it did stays in the notes and results. */
export function removeAgent(p: Paths, floorId: string, id: string): Floor {
  const f = readFloor(p, floorId);
  if (id === "manager") throw new FloorError("every floor needs its manager. To get rid of the whole team, close the floor");
  if (!f.agents[id]) throw new FloorError(`there is no agent "${id}" on this floor`);
  delete f.agents[id];
  return write(p, f);
}

export const WORK_TEXT: Record<Work, string> = { software: "Websites, apps and tools", research: "Research topics and experiments", anything: "Any job you describe" };

/** Who has a skill, on the floors that are open. */
export function whoHas(p: Paths, skill: string): Array<{ floor: string; names: string[] }> {
  return listFloors(p).flatMap((f) => {
    const names = [{ name: "Manager", ...f.manager }, ...Object.values(f.agents)].filter((a) => a.skills?.includes(skill)).map((a) => a.name);
    return names.length ? [{ floor: f.name, names }] : [];
  });
}
