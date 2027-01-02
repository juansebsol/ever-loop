import type { Ability, AgentSettings, ReadyMade, Work } from "./config/schema.ts";
import { finishesVideos, makesGames, makesMedia, makesVideos } from "./desk/writer.ts";
import type { MediaChoice } from "./media/offers.ts";

/**
 * Everybody who can be added to a floor, and what they start with. Whoever
 * else is needed is described by the owner. No Node here, because the browser
 * needs it too.
 */

export type AgentTypeId = "researcher" | "designer" | "developer" | "tester" | "script-writer" | "generative-artist" | "video-editor" | "game-developer" | "beta-tester";

export interface AgentType {
  id: AgentTypeId;
  name: string;
  /** In a few words, for the list. */
  about: string;
  /** One of the roles with instructions of their own. The others have a job in words, which the owner can change. */
  like?: ReadyMade;
  job?: string;
  can?: Ability[];
  /** Skills that are on from the start. */
  skills?: string[];
  color?: AgentSettings["color"];
  model: AgentSettings["model"];
  effort: AgentSettings["effort"];
}

/** The skill that leads the design of a website, if a designer has it. */
export const TASTE = "design-taste-frontend";

const OPUS = "claude-opus-5-6";
const SONNET = "claude-sonnet-5-6";

export const AGENT_TYPES: AgentType[] = [
  { id: "researcher", name: "Researcher", about: "Reads and finds out what a decision needs", like: "researcher", model: SONNET, effort: "medium" },
  { id: "designer", name: "Designer", about: "Decides how things look, read and feel", like: "designer", skills: [TASTE], model: OPUS, effort: "high" },
  { id: "developer", name: "Developer", about: "Writes and runs the code", like: "developer", model: OPUS, effort: "high" },
  { id: "tester", name: "Tester", about: "Tries out what was made, and finds what is wrong", like: "tester", model: SONNET, effort: "high" },
  {
    id: "script-writer",
    name: "Script Writer",
    about: "Turns an idea into a script with shots",
    job: "Turns an idea into a script that keeps people watching: the opening line, what is said, and a list of shots with their length and what is seen. Decides first whom it is for and what they get out of it. Writes the way people talk. Can make up a story, but never passes off what is made up as a fact.",
    can: ["web", "files"],
    color: "pink",
    model: OPUS,
    effort: "medium",
  },
  {
    id: "generative-artist",
    name: "Generative Artist",
    about: "Makes the clips, pictures, voices and music",
    job: "Makes what is seen and heard: clips, pictures, voices and music, shot by shot and in one style. Without an AI service for clips, animates with code and uses footage and music that may be used commercially, and says so. Never copies the face or voice of a real person. Checks single frames of every shot and notes where everything comes from.",
    can: ["web", "files", "programs"],
    color: "teal",
    model: OPUS,
    effort: "high",
  },
  {
    id: "video-editor",
    name: "Video Editor",
    about: "Cuts the shots into one finished video",
    job: "Cuts the shots into one finished video, with captions, voice, music and a thumbnail. Checks that picture and sound are equally long, that no text is cut off, and that the first seconds give a reason to stay. Sends weak shots back, and says what it could only check on single frames.",
    can: ["files", "programs"],
    color: "indigo",
    model: SONNET,
    effort: "high",
  },
  {
    id: "game-developer",
    name: "Game Developer",
    about: "Builds games in Godot that run in a browser",
    job: "Builds games in Godot that run in a browser: small, finished and good to control. First makes a rough version that can be played from start to end, and puts art and sound in once that plays well. Keeps speeds, times and other numbers of a game in one place, where they are easy to change. Runs the game after every change and repairs every error.",
    can: ["web", "files", "programs"],
    color: "olive",
    model: OPUS,
    effort: "high",
  },
  {
    id: "beta-tester",
    name: "Beta Tester",
    about: "Plays games and finds what breaks",
    job: "Plays every version of a game as somebody who has never seen it, with real keys, clicks and touches. Finds where it breaks, where a player gets stuck and what nobody understands, and says how to make it happen again. Did not build it, and changes nothing. Leaves it to the owner whether it is fun.",
    can: ["files", "programs"],
    color: "slate",
    model: SONNET,
    effort: "high",
  },
];

export const agentType = (id: AgentTypeId): AgentType => AGENT_TYPES.find((t) => t.id === id)!;

/** Whether somebody of a type is on a floor already. Another one works beside them then, under the same name. */
export const sameType = <A extends { name: string }>(t: AgentType, agents: readonly A[]): A | undefined => agents.find((a) => a.name === t.name);

// ---------------------------------------------------------------------------
// What a floor is for

export type TeamKind = "software" | "games" | "research" | "production" | "custom";

