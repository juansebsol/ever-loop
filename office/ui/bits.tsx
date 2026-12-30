import { BookOpen, ChevronRight, Coffee, Globe, Hourglass, PenLine, Search, SquareTerminal, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { Kind } from "../server/types.ts";
import { portraitOf } from "../scene/portrait.ts";
import { colorOf } from "../world/look.ts";
import { useOffice } from "./context.ts";

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const usdShort = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export function minutes(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "less than a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const clock = (at: string | number, timeZone: string) => new Date(at).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
/** What a topic or build is called in a sentence: "fernando-website" becomes "Fernando website". */
export const nameOf = (topic: string) => topic.charAt(0).toUpperCase() + topic.slice(1).replaceAll("-", " ");
export const day = (at: string | number, timeZone: string) => new Date(at).toLocaleDateString("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" });

const STEP_ICONS: Array<[RegExp, LucideIcon]> = [
  [/^reads\b/, BookOpen],
  [/^searches\b/, Search],
  [/^opens\b/, Globe],
  [/^waits\b/, Hourglass],
  [/^runs\b/, SquareTerminal],
];

/** What a step is about, as a picture. */
export function StepIcon({ doing, state }: { doing: string; state: string }) {
  if (state !== "working" && state !== "waiting") return null;
  const Icon = state === "waiting" ? Coffee : (STEP_ICONS.find(([is]) => is.test(doing))?.[1] ?? PenLine);
  return <Icon size={12} strokeWidth={2.2} aria-hidden />;
}

/** The person in the room, up close. */
export function Portrait({ name, kind: { role, color }, state, size = 36 }: { name: string; kind: Pick<Kind, "role" | "color">; state?: string; size?: number }) {
  const { style } = useOffice();
  const doing = state === "working" ? "works" : "rests";
  const show = useCallback(
    (el: HTMLCanvasElement | null) => {
      const picture = el && portraitOf(style, name, { role, color }, doing);
      if (picture) el.getContext("2d")!.drawImage(picture, 0, 0);
    },
    [style, name, role, color, doing],
  );
  return (
    <span className="portrait" data-state={state} style={{ "--role": colorOf({ role, color }), width: size, height: size } as CSSProperties} aria-hidden>
      <canvas key={`${style} ${role ?? color} ${name} ${doing}`} width={160} height={160} ref={show} />
    </span>
  );
}

/** One line of the menu on the left. Those with a `place` can be dragged. */
/** `news`: something new is there, which asks for nothing. */
export function Item({ icon: Icon, label, on, badge, news, place, state, id, expanded, onPointerDown, onClick }: { icon: LucideIcon; label: string; on: boolean; badge?: number; news?: boolean; place?: number; state?: "held" | "fresh"; id?: string; expanded?: boolean; onPointerDown?(e: PointerEvent): void; onClick(): void }) {
  return (
    <button type="button" id={id} aria-pressed={on} aria-expanded={expanded} data-place={place} data-state={state} onPointerDown={onPointerDown} onClick={onClick}>
      <Icon size={18} strokeWidth={1.7} aria-hidden />
      <span>{label}</span>
      {badge ? <b aria-label={`${badge} waiting for your answer`}>{badge}</b> : news ? <em role="img" aria-label="Something new" title="Something new" /> : null}
    </button>
  );
}

export interface MenuEntry {
  label: string;
  /** What it is set to, or how far it is. */
  hint?: string | null;
  /** The hint says that something is connected and works, that it does not, or that something new is there. */
  lit?: "good" | "bad" | "new";
  /** Only where the label is not enough. What a page is for stands on that page. */
  about?: string;
  icon?: LucideIcon;
  /** The one to choose most of the time. */
  main?: boolean;
  onChoose(): void;
}

/** One line for each. Lines that belong together are in one menu; there is a thin line between two of them. */
export function Menu({ entries }: { entries: Array<MenuEntry | false | null | undefined> }) {
  const { busy } = useOffice();
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = entries.filter((e): e is MenuEntry => Boolean(e));
  if (!shown.length) return null;
  return (
    <ul className="menu">
      {shown.map(({ label, about, hint, lit, icon: Icon, main, onChoose }) => (
        <li key={label}>
          <button type="button" data-main={main} onClick={() => (setChosen(label), onChoose())}>
            {Icon && <Icon size={19} strokeWidth={1.6} aria-hidden />}
            <span>
              <b>{label}</b>
              {about && <small>{about}</small>}
            </span>
            {busy && chosen === label ? <i role="status">One moment</i> : hint && <i data-lit={lit}>{hint}</i>}
            <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Texts come from agents: pictures in them are not loaded, and links open outside. */
export function Prose({ children }: { children: string }) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[gfm]}
        components={{
          img: ({ alt }) => <em>Picture: {alt || "without a description"}</em>,
          a: ({ href, children: text }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {text}
            </a>
          ),
          table: ({ children: rows }) => (
            <div className="wide">
              <table>{rows}</table>
            </div>
          ),
        }}
      >
        {children}
      </Markdown>
    </div>
  );
}

export function Sections({ sections }: { sections: ReadonlyArray<readonly [string, string]> }) {
  return (
    <dl className="sections">
      {sections.map(([title, text]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface Loading<T> {
  value: T | null;
  error: string | null;
  again(): void;
}

/** How large something is on the page, also after it changed. */
export function useSize(el: HTMLElement | null): { w: number; h: number } | null {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setSize((before) => (before?.w === el.clientWidth && before.h === el.clientHeight ? before : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return size;
}

/** Load something for a panel. `key` says what it is: another key loads something else. */
export function useLoaded<T>(load: () => Promise<T>, key: string): Loading<T> {
  const [result, setResult] = useState<{ key: string; value: T | null; error: string | null }>({ key, value: null, error: null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let current = true;
    load().then(
      (value) => current && setResult({ key, value, error: null }),
      (e: Error) => current && setResult({ key, value: null, error: e.message }),
    );
    return () => void (current = false);
  }, [key, turn]);
  const mine = result.key === key;
  return { value: mine ? result.value : null, error: mine ? result.error : null, again: () => setTurn((n) => n + 1) };
}

/** What `useWatched` knew last, so that a page is there at once when the owner comes back to it. */
const known = new Map<string, unknown>();

/** Load something again and again while somebody looks, because it changes elsewhere too. What was known stays on screen meanwhile. */
export function useWatched<T>(load: () => Promise<T>, key: string, everyMs: number | ((value: T | null) => number) = 3000): { value: T | null; loaded: Loading<T>; refresh(): Promise<void> } {
  const loaded = useLoaded(load, key);
  const [value, setValue] = useState<T | null>(() => (known.get(key) as T | undefined) ?? null);
  const { again } = loaded;
  const keep = (next: T) => {
    known.set(key, next);
    setValue(next);
  };
  useEffect(() => {
    if (loaded.value) keep(loaded.value);
  }, [loaded.value]);
  const every = typeof everyMs === "number" ? everyMs : everyMs(value);
  useEffect(() => {
    const look = () => document.hidden || again();
    const timer = setInterval(look, every);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [every]);
  return { value, loaded, refresh: async () => keep(await load()) };
}

export function Loaded<T>({ from, children }: { from: Loading<T>; children(value: T): ReactNode }) {
  if (from.error) {
    return (
      <div className="wrong" role="alert">
        <p>{from.error}</p>
        <button type="button" onClick={from.again}>
          Try again
        </button>
      </div>
    );
  }
  return from.value === null ? <p className="loading">Loading</p> : <>{children(from.value)}</>;
}
