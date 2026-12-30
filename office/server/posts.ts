import type Anthropic from "@anthropic-ai/sdk";
import type { Readable } from "node:stream";
import { describeApiError } from "../../src/anthropic/client.ts";
import { clean } from "../../src/cli/live/text.ts";
import { floorIdOf } from "../../src/config/load.ts";
import { allFloors } from "../../src/floors.ts";
import { GoogleError, offersOneClick, ownKey, type SigningIn } from "../../src/google.ts";
import type { Taker } from "../../src/handin.ts";
import { isBuild, type Paths } from "../../src/paths.ts";
import { access, disconnect, findChannel, handsIn, isReady, readSettings, saveKey, startSignIn, stepOf } from "../../src/posts/channel.ts";
import { takeVideos, type Collected } from "../../src/posts/handin.ts";
import { tidyNumbers } from "../../src/posts/numbers.ts";
import { addPost, approvePost, forgetSent, isLive, listPosts, sendPost, timeFor, timesFor, type Post, type PostContext } from "../../src/posts/posts.ts";
import { readVideos, textProblem, YOUTUBE_PERMISSION, youtubePage, type VideoFacts } from "../../src/posts/youtube.ts";
import type { ChannelInfo, PostInfo, PostsInfo } from "./types.ts";

/**
 * Videos for the owner's channel: it uploads what the owner said yes to, and
 * keeps an eye on it while the office is open. What the teams handed in comes
 * from `inbox.ts`. What may go out, and when, is decided in `src/posts/`.
 */

/** How long to wait before trying again when YouTube cannot be reached. */
const AGAIN_MS = 30_000;
/** How often to ask how the videos are doing, while somebody looks. */
const FACTS_EVERY_MS = 60_000;
/** How often to look whether a team has numbers that have to go. */
const TIDY_EVERY_MS = 3_600_000;

export interface PostsOffice {
  readonly client: Anthropic;
  readonly paths: Paths;
  readonly timeZone: string;
  /** Look for what the teams handed in. */
  look(): Promise<void>;
}

export class Posts {
  readonly #o: PostsOffice;
  readonly #fetcher: typeof fetch | undefined;
  /** Whether this website has a key for everybody. */
  readonly #oneClick: () => Promise<boolean>;
  /** Google's page for signing in that is open, and what went wrong on it or after it. */
  #signingIn: SigningIn | null = null;
  #problem: string | null = null;
  #askedAt = 0;
  #sending: Promise<void> | null = null;
  #unusable: string[] = [];
  /** What YouTube said about the videos. Only in memory, because it may not be kept for long. */
  #facts = new Map<string, VideoFacts>();
  #factsAt = 0;
  #tidiedAt = 0;

  constructor(o: PostsOffice, fetcher?: typeof fetch) {
    this.#o = o;
    this.#fetcher = fetcher;
    this.#oneClick = offersOneClick({ fetcher }, YOUTUBE_PERMISSION);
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
    const step = stepOf(c);
    const own = ownKey(c);
    const oneClick = step !== "ready" && (await this.#oneClick());
    return {
      step: step === "key" && oneClick ? "sign-in" : step,
      way: own || (!c.key && !oneClick) ? "manual" : "one-click",
      oneClick,
      connected: c.connected,
      project: own?.project ?? null,
      page: own && youtubePage(own.project),
      signingIn: this.#signingIn !== null,
      problem: this.#problem,
      title: c.channel?.title ?? null,
      noChannel: c.channel === null,
      aDay: c.a_day,
      time: c.time,
      kids: c.kids,
      unasked: c.unasked,
      numbers: c.numbers === true,
      floors: allFloors(paths).filter((f) => !f.closed && f.work !== "research").map((f) => ({ id: f.id, name: f.name, on: c.floors.includes(f.id) })),
    };
  }

  /** The address of Google's sign-in page. A page that was opened before does not count any more. */
  async signIn(): Promise<string> {
    this.#cancelSignIn();
    const way = (this.#signingIn = await startSignIn(this.context));
    way.done
      .then(() => this.#o.look())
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

  /** The owner connects manually, with a key of their own. */
  takeKey(file: string): void {
    this.#cancelSignIn();
    saveKey(this.#o.paths, file);
  }

  /** Nobody waits for the sign-in any more. */
  leave(): void {
    this.#cancelSignIn();
  }

  /** False if Google has to keep the sign-in. */
  async disconnect(): Promise<boolean> {
    this.#cancelSignIn();
    const gone = await disconnect(this.context);
    forgetSent(this.#o.paths);
    this.#facts.clear();
    this.#factsAt = 0;
    await this.tidy(true);
    return gone;
  }

  /** Deletes what the teams were told about the videos, once they may not have it any more. */
  async tidy(now = false): Promise<void> {
    if (!now && Date.now() - this.#tidiedAt < TIDY_EVERY_MS) return;
    this.#tidiedAt = Date.now();
    await tidyNumbers(this.#o);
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
      floor: p.from && floorIdOf(this.#o.paths, p.from.topic),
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

  /** What takes in the videos of a floor, or null if it hands in none. */
  taker(floor: string, out: Collected): Taker | null {
    const { paths, timeZone } = this.#o;
    return isReady(paths) && handsIn(paths, floor) ? takeVideos({ paths, timeZone }, out) : null;
  }

  /** What came of it. */
  took({ added, problems }: Collected): void {
    this.#unusable = [...problems, ...this.#unusable].slice(0, 3);
    for (const post of added) this.#unasked(post);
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
