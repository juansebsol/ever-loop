"use client";

import { ArrowLeft, ArrowUp, BookOpen, FlaskConical, Hammer, Moon, Pause, Play, Scan, SlidersHorizontal, Sun, X, type LucideIcon } from "lucide-react";
import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import { Scene } from "../scene/Scene.tsx";
import type { Thing } from "../scene/Room.tsx";
import type { Action } from "../server/actions.ts";
import type { FeedItem, OfficeState, SessionInfo } from "../server/types.ts";
import { hourIn, isDark, lightAt, MIDNIGHT, NOON } from "../world/light.ts";
import { Stage, type Replay, type Seen } from "../world/stage.ts";
import { readState, readStory, send } from "./api.ts";
import { clock, day, minutes, Portrait, usd, usdShort } from "./bits.tsx";
import { ClockIn } from "./ClockIn.tsx";
import { OfficeProvider, useOffice, type OfficeTools, type View } from "./context.ts";
import { Panel, titleOf } from "./Panel.tsx";

const ASK_EVERY_MS = 3_000;
/** How much room the sheets at the sides take, with the space around them. */
const SIDE = 312;
const PANEL = 456;

/** The keyboard goes on where the owner looks. */
const takeFocus = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const m = matchMedia(query);
      m.addEventListener("change", changed);
      return () => m.removeEventListener("change", changed);
    },
    () => matchMedia(query).matches,
  );
}

/** The light follows the clock, unless the owner chose day or night. */
function useLight(at: number, timeZone: string) {
  const [chosen, setChosen] = useState(() => localStorage.getItem("office light"));
  const hour = chosen === "day" ? NOON : chosen === "night" ? MIDNIGHT : Math.floor(hourIn(timeZone, at) * 20) / 20;
  const light = useMemo(() => lightAt(hour), [hour]);
  const dark = isDark(light);
  useEffect(() => {
    document.documentElement.dataset.light = dark ? "night" : "day";
  }, [dark]);
  const turn = () => {
    const next = dark ? "day" : "night";
    // Back to the clock as soon as it says the same.
    const same = isDark(lightAt(hourIn(timeZone, at))) === (next === "night");
    if (same) localStorage.removeItem("office light");
    else localStorage.setItem("office light", next);
    setChosen(same ? null : next);
  };
  return { light, dark, turn };
}

