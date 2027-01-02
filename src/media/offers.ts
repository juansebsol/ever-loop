/**
 * Services that make clips, pictures and music, what they offer and what it
 * costs. The browser reads this file too. To add another service, its offers
 * go here, how to reach it into `google.ts` beside this file, and how the team
 * calls it into `tools/media.py`.
 */

export const SERVICES = ["google"] as const;
export type Service = (typeof SERVICES)[number];

export interface ServiceText {
  title: string;
  /** What is entered in EverLoop comes from here. */
  keyPage: string;
  keyPageTitle: string;
  keySteps: string[];
  /** Where the owner sets the limit that really stops it. */
  capPage: string;
  /** Hosts the team has to reach. The key is given to no others. */
  hosts: string[];
  /** The name under which the sandbox knows the key. What is in it there is only a stand-in. */
  secret: string;
}

/** Read in December 2026 on https://ai.google.dev, which leads to aistudio.google.com/docs. */
export const SERVICE_TEXT: Record<Service, ServiceText> = {
  google: {
    title: "Google",
    keyPage: "https://aistudio.google.com/apikey",
    keyPageTitle: "Google AI Studio",
    keySteps: ["Sign in with the account that has your credits.", 'Choose "Create API key".', "Copy the key and paste it here."],
    capPage: "https://aistudio.google.com/spend",
    hosts: ["generativelanguage.googleapis.com"],
    secret: "EVERLOOP_GOOGLE_AI",
  },
};

/** What a key is called wherever a service asks for a name. */
export const KEY_NAME = "ever-loop";

export const KINDS = ["clips", "pictures", "music"] as const;
export type MediaKind = (typeof KINDS)[number];
export const KIND_TEXT: Record<MediaKind, { title: string; one: string; without: string }> = {
  clips: { title: "Clips", one: "a second", without: "Animates with code and uses free footage" },
  pictures: { title: "Pictures", one: "a picture", without: "Draws with code and uses free pictures" },
  music: { title: "Music", one: "a song", without: "Uses music that is free for commercial videos" },
};

/** What an agent makes clips, pictures and music with, on its own page. */
export const AI_MEDIA = "AI media";

export interface Offer {
  kind: MediaKind;
  service: Service;
  title: string;
  /** What sets it apart from others of the same model. */
  detail: string;
  /** What the service calls it. */
  model: string;
  size?: string;
  /** Dollars for a second of a clip, for a picture or for a song. */
  usd: number;
}

/**
 * https://aistudio.google.com/docs/pricing, read on 2026-12-28. A second of a
 * clip is 5,792 tokens at $12 for a million in 720p, and more in 1080p. What
 * the team writes and shows to the model is a fraction of a cent, and left out.
 */
export const OFFERS = {
  "omni-720p": { kind: "clips", service: "google", title: "Gemini Omni 1.2 Flash", detail: "720p", model: "gemini-omni-1.2-flash", size: "720p", usd: 0.0695 },
  "omni-1080p": { kind: "clips", service: "google", title: "Gemini Omni 1.2 Flash", detail: "1080p, sharper", model: "gemini-omni-1.2-flash", size: "1080p", usd: 0.104 },
  "banana-1k": { kind: "pictures", service: "google", title: "Nano Banana 3", detail: "1K, enough for a frame", model: "gemini-nano-banana-3", size: "1K", usd: 0.0336 },
  "banana-4k": { kind: "pictures", service: "google", title: "Nano Banana 3", detail: "4K, for websites, covers and print", model: "gemini-nano-banana-3", size: "4K", usd: 0.113 },
  "lyria-4": { kind: "music", service: "google", title: "Lyria 4", detail: "Up to 5 minutes", model: "lyria-4", usd: 0.1 },
} as const satisfies Record<string, Offer>;

export type OfferId = keyof typeof OFFERS;
export const OFFER_IDS = Object.keys(OFFERS) as OfferId[];
export const offerOf = (id: OfferId): Offer => OFFERS[id];
export const offersFor = (kind: MediaKind): OfferId[] => OFFER_IDS.filter((id) => OFFERS[id].kind === kind);

/** What somebody uses who just got the use of it. */
export const USUAL = { clips: "omni-720p", pictures: "banana-1k", music: "lyria-4" } as const satisfies Record<MediaKind, OfferId>;

/** The same for a team whose work has no clips in it, such as a game. */
export const STILLS = { pictures: USUAL.pictures, music: USUAL.music } as const;

/** Which offer somebody uses for what. Without one, they do that part without a service. */
export type MediaChoice = Partial<Record<MediaKind, OfferId>>;

/** How long a clip can be. */
export const CLIP_SECONDS = { least: 3, most: 15 };
/** By how many seconds a finished one can go on at a time, and how long it can get. */
export const GOES_ON = { least: 3, most: 10, together: 30 };
/** A picture to see whether it works: the cheapest there is. Nothing here is free, so only something paid shows that the credits work. */
export const TRY = { offer: "banana-1k", prompt: "A small paper boat on a puddle in a sunny street. Soft light, no people, no text." } as const;
export const TRY_USD = OFFERS[TRY.offer].usd;

/** `$0.07`. Prices below ten cents keep the digit that tells them apart. */
export const priceText = (usd: number): string => `$${usd.toFixed(2)}`;

/** How far an amount goes with what a team uses, such as "about 145 seconds of clips". */
export function reach(usd: number, offers: readonly OfferId[]): string {
  const kind = KINDS.find((k) => offers.some((o) => OFFERS[o].kind === k)) ?? "clips";
  const many = usd / OFFERS[offers.find((o) => OFFERS[o].kind === kind) ?? USUAL[kind]].usd;
  return `about ${many >= 20 ? Math.round(many / 5) * 5 : Math.floor(many)} ${{ clips: "seconds of clips", pictures: "pictures", music: "songs" }[kind]}`;
}

/** What the owner can choose for a month, and for one job. */
export const MONTHLY = [10, 25, 50, 100];
export const PER_JOB = [5, 10, 20];

export const onlyPictures = (offers: readonly OfferId[]): boolean => offers.length > 0 && offers.every((o) => OFFERS[o].kind === "pictures");

/** Pictures and music cost cents, also many of them. */
export const noClips = (offers: readonly OfferId[]): boolean => offers.length > 0 && offers.every((o) => OFFERS[o].kind !== "clips");

/** What the owner can choose for one job, and what is suggested. Pictures cost cents where clips cost dollars. */
export const forOneJob = (offers: readonly OfferId[]): { amounts: number[]; usual: number } => (onlyPictures(offers) ? { amounts: [1, 3, 5], usual: 3 } : noClips(offers) ? { amounts: [3, 5, 10], usual: 5 } : { amounts: PER_JOB, usual: 10 });

/** What a team makes with it, in words. */
export const madeText = (offers: readonly OfferId[]): string => (onlyPictures(offers) ? "pictures" : noClips(offers) ? "pictures and music" : "clips, pictures and music");
/** A new account cannot make more in a day: https://aistudio.google.com/docs/rate-limits */
export const CLIPS_A_DAY = 40;
