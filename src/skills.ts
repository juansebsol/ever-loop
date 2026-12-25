import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { FILES_EXCLUDES, listFiles } from "./anthropic/attachment.ts";
import { READY_SKILLS, skillId, type ReadySkill } from "./config/schema.ts";
import type { Paths } from "./paths.ts";

/**
 * Skills: know-how that an agent looks up when a task needs it, such as a house
 * style with examples or a checklist with the program that goes through it.
 * Rules are always in an agent's mind; of a skill it only knows the name and
 * when to use it, until it opens it.
 *
 * Four come from Anthropic. The owner's are folders in `skills/`, each with a
 * SKILL.md. Who has which one is in the file of the floor.
 */

/** Problem with what the owner asked for; the message is meant for them. */
export class SkillError extends Error {}

export interface Skill {
  /** The name of its folder, or the id of a ready-made one. */
  id: string;
  title: string;
  /** What it is for. Agents decide by this when to open it. */
  about: string;
  ready: boolean;
  /** Whether it brings programs, which only some agents can run. */
  programs: boolean;
  /** Only what is uploaded. Empty for a ready-made one. */
  files: string[];
  /** Why it cannot be used, or null. */
  problem: string | null;
}

/** The limits of the platform. */
const MAX_ABOUT = 1024;
const MAX_BYTES = 30_000_000;

const MAIN = "SKILL.md";
const PROGRAMS = /\.(py|js|mjs|cjs|ts|sh|bash|rb|pl)$/;

export const isReady = (id: string): id is ReadySkill => Object.hasOwn(READY_SKILLS, id);

export function skillFolder(p: Paths, id: string): string {
  return join(p.skills, id);
}

/** What is packed when a skill is uploaded. */
export const contentsOf = (p: Paths, id: string) => ({ dir: skillFolder(p, id), excludes: FILES_EXCLUDES });

function readyMade(id: ReadySkill): Skill {
  return { id, ...READY_SKILLS[id], ready: true, programs: true, files: [], problem: null };
}

/** Null if there is no such skill. */
export function readSkill(p: Paths, id: string): Skill | null {
  if (isReady(id)) return readyMade(id);
  const dir = skillFolder(p, id);
  if (!skillId.safeParse(id).success || !isFolder(dir)) return null;
  return readOwn(p, id);
}

const isFolder = (path: string) => existsSync(path) && statSync(path).isDirectory();

function readOwn(p: Paths, id: string): Skill {
  const { dir, excludes } = contentsOf(p, id);
  const files = listFiles(dir, excludes);
  const title = id.charAt(0).toUpperCase() + id.slice(1).replaceAll("-", " ");
  const skill: Skill = { id, title, about: "", ready: false, programs: files.some((f) => PROGRAMS.test(f)), files, problem: null };
  const wrong = (problem: string) => ({ ...skill, problem });
  const name = skillId.safeParse(id);
  if (!name.success) return wrong(`its folder has a name that is not allowed: ${name.error.issues[0]!.message}`);
  if (isReady(id)) return wrong(`"${id}" is the name of a ready-made skill, so its folder needs another name`);
  if (!files.includes(MAIN)) return wrong(`it has no file ${MAIN}`);
  const head = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(readFileSync(join(dir, MAIN), "utf8"))?.[1];
  let said: unknown;
  try {
    said = head === undefined ? null : parse(head);
  } catch {
    return wrong(`the lines between the two --- at the top of its ${MAIN} cannot be read. A text with a colon in it needs quotes`);
  }
  const { name: called, description } = (said && typeof said === "object" ? said : {}) as Record<string, unknown>;
  if (typeof called !== "string" || typeof description !== "string" || !description.trim()) return wrong(`its ${MAIN} has to begin with a name and a description, between two lines with ---`);
  skill.about = description.replace(/\s+/g, " ").trim();
  if (called !== id) return wrong(`its ${MAIN} calls it "${called}", but its folder "${id}". Both have to be the same`);
  const odd = aboutProblem(skill.about);
  if (odd) return wrong(odd);
  const bytes = files.reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
  return bytes < MAX_BYTES ? skill : wrong(`its files are ${Math.round(bytes / 1_000_000)} MB together, and 30 MB are allowed`);
}

function aboutProblem(about: string): string | null {
  if (about.length > MAX_ABOUT) return `what it is for takes ${about.length} characters, and ${MAX_ABOUT} are allowed`;
  return /<\/?[a-z][^>]*>/i.test(about) ? "what it is for cannot contain tags in angle brackets" : null;
}

/** The ready-made ones first, then the owner's. */
export function listSkills(p: Paths): Skill[] {
  const own = isFolder(p.skills) ? readdirSync(p.skills).filter((d) => !d.startsWith(".") && isFolder(join(p.skills, d))).sort() : [];
  return [...(Object.keys(READY_SKILLS) as ReadySkill[]).map(readyMade), ...own.map((id) => readOwn(p, id))];
}

/** Refuses what cannot be used. */
export function requireSkill(p: Paths, id: string): Skill {
  const skill = readSkill(p, id);
  if (!skill) throw new SkillError(`there is no skill "${id}" (skills: ${listSkills(p).map((s) => s.id).join(", ")})`);
  if (skill.problem) throw new SkillError(`the skill "${id}" cannot be used: ${skill.problem}`);
  return skill;
}

/** Why a session cannot use the skills of its team, or nothing. */
export function skillProblems(p: Paths, used: string[]): string[] {
  return used.flatMap((id) => {
    const skill = readSkill(p, id);
    if (!skill) return [`the skill "${id}" is given to an agent, but skills/${id} is gone. Put it back, or take the skill away from the agent`];
    return skill.problem ? [`the skill "${id}" cannot be used: ${skill.problem}`] : [];
  });
}

export interface NewSkill {
  /** In the owner's words, such as "House style". */
  name: string;
  /** When an agent should use it. */
  about: string;
  /** What it says. Can be written later. */
  text?: string;
}

export function createSkill(p: Paths, s: NewSkill): Skill {
  const title = s.name.replace(/\s+/g, " ").trim();
  const id = title.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const name = skillId.safeParse(id);
  if (!name.success) throw new SkillError(id ? name.error.issues[0]!.message : "a skill needs a name with letters");
  if (isReady(id) || existsSync(skillFolder(p, id))) throw new SkillError(`there is already a skill "${id}"`);
  const about = s.about.replace(/\s+/g, " ").trim();
  if (about.length < 10) throw new SkillError("say in a sentence when an agent should use it");
  const odd = aboutProblem(about);
  if (odd) throw new SkillError(odd);
  mkdirSync(skillFolder(p, id), { recursive: true });
  writeFileSync(
    join(skillFolder(p, id), MAIN),
    `---\n${stringify({ name: id, description: about }, { lineWidth: 0 })}---\n\n# ${title}\n\n${s.text?.trim() || "Write here what an agent has to know or do. Put examples, templates and programs into this folder, and say here when to open which one."}\n`,
  );
  return readOwn(p, id);
}
