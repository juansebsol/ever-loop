import { BookOpen, CalendarDays, Clapperboard, ClipboardList, Cpu, DollarSign, FlaskConical, Hammer, LayoutGrid, Lightbulb, ListChecks, Phone as Handset, Pin, ScrollText, SlidersHorizontal, Users, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as Pressed, type PointerEvent as Pointed, type RefObject } from "react";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import { agentType, type AgentTypeId } from "../../src/people.ts";
import type { FloorInfo } from "../server/types.ts";
import { APPS, isIdle, MOST, pinAt, readPins, startPins, unpin, waitingElsewhere, type AppId } from "../world/apps.ts";
import { TEAM } from "../world/places.ts";
import { Item } from "./bits.tsx";
import { jobOn } from "./builds.tsx";
import { useOffice, type View } from "./context.ts";

/** The menu on the left with four apps of the owner's choice, and the sheet with all of them. */

export const ALL_APPS = "All apps";

const ICONS: Record<Exclude<AppId, "work">, LucideIcon> = {
  scripts: ScrollText,
  calendar: CalendarDays,
  posts: Clapperboard,
  ideas: Lightbulb,
  research: FlaskConical,
  read: BookOpen,
  phone: Handset,
  team: Users,
  rules: ListChecks,
  gpu: Cpu,
  spending: DollarSign,
};
const NAMES: Record<Exclude<AppId, "work">, string> = {
  scripts: "Scripts",
  calendar: "Calendar",
  posts: "Posts",
  ideas: "Ideas",
  research: MENUS.research,
  read: MENUS.read,
  phone: "Phone",
  team: TEAM,
  rules: "Rules",
  gpu: PLACES.gpu.label,
  spending: MENUS.spending,
};
const VIEWS: Record<AppId, View> = {
  work: { at: "builds" },
  scripts: { at: "scripts", tab: "read" },
  calendar: { at: "calendar" },
  posts: { at: "posts", tab: "check" },
  ideas: { at: "ideas" },
  research: { at: "research" },
  read: { at: "read" },
  phone: { at: "phone" },
  team: { at: "team" },
  rules: { at: "rules" },
  gpu: { at: "gpu" },
  spending: { at: "spending" },
};
/** An app is open while its first page or one of these is at the bottom of what is open. */
const ALSO: Partial<Record<View["at"], AppId>> = { build: "work", "build-speaks": "work", "new-build": "work", script: "scripts", post: "posts", chat: "phone", call: "phone" };

const iconOf = (app: AppId, floor: FloorInfo) => (app === "work" ? (jobOn(floor).one === "job" ? ClipboardList : Hammer) : ICONS[app]);
const nameOf = (app: AppId, floor: FloorInfo) => (app === "work" ? jobOn(floor).many : NAMES[app]);
const appOf = (at: View["at"] | undefined): AppId | null => (at && ((Object.keys(VIEWS) as AppId[]).find((a) => VIEWS[a].at === at) ?? ALSO[at])) || null;

/** Jobs whose plan waits for an answer. One that came with a script or with designs is answered there. */
export const plansOf = (floor: FloorInfo): string[] => floor.waiting.filter((job) => !floor.toRead.includes(job) && !floor.toPick.some((r) => r.topic === job));

interface Held {
  app: AppId;
  /** It was taken out of the menu, not from the sheet. */
  pinned: boolean;
  /** The place in the menu it is held over. */
  over: number | null;
}

/** What the menu and the sheet share. */
export interface Launcher {
  shown: boolean;
  show(on: boolean): void;
  floor: FloorInfo | null;
  pins: AppId[];
  /** Other ones than at the beginning. */
  changed: boolean;
  put(app: AppId, place: number): void;
  drop(app: AppId): void;
  reset(): void;
  waiting: Partial<Record<AppId, number>>;
  /** Where something is that the team made and the owner did not look at yet. */
  news: ReadonlySet<AppId>;
  /** The one that gets a place next, after a click on its pin. */
  choosing: AppId | null;
  choose(app: AppId | null): void;
  /** The one that was put there last. */
  fresh: AppId | null;
  held: Held | null;
  hold(app: AppId, pinned: boolean): (e: Pointed) => void;
  /** True after a drag, so that letting go does not count as a click. */
  dragged(): boolean;
  ghost: RefObject<HTMLSpanElement | null>;
  menu: RefObject<HTMLElement | null>;
  /** Undo the last thing that is open. False when there is none. */
  escape(): boolean;
}

