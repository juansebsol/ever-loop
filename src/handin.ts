import { basename } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { clean } from "./cli/live/text.ts";

/**
 * How a team hands something in to the owner: it puts a small JSON file into
 * the outputs of its session, and beside it what belongs to it, such as a
 * video. The office finds it there. So no agent needs a tool or a sign-in for
 * it. What agents are told about it is in `anthropic/prompt.ts`.
 */

export const OUTPUTS_BETA = "managed-agents-2026-04-01" as const;

/** A file in the outputs of a session. */
export interface Output {
  id: string;
  name: string;
  size: number;
  at: string;
}

/** The outputs of a session by their names. The same name again is a better version. */
export async function newestOutputs(client: Anthropic, session: string): Promise<Map<string, Output>> {
  const newest = new Map<string, Output>();
  for await (const f of client.beta.files.list({ scope_id: session, betas: [OUTPUTS_BETA] })) {
    const before = newest.get(f.filename);
    if (!before || before.at < f.created_at) newest.set(f.filename, { id: f.id, name: f.filename, size: f.size_bytes, at: f.created_at });
  }
  return newest;
}

export interface HandedIn {
  session: string;
  topic: string;
  /** The name of the JSON file, and its id at Anthropic. A better version has the same name and another id. */
  name: string;
  file: string;
  /** What it says. */
  said: unknown;
  /** Another file that belongs to it. */
  fetched(file: string, maxMb: number): Promise<Response>;
}

/** Somebody who takes in one kind of file. */
export interface Taker {
  /** Which files, such as those called `post-*.json`. */
  files: RegExp;
  /** The ids of those that were taken in already. */
  known: string[];
  /** Throws if it cannot be used. */
  take(h: HandedIn): Promise<unknown>;
  /** Told what could not be used, and why. */
  refused(what: Pick<HandedIn, "topic" | "name">, why: string): void;
}

/** Take in what a session handed in since the last time. `seen` keeps what was looked at already. */
export async function collect(client: Anthropic, session: { id: string; topic: string }, seen: Set<string>, takers: Taker[]): Promise<void> {
  const newest = await newestOutputs(client, session.id);
  const fetched = async (file: string, maxMb: number) => {
    const f = newest.get(basename(file));
    if (!f) throw new Error(`${basename(file)} is not there`);
    if (f.size > maxMb * 1_000_000) throw new Error(`${f.name} is too large`);
    return client.beta.files.download(f.id, { betas: [OUTPUTS_BETA] });
  };
  for (const [name, { id }] of newest) {
    const taker = takers.find((t) => t.files.test(name));
    if (!taker || seen.has(id) || taker.known.includes(id)) continue;
    try {
      let said: unknown;
      try {
        said = JSON.parse(await (await fetched(name, 1)).text());
      } catch {
        throw new Error("it cannot be read");
      }
      await taker.take({ session: session.id, topic: session.topic, name, file: id, said, fetched });
    } catch (e) {
      taker.refused({ topic: session.topic, name }, (e as Error).message);
    }
    seen.add(id);
  }
}

// What such files are made of. Texts come from agents, so they are cleaned, and too long ones are cut.
export const textOf = (max: number) => z.string().transform((s) => clean(s).trim().slice(0, max));
export const lineOf = (max: number) => z.string().transform((s) => clean(s).replace(/\s+/g, " ").trim().slice(0, max));
/** In the owner's time: "2027-01-15 18:00". */
export const dateOf = z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d$/).nullish().catch(null);
export const byOf = lineOf(40).nullish().catch(null).transform((s) => s || null);
