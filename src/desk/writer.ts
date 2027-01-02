import type { AgentSettings } from "../config/schema.ts";

/** Who writes scripts, who makes and posts videos, and who makes games. No Node here, because the browser needs it too. */

/** Somebody the owner hired for it. The name says so, because there is no such role. */
export const isWriter = (a: Pick<AgentSettings, "name" | "like" | "can">): boolean => !a.like && /\b(script|screenwrit)/i.test(a.name) && (a.can ?? []).includes("files");

export const writesScripts = (agents: Record<string, Pick<AgentSettings, "name" | "like" | "can">>): boolean => Object.values(agents).some(isWriter);

/** Looks after the channel, if the owner hired somebody for it. Known by the name, too. */
const runsChannel = (a: Pick<AgentSettings, "name" | "like">): boolean => !a.like && /\b(studio manager|social|channel|youtube)/i.test(a.name);

/** Somebody whose work ends in a video that can be posted. */
export const finishesVideos = (a: Pick<AgentSettings, "name" | "like">): boolean => runsChannel(a) || (!a.like && /\bvideo/i.test(a.name));

/** Somebody who cuts them, and so can also measure them. */
export const cutsVideos = (a: Pick<AgentSettings, "name" | "like" | "can">): boolean => !a.like && /\bvideo/i.test(a.name) && (a.can ?? []).includes("programs");

/** Whether a team is there for videos: it writes, makes or posts them. */
export const makesVideos = (team: { agents: Record<string, Pick<AgentSettings, "name" | "like" | "can">> }): boolean =>
  writesScripts(team.agents) || Object.values(team.agents).some(finishesVideos);

/** Somebody who makes pictures and clips, and so is the first to get a service for them. */
export const makesMedia = (a: Pick<AgentSettings, "name" | "like" | "can">): boolean => !a.like && /\b(generative|artist|animator|illustrator)/i.test(a.name) && (a.can ?? []).includes("programs");

type Known = Pick<AgentSettings, "name" | "like" | "can">;
const TESTS = /\b(beta|play|game)[- ]?test/i;

/** Somebody who builds games. */
export const buildsGames = (a: Known): boolean => !a.like && /\bgame/i.test(a.name) && !TESTS.test(a.name) && (a.can ?? []).includes("programs");

/** Somebody who plays them to find what is wrong. */
export const testsGames = (a: Known): boolean => !a.like && TESTS.test(a.name) && (a.can ?? []).includes("programs");

export const makesGames = (team: { agents: Record<string, Known> }): boolean => Object.values(team.agents).some(buildsGames);
