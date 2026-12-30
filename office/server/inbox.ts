import type Anthropic from "@anthropic-ai/sdk";
import { CONTINUE_WITHIN_DAYS, isActive, type SessionSpend } from "../../src/budget/ledger.ts";
import { floorIdOf } from "../../src/config/load.ts";
import { takeIdeas } from "../../src/desk/ideas.ts";
import { takeScripts } from "../../src/desk/scripts.ts";
import { writesScripts } from "../../src/desk/writer.ts";
import { readFloor } from "../../src/floors.ts";
import { collect, type Taker } from "../../src/handin.ts";
import type { Paths } from "../../src/paths.ts";
import type { Collected } from "../../src/posts/handin.ts";
import type { Posts } from "./posts.ts";

/**
 * Looks for what the teams handed in, while the office is open: videos for the
 * channel, scripts and ideas. The files of a session are listed once for all of
 * them, and only on floors where somebody hands in something.
 */

/** Files can appear a little after a session has ended. */
const AFTER_END_MS = 60_000;

export interface InboxOffice {
  readonly client: Anthropic;
  readonly paths: Paths;
  readonly sessions: SessionSpend[];
  readonly timeZone: string;
  readonly posts: Posts;
}

export class Inbox {
  readonly #o: InboxOffice;
  /** Of each session, the files that were looked at already. */
  readonly #seen = new Map<string, Set<string>>();
  /** When a session was first found to have ended. Zero: it had ended before the office was opened. */
  readonly #ended = new Map<string, number>();
  /** Sessions of which everything was looked at, and what they had cost by then. One that goes on costs more. */
  readonly #complete = new Map<string, string>();
  #looking: Promise<void> | null = null;
  /** What could not be used, and why. */
  scripts: string[] = [];
  ideas: string[] = [];

  constructor(o: InboxOffice) {
    this.#o = o;
  }

  /** When nothing is looked for any more. */
  get idle(): Promise<void> {
    return this.#looking ?? Promise.resolve();
  }

  look(): Promise<void> {
    this.#looking ??= this.#look().finally(() => (this.#looking = null));
    return this.#looking;
  }

  async #look(): Promise<void> {
    const { client, sessions, posts } = this.#o;
    posts.send();
    void posts.tidy();
    const since = Date.now() - CONTINUE_WITHIN_DAYS * 86_400_000;
    for (const s of sessions) {
      if (!s.topic || Date.parse(s.createdAt) < since) continue;
      const videos: Collected = { added: [], problems: [] };
      const scripts: string[] = [];
      const ideas: string[] = [];
      const takers = this.#takers(floorIdOf(this.#o.paths, s.topic) ?? "", videos, scripts, ideas);
      if (!takers.length) continue;
      // What nobody took in the last time may be wanted now, such as videos after the channel was connected.
      const known = `${s.listCostUsd} ${s.continued.length} ${takers.map((t) => t.files)}`;
      if (isActive(s)) {
        this.#ended.set(s.id, Infinity);
      } else {
        if (this.#complete.get(s.id) === known) continue;
        if (this.#ended.get(s.id) === Infinity || this.#complete.delete(s.id)) this.#ended.set(s.id, Date.now());
      }
      const seen = this.#seen.get(s.id) ?? new Set<string>();
      this.#seen.set(s.id, seen);
      try {
        await collect(client, { id: s.id, topic: s.topic }, seen, takers);
        if (!isActive(s) && Date.now() - (this.#ended.get(s.id) ?? 0) > AFTER_END_MS) this.#complete.set(s.id, known);
      } catch {
        // The next look tries it again.
      }
      posts.took(videos);
      this.scripts = [...scripts, ...this.scripts].slice(0, 3);
      this.ideas = [...ideas, ...this.ideas].slice(0, 3);
    }
  }

  #takers(floor: string, videos: Collected, scripts: string[], ideas: string[]): Taker[] {
    const { paths, timeZone, posts } = this.#o;
    const video = posts.taker(floor, videos);
    let writes = false;
    try {
      writes = writesScripts(readFloor(paths, floor).agents);
    } catch {
      // The page of the floor says what is wrong with it.
    }
    return [...(video ? [video] : []), ...(writes ? [takeScripts({ paths, timeZone }, scripts), takeIdeas(paths, floor, ideas)] : [])];
  }
}
