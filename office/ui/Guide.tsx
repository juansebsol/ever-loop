import { ArrowLeft, Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CONNECTIONS, connectionsFor, type ConnectionId } from "../../src/connections.ts";
import type { FloorInfo } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, useLoaded } from "./bits.tsx";
import { ConnectChannel } from "./Channel.tsx";
import { OfficeProvider, useOffice, type OfficeTools } from "./context.ts";
import { TEAM_ICONS, useFirstFloor } from "./floors.tsx";
import { Gpu } from "./Gpu.tsx";
import { MediaService } from "./Media.tsx";
import { ACCOUNT_ICONS, AccountPage } from "./settings.tsx";
import { ElevenLabsAccount } from "./Voices.tsx";

/**
 * What a new building begins with: connect Anthropic, choose a team, connect
 * what that team uses. Every step can be left, and everything in it is on the
 * usual pages, too.
 */

const STEPS = 3;

/** What a team works better with. */
function usesOf(floor: FloorInfo | null): ConnectionId[] {
  const kind = floor?.videos ? "production" : floor?.work === "research" ? "research" : floor?.agents.some((a) => a.role === "designer" || a.role === "developer") ? "software" : null;
  return ["github", ...(kind ? connectionsFor(kind) : [])];
}

/** `problem`: what went wrong with the last click. `onLeave`: with a sentence for the owner once all is done. */
export function Guide({ problem, onLeave }: { problem: string | null; onLeave(said?: string): void }) {
  const office = useOffice();
  const { state, floor, open, go, refresh } = office;
  const [sub, setSub] = useState<ConnectionId | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const step = !state.building?.works ? 0 : state.building.fresh ? 1 : 2;

  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  // The keyboard and screen readers begin at the top of each step.
  useEffect(() => {
    page.current?.scrollTo(0, 0);
    page.current?.querySelector("h2")?.focus({ preventScroll: true });
  }, [step, sub]);

  /** A page of the office is behind this window. */
  const away = <A extends unknown[]>(to: (...args: A) => void) => (...args: A) => (onLeave(), to(...args));
  const tools: OfficeTools = { ...office, go: away(go), open: away(open) };
  const finish = () => {
    onLeave(`Everything is ready. Give your team its first ${floor?.work === "research" ? "topic" : "job"}.`);
    // Nobody but the manager is there yet.
    if (floor && floor.agents.length === 1) {
      open({ at: "team" });
      go({ at: "hire" });
    }
  };
  const leave = (
    <p className="ways">
      <button type="button" className="link" onClick={() => onLeave()}>
        Look around first
      </button>
      <button type="button" className="link" onClick={() => tools.open({ at: "restore" })}>
        Bring back a backup
      </button>
    </p>
  );

  return (
    <dialog
      ref={dialog}
      className="guide"
      aria-label="Set up your office"
      onCancel={(e) => {
        e.preventDefault();
        if (sub) setSub(null);
        else onLeave();
      }}
    >
      <OfficeProvider value={tools}>
        <div className="guide-page" ref={page}>
          {sub ? (
            <>
              <button type="button" className="back" onClick={() => setSub(null)}>
                <ArrowLeft size={17} strokeWidth={1.9} aria-hidden />
                Back
              </button>
              <Head title={`Connect ${CONNECTIONS[sub].title}`}>{(sub === "github" || sub === "vercel") && `${CONNECTIONS[sub].for}.`}</Head>
              <div className="body">
                <Connecting id={sub} onReady={() => setSub(null)} />
              </div>
            </>
          ) : (
            <>
              <p className="dashes" role="img" aria-label={`Step ${step + 1} of ${STEPS}`}>
                {Array.from({ length: STEPS }, (_, i) => (
                  <i key={i} data-on={i <= step} />
                ))}
              </p>
              {step === 0 ? (
                <>
                  <Head title="Connect Anthropic">Your team works in your own Anthropic account. This is the only one you need to begin.</Head>
                  <div className="body">
                    <AccountPage of="anthropic" onReady={refresh} />
                  </div>
                  {leave}
                </>
              ) : step === 1 ? (
                <>
                  <Head title="Who should work for you?">This is your first floor. You can add more later.</Head>
                  {problem && (
                    <p className="note" role="alert">
                      {problem}
                    </p>
                  )}
                  <Teams />
                  {leave}
                </>
              ) : (
                <>
                  <Uses uses={usesOf(floor)} onConnect={setSub} />
                  <button type="button" className="primary wide" onClick={finish}>
                    Open the office
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </OfficeProvider>
    </dialog>
  );
}

/** Some pages of accounts say themselves what they are for, and need no text here. */
const Head = ({ title, children }: { title: string; children: ReactNode }) => (
  <header>
    <h2 tabIndex={-1}>{title}</h2>
    {children && <p>{children}</p>}
  </header>
);

function Teams() {
  const { busy } = useOffice();
  const teams = useLoaded(() => readList("teams"), "teams");
  const begin = useFirstFloor();
  return (
    <Loaded from={teams}>
      {(list) => (
        <div className="cards">
          {list.map(({ kind, title, about }) => {
            const Icon = TEAM_ICONS[kind];
            return (
              <button type="button" key={kind} disabled={busy} onClick={() => void begin(kind, title)}>
                <Icon size={22} strokeWidth={1.6} aria-hidden />
                <b>{title}</b>
                <small>{about}</small>
              </button>
            );
          })}
        </div>
      )}
    </Loaded>
  );
}

function Uses({ uses, onConnect }: { uses: ConnectionId[]; onConnect(id: ConnectionId): void }) {
  const accounts = useLoaded(() => readList("accounts"), "accounts");
  return (
    <>
      <Head title="Connect what they use">Your team works better with {uses.length > 1 ? "these" : "this"}. You can also do it later, in Settings under "Accounts".</Head>
      <Loaded from={accounts}>
        {(list) => (
          <ul className="lots">
            {uses.map((id) => {
              const { title, for: about } = CONNECTIONS[id];
              const Icon = ACCOUNT_ICONS[id];
              return (
                <li key={id}>
                  <Icon size={19} strokeWidth={1.7} aria-hidden />
                  <span>
                    <b>{title}</b>
                    <small>{about}</small>
                  </span>
                  {list.find((a) => a.id === id)?.how ? (
                    <em>
                      <Check size={15} strokeWidth={2.6} aria-hidden />
                      Connected
                    </em>
                  ) : (
                    <button type="button" aria-label={`Connect ${title}`} onClick={() => onConnect(id)}>
                      Connect
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Loaded>
    </>
  );
}

/** The same steps as on the page of the account. */
function Connecting({ id, onReady }: { id: ConnectionId; onReady(): void }) {
  switch (id) {
    case "ai-studio":
      return <MediaService onReady={onReady} />;
    case "elevenlabs":
      return <ElevenLabsAccount onReady={onReady} />;
    case "youtube":
      return <ConnectChannel onReady={onReady} />;
    case "colab":
      return <Gpu onReady={onReady} />;
    default:
      return <AccountPage of={id} onReady={onReady} />;
  }
}