export function Office() {
  const [stage] = useState(() => Object.assign(new Stage(), { shut: true }));
  const [, changed] = useState(0);
  const redraw = useCallback(() => changed((n) => n + 1), []);
  const [views, setViews] = useState<View[]>([]);
  const [notice, setNotice] = useState<{ text: string; wrong: boolean } | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState(false);
  const [home, setHome] = useState(0);
  const small = useMedia("(max-width: 820px)");
  const narrow = useMedia("(max-width: 1180px)");
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const [entrance, setEntrance] = useState(true);
  const [drawn, setDrawn] = useState(false);
  const ready = useCallback(() => setDrawn(true), []);
  const enter = useCallback(() => (still ? void (stage.shut = false) : stage.open()), [stage, still]);
  const entered = useCallback(() => setEntrance(false), []);
  const ask = useRef<() => Promise<void>>(async () => {});

  // Ask what is new, but only while someone looks.
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Promise<void> = Promise.resolve();
    const once = async () => {
      try {
        const state = await readState(stage.state?.session?.id ?? null, stage.seq, stage.seen, stop.signal);
        if (stop.signal.aborted) return;
        stage.receive(state);
        setOffline(null);
      } catch (e) {
        if (stop.signal.aborted) return;
        setOffline((e as Error).message);
      }
      redraw();
    };
    const now = () => (last = last.then(once));
    const again = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      void now().then(() => !stop.signal.aborted && (timer = setTimeout(again, ASK_EVERY_MS)));
    };
    ask.current = now;
    again();
    document.addEventListener("visibilitychange", again);
    return () => {
      stop.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [stage, redraw]);

  useEffect(() => {
    if (!notice || notice.wrong) return;
    const t = setTimeout(() => setNotice(null), 9_000);
    return () => clearTimeout(t);
  }, [notice]);

  const { state } = stage;
  const back = useCallback(() => setViews((v) => v.slice(0, -1)), []);
  const open = useCallback((view: View) => setViews([view]), []);

  const act = async (action: Action, after: "close" | "stay" | "back" = "close"): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setNotice(null);
    try {
      const said = await send(action);
      await ask.current();
      setNotice({ text: said, wrong: false });
      if (after === "close") setViews([]);
      if (after === "back") back();
      return true;
    } catch (e) {
      setNotice({ text: (e as Error).message, wrong: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const watch = async (id: string) => {
    setBusy(true);
    setNotice(null);
    try {
      stage.watch(await readStory(id));
      setViews([]);
    } catch (e) {
      setNotice({ text: (e as Error).message, wrong: true });
    } finally {
      setBusy(false);
      redraw();
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && back();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [back]);

  const view = views.at(-1) ?? null;
  const [dock, setDock] = useState(130);
  const composer = useRef<HTMLTextAreaElement>(null);
  const { light, dark, turn } = useLight(stage.replay?.at ?? Date.now(), state?.timeZone ?? "UTC");
  const measure = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const sizes = new ResizeObserver(() => setDock(el.offsetHeight));
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  const insets = useMemo(
    () => (small ? { top: 150, right: 0, bottom: view ? innerHeight * 0.6 : dock + 70, left: 0 } : { top: 26, right: view ? PANEL : 14, bottom: dock + 28, left: view && narrow ? 14 : SIDE }),
    [small, narrow, view !== null, dock],
  );

  // At the same place in both, so that it goes on when the office appears behind it.
  const door = entrance && <ClockIn people={state && stage.people} timeZone={state?.timeZone} drawn={drawn} still={still} problem={state ? null : offline} onOpen={enter} onDone={entered} />;
  if (!state) {
    return (
      <>
        {null}
        {door}
      </>
    );
  }

  const session = state.session;
  const running = session?.running ?? false;
  const compose = () => {
    setViews([]);
    composer.current?.focus();
  };
  const tools: OfficeTools = { stage, state, session, go: (v) => setViews((all) => [...all, v]), back, act, busy, watch, compose };

  const things: Record<Thing, string> = {
    door: running ? MENUS.session : MENUS.start,
    board: "The updates",
    shelf: "The team's notes",
    ideas: "Ideas found so far",
    safe: "Spending per session",
    phone: running ? PLACES.tell.label : MENUS.read,
  };
  const onThing = (thing: Thing) => {
    const notes = session?.topic ?? state.topic?.name;
    if (thing === "door") open({ at: running ? "session" : "start" });
    else if (thing === "board") open({ at: "updates" });
    else if (thing === "shelf") notes && open({ at: "notes", topic: notes });
    else if (thing === "ideas") open({ at: "ideas" });
    else if (thing === "safe") open({ at: "costs" });
    else if (running) compose();
    else open({ at: "read" });
  };
  const chosen = view?.at === "person" || view?.at === "screen" ? view.name : null;
  // The camera goes to a person who was chosen, and stays there while their computer is open.
  const visited = chosen !== null && views.some((v) => v.at === "person" && v.name === chosen) ? chosen : null;

  return (
    <>
      <OfficeProvider value={tools}>
        <main className="office" data-panel={view !== null} style={{ "--dock": `${dock}px` } as CSSProperties}>
          <NoPicture>
            <Scene
              stage={stage}
              insets={insets}
              light={light}
              chosen={visited}
              still={still}
              things={things}
              home={home}
              onMoved={setMoved}
              onChoose={(name) => open({ at: "person", name })}
              onThing={onThing}
              onComputer={(name) => open({ at: "screen", name })}
              onMessage={(id) => open({ at: "message", id })}
              onChange={redraw}
              onReady={ready}
            />
          </NoPicture>
          {moved && (
            <button type="button" className="whole" onClick={() => setHome((n) => n + 1)}>
              <Scan size={16} strokeWidth={1.8} aria-hidden />
              Show the whole office
            </button>
          )}

          <aside className="side" aria-label="The team and its work">
            <header>
              <div>
                <h1>{stage.session ? stage.session.title : (state.topic?.title ?? "EverLoop")}</h1>
                <Status stage={stage} state={state} />
              </div>
              <button type="button" className="plain" aria-label={dark ? "Turn on daylight" : "Make it night"} title={dark ? "Turn on daylight" : "Make it night"} onClick={turn}>
                {dark ? <Sun size={18} strokeWidth={1.7} aria-hidden /> : <Moon size={18} strokeWidth={1.7} aria-hidden />}
              </button>
            </header>
            <Attention state={state} replay={stage.replay} onAnswer={(name) => open({ at: "build", name })} />
            <Team people={stage.people} chosen={chosen} onChoose={(name) => open({ at: "person", name })} />
            <nav aria-label="Menu">
              <Item icon={BookOpen} label={MENUS.read} on={views[0]?.at === "read"} onClick={() => open({ at: "read" })} />
              <Item icon={Hammer} label={MENUS.builds} on={views[0]?.at === "builds"} badge={state.waiting.length} onClick={() => open({ at: "builds" })} />
              <Item icon={FlaskConical} label={MENUS.research} on={views[0]?.at === "research"} onClick={() => open({ at: "research" })} />
              <Item icon={SlidersHorizontal} label={MENUS.team} on={views[0]?.at === "team"} onClick={() => open({ at: "team" })} />
            </nav>
            <Money state={state} watched={stage.replay?.session ?? null} onOpen={() => open({ at: "costs" })} />
          </aside>

          <section className="console" ref={measure} aria-label="Talk to the team">
            <Latest stage={stage} timeZone={state.timeZone} onMessage={(id) => open({ at: "message", id })} onAll={() => open({ at: "updates" })} />
            {stage.replay ? (
              <Player stage={stage} replay={stage.replay} timeZone={state.timeZone} redraw={redraw} />
            ) : running ? (
              <Composer key={session!.id} field={composer} onSession={() => open({ at: "session" })} />
            ) : (
              <div className="starts">
                <button type="button" className="primary" onClick={() => open({ at: "start" })}>
                  {MENUS.start}
                </button>
                {state.canContinue && (
                  <button type="button" onClick={() => open({ at: "continue" })}>
                    {PLACES.continue.label}
                  </button>
                )}
              </div>
            )}
          </section>

          {(notice || offline || state.problem) && (
            <div className="notice" data-wrong={notice?.wrong ?? true} role="status">
              <p>{notice?.text ?? offline ?? state.problem}</p>
              {notice && (
                <button type="button" className="plain" aria-label="Close this message" onClick={() => setNotice(null)}>
                  <X size={18} aria-hidden />
                </button>
              )}
            </div>
          )}

          {view && (
            <aside className="panel" aria-label={titleOf(view, tools)}>
              <header>
                {views.length > 1 && (
                  <button type="button" className="plain" aria-label="Back" onClick={back}>
                    <ArrowLeft size={19} strokeWidth={1.8} aria-hidden />
                  </button>
                )}
                <h2>{titleOf(view, tools)}</h2>
                <button type="button" className="plain" aria-label="Close" onClick={() => setViews([])}>
                  <X size={19} strokeWidth={1.8} aria-hidden />
                </button>
              </header>
              {/* A new view starts at its top, with empty fields. */}
              <div className="body" key={`${views.length} ${JSON.stringify(view)}`} tabIndex={-1} ref={takeFocus}>
                <Panel view={view} />
              </div>
            </aside>
          )}
        </main>
      </OfficeProvider>
      {door}
    </>
  );
}

function Item({ icon: Icon, label, on, badge, onClick }: { icon: LucideIcon; label: string; on: boolean; badge?: number; onClick(): void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}>
      <Icon size={18} strokeWidth={1.7} aria-hidden />
      <span>{label}</span>
      {badge ? <b aria-label={`${badge} waiting for your answer`}>{badge}</b> : null}
    </button>
  );
}

function Status({ stage: { session: s, replay }, state: { timeZone } }: { stage: Stage; state: OfficeState }) {
  if (replay) return <p>Watching the session of {day(replay.from, timeZone)} again</p>;
  if (!s) return <p>The team has not started yet</p>;
  if (s.running) return <p data-running>At work for {minutes(s.workedMs)}</p>;
  return (
    <p>
      {s.ending.charAt(0).toUpperCase()}
      {s.ending.slice(1)}, {day(s.createdAt, timeZone)}
    </p>
  );
}

function Attention({ state, replay, onAnswer }: { state: OfficeState; replay: Replay | null; onAnswer(name: string): void }) {
  if (replay || (!state.waiting.length && !state.attention)) return null;
  return (
    <div className="attention">
      {state.waiting.map((name) => (
        <button type="button" key={name} onClick={() => onAnswer(name)}>
          The plan for {name} is waiting for your answer
        </button>
      ))}
      {state.attention && <p>{state.attention}</p>}
    </div>
  );
}

/** What was said last. */
function Latest({ stage, timeZone, onMessage, onAll }: { stage: Stage; timeZone: string; onMessage(id: string): void; onAll(): void }) {
  const last = stage.history.findLast((f): f is FeedItem & { headline: string } => Boolean(f.headline));
  if (!last) return null;
  return (
    <div className="latest">
      <button type="button" onClick={() => onMessage(last.id)}>
        <span>
          <b>{last.to ? `${last.who} to ${last.to}` : last.who}</b> <time>{clock(last.at, timeZone)}</time>
        </span>
        {last.headline}
      </button>
      <button type="button" className="all" onClick={onAll}>
        All updates
      </button>
    </div>
  );
}

/** A message to the manager, typed right here. */
function Composer({ field, onSession }: { field: React.RefObject<HTMLTextAreaElement | null>; onSession(): void }) {
  const { session, act, busy } = useOffice();
  const [text, setText] = useState("");
  const [now, setNow] = useState(false);
  const ready = text.trim() !== "" && !busy;
  const say = async () => {
    if (!ready || !session) return;
    if (await act({ action: "tell", session: session.id, text, now }, "stay")) {
      setText("");
      setNow(false);
    }
  };
  return (
    <form className="composer" onSubmit={(e) => (e.preventDefault(), void say())}>
      <div>
        <textarea
          ref={field}
          rows={1}
          aria-label={PLACES.tell.label}
          placeholder={PLACES.tell.label}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void say();
          }}
        />
        <button type="submit" className="send" aria-label="Send" aria-disabled={!ready}>
          <ArrowUp size={18} strokeWidth={2.2} aria-hidden />
        </button>
      </div>
      <footer>
        <label>
          <input type="checkbox" checked={now} onChange={(e) => setNow(e.target.checked)} />
          <span>Interrupt the team to read it now</span>
        </label>
        <button type="button" onClick={onSession}>
          {MENUS.session}
        </button>
      </footer>
    </form>
  );
}

