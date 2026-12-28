import { readFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { APIUserAbortError } from "@anthropic-ai/sdk";
import { CACHE_WRITE_MULTIPLIER, estimateCost, MODEL_PRICES } from "../../../src/anthropic/pricing.ts";
import { renderTemplate } from "../../../src/anthropic/prompt.ts";
import { recordPhoneSpend } from "../../../src/budget/phone.ts";
import { phoneMoney } from "../../../src/building.ts";
import { clean } from "../../../src/cli/live/text.ts";
import type { Office } from "../office.ts";
import type { Kind, PhoneInfo, PhoneMessage } from "../types.ts";
import { calledOn } from "../../world/look.ts";
import { teamOf } from "../../world/stage.ts";
import { Chats } from "./chats.ts";
import { notesFor, sinceThen, type Notes } from "./notes.ts";
import { Said } from "./said.ts";

/**
 * The owner's phone. In a session only the manager can be reached, and what the
 * others know is out of reach while they work. So whoever is texted or called
 * here is played by a model of its own, which has read that person's part of
 * the session. It disturbs nobody, works while everybody is at home, and can
 * change nothing.
 */

const MODEL = "claude-sonnet-5-6";
/** With room to think a little before three sentences. */
const MAX_TOKENS = 1600;
/** So long the notes stay in Anthropic's cache. After that they are written anew, because they cost the same again. */
const WARM_MS = 5 * 60_000 - 10_000;
/** What was said before is read again up to here. */
const PAST = { messages: 24, characters: 9000 };
const LONGEST_CHAT = 60_000;
/** An answer that takes this long will not come. */
const PATIENCE_MS = 45_000;

/** What an answer can cost at most: the text read is not in the cache yet, and the answer takes all the room it has. */
function mostUsd(characters: number): number {
  const p = MODEL_PRICES[MODEL]!;
  return ((characters / 2.5) * p.inputPerMTok * CACHE_WRITE_MULTIPLIER["5m"] + MAX_TOKENS * p.outputPerMTok) / 1e6;
}

/** Below this, nobody answers any more. A usual first answer with its notes. */
export const LEAST_USD = 0.05;

export class NoMoney extends Error {}

export interface Asked {
  floor: string;
  /** The session shown on that floor, or null when it has none. */
  session: string | null;
  who: string;
  text: string;
  /** Said in this call. Missing: a text message. */
  call?: string;
  /** How far the last answer was heard before the owner spoke up. */
  heard?: string;
}

type Turn = Anthropic.MessageParam;

interface Conversation {
  notes: Notes;
  system: Anthropic.TextBlockParam[];
  turns: Turn[];
  session: string | null;
  /** When the cache was last used. */
  at: number;
}

export class Phone {
  readonly #o: Office;
  readonly chats: Chats;
  readonly #open = new Map<string, Conversation>();
  /** One answer after the other for each person. */
  readonly #turn = new Map<string, Promise<unknown>>();
  /** What the answers under way can cost at most. */
  #reserved = 0;

  constructor(office: Office) {
    this.#o = office;
    this.chats = new Chats(office.paths);
  }

  info(floor: string): PhoneInfo {
    const m = phoneMoney(this.#o.paths, this.#o.sessions);
    return { messages: [...this.chats.of(floor)], leftUsd: m.leftUsd, todayUsd: m.todayUsd, mayAddUsd: m.mayAddUsd, leastUsd: LEAST_USD };
  }

  /** Read what they need to know, so that the first answer in a call comes sooner. Costs nothing. */
  async ready(floor: string, session: string | null, who: string): Promise<void> {
    await this.#conversation({ floor, session, who });
  }

  /** Ask somebody. `hear` gets the answer piece by piece. The answer is finished and kept even when nobody listens any more. */
  ask(q: Asked, hear: (piece: string) => void): Promise<PhoneMessage> {
    const key = `${q.floor}/${q.who}`;
    const answer = (this.#turn.get(key) ?? Promise.resolve()).then(() => this.#ask(q, hear));
    this.#turn.set(key, answer.catch(() => {}));
    return answer;
  }

  async #ask(q: Asked, hear: (piece: string) => void): Promise<PhoneMessage> {
    const c = await this.#conversation(q);
    const news = q.session ? this.#news(q.session, q.who, c) : "";
    const heard = q.heard === undefined ? "" : q.heard ? `(The owner spoke up while you were talking. They heard you up to: "${q.heard.slice(-200)}")\n` : "(The owner went on talking before they heard your last answer.)\n";
    const asked = `${news ? `<since_then>\n${news.replaceAll("since_then>", "since then")}\n</since_then>\n\n` : ""}${heard}[${q.call ? "call" : "text"}] ${q.text}`;

    const size = [...c.system.map((s) => s.text), ...c.turns.map((t) => textOf(t)), asked].reduce((n, t) => n + t.length, 0);
    const most = mostUsd(size);
    if (phoneMoney(this.#o.paths, this.#o.sessions).leftUsd - this.#reserved < most) throw new NoMoney("Nothing is left for the phone today");

    this.chats.add(q.floor, { with: q.who, from: "owner", text: q.text, ...(q.call ? { call: q.call } : {}) });
    const said = new Said();
    const turn: Turn = { role: "user", content: [{ type: "text", text: asked }] };
    this.#reserved += most;
    let raw: string;
    try {
      raw = await this.#stream(q.floor, c, turn, most, (piece) => {
        const fresh = said.add(clean(piece));
        if (fresh) hear(fresh);
      });
    } finally {
      this.#reserved -= most;
    }
    const last = said.end();
    if (last) hear(last);
    if (!said.text) throw new Error("No answer came. Try to say it in other words");
    c.turns.push(turn, { role: "assistant", content: [{ type: "text", text: raw }] });
    c.at = Date.now();
    const picture = said.show && c.session ? c.notes.pictures.get(said.show.trim()) : undefined;
    return this.chats.add(q.floor, {
      with: q.who,
      from: "them",
      text: said.text,
      ...(q.call ? { call: q.call } : {}),
      ...(picture ? { picture: { session: c.session!, id: picture.id, title: picture.title } } : {}),
      ...(said.passOn ? { passOn: said.passOn } : {}),
    });
  }

  /** Returns the answer as written. What it cost is written down however it ends. */
  async #stream(floor: string, c: Conversation, turn: Turn, most: number, hear: (piece: string) => void): Promise<string> {
    // Only the notes and the newest turn are marked: everything before is then read from the cache.
    const content = [{ ...(turn.content as Anthropic.TextBlockParam[])[0]!, cache_control: { type: "ephemeral" as const } }];
    const stream = this.#o.client.messages.stream(
      { model: MODEL, max_tokens: MAX_TOKENS, thinking: { type: "adaptive" }, output_config: { effort: "low" }, system: c.system, messages: [...c.turns, { role: "user", content }] },
      { timeout: PATIENCE_MS },
    );
    let began = false;
    let costUsd: number | null = null;
    let raw = "";
    const late = setTimeout(() => stream.abort(), PATIENCE_MS);
    try {
      for await (const e of stream) {
        began = true;
        if (e.type !== "content_block_delta" || e.delta.type !== "text_delta") continue;
        raw += e.delta.text;
        hear(e.delta.text);
      }
      const m = await stream.finalMessage();
      const { input_tokens, output_tokens, cache_read_input_tokens, cache_creation, cache_creation_input_tokens } = m.usage;
      costUsd = estimateCost(MODEL, {
        input_tokens,
        output_tokens,
        cache_read_input_tokens: cache_read_input_tokens ?? 0,
        cache_creation: cache_creation ?? { ephemeral_5m_input_tokens: cache_creation_input_tokens ?? 0 },
      }).totalUsd;
      if (m.stop_reason === "refusal") throw new Error("Claude did not want to answer that. Try to say it in other words");
      return raw;
    } catch (e) {
      if (e instanceof APIUserAbortError) throw new Error("The answer took too long. Try again");
      throw e;
    } finally {
      clearTimeout(late);
      // Cut off in the middle: nobody says what it cost, so it counts as the most it can have been.
      if (began) recordPhoneSpend(this.#o.paths, { at: new Date().toISOString(), floor, usd: costUsd ?? most });
    }
  }

  /** As far as the office has read the session. An answer does not wait for the last seconds of it. */
  #news(session: string, who: string, c: Conversation): string {
    const feed = this.#o.knownOf(session);
    const text = sinceThen(feed, c.notes.seq, who, this.#o.timeZone);
    c.notes.seq = Math.max(c.notes.seq, ...feed.map((f) => f.seq));
    return text;
  }

  /** The one that is going on, or a new one with what was said before. */
  async #conversation(q: Pick<Asked, "floor" | "session" | "who">): Promise<Conversation> {
    const key = `${q.floor}/${q.who}`;
    const open = this.#open.get(key);
    if (open && open.session === q.session && Date.now() - open.at < WARM_MS && open.turns.reduce((n, t) => n + textOf(t).length, 0) < LONGEST_CHAT) return open;
    const notes = await this.#notes(q);
    const c: Conversation = {
      notes,
      system: [
        { type: "text", text: renderTemplate(readFileSync(join(this.#o.paths.prompts, "phone.md"), "utf8"), { name: calledOn(this.#o.floorInfo(q.floor))(q.who) }) },
        { type: "text", text: notes.text, cache_control: { type: "ephemeral" } },
      ],
      turns: before(this.chats.of(q.floor).filter((m) => m.with === q.who)),
      session: q.session,
      at: Date.now(),
    };
    this.#open.set(key, c);
    return c;
  }

  async #notes(q: Pick<Asked, "floor" | "session" | "who">): Promise<Notes> {
    const floor = this.#o.floorInfo(q.floor);
    const story = q.session ? await this.#o.story(q.session) : null;
    if (story && this.#o.floorOf(story.session.topic) !== q.floor) throw new Error("that session is not on this floor");
    const person = story?.session.people.find((p) => p.name === q.who) ?? teamOf(floor).find((p) => p.name === q.who);
    if (!person) throw new Error(`${q.who} does not work here any more`);
    const kind: Kind = { agent: person.agent, role: person.role, color: person.color };
    const screens = q.session ? await this.#o.screens(q.session) : null;
    const about = story ? await this.#o.about(story.session.topic) : { objective: "", plan: null };
    return notesFor({
      person: { name: q.who, ...kind },
      floor,
      session: story?.session ?? null,
      feed: story?.feed ?? [],
      screens: story?.screens ?? [],
      textOf: (id) => {
        try {
          return screens!.text(id);
        } catch {
          return null;
        }
      },
      ...about,
      timeZone: this.#o.timeZone,
      now: new Date(),
    });
  }

  /** Something the owner decided was sent. Whoever wrote it learns that with the next turn. */
  passedOn(floor: string, id: string, passedOn: NonNullable<PhoneMessage["passedOn"]>): void {
    this.chats.passedOn(floor, id, passedOn);
    const m = this.chats.of(floor).find((x) => x.id === id)!;
    const c = this.#open.get(`${floor}/${m.with}`);
    const last = c?.turns.at(-1);
    if (last?.role === "assistant") c!.turns.push({ role: "user", content: [{ type: "text", text: tellPassedOn(passedOn) }] });
  }

  message(floor: string, id: string): PhoneMessage {
    const m = this.chats.of(floor).find((x) => x.id === id);
    if (!m) throw new Error("that message is not there any more");
    return m;
  }
}

const tellPassedOn = (p: NonNullable<PhoneMessage["passedOn"]>) => `(The owner passed this on to the manager${p.to === "manager" ? "" : ", for the next session"}: "${p.text}")`;

function textOf(t: Turn): string {
  return typeof t.content === "string" ? t.content : t.content.map((b) => (b.type === "text" ? b.text : "")).join("");
}

/** What was said before, as turns. The model needs the owner to begin. */
export function before(messages: readonly PhoneMessage[]): Turn[] {
  const kept: PhoneMessage[] = [];
  let size = 0;
  for (const m of messages.slice(-PAST.messages).toReversed()) {
    size += m.text.length;
    if (size > PAST.characters) break;
    kept.unshift(m);
  }
  while (kept[0]?.from === "them") kept.shift();
  const turns: Turn[] = [];
  const add = (role: Turn["role"], text: string) => {
    const last = turns.at(-1);
    if (last?.role === role) (last.content as Anthropic.TextBlockParam[]).push({ type: "text", text });
    else turns.push({ role, content: [{ type: "text", text }] });
  };
  for (const m of kept) {
    add(m.from === "owner" ? "user" : "assistant", m.from === "owner" ? `[${m.call ? "call" : "text"}] ${m.text}` : `${m.text}${m.passOn ? `\n\n<pass_on>${m.passOn}</pass_on>` : ""}`);
    if (m.passedOn) add("user", tellPassedOn(m.passedOn));
  }
  return turns;
}
