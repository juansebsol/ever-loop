import type Anthropic from "@anthropic-ai/sdk";
import type { Readable } from "node:stream";
import { describeApiError } from "../../src/anthropic/client.ts";
import { CONTINUE_WITHIN_DAYS, isActive, type SessionSpend } from "../../src/budget/ledger.ts";
import { clean } from "../../src/cli/live/text.ts";
import { floorIdOf } from "../../src/config/load.ts";
import { allFloors } from "../../src/floors.ts";
import { GoogleError, type SigningIn } from "../../src/google.ts";
import { isBuild, type Paths } from "../../src/paths.ts";
import { access, disconnect, findChannel, handsIn, isReady, otherKey, readSettings, startSignIn, stepOf } from "../../src/posts/channel.ts";
import { collectPosts } from "../../src/posts/handin.ts";
import { addPost, approvePost, forgetSent, isLive, listPosts, sendPost, timeFor, timesFor, type Post, type PostContext } from "../../src/posts/posts.ts";
import { readVideos, textProblem, youtubePage, type VideoFacts } from "../../src/posts/youtube.ts";
import type { ChannelInfo, PostInfo, PostsInfo } from "./types.ts";

/**
 * Videos for the owner's channel: it looks for what the teams handed in,
 * uploads what the owner said yes to, and keeps an eye on both while the
 * office is open. What may go out, and when, is decided in `src/posts/`.
 */

/** How long to wait before trying again when YouTube cannot be reached. */
const AGAIN_MS = 30_000;
/** How often to ask how the videos are doing, while somebody looks. */
const FACTS_EVERY_MS = 60_000;
/** Files can appear a little after a session has ended. */
const AFTER_END_MS = 60_000;

export interface PostsOffice {
  readonly client: Anthropic;
  readonly paths: Paths;
  readonly sessions: SessionSpend[];
  readonly timeZone: string;
}

export class Posts {
  readonly #o: PostsOffice;
  readonly #fetcher: typeof fetch | undefined;
  /** Google's page for signing in that is open, and what went wrong on it or after it. */
  #signingIn: SigningIn | null = null;
  #problem: string | null = null;
  #askedAt = 0;
  #sending: Promise<void> | null = null;
  /** Of each session, the files that were looked at already. */
  readonly #seen = new Map<string, Set<string>>();
  /** When a session was first found to have ended. Zero: it had ended before the office was opened. */
  readonly #ended = new Map<string, number>();
  /** Sessions of which everything was looked at, and what they had cost by then. One that goes on costs more. */
  readonly #complete = new Map<string, string>();
  #collecting: Promise<void> | null = null;
  #unusable: string[] = [];
  /** What YouTube said about the videos. Only in memory, because it may not be kept for long. */
  #facts = new Map<string, VideoFacts>();
  #factsAt = 0;

  constructor(o: PostsOffice, fetcher?: typeof fetch) {
    this.#o = o;
    this.#fetcher = fetcher;
  }

