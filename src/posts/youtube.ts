import { open } from "node:fs/promises";
import { GoogleError, json, reach, servicePage, type Net, type Permission } from "../google.ts";

/**
 * What EverLoop asks YouTube: whose channel it is, putting a video on it, and
 * changing or deleting one that EverLoop put there.
 * https://developers.google.com/youtube/v3/docs
 */

const API = "https://youtube.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";
const COVER = "https://youtube.googleapis.com/upload/youtube/v3/thumbnails/set";

/** The smallest permission with which a planned video can also be changed and taken back. */
export const YOUTUBE_PERMISSION: Permission = {
  scope: "https://www.googleapis.com/auth/youtube",
  missing: "Google was not allowed to manage your channel. Sign in again, and leave the box for YouTube ticked",
  oneClick: "/sign-in/youtube",
};

/** What is off for a new key until its owner turns it on. */
export const YOUTUBE_API = "YouTube Data API v3";
export const youtubePage = (project: string) => servicePage("youtube.googleapis.com", project);

export const MAX_TITLE = 100;
/** In bytes: YouTube counts them like that in one place and as characters in another. */
export const MAX_DESCRIPTION = 5000;

export type Privacy = "public" | "unlisted" | "private";

/** What YouTube is told about a new video. */
export interface VideoText {
  title: string;
  description: string;
  privacy: Privacy;
  /** When it goes live. Null: right after the upload. */
  when: string | null;
  /** Shows what looks real and was made with AI. */
  ai: boolean;
  kids: boolean;
}

/** What is wrong with a text, or null. */
export function textProblem({ title, description }: Pick<VideoText, "title" | "description">): string | null {
  if (!title.trim()) return "Give it a title first";
  if (title.length > MAX_TITLE) return `The title has ${title.length} characters. YouTube allows ${MAX_TITLE}`;
  if (Buffer.byteLength(description) > MAX_DESCRIPTION) return "The description is too long for YouTube";
  if (/[<>]/.test(title + description)) return "YouTube allows no < or > in texts";
  return null;
}

/** "People & Blogs", which is what YouTube itself takes when nobody chooses. */
const CATEGORY = "22";

function resource({ title, description, privacy, when, ai, kids }: VideoText) {
  // YouTube publishes a hidden video at `publishAt`. One without a time gets what the owner chose at once.
  const planned = when !== null && privacy === "public";
  return {
    snippet: { title, description, categoryId: CATEGORY },
    status: {
      privacyStatus: planned ? "private" : privacy,
      ...(planned ? { publishAt: when } : {}),
      selfDeclaredMadeForKids: kids,
      containsSyntheticMedia: ai,
    },
  };
}

const PROBLEMS: Record<string, string> = {
  youtubeSignupRequired: "This Google account has no YouTube channel yet. Create one on YouTube first",
  uploadLimitExceeded: "YouTube takes no more videos for this channel today. Try again tomorrow",
  quotaExceeded: "Your key may not ask YouTube for more today. Try again tomorrow",
  rateLimitExceeded: "YouTube got too many questions at once. Try again in a few minutes",
  uploadTooLarge: "The video is too large for YouTube",
  invalidTitle: "YouTube does not accept the title",
  invalidDescription: "YouTube does not accept the description",
  invalidPublishAt: "YouTube does not accept the time",
  forbiddenPrivacySetting: "YouTube does not allow this channel to choose who can see it",
};

function problemIn(status: number, said: any): GoogleError {
  const e = said?.error;
  const reasons: string[] = [...(e?.errors ?? []), ...(e?.details ?? [])].map((d: { reason?: unknown }) => String(d.reason ?? ""));
  if (reasons.some((r) => r === "SERVICE_DISABLED" || r === "accessNotConfigured")) return new GoogleError("YouTube is not turned on for your key yet", "off");
  const known = reasons.find((r) => PROBLEMS[r]);
  if (known) return new GoogleError(PROBLEMS[known]!);
  if (status === 401) return new GoogleError("Google has ended this sign-in. Sign in again", "signed-out");
  if (status >= 500 || status === 429) return new GoogleError("YouTube does not answer right now", "unreachable");
  return new GoogleError(`YouTube refused it (${String(e?.message ?? status).replace(/<[^>]+>/g, "").slice(0, 200)})`);
}

