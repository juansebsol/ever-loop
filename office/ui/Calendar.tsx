import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { localDate } from "../../src/budget/dates.ts";
import type { CalendarItem, FloorInfo } from "../server/types.ts";
import { dateText, monthAround, WEEK, whenShort } from "../world/when.ts";
import { readList } from "./api.ts";
import { clock, Loaded, useWatched } from "./bits.tsx";
import { useOffice } from "./context.ts";

/** How many are listed below the month. The others are found by their day. */
const COMING = 8;
const LATELY = 4;
const DOTS = 4;

/** What has a date on a floor: videos, scripts and sessions. */
export function Calendar({ floor }: { floor: FloorInfo }) {
  const { state } = useOffice();
  const { timeZone } = state;
  const [shift, setShift] = useState(0);
  const [chosen, choose] = useState<string | null>(null);
  const { value: items, loaded } = useWatched(() => readList("calendar", { floor: floor.id }), `calendar ${floor.id}`, 5000);
  if (!items) return <Loaded from={loaded}>{() => null}</Loaded>;
  const today = localDate(new Date(), timeZone);
  const month = monthAround(today, shift);
  const on = Map.groupBy(items, (i) => localDate(i.at, timeZone));
  const turn = (by: number) => {
    setShift(shift + by);
    choose(null);
  };
  const coming = items.filter((i) => i.kind !== "done" && localDate(i.at, timeZone) >= today);
  const lately = items.filter((i) => i.kind === "done").toReversed();
  return (
    <>
      <section className="month" aria-label={month.title}>
        <header>
          <h3>{month.title}</h3>
          <button type="button" className="plain" aria-label="The month before" onClick={() => turn(-1)}>
            <ChevronLeft size={19} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" className="plain" aria-label="The next month" onClick={() => turn(1)}>
            <ChevronRight size={19} strokeWidth={1.8} aria-hidden />
          </button>
        </header>
        <div>
          {WEEK.map((d) => (
            <span key={d} aria-hidden>
              {d}
            </span>
          ))}
          {month.days.map((date, i) => {
            const of = on.get(date) ?? [];
            return (
              <button
                type="button"
                key={date}
                style={i ? undefined : { gridColumn: month.lead + 1 }}
                data-today={date === today}
                aria-pressed={date === chosen}
                aria-label={`${dateText(date)}${of.length ? `, ${of.length} thing${of.length === 1 ? "" : "s"}` : ""}`}
                onClick={() => choose(date === chosen ? null : date)}
              >
                {i + 1}
                <i>
                  {of.slice(0, DOTS).map((x) => (
                    <Dot key={x.id} kind={x.kind} />
                  ))}
                </i>
              </button>
            );
          })}
        </div>
      </section>
      {chosen ? (
        <Plans title={dateText(chosen)} items={on.get(chosen) ?? []} empty="Nothing on this day." onAll={() => choose(null)} time={(at) => clock(at, timeZone)} />
      ) : (
        <>
          <Plans title="Coming up" items={coming.slice(0, COMING)} empty="Nothing is planned." time={(at) => whenShort(at, timeZone)} />
          {lately.length > 0 && <Plans title="Lately" items={lately.slice(0, LATELY)} time={(at) => whenShort(at, timeZone)} />}
        </>
      )}
    </>
  );
}

const Dot = ({ kind }: { kind: CalendarItem["kind"] }) => <em data-kind={kind} aria-hidden />;

function Plans({ title, items, empty, onAll, time }: { title: string; items: CalendarItem[]; empty?: string; onAll?(): void; time(at: string): string }) {
  const { go, show } = useOffice();
  const open = ({ opens, title: name }: CalendarItem) => {
    switch (opens.at) {
      case "brief":
        return go({ at: "page", title: name, query: { name: "brief", session: opens.id } });
      case "session":
        show(opens.id);
        return go({ at: "session" });
      case "automatic":
        return go({ at: "automatic" });
      default:
        return go({ at: opens.at, id: opens.id });
    }
  };
  return (
    <section className="plans">
      <header>
        <h3>{title}</h3>
        {onAll && (
          <button type="button" className="link" onClick={onAll}>
            Show all
          </button>
        )}
      </header>
      {items.length ? (
        <ul>
          {items.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => open(i)}>
                <Dot kind={i.kind} />
                <span>
                  <b>{i.title}</b>
                  <small>{time(i.at)}</small>
                </span>
                <small>{i.what}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{empty}</p>
      )}
    </section>
  );
}
