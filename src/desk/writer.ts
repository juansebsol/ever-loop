import type { AgentSettings } from "../config/schema.ts";

/** Who writes scripts, and who makes and posts videos. No Node here, because the browser needs it too. */

/** Somebody the owner hired for it. The name says so, because there is no such role. */
export const isWriter = (a: Pick<AgentSettings, "name" | "like" | "can">): boolean => !a.like && /\b(script|screenwrit)/i.test(a.name) && (a.can ?? []).includes("files");

export const writesScripts = (agents: Record<string, AgentSettings>): boolean => Object.values(agents).some(isWriter);

/** Looks after the channel: the Studio Manager, as an agent or as the one who runs the floor. Known by the name, too. */
export const runsChannel = (a: { name?: string; like?: unknown }): boolean => !a.like && /\b(studio manager|social|channel|youtube)/i.test(a.name ?? "");

/** Whether a team is there for videos: it writes, makes or posts them. */
export const makesVideos = (team: { manager: { name?: string }; agents: Record<string, AgentSettings> }): boolean =>
  runsChannel(team.manager) || writesScripts(team.agents) || Object.values(team.agents).some((a) => runsChannel(a) || (!a.like && /\bvideo/i.test(a.name)));

/** Somebody who makes pictures and clips, and so is the first to get a service for them. */
export const makesMedia = (a: Pick<AgentSettings, "name" | "like" | "can">): boolean => !a.like && /\b(generative|artist|animator|illustrator)/i.test(a.name) && (a.can ?? []).includes("programs");
