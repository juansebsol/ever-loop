import { choosePlan, chooseFloors, disconnect, planTitle, readConnection, readPlan, saveKey, startSignIn, stepOf, type ColabOptions, type Step } from "../../colab/connection.ts";
import { colabPage } from "../../colab/google.ts";
import { allowance, cardsOf, runningNow, stopAll, tryOut } from "../../colab/machines.ts";
import { CARDS, COLAB_API, hoursOn, hoursText, KEY_PAGE, KEY_STEPS, PLANS, plansFor, TIER_TEXT, unitsText } from "../../colab/plans.ts";
import { ownKey } from "../../google.ts";
import { pathFromInput } from "../../builds.ts";
import { readLimits } from "../../building.ts";
import { allFloors } from "../../floors.ts";
import { readFileSync } from "node:fs";
import type { Entry } from "./app.ts";
import type { Asking } from "./floors.ts";
import { PLACES } from "./menu.ts";
import type { Detail } from "./view.ts";

/** What the menu for GPU time needs beside questions. */
export interface AskingGoogle extends Asking {
  colab: ColabOptions;
  askValid(title: string, hint: string, problem: (value: string) => string | null): Promise<string | null>;
  /** Show a page in the browser. */
  open(url: string): void;
  /** Say what is being done while it is. */
  send<T>(text: string, change: () => Promise<T>): Promise<T>;
  /** Wait for something the owner does elsewhere. False if they give up. */
  wait(title: string, again: { label: string; run(): void } | null, done: Promise<unknown>): Promise<boolean>;
}

const HEADLINES: Record<Exclude<Step, "ready">, string> = {
  key: "Step 1 of 4: a key from Google",
  "sign-in": "Step 2 of 4: sign in",
  colab: "Step 3 of 4: turn on Colab",
  plan: "Step 4 of 4: your plan",
};

export function gpuMenu(s: AskingGoogle): void {
  readConnection(s.paths); // says what is wrong with it before the menu opens
  s.enter(PLACES.gpu.label, () => entries(s), { detail: () => detail(s) });
}

function detail(s: AskingGoogle): Detail {
  const g = readConnection(s.paths);
  const step = stepOf(g);
  if (step === "ready") {
    const { used, limit, left } = allowance(s.paths, readLimits(s.paths).timeZone);
    const running = runningNow(s.paths);
    return {
      title: "Graphics cards from your Google plan",
      facts: `${planTitle(g)}, ${unitsText(g.units!)} units a month`,
      sections: [
        ["Used by the team", `about ${unitsText(used)} of ${unitsText(limit)} units this month. Colab shows the exact balance under Settings, Subscription.`],
        ["Left for it", cardsOf(g.cards).map((id) => `${hoursText(hoursOn(id, left))} on ${CARDS[id]!.title} (${CARDS[id]!.memoryGb} GB)`).join(", or ") || "Google offers no graphics cards right now"],
        ["Running now", running.map((m) => m.card).join(", ") || "nothing"],
      ],
    };
  }
  const text: Record<typeof step, Detail["sections"]> = {
    key: [
      ["What this is", "Google's AI plans and Colab plans include time on graphics cards. Your team can use yours. When it is used up, Google stops; it does not bill you."],
      ["On that page", KEY_STEPS.join(" ")],
    ],
    "sign-in": [["What happens", `${g.ended ? "Google has ended the last sign-in. " : ""}Choose the account that made the key. Google asks whether EverLoop may use Colab, and nothing else: not your mail, files or photos. Your password stays with Google. The key and the sign-in are kept on this computer, and in a vault of your own Anthropic account, because your team works there. The agents never see them.`]],
    colab: [["What to do", `Colab is still off for your key. Open the page, make sure it says ${COLAB_API}, and choose Enable.`]],
    plan: [["What Google says", g.tier === "free" ? "This account has no plan. If yours is on another Google account, start over with a key from that one: a key works only for the account that made it. If you do have a plan here, or bought units, choose it." : g.tier ? `Your plan is ${TIER_TEXT[g.tier]}. Google does not name the exact one, so please choose it.` : "Nothing about your plan, so please choose it."]],
  };
  return { title: "Graphics cards from your Google plan", facts: HEADLINES[step], sections: text[step] };
}

