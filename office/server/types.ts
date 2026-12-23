/** What the server tells the browser. The browser only imports the types of this file. */

export type Role = "manager" | "researcher" | "designer" | "developer" | "tester";
export type Mode = "research" | "explore" | "build";

export interface Person {
  /** "Manager", "Developer", "Developer 2": the name used in the feed. */
  name: string;
  role: Role;
  joinedAt: string;
  state: "working" | "waiting" | "done" | "stopped";
  seconds: number | null;
  costUsd: number | null;
}

/** One message or one step of the team. */
export interface FeedItem {
  /** Order of arrival. Steps of team members can arrive later than they happened. */
  seq: number;
  id: string;
  at: string;
  who: string;
  to?: string;
  text: string;
  /** A single step, such as reading a file. */
  step?: boolean;
  /** Messages worth reading have one. */
  headline?: string;
}

export interface SessionInfo {
  id: string;
  topic: string;
  title: string;
  mode: Mode;
  running: boolean;
  createdAt: string;
  workedMs: number;
  costUsd: number | null;
  capUsd: number | null;
  /** How long the money lasts at the average pace; null when that is not known. */
  lastsMs: number | null;
  /** How it ended, in words. Empty while it runs. */
  ending: string;
  url: string;
  people: Person[];
}

export interface Money {
  todayUsd: number;
  dailyUsd: number;
  monthUsd: number;
  monthlyUsd: number;
  /** What new sessions may still use, with room for automatic ones. */
  leftTodayUsd: number;
  leftMonthUsd: number;
  /** The most one session may be allowed. */
  sessionUsd: number;
}

export interface OfficeState {
  timeZone: string;
  /** The research topic. It stays the same while a build or exploring runs beside it. */
  topic: { name: string; title: string; paused: boolean } | null;
  /** Null until there is a first session. */
  session: SessionInfo | null;
  /** New since the last request, or everything when the session is another one. */
  feed: FeedItem[];
  /** The team as it would be, for an office without a session. */
  team: Array<{ role: Role; name: string }>;
  money: Money | null;
  /** Something the owner should know or do. */
  attention: string | null;
  /** Builds whose plan waits for an answer. */
  waiting: string[];
  canContinue: boolean;
  /** Whether a results repository is connected. */
  publishes: boolean;
  /** Why the numbers may be old, such as no connection. */
  problem: string | null;
}

/** A finished session to watch again. */
export interface Story {
  session: SessionInfo;
  feed: FeedItem[];
}

export interface SessionRow {
  id: string;
  topic: string;
  createdAt: string;
  running: boolean;
  costUsd: number | null;
  summary: string | null;
  canContinue: boolean;
}

export interface Page {
  title: string;
  /** Markdown, or plain text whose columns line up. */
  kind: "markdown" | "text";
  text: string;
}

export interface IdeaRow {
  id: string;
  title: string;
  score: number;
  facts: string;
  sections: Array<[string, string]>;
  sources: Array<{ title: string; url: string }>;
  mark: { verdict: "more" | "no"; note?: string } | null;
}

export interface BuildRow {
  name: string;
  title: string;
  state: string;
  problem?: string;
}

export interface BuildInfo {
  name: string;
  title: string;
  facts: string;
  sections: Array<[string, string]>;
  plan: string | null;
  /** The team stopped after the plan and needs a yes. */
  needsApproval: boolean;
  running: boolean;
  lastSession: string | null;
}

/** What has to be true before a session can start. */
export interface Ready {
  team: "setup" | "update" | null;
  running: boolean;
  /** Why results cannot be published, or null. */
  publishing: string | null;
  /** Automatic sessions start again with this topic: up to this much each. */
  scheduledUsd: number | null;
}
