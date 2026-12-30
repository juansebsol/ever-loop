import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { mergeAll } from "../src/config/load.ts";
import { projectConfigSchema, type ProjectConfig } from "../src/config/schema.ts";
import { addFloor, readFloor, starterFloor } from "../src/floors.ts";
import { paths } from "../src/paths.ts";
import { TASTE } from "../src/people.ts";

export const ROOT = join(import.meta.dirname, "..");

export function tempDir(prefix = "everloop-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** The limits tests assume, whatever a new building starts with. */
const TEST_BUDGET = { session_usd: 10, daily_usd: 10, monthly_usd: 250 };
const TEST_SCHEDULE = { timezone: "America/Los_Angeles", cron: "0 6 * * 1-5" };

/** Where work goes that names no floor, as it starts. */
export const starter = (id: string) => readFloor(paths(tempDir()), id);

/** The research topic the repository shows as an example. */
export const EXAMPLE = join(ROOT, "examples/topics/video-upscaling");

/** EverLoop as somebody gets it who starts with it. */
export function newWorkspace(): string {
  const root = tempDir();
  for (const item of ["prompts", "package.json", "research/exploration", "tools", "defaults"]) cpSync(join(ROOT, item), join(root, item), { recursive: true });
  // A designer starts with it. The real one is large, and its text does not matter here.
  writeSkill(root, TASTE, "Design websites");
  return root;
}

/** A workspace that is used already: the shared settings, two floors, and a topic for research and for exploring. */
export function copyWorkspace(opts: { harness?: boolean } = {}): string {
  const root = newWorkspace();
  const p = paths(root);
  cpSync(EXAMPLE, join(p.topics, "video-upscaling"), { recursive: true });
  let lab = readFileSync(join(p.defaults, "lab.yaml"), "utf8");
  lab = lab.replace(/^  timezone: \S+/m, `  timezone: ${TEST_SCHEDULE.timezone}`).replace(/^  cron: .*$/m, `  cron: "${TEST_SCHEDULE.cron}"`);
  for (const [key, usd] of Object.entries(TEST_BUDGET)) lab = lab.replace(new RegExp(`^  ${key}: [\\d.]+`, "m"), `  ${key}: ${usd}`);
  writeFileSync(p.lab, lab);
  addFloor(p, "Websites", "software");
  addFloor(p, "Research", "research");
  if (opts.harness === false) {
    // Nothing needs packing then.
    const topic = join(p.topics, "video-upscaling/everloop.yaml");
    writeFileSync(topic, readFileSync(topic, "utf8").replace(/^harness:\n(  .*\n)+/m, ""));
  }
  return root;
}

/** A skill of your own, with other files if there are any. Returns its folder. */
export function writeSkill(root: string, id: string, about: string, files: Record<string, string> = {}): string {
  const dir = join(root, "skills", id);
  for (const [file, text] of Object.entries({ "SKILL.md": `---\nname: ${id}\ndescription: ${JSON.stringify(about)}\n---\n\nShort sentences.\n`, ...files })) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

/** A real topic merged with its starter floor and lab.yaml, optionally modified. */
export function projectConfig(patch: (raw: Record<string, any>) => void = () => {}, topic = "video-upscaling"): ProjectConfig {
  const read = (file: string) => parse(readFileSync(join(ROOT, file), "utf8"));
  const own = read(`${topic === "exploration" ? "defaults" : "examples"}/topics/${topic}/everloop.yaml`);
  const raw = structuredClone(mergeAll(read("defaults/lab.yaml"), starter(starterFloor(own.mode)), own)) as Record<string, any>;
  Object.assign(raw.budget, TEST_BUDGET);
  Object.assign(raw.schedule, TEST_SCHEDULE);
  patch(raw);
  return projectConfigSchema.parse(raw);
}
