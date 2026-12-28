import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { toFile } from "@anthropic-ai/sdk";
import { z } from "zod";
import { localDate } from "../budget/dates.ts";
import { isActive, type SessionSpend } from "../budget/ledger.ts";
import { collect } from "../handin.ts";
import type { Paths } from "../paths.ts";
import { fingerprint, type SessionMedia } from "../anthropic/resources.ts";
import { changeMedia, MediaError, readMedia, servicesOn, vaultForSession, type MediaOptions } from "./connection.ts";
import { KINDS, offerOf, OFFERS, priceText, SERVICE_TEXT, TRY, TRY_USD, type MediaKind, type OfferId } from "./offers.ts";
import { tryClip } from "./google.ts";

/**
 * What the teams make with the service, and what that costs. The service tells
 * no app how much is left, so EverLoop counts: `tools/media.py` writes down
 * every call in the outputs of its session, and that is read here. Until a
 * session has ended and its list was read, the whole amount it was given counts.
 */

/** Under this name instead of a session: what the owner tried out. */
const OWNER = "owner";
const KEEP_DAYS = 100;
/** Files can appear a little after a session has ended. */
const AFTER_END_MS = 60_000;

const callSchema = z.object({ id: z.string().max(40), allowance: z.string().max(40), at: z.iso.datetime(), with: z.string().max(40), usd: z.number().min(0).max(100), seconds: z.number().min(0).max(60).nullable() });
type Call = z.infer<typeof callSchema>;

const givenSchema = z.object({ id: z.string(), usd: z.number(), at: z.string() });
const fileSchema = z.record(
  z.string(),
  z.object({
    topic: z.string().nullable(),
    /** The amounts it got. Only the last one counts: what was left of an earlier one is gone. */
    given: z.array(givenSchema).default([]),
    calls: z.array(callSchema).default([]),
    /** How the session was when its list was read for good. */
    read: z.string().optional(),
  }),
);
type Uses = z.infer<typeof fileSchema>;
type Use = Uses[string];

const fileOf = (p: Paths) => join(p.state, "media-use.json");

function readUses(p: Paths): Uses {
  if (!existsSync(fileOf(p))) return {};
  try {
    return fileSchema.parse(JSON.parse(readFileSync(fileOf(p), "utf8")));
  } catch {
    // Never taken for an empty one: that would forget what was spent.
    throw new MediaError(`${fileOf(p)} cannot be read. Somebody may have changed it`);
  }
}

/** Read, change and write in one go, because several things can be under way at once. */
function edit(p: Paths, session: string, topic: string | null, how: (u: Use) => void): void {
  const uses = readUses(p);
  how((uses[session] ??= { topic, given: [], calls: [] }));
  const since = Date.now() - KEEP_DAYS * 86_400_000;
  const kept = Object.entries(uses).filter(([, u]) => [...u.given, ...u.calls].some((x) => Date.parse(x.at) > since));
  mkdirSync(p.state, { recursive: true });
  writeFileSync(`${fileOf(p)}.tmp`, JSON.stringify(Object.fromEntries(kept), null, 2) + "\n");
  renameSync(`${fileOf(p)}.tmp`, fileOf(p));
}

const stateOf = (s: SessionSpend) => `${s.status} ${s.continued.length} ${s.listCostUsd}`;
const sum = (calls: Call[]) => calls.reduce((n, c) => n + c.usd, 0);
/** What is left of the last amount a session got. */
function rest(u: Use | undefined): number {
  const last = u?.given.at(-1);
  return last ? Math.max(0, last.usd - sum(u!.calls.filter((c) => c.allowance === last.id))) : 0;
}

export interface MediaUse {
  /** Of this calendar month. */
  used: number;
  /** What sessions may still spend, or did without it being known yet. */
  reserved: number;
  limit: number;
  left: number;
  /** `many`: seconds of clips, or how many pictures and songs. */
  byKind: Record<MediaKind, { usd: number; many: number }>;
  /** The topics and jobs it went to, the most expensive first. Null: the owner tried it out. */
  by: Array<{ topic: string | null; usd: number }>;
}

