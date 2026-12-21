import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { projectConfigSchema, type ProjectConfig } from "../src/config/schema.ts";

export const ROOT = join(import.meta.dirname, "..");

export function tempDir(prefix = "everloop-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** The real video-upscaling config, optionally modified. */
export function projectConfig(patch: (raw: Record<string, any>) => void = () => {}): ProjectConfig {
  const raw = parse(readFileSync(join(ROOT, "projects", "video-upscaling", "everloop.yaml"), "utf8"));
  patch(raw);
  return projectConfigSchema.parse(raw);
}
