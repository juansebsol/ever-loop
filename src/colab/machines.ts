import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { isActive, localDate, type SessionSpend } from "../budget/ledger.ts";
import { GoogleError } from "../google.ts";
import type { Paths } from "../paths.ts";
import { access, isReady, readConnection, readPlan, stepOf, type ColabOptions } from "./connection.ts";
import { listMachines, stopMachine, tryMachine, type Tried } from "./google.ts";
import { CARDS, hoursOn, hoursText, LEAST_UNITS, rateOf, unitsText } from "./plans.ts";

/**
 * The machines the teams start at Google: how much of the plan they use, and
 * that none is forgotten.
 *
 * Google tells no balance, so EverLoop adds up how long each machine existed.
 * That is in the steps of the session that started it. The owner's limit is
 * checked before every session, and again while EverLoop is open. In between
 * only the plan itself is a hard limit: when its units are used up, Google
 * stops, and bills nothing.
 */

/** Under this name instead of a session: machines the owner tried out. */
const OWNER = "owner";
/** Colab ends every machine after a day at the latest: https://research.google.com/colaboratory/faq.html */
const LIFETIME_MS = 24 * 3_600_000;
/** How long trying one out can take. */
const TRY_MS = 10 * 60_000;
const KEEP_DAYS = 100;

const NONE_LEFT = "The GPU time for this month is used up";
const NO_CARDS = "Google offers this account no graphics cards right now";

const useSchema = z.object({
  id: z.string(),
  card: z.string(),
  from: z.string(),
  /** Null while it exists, as far as is known. */
  until: z.string().nullable(),
});
export type Use = z.infer<typeof useSchema>;

const fileSchema = z.record(
  z.string(),
  z.object({
    uses: z.array(useSchema),
    /** How the session was when its steps were last read. Unless that changes, there is nothing new. */
    read: z.string().optional(),
    /** The team knows that the limit is reached. */
    told: z.boolean().optional(),
  }),
);
type Uses = z.infer<typeof fileSchema>;

const fileOf = (p: Paths) => join(p.state, "gpu-use.json");
const readUses = (p: Paths): Uses => (existsSync(fileOf(p)) ? fileSchema.parse(JSON.parse(readFileSync(fileOf(p), "utf8"))) : {});

function writeUses(p: Paths, uses: Uses): void {
  const since = Date.now() - KEEP_DAYS * 86_400_000;
  const kept = Object.entries(uses).filter(([, s]) => !s.uses.length || s.uses.some((u) => Date.parse(u.from) > since));
  mkdirSync(p.state, { recursive: true });
  writeFileSync(`${fileOf(p)}.tmp`, JSON.stringify(Object.fromEntries(kept), null, 2) + "\n");
  renameSync(`${fileOf(p)}.tmp`, fileOf(p));
}

/** Read, change and write in one go, because several things can be under way at once. */
function edit(p: Paths, how: (uses: Uses) => void): Uses {
  const uses = readUses(p);
  how(uses);
  writeUses(p, uses);
  return uses;
}

const all = (uses: Uses) => Object.values(uses).flatMap((s) => s.uses);

/** The machines `which` names do not exist any more. */
const over = (p: Paths, which: (u: Use) => boolean) =>
  edit(p, (uses) => {
    const now = new Date().toISOString();
    for (const u of all(uses)) if (!u.until && which(u)) u.until = now;
  });

// ---------------------------------------------------------------------------
// How much is used

function unitsOf(u: Use, now: number): number {
  const from = Date.parse(u.from);
  const until = Math.min(u.until ? Date.parse(u.until) : now, from + LIFETIME_MS);
  return (Math.max(0, until - from) / 3_600_000) * rateOf(u.card);
}

export interface Allowance {
  /** An estimate, of this calendar month. */
  used: number;
  limit: number;
  left: number;
}

/** A machine counts in the month in which it was started. */
export function allowance(p: Paths, timeZone: string, now = new Date()): Allowance {
  const month = localDate(now, timeZone).slice(0, 7);
  const used = all(readUses(p)).filter((u) => localDate(u.from, timeZone).startsWith(month)).reduce((sum, u) => sum + unitsOf(u, now.getTime()), 0);
  const limit = readConnection(p).limit ?? 0;
  return { used, limit, left: Math.max(0, limit - used) };
}

// ---------------------------------------------------------------------------
// What sessions did

type Event = Anthropic.Beta.Sessions.BetaManagedAgentsSessionEvent;

/** A machine that was started or stopped. */
interface Turn {
  at: string;
  id: string;
  /** Null: it was stopped. */
  card: string | null;
}

/** Reads the machines in the steps of a session. The steps of one agent can come in several parts. */
export class Turns {
  readonly #asked = new Map<string, Extract<Event, { type: "agent.mcp_tool_use" }>>();
  readonly #turns: Turn[] = [];
  readonly #seen = new Set<string>();

