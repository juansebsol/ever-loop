import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ENDS, LOOP, openingAt, SEEN } from "../world/opening.ts";

/** The name beside the sign, in the units of the sign. */
const LETTERS = 84;
const GAP = 34;
const NAME = LETTERS * 4.27 + GAP;
/** Where the sign ends and the name comes out. */
const EDGE = 131;
/** More than any screen shows. */
const WIDE = { x: -4000, y: -4000, width: 8000, height: 8000 };
/** How long the sheet takes to go away when the owner does not want to wait. */
const LEAVES = 0.3;

/** The sheet in front of the office, with the sign. It is also what the page shows while it loads, so it needs nothing but itself. */
export function Sheet({ t = 0, there = 1, children }: { /** Seconds since the office began to open. */ t?: number; there?: number; children?: ReactNode }) {
  const m = openingAt(t);
  const x = -(m.name * NAME) / 2;
  const sign = {
    d: LOOP,
    transform: `translate(${x} 0) scale(${m.zoom})`,
    strokeWidth: m.line,
    pathLength: 1,
    strokeDasharray: m.pen < 1 ? `${m.pen} 2` : undefined,
    visibility: m.pen > 0 ? "visible" : "hidden",
  };
  return (
    <div className="opening" style={{ opacity: m.sheet * there }}>
      <svg viewBox="-380 -280 760 560" role="img" aria-label="EverLoop">
        <mask id="opening-window" maskUnits="userSpaceOnUse" {...WIDE}>
          <rect {...WIDE} fill="#fff" />
          {m.window > 0 && <path {...sign} stroke="#000" />}
        </mask>
        <clipPath id="opening-edge">
          <rect {...WIDE} x={x + EDGE} />
        </clipPath>
        <rect className="paper" {...WIDE} mask={m.window > 0 ? "url(#opening-window)" : undefined} />
        {m.pen < 1 && <path className="track" d={LOOP} transform={sign.transform} strokeWidth={m.line} />}
        {m.window < 1 && <path className="sign" {...sign} opacity={1 - m.window} />}
        {m.name > 0 && (
          <g clipPath="url(#opening-edge)">
            <text x={x + EDGE + GAP - (1 - m.name) * NAME} y={LETTERS * 0.36} fontSize={LETTERS}>
              EverLoop
            </text>
          </g>
        )}
      </svg>
      {children}
    </div>
  );
}

interface Props {
  /** Whether it is known what there is to see, and whether it is drawn. */
  known: boolean;
  drawn: boolean;
  still: boolean;
  problem: string | null;
  /** How near the camera still is, for the scene behind it. */
  near: RefObject<number>;
  /** The office can be seen. */
  onOpen(): void;
  /** Nothing is in front of it any more. */
  onDone(): void;
}

/** The office opens as soon as it can. A click or a key skips it. */
export function Opening({ known, drawn, still, problem, near, onOpen, onDone }: Props) {
  const [late, setLate] = useState(false);
  const [now, setNow] = useState({ t: 0, there: 1 });
  const skipped = useRef(false);
  const ready = known && (drawn || late);

  // Without 3D graphics nothing is ever drawn. The office opens all the same.
  useEffect(() => {
    if (!known) return;
    const t = setTimeout(() => setLate(true), 4_000);
    return () => clearTimeout(t);
  }, [known]);

  // Skipped before the room is drawn, it still waits for that: there would be nothing to see.
  useEffect(() => {
    const skip = () => void (skipped.current = true);
    addEventListener("keydown", skip);
    addEventListener("pointerdown", skip);
    return () => {
      removeEventListener("keydown", skip);
      removeEventListener("pointerdown", skip);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let [t, there, open] = [0, 1, false];
    let last = performance.now();
    let id = 0;
    const go = (at: number) => {
      // A slow moment makes it longer, but nothing is left out.
      const passed = Math.min(0.05, Math.max(0, at - last) / 1000);
      last = at;
      const leaves = still || skipped.current;
      if (leaves) there = still ? 0 : there - passed / LEAVES;
      else t += passed;
      const done = there <= 0 || t >= ENDS;
      near.current = done ? 0 : openingAt(t).near * there;
      if (!open && (leaves || t >= SEEN)) {
        open = true;
        onOpen();
      }
      if (done) return onDone();
      setNow({ t, there });
      id = requestAnimationFrame(go);
    };
    id = requestAnimationFrame(go);
    return () => cancelAnimationFrame(id);
  }, [ready, still, near, onOpen, onDone]);

  return (
    <Sheet {...now}>
      {problem && <p role="alert">{problem}</p>}
    </Sheet>
  );
}