function Money({ state: { session, money }, watched, onOpen }: { state: OfficeState; watched: SessionInfo | null; onOpen(): void }) {
  if (!money) return null;
  const cost = !watched && session?.running && session.costUsd !== null && session.capUsd ? { spent: session.costUsd, cap: session.capUsd } : null;
  return (
    <button type="button" className="money" onClick={onOpen} aria-label={PLACES.costs.label}>
      {watched && watched.costUsd !== null && (
        <span className="spent">
          <b>{usd(watched.costUsd)}</b> for this session
        </span>
      )}
      {cost && (
        <>
          <span className="spent">
            <b>{usd(cost.spent)}</b> of {usdShort(cost.cap)}
          </span>
          <span className="bar" data-high={cost.spent / cost.cap > 0.8}>
            <i style={{ width: `${Math.min(100, (cost.spent / cost.cap) * 100)}%` }} />
          </span>
          {session!.lastsMs !== null && <span className="lasts">Lasts about {minutes(session!.lastsMs)} more</span>}
        </>
      )}
      <span className="limit" data-over={money.todayUsd > money.dailyUsd}>
        <span>Today</span>
        <span>
          <b>{usd(money.todayUsd)}</b> of {usdShort(money.dailyUsd)}
        </span>
      </span>
      <span className="limit">
        <span>This month</span>
        <span>
          <b>{usd(money.monthUsd)}</b> of {usdShort(money.monthlyUsd)}
        </span>
      </span>
    </button>
  );
}

