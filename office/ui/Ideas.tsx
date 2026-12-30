import { Compass, Plus } from "lucide-react";
import { useState } from "react";
import { PLACES } from "../../src/cli/live/menu.ts";
import type { FloorIdeas, FloorInfo } from "../server/types.ts";
import { calledOn } from "../world/look.ts";
import { readList } from "./api.ts";
import { Loaded, Menu, useWatched } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { FoundIdeas } from "./Panel.tsx";

/** Ideas of a floor: what the owner writes down, and what the team finds. They cost nothing until one becomes work. */
export function Ideas({ floor }: { floor: FloorInfo }) {
  const { state, go, act, busy } = useOffice();
  const [text, setText] = useState("");
  const { value: info, loaded, refresh } = useWatched(() => readList("floor-ideas", { floor: floor.id }), `ideas ${floor.id}`);
  if (!info) return <Loaded from={loaded}>{() => null}</Loaded>;
  const research = floor.work === "research";
  const add = async () => {
    if (text.trim().length < 3 || busy) return;
    if (!(await act({ action: "note-add", floor: floor.id, title: text }, "stay"))) return;
    setText("");
    await refresh();
  };
  const take = (i: FloorIdeas["ideas"][number]) => {
    const about = i.why ? `${i.title}\n\n${i.why}` : i.title;
    const from = { title: i.title, idea: i.id };
    if (research) go({ at: "new-topic", from: { goal: about, ...from } });
    else go({ at: "new-build", from: { goal: floor.writes ? `Make a video from this idea: ${about}` : about, ...from } });
  };
  const month = new Date().toLocaleDateString("en-US", { timeZone: state.timeZone, month: "short", day: "numeric" });
  return (
    <>
      <form className="jot" onSubmit={(e) => (e.preventDefault(), void add())}>
        <input aria-label="Write down an idea" placeholder="Write down an idea" autoComplete="off" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary" aria-label="Add it" disabled={busy}>
          <Plus size={19} strokeWidth={1.8} aria-hidden />
        </button>
      </form>
      {info.problems.map((problem) => (
        <p className="note" role="alert" key={problem}>
          {problem}
        </p>
      ))}
      {info.ideas.length > 0 ? (
        <ul className="thoughts">
          {info.ideas.map((i) => (
            <li key={i.id}>
              <h3>{i.title}</h3>
              {i.why && <p>{i.why}</p>}
              <footer>
                <small>{i.by === null ? "Yours" : `From ${calledOn(floor)(i.by)}`}</small>
                <button type="button" disabled={busy} onClick={() => void act({ action: "note-drop", id: i.id }, "stay").then(refresh)}>
                  {i.by === null ? "Remove" : "Not for me"}
                </button>
                <button type="button" onClick={() => take(i)}>
                  {research ? "Look into it" : "Make it"}
                </button>
              </footer>
            </li>
          ))}
        </ul>
      ) : (
        !research && <p>There are no ideas on this floor yet.</p>
      )}
      {floor.writes && (
        <Menu
          entries={[
            {
              label: "Let the team look for ideas",
              icon: Compass,
              onChoose: () =>
                go({
                  at: "new-build",
                  from: { goal: "Find 10 ideas for our next videos. Look at what people ask about and watch in our field, and at what we have made already. Hand in the ideas, the best one first, and make nothing yet.", title: `Video ideas, ${month}`, whole: true },
                }),
            },
          ]}
        />
      )}
      {research && <FoundIdeas heading={info.ideas.length > 0} />}
      {research && <Menu entries={[{ label: PLACES.explore.label, icon: Compass, onChoose: () => go({ at: "start-on", topic: "exploration" }) }]} />}
    </>
  );
}
