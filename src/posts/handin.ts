import { basename, extname } from "node:path";
import { Readable } from "node:stream";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { instantOf } from "../budget/dates.ts";
import { clean } from "../cli/live/text.ts";
import type { Paths } from "../paths.ts";
import { addPost, listPosts, type Post } from "./posts.ts";

/**
 * How a team hands in a video: it puts the file into the outputs of its
 * session, and beside it a small file `post-<name>.json` with the texts. The
 * office finds it there. So no agent needs a tool or a sign-in for it. What
 * agents are told about it is in `anthropic/prompt.ts`.
 */

const OUTPUTS_BETA = "managed-agents-2026-04-01" as const;
/** What Anthropic's Files API keeps at most. */
export const MAX_VIDEO_MB = 500;
const VIDEOS = new Set(["mp4", "mov", "webm"]);

const text = (max: number) => z.string().transform((s) => clean(s).replace(/[<>]/g, "").trim().slice(0, max));
/** Texts that are too long for YouTube are taken all the same: the owner sees it and can shorten them. */
const handedIn = z.object({
  video: z.string(),
  title: text(300).transform((s) => s.replace(/\s+/g, " ")),
  description: text(8000).default(""),
  when: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d$/).nullish().catch(null),
  ai: z.boolean().optional().catch(undefined),
  note: text(2000).default(""),
  by: text(40).nullish().catch(null),
  cover: z.string().nullish().catch(null),
});

export interface Collected {
  added: Post[];
  /** What could not be used, and why. */
  problems: string[];
}

/** Take in what a session handed in since the last time. `seen` keeps what was looked at already. */
export async function collectPosts(o: { client: Anthropic; paths: Paths; timeZone: string }, session: { id: string; topic: string }, seen: Set<string>): Promise<Collected> {
  const { files } = o.client.beta;
  const newest = new Map<string, Awaited<ReturnType<typeof files.retrieveMetadata>>>();
  for await (const f of files.list({ scope_id: session.id, betas: [OUTPUTS_BETA] })) {
    const before = newest.get(f.filename);
    if (!before || before.created_at < f.created_at) newest.set(f.filename, f);
  }
  const taken = new Set([...seen, ...listPosts(o.paths).flatMap((p) => p.from?.file ?? [])]);
  const out: Collected = { added: [], problems: [] };
  for (const [name, about] of newest) {
    if (!/^post-[\w.-]+\.json$/.test(name) || taken.has(about.id)) continue;
    try {
      const fetched = async (file: string, maxMb: number) => {
        const f = newest.get(basename(file));
        if (!f) throw new Error(`${basename(file)} is not there`);
        if (f.size_bytes > maxMb * 1_000_000) throw new Error(`${f.filename} is too large`);
        return files.download(f.id, { betas: [OUTPUTS_BETA] });
      };
      let said: unknown;
      try {
        said = JSON.parse(await (await fetched(name, 0.1)).text());
      } catch {
        throw new Error("it cannot be read");
      }
      const parsed = handedIn.safeParse(said);
      if (!parsed.success) throw new Error("it needs a video and a title");
      const { video, title, description, when, ai, note, by, cover } = parsed.data;
      const type = extname(video).slice(1).toLowerCase();
      if (!VIDEOS.has(type)) throw new Error("the video has to be an MP4, MOV or WebM file");
      const picture = cover && /\.(jpe?g|png)$/i.exec(cover);
      out.added.push(
        await addPost(o.paths, {
          title,
          description,
          when: when ? instantOf(when.slice(0, 10), when.slice(11), o.timeZone).toISOString() : null,
          ai,
          note,
          from: { topic: session.topic, session: session.id, by: by || null, name, file: about.id },
          type,
          video: Readable.fromWeb((await fetched(video, MAX_VIDEO_MB)).body as Parameters<typeof Readable.fromWeb>[0]),
          // A picture that is missing is no reason to refuse the video.
          cover: picture ? await fetched(cover, 2).then(async (r) => ({ type: picture[1]!.toLowerCase() === "png" ? ("png" as const) : ("jpg" as const), data: Buffer.from(await r.arrayBuffer()) }), () => undefined) : undefined,
        }),
      );
    } catch (e) {
      out.problems.push(`${session.topic} handed in ${name}, but it cannot be posted: ${(e as Error).message}`);
    }
    seen.add(about.id);
  }
  return out;
}
