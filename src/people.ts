import type { Ability, AgentSettings, ReadyMade } from "./config/schema.ts";

/**
 * Everybody who can be added to a floor, and what they start with. Whoever
 * else is needed is described by the owner. No Node here, because the browser
 * needs it too.
 */

export type AgentTypeId = "researcher" | "designer" | "developer" | "tester" | "script-writer" | "generative-artist" | "video-editor" | "studio-manager";

export interface AgentType {
  id: AgentTypeId;
  name: string;
  /** In a few words, for the list. */
  about: string;
  /** One of the roles with instructions of their own. The others have a job in words, which the owner can change. */
  like?: ReadyMade;
  job?: string;
  can?: Ability[];
  color?: AgentSettings["color"];
  model: AgentSettings["model"];
  effort: AgentSettings["effort"];
}

const OPUS = "claude-opus-5-6";
const SONNET = "claude-sonnet-5-6";

export const STUDIO_MANAGER = "Studio Manager";

export const AGENT_TYPES: AgentType[] = [
  { id: "researcher", name: "Researcher", about: "Reads and finds out what a decision needs", like: "researcher", model: SONNET, effort: "medium" },
  { id: "designer", name: "Designer", about: "Decides how things look, read and feel", like: "designer", model: OPUS, effort: "high" },
  { id: "developer", name: "Developer", about: "Writes and runs the code", like: "developer", model: OPUS, effort: "high" },
  { id: "tester", name: "Tester", about: "Tries out what was made, and finds what is wrong", like: "tester", model: SONNET, effort: "high" },
  {
    id: "script-writer",
    name: "Script Writer",
    about: "Turns an idea into a script with shots",
    job: "Turns an idea into a script that keeps people watching: the opening line, what is said, and a list of shots with their length and what is seen. Decides first whom it is for and what they get out of it. Writes the way people talk, never invents facts, and names the source of every claim.",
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
    id: "studio-manager",
    name: STUDIO_MANAGER,
    about: "Looks after the channel and hands in the videos",
    job: "Looks after the YouTube channel. Writes a title that says what the video shows, a short description, and a note for the owner. Checks every video before handing it in: nothing is cut off, picture and sound fit together, and the license of music, clips and voices allows it. Sends back what looks mass-produced or promises what it does not show.",
    can: ["web", "files", "programs"],
    color: "olive",
    model: SONNET,
    effort: "medium",
  },
];

export const agentType = (id: AgentTypeId): AgentType => AGENT_TYPES.find((t) => t.id === id)!;

/** Whether somebody of a type is on a floor already. Another one works beside them then, under the same name. */
export const sameType = <A extends { name: string }>(t: AgentType, agents: readonly A[]): A | undefined => agents.find((a) => a.name === t.name);

/** Whom a floor can still get: a floor has one Studio Manager, also when that is the one who runs it. */
export const typesFor = (floor: { managerName: string; agents: ReadonlyArray<{ name: string }> }): AgentType[] =>
  AGENT_TYPES.filter((t) => t.id !== "studio-manager" || (floor.managerName !== STUDIO_MANAGER && !floor.agents.some((a) => a.name === STUDIO_MANAGER)));
