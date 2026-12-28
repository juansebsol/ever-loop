import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { mergeAll } from "../src/config/load.ts";
import { projectConfigSchema, type ProjectConfig } from "../src/config/schema.ts";
import { readFloor, starterFloor } from "../src/floors.ts";
import { paths } from "../src/paths.ts";

export const ROOT = join(import.meta.dirname, "..");

export function tempDir(prefix = "everloop-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** The limits tests assume, whatever the owner has set in lab.yaml. */
const TEST_BUDGET = { session_usd: 10, daily_usd: 10, monthly_usd: 250 };

/** The starter floors: a folder without `floors/` has them, whatever the owner made of their own. */
export const starter = (id: string) => readFloor(paths(tempDir()), id);

/** A copy of the workspace that does not depend on the owner's limits, floors or results repository. */
export function copyWorkspace(opts: { harness?: boolean } = {}): string {
  const root = tempDir();
  for (const item of ["lab.yaml", "topics", "prompts", "package.json", "research/exploration", "tools"]) cpSync(join(ROOT, item), join(root, item), { recursive: true });
  let lab = readFileSync(join(root, "lab.yaml"), "utf8").replace(/^results_repository:\n(  .*\n)+/m, "");
  for (const [key, usd] of Object.entries(TEST_BUDGET)) lab = lab.replace(new RegExp(`^  ${key}: [\\d.]+`, "m"), `  ${key}: ${usd}`);
  writeFileSync(join(root, "lab.yaml"), lab);
  if (opts.harness === false) {
    // Nothing needs packing then.
    const topic = join(root, "topics/video-upscaling/everloop.yaml");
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
  const own = read(`topics/${topic}/everloop.yaml`);
  const raw = structuredClone(mergeAll(read("lab.yaml"), starter(starterFloor(own.mode)), own)) as Record<string, any>;
  delete raw.results_repository; // tests that need one set their own
  Object.assign(raw.budget, TEST_BUDGET);
  patch(raw);
  return projectConfigSchema.parse(raw);
}