const STATE_TEXT = { working: "Working", waiting: "Waiting for the others", done: "Resting" };
export const doingOf = (p: Seen) => (p.stopped ? "Stopped at the cap" : p.state === "working" && p.doing ? p.doing.charAt(0).toUpperCase() + p.doing.slice(1) : STATE_TEXT[p.state]);

function Team({ people, chosen, onChoose }: { people: Seen[]; chosen: string | null; onChoose(name: string): void }) {
  // Who is at work comes first. Everyone else keeps their order.
  const sorted = people.toSorted((a, b) => Number(b.role === "manager") - Number(a.role === "manager") || Number(a.state === "done") - Number(b.state === "done"));
  return (
    <ul className="team" aria-label="The team">
      {sorted.map((p) => (
        <li key={p.name}>
          <button type="button" aria-pressed={p.name === chosen} data-state={p.state} onClick={() => onChoose(p.name)}>
            <Portrait name={p.name} role={p.role} state={p.state} />
            <span>
              <b>{p.name}</b>
              <small>{doingOf(p)}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** For a session that is watched again. */
function Player({ stage, replay, timeZone, redraw }: { stage: Stage; replay: Replay; timeZone: string; redraw(): void }) {
  // The time runs on without anything happening, so the slider asks for it.
  useEffect(() => {
    const t = setInterval(redraw, 250);
    return () => clearInterval(t);
  }, [redraw]);
  const { at, from, to, playing, speed } = replay;
  return (
    <section className="player" aria-label="Watch again">
      <button type="button" className="send" aria-label={playing ? "Pause" : "Play"} onClick={() => (stage.play(!playing), redraw())}>
        {playing ? <Pause size={17} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={17} fill="currentColor" strokeWidth={0} aria-hidden />}
      </button>
      <time>{clock(at, timeZone)}</time>
      <input type="range" aria-label="Moment of the session" min={from} max={to} step={1000} value={at} style={{ "--done": `${((at - from) / Math.max(1, to - from)) * 100}%` } as CSSProperties} onChange={(e) => (stage.seek(Number(e.target.value)), redraw())} />
      <div className="speeds" role="group" aria-label="Speed">
        {[1, 2, 4].map((n) => (
          <button type="button" key={n} aria-pressed={speed === n} onClick={() => (stage.speed(n), redraw())}>
            {n}x
          </button>
        ))}
      </div>
      <button type="button" onClick={() => (stage.backToNow(), redraw())}>
        Back to now
      </button>
    </section>
  );
}

/** Without 3D graphics everything else still works. */
class NoPicture extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <p className="unseen">This browser cannot draw the office in 3D. The team and the menus below work without it.</p> : this.props.children;
  }
}
