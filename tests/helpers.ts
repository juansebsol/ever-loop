import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { mergeConfig } from "../src/config/load.ts";
import { projectConfigSchema, type ProjectConfig } from "../src/config/schema.ts";

export const ROOT = join(import.meta.dirname, "..");

export function tempDir(prefix = "everloop-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** A real topic merged with lab.yaml, optionally modified. */
export function projectConfig(patch: (raw: Record<string, any>) => void = () => {}, topic = "video-upscaling"): ProjectConfig {
  const read = (file: string) => parse(readFileSync(join(ROOT, file), "utf8"));
  const raw = structuredClone(mergeConfig(read("lab.yaml"), read(`topics/${topic}/everloop.yaml`))) as Record<string, any>;
  delete raw.results_repository; // tests that need one set their own
  patch(raw);
  return projectConfigSchema.parse(raw);
}
