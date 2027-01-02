import { createWriteStream, existsSync, mkdirSync, renameSync } from "node:fs";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { SessionSpend } from "./budget/ledger.ts";
import type { Work } from "./config/schema.ts";
import { forGames } from "./anthropic/game.ts";
import type { Picked } from "./anthropic/site.ts";
import { approvalOf } from "./builds.ts";
import type { LoadedProject } from "./config/load.ts";
import { Activity, SESSION_EVENTS } from "./cli/live/activity.ts";
import { clean } from "./cli/live/text.ts";
import { lineOf, newestOutputs, OUTPUTS_BETA, textOf, type Output } from "./handin.ts";
import { projectStateDir, type Paths } from "./paths.ts";
import { readState, writeState } from "./state.ts";

/**
 * What a session made, so that the owner sees it on one page when the team is
 * done. The manager says what it is in `result.json`, beside the files in the
 * outputs, because it knows what was asked for: a finished website and a design
 * for one leave the same kind of pictures. Without that file, as in older
 * sessions, the names of the files have to do. What the manager is told is in
 * `prompts/shared-result.md`, and for a game in `src/anthropic/game.ts`.
 */

export const RESULT_FILE = "result.json";
export const RESULT_KINDS = ["website", "tool", "design", "scripts", "video", "report", "text", "pictures", "files", "game"] as const;
export type ResultKind = (typeof RESULT_KINDS)[number];

/** One screen at the width of a computer, of a phone, or both. */
export interface Look<F = Output> {
  name: string;
  wide: F | null;
  tall: F | null;
}

export interface Made {
  /** Null: nothing but the brief, or not even that. */
  kind: ResultKind | null;
  /** The manager said so itself. */
  said: boolean;
  /** What the manager wants the owner to know. */
  note: string | null;
  looks: Look[];
  /** The designs the owner can choose from. */
  designs: Array<{ name: string; looks: Look[] }>;
  /** The designs are pictures of ideas, and nothing of them is built. */
  drawn: boolean;
  /** What there is to read, the most important first. Without any, the brief. */
  texts: Output[];
  videos: Output[];
  /** Everything else that is for the owner. */
  files: Output[];
}

const saidSchema = z.object({
  kind: z.enum(RESULT_KINDS),
  note: textOf(1200).nullish().catch(null),
  files: z.array(z.string()).max(60).nullish().catch(null),
  choices: z.array(z.object({ name: lineOf(40).refine((s) => s !== ""), files: z.array(z.string()).max(40) })).max(8).nullish().catch(null),
  drawn: z.boolean().nullish().catch(null),
});

const typeOf = (name: string) => extname(name).slice(1).toLowerCase();
/** What a browser shows without running anything in it. An SVG could. */
export const PICTURES: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
export const VIDEOS: ReadonlySet<string> = new Set(["mp4", "mov", "webm"]);
const TEXTS: ReadonlySet<string> = new Set(["md", "txt"]);
/** What EverLoop itself reads, and what the owner finds elsewhere. */
const OURS = /^(result|media-use)\.json$|^(post|script|ideas)-[\w.-]+\.json$|^session-report\.(md|json)$|\.bundle$/;
const PHONE = /[-_ ](phone|mobile)$/i;
const COMPUTER = /[-_ ](computer|desktop)$/i;
/** Sketches that belong to a plan, and samples. */
const SKETCH = /^(style|sample)[-_]/i;
const SCREEN = /^screen[-_]/i;

const stem = (name: string) => name.slice(0, name.length - extname(name).length);

/** Pictures of the same screen at two widths belong together. */
export function looksOf(pictures: Output[]): Look[] {
  const looks = new Map<string, Look>();
  for (const f of pictures) {
    const at = stem(f.name);
    const phone = PHONE.test(at);
    const base = at.replace(PHONE, "").replace(COMPUTER, "");
    const words = base.replace(SCREEN, "").replace(SKETCH, "").replace(/[-_]+/g, " ").trim() || base;
    const found = looks.get(base);
    const look = found ?? { name: words.charAt(0).toUpperCase() + words.slice(1), wide: null, tall: null };
    if (phone) look.tall ??= f;
    else look.wide ??= f;
    if (!found) looks.set(base, look);
  }
  return [...looks.values()];
}

