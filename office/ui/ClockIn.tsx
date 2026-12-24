import { useCallback, useEffect, useRef, useState, type AnimationEvent, type CSSProperties } from "react";
import type { Kind, Role } from "../server/types.ts";
import { portraitOf } from "../scene/portrait.ts";
import type { StyleId } from "../world/designs.ts";
import { colorOf } from "../world/look.ts";
import type { Seen } from "../world/stage.ts";
import { clock } from "./bits.tsx";
import { Shutter } from "./Shutter.tsx";

/** What they put on their time cards. Two of the same role say different things. */
const REMARKS: Record<Role, string[]> = {
  manager: ["This could have been a prompt.", "Has a meeting with itself at ten.", "Let's circle back. Forever.", "Delegated the walk to work."],
  researcher: ["Read 600 papers. Kept the fonts.", "Coffee: citation needed.", "Was up all night. Owns no bed.", "Arrived. Sources disagree."],
  developer: ["Works on my machine. I am the machine.", "Slept zero hours. Off by one.", "Not late. Eventually consistent.", "Came in through the back end."],
  designer: ["Moved the door two pixels left.", "Won't come in until it's kerned.", "This card needs more white space.", "Late. But look at the shadows."],
  tester: ["Pushed the door. It says pull. Filed it.", "Broke the time clock. Twice.", "Clocked in minus one times.", "Tried the window first."],
};

/** For those the owner described: nobody wrote jokes about their job yet. */
const NEW_HERE = ["Job title pending.", "Read the job description. Twice.", "New here. Already tired.", "Brought its own stapler.", "Was told there would be snacks."];

/** More would not fit next to each other. */
const CARDS = 7;
/** How long the last remark can be read. */
const PAUSE_MS = 1_600;

interface Props {
  /** How the people look. */
  style: StyleId;
  /** Null while nobody knows yet who works here. */
  people: Seen[] | null;
  timeZone: string | undefined;
  /** Whether the room behind it is drawn. */
  drawn: boolean;
  still: boolean;
  problem: string | null;
  /** The door goes up. */
  onOpen(): void;
  /** It is out of sight. */
  onDone(): void;
}

/** The office opens: everyone's time card is stamped, and the shutter goes up. A click or a key skips it. */
export function ClockIn({ style, people, timeZone, drawn, still, problem, onOpen, onDone }: Props) {
  const [luck] = useState(() => Math.floor(Math.random() * 1000));
  const [now] = useState(() => Date.now());
  const [up, setUp] = useState(false);
  const [late, setLate] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const known = people !== null;
  const cards = people?.slice(0, CARDS) ?? [];
  const stamping = known && (drawn || late);

  const lift = useCallback(() => {
    setUp(true);
    onOpen();
  }, [onOpen]);

  // Without 3D graphics nothing is ever drawn. The office opens all the same.
  useEffect(() => {
    if (!known) return;
    const t = setTimeout(() => setLate(true), 4_000);
    return () => clearTimeout(t);
  }, [known]);

  // The last stamp opens the door, see below. This is for when there is none, or the browser leaves out animations.
  useEffect(() => {
    if (!stamping || up) return;
    if (still) {
      onOpen();
      onDone();
      return;
    }
    const t = setTimeout(lift, skipped ? 0 : cards.length ? 8_000 : PAUSE_MS);
    return () => clearTimeout(t);
  }, [stamping, up, still, skipped, cards.length === 0]);
  useEffect(() => {
    if (!up) return;
    const t = setTimeout(onDone, 2_500);
    return () => clearTimeout(t);
  }, [up, onDone]);

  // Skipped before the room is drawn, the door still waits for that: there would be nothing to see.
  useEffect(() => {
    const skip = () => setSkipped(true);
    addEventListener("keydown", skip);
    addEventListener("pointerdown", skip);
    return () => {
      removeEventListener("keydown", skip);
      removeEventListener("pointerdown", skip);
    };
  }, []);

  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(pause.current), []);
  const ended = ({ animationName, target }: AnimationEvent) => {
    if (animationName === "shutter-up") onDone();
    if (animationName === "stamp" && (target as HTMLElement).dataset.last === "true") pause.current = setTimeout(lift, PAUSE_MS);
  };

  const time = timeZone === undefined ? null : clock(now, timeZone);
  const [hours, minutes] = time?.match(/\d+/g)?.map(Number) ?? [];
  const seen = new Map<Role | null, number>();
  return (
    <Shutter clock={hours === undefined ? null : { hours, minutes: minutes! }} stamps={stamping ? cards.length : 0} up={up} onAnimationEnd={ended}>
      {problem ? (
        <p className="shut" role="alert">
          {problem}
        </p>
      ) : (
        <ul className="time-cards" aria-hidden>
          {cards.map(({ name, role, color }, i) => {
            const remarks = role ? REMARKS[role] : NEW_HERE;
            const nth = seen.get(role) ?? 0;
            seen.set(role, nth + 1);
            return (
              <li key={name} style={{ "--i": i, "--role": colorOf({ role, color }), "--tilt": `${((luck * (i + 3)) % 7) - 3}deg` } as CSSProperties}>
                <Photo style={style} name={name} role={role} color={color} />
                <b>{name}</b>
                <q>{remarks[(luck + nth) % remarks.length]}</q>
                <time data-last={i === cards.length - 1}>
                  <small>In</small> {time}
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </Shutter>
  );
}

function Photo({ style, name, role, color }: { style: StyleId; name: string } & Pick<Kind, "role" | "color">) {
  const show = useCallback(
    (el: HTMLCanvasElement | null) => {
      const picture = el && portraitOf(style, name, { role, color }, "clocks in");
      if (picture) el.getContext("2d")!.drawImage(picture, 0, 0);
    },
    [style, name, role, color],
  );
  return <canvas width={160} height={160} ref={show} />;
}
