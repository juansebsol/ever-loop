import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { AGENT_COLORS, agentsSchema, houseRules, managerSchema, RESERVED_IDS, WORK, type AgentSettings, type Work } from "./config/schema.ts";
import { makesMedia, SCRIPT_WRITER } from "./desk/writer.ts";
import { servicesOn } from "./media/connection.ts";
import { USUAL } from "./media/offers.ts";
import type { Paths } from "./paths.ts";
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
  .strict()
  .refine((f) => !Object.values(f.agents).some((a) => a.name.toLowerCase() === f.manager.name?.toLowerCase()), { path: ["agents"], message: "somebody has the name of the manager already" });

export type FloorSettings = z.infer<typeof floorSchema>;
export type Floor = FloorSettings & { id: string };

/** What the manager of a floor is called. */
export const managerName = (f: Pick<FloorSettings, "manager">): string => f.manager.name ?? "Manager";

// ---------------------------------------------------------------------------
// Ready-made teams

const OPUS = "claude-opus-5-6";
const SONNET = "claude-sonnet-5-6";

type Team = Pick<FloorSettings, "work" | "manager" | "agents">;

const researcher: AgentSettings = { name: "Researcher", like: "researcher", count: 2, model: SONNET, effort: "medium" };
const developer: AgentSettings = { name: "Developer", like: "developer", count: 2, model: OPUS, effort: "high" };
const designer: AgentSettings = { name: "Designer", like: "designer", count: 1, model: OPUS, effort: "high" };
const manager = { model: OPUS, effort: "high" } as const;

export const TEAMS = {
  software: {
    title: "Websites and apps",
    about: "Plans, designs, builds and tests websites, apps and tools",
    team: { work: "software", manager, agents: { researcher, designer, developer, tester: { name: "Tester", like: "tester", count: 1, model: SONNET, effort: "high" } } },
  },
  marketing: {
    title: "Marketing",
    about: "Plans campaigns and writes posts, emails and pages, ready for you to publish",
    team: {
      work: "anything",
      manager,
      agents: {
        strategist: {
          name: "Strategist",
          job: "Works out whom to reach, what to tell them and where, before anything is written. Looks at what comparable businesses do and at what their customers say, and turns it into a short plan with the one message that matters most. Backs every claim about the market with a source.",
          can: ["web", "files"], count: 1, model: SONNET, effort: "high", color: "teal",
        },
        copywriter: {
          name: "Copywriter",
          job: "Writes the texts: posts, emails, pages, headlines. Short, specific and in the owner's own voice. Never invents facts, prices, quotes or customers. Where the wording decides, offers two or three versions and says which one to take, and why.",
          can: ["web", "files"], count: 2, model: OPUS, effort: "medium", color: "pink",
        },
        designer,
        editor: {
          name: "Editor",
          job: "Reads everything as a customer would, and as the owner would before putting their name on it. Finds what is untrue, unclear, too long or sounds like empty advertising, and says exactly what to change. Did not write it, and does not rewrite it.",
          can: ["web", "files"], count: 1, model: SONNET, effort: "high", color: "indigo",
        },
      },
    },
  },
  production: {
    title: "Production",
    about: "Writes, makes and edits videos, with AI clips if you connect Google",
    team: {
      work: "anything",
      manager: { name: "Studio Manager", ...manager },
      agents: {
        "script-writer": {
          ...SCRIPT_WRITER, count: 1, model: OPUS, effort: "medium", color: "pink",
        },
        "generative-artist": {
          name: "Generative Artist",
          job: "Makes what is seen and heard: clips, pictures, voices and music, shot by shot and in one style. Without an AI service for clips, animates with code and uses footage and music that may be used commercially, and says so. Never copies the face or voice of a real person. Checks single frames of every shot and notes where everything comes from.",
          can: ["web", "files", "programs"], count: 1, model: OPUS, effort: "high", color: "teal",
        },
        "video-editor": {
          name: "Video Editor",
          job: "Cuts the shots into one finished video, with captions, voice, music and a thumbnail. Checks that picture and sound are equally long, that no text is cut off, and that the first seconds give a reason to stay. Sends weak shots back, and says what it could only check on single frames.",
          can: ["files", "programs"], count: 1, model: SONNET, effort: "high", color: "indigo",
        },
      },
    },
  },
  reports: {
    title: "Reports",
    about: "Answers a question with a report: searched, calculated, written and checked",
    team: {
      work: "anything",
      manager,
      agents: {
        researcher: { ...researcher, count: 3 },
        analyst: {
          name: "Analyst",
          job: "Works with numbers: collects them into tables, calculates, and draws charts that each show one thing. Says where every number comes from and how sure it is, and checks that the parts add up.",
          can: ["web", "files", "programs"], count: 1, model: SONNET, effort: "high", color: "olive",
        },
        writer: {
          name: "Writer",
          job: "Turns the findings into one text that a busy person reads to the end. The answer comes first, then the reasons, then what is uncertain. Uses plain words and keeps every claim tied to its source.",
          can: ["files"], count: 1, model: OPUS, effort: "medium", color: "pink",
        },
        "fact-checker": {
          name: "Fact checker",
          job: "Goes through a finished text claim by claim, opens the source of each one, and says whether it holds, is exaggerated or cannot be confirmed. Did not write the text and changes nothing in it.",
          can: ["web", "files"], count: 1, model: SONNET, effort: "high", color: "indigo",
        },
      },
    },
  },
  solo: {
    title: "Only a manager",
    about: "Does the work alone, until you add the agents you want",
    team: { work: "anything", manager, agents: {} },
  },
} as const satisfies Record<string, { title: string; about: string; team: Team }>;

