import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toFile } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";

/**
 * The experiment harness is the trusted, human-reviewed evaluation code for a
 * project. It is packed into a tarball and attached to every session as a
 * read-only file resource, so each fresh sandbox starts from the same
 * reviewed code without needing GitHub access.
 */

const EXCLUDES = [".venv", "__pycache__", ".pytest_cache", "results", "cache", "data", "*.pyc", ".DS_Store", "*.egg-info"];
// Keep macOS tar from adding AppleDouble (._*) metadata files.
const TAR_ENV = { ...process.env, COPYFILE_DISABLE: "1" };

export interface PackedHarness {
  path: string;
  sha256: string;
  bytes: number;
  cleanup(): void;
}

export function packHarness(harnessDir: string): PackedHarness {
  statSync(harnessDir);
  const work = mkdtempSync(join(tmpdir(), "everloop-harness-"));
  const out = join(work, "harness.tar.gz");
  const args = ["-czf", out, ...EXCLUDES.flatMap((e) => ["--exclude", e]), "-C", harnessDir, "."];
  // Deterministic archives are not portable across tar implementations, so the
  // hash below is of the sorted file contents, not of the archive bytes.
  execFileSync("tar", args, { stdio: ["ignore", "ignore", "pipe"], env: TAR_ENV });
  const bytes = statSync(out).size;
  return { path: out, sha256: contentHash(harnessDir), bytes, cleanup: () => rmSync(work, { recursive: true, force: true }) };
}

/** Hash of the harness source (paths + contents), stable across machines. */
export function contentHash(dir: string): string {
  const listing = execFileSync("tar", ["-cf", "-", ...EXCLUDES.flatMap((e) => ["--exclude", e]), "-C", dir, "."], {
    env: TAR_ENV,
    maxBuffer: 256 * 1024 * 1024,
  });
  // Re-derive a stable hash from file entries: list names and hash each file.
  const names = execFileSync("tar", ["-tf", "-"], { input: listing, maxBuffer: 64 * 1024 * 1024 })
    .toString("utf8")
    .split("\n")
    .filter((n) => n && !n.endsWith("/"))
    .map((n) => n.replace(/^\.\//, ""))
    .sort();
  const h = createHash("sha256");
  for (const name of names) {
    h.update(name + "\0");
    h.update(readFileSync(join(dir, name)));
    h.update("\0");
  }
  return h.digest("hex");
}

export async function uploadHarness(client: Anthropic, packed: PackedHarness): Promise<string> {
  const file = await client.files.upload({ file: await toFile(readFileSync(packed.path), "harness.tar.gz", { type: "application/gzip" }) });
  return file.id;
}
