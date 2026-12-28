import { extname } from "node:path";
import { Readable } from "node:stream";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { instantOf } from "../budget/dates.ts";
import { byOf, collect, dateOf, lineOf, textOf, type Taker } from "../handin.ts";
import type { Paths } from "../paths.ts";
import { addPost, listPosts, type Post } from "./posts.ts";

/** Videos for the channel: the file, and beside it `post-<name>.json` with the texts. */

/** What Anthropic's Files API keeps at most. */
export const MAX_VIDEO_MB = 500;
const VIDEOS = new Set(["mp4", "mov", "webm"]);

const plain = (s: string) => s.replace(/[<>]/g, "").trim();
/** Texts that are too long for YouTube are taken all the same: the owner sees it and can shorten them. */
const handedIn = z.object({
  video: z.string(),
  title: lineOf(300).transform(plain),
  description: textOf(8000).transform(plain).default(""),
  when: dateOf,
  ai: z.boolean().optional().catch(undefined),
  note: textOf(2000).transform(plain).default(""),
  by: byOf,
  cover: z.string().nullish().catch(null),
});

export interface Collected {
  added: Post[];
  /** What could not be used, and why. */
  problems: string[];
}

/** Takes in videos, and writes down in `out` what came of it. */
export function takeVideos(o: { paths: Paths; timeZone: string }, out: Collected): Taker {
  return {
    files: /^post-[\w.-]+\.json$/,
    known: listPosts(o.paths).flatMap((p) => p.from?.file ?? []),
    async take({ said, fetched, topic, session, name, file }) {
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
          from: { topic, session, by, name, file },
          type,
          video: Readable.fromWeb((await fetched(video, MAX_VIDEO_MB)).body as Parameters<typeof Readable.fromWeb>[0]),
          // A picture that is missing is no reason to refuse the video.
          cover: picture ? await fetched(cover, 2).then(async (r) => ({ type: picture[1]!.toLowerCase() === "png" ? ("png" as const) : ("jpg" as const), data: Buffer.from(await r.arrayBuffer()) }), () => undefined) : undefined,
        }),
      );
    },
    refused: ({ topic, name }, why) => void out.problems.push(`${topic} handed in ${name}, but it cannot be posted: ${why}`),
  };
}

export async function collectPosts(o: { client: Anthropic; paths: Paths; timeZone: string }, session: { id: string; topic: string }, seen: Set<string>): Promise<Collected> {
  const out: Collected = { added: [], problems: [] };
  await collect(o.client, session, seen, [takeVideos(o, out)]);
  return out;
}
