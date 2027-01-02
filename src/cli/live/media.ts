import { runsPrograms } from "../../anthropic/resources.ts";
import { describeApiError } from "../../anthropic/client.ts";
import { readLimits } from "../../building.ts";
import { CONNECTIONS } from "../../connections.ts";
import { changeAgent, readFloor } from "../../floors.ts";
import { connectMedia, connectVoices, disconnectMedia, disconnectVoices, limitMedia, listVoices, mediaStep, readMedia, servicesOn, useMediaKey, usualSpeaks, voicesOn, type MediaStep } from "../../media/connection.ts";
import { AI_MEDIA, CLIPS_A_DAY, forOneJob, KIND_TEXT, KINDS, madeText, MONTHLY, offerOf, offersFor, priceText, reach, SERVICE_TEXT, TRY_USD, type MediaChoice, type MediaKind } from "../../media/offers.ts";
import { chooseMediaPeople, mediaPeople } from "../../media/people.ts";
import { firstMediaPeople, mediaFor } from "../../people.ts";
import { mediaUse, tryMedia } from "../../media/use.ts";
import { ELEVENLABS, LETTERS_PER_START, sameVoice, SPEECH, type Speaks, type Voice } from "../../media/voices.ts";
import type { AskingAccounts } from "./accounts.ts";
import type { Entry } from "./app.ts";
import type { Asking } from "./floors.ts";
import { PLACES } from "./menu.ts";
import type { Detail } from "./view.ts";

/** The service that makes clips, pictures and music, and who on the team uses it. */

const { title: GOOGLE, keyPage, keyPageTitle, keySteps, capPage } = SERVICE_TEXT.google;
const LATER = "It counts from the next job on.";

export function mediaMenu(s: AskingAccounts): void {
  readMedia(s.paths); // says what is wrong with it before the menu opens
  s.enter(PLACES.media.label, () => entries(s), { detail: () => detail(s) });
}

const timeZone = (s: Asking) => readLimits(s.paths).timeZone;
const step = (s: Asking): MediaStep => mediaStep(readMedia(s.paths));

function detail(s: Asking): Detail {
  const title = GOOGLE;
  const at = step(s);
  if (at === "ready") {
    const { used, reserved, limit, byKind, letters } = mediaUse(s.paths, s.sessions(), timeZone(s));
    return {
      title,
      facts: `${CONNECTIONS["ai-studio"].for}.`,
      sections: [
        ["Used by the team", `${priceText(used)} of ${priceText(limit)} this month${reserved ? `. Sessions may still use ${priceText(reserved)}` : ""}`],
        ["For", [...KINDS.map((k) => `${KIND_TEXT[k].title.toLowerCase()} ${priceText(byKind[k].usd)}`), `voices ${priceText(byKind.voice.usd)}`].join(", ")],
        ...(voicesOn(s.paths).includes("elevenlabs") ? [[`At ${ELEVENLABS.title}`, `Narrators have read ${letters.toLocaleString("en-US")} letters this month, at most ${LETTERS_PER_START.toLocaleString("en-US")} each time a team starts. What really stops it is the limit of your key there.`] as [string, string]] : []),
        ["Good to know", `EverLoop counts this itself; ${GOOGLE} tells no app how many credits are left. What really stops it is the monthly spend cap you set there. A new account may make ${CLIPS_A_DAY} clips a day.`],
      ],
    };
  }
  const text: Record<typeof at, Detail["sections"]> = {
    key: [
      ["What this is", `${GOOGLE} can make clips, pictures and music for your team, from your credits there. Each agent that uses it can have another model.`],
      ["On that page", keySteps.join(" ")],
      ["The key", "It is kept on this computer and in a vault of your own Anthropic account. The agents never see it."],
    ],
    limit: [["What to do", "Choose the most for a month. EverLoop counts and stops there."]],
    people: [["What is left", "The key goes into a vault of your Anthropic account, and the team can use it."]],
  };
  return { title, facts: `Step ${{ key: 1, limit: 2, people: 3 }[at]} of 3`, sections: text[at] };
}

function entries(s: AskingAccounts): Entry[] {
  const at = step(s);
  const page: Entry = { id: "page", label: `Open ${keyPageTitle}`, run: () => s.open(keyPage) };
  if (at === "key") return [page, { id: "key", label: "Enter the key", run: () => askKey(s) }];
  const gone: Entry = { id: "gone", label: at === "ready" ? "Disconnect" : "Start over with another key", gap: true, run: () => leave(s) };
  if (at !== "ready") return [{ id: "limit", label: at === "limit" ? "Choose the most for a month" : "Connect", run: () => (at === "limit" ? askLimit(s) : finish(s)) }, gone];
  const on = mediaPeople(s.paths).filter((x) => x.on);
  return [
    { id: "limit", label: "At most in a month", hint: priceText(readMedia(s.paths).google!.limit!), run: () => askLimit(s) },
    { id: "people", label: "Who uses it", hint: on.map((x) => x.name).join(", ") || "Nobody", run: () => people(s) },
    { id: "voices", label: "Voices for a narrator", hint: voicesOn(s.paths).map((v) => SPEECH[v].title).join(" and "), run: () => voices(s) },
    { id: "try", label: "Try whether it works", hint: priceText(TRY_USD), run: () => tryIt(s) },
    { id: "cap", label: `Open the spending page of ${GOOGLE}`, gap: true, run: () => s.open(capPage) },
    { id: "key", label: "Use another key", run: () => askKey(s) },
    gone,
  ];
}

