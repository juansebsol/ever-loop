import { createContext, useContext, useEffect, useRef } from "react";
import type { Account } from "../../src/accounts.ts";
import type { ConnectionId } from "../../src/connections.ts";
import type { AgentTypeId, TeamKind } from "../../src/people.ts";
import type { Action } from "../server/actions.ts";
import type { Look as Screen } from "../../src/results.ts";
import type { FloorInfo, OfficeState, ResultFile, ResultHint, SessionInfo } from "../server/types.ts";
import type { BoardId, DesignId, StyleId } from "../world/designs.ts";
import type { Stage } from "../world/stage.ts";
import type { MediaKind } from "../../src/media/offers.ts";
import type { ChannelPart } from "./Channel.tsx";
import type { MediaPart } from "./Media.tsx";
import type { PostTab } from "./Posts.tsx";
import type { ScriptTab } from "./Scripts.tsx";

/** What has a limit: a day, a month, or one session. */
export type LimitOf = "day" | "month" | "session";
/** What can look different. */
export type Look = "building" | "team" | "board";

/** A design of the team that the owner can have built. */
export interface Design {
  name: string;
  session: string;
  look: Screen<ResultFile>;
}

/** What is written into a form already. The owner can change every word. */
export interface Seed {
  goal: string;
  /** What it is called. Without one it comes from the goal. */
  title?: string;
  /** The idea it comes from. */
  idea?: string;
  /** It is about ideas only: no video, and nothing to approve in between. */
  whole?: true;
  /** The other answers, when the owner comes back to a form they left. */
  way?: "whole" | "plan";
  place?: "shared" | "own";
  repository?: string;
  files?: File[];
}

/** What the panel on the right can show. */
export type View =
  | { at: "person"; name: string }
  | { at: "screen"; name: string }
  | { at: "message"; id: string }
  /** `onBoard`: opened with a click on the board, so the camera goes there. */
  | { at: "updates"; onBoard?: true }
  | { at: "start" | "continue" | "read" | "log" | "sessions" | "session" | "raise" | "wrap-up" | "stop" }
  | { at: "builds" | "research" | "ideas" | "topics" }
  | { at: "new-build" | "new-topic"; from?: Seed }
  | { at: "team" | "change-floor" | "floor-videos" | "house-rules" | "floor-limit" | "close-floor" | "models" }
  /** `team`: the one that is chosen already. */
  | { at: "add-floor"; team?: TeamKind }
  | { at: "settings" | "spending" | "automatic" | "rules" | "gpu" | "accounts" | "tools" | "instructions" | "account-teams" }
  | { at: "limit"; of: LimitOf }
  /** `as`: the type that is needed. */
  | { at: "hire"; as?: AgentTypeId }
  | { at: "backup" | "backup-connect" | "key-file" | "restore" | "start-fresh" }
  | { at: "calendar" }
  | { at: "scripts"; tab: ScriptTab }
  | { at: "script" | "script-drop"; id: string }
  | { at: "posts"; tab: PostTab }
  | { at: "post"; id: string }
  | { at: "post-change"; id: string; what: "when" | "see" | "ai" | "words" }
  | { at: "post-leave"; id: string; how: "drop" | "back" }
  | { at: "channel"; part?: ChannelPart }
  | { at: "account"; of: Account | "elevenlabs" }
  /** What is chosen decides where the camera looks. */
  | { at: "appearance"; tab: Look }
  | { at: "phone" }
  | { at: "voices" }
  | { at: "chat" | "call"; name: string }
  | { at: "agent"; agent: string }
  /** What an agent makes clips, pictures and music with. */
  | { at: "agent-media"; agent: string; kind?: MediaKind }
  | { at: "media-service"; part?: MediaPart }
  | { at: "start-on"; topic: string }
  | { at: "continue-one"; session: string }
  | { at: "notes" | "experiments" | "direction" | "schedule-on"; topic: string }
  | { at: "build" | "build-speaks" | "preview"; name: string }
  /** What a session made. `home`: the app where it is found again. */
  | { at: "result"; session: string; title: string; home: ResultHint["home"] }
  | { at: "answer"; name: string; kind: "approve" | "change" | "more" | "build"; approved: boolean; /** The one to build. */ design?: Design; /** The team should make other designs than these. */ others?: boolean; /** The video or script that should change. */ post?: string; script?: string; /** The scripts that should be made. */ scripts?: string[] }
  | { at: "rules-of"; role: string }
  | { at: "page"; title: string; query: Record<string, string> };

export interface OfficeTools {
  stage: Stage;
  state: OfficeState;
  /** The floor on screen. Null while the whole building is shown. */
  floor: FloorInfo | null;
  /** Go to a floor, or step back to see the whole building. */
  visit(floor: string | null): void;
  /** The session of now on this floor, also while an older one is watched. */
  session: SessionInfo | null;
  /** One step further, with a way back. */
  go(view: View): void;
  /** Instead of what is open now. */
  open(view: View): void;
  /** The same step, but showing something else. */
  swap(view: View): void;
  back(): void;
  /** There is something to go back to. */
  deep: boolean;
  close(): void;
  /** Send an action and show what happened. `undo` takes it back, and is offered beside the message. Resolves to false when it failed. */
  act(action: Action, after?: "close" | "stay" | "back", undo?: Action): Promise<boolean>;
  /** The same for something that takes several steps. The last sentence is shown. */
  run(work: (send: (action: Action) => Promise<string>) => Promise<string>, after?: "close" | "stay" | "back", undo?: Action): Promise<boolean>;
  busy: boolean;
  /** Ask at once what is new, instead of in a few seconds. */
  refresh(): Promise<void>;
  /** Accounts that surely do not work any more, as far as that was found out. */
  broken: ConnectionId[];
  recheck(): Promise<void>;
  /** Which of several sessions at work on this floor to look at. */
  show(session: string): void;
  /** See a session again, on the floor where it was. */
  watch(session: string, floor: string): Promise<void>;
  /** Puts the cursor where messages to the team are written. */
  compose(): void;
  /** How the building looks from outside. */
  design: DesignId;
  redesign(design: DesignId): void;
  /** How the people look. */
  style: StyleId;
  restyle(style: StyleId): void;
  /** What hangs on the wall with the last update. */
  board: BoardId;
  rehang(board: BoardId): void;
}

const Context = createContext<OfficeTools | null>(null);
export const OfficeProvider = Context.Provider;

export function useOffice(): OfficeTools {
  const tools = useContext(Context);
  if (!tools) throw new Error("used outside the office");
  return tools;
}

/** Finds out again which accounts work, once `state` of one has changed. Undefined: it is not known yet. */
export function useRecheck(state: string | undefined): void {
  const { recheck } = useOffice();
  const last = useRef(state);
  useEffect(() => {
    if (last.current !== undefined && last.current !== state) void recheck();
    last.current = state;
  }, [state]);
}
