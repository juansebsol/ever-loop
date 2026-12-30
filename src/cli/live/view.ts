import { c } from "../ui.ts";
import type { LogEntry, Update } from "./activity.ts";
import { clean, clip, markdown, pad, width, wrap } from "./text.ts";

/** Draws the live screen. Plain functions from what is known to lines of text. */

export interface AgentRow {
  name: string;
  state: "working" | "waiting" | "done" | "stopped";
  seconds: number | null;
  costUsd: number | null;
  doing: string;
}

export interface SessionView {
  running: boolean;
  /** Its topic, if that is not the one the screen is on. */
  otherTopic: string | null;
  startedAt: string;
  workedMs: number;
  costUsd: number | null;
  capUsd: number | null;
  /** How the last session ended, in words. */
  ending: string;
  agents: AgentRow[];
  updates: readonly Update[];
  /** The "In short" part of the brief. */
  inShort: string | null;
}

export interface ListItem {
  label: string;
  /** A fact beside it, such as an amount or a state. */
  hint?: string;
  /** What it does or contains. Shown below the list while the cursor is on it. */
  about?: string;
  /** Leave a line free above it, if there is room. */
  gap?: boolean;
}

export interface HomeView {
  /** The floor its team works on. */
  floor?: string;
  /** Other sessions at work, with what they cost. */
  others?: string[];
  topic: string;
  title: string;
  timeZone: string;
  targetMinutes: number;
  session: SessionView | null;
  budget: { todayUsd: number; dailyUsd: number; monthUsd: number; monthlyUsd: number } | null;
  /** Something the owner should know before starting, such as a team that is not set up. */
  attention: string | null;
  /** Nothing is known yet, or not all of it. */
  loading: boolean;
}

/** The lower part of the screen: a list to choose from, or a line to type in. */
export type PanelView =
  | { kind: "list"; title?: string; items: ListItem[]; cursor: number; keys: string; /** May cover the agents and the log. */ tall?: boolean; /** The entry under the cursor is shown in full above the list. */ detailed?: boolean }
  | { kind: "text"; title: string; hint?: string; value: string; cursor: number; /** Such as a key: only dots are shown. */ secret?: boolean };

export interface Notice {
  kind: "ok" | "error" | "busy";
  text: string;
}

export interface Size {
  columns: number;
  rows: number;
}

const usd = (n: number) => `$${n.toFixed(2)}`;

export function minutes(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "under a minute";
  return m < 120 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function clock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/g, " ");
}

function day(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(new Date(iso));
}

export function when(iso: string, timeZone: string): string {
  return `${day(iso, timeZone)}, ${clock(iso, timeZone)}`;
}

function bar(share: number, size: number): string {
  const full = Math.round(Math.min(1, Math.max(0, share)) * size);
  const line = "━".repeat(full);
  return (share > 0.9 ? c.red(line) : share > 0.7 ? c.yellow(line) : c.green(line)) + c.dim("─".repeat(size - full));
}

/** How long the money lasts at the session's average pace. Too early to say in the first minutes. */
export function moneyLastsMs(s: Pick<SessionView, "costUsd" | "capUsd" | "workedMs">): number | null {
  if (!s.costUsd || s.capUsd === null || s.workedMs < 5 * 60_000) return null;
  return (Math.max(0, s.capUsd - s.costUsd) / s.costUsd) * s.workedMs;
}

function header(left: string, right: string, columns: number): string {
  const room = columns - width(right) - 3;
  return ` ${pad(clip(left, room), room)} ${right}`;
}

