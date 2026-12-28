import type { AgentSettings } from "../config/schema.ts";

/** Who writes scripts and who makes videos. No Node here, because the browser needs it too. */

/** Also in the ready-made team for videos. */
export const SCRIPT_WRITER = {
  name: "Script Writer",
  job: "Turns an idea into a script that keeps people watching: the opening line, what is said, and a list of shots with their length and what is seen. Decides first whom it is for and what they get out of it. Writes the way people talk, never invents facts, and names the source of every claim.",
  can: ["web", "files"] satisfies AgentSettings["can"] as NonNullable<AgentSettings["can"]>,
};

/** Somebody the owner hired for it. The name says so, because there is no such role. */
export const isWriter = (a: Pick<AgentSettings, "name" | "like" | "can">): boolean => !a.like && /\b(script|screenwrit)/i.test(a.name) && (a.can ?? []).includes("files");

export const writesScripts = (agents: Record<string, AgentSettings>): boolean => Object.values(agents).some(isWriter);

/** Somebody the owner hired to look after the channel. Known by the name, too. */
export const isSocial = (a: { name: string; like?: unknown }): boolean => !a.like && /\b(social|channel|youtube)/i.test(a.name);

/** Whether a team is there for videos: it writes, makes or posts them. */
export const makesVideos = (agents: Record<string, AgentSettings>): boolean => writesScripts(agents) || Object.values(agents).some((a) => isSocial(a) || (!a.like && /\bvideo/i.test(a.name)));

/** Somebody who makes pictures and clips, and so is the first to get a service for them. */
export const makesMedia = (a: Pick<AgentSettings, "name" | "like" | "can">): boolean => !a.like && /\b(generative|artist|animator|illustrator)/i.test(a.name) && (a.can ?? []).includes("programs");