async function ask(net: Net, pass: string, url: string, init: RequestInit = {}, ms?: number): Promise<any> {
  const res = await reach(net, url, { ...init, headers: { Authorization: `Bearer ${pass}`, ...init.headers } }, ms);
  const said = res.status === 204 ? null : await json(res);
  if (!res.ok) throw problemIn(res.status, said);
  return said;
}

const JSON_TYPE = { "Content-Type": "application/json; charset=UTF-8" };

export interface Channel {
  id: string;
  title: string;
}

/** The channel of the account that signed in. Null if it has none. */
export async function readChannel(net: Net, pass: string): Promise<Channel | null> {
  const { items } = (await ask(net, pass, `${API}/channels?part=snippet&mine=true`)) ?? {};
  const c = items?.[0];
  return typeof c?.id === "string" ? { id: c.id, title: String(c.snippet?.title ?? "Your channel") } : null;
}

/** What YouTube has about a video now, so that a change keeps what the owner set there. */
async function current(net: Net, pass: string, id: string): Promise<{ snippet: any; status: any }> {
  const { items } = (await ask(net, pass, `${API}/videos?part=snippet,status&id=${encodeURIComponent(id)}`)) ?? {};
  if (!items?.[0]) throw new GoogleError("This video is not on YouTube any more");
  return items[0];
}

const put = (net: Net, pass: string, part: string, video: object) => ask(net, pass, `${API}/videos?part=${part}`, { method: "PUT", headers: JSON_TYPE, body: JSON.stringify(video) });

export async function changeText(net: Net, pass: string, id: string, { title, description }: Pick<VideoText, "title" | "description">): Promise<void> {
  const { tags, categoryId, defaultLanguage, defaultAudioLanguage } = (await current(net, pass, id)).snippet;
  await put(net, pass, "snippet", { id, snippet: { title, description, tags, categoryId, defaultLanguage, defaultAudioLanguage } });
}

/** Another time for a planned video. Null: it goes live now. */
export async function changeTime(net: Net, pass: string, id: string, when: string | null): Promise<void> {
  const { embeddable, license, publicStatsViewable, selfDeclaredMadeForKids } = (await current(net, pass, id)).status;
  await put(net, pass, "status", { id, status: { ...(when ? { privacyStatus: "private", publishAt: when } : { privacyStatus: "public" }), embeddable, license, publicStatsViewable, selfDeclaredMadeForKids } });
}

/** One that is gone already is fine. */
export async function deleteVideo(net: Net, pass: string, id: string): Promise<void> {
  const res = await reach(net, `${API}/videos?id=${encodeURIComponent(id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${pass}` } });
  if (!res.ok && res.status !== 404) throw problemIn(res.status, await json(res));
}

export async function setCover(net: Net, pass: string, id: string, picture: Buffer, type: "image/jpeg" | "image/png"): Promise<void> {
  await ask(net, pass, `${COVER}?videoId=${encodeURIComponent(id)}`, { method: "POST", headers: { "Content-Type": type }, body: new Uint8Array(picture) }, 120_000);
}

/** How a video is doing. */
export interface VideoFacts {
  views: number;
  likes: number | null;
  comments: number | null;
  /** Why nobody can watch it, if YouTube took it down or could not read it. */
  problem: string | null;
}

const REJECTED: Record<string, string> = {
  duplicate: "YouTube removed it, because the channel has the same video already",
  copyright: "YouTube removed it because of a copyright claim",
  claim: "YouTube removed it because of a copyright claim",
  termsOfUse: "YouTube removed it, because it is against its terms",
  inappropriate: "YouTube removed it, because it is against its rules",
  length: "YouTube removed it, because it is longer than this channel may post. Verify the channel at youtube.com/verify",
};