export function agentTable(agents: AgentRow[], running: boolean, columns: number): string[] {
  const state = (a: AgentRow) => {
    const text = pad(a.state, 8);
    return a.state === "working" ? c.green(text) : a.state === "stopped" ? c.yellow(text) : c.dim(text);
  };
  const time = (s: number | null) => (s === null ? "" : s < 60 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);
  const name = Math.max(5, ...agents.map((a) => width(a.name)));
  const row = (a: AgentRow) =>
    ` ${pad(a.name, name)}  ${running ? `${state(a)}  ` : ""}${pad(time(a.seconds), 7)}  ${pad(a.costUsd === null ? "" : usd(a.costUsd), 7)}  ${running ? a.doing : ""}`;
  const head = ` ${pad("Agent", name)}  ${running ? "Status    " : ""}Time     Cost     ${running ? "Doing now" : ""}`;
  return [c.dim(clip(head, columns)), ...agents.map((a) => clip(row(a), columns))];
}

/** The first `max` lines, with a mark where the text goes on. */
function cut(lines: string[], max: number, columns: number): string[] {
  return lines.length <= max ? lines : [...lines.slice(0, max - 1), clip(`${lines[max - 1]} …`, columns)];
}

/**
 * The newest messages first, each with its headline and what follows it, so
 * that they can be read here. The less room there is, the shorter they get.
 */
export function latest(updates: readonly Update[], timeZone: string, columns: number, rows: number): string[] {
  const newest = updates.toReversed();
  const indent = " ".repeat(11);
  const room = Math.min(columns - indent.length - 1, 110);
  const who = (e: Update) => `${c.bold(e.who)}${e.to ? c.dim(` to ${e.to}`) : ""}`;
  const time = (e: Update) => ` ${c.dim(pad(clock(e.at, timeZone), 8))}  `;
  const fit = (blocks: string[][], gap: number) => {
    let used = -gap;
    return blocks.filter((b) => (used += b.length + gap) <= rows);
  };
  for (const body of [4, 3]) {
    const blocks = newest.slice(0, rows).map((e) => {
      if (!e.titled) return [`${time(e)}${who(e)}`, ...cut(wrap(`${e.headline} ${e.more}`, room), body - 1, room).map((l) => indent + l)];
      const headline = cut(wrap(e.headline, room), 2, room);
      const more = e.more && headline.length < body ? cut(wrap(e.more, room), body - headline.length, room) : [];
      return [`${time(e)}${who(e)}`, ...headline.map((l) => indent + l), ...more.map((l) => indent + c.dim(l))];
    });
    const shown = fit(blocks, 1);
    if (shown.length >= Math.min(3, newest.length)) return shown.flatMap((b, i) => (i ? ["", ...b] : b));
  }
  // Too little room: name and headline together, in two lines at most.
  const lead = (e: Update) => `${e.who}${e.to ? ` to ${e.to}` : ""}`;
  const blocks = newest.slice(0, rows).map((e) => {
    const [first = "", ...rest] = cut(wrap(`${"x".repeat(width(lead(e)))}  ${e.headline}`, room), rows > 1 ? 2 : 1, room);
    return [`${time(e)}${who(e)} ${first.slice(width(lead(e)))}`, ...rest.map((l) => indent + l)];
  });
  return fit(blocks, 0).flat();
}

/** Typed text over as many lines as it needs, with the cursor. If that is more than `most`, the lines around the cursor. */
function inputLines(value: string, cursor: number, room: number, most: number): string[] {
  const lines = [""];
  let used = 0;
  let at = 0;
  [...value, " "].forEach((ch, i) => {
    const size = ch === "\n" ? 1 : width(ch);
    if (used + size > room) {
      lines.push("");
      used = 0;
    }
    if (i === cursor) at = lines.length - 1;
    const shown = ch === "\n" ? " " : ch;
    lines[lines.length - 1] += i === cursor ? `\x1b[7m${shown}\x1b[27m` : shown;
    used += size;
    if (ch === "\n") {
      lines.push("");
      used = 0;
    }
  });
  const from = Math.max(0, Math.min(at - most + 1, lines.length - most));
  return lines.slice(from, from + most);
}

