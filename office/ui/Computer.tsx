import { AppWindow, BatteryFull, ChevronLeft, ChevronRight, ExternalLink, Wifi } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { ScreenItem } from "../server/types.ts";
import { boxOf, firstDesk, frontOf, inside, moved, nextTo, programOf, PROGRAMS, pulled, sideBySide, SMALL, type Box, type Desk, type Move, type ProgramId, type Shows, type Size, type Win } from "../world/computer.ts";
import { LOOP } from "../world/opening.ts";
import { pictureAt } from "./api.ts";
import { clock, useSize } from "./bits.tsx";
import { useOffice } from "./context.ts";
import type { Taken } from "./Picture.tsx";
import { fileName, Files, History, Pictures, Shown, Terminal, Thumb, type Known } from "./programs.tsx";

/** Someone's computer, to look around on: windows that can be moved, and programs that open them. */

/** Every computer as the owner left it, for as long as the page is open. */
const left = new Map<string, Desk>();

export function Computer({ name }: { name: string }) {
  const { stage } = useOffice();
  // Another session is another computer.
  const key = `${stage.session?.id} ${name}`;
  return <Desktop key={key} id={key} name={name} />;
}

/** What is above and inside a window. */
interface Content {
  title: string;
  about?: string;
  newer?: { label: string; go(): void };
  older?: { label: string; go(): void };
  /** Puts what is shown into a window of its own. */
  take?(from: Element): void;
  /** Where the picture is, as large as it is. */
  link?: string;
  body: ReactNode;
}

