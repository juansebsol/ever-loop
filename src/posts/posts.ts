import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, closeSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { instantOf, localDate } from "../budget/dates.ts";
import { GoogleError } from "../google.ts";
import type { Paths } from "../paths.ts";
import { access, readSettings, type ChannelSettings, type PostOptions } from "./channel.ts";
import { changeText, changeTime, deleteVideo, PART, sendPart, setCover, startUpload, textProblem, uploadState, type Privacy } from "./youtube.ts";

/**
 * Videos on their way to the channel. Each has a folder in `.everloop/posts/`
 * with the file and what is known about it. The team hands them in, the owner
 * looks at them and says yes, and EverLoop uploads them. YouTube itself
 * publishes a planned one, so that this computer can be off then.
 */

const postSchema = z.object({
  id: z.string(),
  /** `changing`: the team was asked for changes. `sent`: it is on YouTube, planned or live. */
  state: z.enum(["check", "changing", "sending", "sent", "dropped"]),
  title: z.string(),
  description: z.string(),
  privacy: z.enum(["public", "unlisted", "private"]),
  /** When it goes live. Null: as soon as it is uploaded. */
  when: z.string().nullable(),
  /** Labelled as made with AI. */
  ai: z.boolean(),
  /** What whoever handed it in wants the owner to know. */
  note: z.string(),
  /** Where it comes from. Null: a video of the owner. */
  from: z.object({ topic: z.string(), session: z.string(), by: z.string().nullable(), name: z.string(), file: z.string() }).nullable(),
  /** The files in its folder. */
  video: z.string(),
  bytes: z.number(),
  cover: z.string().nullable(),
  added_at: z.string(),
  /** The upload: which yes it belongs to, where it goes, how much arrived, and whether the last part was sent. Then the video. */
  upload: z.object({ yes: z.string(), to: z.string().optional(), sent: z.number(), last: z.boolean().optional() }).optional(),
  youtube: z.object({ id: z.string(), at: z.string() }).optional(),
  /** Why it is back with the owner. */
  problem: z.string().nullable(),
});

export type Post = z.infer<typeof postSchema>;

const dirOf = (p: Paths, id = "") => join(p.state, "posts", id);
export const videoFile = (p: Paths, post: Post) => join(dirOf(p, post.id), post.video);
export const coverFile = (p: Paths, post: Post) => post.cover && join(dirOf(p, post.id), post.cover);

export function readPost(p: Paths, id: string): Post | null {
  if (!/^[a-z0-9]{12}$/.test(id)) return null;
  try {
    return postSchema.parse(JSON.parse(readFileSync(join(dirOf(p, id), "post.json"), "utf8")));
  } catch {
    return null; // a folder that is being filled, or one somebody changed
  }
}

/** All of them, the newest first. */
export function listPosts(p: Paths): Post[] {
  if (!existsSync(dirOf(p))) return [];
  return readdirSync(dirOf(p))
    .flatMap((id) => readPost(p, id) ?? [])
    .sort((a, b) => b.added_at.localeCompare(a.added_at));
}

function save(p: Paths, post: Post): Post {
  const file = join(dirOf(p, post.id), "post.json");
  writeFileSync(`${file}.tmp`, JSON.stringify(post, null, 2) + "\n");
  renameSync(`${file}.tmp`, file);
  return post;
}

function need(p: Paths, id: string): Post {
  const post = readPost(p, id);
  if (!post) throw new Error("that video is not there any more");
  return post;
}

const change = (p: Paths, id: string, patch: Partial<Post>) => save(p, { ...need(p, id), ...patch });

/** Whether a planned video has gone live. */
export const isLive = (post: Post, now = Date.now()) => post.state === "sent" && (post.when === null || Date.parse(post.when) <= now);

// ---------------------------------------------------------------------------
// New ones

export interface NewPost {
  title: string;
  description?: string;
  when?: string | null;
  ai?: boolean;
  note?: string;
  from: Post["from"];
  /** The file, and its ending: mp4, mov or webm. */
  video: Readable;
  type: string;
  cover?: { type: "jpg" | "png"; data: Buffer };
}