const count = (n: unknown) => (n === undefined ? null : Number(n));

/** The facts of up to 50 videos. One that is missing is not on YouTube any more. */
export async function readVideos(net: Net, pass: string, ids: string[]): Promise<Map<string, VideoFacts>> {
  if (!ids.length) return new Map();
  const { items } = (await ask(net, pass, `${API}/videos?part=status,statistics&id=${ids.slice(0, 50).map(encodeURIComponent).join(",")}&maxResults=50`)) ?? {};
  return new Map(
    (items ?? []).map((v: any) => {
      const { uploadStatus, rejectionReason } = v.status ?? {};
      const problem =
        uploadStatus === "rejected" ? (REJECTED[rejectionReason] ?? "YouTube removed it")
        : uploadStatus === "failed" ? "YouTube could not read this file"
        : null;
      return [v.id, { views: count(v.statistics?.viewCount) ?? 0, likes: count(v.statistics?.likeCount), comments: count(v.statistics?.commentCount), problem }];
    }),
  );
}

// ---------------------------------------------------------------------------
// Uploading
//
// A video goes in parts to an address that YouTube gives out for it. After a
// lost connection, or when the office was closed, YouTube says how much it has.
// https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol

/** A multiple of 256 KB, as YouTube asks for. */
export const PART = 8 * 1024 * 1024;

/** Announce a video. Nothing is on the channel until its last part arrived. */
export async function startUpload(net: Net, pass: string, video: VideoText, size: number): Promise<string> {
  const res = await reach(net, UPLOAD, {
    method: "POST",
    headers: { Authorization: `Bearer ${pass}`, ...JSON_TYPE, "X-Upload-Content-Length": String(size), "X-Upload-Content-Type": "video/*" },
    body: JSON.stringify(resource(video)),
  });
  const to = res.headers.get("location");
  if (!res.ok || !to) throw problemIn(res.status, await json(res));
  // The pass and the video go there, so only to Google.
  if (new URL(to).protocol !== "https:" || !/(^|\.)googleapis\.com$/.test(new URL(to).hostname)) throw new GoogleError("YouTube answered with an address that is not Google's");
  return to;
}

/** `id`: all of it is there. `gone`: the address does not count any more. */
export type UploadState = { sent: number } | { id: string } | { gone: true };

async function stateIn(res: Response): Promise<UploadState> {
  if (res.status === 308) {
    const range = /^bytes=0-(\d+)$/.exec(res.headers.get("range") ?? "");
    return { sent: range ? Number(range[1]) + 1 : 0 };
  }
  if (res.status === 404 || res.status === 410) return { gone: true };
  const said = await json(res);
  if (res.ok && typeof said?.id === "string") return { id: said.id };
  throw problemIn(res.status, said);
}

/** Ask how much arrived. */
export async function uploadState(net: Net, pass: string, to: string, size: number): Promise<UploadState> {
  return stateIn(await reach(net, to, { method: "PUT", headers: { Authorization: `Bearer ${pass}`, "Content-Range": `bytes */${size}` } }));
}

/** Send the next part of a file. */
export async function sendPart(net: Net, pass: string, to: string, file: string, from: number, size: number): Promise<UploadState> {
  const part = Buffer.alloc(Math.min(PART, size - from));
  const f = await open(file);
  try {
    for (let have = 0; have < part.length; ) {
      const { bytesRead } = await f.read(part, have, part.length - have, from + have);
      if (!bytesRead) throw new GoogleError("The file of the video is shorter than before");
      have += bytesRead;
    }
  } finally {
    await f.close();
  }
  const range = `bytes ${from}-${from + part.length - 1}/${size}`;
  return stateIn(await reach(net, to, { method: "PUT", headers: { Authorization: `Bearer ${pass}`, "Content-Type": "video/*", "Content-Range": range }, body: part }, 10 * 60_000));
}