function panelLines(p: PanelView, notice: Notice | null, columns: number, rows: number): string[] {
  const say = (text: string) => clean(text).split("\n").flatMap((l) => wrap(l, columns - 2)).map((l) => ` ${l}`);
  const color = notice?.kind === "error" ? c.red : notice?.kind === "ok" ? c.green : c.dim;
  const head = [c.dim("─".repeat(columns)), ...(notice ? [...say(notice.text).map((l) => color(l)), ""] : []), ...(p.title ? say(p.title).map((l) => c.bold(l)) : [])];

  if (p.kind === "text") {
    const lines = inputLines(p.secret ? p.value.replace(/./gsu, "•") : p.value, p.cursor, columns - 4, Math.max(1, Math.min(12, rows - head.length - 5)));
    return [...head, ...lines.map((l, i) => ` ${i ? " " : c.cyan(">")} ${l}`), ...(p.hint ? say(p.hint).map((l) => c.dim(l)) : []), "", c.dim(" Enter to continue   Esc to cancel")];
  }

  const { items, cursor } = p;
  const one = (text: string) => clean(text).replace(/\s+/g, " ").trimEnd();
  const longest = Math.max(0, ...items.map((i) => width(one(i.label))));
  const label = Math.min(longest, items.some((i) => i.hint) ? Math.floor(columns / 2) : columns - 4);
  // What the entry under the cursor does, or all of it if its line is cut off.
  // The space for it is the same for every entry, so that the list does not move.
  const below = (i: ListItem): string[] => {
    const cutLabel = width(one(i.label)) > label;
    const cutHint = i.hint !== undefined && label + 5 + width(one(i.hint)) > columns;
    const full = p.detailed || !(cutLabel || cutHint) ? "" : [cutLabel ? one(i.label).trimStart() : "", i.hint ? one(i.hint) : ""].filter(Boolean).join(": ");
    return [i.about ?? "", full].filter(Boolean).flatMap((text) => cut(wrap(one(text), columns - 2), 3, columns - 2));
  };
  const free = rows - head.length - 1 - Math.min(items.length, 5);
  const notes = Math.max(0, Math.min(free, Math.max(0, ...items.map((i) => below(i).length))));
  const note = items[cursor] ? below(items[cursor]).slice(0, notes) : [];
  const foot = [...note.map((l) => ` ${l}`), ...Array<string>(notes - note.length).fill("")];
  const line = (item: ListItem, i: number) => {
    const text = pad(clip(one(item.label), label), label);
    return clip(` ${i === cursor ? c.cyan(`❯ ${c.bold(text)}`) : `  ${text}`}${item.hint ? `  ${c.dim(one(item.hint))}` : ""}`, columns);
  };
  const room = Math.max(1, rows - head.length - 1 - notes);
  if (items.length > room) {
    const from = Math.max(0, Math.min(items.length - room, cursor - Math.floor(room / 2)));
    return [...head, ...items.slice(from, from + room).map((item, i) => line(item, from + i)), ...foot, c.dim(` ${p.keys}   (${cursor + 1} of ${items.length})`)];
  }
  const spaced = items.length + items.filter((i) => i.gap).length + 1 <= room;
  return [...head, ...items.flatMap((item, i) => (spaced && item.gap ? ["", line(item, i)] : [line(item, i)])), ...(spaced ? [""] : []), ...foot, c.dim(` ${p.keys}`)];
}

function fill(top: string[], bottom: string[], size: Size): string[] {
  const room = Math.max(0, size.rows - bottom.length);
  const body = top.slice(0, room);
  return [...body, ...Array<string>(room - body.length).fill(""), ...bottom].slice(-size.rows).map((l) => clip(l, size.columns));
}