/** `work`: what the floor is for that it comes from. `games`: it makes nothing else. */
export function whatIsIt(outputs: Output[], said: unknown, work: Work, games = false): Made {
  const software = work === "software";
  const all = outputs.filter((f) => !OURS.test(f.name));
  const kindOf = (types: ReadonlySet<string>, among = all) => among.filter((f) => types.has(typeOf(f.name)));
  const parsed = saidSchema.safeParse(said);
  const word = parsed.success ? parsed.data : null;
  // Named with a folder now and then, although the outputs have none.
  const named = (names: string[]) => names.flatMap((n) => all.find((f) => f.name === n.split("/").at(-1)) ?? []);
  const shown = [...new Set(named(word?.files ?? []))];
  /** What the manager named comes first. Everything else only counts where it named nothing of the kind. */
  const pick = (types: ReadonlySet<string>) => {
    const mine = kindOf(types, shown);
    return mine.length ? mine : kindOf(types);
  };

  const pictures = pick(PICTURES);
  const videos = pick(VIDEOS);
  const texts = kindOf(TEXTS, shown).length ? kindOf(TEXTS, shown) : kindOf(TEXTS).sort((a, b) => b.size - a.size);
  const sketches = pictures.filter((f) => SKETCH.test(f.name));
  const screens = pictures.filter((f) => SCREEN.test(f.name));
  const others = all.filter((f) => !pictures.includes(f) && !videos.includes(f) && !texts.includes(f) && ![PICTURES, VIDEOS].some((t) => t.has(typeOf(f.name))));

  const brief = outputs.find((f) => f.name === "session-report.md");
  const scripts = outputs.some((f) => /^script-/.test(f.name));
  /** What the manager says counts only if there is something to show for it. */
  const there: Partial<Record<ResultKind, boolean>> = { design: pictures.length > 0, scripts: scripts || texts.length > 0, video: videos.length > 0, report: texts.length > 0 || brief !== undefined, text: texts.length > 0, pictures: pictures.length > 0, files: others.length > 0 };
  const kind: ResultKind | null =
    // Research writes a brief for the owner. Its other files are for the next session.
    work === "research" ? (brief ? "report" : null)
    : word && there[word.kind] !== false ? word.kind
    : videos.length ? "video"
    : scripts ? "scripts"
    : software && screens.length ? (games ? "game" : "website")
    : software && sketches.length ? "design"
    : texts.length ? "text"
    : pictures.length ? "pictures"
    : others.length ? "files"
    : brief ? "report"
    : null;

  let designs = (word?.choices ?? []).map((c) => ({ name: c.name, looks: looksOf(kindOf(PICTURES, named(c.files))) })).filter((d) => d.looks.length > 0);
  if (kind === "design" && !designs.length) {
    // "style-a-phone.png" and "style-a-computer.png" are design A.
    designs = looksOf(sketches.length ? sketches : pictures).map((look) => ({ name: look.name.length === 1 ? `Design ${look.name}` : look.name, looks: [look] }));
  }
  // The final screens are the result, not the sketches they began with.
  const final = shown.length || !screens.length ? pictures : screens;
  return { kind, said: word !== null, note: word?.note || null, looks: looksOf(final), designs, drawn: kind === "design" && designs.length > 0 && word?.drawn === true, texts: brief && (work === "research" || !texts.length) ? [brief] : texts, videos, files: others };
}

