import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * Locate the EverLoop workspace root: the nearest ancestor directory that
 * contains a `topics/` folder and a package.json, or EVERLOOP_HOME.
 */
export function findRoot(start: string = process.cwd()): string {
  if (process.env.EVERLOOP_HOME) return resolve(process.env.EVERLOOP_HOME);
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, "topics")) && existsSync(join(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

export const CONFIG_FILE = "everloop.yaml";

export interface Paths {
  root: string;
  /** Shared settings merged under every topic. */
  lab: string;
  topics: string;
  /** What the owner wants built. Git-ignored, because client work does not belong in this repository. */
  builds: string;
  /** The teams: one file per floor. */
  floors: string;
  prompts: string;
  /** The owner's own rules for each role. */
  rules: string;
  /** What agents can look up: one folder per skill, and whose they are. */
  skills: string;
  /** Local, git-ignored state: resource IDs, ledgers, local memory mirrors. */
  state: string;
}

export function paths(root: string = findRoot()): Paths {
  return {
    root,
    lab: join(root, "lab.yaml"),
    topics: join(root, "topics"),
    builds: join(root, "builds"),
    floors: join(root, "floors"),
    prompts: join(root, "prompts"),
    rules: join(root, "rules"),
    skills: join(root, "skills"),
    state: join(root, ".everloop"),
  };
}

/** A build has its settings in `builds/<name>/`, a topic in `topics/<name>/`. Names are unique across both. */
export function isBuild(p: Paths, name: string): boolean {
  return existsSync(join(p.builds, name, CONFIG_FILE));
}

export function projectDir(p: Paths, name: string): string {
  return join(isBuild(p, name) ? p.builds : p.topics, name);
}

export function projectStateDir(p: Paths, name: string): string {
  return join(p.state, "topics", name);
}
