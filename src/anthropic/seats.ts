import type Anthropic from "@anthropic-ai/sdk";
import type { ProjectConfig } from "../config/schema.ts";
import { agentIdIn, namesFor } from "./resources.ts";

/**
 * Who is who in a session. For a new task the manager calls a fresh copy of an
 * agent, which costs less than one that has to read its old conversation again.
 * To the owner it is the same employee: the copy takes the place of somebody
 * who is free. There are more places than the owner set only when more of them
 * really work at once.
 */

type SessionEvent = Anthropic.Beta.Sessions.BetaManagedAgentsSessionEvent | Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents;

export interface Seat {
  /** "Developer", and 2 for the second one. */
  readonly title: string;
  readonly n: number;
  /** How many tasks were begun there. */
  tasks: number;
  /** The thread that works there now, and since when. */
  thread: string | null;
  busySince: string;
  freeSince: string;
}

export class Seats {
  readonly #nameOf: (agentName: string | null | undefined) => string;
  readonly #countOf: (agentName: string | null | undefined) => number;
  readonly #seats = new Map<string, Seat[]>();
  /** Where each thread worked, and from when on. Nearly always it is one place. */
  readonly #stays = new Map<string, Array<{ since: string; seat: Seat }>>();

  /** `c`: the settings of the topic, for the names and numbers on its floor. */
  constructor(topic: string | null = null, c: ProjectConfig | null = null) {
    this.#nameOf = namesFor(topic, c);
    this.#countOf = (agentName) => {
      const id = agentIdIn(agentName ?? "", [topic, c?.floor], c);
      return c && Object.hasOwn(c.team.agents, id) ? c.team.agents[id]!.count : 1;
    };
  }

  /** Learn from an event of the session who begins and who is free again. */
  take(e: SessionEvent): void {
    switch (e.type) {
      case "session.thread_created":
        return this.#begins(e.session_thread_id, e.agent_name, e.processed_at);
      case "agent.thread_message_sent":
        return this.#begins(e.to_session_thread_id, e.to_agent_name, e.processed_at);
      // These come for the manager as well, who has no place here.
      case "session.thread_status_running":
        if (this.has(e.session_thread_id)) this.#begins(e.session_thread_id, e.agent_name, e.processed_at);
        return;
      case "session.thread_status_idle":
        // At the cap, or while it waits for a yes, the task is not finished.
        if (e.stop_reason.type === "budget_reached" || e.stop_reason.type === "requires_action") return;
        return this.#ends(e.session_thread_id, e.processed_at);
      case "session.thread_status_terminated":
        return this.#ends(e.session_thread_id, e.processed_at);
    }
  }

  has(thread: string): boolean {
    return this.#stays.has(thread);
  }

  /** The place of a thread at a moment, or its last one. Somebody not seen before gets one. */
  of(thread: string, agentName?: string | null, at?: string): Seat {
    if (!this.has(thread)) this.#begins(thread, agentName, at ?? "");
    const stays = this.#stays.get(thread)!;
    return (at ? (stays.findLast((s) => s.since <= at) ?? stays[0]!) : stays.at(-1)!).seat;
  }

  /** Every place a thread had, in order. */
  stays(thread: string): ReadonlyArray<{ since: string; seat: Seat }> {
    return this.#stays.get(thread) ?? [];
  }

  #begins(thread: string, agentName: string | null | undefined, at: string | null | undefined): void {
    const since = at ?? "";
    const stays = this.#stays.get(thread) ?? [];
    let seat = stays.at(-1)?.seat;
    // Somebody who is called again goes on at their place, unless another copy sits there by now.
    if (!seat || (seat.thread !== null && seat.thread !== thread)) {
      seat = this.#free(seat?.title ?? this.#nameOf(agentName), this.#countOf(agentName));
      seat.tasks++;
      stays.push({ since, seat });
      this.#stays.set(thread, stays);
    }
    seat.thread = thread;
    seat.busySince = since;
  }

  #ends(thread: string, at: string): void {
    const seat = this.#stays.get(thread)?.at(-1)?.seat;
    if (!seat || seat.thread !== thread || at < seat.busySince) return;
    seat.thread = null;
    seat.freeSince = at;
  }

  /** A place nobody had yet, then the one that is free the longest: whoever just finished may be called again. */
  #free(title: string, count: number): Seat {
    const seats = this.#seats.get(title) ?? [];
    this.#seats.set(title, seats);
    const free = seats.length < count ? undefined : seats.filter((s) => s.thread === null).sort((a, b) => Number(a.n > count) - Number(b.n > count) || a.freeSince.localeCompare(b.freeSince))[0];
    if (free) return free;
    const seat: Seat = { title, n: seats.length + 1, tasks: 0, thread: null, busySince: "", freeSince: "" };
    seats.push(seat);
    return seat;
  }
}