  get context(): PostContext {
    return { paths: this.#o.paths, timeZone: this.#o.timeZone, fetcher: this.#fetcher };
  }

  /** How many wait for the owner. */
  get waiting(): number {
    return listPosts(this.#o.paths).filter((p) => p.state === "check").length;
  }

  // -------------------------------------------------------------------------
  // The channel

  async channel(): Promise<ChannelInfo> {
    const { paths } = this.#o;
    let c = readSettings(paths);
    if (stepOf(c) === "youtube" && Date.now() - this.#askedAt >= 3000) {
      this.#askedAt = Date.now();
      try {
        c = await findChannel(this.context);
        this.#problem = null;
      } catch (e) {
        this.#problem = e instanceof GoogleError && e.problem === "off" ? null : describeApiError(e);
        c = readSettings(paths); // the sign-in may have ended
      }
    }
    return {
      step: stepOf(c),
      connected: c.connected,
      project: c.key?.project ?? null,
      page: c.key ? youtubePage(c.key.project) : null,
      otherKey: c.key ? null : (otherKey(paths)?.project ?? null),
      signingIn: this.#signingIn !== null,
      problem: this.#problem,
      title: c.channel?.title ?? null,
      noChannel: c.channel === null,
      aDay: c.a_day,
      time: c.time,
      kids: c.kids,
      unasked: c.unasked,
      floors: allFloors(paths).filter((f) => !f.closed && f.work !== "research").map((f) => ({ id: f.id, name: f.name, on: c.floors.includes(f.id) })),
    };
  }

  /** The address of Google's sign-in page. A page that was opened before does not count any more. */
  async signIn(): Promise<string> {
    this.#cancelSignIn();
    const way = (this.#signingIn = await startSignIn(this.context));
    way.done
      .then(() => this.look())
      .catch((e: unknown) => {
        if (this.#signingIn === way) this.#problem = describeApiError(e);
      })
      .finally(() => {
        if (this.#signingIn === way) this.#signingIn = null;
      });
    return way.url;
  }

  #cancelSignIn(): void {
    const way = this.#signingIn;
    this.#signingIn = null;
    this.#problem = null;
    way?.cancel();
  }

  async disconnect(): Promise<void> {
    this.#cancelSignIn();
    await disconnect(this.context);
    forgetSent(this.#o.paths);
    this.#facts.clear();
    this.#factsAt = 0;
  }

  // -------------------------------------------------------------------------
  // The videos

  list(): PostsInfo {
    const { paths, timeZone } = this.#o;
    const settings = readSettings(paths);
    const posts = listPosts(paths);
    if (settings.connected && Date.now() - this.#factsAt > FACTS_EVERY_MS) void this.#readFacts(posts);
    const times = timesFor({ posts, settings, timeZone });
    return {
      channel: settings.channel?.title ?? null,
      step: stepOf(settings),
      connected: settings.connected,
      aDay: settings.a_day,
      time: settings.time,
      unasked: settings.unasked,
      problems: this.#unusable,
      posts: posts.filter((p) => p.state !== "dropped").map((p) => this.#info(p, times.has(p.id) ? times.get(p.id)! : p.when)),
    };
  }

  #info(p: Post, when: string | null): PostInfo {
    const live = isLive(p);
    const facts = p.youtube ? (this.#facts.get(p.youtube.id) ?? null) : null;
    return {
      id: p.id,
      state: p.state === "sent" ? (live ? "posted" : "planned") : (p.state as Exclude<Post["state"], "sent" | "dropped">),
      title: clean(p.title),
      description: clean(p.description),
      privacy: p.privacy,
      when: live ? (p.when ?? p.youtube!.at) : when,
      ai: p.ai,
      note: clean(p.note),
      by: p.from && (p.from.by ?? "The team"),
      job: p.from && isBuild(this.#o.paths, p.from.topic) ? p.from.topic : null,
      cover: p.cover !== null,
      progress: p.state === "sending" ? (p.upload?.sent ?? 0) / p.bytes : null,
      wrong: p.state === "check" ? textProblem(p) : null,
      problem: facts?.problem ?? p.problem,
      url: p.youtube ? (live ? `https://www.youtube.com/watch?v=${p.youtube.id}` : `https://studio.youtube.com/video/${p.youtube.id}/edit`) : null,
      facts: facts && { views: facts.views, likes: facts.likes, comments: facts.comments },
    };
  }

  async #readFacts(posts: Post[]): Promise<void> {
    const ids = posts.flatMap((p) => p.youtube?.id ?? []).slice(0, 50);
    if (!ids.length) return;
    this.#factsAt = Date.now();
    try {
      const found = await readVideos(this.context, await access(this.context), ids);
      const gone: VideoFacts = { views: 0, likes: null, comments: null, problem: "It is not on YouTube any more" };
      this.#facts = new Map(ids.map((id) => [id, found.get(id) ?? gone]));
    } catch {
      // The numbers are missing then, and nothing else.
    }
  }

  /** A video of the owner's own. */
  async add(name: string, video: Readable): Promise<Post> {
    const [, title = "", type = ""] = /^(.*)\.(\w+)$/.exec(name) ?? [];
    if (!["mp4", "mov", "webm"].includes(type.toLowerCase())) throw new Error("choose an MP4, MOV or WebM file");
    return addPost(this.#o.paths, { title: clean(title).replace(/[<>]/g, "").replace(/[_-]+/g, " ").slice(0, 100), ai: false, from: null, video, type: type.toLowerCase() });
  }

  /** The owner's yes. The upload begins at once, and nobody waits for it. */
  approve(id: string, when: string | null): Post {
    const post = approvePost(this.context, id, when);
    this.send();
    return post;
  }

  /** Upload everything the owner said yes to, one after the other. Also goes on with what was interrupted. */
  send(): void {
    if (this.#sending || !isReady(this.#o.paths)) return;
    const next = listPosts(this.#o.paths).findLast((p) => p.state === "sending");
    if (!next) return;
    this.#sending = sendPost(this.context, next.id).then(
      () => {
        this.#sending = null;
        this.#factsAt = 0;
        this.send();
      },
      () => {
        this.#sending = null;
        setTimeout(() => this.send(), AGAIN_MS).unref();
      },
    );
  }

  /** Whether an upload is on its way, for tests. */
  get sent(): Promise<void> {
    return this.#sending ? this.#sending.then(() => this.sent) : Promise.resolve();
  }

  /** Look for what the teams handed in. */
  look(): Promise<void> {
    this.#collecting ??= this.#look().finally(() => (this.#collecting = null));
    return this.#collecting;
  }

  async #look(): Promise<void> {
    const { client, paths, sessions, timeZone } = this.#o;
    if (!isReady(paths)) return;
    this.send();
    const since = Date.now() - CONTINUE_WITHIN_DAYS * 86_400_000;
    for (const s of sessions) {
      if (!s.topic || Date.parse(s.createdAt) < since || !handsIn(paths, floorIdOf(paths, s.topic) ?? "")) continue;
      const cost = `${s.listCostUsd} ${s.continued.length}`;
      if (isActive(s)) {
        this.#ended.set(s.id, Infinity);
      } else {
        if (this.#complete.get(s.id) === cost) continue;
        if (this.#ended.get(s.id) === Infinity || this.#complete.delete(s.id)) this.#ended.set(s.id, Date.now());
      }
      const seen = this.#seen.get(s.id) ?? new Set<string>();
      this.#seen.set(s.id, seen);
      try {
        const { added, problems } = await collectPosts({ client, paths, timeZone }, { id: s.id, topic: s.topic }, seen);
        this.#unusable = [...problems, ...this.#unusable].slice(0, 3);
        for (const post of added) this.#unasked(post);
        if (!isActive(s) && Date.now() - (this.#ended.get(s.id) ?? 0) > AFTER_END_MS) this.#complete.set(s.id, cost);
      } catch {
        // The next look tries it again.
      }
    }
  }

  /** The owner can allow the team to post without a question. The limit for a day holds all the same. */
  #unasked(post: Post): void {
    const settings = readSettings(this.#o.paths);
    if (!settings.unasked) return;
    try {
      this.approve(post.id, timeFor(post, { posts: listPosts(this.#o.paths), settings, timeZone: this.#o.timeZone }));
    } catch {
      // Such as a title that is too long. Then it waits for the owner like any other.
    }
  }
}
