import type { Ability, AgentSettings, ReadyMade, Work } from "./config/schema.ts";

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
  /** Leads the floor in place of its manager, and keeps the model, the thinking level and the skills of that one. */
  leads?: true;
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
    about: "Leads the floor in place of the Manager, for videos",
    leads: true,
    model: OPUS,
    effort: "high",
  },
];

export const agentType = (id: AgentTypeId): AgentType => AGENT_TYPES.find((t) => t.id === id)!;

/** Whether somebody of a type is on a floor already. Another one works beside them then, under the same name. */
export const sameType = <A extends { name: string }>(t: AgentType, agents: readonly A[]): A | undefined => agents.find((a) => a.name === t.name);

/** Whom a floor can still get. It has one who leads, and on a floor for research that is always a Manager. */
export const typesFor = (floor: { managerName: string; work: Work }): AgentType[] => AGENT_TYPES.filter((t) => !t.leads || (floor.managerName !== t.name && floor.work !== "research"));
