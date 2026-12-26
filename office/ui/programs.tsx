import { ChevronRight, Globe, Search } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ScreenItem, ScreenText } from "../server/types.ts";
import { pictureAt, readList } from "./api.ts";
import { clock, Loaded, useLoaded, type Loading } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { Picture, Viewer, type Taken } from "./Picture.tsx";

/** The programs on someone's computer: the pictures they looked at, the files they wrote, the commands they ran, the pages they opened. */

export const fileName = (path: string) => path.split("/").at(-1) || path;

interface ListProps {
  /** Of this kind, latest first. */
  items: ScreenItem[];
  shown: ScreenItem;
  onChoose(item: ScreenItem): void;
  onTake(item: ScreenItem, taken: Taken, from: Element): void;
}

/** What is known about the picture that is shown, for the buttons above it. */
export type Known = (item: ScreenItem, size: Taken["size"], many: number) => void;

export const Pictures = memo(function Pictures({ items, shown, onChoose, onTake, onKnown }: ListProps & { onKnown: Known }) {
  const { state } = useOffice();
  return (
    <div className="split">
      <ol className="strip" aria-label="All pictures, latest first">
        {items.map((i) => (
          <li key={i.id}>
            <button type="button" aria-pressed={i === shown} title={`${i.title}\nDouble-click for a window of its own`} ref={i === shown ? intoView : undefined} onClick={() => onChoose(i)} onDoubleClick={(e) => onTake(i, { size: sizeIn(e.currentTarget) }, e.currentTarget)}>
              <Thumb item={i} />
              <span>
                <b>{fileName(i.title)}</b>
                <time>{clock(i.at, state.timeZone)}</time>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <Shown item={shown} onTake={onTake} onKnown={onKnown} />
    </div>
  );
});

/** Of the picture on a button. A sheet of many is drawn, and has none. */
function sizeIn(button: HTMLElement): Taken["size"] {
  const img = button.querySelector("img");
  return img?.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : undefined;
}

export function Thumb({ item, nth }: { item: ScreenItem; nth?: number }) {
  const { stage } = useOffice();
  return <Picture key={`${item.id} ${nth}`} nth={nth} as="thumb" src={pictureAt(stage.session!.id, item.id)} alt="" />;
}

/** One picture or one file. */
export const Shown = memo(function Shown({ item, nth, onTake, onKnown }: { item: ScreenItem; nth?: number; onTake?: ListProps["onTake"]; onKnown?: Known }) {
  const { stage } = useOffice();
  if (item.kind !== "picture") return <Written key={item.id} item={item} />;
  const src = pictureAt(stage.session!.id, item.id);
  return <Viewer key={src} src={src} nth={nth} alt={`${fileName(item.title)}, as ${item.who} saw it`} onTake={(taken, from) => onTake?.(item, taken, from)} onKnown={(size, many) => onKnown?.(item, size, many)} />;
});

/** Only its list moves, and not everything around it. */
function intoView(el: HTMLElement | null): void {
  const list = el?.closest("ol");
  if (!el || !list) return;
  const [a, b] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
  list.scrollTop += Math.min(0, a.top - b.top - 10) + Math.max(0, a.bottom - b.bottom + 10);
  list.scrollLeft += Math.min(0, a.left - b.left - 10) + Math.max(0, a.right - b.right + 10);
}

/** Every file once, as it was left. Its older versions are behind the arrows above it. */
export const Files = memo(function Files({ items, shown, onChoose, onTake }: ListProps) {
  const { state } = useOffice();
  const files = useMemo(() => [...Map.groupBy(items, (i) => i.title).values()], [items]);
  const folder = commonFolder(files.map(([last]) => last!.title));
  return (
    <div className="split">
      <ol className="listing" aria-label="All files, latest first">
        {files.map(([last]) => {
          const name = fileName(last!.title);
          const open = last!.title === shown.title;
          return (
            <li key={last!.title}>
              <button type="button" aria-pressed={open} title={`${last!.title}\nDouble-click for a window of its own`} ref={open ? intoView : undefined} onClick={() => onChoose(last!)} onDoubleClick={(e) => onTake(last!, {}, e.currentTarget)}>
                <b>{name}</b>
                <small>{last!.title.slice(folder.length, -name.length - 1)}</small>
                <time>{clock(last!.at, state.timeZone)}</time>
              </button>
            </li>
          );
        })}
      </ol>
      <Written key={shown.id} item={shown} />
    </div>
  );
});

function Written({ item }: { item: ScreenItem }) {
  const loaded = useText(item);
  return (
    <div className="written">
      <Loaded from={loaded}>{(t) => <File text={t} />}</Loaded>
    </div>
  );
}

/** What is in a file or was printed. What a command prints comes when it is done. */
function useText(item: ScreenItem): Loading<ScreenText> & { waits: boolean } {
  const { stage } = useOffice();
  const session = stage.session!.id;
  const loaded = useLoaded(() => readList("screen", { session, id: item.id }), item.id);
  const waits = item.kind === "command" && stage.session!.running && !stage.replay && loaded.value !== null && loaded.value.output === undefined;
  const { again } = loaded;
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(again, 3000);
    return () => clearInterval(timer);
  }, [waits]);
  return { ...loaded, waits };
}

/** All commands under each other, the last one at the bottom and open. */
export const Terminal = memo(function Terminal({ items }: { items: ScreenItem[] }) {
  const { state } = useOffice();
  /** Opened or closed by the owner. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const end = useRef<HTMLDivElement>(null);
  const last = items[0]!.id;
  const down = useCallback(() => {
    const el = end.current!;
    el.scrollTop = el.scrollHeight;
  }, []);
  useLayoutEffect(down, [last]);
  const turn = (id: string) => setTurned((before) => new Set(before.has(id) ? [...before].filter((x) => x !== id) : [...before, id]));
  return (
    <div className="terminal" ref={end}>
      {items.toReversed().map((i) => {
        const open = (i.id === last) !== turned.has(i.id);
        return (
          <section key={i.id}>
            <button type="button" aria-expanded={open} onClick={() => turn(i.id)}>
              <ChevronRight size={13} strokeWidth={2.4} aria-hidden />
              <span>{i.title}</span>
              <time>{clock(i.at, state.timeZone)}</time>
            </button>
            {open && <Printed item={i} onLoad={i.id === last ? down : undefined} />}
          </section>
        );
      })}
    </div>
  );
});

function Printed({ item, onLoad }: { item: ScreenItem; onLoad?(): void }) {
  const loaded = useText(item);
  const { value } = loaded;
  useLayoutEffect(() => {
    if (value) onLoad?.();
  }, [value === null, value?.output]);
  return (
    <Loaded from={loaded}>
      {({ text, output, failed }) => {
        let said: ReactNode = output;
        if (output === undefined) said = loaded.waits ? "Still running" : "The session ended before it was done";
        else if (!output) said = failed ? "It failed" : "Done. It printed nothing";
        return (
          <>
            {/* The line above is cut off, so a long command is here again as it was typed. */}
            {text !== null && text.trim() !== item.title && <pre className="typed">{text}</pre>}
            <pre data-quiet={!output} data-failed={failed}>
              {said}
            </pre>
          </>
        );
      }}
    </Loaded>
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

/** Pages cannot be shown here, because they come from outside. A click opens them in the browser of the owner. */
export const History = memo(function History({ items }: { items: ScreenItem[] }) {
  const { state } = useOffice();
  return (
    <ol className="history" aria-label="Latest first">
      {items.map((i) => {
        const page = /^https?:\/\//.test(i.title);
        const line = (
          <>
            {page ? <Globe size={15} strokeWidth={1.8} aria-hidden /> : <Search size={15} strokeWidth={1.8} aria-hidden />}
            <span>{i.title.replace(/^https?:\/\//, "")}</span>
            <time>{clock(i.at, state.timeZone)}</time>
          </>
        );
        return (
          <li key={i.id}>
            {page ? (
              <a href={i.title} target="_blank" rel="noreferrer noopener">
                {line}
              </a>
            ) : (
              <p>{line}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
});

/** What all paths begin with, up to a slash. It would only be in the way. */
export function commonFolder(paths: readonly string[]): string {
  let common = paths[0]?.slice(0, paths[0].lastIndexOf("/") + 1) ?? "";
  for (const p of paths) while (!p.startsWith(common)) common = common.slice(0, common.lastIndexOf("/", common.length - 2) + 1);
  return common;
}