function entries(s: AskingGoogle): Entry[] {
  const g = readConnection(s.paths);
  const gone: Entry = { id: "gone", label: g.vault_id ? "Disconnect Google" : "Start over with another key", gap: true, run: () => leave(s) };
  switch (stepOf(g)) {
    case "key":
      return [
        { id: "page", label: "Open Google's page", run: () => s.open(KEY_PAGE) },
        { id: "file", label: "I have the file", run: () => takeKey(s) },
      ];
    case "sign-in":
      return [{ id: "sign-in", label: "Sign in to Google", run: () => signIn(s) }, gone];
    case "colab":
      return [
        { id: "page", label: "Open the page", run: () => s.open(colabPage(ownKey(g)!.project)) },
        { id: "on", label: "It is on now", run: () => s.send("Asking Google", () => readPlan(s.colab)).then(() => {}) },
        gone,
      ];
    case "plan":
      return [{ id: "plan", label: "Choose your plan", run: () => askPlan(s) }, gone];
    case "ready":
      return [
        { id: "plan", label: "Your plan, and how much the team may use", run: () => askPlan(s) },
        { id: "floors", label: "Which floors may use it", hint: g.floors.length ? `${g.floors.length} on` : "None", run: () => floors(s) },
        { id: "try", label: "Try it", run: () => tryIt(s) },
        ...(runningNow(s.paths).length ? [{ id: "stop", label: "Stop all machines", run: async () => s.done(`Stopped ${await s.send("Stopping them", () => stopAll(s.colab))}.`) }] : []),
        gone,
      ];
  }
}

async function takeKey(s: AskingGoogle): Promise<void> {
  const problem = (value: string) => {
    try {
      saveKey(s.paths, readFileSync(pathFromInput(value), "utf8"));
      return null;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code ? "there is no such file" : (e as Error).message;
    }
  };
  if ((await s.askValid("Where is the file from Google?", "Drag it from your downloads into this window.", problem)) !== null) await signIn(s);
}

async function signIn(s: AskingGoogle): Promise<void> {
  const way = await startSignIn(s.colab);
  s.open(way.url);
  if (await s.wait("Sign in on Google's page in your browser. This goes on by itself then.", { label: "Open the page again", run: () => s.open(way.url) }, way.done)) s.done("You are signed in to Google.");
  else way.cancel();
}

async function askPlan(s: AskingGoogle): Promise<void> {
  const g = readConnection(s.paths);
  const { likely, others } = plansFor(g.tier);
  const ids = [...likely, ...others];
  const at = await s.choose("Which plan do you have?", ids.map((id) => ({ label: PLANS[id].title, hint: PLANS[id].units ? `${unitsText(PLANS[id].units)} units a month` : "you say how many" })), g.plan ? ids.indexOf(g.plan) : 0);
  if (at === null) return;
  const plan = ids[at]!;
  const number = async (title: string, hint: string, max: number) => {
    const text = await s.askValid(title, hint, (v) => (Number(v) >= 1 && Number(v) <= max ? null : `a number between 1 and ${unitsText(max)}`));
    return text === null ? null : Number(text);
  };
  const units = PLANS[plan].units ?? (await number("How many units do you have a month?", "Colab shows it under Settings, Subscription.", 100_000));
  if (units === null) return;
  const parts = [1, 0.75, 0.5, 0.25].map((p) => Math.max(1, Math.round(units * p)));
  const hours = (n: number) => cardsOf(g.cards).slice(0, 2).map((id) => `${hoursText(hoursOn(id, n))} on ${CARDS[id]!.title}`).join(" or ");
  const part = await s.choose("How much of it may the team use in a month?", [...parts.map((n) => ({ label: `${unitsText(n)} units`, hint: hours(n) })), { label: "Another number" }], Math.max(0, parts.indexOf(g.limit ?? 0)));
  if (part === null) return;
  const limit = parts[part] ?? (await number("How many units?", `Between 1 and ${unitsText(units)}.`, units));
  if (limit === null) return;
  const first = stepOf(g) !== "ready";
  await s.send("Saving", () => choosePlan(s.colab, { plan, units, limit }));
  s.done(first ? "Connected. The team gets it in a free update, offered before the next session." : `Saved: ${unitsText(limit)} units a month.`);
}

function floors(s: AskingGoogle): void {
  s.enter("Which floors may use it", () => {
    const on = readConnection(s.paths).floors;
    return allFloors(s.paths).filter((f) => !f.closed).map((f) => ({
      id: f.id,
      label: f.name,
      hint: on.includes(f.id) ? "On" : "Off",
      about: "Whoever runs programs there can start a machine. The team gets the change in a free update.",
      run: () => void chooseFloors(s.paths, on.includes(f.id) ? on.filter((id) => id !== f.id) : [...on, f.id]),
    }));
  });
}

async function tryIt(s: AskingGoogle): Promise<void> {
  if (!(await s.confirm("Start a small machine at Google for about two minutes? It uses less than one unit of your plan.", "Yes, try it"))) return;
  const r = await s.send("Asking Google for a machine. That takes a minute or two", () => tryOut({ ...s.colab, sessions: s.sessions(), timeZone: readLimits(s.paths).timeZone }));
  s.done(`It works: ${r.card} with ${r.memoryGb} GB. The machine is stopped again.`);
}

async function leave(s: AskingGoogle): Promise<void> {
  const connected = Boolean(readConnection(s.paths).vault_id);
  if (connected && !(await s.confirm("Disconnect Google? The team can use no graphics cards then.", "Yes, disconnect it"))) return;
  await s.send("Disconnecting", () => disconnect(s.colab));
  s.done(connected ? "Disconnected. You can delete the key at Google too." : "The key is forgotten.");
}
