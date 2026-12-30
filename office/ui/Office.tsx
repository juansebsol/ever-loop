"use client";

import { ArrowLeft, ArrowUp, Moon, Pause, Play, Scan, Sun, X } from "lucide-react";
import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import { CONNECTIONS, type ConnectionId } from "../../src/connections.ts";
import { Scene } from "../scene/Scene.tsx";
import type { Thing } from "../scene/Room.tsx";
import type { Action } from "../server/actions.ts";
import type { BuildingInfo, FeedItem, FloorInfo, OfficeState, ResultHint, SessionInfo } from "../server/types.ts";
import { boardOf, designOf, styleOf, type BoardId, type DesignId, type StyleId } from "../world/designs.ts";
import { DAY_OUTSIDE, hourIn, isDark, lightAt, MIDNIGHT, NOON } from "../world/light.ts";
import { fromTo } from "../world/look.ts";
import { seeText } from "../world/result.ts";
import { Stage, teamOf, type Replay, type Seen } from "../world/stage.ts";
import { readList, readState, readStory, send } from "./api.ts";
import { clock, day, minutes, Portrait, usd, usdShort } from "./bits.tsx";
import { jobOn } from "./builds.tsx";
import { OfficeProvider, useOffice, type OfficeTools, type View } from "./context.ts";
import { BuildingSide, Elevator, FIRST_FLOOR, reached, Sign, Storey, waitsOn } from "./floors.tsx";
import { putAway, useFilm } from "./film.ts";
import { FloorMenu } from "./FloorMenu.tsx";
import { Guide, Reminder } from "./Guide.tsx";
import { saidBefore } from "./looks.ts";
import { AllApps, AppMenu, plansOf, useLauncher } from "./Launcher.tsx";
import { Opening } from "./Opening.tsx";
import { Panel, titleOf } from "./Panel.tsx";
import { RESULT_ICONS, resultView } from "./Result.tsx";
import { ACCOUNT_VIEWS } from "./settings.tsx";
import { useLine } from "./line.ts";
import { CallBar } from "./Phone.tsx";

const ASK_EVERY_MS = 3_000;
/** How much room the sheets at the sides take, with the space around them. */
const SIDE = 312;
const PANEL = 456;
/** Until it is known which time the owner set. */
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** The names of the floors stand beside the building. */
const NAMES = 216;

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

function heightOf(el: HTMLElement | null, tell: (height: number) => void) {
  if (!el) return;
  const sizes = new ResizeObserver(() => tell(el.offsetHeight));
  sizes.observe(el);
  return () => sizes.disconnect();
}

/** The light follows the clock, unless the owner chose day or night. */
function useLight(at: number, timeZone: string) {
  const [chosen, setChosen] = useState(() => localStorage.getItem("office light"));
  const hour = chosen === "day" ? NOON : chosen === "night" ? MIDNIGHT : Math.floor(hourIn(timeZone, at) * 20) / 20;
  const [light, daylight] = useMemo(() => [lightAt(hour), lightAt(hour, DAY_OUTSIDE)], [hour]);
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
  return { light, daylight, dark, turn };
}

/** How the building, the people and the board look is kept in this browser, like the light. */
function useKept<T extends string>(key: string, read: (kept: string | null) => T): [T, (to: T) => void] {
  const [value, setValue] = useState(() => read(localStorage.getItem(key)));
  const keep = useCallback(
    (to: T) => {
      localStorage.setItem(key, to);
      setValue(to);
    },
    [key],
  );
  return [value, keep];
}