/** Whether a file begins like a video YouTube and a browser can read. */
function looksLikeVideo(file: string): boolean {
  const head = Buffer.alloc(12);
  const f = openSync(file, "r");
  try {
    readSync(f, head, 0, 12, 0);
  } finally {
    closeSync(f);
  }
  return head.toString("latin1", 4, 8) === "ftyp" || head.readUInt32BE(0) === 0x1a45dfa3;
}

/** Keep a video. One that was handed in under the same name before, and is not on its way yet, is replaced. */
export async function addPost(p: Paths, n: NewPost): Promise<Post> {
  const id = randomBytes(6).toString("hex");
  const dir = dirOf(p, id);
  const video = `video.${n.type}`;
  mkdirSync(dir, { recursive: true });
  try {
    await pipeline(n.video, createWriteStream(join(dir, video)));
    if (!looksLikeVideo(join(dir, video))) throw new Error("that is not a video that can be posted. It has to be an MP4, MOV or WebM file");
    const cover = n.cover ? `cover.${n.cover.type}` : null;
    if (cover) writeFileSync(join(dir, cover), n.cover!.data);
    const { from } = n;
    const before = from && listPosts(p).find((x) => x.from?.topic === from.topic && x.from.name === from.name && (x.state === "check" || x.state === "changing"));
    const post = save(p, {
      id,
      state: "check",
      title: n.title,
      description: n.description ?? "",
      privacy: before?.privacy ?? "public",
      // Without a wish it goes out at the next free time. `null` is only ever the owner's choice.
      when: n.when ?? before?.when ?? new Date(0).toISOString(),
      ai: n.ai ?? true,
      note: n.note ?? "",
      from,
      video,
      bytes: statSync(join(dir, video)).size,
      cover,
      added_at: new Date().toISOString(),
      problem: null,
    });
    if (before) forget(p, before);
    return post;
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

/** Only what says that it was there is kept, so that it is not taken in again. */
function forget(p: Paths, post: Post): void {
  save(p, { ...post, state: "dropped" });
  for (const file of [post.video, post.cover]) if (file) rmSync(join(dirOf(p, post.id), file), { force: true });
}

// ---------------------------------------------------------------------------
// When

/** How long before its time a video has to be on its way. */
const AHEAD_MS = 15 * 60_000;
const TIMES = ["18:00", "12:00", "15:00", "20:00"];

export interface Calendar {
  posts: Post[];
  settings: Pick<ChannelSettings, "a_day" | "time">;
  timeZone: string;
  now?: number;
}

const goesOut = (post: Post) => (post.state === "sending" || post.state === "sent") && post.privacy === "public";
const dayOf = (post: Post, c: Calendar) => localDate(post.when ?? post.youtube?.at ?? new Date(c.now ?? Date.now()), c.timeZone);

/** Whether another video may go out on a day. */
export function hasRoom(date: string, c: Calendar, except?: string): boolean {
  return c.posts.filter((x) => x.id !== except && goesOut(x) && dayOf(x, c) === date).length < c.settings.a_day;
}

/** The next time that is free: at the usual time if possible. */
export function nextFree(c: Calendar, except?: string): string {
  const now = c.now ?? Date.now();
  const taken = new Set(c.posts.filter((x) => x.id !== except && goesOut(x) && x.when).map((x) => Date.parse(x.when!)));
  const { time } = c.settings;
  for (let day = 0; day < 1000; day++) {
    const date = localDate(new Date(now + day * 86_400_000), c.timeZone);
    if (!hasRoom(date, c, except)) continue;
    // The usual time alone decides whether today is still possible.
    if (day === 0 && instantOf(date, time, c.timeZone).getTime() < now + AHEAD_MS) continue;
    const at = [time, ...TIMES].map((t) => instantOf(date, t, c.timeZone)).find((t) => t.getTime() >= now + AHEAD_MS && !taken.has(t.getTime()));
    if (at) return at.toISOString();
  }
  throw new Error("there is no free day");
}

/** When a video that waits for the owner would go out: at the time that was wished for, if that is still possible. */
export function timeFor(post: Post, c: Calendar): string | null {
  // Only what everybody can see is planned.
  if (post.privacy !== "public") return null;
  if (post.when === null) return hasRoom(localDate(new Date(c.now ?? Date.now()), c.timeZone), c, post.id) ? null : nextFree(c, post.id);
  return timeProblem(post.when, c, post.id) ? nextFree(c, post.id) : post.when;
}

/** The same for all that wait for the owner. Each has a day of its own; what was wished for comes first, then the oldest. */
export function timesFor(c: Calendar): Map<string, string | null> {
  const now = c.now ?? Date.now();
  const waiting = c.posts.filter((x) => x.state === "check").toReversed();
  const wished = (x: Post) => x.when === null || Date.parse(x.when) > now;
  const posts = [...c.posts];
  const times = new Map<string, string | null>();
  for (const post of [...waiting.filter(wished), ...waiting.filter((x) => !wished(x))]) {
    const when = timeFor(post, { ...c, posts });
    times.set(post.id, when);
    posts.push({ ...post, state: "sending", when });
  }
  return times;
}

/** Why a video cannot go out at a time, or null. */
function timeProblem(when: string | null, c: Calendar, except: string): string | null {
  const now = c.now ?? Date.now();
  if (when !== null && !(Date.parse(when) >= now + AHEAD_MS)) return "that is too soon. Choose a time at least 15 minutes from now, or post it now";
  if (when !== null && Date.parse(when) > now + 366 * 86_400_000) return "that is more than a year away";
  const date = localDate(new Date(when ?? now), c.timeZone);
  if (!hasRoom(date, c, except)) return `at most ${c.settings.a_day} a day may go out, and that day is full. Choose another one`;
  return null;
}

const calendar = (o: PostOptions & { timeZone: string }): Calendar => ({ posts: listPosts(o.paths), settings: readSettings(o.paths), timeZone: o.timeZone });

// ---------------------------------------------------------------------------
// What the owner decides

export interface PostChange {
  title?: string;
  description?: string;
  privacy?: Privacy;
  ai?: boolean;
  when?: string | null;
}

export type PostContext = PostOptions & { timeZone: string };

/** Change something about a video. What is on YouTube already is changed there first. */
export async function changePost(o: PostContext, id: string, patch: PostChange): Promise<Post> {
  const post = need(o.paths, id);
  const next = { ...post, ...patch };
  const retimed = patch.when !== undefined && patch.when !== post.when;
  if (retimed) {
    const problem = timeProblem(next.when, calendar(o), id);
    if (problem) throw new Error(problem);
  }
  if (post.state === "sent") {
    if (patch.privacy !== undefined || patch.ai !== undefined) throw new Error("that can only be changed on YouTube now");
    if (retimed && isLive(post)) throw new Error("it is live already");
    const wrong = textProblem(next);
    if (wrong) throw new Error(wrong);
    const pass = await access(o);
    if (next.title !== post.title || next.description !== post.description) await changeText(o, pass, post.youtube!.id, next);
    if (retimed) await changeTime(o, pass, post.youtube!.id, next.when);
  } else if (post.state !== "check") {
    throw new Error(post.state === "sending" ? "it is on its way to YouTube. Wait until it is there" : "the team is working on this video");
  }
  return change(o.paths, id, { ...patch, ...(retimed && next.when === null && post.youtube ? { youtube: { ...post.youtube, at: new Date().toISOString() } } : {}) });
}

/** The owner's yes. From here on `sendPost` does the rest. */
export function approvePost(o: PostContext, id: string, when: string | null): Post {
  const post = need(o.paths, id);
  if (post.state !== "check") throw new Error("that was decided already");
  const c = calendar(o);
  const problem = textProblem(post) ?? (post.privacy === "public" ? timeProblem(when, c, id) : null);
  if (problem) throw new Error(problem);
  return change(o.paths, id, { state: "sending", when: post.privacy === "public" ? when : null, upload: { yes: randomBytes(6).toString("hex"), sent: 0 }, problem: null });
}

export function dropPost(p: Paths, id: string): void {
  const post = need(p, id);
  if (post.state !== "check" && post.state !== "changing") throw new Error("it is on its way to YouTube already");
  forget(p, post);
}

/**
 * After YouTube is disconnected, nothing it told is kept: what was posted is only there from then
 * on. What was on its way waits for the owner again.
 */
export function forgetSent(p: Paths): void {
  for (const post of listPosts(p)) {
    if (post.state === "sent") forget(p, { ...post, youtube: undefined });
    if (post.state === "sending") save(p, { ...post, state: "check", upload: undefined });
  }
}

/** A backup can be from before a video arrived, so what was on its way then is never sent by itself. */
export function holdSending(p: Paths): void {
  for (const post of listPosts(p)) {
    if (post.state === "sending") save(p, { ...post, state: "check", upload: undefined, problem: "It was on its way when this backup was made. Look at your videos on YouTube before you post it again" });
  }
}

export const askedForChanges = (p: Paths, id: string): Post => change(p, id, { state: "changing" });

/** Stop an upload, or delete a planned video from YouTube before it goes live. It waits for the owner again. */
export async function takeBack(o: PostOptions, id: string): Promise<void> {
  const post = need(o.paths, id);
  if (post.state === "changing") return void change(o.paths, id, { state: "check" });
  if (post.state === "sent") {
    if (isLive(post)) throw new Error("it is live already. You can delete it on YouTube");
    await deleteVideo(o, await access(o), post.youtube!.id);
  } else if (post.state !== "sending") {
    throw new Error("it is not on its way to YouTube");
  }
  change(o.paths, id, { state: "check", upload: undefined, youtube: undefined });
}

// ---------------------------------------------------------------------------
// Sending

/** A video that is this late still goes out. Any later, the owner chooses a new time. */
const LATE_MS = 60 * 60_000;

/**
 * Upload a video the owner said yes to, from where it stopped. It throws only if YouTube cannot be
 * reached, and can then be called again. With any other problem the video goes back to the owner.
 */
export async function sendPost(o: PostContext, id: string): Promise<void> {
  const { paths } = o;
  const post = need(paths, id);
  if (post.state !== "sending" || !post.upload) return;
  const { yes } = post.upload;
  /** The owner can take it back at any time, and say yes again to something else. */
  const wanted = () => {
    const now = readPost(paths, id);
    return now?.state === "sending" && now.upload?.yes === yes;
  };
  const note = (upload: Omit<NonNullable<Post["upload"]>, "yes">) => void (wanted() && change(paths, id, { upload: { yes, ...upload } }));
  const arrived = async (video: string): Promise<void> => {
    if (!wanted()) return deleteVideo(o, await access(o), video);
    change(paths, id, { state: "sent", upload: undefined, youtube: { id: video, at: new Date().toISOString() } });
    const cover = coverFile(paths, post);
    // Without it, YouTube takes a picture from the video.
    if (cover) await setCover(o, await access(o), video, readFileSync(cover), cover.endsWith("png") ? "image/png" : "image/jpeg").catch(() => {});
  };
  try {
    const file = videoFile(paths, post);
    const size = statSync(file).size;
    let { to, sent } = post.upload;
    if (to) {
      const s = await uploadState(o, await access(o), to, size);
      if ("id" in s) return await arrived(s.id);
      if ("gone" in s) {
        // Never send it a second time if the first one may have arrived.
        if (post.upload.last) throw new GoogleError("The connection broke at the very end, and YouTube does not say whether the video arrived. Look at your videos on YouTube before you post it again");
        to = undefined;
        sent = 0;
      } else sent = s.sent;
    }
    if (post.when && Date.parse(post.when) < Date.now() - LATE_MS) throw new GoogleError("The office was closed at the time you chose, so it did not go out. Choose a new time");
    if (!to) {
      to = await startUpload(o, await access(o), { ...post, kids: readSettings(paths).kids }, size);
      note({ to, sent });
    }
    while (wanted()) {
      note({ to, sent, last: sent + PART >= size });
      const s = await sendPart(o, await access(o), to, file, sent, size);
      if ("id" in s) return await arrived(s.id);
      if ("gone" in s || s.sent <= sent) throw new GoogleError("YouTube did not take the video", "unreachable");
      sent = s.sent;
      note({ to, sent });
    }
  } catch (e) {
    if (e instanceof GoogleError && e.problem === "unreachable") throw e;
    if (wanted()) change(paths, id, { state: "check", upload: undefined, problem: (e as Error).message });
  }
}