/** `onShow`: makes room for the sheet. */
export function useLauncher(floor: FloorInfo | null, videos: number, onShow: () => void): Launcher {
  const [kept, setKept] = useState(() => readPins(localStorage.getItem("office pins")));
  const [shown, setShown] = useState(false);
  const [choosing, choose] = useState<AppId | null>(null);
  const [fresh, setFresh] = useState<AppId | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const ghost = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLElement>(null);
  const moved = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  useEffect(() => setShown(false), [floor?.id]);

  const start = floor ? startPins(floor) : [];
  const pins = (floor && kept[floor.id]) ?? start;
  const keep = (list: AppId[] | null) => {
    if (!floor) return;
    const { [floor.id]: _, ...others } = kept;
    const next = list && String(list) !== String(start) ? { ...others, [floor.id]: list } : others;
    localStorage.setItem("office pins", JSON.stringify(next));
    setKept(next);
    choose(null);
  };
  const put = (app: AppId, place: number) => {
    keep(pinAt(pins, app, place));
    setFresh(app);
  };
  const drop = (app: AppId) => {
    keep(unpin(pins, app));
    setFresh(null);
  };

  /** With a mouse, a pen or a finger. A few pixels do not count, because hands shake. */
  const hold = (app: AppId, pinned: boolean) => (e: Pointed) => {
    moved.current = false;
    if (e.button !== 0 || !e.isPrimary || !floor) return;
    const from = { x: e.clientX, y: e.clientY };
    let over: number | null = null;
    const move = (at: PointerEvent) => {
      if (!moved.current) {
        if (Math.hypot(at.clientX - from.x, at.clientY - from.y) < 6) return;
        moved.current = true;
        choose(null);
        setFresh(null);
        setHeld({ app, pinned, over });
      }
      if (ghost.current) ghost.current.style.transform = `translate(${at.clientX}px, ${at.clientY}px) translate(-50%, -50%)`;
      const next = placeAt(menu.current, at.clientX, at.clientY);
      if (next !== over) setHeld({ app, pinned, over: (over = next) });
    };
    const end = (at: PointerEvent) => {
      stop.current?.();
      if (!moved.current) return;
      // The click that may follow is over by then.
      setTimeout(() => (moved.current = false));
      if (at.type === "pointercancel") return;
      if (over !== null) put(app, over);
      else if (pinned && shown) drop(app);
    };
    stop.current?.();
    stop.current = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      setHeld(null);
      stop.current = null;
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  };

  return {
    shown,
    show: (on) => {
      setShown(on);
      choose(null);
      if (on) onShow();
    },
    floor,
    pins,
    changed: String(pins) !== String(start),
    put,
    drop,
    reset: () => keep(null),
    news: new Set(floor?.results.map((r) => r.home)),
    waiting: floor ? { work: plansOf(floor).length + floor.toPick.length, scripts: floor.toRead.length, posts: videos } : {},
    choosing,
    choose,
    fresh,
    held,
    hold,
    dragged: () => moved.current,
    ghost,
    menu,
    escape: () => {
      if (held) stop.current?.();
      else if (choosing) choose(null);
      else if (shown) setShown(false);
      else return false;
      return true;
    },
  };
}

/** The place in the menu below the pointer. Next to it counts too, so that nobody has to aim. */
function placeAt(menu: HTMLElement | null, x: number, y: number): number | null {
  const places = [...(menu?.querySelectorAll<HTMLElement>("[data-place]") ?? [])].map((el) => ({ place: Number(el.dataset.place), r: el.getBoundingClientRect() }));
  // In a small window they stand side by side.
  const [aside, above] = places.length > 1 && places[0]!.r.top === places[1]!.r.top ? [0, 40] : [36, 0];
  return places.find(({ r }) => x >= r.left - aside && x < r.right + aside && y >= r.top - above && y < r.bottom + above)?.place ?? null;
}

