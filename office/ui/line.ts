import { useSyncExternalStore } from "react";
import type { PhoneInfo, VoicesInfo } from "../server/types.ts";
import { askOnPhone, readList } from "./api.ts";
import { Call, type Called } from "./call.ts";

/** What goes on on the phone. It is kept outside of the page's parts, so that a call and an answer go on while the owner looks at something else. */

export interface Writing {
  text: string;
  /** As much of the answer as is there. */
  said: string;
  problem: string | null;
}

class Line {
  /** By floor. */
  readonly info = new Map<string, PhoneInfo>();
  readonly voices = new Map<string, VoicesInfo>();
  /** What was asked and is being answered, by floor and name. */
  readonly writing = new Map<string, Writing>();
  call: Call | null = null;
  readonly #watching = new Set<() => void>();
  #version = 0;

  readonly watch = (tell: () => void) => {
    this.#watching.add(tell);
    return () => void this.#watching.delete(tell);
  };
  readonly version = () => this.#version;
  readonly #tell = () => {
    this.#version++;
    for (const tell of this.#watching) tell();
  };

  async read(floor: string): Promise<void> {
    this.info.set(floor, await readList("phone", { floor }));
    this.#tell();
  }

  async readVoices(floor: string): Promise<void> {
    this.voices.set(floor, await readList("voices", { floor }));
    this.#tell();
  }

  /** Resolves to false when the message did not get there. */
  async text(q: { floor: string; session: string | null; who: string; text: string }): Promise<boolean> {
    const key = `${q.floor}/${q.who}`;
    const w: Writing = { text: q.text, said: "", problem: null };
    this.writing.set(key, w);
    this.#tell();
    try {
      await askOnPhone(q, (piece) => {
        w.said += piece;
        this.#tell();
      });
      await this.read(q.floor);
      this.writing.delete(key);
      return true;
    } catch (e) {
      w.problem = (e as Error).message;
      w.said = "";
      await this.read(q.floor).catch(() => {});
      return this.info.get(q.floor)?.messages.findLast((m) => m.with === q.who)?.text === q.text;
    } finally {
      this.#tell();
    }
  }

  /** Call somebody. Whoever is on the line now is hung up on. */
  ring(at: Called): void {
    this.call?.hangUp();
    this.call = new Call(at, this.#tell);
    this.#tell();
  }

  async hangUp(): Promise<void> {
    const { call } = this;
    if (!call) return;
    call.hangUp();
    this.call = null;
    this.#tell();
    await this.read(call.floor).catch(() => {});
  }
}

export const line = new Line();

export function useLine(): Line {
  useSyncExternalStore(line.watch, line.version);
  return line;
}
