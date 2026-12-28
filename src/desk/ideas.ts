import { z } from "zod";
import { byOf, lineOf, textOf, type Taker } from "../handin.ts";
import type { Paths } from "../paths.ts";
import { listFile, newId } from "./file.ts";

/**
 * Ideas of each floor: what the owner wrote down, and what a team found when it
 * was asked to look. They are only notes until the owner makes a job of one.
 * The ideas that exploring finds are something else: see `topics.ts`.
 */

const ideaSchema = z.object({
  id: z.string(),
  floor: z.string(),
  title: z.string(),
  why: z.string(),
  /** Null: the owner. */
  by: z.string().nullable(),
  /** `made`: there is a job for it. `dropped`: not for the owner, and kept so that it does not come back. */
  state: z.enum(["open", "made", "dropped"]),
  /** The file it came in. */
  file: z.string().nullable(),
  at: z.string(),
});

export type FloorIdea = z.infer<typeof ideaSchema>;

const { read, write } = listFile("ideas.json", ideaSchema);

/** Those of a floor, the newest first. What came together keeps its order, because the best one is on top. */
export const ideasOn = (p: Paths, floor: string): FloorIdea[] => read(p).filter((i) => i.floor === floor).sort((a, b) => b.at.localeCompare(a.at));

const same = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function addIdea(p: Paths, floor: string, title: string): void {
  const all = read(p);
  if (all.some((i) => i.floor === floor && i.state === "open" && same(i.title, title))) throw new Error("that idea is there already");
  write(p, [...all, { id: newId(), floor, title, why: "", by: null, state: "open", file: null, at: new Date().toISOString() }]);
}

function need(p: Paths, id: string): FloorIdea {
  const idea = read(p).find((i) => i.id === id);
  if (!idea) throw new Error("that idea is not there any more");
  return idea;
}

/** There is a job for it now. */
export function ideaMade(p: Paths, id: string): void {
  write(p, read(p).map((i) => (i.id === id ? { ...i, state: "made" } : i)));
}

/** Not for the owner. One of their own is simply gone. */
export function dropIdea(p: Paths, id: string): void {
  const own = need(p, id).by === null;
  write(p, read(p).flatMap((i): FloorIdea[] => (i.id !== id ? [i] : own ? [] : [{ ...i, state: "dropped" }])));
}

const handedIn = z.object({
  by: byOf,
  ideas: z.array(z.object({ title: lineOf(200), why: textOf(1000).nullish().catch(null) })).max(100),
});

/** Takes in ideas for a floor. The same one never comes twice, also when the owner did not want it. */
export function takeIdeas(p: Paths, floor: string, problems: string[]): Taker {
  return {
    files: /^ideas-[\w.-]+\.json$/,
    known: read(p).flatMap((i) => i.file ?? []),
    async take({ said, file }) {
      const parsed = handedIn.safeParse(said);
      if (!parsed.success) throw new Error("it needs a list of ideas, each with a title");
      const all = read(p);
      const at = new Date().toISOString();
      for (const { title, why } of parsed.data.ideas) {
        if (!title || all.some((i) => i.floor === floor && same(i.title, title))) continue;
        all.push({ id: newId(), floor, title, why: why ?? "", by: parsed.data.by ?? "The team", state: "open", file, at });
      }
      write(p, all);
    },
    refused: ({ topic, name }, why) => void problems.push(`${topic} handed in ${name}, but it cannot be used: ${why}`),
  };
}
