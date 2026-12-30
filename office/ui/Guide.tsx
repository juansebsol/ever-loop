import { ArrowLeft, Check, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CONNECTION_IDS, CONNECTIONS, type ConnectionId } from "../../src/connections.ts";
import type { TeamKind } from "../../src/people.ts";
import { readList } from "./api.ts";
import { Loaded, useLoaded } from "./bits.tsx";
import { ConnectChannel } from "./Channel.tsx";
import { OfficeProvider, useOffice, type OfficeTools } from "./context.ts";
import { TEAM_ICONS, useFirstFloor } from "./floors.tsx";
import { Gpu } from "./Gpu.tsx";
import { MediaService } from "./Media.tsx";
import { ACCOUNT_ICONS, ACCOUNT_VIEWS, AccountPage } from "./settings.tsx";
import { ElevenLabsAccount } from "./Voices.tsx";

/**
 * What a new building begins with: connect the accounts, then choose a team.
 * It can be left at any time, and `Reminder` leads back to it. Everything in
 * it is on the usual pages, too.
 */

/** `problem`: what went wrong with the last click. `onLeave`: with a sentence for the owner once all is done. */
export function Guide({ problem, onLeave }: { problem: string | null; onLeave(said?: string): void }) {
  const office = useOffice();
  const { state, open, go, refresh } = office;
  const { works, fresh } = state.building ?? { works: true, fresh: false };
  /** The list of accounts, one of them, or the teams. */
  const [at, setAt] = useState<"accounts" | "teams" | ConnectionId>("accounts");
  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  // The keyboard and screen readers begin at the top of each step.
  useEffect(() => {
    page.current?.scrollTo(0, 0);
    page.current?.querySelector("h2")?.focus({ preventScroll: true });
  }, [at]);

  /** A page of the office is behind this window. */
  const away = <A extends unknown[]>(to: (...args: A) => void) => (...args: A) => (onLeave(), to(...args));
  const tools: OfficeTools = { ...office, go: away(go), open: away(open) };
  const list = () => setAt("accounts");
  const all = state.accounts.length === CONNECTION_IDS.length;
  const chosen = (kind: TeamKind) => {
    if (kind !== "custom") return onLeave(`Your team is here. Give it its first ${kind === "research" ? "topic" : "job"}.`);
    // Nobody but the manager is there yet.
    onLeave();
    open({ at: "team" });
    go({ at: "hire" });
  };
  const ways = (
    <p className="ways">
      <button type="button" className="link" onClick={() => onLeave()}>
        Look around first
      </button>
      <button type="button" className="link" onClick={() => tools.open({ at: "restore" })}>
        Bring back a backup
      </button>
    </p>
  );
  const wrong = problem && (
    <p className="note" role="alert">
      {problem}
    </p>
  );

  return (
    <dialog
      ref={dialog}
      className="guide"
      aria-label="Set up your office"
      onCancel={(e) => {
        e.preventDefault();
        if (at === "accounts") onLeave();
        else list();
      }}
    >
      <OfficeProvider value={tools}>
        <div className="guide-page" ref={page}>
          {at !== "accounts" && (
            <button type="button" className="back" onClick={list}>
              <ArrowLeft size={17} strokeWidth={1.9} aria-hidden />
              Back
            </button>
          )}
          {at === "accounts" ? (
            <>
              <Head title="Connect your accounts">Everything your team can use, in one place. Only Anthropic is needed to start.</Head>
              <AccountList onConnect={setAt} />
              {fresh && !works ? (
                ways
              ) : (
                <button type="button" className={all ? "primary wide" : "wide"} onClick={() => (fresh ? setAt("teams") : onLeave())}>
                  {!fresh ? "Back to the office" : all ? "Go on" : "Do the rest later"}
                </button>
              )}
            </>
          ) : at === "teams" ? (
            <>
              <Head title="Who should work for you?">This is your first floor. You can add more later.</Head>
              {wrong}
              <Teams onChosen={chosen} />
              {ways}
            </>
          ) : (
            <>
              <Head title={`Connect ${CONNECTIONS[at].title}`}>{at === "anthropic" ? "Your team works in your own Anthropic account." : (at === "github" || at === "vercel") && `${CONNECTIONS[at].for}.`}</Head>
              {wrong}
              <div className="body">
                <Connecting id={at} onReady={() => refresh().then(list)} />
              </div>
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

/** How many accounts are connected. */
const Share = ({ of }: { of: ConnectionId[] }) => (
  <span className="bar">
    <i style={{ width: `${(of.length / CONNECTION_IDS.length) * 100}%` }} />
  </span>
);

/** All of them, whatever the team is. */
function AccountList({ onConnect }: { onConnect(id: ConnectionId): void }) {
  const { state, broken, open } = useOffice();
  const missing = CONNECTION_IDS.filter((id) => !state.accounts.includes(id) || broken.includes(id));
  return (
    <>
      <p className="far">
        <Share of={state.accounts} />
        <b>
          {state.accounts.length} of {CONNECTION_IDS.length} connected
        </b>
      </p>
      <ul className="lots">
        {CONNECTION_IDS.map((id) => {
          const { title, for: about } = CONNECTIONS[id];
          const Icon = ACCOUNT_ICONS[id];
          const wrong = broken.includes(id) && state.accounts.includes(id);
          return (
            <li key={id}>
              <Icon size={19} strokeWidth={1.7} aria-hidden />
              <span>
                <b>{title}</b>
                <small>{wrong ? "Does not work any more" : about}</small>
              </span>
              {missing.includes(id) ? (
                <button type="button" className={id === missing[0] ? "primary" : undefined} aria-label={`${wrong ? "Fix" : "Connect"} ${title}`} onClick={() => (wrong ? open(ACCOUNT_VIEWS[id]) : onConnect(id))}>
                  {wrong ? "Fix it" : "Connect"}
                </button>
              ) : (
                <em>
                  <Check size={15} strokeWidth={2.6} aria-hidden />
                  Connected
                </em>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Stands on the left until every account is connected. Once a team can work, it can be hidden. */
export function Reminder({ hidden, onOpen, onHide }: { hidden: boolean; onOpen(): void; onHide(): void }) {
  const { accounts, building } = useOffice().state;
  if (!building || (building.works && (hidden || accounts.length === CONNECTION_IDS.length))) return null;
  return (
    <div className="reminder" data-needed={!building.works}>
      <button type="button" onClick={onOpen}>
        <b>Finish setting up your accounts</b>
        <small>{building.works ? `${accounts.length} of ${CONNECTION_IDS.length} connected` : "Your team cannot work without Anthropic."}</small>
        <Share of={accounts} />
      </button>
      {building.works && (
        <button type="button" className="plain" aria-label="Hide this" title="Hide this" onClick={onHide}>
          <X size={15} strokeWidth={1.9} aria-hidden />
        </button>
      )}
    </div>
  );
}

function Teams({ onChosen }: { onChosen(kind: TeamKind): void }) {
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
              <button type="button" key={kind} disabled={busy} onClick={() => void begin(kind, title).then((there) => there && onChosen(kind))}>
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

/** The same steps as on the page of the account. */
function Connecting({ id, onReady }: { id: ConnectionId; onReady(): void | Promise<void> }) {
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