async function askKey(s: AskingAccounts): Promise<void> {
  const problem = async (key: string) => {
    if (!key) return "paste the key first";
    try {
      await s.send("Trying the key", () => useMediaKey(s.colab, key));
      return null;
    } catch (e) {
      return describeApiError(e);
    }
  };
  if ((await s.askKey(`Your key from ${keyPageTitle}:`, "Paste it here. It is not shown.", problem)) === null) return;
  if (step(s) === "limit") return askLimit(s);
  s.done("The new key works, and is used from now on.");
}

async function askLimit(s: AskingAccounts): Promise<void> {
  const now = readMedia(s.paths).google?.limit;
  const usd = await s.askUsd("How much at most in a month, for clips, pictures and music?", { suggested: now ?? 25, max: 10_000, amounts: MONTHLY });
  if (usd === null) return;
  if (now && usd > now && !(await s.confirm(`Allow up to ${priceText(usd)} a month at ${GOOGLE}, instead of ${priceText(now)}?`, "Yes, allow it"))) return;
  limitMedia(s.paths, usd);
  const there = await s.choose(`EverLoop counts, but the real lock is at ${GOOGLE}: under "Monthly spend cap", choose "Edit spend cap" and enter ${priceText(usd)} too. ${GOOGLE} can notice it up to 10 minutes late, so leave auto-reload off.`, [{ label: "Open that page" }, { label: "I have set it" }]);
  if (there === 0) s.open(capPage);
  if (step(s) !== "ready") return finish(s);
  s.done(`Saved: ${priceText(usd)} a month.`);
}

async function finish(s: AskingAccounts): Promise<void> {
  await s.send("Connecting", () => connectMedia(s.colab));
  const all = mediaPeople(s.paths);
  chooseMediaPeople(s.paths, firstMediaPeople(all));
  const on = mediaPeople(s.paths).filter((x) => x.on).map((x) => x.name);
  s.done(on.length ? `Connected. ${on.join(", ")} can use it. ${LATER}` : "Connected. Now choose who uses it.");
}

function people(s: Asking): void {
  s.enter("Who uses it", () => {
    const all = mediaPeople(s.paths);
    return all.map((x) => ({
      id: `${x.floor}/${x.agent}`,
      label: x.name,
      hint: `${x.on ? "On" : "Off"}, ${x.floorName}`,
      about: "Only agents that run programs can use it. Which models somebody uses is on their own page.",
      run: () => chooseMediaPeople(s.paths, all.filter((y) => (y === x ? !y.on : y.on))),
    }));
  });
}

/** Google's voices are always there. Those of ElevenLabs need a key of their own. */
async function voices(s: AskingAccounts): Promise<void> {
  if (voicesOn(s.paths).includes("elevenlabs")) {
    if (!(await s.confirm(`Your team can use the voices of ${ELEVENLABS.title} and Google. Take those of ${ELEVENLABS.title} away?`, "Yes, disconnect it"))) return;
    await s.send("Disconnecting", () => disconnectVoices(s.colab));
    return s.done(`The key is forgotten here and at Anthropic. You can delete it at ${ELEVENLABS.title} too.`);
  }
  const at = await s.choose(`Google's voices are ready. Those of your ${ELEVENLABS.title} account can be there too. Its free plan does not allow commercial videos.`, [{ label: `Open ${ELEVENLABS.title}`, hint: "To make a key" }, { label: "Enter the key" }]);
  if (at === null) return;
  if (at === 0) return s.open(ELEVENLABS.keyPage);
  const problem = async (key: string) => {
    if (!key) return "paste the key first";
    try {
      await s.send("Trying the key", () => connectVoices(s.colab, key));
      return null;
    } catch (e) {
      return describeApiError(e);
    }
  };
  if ((await s.askKey(`Your key from ${ELEVENLABS.title}:`, `${ELEVENLABS.keySteps.slice(0, 2).join(" ")} It goes into a vault of your Anthropic account, where no agent sees it.`, problem)) === null) return;
  s.done("Connected. You choose a voice for each video.");
}

