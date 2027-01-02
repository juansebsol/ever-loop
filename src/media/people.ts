import { runsPrograms } from "../anthropic/resources.ts";
import { makesVideos } from "../desk/writer.ts";
import { changeAgent, listFloors, readFloor, usualFor, type Floor } from "../floors.ts";
import type { Paths } from "../paths.ts";
import { kindOf, mediaFor, suitsMedia } from "../people.ts";
import { voicesOn } from "./connection.ts";

/** Who makes clips, pictures and music with a service. Each agent has its own choice, in the file of its floor. */

export interface MediaPerson {
  floor: string;
  floorName: string;
  agent: string;
  name: string;
  on: boolean;
  /** Making pictures is what they are there for. */
  suits: boolean;
  /** It was decided for this one. Nobody decides it for a designer, who has it from the start. */
  chosen: boolean;
}

/** Everybody who could: they run programs, and their floor takes jobs. Research has no use for it. */
export const mediaPeople = (p: Paths): MediaPerson[] =>
  listFloors(p)
    .filter((f) => f.work !== "research")
    .flatMap((f) => Object.entries(f.agents).filter(([, a]) => runsPrograms(a)).map(([agent, a]) => ({ floor: f.id, floorName: f.name, agent, name: a.name, on: Object.values(mediaFor(a, f.work) ?? {}).some(Boolean), suits: suitsMedia(a, f.work), chosen: a.media !== undefined })));

/** Whether a new job on this floor is asked who speaks: it makes videos, and somebody has a service for them. */
export const asksWhoSpeaks = (p: Paths, f: Pick<Floor, "manager" | "agents" | "work">): boolean =>
  f.work !== "research" && makesVideos(f) && Object.values(f.agents).some((a) => runsPrograms(a) && Object.values(a.media ?? {}).some(Boolean)) && voicesOn(p).length > 0;

export type MediaPersonId = Pick<MediaPerson, "floor" | "agent">;

/** These and nobody else. Whoever had it already keeps the models that were chosen. */
export function chooseMediaPeople(p: Paths, chosen: MediaPersonId[]): void {
  for (const x of mediaPeople(p)) {
    const on = chosen.some((c) => c.floor === x.floor && c.agent === x.agent);
    if (on === x.on) continue;
    const floor = readFloor(p, x.floor);
    changeAgent(p, x.floor, x.agent, { media: on ? { ...(mediaFor({ like: floor.agents[x.agent]!.like }, floor.work) ?? usualFor(kindOf(floor))) } : {} });
  }
}