function Desktop({ id, name }: { id: string; name: string }) {
  const { stage, state } = useOffice();
  const items = useSame(stage.screenOf(name));
  const of = useMemo(() => Object.fromEntries(PROGRAMS.map((p) => [p.id, items.filter((i) => i.kind === p.kind)])) as Record<ProgramId, ScreenItem[]>, [items]);
  const role = stage.people.find((p) => p.name === name)?.role;

  const [touched, setTouched] = useState<Desk | null>(() => left.get(id) ?? null);
  const first = useMemo(() => firstDesk(items, role), [items, role]);
  /** Until the owner does something, it shows what is new. */
  const desk = touched ?? first;
  const latest = useRef(first);
  latest.current = first;
  const move = useCallback((m: Move) => setTouched((before) => moved(before ?? latest.current, m)), []);
  useEffect(() => void (touched && left.set(id, touched)), [id, touched]);

  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const size = useSize(area);
  /** Buttons of programs and of windows that were put away, by window. */
  const buttons = useRef(new Map<string, HTMLElement>());
  /** From where the next window comes. */
  const origin = useRef<DOMRect | null>(null);
  const open = useCallback((shows: Shows, from: Element) => {
    origin.current = from.getBoundingClientRect();
    move({ do: "open", shows });
  }, []);
  const take = useCallback((item: ScreenItem, { size: picture, nth }: Taken, from: Element) => open({ program: PROGRAMS.find((p) => p.kind === item.kind)!.id, item: item.id, picture, nth }, from), []);
  const choose = useMemo(() => Object.fromEntries(PROGRAMS.map((p) => [p.id, (i: ScreenItem) => move({ do: "choose", id: p.id, item: i.id === of[p.id][0]?.id ? undefined : i.id })])) as Record<ProgramId, (i: ScreenItem) => void>, [of]);
  /** How large each picture is, and how many are on it when it is a sheet. */
  const [known, setKnown] = useState<ReadonlyMap<string, { size: Taken["size"]; many: number }>>(new Map());
  const learn = useCallback<Known>((item, s, many) => setKnown((before) => (before.has(item.id) ? before : new Map(before).set(item.id, { size: s, many }))), []);

  /** Null when it is about something that is not there at this moment of a session watched again. */
  const contentOf = (win: Win): Content | null => {
    const { program } = win;
    const list = of[program];
    const shown = list.find((i) => i.id === (win.item ?? win.chosen)) ?? (win.item === undefined ? list[0] : undefined);
    if (win.item !== undefined && !shown) return null;
    if (!shown) return { title: programOf(program).name, body: <p className="empty">{EMPTY[program].replace("*", name)}</p> };
    if (program === "terminal") return { title: "Terminal", body: <Terminal items={list} /> };
    if (program === "browser") return { title: "Browser", body: <History items={list} /> };

    const turn = (to: Shows) => size && move({ do: "turn", id: win.id, shows: to, box: boxOf(win, size) });
    const show = (i: ScreenItem) => (win.item === undefined ? choose[program](i) : turn({ program, item: i.id, picture: known.get(i.id)?.size }));
    const about = clock(shown.at, state.timeZone);
    if (program === "files") {
      const { newer, older } = nextTo(list.filter((i) => i.title === shown.title), shown.id);
      return {
        title: fileName(shown.title),
        about,
        newer: newer && { label: "Newer version", go: () => show(newer) },
        older: older && { label: "Older version", go: () => show(older) },
        take: win.item === undefined ? (from) => take(shown, {}, from) : undefined,
        body: win.item === undefined ? <Files items={list} shown={shown} onChoose={choose.files} onTake={take} /> : <Shown item={shown} />,
      };
    }
    const link = pictureAt(stage.session!.id, shown.id);
    const sheet = known.get(shown.id);
    if (win.nth !== undefined) {
      const { nth } = win;
      const go = (to: number) => () => turn({ program, item: shown.id, nth: to, picture: win.picture });
      const many = sheet?.many ?? 0;
      return {
        title: fileName(shown.title),
        about: many ? `${nth + 1} of ${many}` : about,
        newer: nth > 0 ? { label: "Previous picture", go: go(nth - 1) } : undefined,
        older: nth < many - 1 ? { label: "Next picture", go: go(nth + 1) } : undefined,
        link,
        body: <Shown item={shown} nth={nth} onKnown={learn} />,
      };
    }
    const { newer, older } = nextTo(list, shown.id);
    return {
      title: fileName(shown.title),
      about,
      newer: newer && { label: "Newer picture", go: () => show(newer) },
      older: older && { label: "Older picture", go: () => show(older) },
      take: win.item === undefined ? (from) => take(shown, { size: sheet?.size }, from) : undefined,
      link,
      body: win.item === undefined ? <Pictures items={list} shown={shown} onChoose={choose.pictures} onTake={take} onKnown={learn} /> : <Shown item={shown} onTake={take} onKnown={learn} />,
    };
  };

  const windows = desk.flatMap((win) => {
    const content = contentOf(win);
    return content ? [{ win, content }] : [];
  });
  const front = frontOf(windows.map((w) => w.win));
  const visible = windows.filter((w) => !w.win.minimized);
  const away = windows.filter((w) => w.win.minimized && w.win.item !== undefined);

  // The arrow keys go through the pictures of the window in front.
  const keys = useRef<Content | undefined>(undefined);
  keys.current = front?.program === "pictures" ? windows.find((w) => w.win === front)?.content : undefined;
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.("input, textarea, [contenteditable]")) return;
      const to = e.key === "ArrowLeft" ? keys.current?.newer : e.key === "ArrowRight" ? keys.current?.older : undefined;
      if (!to) return;
      e.preventDefault();
      to.go();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);

  const button = (key: string) => (el: HTMLElement | null) => void (el ? buttons.current.set(key, el) : buttons.current.delete(key));
  const small = size !== null && size.w < SMALL;
  return (
    <div className="computer" data-small={small}>
      <div className="menus">
        <svg viewBox="-134 -64 268 128" aria-hidden>
          <path d={LOOP} />
        </svg>
        <b>{front ? programOf(front.program).name : "Desktop"}</b>
        {!small && (
          <button type="button" disabled={visible.length < 2} onClick={() => size && move({ do: "arrange", boxes: sideBySide(visible.map((w) => w.win.id), size) })}>
            Side by side
          </button>
        )}
        <button type="button" disabled={!windows.length} onClick={() => move({ do: visible.length ? "hide all" : "show all" })}>
          {visible.length || !windows.length ? "Hide all" : "Show all"}
        </button>
        <span>
          <Wifi size={15} strokeWidth={2.2} aria-hidden />
          <BatteryFull size={19} strokeWidth={1.8} aria-hidden />
          <time>{clock(stage.replay?.at ?? Date.now(), state.timeZone)}</time>
        </span>
      </div>

      {/* Before the windows, so that its buttons are there when one flies to them. */}
      <div className="dock" role="group" aria-label="Programs">
        {PROGRAMS.map((p) => (
          <button
            type="button"
            key={p.id}
            ref={button(p.id)}
            data-open={desk.some((w) => w.id === p.id)}
            aria-label={p.name}
            onClick={(e) => (desk.some((w) => w.id === p.id) ? move({ do: "raise", id: p.id }) : open({ program: p.id }, e.currentTarget))}
          >
            <svg viewBox="0 0 24 24" style={{ background: `linear-gradient(${p.light}, ${p.dark})` }} aria-hidden>
              <path d={p.mark} />
            </svg>
            <span aria-hidden>
              {p.name} <small>{of[p.id].length}</small>
            </span>
          </button>
        ))}
        {away.length > 0 && <hr />}
        {away.map(({ win, content }) => (
          <button type="button" key={win.id} ref={button(win.id)} className="away" aria-label={`Open ${content.title} again`} onClick={() => move({ do: "raise", id: win.id })}>
            {win.program === "pictures" ? (
              <Thumb item={of.pictures.find((i) => i.id === win.item)!} nth={win.nth} />
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="M8 8h8M8 12h8M8 16h5" />
              </svg>
            )}
            <span aria-hidden>{content.title}</span>
          </button>
        ))}
      </div>

      <div className="area" ref={setArea}>
        {!items.length && <p className="empty">There is nothing on this computer yet. Pictures, files and commands show up here as {name} works.</p>}
        {/* Always in the same order: a window that is moved in the page would lose its place in a long text. */}
        {size &&
          windows
            .toSorted((a, b) => a.win.id.localeCompare(b.win.id))
            .map(({ win, content }) => <Window key={win.id} win={win} at={desk.indexOf(win)} front={win === front} desktop={size} content={content} move={move} origin={origin} buttons={buttons} />)}
      </div>
    </div>
  );
}

