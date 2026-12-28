import { ACCOUNT_TEXT, ACCOUNTS, checkAccount, forgetKey, howConnected, isOwnKey, resultsRepository, signIn, useKey, type Account, type AccountCheck, type AccountOptions } from "../../accounts.ts";
import { describeApiError } from "../../anthropic/client.ts";
import { isReady } from "../../colab/connection.ts";
import type { Entry } from "./app.ts";
import { servicesOn } from "../../media/connection.ts";
import { gpuMenu, type AskingGoogle } from "./gpu.ts";
import { mediaMenu } from "./media.ts";
import { PLACES } from "./menu.ts";

/** What the menu for accounts needs beside questions. */
export interface AskingAccounts extends AskingGoogle {
  accounts(): AccountOptions;
  /** Ask for a key, until it works. It is not shown while it is typed. */
  askKey(title: string, hint: string, problem: (key: string) => Promise<string | null>): Promise<string | null>;
  /** Talk to Anthropic with another key or sign-in from now on. */
  renew(): void;
}

export function accountsMenu(s: AskingAccounts): void {
  s.enter(PLACES.login.label, () => [
    ...ACCOUNTS.map((of): Entry => ({ id: of, label: ACCOUNT_TEXT[of].title, hint: howConnected(s.paths, of) ?? "Connect", about: `${ACCOUNT_TEXT[of].for}.`, run: () => accountMenu(s, of) })),
    { id: "google", label: "Google", hint: isReady(s.paths) ? "Connected" : "Connect", about: `${PLACES.gpu.label}.`, run: () => gpuMenu(s) },
    { id: "ai-studio", label: "Google AI Studio", hint: servicesOn(s.paths).length ? "Connected" : "Connect", about: `${PLACES.media.label}.`, run: () => mediaMenu(s) },
  ]);
}

async function accountMenu(s: AskingAccounts, of: Account): Promise<void> {
  const text = ACCOUNT_TEXT[of];
  /** What there has to be before a key can be made. */
  const before = () => (of === "github" && !resultsRepository(s.paths) ? text.before : undefined);
  let check: AccountCheck = await s.send(`Asking ${text.title}`, () => checkAccount(s.accounts(), of));
  const changed = async (says: string) => {
    if (of === "anthropic") s.renew();
    check = await s.send(`Asking ${text.title}`, () => checkAccount(s.accounts(), of));
    s.done(says);
  };
  s.enter(
    text.title,
    () => [
      ...(of === "anthropic" ? [{ id: "sign-in", label: check.state === "none" ? "Sign in with your browser" : "Sign in again", about: "Opens Anthropic's page. No key is needed then.", run: () => browser(s, changed) }] : []),
      ...(before() ? [{ id: "before", label: before()!.label, about: before()!.about, run: () => s.open(before()!.page) }] : []),
      { id: "page", label: `Make a key at ${text.title}`, about: "Opens the page in your browser.", run: () => s.open(text.page) },
      { id: "key", label: isOwnKey(s.paths, of) ? "Enter another key" : "Enter a key", about: "It is tried first, and stays on this computer.", run: () => askKey(s, of, changed) },
      ...(isOwnKey(s.paths, of)
        ? [{ id: "forget", label: "Remove the key", about: "From this computer. To end it for good, delete it on their page too.", gap: true, run: async () => {
            if (!(await s.confirm(`Remove the key for ${text.title} from this computer?`, "Yes, remove it"))) return;
            forgetKey(s.paths, of);
            await changed("The key is removed from this computer.");
          } }]
        : []),
    ],
    { detail: () => ({ title: text.title, facts: `${text.for}.`, sections: [["Now", check.says], ["For a key", text.steps.join(" ")]] }) },
  );
}

async function askKey(s: AskingAccounts, of: Account, changed: (says: string) => Promise<void>): Promise<void> {
  let says = "";
  const problem = async (key: string) => {
    if (!key) return "paste the key first";
    try {
      says = await s.send("Trying the key", () => useKey(s.accounts(), of, key));
      return null;
    } catch (e) {
      return describeApiError(e);
    }
  };
  if ((await s.askKey(`Your key for ${ACCOUNT_TEXT[of].title}:`, "Paste it here. It is not shown.", problem)) !== null) await changed(says);
}

async function browser(s: AskingAccounts, changed: (says: string) => Promise<void>): Promise<void> {
  const stop = new AbortController();
  const through = signIn(s.paths, { signal: stop.signal, quiet: true });
  if (await s.wait("Sign in on Anthropic's page in your browser. This goes on by itself then.", null, through)) return changed("You are signed in to Anthropic.");
  through.catch(() => {}); // given up
  stop.abort();
}
