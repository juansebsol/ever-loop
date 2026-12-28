import { CloudUpload, ExternalLink, FileKey2, History, RotateCcw, Unplug } from "lucide-react";
import { useState } from "react";
import type { ListedBackup } from "../../src/backup/backup.ts";
import { BACKUP_KEY_PAGE, BACKUP_NAME, NEW_REPOSITORY_PAGE } from "../../src/backup/pages.ts";
import type { BackupInfo } from "../server/types.ts";
import { backupTime, capital } from "../world/when.ts";
import { bringBack, checkKeys, makeKeys, openKeys, readList, wipe, type KeyFile as Chosen } from "./api.ts";
import { Loaded, Menu, useLoaded, useWatched } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { Choices, Confirm, Field } from "./forms.tsx";
import { DropFile, Name, Outside, Stages, Waiting } from "./google.tsx";
import { openAnew, putLooks, readLooks } from "./looks.ts";

/** Backup, going back to one, and starting fresh. */

export const useBackup = () => useWatched(() => readList("backup"), "backup", (b) => (b?.doing ? 700 : 4000));

const MOST = 500_000;
const FILE_NAME = "Its name begins with ever-loop-keys";

const part = (b: BackupInfo | null) => (b?.doing?.part ? `, ${Math.floor(b.doing.part * 100)}%` : "");

export function Backup() {
  const { value, loaded, refresh } = useBackup();
  if (!value) return <Loaded from={loaded}>{() => null}</Loaded>;
  return value.repository ? <Connected backup={value} refresh={refresh} /> : <Connect />;
}

function Connected({ backup: b, refresh }: { backup: BackupInfo; refresh(): Promise<void> }) {
  const { state, go, act } = useOffice();
  const list = useLoaded(() => readList("backups"), `backups ${b.last?.name}`);
  const [leaving, setLeaving] = useState(false);
  const { value: known } = list;
  if (leaving) {
    return (
      <Confirm
        question="Disconnect GitHub? Your backups stay there, and new ones cannot be made until you connect it again."
        yes="Yes, disconnect it"
        onNo={() => setLeaving(false)}
        onYes={() => void act({ action: "backup-forget" }, "stay").then(() => (setLeaving(false), refresh()))}
      />
    );
  }
  const fresh = state.building?.fresh ?? false;
  return (
    <div className="google">
      <section>
        <p>{b.last === null ? "Your floors, agents, rules, topics, builds and settings, in a private place on GitHub. Your keys never go there." : b.changed ? `Something changed since your last backup, ${backupTime(b.last.name)}.` : `Everything is backed up. The last one is from ${backupTime(b.last.name)}.`}</p>
        <MakeBackup backup={b} refresh={refresh} main={b.changed} />
        {known?.shared && <p className="note">The key of your team reaches your backups too, so an agent could change them. Make that key again, only for your results repository.</p>}
      </section>
      <Menu
        entries={[
          { label: "Key file", hint: { none: "Not downloaded", current: "Up to date", old: "Out of date" }[b.keyFile], lit: b.keyFile === "current" ? "good" : "bad", icon: FileKey2, onChoose: () => go({ at: "key-file" }) },
          b.last && { label: "Go back to a backup", hint: list.error ? "GitHub does not answer" : known && many(known.backups.length, "backup"), icon: History, onChoose: () => go({ at: "restore" }) },
          !fresh && { label: "Start fresh", icon: RotateCcw, onChoose: () => go({ at: "start-fresh" }) },
        ]}
      />
      <Menu
        entries={[
          { label: "See it on GitHub", icon: ExternalLink, onChoose: () => void window.open(`https://github.com/${b.repository}`, "_blank", "noopener") },
          { label: "Disconnect", icon: Unplug, onChoose: () => setLeaving(true) },
        ]}
      />
    </div>
  );
}

function MakeBackup({ backup: b, refresh, main = true }: { backup: BackupInfo; refresh(): Promise<void>; main?: boolean }) {
  const { act, busy } = useOffice();
  const now = b.doing?.what === "backup";
  return (
    <button type="button" className={main ? "primary wide" : "wide"} disabled={busy || now} onClick={() => void act({ action: "backup-make", looks: readLooks() }, "stay").then(refresh)}>
      {now || busy ? `Saving${part(b)}` : "Back up now"}
      {!now && !busy && <CloudUpload size={17} strokeWidth={1.9} aria-hidden />}
    </button>
  );
}