const EMPTY: Record<ProgramId, string> = {
  pictures: "No pictures yet. What * looks at shows up here.",
  files: "No files yet. What * writes shows up here.",
  terminal: "No commands yet. What * runs shows up here.",
  browser: "No pages yet. What * searches and opens shows up here.",
};

const EDGES = ["n", "e", "s", "w", "ne", "se", "sw", "nw"];

interface WindowProps {
  win: Win;
  /** Counted from the back. */
  at: number;
  front: boolean;
  desktop: Size;
  content: Content;
  move(m: Move): void;
  origin: RefObject<DOMRect | null>;
  buttons: RefObject<Map<string, HTMLElement>>;
}

function Window({ win, at, front, desktop, content: { title, about, newer, older, take, link, body }, move, origin, buttons }: WindowProps) {
  const { id, minimized } = win;
  const el = useRef<HTMLElement>(null);
  const box = boxOf(win, desktop);
  const free = desktop.w >= SMALL;

  // It flies to its button at the bottom, and back.
  const [gone, setGone] = useState(minimized);
  const was = useRef<boolean | null>(null);
  /** The button of a single picture is gone as soon as its window is back. */
  const home = useRef<DOMRect>(undefined);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = minimized;
    if (before === minimized) return;
    if (before === null) {
      if (!minimized && origin.current) fly(el.current!, origin.current, "from");
      origin.current = null;
      return;
    }
    const button = buttons.current.get(id)?.getBoundingClientRect() ?? home.current;
    home.current = button;
    if (!minimized) {
      el.current!.hidden = false;
      setGone(false);
      fly(el.current!, button, "from");
      return;
    }
    const flight = fly(el.current!, button, "to");
    if (!flight) return setGone(true);
    flight.onfinish = () => setGone(true);
    return () => flight.cancel();
  }, [minimized]);

  /** Follows the pointer until it is let go. */
  const drag = (e: PointerEvent<HTMLElement>, to: (dx: number, dy: number) => Box) => {
    if (e.button || !free) return;
    const handle = e.currentTarget;
    const [x, y] = [e.clientX, e.clientY];
    let far = false;
    const go = (now: globalThis.PointerEvent) => {
      const [dx, dy] = [now.clientX - x, now.clientY - y];
      // A click alone moves nothing.
      far ||= Math.hypot(dx, dy) > 3;
      if (far) move({ do: "place", id, box: to(dx, dy) });
    };
    const stop = () => {
      handle.removeEventListener("pointermove", go);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener("pointermove", go);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };
  const carry = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    let from = box;
    if (win.full) {
      // It gets its own size back, under the pointer.
      const own = boxOf({ ...win, full: false }, desktop);
      const { left: edge, width } = e.currentTarget.getBoundingClientRect();
      const over = e.clientX - edge;
      from = { ...own, x: over - (over / width) * own.w, y: 0 };
    }
    drag(e, (dx, dy) => inside({ ...from, x: from.x + dx, y: from.y + dy }, desktop));
  };

  return (
    <section
      ref={el}
      className="window"
      aria-label={title}
      hidden={gone}
      data-front={front}
      data-full={win.full || !free}
      data-program={win.program}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: at + 1 } as CSSProperties}
      onPointerDownCapture={() => move({ do: "raise", id })}
      onFocusCapture={() => move({ do: "raise", id })}
    >
      <header onPointerDown={carry} onDoubleClick={(e) => free && !(e.target as HTMLElement).closest("button, a") && move({ do: "fill", id })}>
        <div className="lights">
          <button type="button" aria-label="Close this window" title="Close" onClick={() => move({ do: "close", id })} />
          <button type="button" aria-label="Minimize" title="Minimize" onClick={() => move({ do: "minimize", id })} />
          {free && <button type="button" aria-label={win.full ? "Make it smaller again" : "Fill the desktop"} title={win.full ? "Smaller" : "Larger"} onClick={() => move({ do: "fill", id })} />}
        </div>
        <h3>
          {title} {about && <small>{about}</small>}
        </h3>
        <div className="tools">
          {(newer || older) && (
            <>
              <button type="button" aria-label={newer?.label ?? "Nothing newer"} title={newer?.label} disabled={!newer} onClick={newer?.go}>
                <ChevronLeft size={18} strokeWidth={2} aria-hidden />
              </button>
              <button type="button" aria-label={older?.label ?? "Nothing older"} title={older?.label} disabled={!older} onClick={older?.go}>
                <ChevronRight size={18} strokeWidth={2} aria-hidden />
              </button>
            </>
          )}
          {take && free && (
            <button type="button" aria-label="Open in a window of its own" title="Open in a window of its own" onClick={(e) => take(e.currentTarget)}>
              <AppWindow size={16} strokeWidth={1.9} aria-hidden />
            </button>
          )}
          {link && (
            <a href={link} target="_blank" rel="noreferrer noopener" aria-label="Full size, in a new tab" title="Full size, in a new tab">
              <ExternalLink size={15} strokeWidth={2} aria-hidden />
            </a>
          )}
        </div>
      </header>
      <div className="inside">{body}</div>
      {free && !win.full && EDGES.map((edge) => <i key={edge} data-edge={edge} onPointerDown={(e) => drag(e, (dx, dy) => pulled(box, edge, dx, dy))} />)}
    </section>
  );
}

/** From a button to its window, or from the window to its button. */
function fly(el: HTMLElement, button: DOMRect | undefined, way: "from" | "to"): Animation | null {
  if (!button || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const own = el.getBoundingClientRect();
  const [dx, dy] = [button.x + button.width / 2 - own.x - own.width / 2, button.y + button.height / 2 - own.y - own.height / 2];
  const there = { transform: `translate(${dx}px, ${dy}px) scale(${button.width / own.width}, ${button.height / own.height})`, opacity: 0 };
  return el.animate(way === "from" ? [there, { opacity: 1, offset: 0.4 }, {}] : [{}, { opacity: 1, offset: 0.6 }, there], { duration: 260, easing: "cubic-bezier(0.3, 0.7, 0.2, 1)", fill: way === "to" ? "forwards" : "none" });
}

/** The same list as before, unless something was added or taken away. */
function useSame(items: ScreenItem[]): ScreenItem[] {
  const kept = useRef(items);
  if (kept.current.length !== items.length || kept.current[0] !== items[0]) kept.current = items;
  return kept.current;
}
