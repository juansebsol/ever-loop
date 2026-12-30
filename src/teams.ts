import { stringify } from "yaml";
import { stableStringify } from "./anthropic/resources.ts";
import { parseProjectConfig, type LoadedProject } from "./config/load.ts";
import type { ProjectConfig } from "./config/schema.ts";
import type { Floor } from "./floors.ts";
import type { Paths } from "./paths.ts";
import { readFloorTeam, readState, type TeamState } from "./state.ts";

/**
 * Who does the work. The people on a floor are one team, and do every job that
 * the floor gets: their instructions say how they work, and the notes of a job say
 * what it is about. Research is different. Its topics need different
 * instructions, tools and limits, so every topic has a team of its own.
 */

/** What a floor's team is made from. Nothing in it is about one job. */
export function floorTeam(p: Paths, floor: Floor): ProjectConfig {
  const text = stringify({
    name: floor.id,
    mode: "build",
    floor: floor.id,
    title: floor.name,
    objective: "Every job of this floor. The notes of a job say what it is about.",
    build: { folder: "." },
    environment: { networking: "unrestricted" },
  });
  const { config } = parseProjectConfig(p, text, `the team of ${floor.name}`);
  config.whole_floor = true;
  return config;
}

/** The settings that make a team what it is. */
const teamSettings = ({ team, agent, environment, approvals, compute }: ProjectConfig) => stableStringify({ team, agent, environment, approvals, compute });

/**
 * The settings from which the team of a topic or job is made. A job with other
 * people, tools or limits for the sandbox in its own file cannot share the
 * floor's team, and gets one of its own.
 */
export function teamOf(p: Paths, project: LoadedProject): ProjectConfig {
  if (project.config.mode !== "build") return project.config;
  const shared = floorTeam(p, project.floor);
  return teamSettings(shared) === teamSettings(project.config) ? shared : project.config;
}

/** That team in the owner's account, as far as it is there. */
export function readTeam(p: Paths, project: LoadedProject, c: ProjectConfig = teamOf(p, project)): TeamState {
  return c.whole_floor ? readFloorTeam(p, c.floor) : readState(p, c.name);
}