/** `except`: a session whose amount is about to change. */
export function mediaUse(p: Paths, sessions: SessionSpend[], timeZone: string, opts: { except?: string; now?: Date } = {}): MediaUse {
  const month = localDate(opts.now ?? new Date(), timeZone).slice(0, 7);
  const byKind: MediaUse["byKind"] = { clips: { usd: 0, many: 0 }, pictures: { usd: 0, many: 0 }, music: { usd: 0, many: 0 } };
  const by = new Map<string | null, number>();
  let reserved = 0;
  for (const [id, u] of Object.entries(readUses(p))) {
    for (const c of u.calls.filter((x) => localDate(x.at, timeZone).startsWith(month))) {
      if (!c.usd) continue;
      const kind = byKind[Object.hasOwn(OFFERS, c.with) ? offerOf(c.with as OfferId).kind : "clips"];
      kind.usd += c.usd;
      kind.many += c.seconds ?? 1;
      by.set(u.topic, (by.get(u.topic) ?? 0) + c.usd);
    }
    const s = sessions.find((x) => x.id === id);
    const settled = id === OWNER || (s ? !isActive(s) && u.read === stateOf(s) : u.read !== undefined);
    // One whose list was never found does not block the months after.
    const counts = (s && isActive(s)) || (!settled && localDate(u.given.at(-1)?.at ?? new Date(0), timeZone).startsWith(month));
    if (counts && id !== opts.except) reserved += rest(u);
  }
  const used = KINDS.reduce((n, k) => n + byKind[k].usd, 0);
  const limit = readMedia(p).google?.limit ?? 0;
  return { used, reserved, limit, left: Math.max(0, limit - used - reserved), byKind, by: [...by].map(([topic, usd]) => ({ topic, usd })).sort((a, b) => b.usd - a.usd) };
}

export interface UseOptions {
  client: Anthropic;
  paths: Paths;
  /** The recent sessions of EverLoop. */
  sessions: SessionSpend[];
}

/** Whether something about a session is not known yet. */
export function worthReading(p: Paths, sessions: SessionSpend[]): boolean {
  if (!sessions.some((s) => s.media)) return false;
  const uses = readUses(p);
  return sessions.some((s) => s.media && (isActive(s) || uses[s.id]?.read !== stateOf(s)));
}

let reading: Promise<unknown> = Promise.resolve();

/** Read what sessions have made since the last time. One at a time, because all of them write the same file. */
export function readMediaUse(o: UseOptions): Promise<void> {
  const next = reading.then(() => readAll(o));
  reading = next.catch(() => {});
  return next;
}

async function readAll({ client, paths, sessions }: UseOptions): Promise<void> {
  const uses = readUses(paths);
  for (const s of sessions) {
    if (!s.media || (!isActive(s) && uses[s.id]?.read === stateOf(s))) continue;
    let found: Call[] = [];
    let whole = true;
    await collect(client, { id: s.id, topic: s.topic ?? "" }, new Set(), [
      {
        files: /^media-use\.json$/,
        known: [],
        async take({ said }) {
          const list = z.object({ calls: z.array(z.unknown()).max(5000) }).parse(said).calls;
          found = list.flatMap((c) => callSchema.safeParse(c).data ?? []);
          whole = found.length === list.length;
        },
        refused: () => void (whole = false),
      },
    ]);
    const over = !isActive(s) && whole && Date.now() - Date.parse(s.updatedAt ?? s.createdAt) > AFTER_END_MS;
    if (!found.length && !over) continue;
    edit(paths, s.id, s.topic, (u) => {
      // One that cost nothing after all is still in the list, with 0.
      const calls = new Map([...u.calls, ...found.map((c) => ({ ...c, usd: costOf(c) }))].map((c) => [c.id, c]));
      u.calls = [...calls.values()];
      if (over) u.read = stateOf(s);
    });
  }
}

/** By our own prices, because the list comes from the sandbox. */
function costOf(c: Call): number {
  if (!c.usd) return 0;
  if (!Object.hasOwn(OFFERS, c.with)) return c.usd;
  const { kind, usd } = offerOf(c.with as OfferId);
  return Math.round(usd * (kind === "clips" ? (c.seconds ?? 0) : 1) * 10_000) / 10_000;
}

// ---------------------------------------------------------------------------
// For a session

