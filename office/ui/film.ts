import { useSyncExternalStore } from "react";
import { videoAt } from "./api.ts";

/**
 * The video that is open in the panel. The screen on the wall shows the very same one, so both are always at the
 * same moment. It stays while the owner looks at something about it, and goes on where it was.
 */

let open: { id: string; video: HTMLVideoElement } | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export function filmOf(id: string): HTMLVideoElement {
  if (open?.id !== id) {
    putAway();
    const video = document.createElement("video");
    video.playsInline = true;
    video.preload = "auto";
    video.src = videoAt(id);
    open = { id, video };
    tell();
  }
  return open!.video;
}

export function putAway(): void {
  if (!open) return;
  open.video.pause();
  // Without this, the browser goes on loading it.
  open.video.removeAttribute("src");
  open.video.load();
  open = null;
  tell();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useFilm = () =>
  useSyncExternalStore(
    subscribe,
    () => open?.video ?? null,
    () => null,
  );
