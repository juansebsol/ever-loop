/**
 * Every account that can be connected, in the order of the page "Accounts".
 * The office and the live screen say the same about each. There is nothing of
 * Node here, because the browser reads it too.
 */

/** What an account is for. Those for one kind of team have the name of that team in `TEAMS`. */
export const ACCOUNT_GROUPS = {
  everybody: "For every team",
  software: "For websites",
  production: "For videos",
  research: "For experiments",
} as const;
export type AccountGroup = keyof typeof ACCOUNT_GROUPS;

export const CONNECTIONS = {
  anthropic: { title: "Anthropic", for: "Runs your team", group: "everybody" },
  github: { title: "GitHub", for: "Keeps what your team makes", group: "everybody" },
  vercel: { title: "Vercel", for: "Shows you websites before they are finished", group: "software" },
  "ai-studio": { title: "Google AI Studio", for: "Makes pictures for websites, clips and music", group: "production" },
  elevenlabs: { title: "ElevenLabs", for: "Natural voices for calls and videos", group: "production" },
  youtube: { title: "YouTube", for: "Posts your videos, after your yes", group: "production" },
  colab: { title: "Google Colab", for: "Fast graphics cards for experiments", group: "research" },
} as const satisfies Record<string, { title: string; for: string; group: AccountGroup }>;

export type ConnectionId = keyof typeof CONNECTIONS;
export const CONNECTION_IDS = Object.keys(CONNECTIONS) as ConnectionId[];

export const connectionsFor = (group: AccountGroup): ConnectionId[] => CONNECTION_IDS.filter((id) => CONNECTIONS[id].group === group);
