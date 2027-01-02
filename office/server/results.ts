import type Anthropic from "@anthropic-ai/sdk";
import { forGames } from "../../src/anthropic/game.ts";
import type { Picked } from "../../src/anthropic/site.ts";
import { CONTINUE_WITHIN_DAYS, isActive, type SessionSpend } from "../../src/budget/ledger.ts";
import { doneMeans } from "../../src/builds.ts";
import { clean } from "../../src/cli/live/text.ts";
import { loadProject, type LoadedProject } from "../../src/config/load.ts";
import { listScripts } from "../../src/desk/scripts.ts";
import type { Output } from "../../src/handin.ts";
import { usedBy } from "../../src/media/use.ts";
import type { RemoteMemoryBackend } from "../../src/memory/backend.ts";
import { PLAN_PATH } from "../../src/memory/layout.ts";
import { isBuild, type Paths } from "../../src/paths.ts";
import { readSettings } from "../../src/posts/channel.ts";
import { listPosts } from "../../src/posts/posts.ts";
import { checklistOf, isSeen, keepOutput, markSeen, pickedOf, PICTURES, readEnding, readMade, readText, VIDEOS, type Ending, type Look, type Made } from "../../src/results.ts";
import { readState } from "../../src/state.ts";
import type { ResultFile, ResultHint, ResultInfo } from "./types.ts";

/**
 * What the last session of each job made, so that the owner finds it with one
 * click. Everything comes from the files the session left and from how it
 * ended. No model is asked.
 */

/** Files can appear a little after a session has ended. */
const AFTER_END_MS = 60_000;
/** The page asks every few seconds. That is often enough to look again. */
const EVERY_MS = 10_000;
/** How many sessions of a job are looked through for one that left something. */
const BACK = 3;

export interface ResultsOffice {
  readonly client: Anthropic;
  readonly paths: Paths;
  readonly sessions: SessionSpend[];
  planWaits(name: string): boolean;
  titleOf(name: string): string;
  memory(topic: string): RemoteMemoryBackend;
  brief(session: string): Promise<string>;
  known(): Promise<void>;
  mayContinue(s: SessionSpend): boolean;
  recount(): void;
}

interface Known {
  /** What the session had cost, and how often it had gone on. */
  mark: string;
  at: number;
  /** Nothing more will come. */
  settled: boolean;
  /** The session that left the files. One that was stopped at once left none, so those of the one before count. */
  from: string;
  made: Made;
  outputs: Map<string, Output>;
  ending: Ending;
}

const markOf = (s: SessionSpend) => `${s.listCostUsd} ${s.continued.length}`;
const typeOf = (name: string) => name.split(".").at(-1)!.toLowerCase();

export class Results {
  readonly #o: ResultsOffice;
  readonly #known = new Map<string, Known>();
  readonly #reading = new Map<string, Promise<Known>>();
  #looking: Promise<void> | null = null;

  constructor(o: ResultsOffice) {
    this.#o = o;
  }

  /** When nothing is looked for any more. */
  get idle(): Promise<void> {
    return this.#looking ?? Promise.resolve();
  }

  /** Find out what is new, so that the button can say what it is. */
  look(): Promise<void> {
    this.#looking ??= this.#look().finally(() => (this.#looking = null));
    return this.#looking;
  }