export function renderHome(v: HomeView, panel: PanelView, notice: Notice | null, size: Size): string[] {
  const { columns } = size;
  const s = v.session;
  const top = [header(`${c.bold("EverLoop")} · ${v.topic}${v.floor ? c.dim(` · ${v.floor} floor`) : ""}`, s?.running ? c.green("● running") : c.dim(v.loading ? "loading" : "○ not running"), columns), c.dim(clip(` ${v.title}`, columns)), ""];
  const fact = (label: string, value: string, more = "") => ` ${c.dim(pad(label, 7))}  ${pad(value, 22)}  ${more}`;

  if (s?.running) {
    const over = s.workedMs / 60_000 > v.targetMinutes;
    top.push(fact("Time", minutes(s.workedMs), c.dim(over ? `past the ${v.targetMinutes} min the team aims for` : `the team aims for about ${v.targetMinutes} min`)));
    if (s.costUsd !== null && s.capUsd !== null) {
      const lasts = moneyLastsMs(s);
      const more = lasts === null ? "" : `at this pace the money lasts ${minutes(lasts)} more`;
      top.push(fact("Cost", `${usd(s.costUsd)} of ${usd(s.capUsd)}`, `${bar(s.costUsd / s.capUsd, 20)}  ${c.dim(more)}`));
    }
  }
  if (v.budget) {
    const b = v.budget;
    // No session fits any more.
    const reached = b.monthlyUsd - b.monthUsd < 0.5 ? "monthly" : b.dailyUsd - b.todayUsd < 0.5 ? "daily" : null;
    top.push(fact("Today", `${usd(b.todayUsd)} of ${usd(b.dailyUsd)}`, `${reached ? `${c.yellow(`${reached} limit reached`)}  ` : ""}${c.dim("This month")}  ${usd(b.monthUsd)} of ${usd(b.monthlyUsd)}`));
  }
  if (v.others?.length) top.push("", ...wrap(`Also at work: ${v.others.join(", ")}`, columns - 2).map((l) => c.yellow(` ${l}`)));
  if (v.attention) top.push("", ...wrap(v.attention, columns - 2).map((l) => c.yellow(` ${l}`)));

  // The panel gets the rows it needs, as long as what matters most stays in view.
  const facts = top.length;
  let keep = facts + 2;
  const panelFor = (keep: number) => panelLines(panel, notice, columns, Math.max(Math.min(8, size.rows), size.rows - (panel.kind === "list" && panel.tall ? facts : keep)));

  if (!s) top.push("", c.dim(v.loading ? " Loading" : " No session of this topic yet."));
  else if (s.running) {
    const table = agentTable(s.agents, true, columns);
    const bottom = panelFor(facts + 1 + table.length);
    if (size.rows - bottom.length < facts + 1 + table.length) return fill(top, bottom, size); // a long menu covers it
    top.push("", ...table);
    top.push("", c.dim(" Latest"));
    top.push(...latest(s.updates, v.timeZone, columns, size.rows - top.length - bottom.length));
    return fill(top, bottom, size);
  } else {
    const cost = s.costUsd === null ? "" : ` · ${usd(s.costUsd)}${s.capUsd === null ? "" : ` of ${usd(s.capUsd)}`}`;
    const line = `${when(s.startedAt, v.timeZone)} · ${minutes(s.workedMs)} of work${cost} · ${s.ending}`;
    top.push("", c.bold(` Last session${s.otherTopic ? ` (${s.otherTopic})` : ""}`), ...wrap(line, columns - 2).map((l) => ` ${l}`));
    keep = top.length;
    if (s.inShort) top.push("", ...markdown(s.inShort, Math.min(columns - 2, 100)).map((l) => ` ${l}`));
    top.push("", ...agentTable(s.agents, false, columns));
  }
  return fill(top, panelFor(keep), size);
}

/** What the entry under the cursor is about, to read while moving through a list. */
export interface Detail {
  title: string;
  /** A few facts in one line. */
  facts: string;
  sections?: ReadonlyArray<readonly [label: string, text: string]>;
  /** Markdown below the sections. */
  body?: string;
}

