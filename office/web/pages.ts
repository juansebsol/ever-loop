import type { Asked } from "./node/http.ts";

/** The tabs in which the office is open. The worker asks them for what only a page can do. */

export type FromPage =
  /** Hello. The page holds a lock with this name for as long as it is there. */
  | { page: string }
  | { ask: Asked }
  /** A way for the service worker. */
  | { serve: MessagePort }
  /** A way to the worker for the voices, which this page started. */
  | { voices: MessagePort }
  /** On a link to Google. */
  | { clicked: true }
  /** Make room for a newer version. */
  | { leave: true };
export type ToPage = { built: number } | { open: string } | { voices: "start" | "stop" } | { left: true } | { reload: true };

export interface Page {
  tell(m: ToPage): void;
  /** Gets the way to a worker for the voices that this page started. */
  voices?: (port: MessagePort) => void;
}

export const pages = new Set<Page>();
const gone = new Set<(page: Page) => void>();

export function pageClosed(page: Page): void {
  pages.delete(page);
  for (const tell of gone) tell(page);
}
/** To know when a page goes that somebody relies on. */
export const onClosed = (tell: (page: Page) => void): void => void gone.add(tell);

/** The page that asked for something last: that one is being used. */
export function used(page: Page): void {
  if (!pages.delete(page)) return;
  pages.add(page);
}
export const inUse = (): Page | null => [...pages].at(-1) ?? null;

/** Show a website, or a folder or file of the office, in a new tab. */
export function openPlace(path: string): void {
  inUse()?.tell({ open: /^https?:/.test(path) ? path : `/files${path.split("/").map(encodeURIComponent).join("/")}` });
}