/** The ready-made teams, and who comes with each besides the manager. */
export const KINDS: Record<TeamKind, { title: string; about: string; people: AgentTypeId[] }> = {
  software: { title: "Websites", about: "Plans, designs, builds and tests websites, apps and tools", people: ["researcher", "designer", "developer", "tester"] },
  games: { title: "Games", about: "Draws, builds and play-tests small games for the browser", people: ["generative-artist", "game-developer", "beta-tester"] },
  research: { title: "Research", about: "Finds topics worth exploring, and tests ideas with experiments", people: ["researcher", "developer"] },
  production: { title: "Production", about: "Writes, makes and edits videos", people: ["script-writer", "generative-artist", "video-editor"] },
  custom: { title: "Custom", about: "Only your manager. You add who you want", people: [] },
};

type Somebody = Pick<AgentSettings, "name" | "like" | "can">;
type Team = { work: Work; agents: Record<string, Somebody> };

/** A Game Developer beside a Developer is one more on a floor for websites and apps. */
const onlyGames = (f: Team): boolean => makesGames(f) && !Object.values(f.agents).some((a) => a.like === "developer");

/** Nobody chooses it apart from the work and the people, so it is always true. */
export const kindOf = (f: Team): TeamKind => (f.work === "software" && onlyGames(f) ? "games" : f.work !== "anything" ? f.work : makesVideos(f) ? "production" : "custom");

/** What a floor can become. Research works with topics, so it has a floor of its own. With a team for videos, "custom" would change nothing. */
export const canBecome = (f: Team): TeamKind[] => {
  const now = kindOf(f);
  return now === "research" ? [] : (["software", "games", "production", "custom"] as const).filter((k) => k !== now && !(k === "custom" && makesVideos(f)));
};

/** What a designer for websites makes pictures with, once a service is connected: sharp enough for a whole page with its words. */
export const DRAWS: MediaChoice = { pictures: "banana-4k" };

const designsPages = (a: Pick<AgentSettings, "like">, work: Work): boolean => work === "software" && a.like === "designer";

/**
 * What somebody uses a connected service for. A designer for websites has it from the start,
 * because their team draws its ideas first. An empty choice is the owner's no.
 */
export const mediaFor = (a: Pick<AgentSettings, "like" | "media">, work: Work): MediaChoice | undefined => a.media ?? (designsPages(a, work) ? DRAWS : undefined);

/** Whether pictures and clips are what somebody is there for. */
export const suitsMedia = (a: Pick<AgentSettings, "name" | "like" | "can">, work: Work): boolean => makesMedia(a) || designsPages(a, work);

/** Who has it when a service was just connected: as it was decided before, or else whoever it suits. */
export const firstMediaPeople = <P extends { on: boolean; suits: boolean; chosen: boolean }>(all: P[]): P[] => all.filter((x) => (all.some((y) => y.chosen) ? x.on : x.suits));

/** What a team shows before it builds: ideas of a page drawn as pictures, three built first screens, looks for a game, or only its plan. The owner picks one of the first three. */
export type First = "ideas" | "screens" | "looks" | "plan";

/** What a first session that ends there is suggested to cost at most. A built screen costs more than a text or a picture. */
export const FIRST_USD: Record<First, number> = { ideas: 10, screens: 15, looks: 10, plan: 5 };
/** For pictures of four looks, at a service. They can be drawn with code as well. */
export const FIRST_LOOKS_USD = 3;

const isA = (a: Somebody, t: AgentType): boolean => (t.like ? a.like === t.like : !a.like && a.name === t.name);

/** Who leaves and who joins when a floor becomes something else. Whoever the owner described stays, because nobody could bring them back. */
export function changeOfTeam(f: Team, to: TeamKind): { leave: string[]; join: AgentTypeId[] } {
  if (to === "custom") return { leave: [], join: [] };
  const [here, wanted] = [Object.entries(f.agents), KINDS[to].people.map(agentType)];
  return {
    leave: here.filter(([, a]) => AGENT_TYPES.some((t) => isA(a, t)) && !wanted.some((t) => isA(a, t))).map(([id]) => id),
    join: wanted.filter((t) => !here.some(([, a]) => isA(a, t) || a.name.toLowerCase() === t.name.toLowerCase())).map((t) => t.id),
  };
}

/** What the people on a floor would suit better, if the owner hired and let them go one by one until its work did not fit any more. */
export function outgrown(f: Team): "software" | "games" | "production" | null {
  const has = (...ids: AgentTypeId[]) => Object.values(f.agents).some((a) => ids.some((id) => isA(a, agentType(id))));
  const videos = Object.values(f.agents).some(finishesVideos);
  if (f.work === "anything" && !videos && has("developer") && has("designer", "tester")) return "software";
  if (f.work === "anything" && !videos && onlyGames(f)) return "games";
  return f.work === "software" && videos && !has("developer") && !makesGames(f) ? "production" : null;
}