function detailLines(d: Detail, columns: number, spaced: boolean): string[] {
  const sections = d.sections ?? [];
  const label = Math.max(0, ...sections.map(([name]) => width(name))) + 2;
  const room = Math.min(columns - label - 2, 110);
  const text = d.body ? markdown(d.body, Math.min(columns - 2, 100)).filter((l) => spaced || l) : [];
  const body = sections.flatMap(([name, text]) => [
    ...(spaced ? [""] : []),
    ...clean(text)
      .split("\n")
      .flatMap((l) => wrap(l, room))
      .map((l, i) => ` ${c.dim(pad(i ? "" : name, label))}${l}`),
  ]);
  return [...wrap(clean(d.title), columns - 2).map((l) => ` ${c.bold(l)}`), c.dim(clip(` ${clean(d.facts)}`, columns)), ...body, ...(text.length && spaced ? [""] : []), ...text.map((l) => ` ${l}`)];
}

/**
 * A list with the entry under the cursor in full above it. The list gives up
 * rows first; what still does not fit is reached by scrolling. `next` is where
 * the following part starts, back at the top after the last one.
 */
export function renderDetail(d: Detail, offset: number, panel: PanelView, notice: Notice | null, size: Size): { frame: string[]; next: number } {
  const { columns, rows } = size;
  const panelIn = (height: number, p = panel) => panelLines(p, notice, columns, height);
  const least = panelIn(rows).length - (panel.kind === "list" ? Math.max(0, panel.items.length - 5) : 0);
  const most = Math.max(1, rows - least);
  const spaced = detailLines(d, columns, true);
  const dense = detailLines(d, columns, false);
  // A long text that has to be scrolled anyway keeps its blank lines.
  const lines = spaced.length <= most || (d.body && dense.length > most) ? spaced : dense;
  if (lines.length <= most) return { frame: fill(lines, panelIn(rows - lines.length), size), next: 0 };

  const room = Math.max(1, most - 1);
  const from = Math.min(offset, lines.length - 1);
  const end = Math.min(lines.length, from + room);
  const next = end < lines.length ? end : 0;
  const more = c.dim(` ${end} of ${lines.length} lines. Space ${next ? "shows the rest" : "goes back to the top"}`);
  return { frame: fill([...lines.slice(from, end), ...Array<string>(room - (end - from)).fill(""), more], panelIn(least), size), next };
}

/** The whole conversation and every step, oldest first. */
export function logLines(log: readonly LogEntry[], timeZone: string, columns: number): string[] {
  return log.flatMap((e) => {
    const lead = ` ${pad(clock(e.at, timeZone), 8)}  `;
    if (e.step) return [clip(c.dim(`${lead}${e.who} ${clean(e.text).replace(/\s+/g, " ")}`), columns)];
    const title = `${c.dim(lead)}${c.bold(e.who)}${e.to ? c.dim(` to ${e.to}`) : ""}`;
    return ["", title, ...markdown(e.text, Math.min(columns - lead.length - 1, 110)).map((l) => " ".repeat(lead.length) + l), ""];
  });
}

export interface PageView {
  title: string;
  lines: string[];
  offset: number;
}

/** Rows of a page that show its text. */
export function pageRoom(size: Size): number {
  return Math.max(1, size.rows - 4);
}

export function renderPage(p: PageView, size: Size): string[] {
  const { columns } = size;
  const room = pageRoom(size);
  const shown = p.lines.slice(p.offset, p.offset + room);
  const end = Math.min(p.lines.length, p.offset + room);
  const where = p.lines.length <= room ? "" : `${end} of ${p.lines.length} lines`;
  return fill([header(c.bold(p.title), c.dim(where), columns), "", ...shown], [c.dim("─".repeat(columns)), c.dim(` ${p.lines.length <= room ? "" : "↑ ↓ scroll   Space next page   "}Esc back`)], size);
}
