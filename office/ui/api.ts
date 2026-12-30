import type { Voice } from "../../src/media/voices.ts";
import type { Action } from "../server/actions.ts";
import type { Lists } from "../server/reads.ts";
import type { BackupList, OfficeState, Page, PhoneMessage, PhoneReply, Story, VoiceEngine } from "../server/types.ts";

const own = { "X-EverLoop": "office" };

async function reach(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new Error("The office on this computer does not answer. Start it again with npm start");
  }
}

async function answer<T>(r: Response): Promise<T> {
  const value = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(value.error ?? "That did not work");
  return value;
}

async function get<T>(path: string, query: Record<string, string | undefined> = {}, signal?: AbortSignal): Promise<T> {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) q.set(key, value);
  return answer<T>(await reach(`/api/${path}?${q}`, { signal }));
}

/** `floor` and `pick` say what to show: a floor, and a session there. The rest says what is known already. */
export const readState = (q: { floor: string | null; pick: string | null; session: string | null; seq: number; screens: number }, signal: AbortSignal) =>
  get<OfficeState>("state", { floor: q.floor ?? undefined, pick: q.pick ?? undefined, session: q.session ?? undefined, seq: String(q.seq), screens: String(q.screens) }, signal);
export const readStory = (session: string) => get<Story>("story", { session });
/** Where a picture from someone's computer is. */
export const pictureAt = (session: string, id: string) => `/api/picture?${new URLSearchParams({ session, id })}`;
/** Where a video for the channel is, and the picture that belongs to it. */
export const videoAt = (id: string) => `/api/post/video?${new URLSearchParams({ id })}`;
export const coverAt = (id: string) => `/api/post/cover?${new URLSearchParams({ id })}`;
/** Where something is that a session made. A page shows pictures and videos, everything else can only be saved. */
export const madeAt = (session: string, file: string, save?: true) => `/api/made?${new URLSearchParams({ session, file, ...(save && { save: "" }) })}`;
/** Puts it into the owner's downloads. */
export async function saveMade(session: string, { id, name }: { id: string; name: string }): Promise<void> {
  const r = await reach(madeAt(session, id, true));
  if (!r.ok) return answer(r);
  const url = URL.createObjectURL(await r.blob());
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** Hand in a video of the owner's own. Resolves to its id. */
export const addVideo = async (file: File) => (await answer<{ id: string }>(await reach(`/api/post/add?${new URLSearchParams({ name: file.name })}`, { method: "POST", headers: { "Content-Type": "application/octet-stream", ...own }, body: file }))).id;
/** Give the team a file for a build that was saved. */
export const addBuildFile = async (build: string, file: File) => void (await answer(await reach(`/api/build/file?${new URLSearchParams({ build, name: file.name })}`, { method: "POST", headers: { "Content-Type": "application/octet-stream", ...own }, body: file })));
export const readPage = (query: Record<string, string | undefined>) => get<Page>("page", query);
export const readList = <K extends keyof Lists>(name: K, query: Record<string, string> = {}) => get<Lists[K]>("list", { ...query, name });

/** Do something. Resolves to a sentence that says what happened. */
export async function send(action: Action): Promise<string> {
  const r = await reach("/api/do", { method: "POST", headers: { "Content-Type": "application/json", ...own }, body: JSON.stringify(action) });
  return (await answer<{ said: string }>(r)).said;
}

// ---- Backups ----

/** A key file never goes into an address, and neither does its password. */
async function backup<T>(what: "open" | "check" | "keys" | "restore" | "fresh", asked: object): Promise<T> {
  return answer<T>(await reach(`/api/backup/${what}`, { method: "POST", headers: { "Content-Type": "application/json", ...own }, body: JSON.stringify(asked) }));
}

/** A key file that was chosen, with its password if it has one. */
export interface KeyFile {
  file: string;
  password: string | null;
}

/** The backups a key file leads to. */
export const openKeys = (k: KeyFile) => backup<Pick<BackupList, "backups">>("open", k);
/** Fails unless the file has every key of now. */
export const checkKeys = (k: KeyFile) => backup<object>("check", k);
export const makeKeys = (password: string | null) => backup<{ name: string; text: string }>("keys", { password });
/** `keys` null: only what is on GitHub. */
export const bringBack = (name: string, keys: KeyFile | null) => backup<{ said: string; looks: Record<string, string> }>("restore", { file: null, password: null, ...keys, name });
export const wipe = (k: KeyFile) => backup<{ said: string }>("fresh", k);

// ---- The phone ----

export class OutOfMoney extends Error {}

export interface Question {
  floor: string;
  session: string | null;
  who: string;
  text: string;
  /** Said in this call. Missing: a text message. */
  call?: string;
  /** How far the last answer was heard before the owner spoke up. */
  heard?: string;
}

/** Ask somebody on the phone. `hear` gets the answer piece by piece, while it is written. */
export async function askOnPhone(q: Question, hear: (piece: string) => void): Promise<PhoneMessage> {
  const r = await reach("/api/phone/ask", { method: "POST", headers: { "Content-Type": "application/json", ...own }, body: JSON.stringify(q) });
  if (!r.ok || !r.body) return answer(r);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    rest += value ?? "";
    const lines = rest.split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const reply = JSON.parse(line) as PhoneReply;
      if ("said" in reply) hear(reply.said);
      else if ("message" in reply) return reply.message;
      else throw reply.money ? new OutOfMoney(reply.problem) : new Error(reply.problem);
    }
    if (done) throw new Error("The answer broke off. Try again");
  }
}

/** A sentence, spoken. `before` is what they said just before, for the right tone. */
export async function speech(q: { floor: string; who: string; text: string; before?: string; voice?: string }): Promise<{ sound: ArrayBuffer; engine: VoiceEngine }> {
  const r = await reach("/api/phone/speak", { method: "POST", headers: { "Content-Type": "application/json", ...own }, body: JSON.stringify(q) });
  if (!r.ok) return answer(r);
  return { sound: await r.arrayBuffer(), engine: r.headers.get("X-Voice") as VoiceEngine };
}

/** One sentence with a narrator's voice. */
export async function hearVoice({ service, id }: Pick<Voice, "service" | "id">): Promise<ArrayBuffer> {
  const r = await reach("/api/narrator/hear", { method: "POST", headers: { "Content-Type": "application/json", ...own }, body: JSON.stringify({ service, id }) });
  return r.ok ? r.arrayBuffer() : answer(r);
}

/** What the owner said, written down. */
export const writeDown = async (recording: Blob) => answer<{ text: string; engine: VoiceEngine }>(await reach("/api/phone/hear", { method: "POST", headers: { "Content-Type": "audio/wav", ...own }, body: recording }));