  add(events: readonly Event[]): void {
    for (const e of events) {
      if (e.type === "agent.mcp_tool_use" && (e.name === "create_runtime" || e.name === "delete_runtime") && !this.#seen.has(e.id)) {
        this.#seen.add(e.id);
        this.#asked.set(e.id, e);
      } else if (e.type === "agent.mcp_tool_result") {
        const asked = this.#asked.get(e.mcp_tool_use_id);
        if (!asked) continue;
        this.#asked.delete(e.mcp_tool_use_id);
        const said = (e.content ?? []).map((b) => (b.type === "text" ? b.text : "")).join("\n");
        // After "deadline exceeded", the machine is still on its way.
        if (e.is_error && !(asked.name === "create_runtime" && said.includes("DEADLINE_EXCEEDED"))) continue;
        const input = asked.input as { runtimeId?: string; name?: string; runtime?: { runtimeSpec?: { key?: { accelerator?: string } } } };
        const id = (asked.name === "create_runtime" ? input.runtimeId : input.name?.replace(/^runtimes\//, "")) ?? /runtimes\/([a-z][a-z0-9-]*)/.exec(said)?.[1];
        if (!id) continue;
        if (asked.name === "delete_runtime") this.#turns.push({ at: e.processed_at, id, card: null });
        else this.#turns.push({ at: asked.processed_at, id, card: input.runtime?.runtimeSpec?.key?.accelerator ?? "?" });
      }
    }
  }

  uses(): Use[] {
    const uses: Use[] = [];
    for (const t of this.#turns.toSorted((a, b) => a.at.localeCompare(b.at))) {
      const open = uses.find((u) => u.id === t.id && u.until === null);
      if (t.card === null) {
        if (open) open.until = t.at;
      } else if (!open) uses.push({ id: t.id, card: t.card, from: t.at, until: null });
    }
    return uses;
  }
}

/** Remembers how far each list was read, because they are long. Keep one while sessions are watched. */
export class SessionReader {
  readonly #lists = new Map<string, { page: string | null; readAt: string }>();
  readonly #turns = new Map<string, Turns>();

  async uses(client: Anthropic, session: string): Promise<Use[]> {
    let turns = this.#turns.get(session);
    if (!turns) this.#turns.set(session, (turns = new Turns()));
    for await (const t of client.beta.sessions.threads.list(session)) {
      const known = this.#lists.get(t.id);
      if (t.status === "idle" && t.updated_at === known?.readAt) continue;
      let page = known?.page ?? null;
      for (;;) {
        const r = await client.beta.sessions.threads.events.list(t.id, { session_id: session, limit: 100, ...(page ? { page } : {}) });
        turns.add(r.data);
        if (!r.next_page) break;
        page = r.next_page;
      }
      this.#lists.set(t.id, { page, readAt: t.updated_at });
    }
    return turns.uses();
  }
}

// ---------------------------------------------------------------------------
// Looking after them

export interface RunningMachine {
  id: string;
  card: string;
  since: string;
  /** The session that started it. Null for one the owner tries out. */
  session: string | null;
}

/** The machines that exist, as far as is known without asking Google. */
export const runningNow = (p: Paths): RunningMachine[] =>
  Object.entries(readUses(p)).flatMap(([id, s]) => s.uses.filter((u) => !u.until).map((u) => ({ id: u.id, card: u.card, since: u.from, session: id === OWNER ? null : id })));

export interface WatchOptions extends ColabOptions {
  /** The recent sessions of EverLoop. */
  sessions: SessionSpend[];
  timeZone: string;
  reader?: SessionReader;
}

const stateOf = (s: SessionSpend) => `${s.status} ${s.continued.length}`;

/** Whether a machine could exist, or something about one is not known yet. */
export function worthWatching(p: Paths, sessions: SessionSpend[]): boolean {
  const uses = readUses(p);
  return sessions.some((s) => s.gpu && (isActive(s) || uses[s.id]?.read !== stateOf(s))) || all(uses).some((u) => u.until === null);
}

const USED_UP =
  "Message from EverLoop: the GPU time for this month is used up, and all GPU machines were stopped. Start no more of them. Finish what can be done without a GPU, and say in the brief what was left out.";

let watching: Promise<unknown> = Promise.resolve();

/**
 * Bring what is known about machines up to date, and stop those that should not be there:
 * when their session is over, or when the limit for this month is reached. One at a
 * time, because all of them write the same file.
 */
export function watchMachines(o: WatchOptions): Promise<void> {
  const next = watching.then(() => watch(o));
  watching = next.catch(() => {});
  return next;
}

async function watch(o: WatchOptions): Promise<void> {
  const { client, paths, sessions } = o;
  if (!isReady(paths)) return;
  const reader = o.reader ?? new SessionReader();
  for (const s of sessions.filter((x) => x.gpu)) {
    const known = readUses(paths)[s.id];
    if (!isActive(s) && known?.read === stateOf(s)) continue;
    const found = await reader.uses(client, s.id);
    // Its steps do not tell about a machine that EverLoop or Google stopped.
    const ended = new Map(known?.uses.filter((u) => u.until).map((u) => [`${u.id} ${u.from}`, u.until]));
    const uses = found.map((u) => ({ ...u, until: u.until ?? ended.get(`${u.id} ${u.from}`) ?? null }));
    edit(paths, (file) => (file[s.id] = { ...file[s.id], uses, read: stateOf(s) }));
  }

  const pass = await access(o);
  // People change their plan, and Google its cards.
  if (Date.now() - Date.parse(readConnection(paths).read_at!) > 24 * 3_600_000) await readPlan(o);
  const there = await listMachines(o, pass);
  const uses = over(paths, (u) => !there.some((m) => m.id === u.id));
  const { left } = allowance(paths, o.timeZone);
  for (const m of there) {
    const [owner, use] = Object.entries(uses).flatMap(([id, s]) => s.uses.filter((u) => u.id === m.id && !u.until).map((u) => [id, u] as const))[0] ?? [];
    const wanted =
      !use ? sessions.some((s) => s.gpu && isActive(s)) // one that was started a moment ago
      : owner === OWNER ? Date.now() - Date.parse(use.from) < TRY_MS
      : left > 0 && sessions.some((s) => s.id === owner && isActive(s));
    if (wanted) continue;
    await stopMachine(o, pass, m.id);
    over(paths, (u) => u.id === m.id);
  }
  if (left === 0) {
    for (const s of sessions.filter((x) => x.gpu && isActive(x) && !uses[x.id]?.told)) {
      edit(paths, (file) => ((file[s.id] ??= { uses: [] }).told = true));
      await client.beta.sessions.events.send(s.id, { events: [{ type: "user.message", content: [{ type: "text", text: USED_UP }] }] });
    }
  }
}

/** Stop every machine that agents or a try started. */
export async function stopAll(o: Pick<ColabOptions, "paths" | "fetcher">): Promise<number> {
  const pass = await access(o);
  const there = await listMachines(o, pass);
  for (const m of there) await stopMachine(o, pass, m.id);
  over(o.paths, () => true);
  return there.length;
}

/** The cards that may be used, the cheapest first. */
export function cardsOf(cards: string[]): string[] {
  return cards.filter((c) => Object.hasOwn(CARDS, c)).sort((a, b) => rateOf(a) - rateOf(b));
}

/** Start the cheapest machine for about a minute, to see that everything works. */
export async function tryOut(o: WatchOptions): Promise<Tried> {
  const { paths } = o;
  const [card] = cardsOf(readConnection(paths).cards);
  if (!card) throw new GoogleError(NO_CARDS);
  if (allowance(paths, o.timeZone).left < LEAST_UNITS) throw new GoogleError(NONE_LEFT);
  let id = "";
  try {
    const r = await tryMachine(o, await access(o), card, (started) => {
      id = started;
      edit(paths, (uses) => (uses[OWNER] ??= { uses: [] }).uses.push({ id, card, from: new Date().toISOString(), until: null }));
    });
    over(paths, (u) => u.id === id);
    return r;
  } catch (e) {
    // Google may still be making it. Then it is on the list, and stopped a little later.
    await watchMachines(o).catch(() => {});
    throw e;
  }
}

// ---------------------------------------------------------------------------
// For a new session

export interface SessionGpu {
  /** Where the sign-in is that its agents may use. Null: this session has no GPU. */
  vaultId: string | null;
  /** What the team is told. */
  says: string;
  /** Why it has none, for the owner. */
  problem: string | null;
}

/** The GPU for a session that starts now. Never a reason not to start: the team can do other work without one. */
export async function gpuForSession(o: WatchOptions): Promise<SessionGpu> {
  const none = (problem: string): SessionGpu => ({ vaultId: null, says: `none in this session, because ${problem.charAt(0).toLowerCase()}${problem.slice(1)}. Do not try the colab tools; plan with the CPU only`, problem });
  try {
    await watchMachines(o);
  } catch (e) {
    if (e instanceof GoogleError) return none(e.message);
    throw e;
  }
  const c = readConnection(o.paths);
  const problem = gpuProblem(o.paths, o.timeZone);
  if (problem) return none(problem);
  const { left } = allowance(o.paths, o.timeZone);
  const cards = cardsOf(c.cards).map((id) => `${id} (${CARDS[id]!.memoryGb} GB, ${rateOf(id)} units an hour, so ${hoursText(hoursOn(id, left))} at most)`);
  return { vaultId: c.vault_id!, says: `in Google Colab, ${unitsText(left)} units left this month for all sessions together. Cards: ${cards.join(", ")}`, problem: null };
}

/** Why a session would start without a GPU, as far as is known without asking Google. */
export function gpuProblem(p: Paths, timeZone: string): string | null {
  const c = readConnection(p);
  if (stepOf(c) !== "ready") return "Google has ended the sign-in";
  if (allowance(p, timeZone).left < LEAST_UNITS) return NONE_LEFT;
  return cardsOf(c.cards).length ? null : NO_CARDS;
}
