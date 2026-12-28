import { isExcluded } from "../../../src/anthropic/attachment.ts";
import { gzip, tar, type Packed } from "../pack.ts";
import { readdirSync, readFileSync, statSync, writeFileSync } from "./fs.ts";

/** `node:child_process` in a browser: there are no programs. Packing files is the one thing that is done here instead. */

const missing = (program: string) => Object.assign(new Error(`spawn ${program} ENOENT`), { code: "ENOENT", path: program });

export function execFileSync(program: string, args: string[], _o?: object): string {
  if (program !== "tar") throw missing(program);
  if (args[0] === "--version") return "";
  const [, out, ...rest] = args;
  const excludes: string[] = [];
  let dir = ".";
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--exclude") excludes.push(rest[++i]!);
    else if (rest[i] === "-C") dir = rest[++i]!;
  }
  const files: Packed[] = [];
  const walk = (at: string) => {
    for (const d of readdirSync(`${dir}/${at}`, { withFileTypes: true })) {
      if (isExcluded(d.name, excludes)) continue;
      const path = `${at}/${d.name}`;
      if (d.isDirectory()) walk(path);
      else files.push({ path, data: readFileSync(`${dir}/${path}`), mode: statSync(`${dir}/${path}`)!.mode & 0o777 });
    }
  };
  walk(".");
  writeFileSync(out!, gzip(tar(files)));
  return "";
}

export const spawnSync = (program: string, _args?: string[], _o?: object) => ({ status: null, stdout: "", stderr: "", error: missing(program) });

export function spawn(program: string, _args?: string[], _o?: object) {
  const child = {
    on(event: string, then: (e: Error) => void) {
      if (event === "error") queueMicrotask(() => then(missing(program)));
      return child;
    },
    unref: () => child,
  };
  return child;
}