export function Office() {
  const [stage] = useState(() => Object.assign(new Stage(), { shut: true }));
  const [, changed] = useState(0);
  const redraw = useCallback(() => changed((n) => n + 1), []);
  const [views, setViews] = useState<View[]>([]);
  const [notice, setNotice] = useState<{ text: string; wrong: boolean; undo?: Action } | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moved, setMoved] = useState(false);
  const [home, setHome] = useState(0);
  const small = useMedia("(max-width: 820px)");
  const narrow = useMedia("(max-width: 1180px)");
  const still = useMedia("(prefers-reduced-motion: reduce)");
  /** The office opens: first it is behind a sheet, then it can be seen through it, then the sheet is gone. */
  const [opening, setOpening] = useState<"behind" | "seen" | null>("behind");
  const near = useRef(1);
  const [drawn, setDrawn] = useState(false);
  const ready = useCallback(() => setDrawn(true), []);
  const seen = useCallback(() => {
    stage.shut = false;
    setOpening("seen");
  }, [stage]);
  const opened = useCallback(() => setOpening(null), []);
  const ask = useRef<() => Promise<void>>(async () => {});
  /** Which of several sessions at work on this floor to show. Null: the newest. */
  const pick = useRef<string | null>(null);

  // Ask what is new, but only while someone looks.
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Promise<void> = Promise.resolve();
    const once = async () => {
      try {
        const state = await readState({ floor: stage.going ?? stage.state?.floor ?? null, pick: pick.current, session: stage.state?.session?.id ?? null, seq: stage.seq, screens: stage.seen }, stop.signal);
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

  // The page began again after a backup was brought back, or after a fresh start.
  useEffect(() => {
    const text = saidBefore();
    if (text) setNotice({ text, wrong: false });
  }, []);
  useEffect(() => {
    if (!notice || notice.wrong) return;
    const t = setTimeout(() => setNotice(null), notice.undo ? 14_000 : 9_000);
    return () => clearTimeout(t);
  }, [notice]);

  const { state } = stage;
  const fresh = state?.building?.fresh ?? false;
  /** The steps for somebody who is new here. */
  const [guide, setGuide] = useState(false);
  const [reminder, setReminder] = useKept("office reminder", (kept) => (kept === "hidden" ? "hidden" : "shown"));
  useEffect(() => {
    if (!fresh) return;
    setGuide(true);
    setReminder("shown");
  }, [fresh]);
  const [broken, setBroken] = useState<ConnectionId[]>([]);
  const asked = useRef(0);
  const recheck = useCallback(async () => {
    const mine = ++asked.current;
    const found = await readList("broken").catch(() => null);
    if (found && mine === asked.current) setBroken(found);
  }, []);
  const known = state !== null && state !== undefined && !state.loading;
  useEffect(() => {
    if (known) void recheck();
  }, [known]);
  const goTo = useCallback(
    (to: string | null) => {
      if (to !== stage.going) pick.current = null;
      stage.go(to);
      redraw();
      void ask.current();
    },
    [stage, redraw],
  );
  const visit = useCallback((to: string | null) => (goTo(to), setViews([])), [goTo]);
  const show = (id: string) => {
    pick.current = id;
    void ask.current();
  };
  const back = useCallback(() => setViews((v) => v.slice(0, -1)), []);
  const open = useCallback((view: View) => setViews([view]), []);
  const swap = useCallback((view: View) => setViews((v) => [...v.slice(0, -1), view]), []);
  const close = useCallback(() => setViews([]), []);

  const order = async (action: Action): Promise<string> => {
    const said = await send(action);
    // What was just started is what the owner wants to see.
    if (action.action === "start" || action.action === "answer") pick.current = null;
    if (action.action === "continue") pick.current = action.session;
    return said;
  };
  const run: OfficeTools["run"] = async (work, after = "close", undo) => {
    if (busy) return false;
    setBusy(true);
    setNotice(null);
    try {
      const said = await work(order);
      await ask.current();
      setNotice({ text: said, wrong: false, undo });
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

  const act: OfficeTools["act"] = (action, after, undo) => run((send) => send(action), after, undo);

  const watch = async (id: string, at: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const story = await readStory(id);
      if (at !== stage.going) visit(at);
      stage.watch(story);
      setViews([]);
    } catch (e) {
      setNotice({ text: (e as Error).message, wrong: true });
    } finally {
      setBusy(false);
      redraw();
    }
  };

  const floors = stage.storeys;
  const floor = floors.find((f) => f.id === stage.going) ?? null;
  // Like scripts, videos wait where a team is there for them.
  const videos = floor?.videos ? (state?.channel.waiting ?? 0) : 0;
  const apps = useLauncher(floor, videos, close);
  // Whatever is opened comes instead of it.
  useEffect(() => {
    if (views.length && apps.shown) apps.show(false);
  }, [views]);
  useEffect(() => {
    // A card that lies on top of everything closes by itself, and only that.
    const key = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(":popover-open") && !apps.escape() && back();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  const view = views.at(-1) ?? null;
  /** A video is open, or something about it. Then it is on the screen on the wall, too. */
  const film = useFilm();
  const films = views.some((v) => v.at === "post" || v.at === "result");
  const filming = films && film !== null;
  useEffect(() => {
    if (!films) putAway();
  }, [films]);
  const { call } = useLine();
  const [dock, setDock] = useState(130);
  const [top, setTop] = useState(180);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [design, setDesign] = useKept("office building", designOf);
  const [style, setStyle] = useKept("office people", styleOf);
  const [board, setBoard] = useKept("office board", boardOf);
  /** From inside nothing of it can be seen, so the owner steps out. The choice stays open beside it, where there is room for both. */
  const redesign = (to: DesignId) => {
    setDesign(to);
    if (stage.going !== null) goTo(null);
    if (small) setViews([]);
  };
  /** The team is seen from inside, and those who walk around the building from outside. */
  const restyle = (to: StyleId) => {
    setStyle(to);
    if (small) setViews([]);
  };
  /** It hangs inside, so the owner goes back to the floor that was open last. */
  const rehang = (to: BoardId) => {
    setBoard(to);
    if (stage.going === null && stage.floor) goTo(stage.floor.id);
  };
  const { light, daylight, dark, turn } = useLight(stage.replay?.at ?? Date.now(), state?.timeZone ?? HERE);
  const measure = useCallback((el: HTMLElement | null) => heightOf(el, setDock), []);
  const measureTop = useCallback((el: HTMLElement | null) => heightOf(el, setTop), []);
  /** The whole building is shown. */
  const outside = state !== null && stage.going === null;
  const insets = useMemo(() => {
    if (small) return { top: top + (outside ? 26 : 40), right: outside ? 150 : 0, bottom: view ? innerHeight * 0.6 : outside ? 76 : dock + 70, left: outside ? 8 : 0 };
    return { top: 26, right: (view ? PANEL : 14) + (outside ? NAMES : 0), bottom: outside ? 26 : dock + 28, left: view && narrow ? 14 : SIDE };
  }, [small, narrow, view !== null, dock, top, outside]);

  // At the same place in both, so that it goes on when the office appears behind it.
  const sheet = opening && <Opening known={state !== null && !state.loading} drawn={drawn} still={still} problem={state ? null : offline} near={near} onOpen={seen} onDone={opened} />;
  if (!state) {
    return (
      <>
        {null}
        {sheet}
      </>
    );
  }

  // On the way to another floor, what was read is still about the last one.
  const here = floor !== null && state.floor === floor.id && !state.loading;
  const session = here ? state.session : null;
  const running = session?.running ?? false;
  /** What the team made last, or what the owner did not look at yet. */
  const result = here ? state.result : null;
  const See = RESULT_ICONS[result?.kind ?? "report"];
  const research = floor?.work === "research";
  const jobs = jobOn(floor);
  const begin: { label: string; view: View } = fresh ? { label: FIRST_FLOOR, view: { at: "add-floor" } } : research ? { label: MENUS.start, view: { at: "start" } } : { label: jobs.start, view: { at: "new-build" } };
  /** Not when it is open already: what was typed there would be gone. */
  const beginNow = () => views.at(-1)?.at !== begin.view.at && open(begin.view);
  const compose = () => {
    setViews([]);
    composer.current?.focus();
  };
  const tools: OfficeTools = { stage, state, floor, visit, session, go: (v) => setViews((all) => [...all, v]), open, swap, back, deep: views.length > 1, close, act, run, busy, refresh: () => ask.current(), broken, recheck, show, watch, compose, design, redesign, style, restyle, board, rehang };

  const things: Record<Thing, string> = {
    door: running ? MENUS.session : begin.label,
    board: "Updates",
    shelf: "The team's notes",
    ideas: "Ideas found so far",
    safe: MENUS.spending,
    phone: "Text or call the team",
  };
  const onThing = (thing: Thing) => {
    const notes = session?.topic ?? (research ? state.topic?.name : undefined);
    if (thing === "door") running ? open({ at: "session" }) : beginNow();
    else if (thing === "board") {
      open({ at: "updates", onBoard: true });
      // Also when the owner looked away since the last click.
      setHome((n) => n + 1);
    }
    else if (thing === "shelf") notes && open({ at: "notes", topic: notes });
    else if (thing === "ideas") open({ at: "ideas" });
    else if (thing === "safe") open({ at: "spending" });
    else open({ at: "phone" });
  };
  const lamp = (
    <button type="button" className="plain" aria-label={dark ? "Turn on daylight" : "Make it night"} title={dark ? "Turn on daylight" : "Make it night"} onClick={turn}>
      {dark ? <Sun size={18} strokeWidth={1.7} aria-hidden /> : <Moon size={18} strokeWidth={1.7} aria-hidden />}
    </button>
  );
  const accountsLeft = !stage.replay && (
    <Reminder
      hidden={reminder === "hidden"}
      onOpen={() => (setNotice(null), setViews([]), setGuide(true))}
      onHide={() => (setReminder("hidden"), setNotice({ text: `Your accounts are always in "${MENUS.settings}", under "${PLACES.login.label}".`, wrong: false }))}
    />
  );
  const elevator = !outside && floor && <Elevator floors={floors} at={floor.id} onFloor={visit} />;
  const onLine = call && call.state !== "over" && call.floor === stage.going && !stage.replay ? call : null;
  const chosen = view?.at === "person" || view?.at === "screen" || view?.at === "chat" ? view.name : view?.at === "call" ? (onLine?.who ?? null) : null;
  // The camera goes to a person who was chosen or is on the phone, and stays there while their computer is open.
  const visited = chosen !== null && (view?.at === "call" || views.some((v) => v.at === "person" && v.name === chosen)) ? chosen : null;
  // It goes to the board while another one is chosen, and after a click on it, also while one of its updates is read, or a video plays there.
  const facing = !outside && ((view?.at === "appearance" && view.tab === "board") || (filming && board === "screen") || views.some((v) => v.at === "updates" && v.onBoard));

  return (
    <>
      <OfficeProvider value={tools}>
        <main className="office" data-panel={view !== null} data-all={apps.shown} data-outside={outside} data-behind={opening === "behind"} style={{ "--dock": `${outside ? 0 : dock}px`, "--top": `${top}px` } as CSSProperties}>
          <NoPicture>
            <Scene
              stage={stage}
              insets={insets}
              light={light}
              daylight={daylight}
              design={design}
              style={style}
              board={board}
              chosen={visited}
              facing={facing}
              still={still}
              near={near}
              things={things}
              home={home}
              onMoved={setMoved}
              onChoose={(name) => open({ at: "person", name })}
              onFloor={visit}
              onAddFloor={() => open({ at: "add-floor" })}
              storey={(f) => <Storey floor={f} level={floors.indexOf(f) + 1} waits={waitsOn(f, state)} />}
              more={(f) => <FloorMenu floor={f} />}
              onThing={onThing}
              onComputer={(name) => open({ at: "screen", name })}
              onMessage={(id) => open({ at: "message", id })}
              onChange={redraw}
              onReady={ready}
              call={onLine}
              onCall={() => open({ at: "call", name: call!.who })}
            />
          </NoPicture>
          <aside className="side" ref={measureTop} aria-label={outside ? "The building" : "The team and its work"}>
            {outside && state.building ? (
              <BuildingSide building={state.building} on={views[0]?.at} header={lamp} reminder={accountsLeft} />
            ) : (
              <>
                <header>
                  <div>
                    <h1>{floor?.name ?? "EverLoop"}</h1>
                    {floor && <Sign floor={floor} />}
                    {here ? <Status stage={stage} state={state} /> : <p>One moment</p>}
                  </div>
                  {lamp}
                </header>
                {floor && floor.atWork.length > 1 && !stage.replay && (
                  <ul className="at-work" aria-label="Sessions at work on this floor">
                    {floor.atWork.map((s) => (
                      <li key={s.id}>
                        <button type="button" aria-pressed={s.id === session?.id} onClick={() => show(s.id)}>
                          <span>{s.title}</span>
                          {s.costUsd !== null && <b>{usd(s.costUsd)}</b>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {accountsLeft}
                <Attention broken={broken} onRepair={(id) => open(ACCOUNT_VIEWS[id])} waiting={floor ? plansOf(floor) : []} picks={floor?.toPick ?? []} onPick={(r) => open(resultView(r))} scripts={floor?.toRead.length ?? 0} attention={here ? state.attention : null} limit={limitReached(state.building)} videos={videos} replay={stage.replay} onVideos={() => open({ at: "posts", tab: "check" })} onScripts={() => open({ at: "scripts", tab: "read" })} onAnswer={(name) => open({ at: "build", name })} onLimit={(of) => open({ at: "limit", of })} />
                <Team floor={floor} people={here ? stage.people : resting(floor)} chosen={chosen} onChoose={(name) => open({ at: "person", name })} />
                <AppMenu of={apps} view={views[0]} />
                {floor && <Money building={state.building} floor={floor} session={session} watched={stage.replay?.session ?? null} onOpen={() => open({ at: "spending" })} />}
              </>
            )}
            {small && elevator}
          </aside>
          <AllApps of={apps} />

          <div className="corner">
            {!small && elevator}
            {moved && (
              <button type="button" className="whole" onClick={() => setHome((n) => n + 1)}>
                <Scan size={16} strokeWidth={1.8} aria-hidden />
                {outside ? "Show the whole building" : "Show the whole office"}
              </button>
            )}
          </div>

          {!outside && (
            <section className="console" ref={measure} aria-label="Talk to the team">
              {here && <Latest floor={floor} stage={stage} timeZone={state.timeZone} onMessage={(id) => open({ at: "message", id })} onAll={() => open({ at: "updates" })} />}
              {stage.replay ? (
                <Player stage={stage} replay={stage.replay} timeZone={state.timeZone} redraw={redraw} />
              ) : running ? (
                <Composer key={session!.id} field={composer} onSession={() => open({ at: "session" })} />
              ) : (
                <div className="starts">
                  {result && (
                    <button type="button" className={result.seen ? undefined : "primary"} onClick={() => open(resultView(result))}>
                      <See size={17} strokeWidth={1.8} aria-hidden />
                      {seeText(result)}
                    </button>
                  )}
                  <button type="button" className={result && !result.seen ? undefined : "primary"} disabled={!here} onClick={beginNow}>
                    {begin.label}
                  </button>
                  {here && !result && state.canContinue && (
                    <button type="button" onClick={() => open({ at: "continue" })}>
                      {PLACES.continue.label}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {(notice || offline || state.problem) && (
            <div className="notice" data-wrong={notice?.wrong ?? true} role="status">
              <p>{notice?.text ?? offline ?? state.problem}</p>
              {notice?.undo && (
                <button type="button" className="link" disabled={busy} onClick={() => void act(notice.undo!, "stay")}>
                  Undo
                </button>
              )}
              {notice && (
                <button type="button" className="plain" aria-label="Close this message" onClick={() => setNotice(null)}>
                  <X size={18} aria-hidden />
                </button>
              )}
            </div>
          )}

          {!ON_PHONE.has(view?.at) && <CallBar />}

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
              {/* A new view starts at its top, with empty fields. The phone stays in the hand, and the keyboard on the tabs. */}
              <div className="body" key={ON_PHONE.has(view.at) ? "phone" : view.at === "appearance" ? view.at : `${views.length} ${JSON.stringify(view)}`} tabIndex={-1} ref={takeFocus}>
                <Panel view={view} />
              </div>
            </aside>
          )}

          {guide && opening === null && (
            <Guide
              problem={notice?.wrong ? notice.text : null}
              onLeave={(said) => {
                setGuide(false);
                if (said) setNotice({ text: said, wrong: false });
              }}
            />
          )}
        </main>
      </OfficeProvider>
      {sheet}
    </>
  );
}

/** What is shown on the phone. */
const ON_PHONE: ReadonlySet<View["at"] | undefined> = new Set(["phone", "chat", "call"] as const);

/** Everybody on a floor as they are now, also while an older session is watched. */
export const everybody = (stage: Stage, floor: FloorInfo | null): Seen[] => (!stage.replay && stage.state?.floor === floor?.id && !stage.state?.loading ? stage.people : resting(floor));

/** Everybody on a floor of which nothing else was read yet. */
const resting = (floor: FloorInfo | null): Seen[] => teamOf(floor).map((t) => ({ ...t, state: "done", doing: "", seconds: null, costUsd: null, stopped: false }));

function Status({ stage: { session: s, replay }, state: { timeZone } }: { stage: Stage; state: OfficeState }) {
  if (replay) return <p>Watching {replay.session.title} of {day(replay.from, timeZone)} again</p>;
  if (!s) return <p>Nothing was done here yet</p>;
  if (s.running) return <p>{s.title}, for {minutes(s.workedMs)}</p>;
  return (
    <p>
      {s.title}. {s.ending.charAt(0).toUpperCase()}
      {s.ending.slice(1)}, {day(s.createdAt, timeZone)}
    </p>
  );
}

/** The month comes first: raising the limit for a day does not help while it is used up. */
function limitReached(b: BuildingInfo | null) {
  if (!b) return null;
  if (reached(b.monthUsd, b.monthlyUsd)) return { of: "month", usd: b.monthlyUsd } as const;
  return reached(b.todayUsd, b.dailyUsd) ? ({ of: "day", usd: b.dailyUsd } as const) : null;
}

function Attention({ broken, waiting, picks, videos, scripts, attention, limit, replay, onRepair, onPick, onVideos, onScripts, onAnswer, onLimit }: { /** Accounts that have stopped working. */ broken: ConnectionId[]; waiting: string[]; /** Jobs that wait until one of their designs is picked. */ picks: ResultHint[]; onPick(r: ResultHint): void; /** How many wait for an answer. */ videos: number; scripts: number; attention: string | null; /** The limit that is reached. */ limit: ReturnType<typeof limitReached>; replay: Replay | null; onRepair(id: ConnectionId): void; onVideos(): void; onScripts(): void; onAnswer(name: string): void; onLimit(of: "day" | "month"): void }) {
  if (replay || (!broken.length && !waiting.length && !picks.length && !videos && !scripts && !attention && !limit)) return null;
  return (
    <div className="attention">
      {broken.map((id) => (
        <button type="button" key={id} onClick={() => onRepair(id)}>
          {CONNECTIONS[id].title} does not work any more. Connect it again.
        </button>
      ))}
      {limit && (
        <button type="button" onClick={() => onLimit(limit.of)}>
          Your {limit.of === "day" ? "daily" : "monthly"} limit of {usdShort(limit.usd)} is reached. Nothing new starts until {limit.of === "day" ? "midnight" : "next month"}, unless you raise it.
        </button>
      )}
      {waiting.map((name) => (
        <button type="button" key={name} onClick={() => onAnswer(name)}>
          The plan for {name} is waiting for your answer
        </button>
      ))}
      {picks.map((r) => (
        <button type="button" key={r.topic} onClick={() => onPick(r)}>
          Pick a design for {r.title}
        </button>
      ))}
      {scripts > 0 && (
        <button type="button" onClick={onScripts}>
          {scripts === 1 ? "A script is waiting for you" : `${scripts} scripts are waiting for you`}
        </button>
      )}
      {videos > 0 && (
        <button type="button" onClick={onVideos}>
          {videos === 1 ? "A video is waiting for your answer" : `${videos} videos are waiting for your answer`}
        </button>
      )}
      {attention && <p>{attention}</p>}
    </div>
  );
}

/** What was said last. */
function Latest({ floor, stage, timeZone, onMessage, onAll }: { floor: FloorInfo | null; stage: Stage; timeZone: string; onMessage(id: string): void; onAll(): void }) {
  const last = stage.history.findLast((f): f is FeedItem & { headline: string } => Boolean(f.headline));
  if (!last) return null;
  return (
    <div className="latest">
      <button type="button" onClick={() => onMessage(last.id)}>
        <span>
          <b>{fromTo(last)}</b> <time>{clock(last.at, timeZone)}</time>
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

/** What this floor costs. The money of the whole building is shown when stepping back. */
function Money({ building, floor, session, watched, onOpen }: { building: BuildingInfo | null; floor: FloorInfo; session: SessionInfo | null; watched: SessionInfo | null; onOpen(): void }) {
  const cost = !watched && session?.running && session.costUsd !== null && session.capUsd ? { spent: session.costUsd, cap: session.capUsd } : null;
  return (
    <button type="button" className="money" onClick={onOpen} aria-label={MENUS.spending}>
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
      <span className="limit">
        <span>This floor today</span>
        <b>{usd(floor.todayUsd)}</b>
      </span>
      <span className="limit">
        <span>This month</span>
        <span>
          <b>{usd(floor.monthUsd)}</b>
          {building && ` of ${usdShort(building.monthlyUsd)} shared`}
        </span>
      </span>
      {building && (
        <span className="limit">
          <span>Left for new work today</span>
          <b>{usd(Math.min(building.leftTodayUsd, building.leftMonthUsd))}</b>
        </span>
      )}
    </button>
  );
}

const STATE_TEXT = { working: "Working", waiting: "Waiting for the others", done: "Resting" };
export const doingOf = (p: Seen) => (p.stopped ? "Stopped at the cap" : p.state === "working" && p.doing ? p.doing.charAt(0).toUpperCase() + p.doing.slice(1) : STATE_TEXT[p.state]);

function Team({ floor, people, chosen, onChoose }: { floor: FloorInfo | null; people: Seen[]; chosen: string | null; onChoose(name: string): void }) {
  // Who is at work comes first. Everyone else keeps their order.
  const sorted = people.toSorted((a, b) => Number(b.role === "manager") - Number(a.role === "manager") || Number(a.state === "done") - Number(b.state === "done"));
  return (
    <ul className="team" aria-label="The team">
      {sorted.map((p) => (
        <li key={p.name}>
          <button type="button" aria-pressed={p.name === chosen} data-state={p.state} onClick={() => onChoose(p.name)}>
            <Portrait name={p.name} kind={p} state={p.state} />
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
