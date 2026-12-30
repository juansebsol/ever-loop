import Anthropic from "@anthropic-ai/sdk";
import { NUMBERS_PATH } from "../anthropic/film.ts";
import { localDate } from "../budget/dates.ts";
import { floorIdOf } from "../config/load.ts";
import { listScripts } from "../desk/scripts.ts";
import { RemoteMemoryBackend } from "../memory/backend.ts";
import type { Paths } from "../paths.ts";
import { readAllStates, readState, writeState } from "../state.ts";
import { access, readSettings, stepOf } from "./channel.ts";
import { isLive, listPosts, type Post, type PostContext } from "./posts.ts";
import { readVideos } from "./youtube.ts";

/**
 * How a team's videos do, told to the team before it makes the next one. Only
 * if the owner turned that on, because these numbers come from their account at
 * YouTube. They are written into the notes of a job when it starts, and deleted there when
 * the owner turns it off or disconnects, or else before YouTube's 30 days are over.
 */

/** Earlier numbers say little. */
const OUT_FOR_MS = 2 * 86_400_000;
const KEEP_MS = 28 * 86_400_000;
const MOST = 30;

/** Whether the owner lets the teams see them, and YouTube can be asked. */
export function tellsNumbers(p: Paths): boolean {
  try {
    const c = readSettings(p);
    return c.numbers === true && stepOf(c) === "ready";
  } catch {
    return false; // the page about the channel says what is wrong
  }
}

/** The videos of a floor that have been out long enough, the newest first. */
const oldEnough = (p: Paths, floor: string, now = Date.now()): Post[] =>
  listPosts(p)
    .filter((x) => x.from && x.youtube && isLive(x, now - OUT_FOR_MS) && Date.parse(x.youtube.at) <= now - OUT_FOR_MS && floorIdOf(p, x.from.topic) === floor)
    .toSorted((a, b) => outSince(b).localeCompare(outSince(a)))
    .slice(0, MOST);

const outSince = (x: Post): string => x.when ?? x.youtube!.at;

/** What the team reads, or null if there is nothing to tell yet. */
export async function numbersOf(o: PostContext, floor: string): Promise<string | null> {
  const posts = oldEnough(o.paths, floor);
  if (!posts.length) return null;
  const facts = await readVideos(o, await access(o), posts.map((x) => x.youtube!.id));
  const there = posts.filter((x) => facts.has(x.youtube!.id));
  if (!there.length) return null;
  const cell = (s: string) => s.replace(/[|\s]+/g, " ").trim();
  const n = (x: number | null) => (x === null ? "hidden" : String(x));
  const day = (iso: string) => localDate(new Date(iso), o.timeZone);
  const rows = there.map((x) => {
    const f = facts.get(x.youtube!.id)!;
    return `| ${cell(x.title)} | ${day(outSince(x))} | ${n(f.views)} | ${n(f.likes)} | ${n(f.comments)} |`;
  });
  const scripts = listScripts(o.paths);
  const began = there.flatMap((x) => {
    const own = scripts.filter((s) => s.from.topic === x.from!.topic);
    const first = (own.find((s) => s.title === x.title) ?? (own.length === 1 ? own[0] : undefined))?.shots[0];
    return first ? [`- ${cell(x.title)}: ${[first.see && `you see ${cell(first.see)}`, first.say && `you hear "${cell(first.say)}"`].filter(Boolean).join(", ")}`] : [];
  });
  return `# How this team's earlier videos did

Read from YouTube on ${day(new Date().toISOString())}, for the videos of this team that have been out for two days or more. The owner allowed that. The numbers stay in this file: do not copy them, and do not calculate anything from them. EverLoop deletes the file again.

| Video | Out since | Views | Likes | Comments |
|---|---|---|---|---|
${rows.join("\n")}
${began.length ? `\n## How they began\n\nFrom the scripts that were handed in, not from YouTube.\n\n${began.join("\n")}\n` : ""}
A few videos prove nothing, and an older one had more time. Look for what the better ones have in common, such as how they begin, and try one thing at a time.
`;
}

/** Tell the team of a job. If YouTube cannot be asked now, it starts without them. */
export async function giveNumbers(o: PostContext & { client: Anthropic }, topic: string, floor: string): Promise<void> {
  if (!tellsNumbers(o.paths)) return;
  const text = await numbersOf(o, floor).catch(() => null);
  if (!text) return;
  const state = readState(o.paths, topic);
  // Written down first, so that they are deleted also if something breaks here.
  writeState(o.paths, topic, { ...state, numbers_at: new Date().toISOString() });
  await new RemoteMemoryBackend(o.client, state.memory_store_id!).write(NUMBERS_PATH, text);
}

/** Where numbers are now. */
export interface Given {
  topic: string;
  store: string;
  at: string;
}

export const numbersGiven = (p: Paths): Given[] =>
  readAllStates(p).flatMap(({ topic, state }) => (state.numbers_at && state.memory_store_id ? [{ topic, store: state.memory_store_id, at: state.numbers_at }] : []));

/** Delete them from the notes of a job, with everything that Anthropic keeps of earlier versions. */
export async function takeNumbers(client: Anthropic, store: string): Promise<void> {
  try {
    await new RemoteMemoryBackend(client, store).erase(NUMBERS_PATH);
  } catch (e) {
    if (!(e instanceof Anthropic.NotFoundError)) throw e; // else the notes themselves are gone
  }
}

/** Delete what may not be there any more. What cannot be deleted now stays on the list for the next time. */
export async function tidyNumbers(o: { client: Anthropic; paths: Paths }, now = Date.now()): Promise<void> {
  const allowed = tellsNumbers(o.paths);
  for (const { topic, store, at } of numbersGiven(o.paths)) {
    if (allowed && now - Date.parse(at) < KEEP_MS) continue;
    try {
      await takeNumbers(o.client, store);
      // A job may have started meanwhile, with new ones.
      const state = readState(o.paths, topic);
      if (state.numbers_at === at) writeState(o.paths, topic, { ...state, numbers_at: undefined });
    } catch {
      // Anthropic cannot be reached.
    }
  }
}
