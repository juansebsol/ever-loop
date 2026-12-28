import { z } from "zod";
import { instantOf, localDate, localTime } from "../budget/dates.ts";
import { byOf, dateOf, lineOf, textOf, type Taker } from "../handin.ts";
import type { Paths } from "../paths.ts";
import { clockOf } from "./clock.ts";
import { listFile, newId } from "./file.ts";

/**
 * Scripts for videos. The team hands them in as `script-<name>.json`, the owner
 * reads them and says yes, and only then are they made. Making costs many times
 * more than writing, so this is where the owner can still change everything.
 */

const scriptSchema = z.object({
  id: z.string(),
  /** `changing`: the team was asked for changes. `making`: the team is making the video or has made it, with the owner's yes or because the job was left to it. */
  state: z.enum(["read", "changing", "approved", "making", "dropped"]),
  title: z.string(),
  /** How long the video will be. */
  seconds: z.number().nullable(),
  /** `at`: the second it begins. */
  shots: z.array(z.object({ at: z.number().nullable(), say: z.string(), see: z.string() })),
  /** What whoever wrote it wants the owner to know. */
  note: z.string(),
  /** When the video should go out, if it belongs to a date. */
  when: z.string().nullable(),
  from: z.object({ topic: z.string(), session: z.string(), by: z.string().nullable(), name: z.string(), file: z.string() }),
  added_at: z.string(),
});

export type Script = z.infer<typeof scriptSchema>;

const { read, write } = listFile("scripts.json", scriptSchema);

/** All that are still of use, the newest first. */
export const listScripts = (p: Paths): Script[] => read(p).filter((s) => s.state !== "dropped").toReversed();

export function readScript(p: Paths, id: string): Script {
  const script = listScripts(p).find((s) => s.id === id);
  if (!script) throw new Error("that script is not there any more. The team may have handed in a better one");
  return script;
}

/** Only what says that it was there is kept, so that it is not taken in again. */
const forgotten = (s: Script): Script => ({ ...s, state: "dropped", shots: [], note: "" });

export function markScripts(p: Paths, ids: string[], state: Script["state"]): void {
  write(p, read(p).map((s) => (!ids.includes(s.id) || s.state === "dropped" ? s : state === "dropped" ? forgotten(s) : { ...s, state })));
}

const handedIn = z.object({
  title: lineOf(200).refine((s) => s !== ""),
  seconds: z.number().positive().max(36_000).nullish().catch(null),
  shots: z
    .array(z.object({ at: z.number().min(0).max(36_000).nullish().catch(null), say: textOf(4000).nullish(), see: textOf(2000).nullish() }))
    .max(300)
    .transform((all) => all.map((s) => ({ at: s.at ?? null, say: s.say ?? "", see: s.see ?? "" })).filter((s) => s.say || s.see))
    .refine((all) => all.length > 0),
  note: textOf(2000).nullish().catch(null),
  when: dateOf,
  going_on: z.boolean().nullish().catch(null),
  by: byOf,
});

/** Takes in scripts. What could not be used is added to `problems`. */
export function takeScripts(o: { paths: Paths; timeZone: string }, problems: string[]): Taker {
  return {
    files: /^script-[\w.-]+\.json$/,
    known: read(o.paths).map((s) => s.from.file),
    async take({ said, topic, session, name, file }) {
      const parsed = handedIn.safeParse(said);
      if (!parsed.success) throw new Error("it needs a title and what is said and seen");
      const { title, seconds, shots, note, when, going_on, by } = parsed.data;
      const all = read(o.paths);
      const before = all.find((s) => s.from.topic === topic && s.from.name === name && s.state !== "dropped");
      const script: Script = {
        id: newId(),
        // One that changes while it is made does not have to be read again.
        state: (going_on ?? before?.state === "making") ? "making" : "read",
        title,
        seconds: seconds ?? null,
        shots,
        note: note ?? "",
        when: when ? instantOf(when.slice(0, 10), when.slice(11), o.timeZone).toISOString() : (before?.when ?? null),
        from: { topic, session, by, name, file },
        added_at: new Date().toISOString(),
      };
      write(o.paths, [...all.map((s) => (s === before ? forgotten(s) : s)), script]);
    },
    refused: ({ topic, name }, why) => void problems.push(`${topic} handed in ${name}, but it cannot be shown: ${why}`),
  };
}

/** What the owner said yes to, word for word: the file of an earlier session can be gone, or have changed since. */
export function approvedText(scripts: Script[], timeZone: string): string {
  const each = scripts.map(
    (s) => `## ${s.title}\n\nHanded in as \`${s.from.name}\`.${s.seconds ? ` ${Math.round(s.seconds)} seconds.` : ""}${s.when ? ` For ${localDate(s.when, timeZone)} ${localTime(s.when, timeZone)}.` : ""}\n\n${s.shots.map((x, i) => `${i + 1}. ${[x.at !== null && clockOf(x.at), x.say && `Said: ${x.say}`, x.see && `Seen: ${x.see}`].filter(Boolean).join(" | ")}`).join("\n")}`,
  );
  return `I approve ${scripts.length === 1 ? "this script. Make the video from it" : `these ${scripts.length} scripts. Make the videos from them`}, as it stands here. Whatever the plan says about other videos waits until I have approved their scripts.\n\n${each.join("\n\n")}`;
}
