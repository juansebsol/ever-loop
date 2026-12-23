import { BookOpen, ChevronRight, Coffee, Globe, Hourglass, PenLine, Search, SquareTerminal, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { Role } from "../server/types.ts";
import { lookOf, ROLE_COLORS } from "../world/look.ts";

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const usdShort = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export function minutes(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "less than a minute" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const clock = (at: string | number, timeZone: string) => new Date(at).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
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
  return <Icon size={14} strokeWidth={2.4} aria-hidden />;
}

const CURLS = [[11, 15], [16, 11.5], [22, 11], [28, 14]] as const;
const LENS = "a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0-6.2 0Z";

/** A small portrait that matches the person in the room. */
export function Portrait({ name, role, size = 40 }: { name: string; role: Role; size?: number }) {
  const { skin, hair, hairColor, glasses } = lookOf(name, role);
  return (
    <svg className="portrait" width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <circle cx="20" cy="20" r="20" fill={ROLE_COLORS[role]} />
      {hair === "long" && <rect x="9" y="12" width="22" height="22" rx="9" fill={hairColor} />}
      {hair === "bob" && <rect x="8.5" y="11" width="23" height="17" rx="8" fill={hairColor} />}
      {hair === "bun" && <circle cx="20" cy="6.5" r="4" fill={hairColor} />}
      <circle cx="20" cy="21" r="10.5" fill={skin} />
      <path d="M9 21a11 11 0 0 1 22 0c-2.5-4.5-6-6-11-6s-8.5 1.5-11 6Z" fill={hairColor} />
      {hair === "curls" && CURLS.map(([x, y]) => <circle key={x} cx={x} cy={y} r="4" fill={hairColor} />)}
      <circle cx="16.3" cy="22.5" r="1.3" fill="#1d2524" />
      <circle cx="23.7" cy="22.5" r="1.3" fill="#1d2524" />
      {glasses && <path d={`M13.2 22.5${LENS}M20.6 22.5${LENS}`} fill="none" stroke="#23323a" strokeWidth="1" />}
      <path d="M17.5 27.2q2.5 1.6 5 0" fill="none" stroke="#7d3a33" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export interface MenuEntry {
  label: string;
  about?: string;
  hint?: string;
  icon?: LucideIcon;
  /** The one to choose most of the time. */
  main?: boolean;
  onChoose(): void;
}

export function Menu({ entries }: { entries: Array<MenuEntry | false | null | undefined> }) {
  return (
    <ul className="menu">
      {entries
        .filter((e): e is MenuEntry => Boolean(e))
        .map(({ label, about, hint, icon: Icon, main, onChoose }) => (
          <li key={label}>
            <button type="button" data-main={main} onClick={onChoose}>
              {Icon && <Icon size={22} aria-hidden />}
              <span>
                <b>{label}</b>
                {hint && <i>{hint}</i>}
                {about && <small>{about}</small>}
              </span>
              <ChevronRight size={18} aria-hidden />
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
