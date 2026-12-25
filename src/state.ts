import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { projectStateDir, type Paths } from "./paths.ts";

/**
 * Local record of the Anthropic resources EverLoop created for a topic.
 * Resource IDs are not secrets, but they are account-specific, so this file
 * lives under the git-ignored `.everloop/` directory.
 */
export const projectStateSchema = z
  .object({
    version: z.literal(1).default(1),
    environment_id: z.string().optional(),
    /** The manager: sessions start with this agent. */
    agent_id: z.string().optional(),
    agent_version: z.number().int().optional(),
    /** The agents the manager can call on, by their id in the floor's file. Somebody who left stays here, and is used again if they come back. */
    team: z.record(z.string(), z.object({ id: z.string(), version: z.number().int() })).default({}),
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
    /** The schedule as last applied to the deployment. Absent for a manual-only deployment. */
    schedule: z.object({ cron: z.string(), timezone: z.string(), session_usd: z.number() }).optional(),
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

const uploadsSchema = z.record(z.string(), z.object({ skill_id: z.string(), version: z.string(), sha256: z.string(), uploaded_at: z.string() }));

/** The skills in the owner's account, by their folder in `skills/`. All topics share them. */
export type SkillUploads = z.infer<typeof uploadsSchema>;

const uploadsPath = (p: Paths) => join(p.state, "skills.json");

export function readSkillUploads(p: Paths): SkillUploads {
  return existsSync(uploadsPath(p)) ? uploadsSchema.parse(JSON.parse(readFileSync(uploadsPath(p), "utf8"))) : {};
}

export function writeSkillUploads(p: Paths, uploads: SkillUploads): void {
  mkdirSync(p.state, { recursive: true });
  const tmp = `${uploadsPath(p)}.tmp`;
  writeFileSync(tmp, JSON.stringify(uploads, null, 2) + "\n");
  renameSync(tmp, uploadsPath(p));
}

/** State of every topic that has any, including topics whose folder was removed. */
export function readAllStates(p: Paths): Array<{ topic: string; state: ProjectState }> {
  const dir = join(p.state, "topics");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(statePath(p, d.name)))
    .map((d) => ({ topic: d.name, state: readState(p, d.name) }));
}
