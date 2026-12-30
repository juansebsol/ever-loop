import { ArrowRightLeft, BookMarked, DoorClosed, Ellipsis, LogIn, Pencil, Trash2, Users } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { FloorInfo } from "../server/types.ts";
import { TEAM } from "../world/places.ts";
import { useOffice } from "./context.ts";
import { closeTitle, CloseFloor, mayChange } from "./floors.tsx";

/** The widest the card gets, with the space beside it. */
const WIDE = 334;
/** Room for the whole menu below the button. */
const HIGH = 312;

/** Below the button, or above it when there is no room. */
function place(card: HTMLElement, button: DOMRect): void {
  const up = button.bottom + HIGH > innerHeight;
  Object.assign(card.style, {
    right: `${Math.max(8, Math.min(innerWidth - button.right, innerWidth - WIDE))}px`,
    top: up ? "auto" : `${button.bottom + 8}px`,
    bottom: up ? `${innerHeight - button.top + 8}px` : "auto",
  });
}

/** The three dots of a floor. They only show while it is pointed at (`.dots` in the styles). */
export function FloorMenu({ floor }: { floor: FloorInfo }) {
  const { state, floor: here, visit, open, go } = useOffice();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<"menu" | "name" | "close" | null>(null);
  // Before the first floor is chosen, there is nothing to rename or remove.
  if (state.building?.fresh) return null;
  const shut = () => card.current?.hidePopover();
  const leave = (then: () => void) => () => (shut(), then());
  const team = () => (floor.id !== here?.id && visit(floor.id), open({ at: "team" }));
  return (
    <>
      <button type="button" ref={button} className="dots" popoverTarget={id} aria-expanded={page !== null} aria-label={`More about ${floor.name}`}>
        <Ellipsis size={18} strokeWidth={2} aria-hidden />
      </button>
      <div
        id={id}
        ref={card}
        popover="auto"
        className="floor-card"
        onBeforeToggle={(e) => {
          if (e.newState === "open") place(card.current!, button.current!.getBoundingClientRect());
          setPage(e.newState === "open" ? "menu" : null);
        }}
      >
        {page === "menu" && (
          <ul>
            {!here && <Entry icon={LogIn} label="Open" onChoose={leave(() => visit(floor.id))} />}
            <Entry icon={Pencil} label="Rename" onChoose={() => setPage("name")} />
            <Entry icon={Users} label={TEAM} onChoose={leave(team)} />
            {mayChange(floor) && <Entry icon={ArrowRightLeft} label="Change this floor" onChoose={leave(() => (team(), go({ at: "change-floor" })))} />}
            <Entry icon={BookMarked} label="House rules" onChoose={leave(() => (team(), go({ at: "house-rules" })))} />
            <Entry icon={floor.used ? DoorClosed : Trash2} label={closeTitle(floor)} bad={!floor.used} onChoose={() => setPage("close")} />
          </ul>
        )}
        {page === "name" && <Rename floor={floor} onDone={shut} />}
        {page === "close" && <CloseFloor floor={floor} onDone={shut} />}
      </div>
    </>
  );
}

function Entry({ icon: Icon, label, bad, onChoose }: { icon: typeof LogIn; label: string; bad?: boolean; onChoose(): void }) {
  return (
    <li>
      <button type="button" data-bad={bad} onClick={onChoose}>
        <Icon size={18} strokeWidth={1.7} aria-hidden />
        {label}
      </button>
    </li>
  );
}

function Rename({ floor, onDone }: { floor: FloorInfo; onDone(): void }) {
  const { act } = useOffice();
  const [name, setName] = useState(floor.name);
  const to = name.trim();
  return (
    <form
      className="field"
      onSubmit={(e) => {
        e.preventDefault();
        if (to.length < 2) return;
        onDone();
        if (to !== floor.name) void act({ action: "change-floor", floor: floor.id, name: to }, "stay");
      }}
    >
      <input aria-label={`A new name for ${floor.name}`} autoFocus autoComplete="off" maxLength={40} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      <button type="submit" className="primary" aria-disabled={to.length < 2}>
        Save
      </button>
    </form>
  );
}
