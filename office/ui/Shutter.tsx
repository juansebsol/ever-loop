import type { AnimationEvent, CSSProperties, ReactNode } from "react";

export interface Clock {
  hours: number;
  minutes: number;
}

/**
 * The closed door of the office, with its name for the hour painted on it. The O
 * is a clock, whose hands run around until it knows the time. It is also what
 * the page shows while it loads, so it needs nothing but itself.
 */
export function Shutter({ clock = null, stamps = 0, up = false, onAnimationEnd, children }: { clock?: Clock | null; stamps?: number; up?: boolean; onAnimationEnd?(e: AnimationEvent): void; children?: ReactNode }) {
  const hands = clock && { "--minutes": `${clock.minutes * 6}deg`, "--hours": `${(clock.hours % 12) * 30 + clock.minutes / 2}deg` };
  return (
    <div className="shutter" data-up={up} data-stamping={stamps > 0} style={{ "--stamps": stamps } as CSSProperties} onAnimationEnd={onAnimationEnd}>
      <div className="jolt">
        <h1 aria-label="Clock in, clankers">
          <span aria-hidden>
            <span>
              CL
              <svg viewBox="-50 -50 100 100" data-set={clock !== null} style={(hands ?? undefined) as CSSProperties | undefined}>
                <circle r="40" />
                {Array.from({ length: 12 }, (_, i) => (
                  <path key={i} d="M0 -25.5V-22" transform={`rotate(${i * 30})`} />
                ))}
                <path className="hours" d="M0 5V-14" />
                <path className="minutes" d="M0 7V-21" />
              </svg>
              CK
            </span>
            <span>IN</span>
          </span>
          <span aria-hidden>CLANKERS</span>
        </h1>
        {children}
      </div>
    </div>
  );
}