const waitsText = (n: number) => `${n} waiting for your answer`;

/** `view`: the first page of what is open. */
export function AppMenu({ of: l, view }: { of: Launcher; view: View | undefined }) {
  const { open } = useOffice();
  const { floor, held, pins } = l;
  if (!floor) return null;
  const app = view?.at === "result" ? view.home : appOf(view?.at);
  // While something is held over it, the menu looks as it would after letting go.
  const list = held && held.over !== null ? pinAt(pins, held.app, held.over) : pins;
  const gaps = l.shown || held ? Array.from({ length: MOST - list.length }, (_, i) => list.length + i) : [];
  const settings = view?.at === "settings";
  return (
    <nav aria-label="Menu" ref={l.menu} data-held={held !== null} data-all={l.shown}>
      {list.map((a, i) => (
        <Item
          key={a}
          icon={iconOf(a, floor)}
          label={nameOf(a, floor)}
          on={!l.shown && app === a}
          badge={l.waiting[a]}
          news={l.news.has(a)}
          place={i}
          state={held?.app === a && held.over !== null ? "held" : l.fresh === a ? "fresh" : undefined}
          onPointerDown={l.hold(a, true)}
          onClick={() => l.dragged() || open(VIEWS[a])}
        />
      ))}
      {gaps.map((i) => (
        <p key={i} className="gap" data-place={i}>
          Drag an app here
        </p>
      ))}
      <Item icon={LayoutGrid} label={ALL_APPS} on={l.shown || (app !== null && !pins.includes(app))} badge={waitingElsewhere(pins, l.waiting)} news={[...l.news].some((a) => !pins.includes(a))} id="all-apps" expanded={l.shown} onClick={() => l.show(!l.shown)} />
      <Item icon={SlidersHorizontal} label={MENUS.settings} on={!l.shown && settings} onClick={() => open({ at: "settings" })} />
    </nav>
  );
}

/** The calendar shows the date, like the one on a wall. */
function Tile({ app, floor }: { app: AppId; floor: FloorInfo }) {
  const { state } = useOffice();
  const Icon = iconOf(app, floor);
  if (app !== "calendar") {
    return (
      <span className="tile">
        <Icon size={28} strokeWidth={1.5} aria-hidden />
      </span>
    );
  }
  const today = (as: Intl.DateTimeFormatOptions) => new Date().toLocaleDateString("en-US", { timeZone: state.timeZone, ...as });
  return (
    <span className="tile date" aria-hidden>
      <small>{today({ weekday: "short" })}</small>
      {today({ day: "numeric" })}
    </span>
  );
}

const COLUMNS = 4;

