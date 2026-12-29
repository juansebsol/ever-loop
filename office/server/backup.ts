import { z } from "zod";
import { ACCOUNT_TEXT, hasAccount } from "../../src/accounts.ts";
import { CONNECTIONS } from "../../src/connections.ts";
import { backupState, BackupError, checkKeyFile, connectBackup, disconnectBackup, isUntouched, listBackups, makeBackup, makeKeyFile, restore, startFresh, teamReaches, type BackupOptions, type Looks } from "../../src/backup/backup.ts";
import { BACKUP_KEY } from "../../src/backup/pages.ts";
import { openKeyFile, readSecrets } from "../../src/backup/keys.ts";
import { isActive } from "../../src/anthropic/sessions.ts";
import { credentialHint } from "../../src/anthropic/client.ts";
import { runningNow } from "../../src/colab/machines.ts";
import { listPosts } from "../../src/posts/posts.ts";
import { readAllStates } from "../../src/state.ts";
import type { Office } from "./office.ts";
import type { BackupInfo, BackupList } from "./types.ts";

/** Backup, going back to one, and starting fresh, as the office offers them. */

/** What is in each file with a sign-in, in the owner's words. */
const FILE_TITLES: Record<string, string> = { "google.json": CONNECTIONS.colab.title, "youtube.json": CONNECTIONS.youtube.title, "media.json": CONNECTIONS["ai-studio"].title, "voices.json": CONNECTIONS.elevenlabs.title };
const KEY_TITLES: Record<string, string> = { EVERLOOP_ANTHROPIC_KEY: ACCOUNT_TEXT.anthropic.title, EVERLOOP_GITHUB_TOKEN: ACCOUNT_TEXT.github.title, EVERLOOP_VERCEL_TOKEN: ACCOUNT_TEXT.vercel.title, [BACKUP_KEY]: "the backups on GitHub" };

const file = z.string().max(500_000);
const password = z.string().max(500).nullable();
const name = z.string().max(40);
export const asks = {
  /** Look into a key file: whether it opens, and which backups it leads to. */
  open: z.object({ file, password }).strict(),
  /** Whether it has every key of now. */
  check: z.object({ file, password }).strict(),
  keys: z.object({ password }).strict(),
  restore: z.object({ file: file.nullable(), password, name }).strict(),
  fresh: z.object({ file, password }).strict(),
};
export type Asked = { [K in keyof typeof asks]: z.infer<(typeof asks)[K]> };

export class Backups {
  readonly #o: Office;
  readonly #fetcher: typeof fetch | undefined;
  #doing: BackupInfo["doing"] = null;

  constructor(office: Office, fetcher?: typeof fetch) {
    this.#o = office;
    this.#fetcher = fetcher;
  }

  get #options(): BackupOptions {
    return { paths: this.#o.paths, fetcher: this.#fetcher };
  }

  info(): BackupInfo {
    const { paths } = this.#o;
    const s = backupState(paths);
    const { keys, files } = readSecrets(paths, null);
    const inKeyFile = [...Object.keys(keys).flatMap((k) => KEY_TITLES[k] ?? []), ...Object.keys(files).flatMap((f) => FILE_TITLES[f] ?? [])];
    return { ...s, doing: this.#doing, inKeyFile, signedIn: credentialHint() === "ant profile", untouched: isUntouched(paths), blocked: this.#blocked() };
  }

  /** What would go on without anybody seeing it, if this building were gone. */
  #blocked(): string | null {
    const { paths, sessions } = this.#o;
    const s = sessions.find((x) => x.topic && isActive(x));
    if (s) return `The team is at work on ${this.#o.titleOf(s.topic!)}. Wait until it is done, or stop it first.`;
    const on = readAllStates(paths).find(({ state }) => state.deployment_id && state.schedule && !state.paused);
    if (on) return `Automatic sessions are on for ${this.#o.titleOf(on.topic)}. Pause them first.`;
    if (runningNow(paths).length) return "A machine at Google is still running. Stop it first, on the page of Google Colab.";
    if (listPosts(paths).some((x) => x.state === "sending")) return "A video is on its way to YouTube. Wait until it is there.";
    return null;
  }

  async list(): Promise<BackupList> {
    const [backups, shared] = await Promise.all([listBackups(this.#options), teamReaches(this.#options)]);
    return { backups, shared };
  }

  async connect(key: string): Promise<string> {
    return `Connected to ${await connectBackup(this.#options, key)}.`;
  }

  disconnect(): void {
    disconnectBackup(this.#o.paths);
  }

  /** Only one of these at a time. */
  async #do<T>(what: NonNullable<BackupInfo["doing"]>["what"], run: (progress: (part: number) => void) => Promise<T>): Promise<T> {
    if (this.#doing) throw new BackupError("one moment, something else is still being saved");
    this.#doing = { what, part: 0 };
    try {
      return await run((part) => (this.#doing = { what, part }));
    } finally {
      this.#doing = null;
    }
  }

  make(looks: Looks): Promise<string> {
    return this.#do("backup", async (progress) => {
      const { files } = await makeBackup({ ...this.#options, timeZone: this.#o.timeZone, looks, progress });
      return `Backed up: ${files} files, read back from GitHub and compared.`;
    });
  }

  readonly answers: { [K in keyof typeof asks]: (q: Asked[K]) => Promise<unknown> } = {
    open: async (q) => ({ backups: await listBackups(this.#options, openKeyFile(q.file, q.password)) }),
    check: async (q) => {
      checkKeyFile(this.#o.paths, q.file, q.password);
      return {};
    },
    keys: (q) => makeKeyFile(this.#options, q.password),
    restore: (q) =>
      this.#do("restore", async (progress) => {
        const keys = q.file === null ? undefined : openKeyFile(q.file, q.password);
        const { looks, skipped } = await this.#o.startOver(() => restore({ ...this.#options, name: q.name, keys, progress }));
        const said = ["Everything is back."];
        if (skipped.length) said.push(`${skipped.join(", ")} came from your terminal, and that one counts.`);
        if (!hasAccount(this.#o.paths, "anthropic")) said.push("Sign in to Anthropic to go on.");
        return { looks, said: said.join(" ") };
      }),
    fresh: (q) =>
      this.#do("fresh", async () => {
        await this.#o.reload(); // a session may have started a moment ago
        const blocked = this.#blocked();
        if (blocked) throw new BackupError(blocked);
        await this.#o.startOver(() => startFresh({ ...this.#options, keyFile: q.file, password: q.password }));
        return { said: "This is a new building. Your old one is in your backup." };
      }),
  };
}

/** Keys and passwords come in the body, never in an address. */
export async function answerBackup(b: Backups, what: string, body: string): Promise<unknown> {
  if (!Object.hasOwn(asks, what)) throw new Error("there is nothing here");
  const kind = what as keyof typeof asks;
  const q = asks[kind].safeParse(JSON.parse(body));
  if (!q.success) throw new Error("that is no key file of EverLoop");
  return (b.answers[kind] as (q: unknown) => Promise<unknown>)(q.data);
}