/** Who speaks in the videos of a job. Null: cancelled. */
export async function askSpeaks(s: Asking & { colab: AskingAccounts["colab"] }, now: Speaks | undefined): Promise<Speaks | null> {
  const usual = now ?? usualSpeaks(s.paths);
  const narrator = typeof usual === "object" ? usual : null;
  const at = await s.choose(
    "Who speaks in the video?",
    [...(narrator ? [{ label: `A narrator: ${narrator.name}`, hint: `Reads the script over the video. ${SPEECH[narrator.service].title}` }] : []), { label: narrator ? "A narrator with another voice" : "A narrator", hint: "You choose the voice" }, { label: "The clips themselves", hint: "Speech and sounds that come with them. No narrator" }],
    usual === "clips" ? 1 : 0,
  );
  if (at === null) return null;
  const what = at + (narrator ? 0 : 1);
  if (what === 0) return narrator;
  if (what === 2) return "clips";
  const { voices: list, problem } = await listVoices(s.colab);
  const picked = await s.choose(`Which voice?${problem ? ` Only those of Google: ${problem}.` : ""}`, list.map((v) => ({ label: v.name, hint: `${v.about}${v.about ? ", " : ""}${SPEECH[v.service].title}` })), Math.max(0, list.findIndex((v) => narrator && sameVoice(v, narrator))));
  if (picked === null) return null;
  const { service, id, name } = list[picked]!;
  return { service, id, name };
}

async function tryIt(s: AskingAccounts): Promise<void> {
  if (!(await s.confirm(`Let ${GOOGLE} make a small picture? It costs about ${priceText(TRY_USD)}.`, "Yes, try it"))) return;
  const file = await s.send("Making the picture. That takes up to a minute", () => tryMedia({ ...s.colab, sessions: s.sessions(), timeZone: timeZone(s) }));
  s.open(file);
  s.done(`It works. The picture is in ${file}`);
}

async function leave(s: AskingAccounts): Promise<void> {
  if (step(s) === "ready" && !(await s.confirm(`Disconnect ${GOOGLE}? The team can make no clips, pictures and music with it then.`, "Yes, disconnect it"))) return;
  await s.send("Disconnecting", () => disconnectMedia(s.colab));
  s.done(`The key is forgotten here and at Anthropic. You can delete it at ${GOOGLE} too.`);
}

/** The line on the page of an agent, if it can use a service at all. */
export function personMedia(s: Asking, floorId: string, id: string): Entry[] {
  const now = () => readFloor(s.paths, floorId);
  const { work, agents } = now();
  if (work === "research" || !agents[id] || !runsPrograms(agents[id]) || !servicesOn(s.paths).length) return [];
  const choice = () => mediaFor(now().agents[id]!, now().work);
  const uses = (k: MediaKind) => {
    const offer = now().agents[id] && choice()?.[k];
    return offer ? `${offerOf(offer).title}, ${priceText(offerOf(offer).usd)} ${KIND_TEXT[k].one}` : "Nothing";
  };
  const choose = async (k: MediaKind) => {
    const offers = offersFor(k);
    const media = choice() ?? {};
    const at = await s.choose(`${KIND_TEXT[k].title}: what should it use?`, [...offers.map((o) => ({ label: `${offerOf(o).title}, ${offerOf(o).detail}`, hint: `${priceText(offerOf(o).usd)} ${KIND_TEXT[k].one}, ${SERVICE_TEXT[offerOf(o).service].title}` })), { label: "Nothing", hint: KIND_TEXT[k].without }], media[k] ? offers.indexOf(media[k]) : offers.length);
    if (at === null) return;
    changeAgent(s.paths, floorId, id, { media: { ...media, [k]: offers[at] } });
    s.done(`Saved. ${LATER}`);
  };
  return [
    {
      id: "media",
      label: AI_MEDIA,
      about: "What it makes clips, pictures and music with.",
      hint: Object.values(choice() ?? {}).some(Boolean) ? GOOGLE : "Off",
      run: () => s.enter(AI_MEDIA, () => KINDS.map((k) => ({ id: k, label: KIND_TEXT[k].title, hint: uses(k), run: () => choose(k) }))),
    },
  ];
}

/** Asked beside the cap of a session. `suggested`: "needed" where the work begins with pictures. Null: cancelled. */
export async function askMediaUsd(s: Asking, left: number, suggested: "usual" | "needed" | number, offers: Parameters<typeof reach>[1], narrator: Voice | null): Promise<number | null> {
  const { amounts: all, usual } = forOneJob(offers);
  const amounts = all.filter((a) => a <= left);
  const what = madeText(offers);
  const none = suggested === "needed" ? [] : [{ label: "Nothing", hint: narrator?.service === "google" ? "It works without them, and without the narrator" : "It works without them" }];
  const at = await s.choose(`And how much for ${what}, from your credits at ${GOOGLE}? Left this month: ${priceText(left)}`, [...none, ...amounts.map((a) => ({ label: `$${a}`, hint: reach(a, offers) })), ...(left >= 1 ? [{ label: "Another amount" }] : [])], amounts.findLastIndex((a) => a <= (typeof suggested === "number" ? suggested : usual)) + none.length);
  if (at === null || at < none.length) return at;
  return amounts[at - none.length] ?? s.askUsd(`How much for ${what}?`, { suggested: Math.floor(Math.min(left, usual)), max: Math.floor(left), amounts: [] });
}
