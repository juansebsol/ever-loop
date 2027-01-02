/** What the server tells the browser. The browser only imports the types of this file. */

import type { Account, AccountCheck } from "../../src/accounts.ts";
import type { ConnectionId } from "../../src/connections.ts";
import type { ListedBackup } from "../../src/backup/backup.ts";
import type { Step } from "../../src/colab/connection.ts";
import type { PlanId, Tier } from "../../src/colab/plans.ts";
import type { Ability, AgentSettings, Work } from "../../src/config/schema.ts";
import type { Role } from "../../src/anthropic/resources.ts";
import type { MediaStep } from "../../src/media/connection.ts";
import type { MediaChoice, OfferId } from "../../src/media/offers.ts";
import type { MediaPerson } from "../../src/media/people.ts";
import type { First } from "../../src/people.ts";
import type { MediaUse } from "../../src/media/use.ts";
import type { Speaks, Voice, VoiceOption, VoiceService } from "../../src/media/voices.ts";
import type { ChannelStep } from "../../src/posts/channel.ts";
import type { Privacy } from "../../src/posts/youtube.ts";
import type { Look, ResultKind } from "../../src/results.ts";

export type { Ability, ResultKind, Role, Work };
export type Mode = "research" | "explore" | "build";
export type AgentColor = NonNullable<AgentSettings["color"]>;

/** What decides how somebody looks, and which desk is theirs. */
export interface Kind {
  /** The id of the agent on its floor, such as "developer" or "fact-checker". */
  agent: string;
  /** Null for an agent the owner described. */
  role: Role | null;
  /** Only without a role. */
  color: AgentColor | null;
}