/** A repository, and a key that reaches nothing else. */
export function Connect({ onDone }: { onDone?(): void }) {
  const { act, busy } = useOffice();
  const { refresh } = useBackup();
  const [step, setStep] = useState<"place" | "key">("place");
  const [key, setKey] = useState("");
  return (
    <div className="google">
      <p>Everything you set up is saved in a private place on your GitHub. Your keys never go there.</p>
      <Stages
        now={step}
        steps={[
          {
            step: "place",
            title: "Create the repository",
            done: (
              <a href={NEW_REPOSITORY_PAGE} target="_blank" rel="noreferrer noopener">
                Open the page again
              </a>
            ),
            body: (
              <>
                <p>GitHub opens with everything filled in. Press "Create repository" there and come back.</p>
                <Outside href={NEW_REPOSITORY_PAGE} onOpen={() => setStep("key")}>
                  Open GitHub
                </Outside>
                <button type="button" className="link" onClick={() => setStep("key")}>
                  I have it already
                </button>
              </>
            ),
          },
          {
            step: "key",
            title: "Make a key for it",
            body: (
              <form
                className="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (key.trim() && !busy) void act({ action: "backup-key", key: key.trim() }, "stay").then((ok) => void (ok && refresh().then(onDone)));
                }}
              >
                <ol className="to-do">
                  <li>
                    Under "Repository access", choose "Only select repositories" and pick <Name>{BACKUP_NAME}</Name>.
                  </li>
                  <li>Press "Generate token", then copy it.</li>
                </ol>
                <Outside href={BACKUP_KEY_PAGE}>Make the key at GitHub</Outside>
                <Field label="Your key">{(id) => <input id={id} type="password" value={key} autoComplete="off" spellCheck={false} placeholder="Paste it here" onChange={(e) => setKey(e.target.value)} />}</Field>
                <button type="submit" className="primary wide" aria-disabled={!key.trim() || busy}>
                  {busy ? "Trying it" : "Connect"}
                </button>
              </form>
            ),
          },
        ]}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// The key file

export function KeyFile() {
  const { value, loaded, refresh } = useBackup();
  if (!value) return <Loaded from={loaded}>{() => null}</Loaded>;
  return (
    <div className="google">
      <section>
        <p>Your keys and sign-ins never go to GitHub, so they come in a file of their own. With it, EverLoop brings everything back on any computer.</p>
        {value.inKeyFile.length > 0 && <p>In it: {listed(value.inKeyFile)}.</p>}
        {value.keyFile === "current" && <p className="good">The one you downloaded has all of them.</p>}
        {value.keyFile === "old" && <p className="note">You added or changed a key since the last download.</p>}
      </section>
      <Download again={value.keyFile === "current"} refresh={refresh} />
      <p className="facts">Keep it where only you can open it.{value.signedIn && " Your browser sign-in to Anthropic cannot be in a file. On another computer, you sign in once more."}</p>
    </div>
  );
}

const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join());

