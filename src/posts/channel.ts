import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CONNECTIONS, forgetPass, GoogleError, keepPass, keyInUse, parseKey, passFor, signIn, signOut, type Net, type SigningIn } from "../google.ts";
import { readConnection as readColab } from "../colab/connection.ts";
import type { Paths } from "../paths.ts";
import { readChannel, YOUTUBE_PERMISSION } from "./youtube.ts";

/**
 * The owner's YouTube channel. Whoever runs EverLoop connects their own. The
 * sign-in stays in `.everloop/youtube.json` on this computer, which git
 * ignores and only this user can read: no agent gets it, and nothing about it
 * goes to Anthropic. The team hands in videos, and EverLoop posts them.
 */

const schema = z
  .object({
    key: z.object({ id: z.string(), secret: z.string(), project: z.string() }).optional(),
    refresh: z.string().optional(),
    /** Google does not accept the sign-in any more. */
    ended: z.boolean().optional(),
    /** Null if the account has none. Missing until YouTube is turned on for the key. */
    channel: z.object({ id: z.string(), title: z.string() }).nullable().optional(),
    /** The owner finished the last step. */
    connected: z.boolean().default(false),
    /** How many videos may go out in a day. */
    a_day: z.number().int().min(1).max(3).default(1),
    /** When a video goes out if nobody chooses another time. */
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("18:00"),
    kids: z.boolean().default(false),
    /** Post what the team hands in without asking the owner. */
    unasked: z.boolean().default(false),
    /** The floors whose teams hand in videos. */
    floors: z.array(z.string()).default([]),
  })
  .strict();

export type ChannelSettings = z.infer<typeof schema>;

export interface PostOptions extends Net {
  paths: Paths;
}

const fileOf = (p: Paths) => join(p.state, CONNECTIONS.youtube);

export function readSettings(p: Paths): ChannelSettings {
  if (!existsSync(fileOf(p))) return schema.parse({});
  let found;
  try {
    found = schema.safeParse(JSON.parse(readFileSync(fileOf(p), "utf8")));
  } catch {
    // Not even JSON.
  }
  if (!found?.success) throw new GoogleError(`${fileOf(p)} cannot be read. Delete it, and connect YouTube again`);
  return found.data;
}

function save(p: Paths, c: ChannelSettings): ChannelSettings {
  mkdirSync(p.state, { recursive: true });
  const tmp = `${fileOf(p)}.tmp`;
  writeFileSync(tmp, JSON.stringify(c, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600); // the mode above counts only for a new file
  renameSync(tmp, fileOf(p));
  return c;
}

const change = (p: Paths, patch: Partial<ChannelSettings>) => save(p, { ...readSettings(p), ...patch });

/** What the owner has to do next. */
export type ChannelStep = "key" | "sign-in" | "youtube" | "limit" | "ready";

export function stepOf(c: ChannelSettings): ChannelStep {
  if (!c.key) return "key";
  if (!c.refresh || c.ended) return "sign-in";
  if (!c.channel) return "youtube";
  return c.connected ? "ready" : "limit";
}

/** Whether videos can go out now. */
export function isReady(p: Paths): boolean {
  try {
    return stepOf(readSettings(p)) === "ready";
  } catch {
    return false; // the page about the channel says what is wrong
  }
}

/** Whether the team of a floor hands in videos. A sign-in that has ended does not change the team. */
export function handsIn(p: Paths, floor: string): boolean {
  try {
    const c = readSettings(p);
    return c.connected && c.floors.includes(floor);
  } catch {
    return false; // the page about the channel says what is wrong
  }
}

// ---------------------------------------------------------------------------
// Connecting

/** Take the file the owner downloaded from Google. */
export function saveKey(p: Paths, text: string): void {
  const key = parseKey(text);
  if (readSettings(p).connected) throw new GoogleError("YouTube is connected already. Disconnect it first to use another key");
  save(p, schema.parse({ key }));
}

/** Whether there is a key for GPU time that can be used here too. */
export function otherKey(p: Paths) {
  try {
    return readColab(p).key ?? null;
  } catch {
    return null;
  }
}

/** Only the Google account that made the key can sign in with it, so this is for a channel of the same account. */
export function useOtherKey(p: Paths): void {
  const key = otherKey(p);
  if (!key) throw new GoogleError("There is no key for GPU time");
  if (readSettings(p).connected) throw new GoogleError("YouTube is connected already");
  save(p, schema.parse({ key }));
}

/** A pass for the channel that is good for a few more minutes at least. */
export async function access(o: PostOptions): Promise<string> {
  const { key, refresh, ended } = readSettings(o.paths);
  if (!key || !refresh) throw new GoogleError("YouTube is not connected", "signed-out");
  try {
    const pass = await passFor(o, YOUTUBE_PERMISSION, key, refresh);
    if (ended) change(o.paths, { ended: undefined });
    return pass.access;
  } catch (e) {
    if (e instanceof GoogleError && e.problem === "signed-out") change(o.paths, { ended: true });
    throw e;
  }
}

/** Open the way to Google's sign-in page. */
export async function startSignIn(o: PostOptions): Promise<SigningIn> {
  const { key } = readSettings(o.paths);
  if (!key) throw new GoogleError("There is no key from Google yet");
  const way = await signIn(o, YOUTUBE_PERMISSION, key);
  const done = way.done.then(async (t) => {
    // YouTube may still be off for this key. That is the next step then, not a failed sign-in.
    const channel = await readChannel(o, t.access).catch((e: unknown) => {
      if (e instanceof GoogleError && e.problem === "off") return undefined;
      throw e;
    });
    // Videos planned for one channel must not end up on another.
    const { connected, channel: before } = readSettings(o.paths);
    if (connected && before && channel && channel.id !== before.id) throw new GoogleError(`That is the channel ${channel.title}, not ${before.title}. Sign in with that one, or disconnect it first`);
    keepPass(t);
    change(o.paths, { refresh: t.refresh, ended: undefined, ...(connected ? {} : { channel }) });
    return t;
  });
  done.catch(() => {});
  return { ...way, done };
}

/** Ask YouTube whose channel it is, once it is turned on for the key. */
export async function findChannel(o: PostOptions): Promise<ChannelSettings> {
  return change(o.paths, { channel: await readChannel(o, await access(o)) });
}

/** What the owner can set about the channel. */
export type ChannelChoice = Partial<Pick<ChannelSettings, "a_day" | "time" | "kids" | "unasked" | "floors">>;

export function connect(p: Paths, choice: ChannelChoice): ChannelSettings {
  if (stepOf(readSettings(p)) !== "limit") throw new GoogleError("Sign in to Google first");
  return save(p, schema.parse({ ...readSettings(p), ...choice, connected: true, unasked: false }));
}

export function changeChannel(p: Paths, choice: ChannelChoice): ChannelSettings {
  if (!readSettings(p).connected) throw new GoogleError("YouTube is not connected");
  return save(p, schema.parse({ ...readSettings(p), ...choice }));
}

/** Google forgets the sign-in at once, and so does this computer. */
export async function disconnect(o: PostOptions): Promise<void> {
  const { key, refresh } = readSettings(o.paths);
  if (refresh) {
    // Google would end the sign-in for GPU time too.
    if (!keyInUse(o.paths, key!, "colab")) await signOut(o, refresh).catch(() => {}); // Google's own page can end it too
    forgetPass(refresh);
  }
  rmSync(fileOf(o.paths), { force: true });
}
