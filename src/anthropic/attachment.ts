import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toFile } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import type { Paths } from "../paths.ts";
import { readToolUploads, writeToolUploads } from "../state.ts";

/**
 * A folder attached to every session as a read-only tarball, so that each fresh
 * sandbox starts from the same files without needing GitHub access. For a topic
 * it is the experiment harness: trusted, human-reviewed evaluation code. For a
 * build it is what the owner put into `builds/<name>/files/`.
 */
export interface Attachment {
  kind: "harness" | "files";
  dir: string;
  /** File and folder names that are never packed. `*` stands for any text. */
  excludes: readonly string[];
}

const HARNESS_EXCLUDES = [".venv", "__pycache__", ".pytest_cache", "results", "cache", "data", "*.pyc", ".DS_Store", "*.egg-info"];
/** Bulk that can be made again, and files that usually hold secrets. */
export const FILES_EXCLUDES = [".DS_Store", ".git", "node_modules", ".venv", "__pycache__", ".env", ".env.*", "*.pem", "*.key"];

export const FILES_DIR = "files";

// Keep macOS tar from adding AppleDouble (._*) metadata files.
const TAR_ENV = { ...process.env, COPYFILE_DISABLE: "1" };

/** The folder this topic or build attaches to its sessions, if any. */
export function attachmentOf(paths: Paths, project: LoadedProject): Attachment | null {
  const c = project.config;
  if (c.mode === "build") {
    const files: Attachment = { kind: "files", dir: join(project.dir, FILES_DIR), excludes: FILES_EXCLUDES };
    return existsSync(files.dir) && listFiles(files.dir, files.excludes).length ? files : null;
  }
  return c.harness ? { kind: "harness", dir: join(paths.root, c.harness.path), excludes: HARNESS_EXCLUDES } : null;
}

export function isExcluded(name: string, excludes: readonly string[]): boolean {
  return excludes.some((e) => (e.includes("*") ? new RegExp(`^${e.split("*").map((part) => part.replace(/[.\\+?^${}()|[\]]/g, "\\$&")).join(".*")}$`).test(name) : e === name));
}

/** Files under a folder, relative to it, without the excluded ones and without links. */
export function listFiles(dir: string, excludes: readonly string[]): string[] {
  const found: string[] = [];
  const walk = (folder: string) => {
    for (const d of readdirSync(join(dir, folder), { withFileTypes: true })) {
      if (isExcluded(d.name, excludes)) continue;
      const path = folder ? `${folder}/${d.name}` : d.name;
      if (d.isDirectory()) walk(path);
      else if (d.isFile()) found.push(path);
    }
  };
  walk("");
  return found.sort();
}

export interface Packed {
  path: string;
  bytes: number;
  cleanup(): void;
}

export function pack(a: Attachment): Packed {
  const work = mkdtempSync(join(tmpdir(), "everloop-attachment-"));
  const out = join(work, `${a.kind}.tar.gz`);
  const args = ["-czf", out, ...a.excludes.flatMap((e) => ["--exclude", e]), "-C", a.dir, "."];
  execFileSync("tar", args, { stdio: ["ignore", "ignore", "pipe"], env: TAR_ENV });
  return { path: out, bytes: statSync(out).size, cleanup: () => rmSync(work, { recursive: true, force: true }) };
}

/** Hash of the paths and contents. Of the archive it would differ between tar implementations. */
export function contentHash(a: Pick<Attachment, "dir" | "excludes">): string {
  const h = createHash("sha256");
  for (const name of listFiles(a.dir, a.excludes)) {
    h.update(name + "\0");
    h.update(readFileSync(join(a.dir, name)));
    h.update("\0");
  }
  return h.digest("hex");
}

/** A program of `tools/` as a file in the owner's account, sent again only when it changed. */
export async function uploadTool(client: Anthropic, paths: Paths, name: string): Promise<string> {
  const text = readFileSync(join(paths.root, "tools", name));
  const sha256 = createHash("sha256").update(text).digest("hex");
  const known = readToolUploads(paths)[name];
  if (known?.sha256 === sha256) return known.file_id;
  const file = await client.files.upload({ file: await toFile(text, name, { type: "text/x-python" }) });
  writeToolUploads(paths, { ...readToolUploads(paths), [name]: { file_id: file.id, sha256 } });
  return file.id;
}

export async function upload(client: Anthropic, a: Attachment, packed: Packed): Promise<string> {
  const file = await client.files.upload({ file: await toFile(readFileSync(packed.path), `${a.kind}.tar.gz`, { type: "application/gzip" }) });
  return file.id;
}
