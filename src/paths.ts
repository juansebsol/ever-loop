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

export interface Paths {
  root: string;
  /** Shared settings merged under every topic. */
  lab: string;
  topics: string;
  prompts: string;
  /** Local, git-ignored state: resource IDs, ledgers, local memory mirrors. */
  state: string;
}

export function paths(root: string = findRoot()): Paths {
  return {
    root,
    lab: join(root, "lab.yaml"),
    topics: join(root, "topics"),
    prompts: join(root, "prompts"),
    state: join(root, ".everloop"),
  };
}

export function projectDir(p: Paths, name: string): string {
  return join(p.topics, name);
}

export function projectStateDir(p: Paths, name: string): string {
  return join(p.state, "topics", name);
}
