import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { FILES_EXCLUDES, listFiles } from "./anthropic/attachment.ts";
import type { Role } from "./anthropic/resources.ts";
import { skillId } from "./config/schema.ts";
import type { Paths } from "./paths.ts";

/**
 * Skills: know-how that an agent looks up when a task needs it, such as the
 * playbooks of a design studio with the program that checks a finished page.
 * Rules are always in an agent's mind; of a skill it only knows the name and
 * when to use it, until it opens it.
 *
 * Each is a folder in `skills/` with a SKILL.md. They are the work of others, read
 * and copied here at a fixed version; `catalog.yaml` says whose they are and what
 * they are for. Who has which one is in the file of the floor.
 */

/** Problem with what the owner asked for; the message is meant for them. */
export class SkillError extends Error {}

/** In the order they are shown. */
export const SKILL_GROUPS = {
  design: "Design",
  code: "Code",
  testing: "Testing",
  writing: "Writing and marketing",
  research: "Research",
  other: "Others",
} as const;
export type SkillGroup = keyof typeof SKILL_GROUPS;

const catalogSchema = z.record(
  skillId,
  z
    .object({
      title: z.string(),
      group: z.enum(Object.keys(SKILL_GROUPS) as [SkillGroup, ...SkillGroup[]]),
      /** What it gives an agent, for the owner. */
      what: z.string(),
      by: z.string(),
      /** Where it comes from, at the version that is here. */
      url: z.string().startsWith("https://github.com/"),
      license: z.string(),
    })
    .strict(),
);

export interface Skill {
  /** The name of its folder. */
  id: string;
  title: string;
  group: SkillGroup;
  /** What it gives an agent, in a sentence for the owner. */
  what: string;
  /** When to use it, in its own words. Agents decide by this whether to open it. */
  about: string;
  /** Whose work it is, and where it comes from. Null for a folder that is not in the catalog. */
  source: { by: string; url: string; license: string } | null;
  /** Whether it brings programs, which only some agents can run. */
  programs: boolean;
  /** Only what is uploaded. */
  files: string[];
  /** Why it cannot be used, or null. */
  problem: string | null;
}

/** The limits of the platform. */
const MAX_ABOUT = 1024;
const MAX_BYTES = 30_000_000;

const MAIN = "SKILL.md";
const CATALOG = "catalog.yaml";
const PROGRAMS = /\.(py|js|mjs|cjs|ts|sh|bash|rb|pl)$/;

/** The skills that suit a role best, shown first. Agents with a job in the owner's words mostly write (`own`). */
export const SUITS: Record<Role | "own", SkillGroup | null> = { manager: null, researcher: "research", designer: "design", developer: "code", tester: "testing", own: "writing" };

export function skillFolder(p: Paths, id: string): string {
  return join(p.skills, id);
}

/** What is packed when a skill is uploaded. */
export const contentsOf = (p: Paths, id: string) => ({ dir: skillFolder(p, id), excludes: FILES_EXCLUDES });

const isFolder = (path: string) => existsSync(path) && statSync(path).isDirectory();

function readCatalog(p: Paths): z.infer<typeof catalogSchema> {
  const file = join(p.skills, CATALOG);
  if (!existsSync(file)) return {};
  const r = catalogSchema.safeParse(parse(readFileSync(file, "utf8")) ?? {});
  if (!r.success) throw new SkillError(`${file}: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}

/** Null if there is no such skill. */
export function readSkill(p: Paths, id: string, catalog = readCatalog(p)): Skill | null {
  if (!skillId.safeParse(id).success || !isFolder(skillFolder(p, id))) return null;
  return readFolder(p, id, catalog);
}

function readFolder(p: Paths, id: string, catalog: z.infer<typeof catalogSchema>): Skill {
  const { dir, excludes } = contentsOf(p, id);
  const files = listFiles(dir, excludes);
  const { title, group, what, ...source } = catalog[id] ?? { title: id.charAt(0).toUpperCase() + id.slice(1).replaceAll("-", " "), group: "other" as const, what: "" };
  const skill: Skill = { id, title, group, what, about: "", source: "by" in source ? (source as Skill["source"]) : null, programs: files.some((f) => PROGRAMS.test(f)), files, problem: null };
  const wrong = (problem: string) => ({ ...skill, problem });
  const name = skillId.safeParse(id);
  if (!name.success) return wrong(`its folder has a name that is not allowed: ${name.error.issues[0]!.message}`);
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
  skill.what ||= skill.about;
  if (called !== id) return wrong(`its ${MAIN} calls it "${called}", but its folder "${id}". Both have to be the same`);
  if (skill.about.length > MAX_ABOUT) return wrong(`its description takes ${skill.about.length} characters, and ${MAX_ABOUT} are allowed`);
  if (/<\/?[a-z][^>]*>/i.test(skill.about)) return wrong("its description cannot contain tags in angle brackets");
  const bytes = files.reduce((sum, f) => sum + statSync(join(dir, f)).size, 0);
  return bytes < MAX_BYTES ? skill : wrong(`its files are ${Math.round(bytes / 1_000_000)} MB together, and 30 MB are allowed`);
}

/** By group, and there as in the catalog. */
export function listSkills(p: Paths): Skill[] {
  if (!isFolder(p.skills)) return [];
  const catalog = readCatalog(p);
  const place = (s: Skill) => [Object.keys(SKILL_GROUPS).indexOf(s.group), Object.keys(catalog).indexOf(s.id)] as const;
  return readdirSync(p.skills)
    .filter((d) => !d.startsWith(".") && isFolder(join(p.skills, d)))
    .sort()
    .map((id) => readFolder(p, id, catalog))
    .sort((a, b) => place(a)[0] - place(b)[0] || place(a)[1] - place(b)[1]);
}

/** Refuses what cannot be used. */
export function requireSkill(p: Paths, id: string): Skill {
  const skill = readSkill(p, id);
  if (!skill) throw new SkillError(`there is no skill "${id}" (all of them: everloop skills)`);
  if (skill.problem) throw new SkillError(`the skill "${id}" cannot be used: ${skill.problem}`);
  return skill;
}

/** Why a session cannot use the skills of its team, or nothing. */
export function skillProblems(p: Paths, used: string[]): string[] {
  return used.flatMap((id) => {
    const skill = readSkill(p, id);
    if (!skill) return [`the skill "${id}" is turned on for an agent, but skills/${id} is gone. Put it back, or turn the skill off`];
    return skill.problem ? [`the skill "${id}" cannot be used: ${skill.problem}`] : [];
  });
}