/** What a session left for the owner, as far as it is known now. Costs nothing. */
export async function readMade(client: Anthropic, session: string, work: Work, games = false): Promise<{ made: Made; outputs: Output[] }> {
  const newest = await newestOutputs(client, session);
  const outputs = [...newest.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const own = newest.get(RESULT_FILE);
  let said: unknown = null;
  if (own && own.size < 200_000) {
    try {
      said = JSON.parse(await (await client.beta.files.download(own.id, { betas: [OUTPUTS_BETA] })).text());
    } catch {
      // The files tell enough.
    }
  }
  return { made: whatIsIt(outputs, said, work, games), outputs };
}

/**
 * The designs that came with a plan, if there are several and the owner has to
 * pick one. A session that was stopped at once left nothing, so a few before
 * it are looked at, too.
 */
export async function designsToPick(client: Anthropic, sessions: SessionSpend[], project: LoadedProject): Promise<Picked[]> {
  if (approvalOf(project) !== "needed") return [];
  const { name, work } = project.config;
  for (const s of sessions.filter((x) => x.topic === name).slice(0, 4)) {
    const { made } = await readMade(client, s.id, work, forGames(project.config));
    if (made.kind) return made.designs.length > 1 ? made.designs.map((d) => pickedOf(made, d)) : [];
  }
  return [];
}

/** One of the designs, with the names of the files that show it. */
export const pickedOf = (made: Pick<Made, "drawn">, d: Made["designs"][number]): Picked => ({ name: d.name, pictures: d.looks.flatMap((l) => [l.wide, l.tall].flatMap((f) => f?.name ?? [])), ...(made.drawn ? { drawn: true } : {}) });

export interface Ending {
  /** What stopped the team before it was done. Null: it finished on its own. */
  early: Activity["cutOff"];
  at: string | null;
  /** What the manager said last, in short. */
  said: string | null;
}

/** How a session ended. Its last few events tell that. */
export async function readEnding(client: Anthropic, session: string): Promise<Ending> {
  const last: Parameters<Activity["add"]>[0][number][] = [];
  for await (const e of client.beta.sessions.events.list(session, { types: SESSION_EVENTS, order: "desc", limit: 50 })) {
    if (last.push(e) === 50) break;
  }
  last.reverse();
  const activity = new Activity();
  activity.add(last);
  const said = activity.updates.findLast((u) => u.who === "Manager");
  const end = last.findLast((e) => e.type === "session.status_idle" || e.type === "session.status_terminated");
  return { early: activity.cutOff, at: end?.processed_at ?? null, said: said ? inShort(said) : null };
}

/** The headline of a message, and as much of what follows as fits into two lines. */
function inShort({ headline, more }: { headline: string; more: string }): string {
  let text = /[.!?]$/.test(headline) ? headline : `${headline}.`;
  for (const s of more.split(/(?<=[.!?])\s+/)) {
    if (!s || text.length + s.length > 240) break;
    text += ` ${s}`;
  }
  return text;
}

const MAX_TEXT = 400_000;

/** A text of the team, to show it. Null: it is too long for a page. */
export async function readText(client: Anthropic, f: Output): Promise<string | null> {
  if (f.size > MAX_TEXT) return null;
  return clean(await (await client.beta.files.download(f.id, { betas: [OUTPUTS_BETA] })).text());
}

const under = new Map<string, Promise<string>>();

/** Keep a copy of a file here, and say where. A better version has another id, so a copy never gets old. */
export function keepOutput(client: Anthropic, paths: Paths, topic: string, session: string, f: Output): Promise<string> {
  const dir = join(projectStateDir(paths, topic), "sessions", session, "shown");
  const type = typeOf(f.name).replace(/[^a-z0-9]/g, "");
  const file = join(dir, `${f.id.replace(/[^\w-]/g, "")}${type && `.${type}`}`);
  if (existsSync(file)) return Promise.resolve(file);
  const now =
    under.get(file) ??
    (async () => {
      mkdirSync(dir, { recursive: true });
      const r = await client.beta.files.download(f.id, { betas: [OUTPUTS_BETA] });
      // Videos are too large to hold in memory, and half a file must not look like a whole one.
      await pipeline(Readable.fromWeb(r.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(`${file}.part`));
      renameSync(`${file}.part`, file);
      return file;
    })().finally(() => under.delete(file));
  under.set(file, now);
  return now;
}

// ---- What the owner has looked at ----

/** A session that went on after the owner looked has something new to show. */
const markOf = (s: Pick<SessionSpend, "id" | "continued">) => `${s.id} ${s.continued.length}`;

export const isSeen = (p: Paths, s: SessionSpend): boolean => readState(p, s.topic!).seen_result === markOf(s);

export function markSeen(p: Paths, s: SessionSpend): void {
  if (!isSeen(p, s)) writeState(p, s.topic!, { ...readState(p, s.topic!), seen_result: markOf(s) });
}

/** The checklist of a plan: how much of it is ticked, and what is not. */
export function checklistOf(done: string | null): { done: number; of: number; open: string[] } | null {
  const items = [...(done ?? "").matchAll(/^\s*[-*] \[([ xX])\]\s+(.+)$/gm)];
  if (!items.length) return null;
  const open = items.filter((m) => m[1] === " ").map((m) => m[2]!.replace(/\*\*|`/g, "").trim());
  return { done: items.length - open.length, of: items.length, open };
}
