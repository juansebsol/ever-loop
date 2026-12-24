import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { ScreenItem, ScreenText } from "../server/types.ts";
import { pictureAt, readList } from "./api.ts";
import { clock, Loaded, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { Picture } from "./Picture.tsx";

/** What is on someone's computer: the pictures they look at, the files they write, the commands they run. */

const TABS = [
  { kind: "picture", label: "Pictures" },
  { kind: "file", label: "Files" },
  { kind: "command", label: "Commands" },
  { kind: "web", label: "Web" },
] as const;
type Tab = "now" | ScreenItem["kind"];

/** Shown before the owner asks for all of them. */
const FEW = 24;

export function ScreenView({ name }: { name: string }) {
  const { stage } = useOffice();
  const [tab, setTab] = useState<Tab | null>(null);
  /** An older one that was chosen. Otherwise the newest is shown, also when a newer one comes. */
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const items = stage.screenOf(name);
  if (!items.length) return <p>There is nothing on this screen yet. Pictures, files and commands show up here as {name} works.</p>;

  const of = (kind: ScreenItem["kind"]) => items.filter((i) => i.kind === kind);
  const tabs = TABS.filter(({ kind }) => of(kind).length);
  const role = stage.people.find((p) => p.name === name)?.role;
  // Who works with pictures shows those first.
  const first: Tab = tabs.length === 1 ? tabs[0]!.kind : (role === "designer" || role === "tester") && of("picture").length ? "picture" : "now";
  const open = tab ?? first;
  const choose = (next: Tab) => (setTab(next), setPicked(null), setAll(false));

  return (
    <div className="screen">
      {tabs.length > 1 && (
        <div className="tabs" role="group" aria-label="What to show">
          <button type="button" aria-pressed={open === "now"} onClick={() => choose("now")}>
            Latest
          </button>
          {tabs.map(({ kind, label }) => (
            <button type="button" key={kind} aria-pressed={open === kind} onClick={() => choose(kind)}>
              {label} <small>{of(kind).length}</small>
            </button>
          ))}
        </div>
      )}
      {open === "now" ? (
        (["file", "command", "picture", "web"] as const).map((kind) => {
          const last = of(kind)[0];
          return last && <Shown key={kind} item={last} />;
        })
      ) : (
        <Kind items={of(open)} picked={picked} all={all} onPick={setPicked} onAll={() => setAll(true)} />
      )}
    </div>
  );
}

function Kind({ items, picked, all, onPick, onAll }: { items: ScreenItem[]; picked: string | null; all: boolean; onPick(id: string | null): void; onAll(): void }) {
  const { stage, state } = useOffice();
  const shown = items.find((i) => i.id === picked) ?? items[0]!;
  const listed = all ? items : items.slice(0, FEW);
  const { kind } = shown;
  const folder = kind === "file" ? commonFolder(items.map((i) => i.title)) : "";
  const pick = (i: ScreenItem) => onPick(i === items[0] ? null : i.id);
  return (
    <>
      {kind !== "web" && <Shown item={shown} />}
      {(items.length > 1 || kind === "web") && (
        <ol className={kind === "picture" ? "thumbs" : "versions"} aria-label="Latest first">
          {listed.map((i) => (
            <li key={i.id}>
              {kind === "web" ? (
                <Web item={i} />
              ) : (
                <button type="button" aria-pressed={i === shown} title={i.title} onClick={() => pick(i)}>
                  {kind === "picture" ? <Picture key={i.id} as="thumb" src={pictureAt(stage.session!.id, i.id)} alt={fileName(i.title)} /> : (
                    <span>
                      {kind === "file" ? (
                        <>
                          <b>{fileName(i.title)}</b> <small>{i.title.slice(folder.length, -fileName(i.title).length - 1)}</small>
                        </>
                      ) : (
                        i.title
                      )}
                    </span>
                  )}
                  <time>{clock(i.at, state.timeZone)}</time>
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {listed.length < items.length && (
        <button type="button" className="more" onClick={onAll}>
          Show all {items.length}
        </button>
      )}
    </>
  );
}

/** One of them, large. */
function Shown({ item }: { item: ScreenItem }) {
  const { stage, state } = useOffice();
  const session = stage.session!.id;
  const time = <time>{clock(item.at, state.timeZone)}</time>;
  if (item.kind === "web") {
    return (
      <figure>
        <figcaption>
          <Web item={item} />
          {time}
        </figcaption>
      </figure>
    );
  }
  if (item.kind === "picture") {
    const src = pictureAt(session, item.id);
    return (
      <figure>
        <figcaption>
          <b title={item.title}>{fileName(item.title)}</b>
          {time}
          <a href={src} target="_blank" rel="noreferrer noopener">
            Full size
          </a>
        </figcaption>
        <Picture key={src} as="page" src={src} alt={`${fileName(item.title)}, as ${item.who} saw it`} />
      </figure>
    );
  }
  return (
    <figure>
      <figcaption>
        {item.kind === "file" ? <b title={item.title}>{item.title}</b> : <b>Command</b>}
        {time}
      </figcaption>
      <Text key={item.id} item={item} session={session} running={stage.session!.running && !stage.replay} />
    </figure>
  );
}

function Text({ item, session, running }: { item: ScreenItem; session: string; running: boolean }) {
  const loaded = useLoaded(() => readList("screen", { session, id: item.id }), item.id);
  const waits = item.kind === "command" && running && loaded.value !== null && loaded.value.output === undefined;
  const { again } = loaded;
  // What a command prints comes when it is done.
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(again, 3000);
    return () => clearInterval(timer);
  }, [waits]);
  return <Loaded from={loaded}>{(t) => (item.kind === "command" ? <Command text={t} running={waits} /> : <File text={t} />)}</Loaded>;
}

function Command({ text: { text, output, failed }, running }: { text: ScreenText; running: boolean }) {
  const end = useCallback((el: HTMLPreElement | null) => void (el && (el.scrollTop = el.scrollHeight)), []);
  let said: ReactNode = output;
  if (output === undefined) said = running ? "Still running" : "The session ended before it was done";
  else if (!output) said = failed ? "It failed" : "Done. It printed nothing";
  return (
    <>
      <pre className="typed">{text}</pre>
      <pre ref={end} data-quiet={!output} data-failed={failed}>
        {said}
      </pre>
    </>
  );
}

/** A file, with the last change marked and in view. */
function File({ text: { text, change } }: { text: ScreenText }) {
  const show = useCallback((el: HTMLElement | null) => {
    if (el) el.parentElement!.scrollTop = el.offsetTop - 60;
  }, []);
  const at = text !== null && change?.to ? text.indexOf(change.to) : -1;
  if (change && (text === null || at < 0)) {
    return (
      <pre>
        {change.from && <del>{change.from}</del>}
        {change.to && <ins>{change.to}</ins>}
      </pre>
    );
  }
  if (!change) return <pre>{text}</pre>;
  // Whole lines.
  const from = text!.lastIndexOf("\n", at - 1) + 1;
  const next = text!.indexOf("\n", at + change.to.length - 1);
  const to = next < 0 ? text!.length : next;
  return (
    <pre>
      {text!.slice(0, at ? from : 0)}
      <mark ref={show}>{text!.slice(at ? from : 0, to)}</mark>
      {text!.slice(to)}
    </pre>
  );
}

function Web({ item: { title } }: { item: ScreenItem }) {
  if (!/^https?:\/\//.test(title)) return <span>{title}</span>;
  return (
    <a href={title} target="_blank" rel="noreferrer noopener">
      {title.replace(/^https?:\/\//, "")}
    </a>
  );
}

const fileName = (path: string) => path.split("/").at(-1) || path;

/** What all paths begin with, up to a slash. It would only be in the way. */
export function commonFolder(paths: readonly string[]): string {
  let common = paths[0]?.slice(0, paths[0].lastIndexOf("/") + 1) ?? "";
  for (const p of paths) while (!p.startsWith(common)) common = common.slice(0, common.lastIndexOf("/", common.length - 2) + 1);
  return common;
}
