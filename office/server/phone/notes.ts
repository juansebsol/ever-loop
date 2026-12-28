import { basename } from "node:path";
import type { FeedItem, FloorInfo, Kind, ScreenItem, ScreenText, SessionInfo } from "../types.ts";
import { calledOn } from "../../world/look.ts";

/**
 * What somebody on the team knows on the phone: their own messages in full,
 * what they did step by step, what they wrote last, and in one line each what
 * the others said. It is short on purpose, because it is paid for with the
 * first answer of every conversation.
 */

const ROLE_TEXT: Record<string, string> = {
  manager: "You lead the team: you plan, give out the work, decide and publish.",
  researcher: "You read and find out what a decision needs.",
  designer: "You decide how things look, read and feel.",
  developer: "You write and run the code.",
  tester: "You try out what was made and find what is wrong.",
};

/** Characters for each part. About four of them are a token. */
const MOST = { objective: 1500, plan: 5000, messages: 10_000, message: 3000, steps: 3500, files: 4500, others: 2500 };
const FILES = 3;
const PICTURES = 6;

export interface Known {
  person: Kind & { name: string };
  floor: FloorInfo;
  session: SessionInfo | null;
  feed: readonly FeedItem[];
  screens: readonly ScreenItem[];
  textOf(id: string): ScreenText | null;
  objective: string;
  /** The plan of a build, or where the research stands. */
  plan: string | null;
  timeZone: string;
  now: Date;
}

export interface Notes {
  text: string;
  /** The pictures it names, by the number it gives them. */
  pictures: Map<string, ScreenItem>;
  /** How far the session was read. */
  seq: number;
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()} […]` : text);

/** The last lines that fit, in the order they happened. */
function lastOf(lines: string[], max: number, between = "\n"): string {
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.toReversed()) {
    size += line.length + between.length;
    if (size > max && kept.length) break;
    kept.unshift(line);
  }
  return `${kept.length < lines.length ? `[…]${between}` : ""}${kept.join(between)}`;
}

export function nowText(now: Date, timeZone: string): string {
  return now.toLocaleString("en-US", { timeZone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function notesFor(k: Known): Notes {
  const { person, floor, session, feed } = k;
  const time = (at: string) => new Date(at).toLocaleTimeString("en-US", { timeZone: k.timeZone, hour: "numeric", minute: "2-digit" });
  const name = (who: string) => (who === person.name ? "You" : who === "You" ? "The owner" : who);
  const parts: string[] = [];
  const part = (title: string, text: string | null | undefined) => text?.trim() && parts.push(`# ${title}\n\n${text.trim()}`);

  const me = floor.agents.find((a) => a.agent === person.agent);
  const others = floor.agents.filter((a) => a.agent !== person.agent || a.count > 1).map((a) => (a.count > 1 ? `${a.name} (${a.count} of them)` : calledOn(floor)(a.name)));
  part("Who you are", [`You are ${calledOn(floor)(person.name)} on the floor "${floor.name}".`, person.role && ROLE_TEXT[person.role], me?.job && `Your job, as the owner wrote it: ${cut(me.job, 1200)}`, others.length && `On this floor also work: ${others.join(", ")}.`, floor.houseRules && `House rules of the floor: ${cut(floor.houseRules, 800)}`].filter(Boolean).join("\n"));

  part("Now", `These notes were written ${nowText(k.now, k.timeZone)}.`);

  if (!session) {
    part("The work", "There has not been any work on this floor yet, so you have done nothing so far.");
    return { text: parts.join("\n\n"), pictures: new Map(), seq: 0 };
  }

  const present = session.people.find((p) => p.name === person.name);
  const state = session.running
    ? `The team is at work right now, since ${nowText(new Date(session.createdAt), k.timeZone)}.${present ? (present.state === "working" ? " You are in the middle of something." : present.state === "waiting" ? " You are waiting for the others." : " Your part is done for now.") : ""}`
    : `Nobody works right now. The last session was on ${nowText(new Date(session.createdAt), k.timeZone)} and ${session.ending}.`;
  part("The work", [`"${session.title}". ${state}`, !present && "You took no part in this session, so you know only what the others said.", `What the owner wants from it:\n${cut(k.objective.trim(), MOST.objective)}`].filter(Boolean).join("\n\n"));
  part(session.mode === "build" ? "The plan" : "Where it stands", k.plan && cut(k.plan, MOST.plan));

  const spoken = feed.filter((f) => !f.step);
  const mine = spoken.filter((f) => f.who === person.name || f.to === person.name || (person.role === "manager" && f.who === "You"));
  part("What you said and were told", lastOf(mine.map((f) => `[${time(f.at)}] ${name(f.who)}${f.to ? ` to ${name(f.to).toLowerCase() === "you" ? "you" : name(f.to)}` : ""}:\n${cut(f.text, MOST.message)}`), MOST.messages, "\n\n"));

  // The same step again and again says nothing.
  const steps = feed.filter((f) => f.step && f.who === person.name).filter((f, i, all) => f.text !== all[i - 1]?.text);
  part("What you did", lastOf(steps.map((f) => `${time(f.at)} ${cut(f.text, 160)}`), MOST.steps));

  const own = k.screens.filter((s) => s.who === person.name).toSorted((a, b) => a.at.localeCompare(b.at));
  const files = new Map(own.filter((s) => s.kind === "file").map((s) => [s.title, s]));
  const written = [...files.values()].slice(-FILES).flatMap(({ id, title }) => {
    const text = k.textOf(id)?.text;
    return text ? [`${title}:\n${cut(text, MOST.files / FILES)}`] : [];
  });
  part("Files you wrote last", written.join("\n\n"));

  const pictures = new Map(own.filter((s) => s.kind === "picture").slice(-PICTURES).toReversed().map((s, i) => [`p${i + 1}`, s]));
  part("Pictures on your computer, the newest first", [...pictures].map(([n, s]) => `${n}: ${basename(s.title)}, ${time(s.at)}`).join("\n"));

  const rest = spoken.filter((f) => f.headline && !mine.includes(f));
  part("What the others said, in short", lastOf(rest.map((f) => `${time(f.at)} ${name(f.who)}${f.to ? ` to ${name(f.to)}` : ""}: ${f.headline}`), MOST.others));

  return { text: parts.join("\n\n"), pictures, seq: Math.max(0, ...feed.map((f) => f.seq)) };
}

/** What happened since the notes were written, for the next turn. Empty when nothing did. */
export function sinceThen(feed: readonly FeedItem[], seq: number, person: string, timeZone: string): string {
  const fresh = feed.filter((f) => f.seq > seq);
  const time = (at: string) => new Date(at).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
  const name = (who: string) => (who === person ? "You" : who === "You" ? "The owner" : who);
  const lines = fresh.filter((f) => f.headline || f.who === person).map((f) => `${time(f.at)} ${name(f.who)}${f.to ? ` to ${name(f.to)}` : ""}: ${f.who === person || f.to === person ? cut(f.text, 800) : f.headline}`);
  return lines.length ? lastOf(lines, 2500) : "";
}
