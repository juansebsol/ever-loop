import { createContext, useContext } from "react";
import type { Action } from "../server/actions.ts";
import type { OfficeState, SessionInfo } from "../server/types.ts";
import type { Stage } from "../world/stage.ts";

/** What the panel on the right can show. */
export type View =
  | { at: "person"; name: string }
  | { at: "screen"; name: string }
  | { at: "message"; id: string }
  | { at: "start" | "new-build" | "continue" | "read" | "updates" | "log" | "sessions" | "session" | "raise" | "wrap-up" | "stop" }
  | { at: "builds" | "research" | "ideas" | "topics" | "new-topic" | "team" | "costs" | "rules" | "automatic" | "tools" | "instructions" }
  | { at: "start-on"; topic: string }
  | { at: "continue-one"; session: string }
  | { at: "notes" | "experiments" | "direction" | "schedule-on"; topic: string }
  | { at: "build" | "preview"; name: string }
  | { at: "answer"; name: string; kind: "approve" | "change" | "more"; approved: boolean }
  | { at: "rules-of"; role: string }
  | { at: "page"; title: string; query: Record<string, string> };

export interface OfficeTools {
  stage: Stage;
  state: OfficeState;
  /** The session of now, also while an older one is watched. */
  session: SessionInfo | null;
  go(view: View): void;
  back(): void;
  /** Send an action and show what happened. Resolves to false when it failed. */
  act(action: Action, after?: "close" | "stay" | "back"): Promise<boolean>;
  busy: boolean;
  watch(session: string): Promise<void>;
  /** Puts the cursor where messages to the team are written. */
  compose(): void;
}

const Context = createContext<OfficeTools | null>(null);
export const OfficeProvider = Context.Provider;

export function useOffice(): OfficeTools {
  const tools = useContext(Context);
  if (!tools) throw new Error("used outside the office");
  return tools;
}
