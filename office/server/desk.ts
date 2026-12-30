import { automaticState } from "../../src/anthropic/deployments.ts";
import { isActive } from "../../src/budget/ledger.ts";
import { localDate } from "../../src/budget/dates.ts";
import { nextFires } from "../../src/config/cron.ts";
import { floorIdOf } from "../../src/config/load.ts";
import { ideasOn } from "../../src/desk/ideas.ts";
import { listScripts, type Script } from "../../src/desk/scripts.ts";
import { isBuild, type Paths } from "../../src/paths.ts";
import { readState } from "../../src/state.ts";
import type { Office } from "./office.ts";
import type { CalendarItem, FloorIdeas, ScriptInfo, ScriptsInfo } from "./types.ts";

/** Scripts, ideas and the calendar of a floor, for the browser. */

export const scriptsOn = (paths: Paths, floor: string): Script[] => listScripts(paths).filter((s) => floorIdOf(paths, s.from.topic) === floor);

/** The jobs whose scripts the owner has not read yet, once for each script. */
export function toRead(paths: Paths, floor: string): string[] {
  try {
    return scriptsOn(paths, floor).flatMap((s) => (s.state === "read" ? s.from.topic : []));
  } catch {
    return []; // the page with the scripts says what is wrong
  }
}

export function scriptsOf(o: Office, floor: string): ScriptsInfo {
  // In the order in which they go out. Those without a date stay as they came in.
  const scripts = scriptsOn(o.paths, floor).sort((a, b) => (a.when ?? "9").localeCompare(b.when ?? "9"));
  return { problems: o.inbox.scripts, scripts: scripts.map((s) => scriptInfo(o, s)) };
}

function scriptInfo(o: Office, s: Script): ScriptInfo {
  const { topic } = s.from;
  const there = isBuild(o.paths, topic);
  return {
    id: s.id,
    state: s.state as ScriptInfo["state"],
    title: s.title,
    seconds: s.seconds,
    shots: s.shots,
    note: s.note,
    when: s.when,
    by: s.from.by ?? "The team",
    job: there ? topic : null,
    planning: there && o.approval(topic) === "needed",
    running: o.sessions.some((x) => x.topic === topic && isActive(x)),
  };
}

export function ideasOf(o: Office, floor: string): FloorIdeas {
  return { problems: o.inbox.ideas, ideas: ideasOn(o.paths, floor).filter((i) => i.state === "open").map(({ id, title, why, by }) => ({ id, title, why, by })) };
}

/** How far ahead sessions that start by themselves are shown. */
const AHEAD_DAYS = 62;

/** What has a date on a floor: videos, scripts and sessions. */
export function calendarOf(o: Office, floor: string): CalendarItem[] {
  const { paths, timeZone } = o;
  const { work, videos: films } = o.floorInfo(floor);
  const items: CalendarItem[] = [];
  const day = (at: string) => localDate(at, timeZone);

  // The owner's own videos belong to no floor, so they are on every one that looks after the channel.
  const posts = o.posts.list();
  const videos = posts.connected ? posts.posts.filter((p) => p.when && (p.floor === floor || (p.floor === null && films))) : [];
  for (const p of videos) {
    const [kind, what] = ({ check: ["waits", "To check"], changing: ["planned", "Changing"], sending: ["planned", "Uploading"], planned: ["planned", "Planned"], posted: ["done", "Posted"] } as const)[p.state];
    items.push({ id: p.id, at: p.when!, kind, what, title: p.title || "Without a title", opens: { at: "post", id: p.id } });
  }

  for (const s of scriptsOn(paths, floor)) {
    // Once the video is there, its own line is enough.
    if (!s.when || videos.some((p) => p.job === s.from.topic && day(p.when!) === day(s.when!))) continue;
    const [kind, what] = ({ read: ["waits", "Script to read"], changing: ["planned", "Script changes"], approved: ["planned", "Script ready"], making: ["planned", "Being made"] } as const)[s.state as ScriptInfo["state"]];
    items.push({ id: s.id, at: s.when, kind, what, title: s.title, opens: { at: "script", id: s.id } });
  }

  for (const s of o.sessions) {
    if (!s.topic || floorIdOf(paths, s.topic) !== floor) continue;
    const running = isActive(s);
    items.push({ id: s.id, at: s.createdAt, kind: running ? "planned" : "done", what: running ? "At work" : s.listCostUsd === null ? "Session" : `$${s.listCostUsd.toFixed(2)}`, title: o.titleOf(s.topic), opens: running ? { at: "session", id: s.id } : { at: "brief", id: s.id } });
  }

  const topic = work === "research" ? o.topic?.config.name : undefined;
  if (topic && automaticState(paths, topic) === "On") {
    const { cron, timezone, session_usd } = readState(paths, topic).schedule!;
    for (const at of nextFires(cron, timezone, AHEAD_DAYS, AHEAD_DAYS)) {
      items.push({ id: at.toISOString(), at: at.toISOString(), kind: "planned", what: `Up to $${session_usd}`, title: o.titleOf(topic), opens: { at: "automatic" } });
    }
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}