export type TeamKind = keyof typeof TEAMS;

/** What everybody starts with, also in a folder without `floors/`. */
const STARTERS: Record<string, FloorSettings> = {
  websites: { name: "Websites", order: 1, budget: {}, ...structuredClone(TEAMS.software.team) as Team },
  research: { name: "Research", order: 2, budget: {}, work: "research", manager, agents: { researcher, developer } },
};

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
  const r = floorSchema.safeParse(raw);
  if (!r.success) throw new FloorError(`${file}: ${problems(r.error)}`);
  return r.data;
}

const problems = (e: z.ZodError) => e.issues.map((i) => (i.path.length && i.code !== "custom" ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");

/** All floors from the ground up, the closed ones last. */
export function allFloors(p: Paths): Floor[] {
  const floors = existsSync(p.floors)
    ? readdirSync(p.floors).filter((f) => f.endsWith(".yaml")).map((f) => ({ id: f.slice(0, -5), ...parseFloor(readFileSync(join(p.floors, f), "utf8"), join(p.floors, f)) }))
    : Object.entries(STARTERS).map(([id, f]) => ({ id, ...structuredClone(f) }));
  return floors.sort((a, b) => Number(Boolean(a.closed)) - Number(Boolean(b.closed)) || a.order - b.order || a.id.localeCompare(b.id));
}

/** The floors that are open. */
export function listFloors(p: Paths): Floor[] {
  return allFloors(p).filter((f) => !f.closed);
}

/** A floor by its id, also a closed one. The starters exist even when their file was deleted, because work may belong to them. */
export function readFloor(p: Paths, id: string): Floor {
  const file = fileOf(p, id);
  if (existsSync(file)) return { id, ...parseFloor(readFileSync(file, "utf8"), file) };
  const starter = Object.hasOwn(STARTERS, id) ? STARTERS[id] : undefined;
  if (starter) return { id, ...structuredClone(starter), ...(existsSync(p.floors) ? { closed: "deleted" } : {}) };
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
  // Writing the first file must not make the other starter floors disappear.
  if (!existsSync(p.floors)) {
    mkdirSync(p.floors, { recursive: true });
    for (const [other, f] of Object.entries(STARTERS)) if (other !== id) save(p, other, f);
  }
  const r = floorSchema.safeParse(settings);
  if (!r.success) throw new FloorError(problems(r.error));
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

export function addFloor(p: Paths, name: string, kind: TeamKind): Floor {
  nameTaken(p, name);
  const all = allFloors(p);
  const team = structuredClone(TEAMS[kind].team) as Team;
  // Costs nothing by itself: every job gets an amount of its own.
  if (servicesOn(p).length) for (const a of Object.values(team.agents)) if (makesMedia(a)) a.media = { ...USUAL };
  return write(p, { id: idFor(name, [...all.map((f) => f.id), ...Object.keys(STARTERS), ...COMMAND_WORDS], "floor"), name: name.trim(), order: Math.max(0, ...all.map((f) => f.order)) + 1, budget: {}, ...team });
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

/** `used`: whether it ever had work. A floor without any is removed, because there is nothing to keep. */
export function closeFloor(p: Paths, id: string, used: boolean, now = new Date()): "closed" | "removed" {
  const f = readFloor(p, id);
  if (f.closed) throw new FloorError(`${f.name} is closed already`);
  if (listFloors(p).length === 1) throw new FloorError("this is the only floor, and a building needs one. Add another one first");
  if (!used && !Object.hasOwn(STARTERS, id)) {
    rmSync(fileOf(p, id));
    return "removed";
  }
  write(p, { ...f, closed: now.toISOString().slice(0, 10) });
  return "closed";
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
  if (!next.media || !Object.values(next.media).some(Boolean)) delete next.media; // so that somebody without it stays as they were
  if (c.skills) next.skills = chosenSkills(p, c.skills, before.skills);
  f.agents[id] = next;
  return write(p, f);
}

export type NewAgent = Pick<AgentSettings, "name" | "model" | "effort"> & Partial<Pick<AgentSettings, "like" | "job" | "can" | "count" | "skills">>;

export function addAgent(p: Paths, floorId: string, a: NewAgent): { floor: Floor; id: string } {
  const f = readFloor(p, floorId);
  const id = idFor(a.name, [...RESERVED_IDS, ...Object.keys(f.agents)], "agent");
  const used = Object.values(f.agents).map((x) => x.color);
  const color = AGENT_COLORS.find((c) => !used.includes(c)) ?? AGENT_COLORS[used.length % AGENT_COLORS.length];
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
  return { floor: write(p, f), id };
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