/** The password is only for whoever wants one. */
function Download({ again: before = false, refresh, onDone }: { again?: boolean; refresh(): Promise<void>; onDone?(): void }) {
  const [locks, setLocks] = useState(false);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const missing = !locks ? null : password.length < 8 ? "At least 8 characters" : again !== password ? "Enter it twice" : null;
  const download = async () => {
    if (missing || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const { name, text } = await makeKeys(locks ? password : null);
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      Object.assign(document.createElement("a"), { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      onDone?.();
      await refresh();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), void download())}>
      <label className="tick">
        <input type="checkbox" checked={locks} onChange={(e) => setLocks(e.target.checked)} />
        <span>
          <b>Protect it with a password</b>
          {locks && <small>If you forget it, nobody can open the file. You would enter your keys again.</small>}
        </span>
      </label>
      {locks && (
        <>
          <Field label="Password">{(id) => <input id={id} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
          <Field label="Once more">{(id) => <input id={id} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}</Field>
        </>
      )}
      <button type="submit" className={before ? "wide" : "primary wide"} aria-disabled={missing !== null || busy}>
        {busy ? "One moment" : (missing ?? (before ? "Download it again" : "Download the key file"))}
      </button>
      {problem && (
        <p className="note" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

/** Choose the file, and enter its password if it has one. `use` tries it, and fails if it does not fit. */
function Choose({ label, use }: { label?: string; use(keys: Chosen): Promise<unknown> }) {
  const [file, setFile] = useState<{ text: string; name: string } | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = async (keys: Chosen) => {
    setBusy(true);
    setProblem(null);
    try {
      await use(keys);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const take = async (text: string, name: string) => {
    setPassword("");
    let locked = false;
    try {
      locked = JSON.parse(text).locked === true;
    } catch {
      // The office says what is wrong with it.
    }
    setFile(locked ? { text, name } : null);
    setProblem(null);
    if (!locked) await attempt({ file: text, password: null });
  };
  return (
    <>
      <DropFile label={file ? file.name : label} about={file ? "Choose another one" : FILE_NAME} most={MOST} onFile={take} />
      {file && (
        <form className="form" onSubmit={(e) => (e.preventDefault(), void (password && !busy && attempt({ file: file.text, password })))}>
          <Field label="Its password">{(id) => <input id={id} type="password" autoFocus autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
          <button type="submit" className="primary wide" aria-disabled={!password || busy}>
            {busy ? "Opening it" : "Open it"}
          </button>
        </form>
      )}
      {busy && !file && <Waiting>Opening it</Waiting>}
      {problem && (
        <p className="note" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Going back

const many = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
const contents = (b: ListedBackup) => ("floors" in b ? [many(b.floors, "floor"), many(b.topics, "topic"), many(b.builds, "job")].join(", ") : "");

export function Restore() {
  const { state, swap, go } = useOffice();
  const { value: b, loaded } = useBackup();
  const [keys, setKeys] = useState<Chosen | null>(null);
  const [found, setFound] = useState<ListedBackup[] | null>(null);
  const [withoutKeys, setWithoutKeys] = useState(false);
  if (!b) return <Loaded from={loaded}>{() => null}</Loaded>;
  if (!b.untouched && b.doing?.what !== "restore") {
    return (
      <>
        <p>A backup takes the place of this building. So start fresh first: that makes sure this one is backed up too, and nothing is lost.</p>
        <button type="button" className="primary wide" onClick={() => swap({ at: "start-fresh" })}>
          Start fresh
        </button>
      </>
    );
  }
  if (found) return <Pick backups={found} keys={keys} replaces={!state.building?.fresh} />;
  if (withoutKeys) return <FromGithub />;
  return (
    <div className="google">
      <p>Choose your key file. It has your keys and knows where your backups are, so everything comes back by itself.</p>
      <Choose use={async (k) => (setFound((await openKeys(k)).backups), setKeys(k))} />
      <button type="button" className="link" onClick={() => (b.repository ? setWithoutKeys(true) : go({ at: "backup-connect" }))}>
        I do not have it any more
      </button>
    </div>
  );
}

function FromGithub() {
  const { state } = useOffice();
  const list = useLoaded(() => readList("backups"), "backups to go back to");
  return <Loaded from={list}>{({ backups }) => <Pick backups={backups} keys={null} replaces={!state.building?.fresh} />}</Loaded>;
}

function Pick({ backups, keys, replaces }: { backups: ListedBackup[]; keys: Chosen | null; replaces: boolean }) {
  const { value: b } = useBackup();
  const [name, setName] = useState(backups[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!backups.length) return <p>There is no backup yet.</p>;
  const restore = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { said, looks } = await bringBack(name, keys);
      putLooks(looks);
      openAnew(said);
    } catch (e) {
      setProblem((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), void (busy || restore()))}>
      <Choices label="Which one?" value={name} onChange={setName} options={backups.map((x) => ({ value: x.name, label: capital(backupTime(x.name)), about: contents(x) }))} />
      {!keys && <p className="note">Without your key file, you enter your keys again afterwards, under "Accounts".</p>}
      {replaces && <p>It takes the place of the floors you have here now.</p>}
      <button type="submit" className="primary wide" disabled={busy}>
        {busy ? `Bringing it back${part(b)}` : "Bring it back"}
      </button>
      {problem && (
        <p className="note" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Starting fresh

export function StartFresh() {
  const { go } = useOffice();
  const { value: b, loaded, refresh } = useBackup();
  const [keys, setKeys] = useState<Chosen | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!b) return <Loaded from={loaded}>{() => null}</Loaded>;
  const saved = b.repository !== null && !b.changed;
  const remove = async () => {
    setAsking(false);
    setBusy(true);
    setProblem(null);
    try {
      const { said } = await wipe(keys!);
      putLooks({});
      openAnew(said);
    } catch (e) {
      setProblem((e as Error).message);
      setBusy(false);
    }
  };
  if (asking) return <Confirm question="Remove your setup and all keys from this computer? You can bring them back at any time with your key file." yes="Yes, start fresh" danger onNo={() => setAsking(false)} onYes={() => void remove()} />;
  return (
    <div className="google">
      <p>An empty building with just a manager, like on the first day. Nothing at Anthropic is deleted.</p>
      {b.blocked && <p className="note">{b.blocked}</p>}
      <Stages
        now={!saved ? "backup" : !keys ? "keys" : "go"}
        steps={[
          {
            step: "backup",
            title: "Back up your setup",
            done: b.last && capital(backupTime(b.last.name)),
            body: b.repository ? (
              <MakeBackup backup={b} refresh={refresh} />
            ) : (
              <button type="button" className="primary wide" onClick={() => go({ at: "backup-connect" })}>
                Connect GitHub
              </button>
            ),
          },
          {
            step: "keys",
            title: b.keyFile === "current" ? "Check your key file" : "Download your key file",
            done: "It opens, and has all your keys",
            body: (
              <>
                {b.keyFile !== "current" && <Download refresh={refresh} />}
                <Choose label={b.keyFile === "current" ? undefined : "Then drop it here, or choose it"} use={async (k) => (await checkKeys(k), setKeys(k))} />
                {b.keyFile === "current" && <Another refresh={refresh} />}
              </>
            ),
          },
          {
            step: "go",
            title: "Start fresh",
            body: (
              <>
                <p>Your floors, agents, rules, topics, builds and keys are removed from this computer.</p>
                <button type="button" className="danger wide" disabled={busy || b.blocked !== null} onClick={() => setAsking(true)}>
                  {busy ? "One moment" : "Start fresh"}
                </button>
              </>
            ),
          },
        ]}
      />
      {problem && (
        <p className="note" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

function Another({ refresh }: { refresh(): Promise<void> }) {
  const [shown, setShown] = useState(false);
  if (shown) return <Download again refresh={refresh} onDone={() => setShown(false)} />;
  return (
    <button type="button" className="link" onClick={() => setShown(true)}>
      Download it again
    </button>
  );
}