  async #look(): Promise<void> {
    const since = Date.now() - CONTINUE_WITHIN_DAYS * 86_400_000;
    for (const topic of new Set(this.#o.sessions.map((s) => s.topic))) {
      const s = topic && this.#last(topic);
      if (!s || (Date.parse(s.createdAt) < since && !this.#o.planWaits(topic))) continue;
      const before = this.#known.get(s.id);
      try {
        if ((await this.#read(s)) !== before) this.#o.recount();
      } catch {
        // The next look tries it again.
      }
    }
  }

  /** The last session of a job, once it has stopped. */
  #last(topic: string): SessionSpend | null {
    const s = this.#o.sessions.find((x) => x.topic === topic);
    return s && !isActive(s) ? s : null;
  }

  #read(s: SessionSpend): Promise<Known> {
    const before = this.#known.get(s.id);
    if (before && before.mark === markOf(s) && (before.settled || Date.now() - before.at < EVERY_MS)) return Promise.resolve(before);
    const now = this.#reading.get(s.id) ?? this.#readNow(s).finally(() => this.#reading.delete(s.id));
    this.#reading.set(s.id, now);
    return now;
  }

  async #readNow(s: SessionSpend): Promise<Known> {
    const { client, sessions } = this.#o;
    const project = this.#project(s.topic!);
    const work = project?.floor.work ?? "anything";
    const games = project !== null && forGames(project.config);
    const ending = await readEnding(client, s.id);
    let from = s.id;
    let found = await readMade(client, s.id, work, games);
    if (!found.made.kind) {
      for (const older of sessions.filter((x) => x.topic === s.topic && x.createdAt < s.createdAt).slice(0, BACK)) {
        const other = await readMade(client, older.id, work, games);
        if (!other.made.kind) continue;
        found = other;
        from = older.id;
        break;
      }
    }
    const known: Known = { mark: markOf(s), at: Date.now(), settled: Date.now() - Date.parse(ending.at ?? s.createdAt) > AFTER_END_MS, from, made: found.made, outputs: new Map(found.outputs.map((f) => [f.id, f])), ending };
    this.#known.set(s.id, known);
    return known;
  }

  #project(topic: string): LoadedProject | null {
    try {
      return loadProject(this.#o.paths, topic);
    } catch {
      return null; // its settings have a problem; what it made can still be seen
    }
  }

  /** In the order they were handed in. Those of this session, or else of the job. */
  #scriptsOf(s: SessionSpend): string[] {
    return ofSession(safely(() => listScripts(this.#o.paths)), s).map((x) => x.id);
  }

  /** Without a channel, a video is only among the files. */
  #postsOf(s: SessionSpend): string[] {
    const { paths } = this.#o;
    return ofSession(safely(() => (readSettings(paths).connected ? listPosts(paths).filter((x) => x.state !== "dropped") : [])), s).map((x) => x.id);
  }

  /** What there is of a job, without asking for more. Null: nothing yet, or somebody is at work on it. */
  hintOf(topic: string): ResultHint | null {
    const s = this.#last(topic);
    if (!s) return null;
    const k = this.#known.get(s.id);
    const old = Date.parse(s.createdAt) < Date.now() - CONTINUE_WITHIN_DAYS * 86_400_000;
    if (!k && !old) return null;
    const kind = this.#kindOf(s, k?.made ?? null);
    const planning = this.#o.planWaits(topic);
    // A plan that came alone is asked about elsewhere.
    if (planning && !kind) return null;
    const many = (kind === "scripts" ? this.#scriptsOf(s).length : kind === "video" ? k!.made.videos.length : kind === "design" ? k!.made.designs.length : 0) > 1;
    return { session: s.id, topic, title: this.#o.titleOf(topic), kind, many, early: Boolean(k?.ending.early), pick: planning && kind === "design", seen: old || isSeen(this.#o.paths, s), home: this.#homeOf(s, kind) };
  }

  /** The one the button of a floor is about: what was not looked at yet, or else what was made last. */
  on(topics: string[]): ResultHint | null {
    const newest = this.#o.sessions.filter((s, i, all) => s.topic && topics.includes(s.topic) && all.findIndex((x) => x.topic === s.topic) === i);
    const since = Date.now() - CONTINUE_WITHIN_DAYS * 86_400_000;
    const hints = newest.filter((s) => Date.parse(s.createdAt) >= since).map((s) => this.hintOf(s.topic!));
    return hints.find((h) => h && !h.seen) ?? hints[0] ?? null;
  }

  /** With a plan that waits for a yes, only scripts to read and designs to choose from count. */
  #kindOf(s: SessionSpend, made: Pick<Made, "kind" | "designs"> | null): Made["kind"] {
    if (!this.#o.planWaits(s.topic!)) return made?.kind ?? null;
    // The text of a script can be missing among the files, once it was handed in.
    if (this.#scriptsOf(s).length) return "scripts";
    return made && made.designs.length > 1 ? "design" : null;
  }

  /** Where it is found again later. */
  #homeOf(s: SessionSpend, kind: Made["kind"]): ResultHint["home"] {
    if (!isBuild(this.#o.paths, s.topic!)) return "read";
    if (kind === "scripts" && this.#scriptsOf(s).length) return "scripts";
    return kind === "video" && this.#postsOf(s).length ? "posts" : "work";
  }

  #session(id: string): SessionSpend {
    const s = this.#o.sessions.find((x) => x.id === id && x.topic);
    if (!s) throw new Error("that session is not one of EverLoop's recent sessions");
    return s;
  }

  async info(id: string): Promise<ResultInfo> {
    const { paths } = this.#o;
    await this.#o.known();
    const s = this.#session(id);
    const topic = s.topic!;
    const k = await this.#read(s);
    const project = this.#project(topic);
    const kind = this.#kindOf(s, k.made);
    const build = isBuild(paths, topic);
    const planning = build && this.#o.planWaits(topic);
    const plan = build && readState(paths, topic).memory_store_id ? await this.#o.memory(topic).read(PLAN_PATH).catch(() => null) : null;
    const file = (f: Output): ResultFile => ({ id: f.id, name: f.name, size: f.size });
    const look = (l: Look): Look<ResultFile> => ({ name: l.name, wide: l.wide && file(l.wide), tall: l.tall && file(l.tall) });
    return {
      session: s.id,
      topic,
      title: this.#o.titleOf(topic),
      mode: project?.config.mode ?? "research",
      running: isActive(s),
      kind,
      home: this.#homeOf(s, kind),
      early: k.ending.early,
      endedAt: k.ending.at,
      costUsd: s.listCostUsd,
      capUsd: s.budgetUsd,
      mediaUsd: safely(() => [usedBy(paths, s.id)])[0] ?? 0,
      note: k.made.note && clean(k.made.note),
      said: k.ending.said && clean(k.ending.said),
      looks: k.made.looks.map(look),
      designs: k.made.designs.map((d) => ({ name: d.name, looks: d.looks.map(look) })),
      drawn: k.made.drawn,
      texts: k.made.texts.map(file),
      videos: k.made.videos.map(file),
      files: k.made.files.map(file),
      scripts: kind === "scripts" ? this.#scriptsOf(s) : [],
      posts: kind === "video" ? this.#postsOf(s) : [],
      checklist: checklistOf(plan && doneMeans(clean(plan))),
      asked: build ? (project?.config.objective.trim() ?? null) : null,
      planning,
      pick: planning && kind === "design",
      published: Boolean(project?.config.results_repository),
      canContinue: this.#o.mayContinue(s),
    };
  }

  /** A text to read on the page. Without a file it is the brief. Null: it is too long for a page. */
  async text(session: string, file: string | null): Promise<string | null> {
    await this.#o.known();
    if (file === null) return clean(await this.#o.brief(session));
    const f = (await this.#read(this.#session(session))).outputs.get(file);
    if (!f) throw new Error("that file is not there any more");
    return readText(this.#o.client, f);
  }

  /** Where a copy of a file is on this computer. `show`: only what a page can show without running it. */
  async file(session: string, id: string, show: boolean): Promise<{ path: string; name: string } | null> {
    await this.#o.known();
    const s = this.#session(session);
    const k = await this.#read(s);
    const f = k.outputs.get(id);
    if (!f || (show && !PICTURES.has(typeOf(f.name)) && !VIDEOS.has(typeOf(f.name)))) return null;
    return { path: await keepOutput(this.#o.client, this.#o.paths, s.topic!, k.from, f), name: f.name };
  }

  /** A design with the names of its pictures, so that the team knows which one is meant. */
  async design(topic: string, name: string): Promise<Picked> {
    const s = this.#o.sessions.find((x) => x.topic === topic);
    const made = s && (await this.#read(s)).made;
    const found = made?.designs.find((d) => d.name === name);
    if (!found) throw new Error("that design is not there any more. Open the result again");
    return pickedOf(made!, found);
  }

  seen(session: string): void {
    markSeen(this.#o.paths, this.#session(session));
    this.#o.recount();
  }
}

/** What was handed in is kept newest first. */
function ofSession<T extends { from: { topic: string; session: string } | null }>(all: T[], s: SessionSpend): T[] {
  const job = all.filter((x) => x.from?.topic === s.topic).reverse();
  const mine = job.filter((x) => x.from!.session === s.id);
  return mine.length ? mine : job;
}

/** A list that cannot be read has a page that says so. */
function safely<T>(read: () => T[]): T[] {
  try {
    return read();
  } catch {
    return [];
  }
}