/** In the memory of a topic or job. `tools/media.py` reads it. */
export const ALLOWANCE_PATH = "/state/media.json";

export interface Allowance {
  id: string;
  usd: number;
}

export const newAllowance = (usd: number): Allowance => ({ id: randomBytes(6).toString("hex"), usd });

/** What the program in the sandbox has to know. It gets only what somebody on the team uses. */
export function renderAllowance(a: Allowance, offers: OfferId[]): string {
  const known = Object.fromEntries([...new Set(offers)].map((id) => [id, (({ title: _, detail: __, ...o }) => o)(offerOf(id))]));
  return JSON.stringify({ ...a, offers: known }, null, 2) + "\n";
}

/** Why a session cannot have this amount, or null. */
export function mediaProblem(p: Paths, sessions: SessionSpend[], timeZone: string, usd: number, except?: string): string | null {
  if (!usd) return null;
  if (!servicesOn(p).length) return "no service for clips, pictures and music is connected";
  if (!(usd >= 1 && usd <= 1000)) return "for clips, pictures and music, choose at least $1";
  const { left, limit } = mediaUse(p, sessions, timeZone, { except });
  return usd > left + 1e-9 ? `only ${priceText(left)} of the ${priceText(limit)} a month for clips, pictures and music is left` : null;
}

/** Everything a session needs besides the money. Free. */
export async function mediaForSession(o: MediaOptions): Promise<SessionMedia> {
  const text = readFileSync(join(o.paths.root, "tools", "media.py"), "utf8");
  const sha256 = fingerprint(text);
  let { tool } = readMedia(o.paths);
  if (tool?.sha256 !== sha256) {
    const file = await o.client.files.upload({ file: await toFile(Buffer.from(text), "media.py", { type: "text/x-python" }) });
    tool = { file_id: file.id, sha256 };
    changeMedia(o.paths, { tool });
  }
  return { vaultId: await vaultForSession(o), toolId: tool.file_id };
}

/** Give a session an amount. From now on it counts until the session has ended. */
export function giveMedia(p: Paths, session: string, topic: string | null, a: Allowance): void {
  edit(p, session, topic, (u) => {
    u.given.push({ ...a, at: new Date().toISOString() });
    delete u.read;
  });
}

/** What a stopped session may still use when it goes on. It gets no more than what is left this month. */
export function restOf(p: Paths, sessions: SessionSpend[], timeZone: string, session: string): number {
  const cents = Math.floor(Math.min(rest(readUses(p)[session]), mediaUse(p, sessions, timeZone, { except: session }).left) * 100);
  return cents >= 1 ? cents / 100 : 0;
}

/** For the team: what it may spend, in the words of `state/session-context.md`. */
export const MEDIA_SAYS = {
  some: (usd: number) => `up to ${priceText(usd)} at ${SERVICE_TEXT.google.title} for this session. The program counts, and stops there`,
  none: "nothing in this session, because the owner gave no money for it. Plan and work without it",
  planning: "nothing while you plan. The owner chooses the amount together with the plan, so the plan says how many seconds of clips, pictures and songs it needs, with some tries, and what that costs",
};

// ---------------------------------------------------------------------------

/** Where the clip is that the owner tried it with. */
export const tryFile = (p: Paths) => join(p.state, "media-try.mp4");

/** Make a short clip, to see that everything works. Costs `TRY_USD`. Returns where it is. */
export async function tryMedia(o: MediaOptions & { sessions: SessionSpend[]; timeZone: string; waitMs?: number }): Promise<string> {
  const { key } = readMedia(o.paths).google ?? {};
  if (!key) throw new MediaError("enter a key first");
  if (mediaUse(o.paths, o.sessions, o.timeZone).left < TRY_USD) throw new MediaError("this month's limit is used up");
  const call: Call = { id: randomBytes(6).toString("hex"), allowance: OWNER, at: new Date().toISOString().replace(/\.\d+Z$/, "Z"), with: TRY.offer, seconds: TRY.seconds, usd: TRY_USD };
  const video = await tryClip(o, key, () => edit(o.paths, OWNER, null, (u) => void u.calls.push(call)), o.waitMs);
  writeFileSync(tryFile(o.paths), video);
  return tryFile(o.paths);
}