export interface Person extends Kind {
  /** "Manager", "Developer", "Developer 2": the name used in the feed. */
  name: string;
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

/** Something that was on a team member's computer. */
export interface ScreenItem {
  id: string;
  at: string;
  who: string;
  kind: "picture" | "file" | "command" | "web";
  /** The path of the file or picture, the command, or what was searched or opened. */
  title: string;
}

/** What is in a file or was printed by a command. */
export interface ScreenText {
  /** The file as they left it, or the whole command. Null when only a change to the file is known. */
  text: string | null;
  change?: { from: string; to: string };
  /** What a command printed. Missing while it runs. */
  output?: string;
  failed?: boolean;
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

/** What new work on the floor shown may still use. */
export interface Money {
  /** Spent today in the whole building. */
  todayUsd: number;
  dailyUsd: number;
  /** What other sessions at work may still spend. It counts as spent already. */
  runningUsd: number;
  leftTodayUsd: number;
  /** Of the building, or of the floor if that has less. */
  leftMonthUsd: number;
  monthlyUsd: number;
  /** The most one session on this floor may be allowed. */
  sessionUsd: number;
}

/** An agent as the owner set it up. */
export interface AgentInfo extends Kind {
  name: string;
  /** In the owner's words. */
  job: string | null;
  can: Ability[];
  count: number;
  model: string;
  effort: string;
  /** By their ids. */
  skills: string[];
  /** What it makes clips, pictures and music with. Null: it cannot, because it runs no programs. */
  media: MediaChoice | null;
}

export interface SkillInfo {
  id: string;
  title: string;
  /** One of the groups that come with the list. */
  group: string;
  /** What it gives an agent, for the owner. */
  what: string;
  source: { by: string; url: string } | null;
  /** Whether it brings programs, which not everybody can run. */
  programs: boolean;
  /** Why it cannot be used, or null. */
  problem: string | null;
}

/** A session that can spend money right now. */
export interface AtWork {
  id: string;
  title: string;
  costUsd: number | null;
  capUsd: number | null;
}

export interface FloorInfo {
  id: string;
  name: string;
  work: Work;
  /** Since when it is closed. */
  closed: string | null;
  /** Its team, the manager first. */
  agents: AgentInfo[];
  houseRules: string;
  /** Empty when the floor is clocked out. */
  atWork: AtWork[];
  todayUsd: number;
  monthUsd: number;
  /** What its sessions at work may still spend. */
  runningUsd: number;
  /** Limits of its own; null: only those of the building count. */
  sessionUsd: number | null;
  /** Builds whose plan waits for an answer. */
  waiting: string[];
  /** Its team hands in videos for the channel. */
  handsIn: boolean;
  /** Somebody here writes scripts for videos, or did. */
  writes: boolean;
  /** Its team is there for videos, so the channel is looked after here. */
  videos: boolean;
  /** Its team makes games, and nothing else. */
  games: boolean;
  /** A new job here is asked who speaks in the video. */
  speaks: boolean;
  /** Jobs that wait until the owner picks one of the designs that came with the plan. */
  toPick: ResultHint[];
  /** The jobs of the scripts that the owner has not read yet, once for each script. */
  toRead: string[];
  /** What its jobs made and the owner did not look at yet, and the app where it is. */
  results: Array<{ topic: string; home: ResultHint["home"] }>;
  /** Whether it ever had work. A floor without any is removed when it is closed. */
  used: boolean;
}

/** What the page "Backup" shows. */
export interface BackupInfo {
  /** `owner/name` of the repository, once GitHub is connected for it. */
  repository: string | null;
  last: { name: string; at: string } | null;
  /** Something is different from the last backup. */
  changed: boolean;
  /** Whether a key file was downloaded, and whether keys were added or changed since. */
  keyFile: "none" | "current" | "old";
  files: number;
  bytes: number;
  /** What is under way, and how much of it is done. */
  doing: { what: "backup" | "restore" | "fresh"; part: number } | null;
  /** The accounts whose keys and sign-ins are in the key file. */
  inKeyFile: string[];
  /** Signed in to Anthropic with the browser, which cannot be in a file. */
  signedIn: boolean;
  /** Nothing would be lost if a backup took the place of this building. */
  untouched: boolean;
  /** Why starting fresh has to wait. */
  blocked: string | null;
}

export interface BackupList {
  /** The newest first. */
  backups: ListedBackup[];
  /** The key of the team reaches them too, which it should not. */
  shared: boolean;
}

export interface BuildingInfo {
  /** Nobody chose a first floor yet. There is only a manager. */
  fresh: boolean;
  /** Anthropic is connected, so a team can work. */
  works: boolean;
  /** From the ground up, the closed ones last. */
  floors: FloorInfo[];
  sessionUsd: number;
  todayUsd: number;
  dailyUsd: number;
  monthUsd: number;
  monthlyUsd: number;
  runningUsd: number;
  /** For sessions that will start on their own. */
  scheduledTodayUsd: number;
  scheduledMonthUsd: number;
  leftTodayUsd: number;
  leftMonthUsd: number;
}

/** What a job made, in as few words as a button needs. */
export interface ResultHint {
  session: string;
  topic: string;
  title: string;
  /** Null: there is only the brief, or it is not known. */
  kind: ResultKind | null;
  /** There are several, such as three scripts. */
  many: boolean;
  /** The team was stopped before it was done. */
  early: boolean;
  /** The team waits until the owner picks one of them. */
  pick: boolean;
  seen: boolean;
  /** The app where it is found again. */
  home: "work" | "scripts" | "posts" | "read";
}

export interface ResultFile {
  id: string;
  name: string;
  size: number;
}

/** What the page of a result shows. */
export interface ResultInfo extends Pick<ResultHint, "session" | "topic" | "title" | "kind" | "home"> {
  mode: Mode;
  running: boolean;
  early: "owner" | "cap" | "platform" | null;
  endedAt: string | null;
  costUsd: number | null;
  capUsd: number | null;
  /** What it spent on clips, pictures and music besides. */
  mediaUsd: number;
  /** What the manager wrote for this page, and what they said last. */
  note: string | null;
  said: string | null;
  looks: Array<Look<ResultFile>>;
  designs: Array<{ name: string; looks: Array<Look<ResultFile>> }>;
  /** They are pictures of ideas, and nothing of them is built. */
  drawn: boolean;
  texts: ResultFile[];
  videos: ResultFile[];
  files: ResultFile[];
  /** The ids of what the team handed in. */
  scripts: string[];
  posts: string[];
  /** Null when there is no plan with one. */
  checklist: { done: number; of: number; open: string[] } | null;
  /** In the owner's words. Null for research. */
  asked: string | null;
  /** Nothing is made yet: the scripts or designs belong to a plan that waits for a yes. */
  planning: boolean;
  /** The owner picks one of the designs now, which is the yes to the plan. */
  pick: boolean;
  /** Its code is in a repository, so Vercel can build it. */
  published: boolean;
  /** The session can go on. */
  canContinue: boolean;
}

export interface OfficeState {
  timeZone: string;
  /** Whether the teams can use the GPU time of the owner's Google plan. */
  gpu: boolean;
  /** Whether a service for clips, pictures and music is connected. */
  media: boolean;
  /** The accounts that are connected, whether or not they still work. */
  accounts: ConnectionId[];
  /** The channel for videos: whether it is connected, whether videos go out without a yes, and how many wait for one. */
  channel: { connected: boolean; unasked: boolean; /** The teams may see how their videos do. */ numbers: boolean; waiting: number };
  /** Null when the settings of the building cannot be read; `problem` says why. */
  building: BuildingInfo | null;
  /** The id of the floor shown. */
  floor: string;
  /** The research topic. It stays the same while exploring runs beside it. */
  topic: { name: string; title: string; paused: boolean; /** Sessions that start by themselves, in a word. */ automatic: "On" | "Off" | "Paused" } | null;
  /** The one shown on this floor. Null until there is a first session, and while it loads. */
  session: SessionInfo | null;
  /** The session is still being read. */
  loading: boolean;
  /** New since the last request, or everything when the session is another one. */
  feed: FeedItem[];
  /** The same for what was on their computers. */
  screens: ScreenItem[];
  money: Money | null;
  /** Something the owner should know or do. */
  attention: string | null;
  canContinue: boolean;
  /** What was made on this floor last, or what the owner did not look at yet. */
  result: ResultHint | null;
  /** Whether a results repository is connected. */
  publishes: boolean;
  /** Why the numbers may be old, such as no connection. */
  problem: string | null;
}

/** A finished session to watch again. */
export interface Story {
  session: SessionInfo;
  feed: FeedItem[];
  screens: ScreenItem[];
}

export interface SessionRow {
  id: string;
  topic: string;
  floor: string | null;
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
  result: ResultHint | null;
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
  result: ResultHint | null;
  /** Who speaks in its videos. Undefined: it makes none. Null: nobody chose, so the team decides. */
  speaks?: Speaks | null;
}

/** Who can speak in a video. */
export interface NarratorInfo {
  voices: VoiceOption[];
  /** Why those of ElevenLabs are missing, although they are connected. */
  problem: string | null;
  /** What a new job begins with. */
  usual: Speaks | null;
  /** The team can use the voices of ElevenLabs. */
  elevenlabs: boolean;
  /** There is a key for ElevenLabs already, for calls. */
  keyForCalls: boolean;
}

/** The website of a build, on Vercel. */
export interface PreviewInfo {
  /** Whether there is a key for Vercel. Without one there are no previews. */
  key: boolean;
  state: "none" | "uploading" | "building" | "ready" | "failed";
  url: string | null;
  details: string | null;
  madeAt: string | null;
  problem: string | null;
  /** The team has published something newer since. */
  outdated: boolean;
  /** Whether anyone with the link can open it. Null when that is not known. */
  open: boolean | null;
}

/** One of the owner's accounts, in a list. No key ever leaves the server. */
export interface AccountRow {
  id: ConnectionId;
  /** Null: not connected. */
  how: string | null;
}

export interface AccountInfo extends AccountCheck {
  id: Account;
  /** The key was entered here, so it can be removed here. */
  own: boolean;
  /** Signed in with the browser, not with a key. */
  signedIn: boolean;
  /** Where to make a key, and how. */
  page: string;
  steps: string[];
  /** Where the team keeps what it makes, only for GitHub. */
  place: string | null;
  /** What there has to be before a key can be made. Null: it is there. */
  before: { label: string; page: string; about: string } | null;
}

/** The service for clips, pictures and music. */
export interface MediaInfo {
  /** What the owner has to do next. */
  step: MediaStep;
  /** The most for a month, as soon as it is chosen. */
  limit: number | null;
  use: MediaUse;
  /** Everybody who could use it. */
  people: MediaPerson[];
  /** Whose voices a narrator can have. */
  voices: VoiceService[];
  /** The owner's own clip is being made. */
  trying: boolean;
  /** When it was made. */
  tried: string | null;
  /** Why the last try did not work. */
  problem: string | null;
}

/** The GPU time of the owner's Google plan. */
export interface GpuInfo {
  /** What the owner has to do next. */
  step: Step;
  /** "one-click": with the key that this website has for everybody. "manual": with one the owner makes at Google. */
  way: "one-click" | "manual";
  /** Whether there is such a key. Never on a computer. */
  oneClick: boolean;
  /** Connected before, but Google has ended the sign-in. */
  ended: boolean;
  /** The project at Google that the owner's own key belongs to. */
  project: string | null;
  /** Where to turn on Colab for that key. */
  colabPage: string | null;
  /** Google's page is open somewhere, and the owner has not answered there yet. */
  signingIn: boolean;
  /** What went wrong last, such as a sign-in that the owner declined. */
  problem: string | null;
  /** The plan as far as Google says. */
  tier: Tier | null;
  /** The cards this account may use, the cheapest first. */
  cards: string[];
  plan: PlanId | null;
  units: number | null;
  /** How much of it the teams may use in a month, and an estimate of what they did. */
  limit: number | null;
  used: number;
  floors: Array<{ id: string; name: string; on: boolean }>;
  /** `by` is the topic or build. Null: the owner tries it out. */
  running: Array<{ id: string; card: string; since: string; by: string | null }>;
  /** A small machine is being tried out, or was. */
  trying: boolean;
  tried: string | null;
}

/** The owner's YouTube channel, and how far it is connected. */
export interface ChannelInfo {
  /** What the owner has to do next. */
  step: ChannelStep;
  /** "one-click": with the key that this website has for everybody. "manual": with one the owner makes at Google. */
  way: "one-click" | "manual";
  /** Whether there is such a key. Never on a computer. */
  oneClick: boolean;
  /** All steps were done once. With another step than "ready", Google has ended the sign-in. */
  connected: boolean;
  /** The project at Google that the owner's own key belongs to. */
  project: string | null;
  /** Where to turn on YouTube for that key. */
  page: string | null;
  signingIn: boolean;
  problem: string | null;
  title: string | null;
  /** The account that signed in has no channel. */
  noChannel: boolean;
  aDay: number;
  /** When a video goes out if nobody chooses another time: "18:00". */
  time: string;
  kids: boolean;
  unasked: boolean;
  /** The teams may see how their videos do. */
  numbers: boolean;
  floors: Array<{ id: string; name: string; on: boolean }>;
}

/** A video on its way to the channel. */
export interface PostInfo {
  id: string;
  state: "check" | "changing" | "sending" | "planned" | "posted";
  title: string;
  description: string;
  privacy: Privacy;
  /** When it goes or went live. Null: as soon as the owner says yes. */
  when: string | null;
  ai: boolean;
  note: string;
  /** Who handed it in. Null: the owner added it. */
  by: string | null;
  /** Whose floor it comes from. */
  floor: string | null;
  /** The job it comes from, if that is still there. */
  job: string | null;
  cover: boolean;
  /** How much of it is uploaded, from 0 to 1. */
  progress: number | null;
  /** What YouTube would not take about its texts. */
  wrong: string | null;
  problem: string | null;
  url: string | null;
  facts: { views: number; likes: number | null; comments: number | null } | null;
}

export interface PostsInfo {
  channel: string | null;
  step: ChannelStep;
  connected: boolean;
  aDay: number;
  /** The usual time: "18:00". */
  time: string;
  unasked: boolean;
  /** What a team handed in that cannot be used. */
  problems: string[];
  posts: PostInfo[];
}

/** A script for a video, handed in by a team. */
export interface ScriptInfo {
  id: string;
  /** `making`: the team is making the video, or has made it. */
  state: "read" | "changing" | "approved" | "making";
  title: string;
  seconds: number | null;
  shots: Array<{ at: number | null; say: string; see: string }>;
  note: string;
  when: string | null;
  by: string;
  /** The job it comes from, if that is still there. */
  job: string | null;
  /** The plan of that job waits for the owner, too. One yes is enough for both. */
  planning: boolean;
  /** The team is at work on that job now. */
  running: boolean;
}

export interface ScriptsInfo {
  /** What a team handed in that cannot be shown. */
  problems: string[];
  scripts: ScriptInfo[];
}

/** Ideas of a floor that nobody has decided about. */
export interface FloorIdeas {
  problems: string[];
  /** `by`: null for those of the owner. */
  ideas: Array<{ id: string; title: string; why: string; by: string | null }>;
}

/** Something with a date. */
export interface CalendarItem {
  id: string;
  at: string;
  /** `waits`: for the owner. */
  kind: "waits" | "planned" | "done";
  title: string;
  /** What it is, or how far it is. */
  what: string;
  opens: { at: "post" | "script" | "session" | "brief"; id: string } | { at: "automatic" };
}

/** What has to be true before a session can start. */
export interface Ready {
  /** A session works on the same topic or build. */
  running: boolean;
  money: Money;
  /** Why results cannot be published, or null. */
  publishing: string | null;
  /** Automatic sessions start again with this topic: up to this much each. */
  scheduledUsd: number | null;
  /** What this team makes clips, pictures and music with, and what is left for it this month. Null: nobody does. */
  media: { offers: OfferId[]; left: number; /** Who reads the script, if the job has a narrator. */ narrator: Voice | null } | null;
  /** What this team shows before it builds, with what is left for pictures. */
  first: First;
}

/** What the form for a new job has to know. */
export interface NewWork extends Pick<Ready, "money" | "publishing" | "media" | "first"> {
  /** Names that others have. */
  taken: string[];
}

/** Agents in the owner's account that belong together. */
export interface TeamRow {
  title: string;
  /** The manager first. */
  people: Array<Kind & { name: string }>;
  state: string;
  /** It can be removed. */
  free: boolean;
}

/** `elsewhere`: nothing in this building knows them. */
export interface AccountTeamsInfo {
  inUse: TeamRow[];
  leftOver: TeamRow[];
  elsewhere: TeamRow[];
}

/** One message on the owner's phone, texted or said in a call. */
export interface PhoneMessage {
  id: string;
  at: string;
  /** The name of the one the owner talks to. */
  with: string;
  from: "owner" | "them";
  text: string;
  /** The call it was said in. */
  call?: string;
  /** From the computer of the one who answers. */
  picture?: { session: string; id: string; title: string };
  /** What the manager should know, if the owner wants to pass it on. */
  passOn?: string;
  /** When the owner did, what was sent, and whether the manager got it at once or gets it in the next session. */
  passedOn?: { at: string; text: string; to: "manager" | "next session" };
}

/** Whose voices are heard in calls. */
export type VoiceEngine = "elevenlabs" | "free";

export interface VoiceInfo {
  id: string;
  name: string;
  about: string;
}

export interface VoicesInfo {
  /** What calls use now. Null: neither is there yet, so calls are not possible. */
  engine: VoiceEngine | null;
  elevenlabs: {
    /** The plan and what is left of its credits. Null when it is not connected. */
    account: { plan: string; used: number; limit: number; resetsAt: string | null } | null;
    connected: boolean;
    /** The team has a key of its own for videos, which stays when the one for calls is deleted. */
    videos: boolean;
    problem: string | null;
  };
  free: {
    state: "missing" | "loading" | "ready";
    /** Megabytes. */
    size: number;
    done: number;
    problem: string | null;
  };
  /** Of the engine in use. */
  voices: VoiceInfo[];
  /** What the owner chose, by name of the person on this floor. The others have the one that fits their look. */
  chosen: Record<string, string>;
}

export interface PhoneInfo {
  messages: PhoneMessage[];
  /** What the phone may still spend today, and what it did. */
  leftUsd: number;
  todayUsd: number;
  mayAddUsd: number;
  /** The least that has to be left for one more answer. */
  leastUsd: number;
}

/** What comes back while somebody answers, one line each. */
export type PhoneReply = { said: string } | { message: PhoneMessage } | { problem: string; money?: true };
