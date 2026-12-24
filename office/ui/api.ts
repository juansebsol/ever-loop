import type { Action } from "../server/actions.ts";
import type { Lists } from "../server/reads.ts";
import type { OfficeState, Page, Story } from "../server/types.ts";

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
export const readPage = (query: Record<string, string | undefined>) => get<Page>("page", query);
export const readList = <K extends keyof Lists>(name: K, query: Record<string, string> = {}) => get<Lists[K]>("list", { ...query, name });

/** Do something. Resolves to a sentence that says what happened. */
export async function send(action: Action): Promise<string> {
  const r = await reach("/api/do", { method: "POST", headers: { "Content-Type": "application/json", "X-EverLoop": "office" }, body: JSON.stringify(action) });
  return (await answer<{ said: string }>(r)).said;
}