export function AllApps({ of: l }: { of: Launcher }) {
  const { open } = useOffice();
  const grid = useRef<HTMLUListElement>(null);
  const { floor, pins, choosing, held } = l;
  useEffect(() => {
    if (!l.shown) return;
    grid.current?.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      // Unless an app was opened, and the keyboard goes on there.
      if (document.activeElement === document.body) document.getElementById("all-apps")?.focus({ preventScroll: true });
    };
  }, [l.shown]);
  const places = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (choosing) places.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [choosing]);

  const arrows = (e: Pressed) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    const all = [...(grid.current?.querySelectorAll<HTMLElement>(".launch") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (!step || at < 0) return;
    e.preventDefault();
    all[at + step]?.focus();
  };
  if (!floor) return null;
  const pin = (app: AppId) => {
    if (pins.includes(app)) l.drop(app);
    else if (pins.length < MOST) l.put(app, pins.length);
    else l.choose(choosing === app ? null : app);
  };

  return (
    <>
      {l.shown && (
        <>
          <div className="veil" onClick={() => l.show(false)} />
          <section className="apps" role="dialog" aria-label={ALL_APPS} data-held={held !== null}>
            <header>
              <h2>{ALL_APPS}</h2>
              <button type="button" className="plain" aria-label="Close" onClick={() => l.show(false)}>
                <X size={19} strokeWidth={1.8} aria-hidden />
              </button>
            </header>
            <ul ref={grid} onKeyDown={arrows} style={{ "--columns": COLUMNS } as CSSProperties}>
              {APPS.map((app) => {
                const on = pins.includes(app);
                const idle = isIdle(app, floor);
                const name = nameOf(app, floor);
                const waits = l.waiting[app] ?? 0;
                return (
                  <li key={app} data-pinned={on} data-idle={idle} data-choosing={choosing === app} data-away={held?.app === app}>
                    <button type="button" className="launch" onPointerDown={l.hold(app, false)} onClick={() => l.dragged() || open(VIEWS[app])}>
                      <Tile app={app} floor={floor} />
                      <b>{name}</b>
                      {idle && <small>Nobody here</small>}
                    </button>
                    {waits > 0 && (
                      <b className="waits" aria-label={waitsText(waits)}>
                        {waits}
                      </b>
                    )}
                    {!waits && l.news.has(app) && <em className="waits" role="img" aria-label="Something new" />}
                    <button type="button" className="tack" aria-pressed={on} aria-label={on ? `Unpin ${name}` : `Pin ${name}`} title={on ? "Unpin" : "Pin"} onClick={() => pin(app)}>
                      <Pin size={14} strokeWidth={1.8} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
            <footer>
              {choosing ? (
                <>
                  <p>Put it in place of</p>
                  <div ref={places}>
                    {pins.map((a, i) => {
                      const Icon = iconOf(a, floor);
                      return (
                        <button type="button" key={a} onClick={() => l.put(choosing, i)}>
                          <Icon size={16} strokeWidth={1.7} aria-hidden />
                          {nameOf(a, floor)}
                        </button>
                      );
                    })}
                    <button type="button" className="quiet" onClick={() => l.choose(null)}>
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p>Drag an app to the menu, or click its pin.{!l.changed && " Every floor has its own four."}</p>
                  {l.changed && (
                    <button type="button" className="link" onClick={l.reset}>
                      Back to how it was
                    </button>
                  )}
                </>
              )}
            </footer>
          </section>
        </>
      )}
      {held && (
        <span className="ghost" ref={l.ghost} aria-hidden>
          <Tile app={held.app} floor={floor} />
        </span>
      )}
    </>
  );
}

/** An app that nobody on this floor works with: who could, and the way there. */
export function Idle({ app }: { app: AppId }) {
  const { floor, state, visit, open, go } = useOffice();
  if (!floor) return null;
  const Icon = iconOf(app, floor);
  const hire = (as: AgentTypeId) => ({ label: `Add a ${agentType(as).name}`, act: () => go({ at: "hire", as }) });
  /** Research has a floor of its own, so some work is only on another one. */
  const elsewhere = (team: "software" | "production" | "research") => {
    const other = state.building?.floors.find((f) => !f.closed && !isIdle(app, f));
    if (!other) return { label: `Add a ${{ software: "Websites", production: "Production", research: "Research" }[team]} floor`, act: () => go({ at: "add-floor", team }) };
    return {
      label: `Go to ${other.name}`,
      act: () => {
        visit(other.id);
        open(VIEWS[app]);
      },
    };
  };
  const { text, label, act } =
    app === "research"
      ? { text: "Nobody here does research. Topics and experiments have a floor of their own, with a team for it.", ...elsewhere("research") }
      : floor.work === "research"
        ? { text: `This floor only does research. ${app === "work" ? "Builds are made" : app === "scripts" ? "Scripts are written" : "Videos are made"} on the other floors.`, ...elsewhere(app === "work" ? "software" : "production") }
        : app === "scripts"
          ? { text: "Nobody here writes scripts. With a Script Writer in the team, they appear here for you to read before anything is made.", ...hire("script-writer") }
          : { text: "Nobody here makes videos. With a Video Editor in the team, finished videos appear here for you to check before anything is posted.", ...hire("video-editor") };
  return (
    <div className="no-one">
      <span className="tile">
        <Icon size={28} strokeWidth={1.5} aria-hidden />
      </span>
      <p>{text}</p>
      <button type="button" className="primary" onClick={act}>
        {label}
      </button>
    </div>
  );
}
