import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { projectStateDir, type Paths } from "./paths.ts";

/**
 * Local record of the Anthropic resources EverLoop created for a project.
 * Resource IDs are not secrets, but they are account-specific, so this file
 * lives under the git-ignored `.everloop/` directory.
 */
export const projectStateSchema = z
  .object({
    version: z.literal(1).default(1),
    environment_id: z.string().optional(),
    agent_id: z.string().optional(),
    agent_version: z.number().int().optional(),
    memory_store_id: z.string().optional(),
    harness: z
      .object({
        file_id: z.string(),
        sha256: z.string(),
        bytes: z.number().int(),
        uploaded_at: z.string(),
      })
      .optional(),
    deployment_id: z.string().optional(),
    /** Local pause flag: blocks `everloop run` and is mirrored to the deployment. */
    paused: z.boolean().default(false),
    /** Fingerprints of the configuration last pushed to each resource, to detect drift. */
    pushed: z.record(z.string(), z.string()).default({}),
    updated_at: z.string().optional(),
  })
  .passthrough();

export type ProjectState = z.infer<typeof projectStateSchema>;

export function statePath(p: Paths, project: string): string {
  return join(projectStateDir(p, project), "state.json");
}

export function readState(p: Paths, project: string): ProjectState {
  const file = statePath(p, project);
  if (!existsSync(file)) return projectStateSchema.parse({});
  return projectStateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function writeState(p: Paths, project: string, state: ProjectState): void {
  const dir = projectStateDir(p, project);
  mkdirSync(dir, { recursive: true });
  const file = statePath(p, project);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...state, updated_at: new Date().toISOString() }, null, 2) + "\n");
  renameSync(tmp, file);
}

export function updateState(p: Paths, project: string, patch: Partial<ProjectState>): ProjectState {
  const next = { ...readState(p, project), ...patch };
  writeState(p, project, next);
  return next;
}
