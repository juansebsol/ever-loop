/**
 * What Google's plans include, and how fast each card uses it up. Google counts
 * in "compute units": a machine costs some every hour it exists, whether it
 * works or not. Nothing here is about one person's plan, and the browser reads
 * this file too.
 */

export interface Plan {
  title: string;
  /** Units a month. Null: the owner says how many. */
  units: number | null;
  /** What to know when choosing it. */
  about?: string;
}

/** https://one.google.com/about/google-ai-plans and https://colab.research.google.com/signup, read in December 2026. */
export const PLANS = {
  "ai-plus": { title: "Google AI Plus", units: 50 },
  "ai-pro": { title: "Google AI Pro", units: 200 },
  "ai-ultra-5x": { title: "Google AI Ultra 5x", units: 1000 },
  "ai-ultra-20x": { title: "Google AI Ultra 20x", units: 2000 },
  "colab-pro": { title: "Colab Pro", units: 100 },
  "colab-pro-plus": { title: "Colab Pro+", units: 500 },
  other: { title: "Something else", units: null, about: "Such as units you bought once" },
} as const satisfies Record<string, Plan>;

export type PlanId = keyof typeof PLANS;
export const PLAN_IDS = Object.keys(PLANS) as PlanId[];

/** What Google says about an account. It names Colab's own plans only, also for people who have a Google AI plan. */
export type Tier = "free" | "pro" | "pro-plus";
export const TIER_TEXT: Record<Tier, string> = { free: "Free", pro: "Pro", "pro-plus": "Pro+" };

const LIKELY: Record<Tier, PlanId[]> = {
  free: [],
  pro: ["ai-pro", "ai-plus", "colab-pro"],
  "pro-plus": ["ai-ultra-5x", "ai-ultra-20x", "colab-pro-plus"],
};

/** The plans that fit what Google says come first, because it does not name the exact one. */
export function plansFor(tier: Tier | null | undefined): { likely: PlanId[]; others: PlanId[] } {
  const likely = tier ? LIKELY[tier] : [];
  return { likely, others: PLAN_IDS.filter((id) => !likely.includes(id)) };
}

/** Google makes a key there that works for the person who makes it, and for nobody else. */
/** What comes after the ? is chosen there already, as in the links Google itself gives out for its tools. */
export const KEY_PAGE = "https://console.cloud.google.com/auth/overview/personal?clientType=desktop&isAgent=true";
/** What to do on that page, with the words Google uses there. */
export const KEY_STEPS = [
  "Sign in with the account that has your plan.",
  'If it asks for a project, choose "Create a new project". Google names it "personal-mode-app".',
  'Check that "Desktop app" and "Use this client for an AI-powered agent" are chosen.',
  "Accept Google's terms and continue.",
  'Choose "Download JSON" before you leave.',
];
/** What is off for a new key until its owner turns it on. */
export const COLAB_API = "Google Colab API";

export interface Card {
  title: string;
  memoryGb: number;
  /** Units an hour. */
  rate: number;
}

/**
 * Rates as measured in December 2026, because Google publishes none:
 * https://colab.research.google.com shows the one of a running machine.
 */
export const CARDS: Record<string, Card> = {
  T4: { title: "T4", memoryGb: 16, rate: 1.15 },
  L4: { title: "L4", memoryGb: 24, rate: 1.94 },
  G4: { title: "RTX PRO 6000", memoryGb: 96, rate: 10.05 },
};

/** What a card without a known rate is counted as. Rather too much than too little. */
const UNKNOWN_RATE = 20;

export const rateOf = (card: string): number => (Object.hasOwn(CARDS, card) ? CARDS[card]!.rate : UNKNOWN_RATE);

/** How long some units last on a card. */
/** With less than this left, starting a machine is not worth it. */
export const LEAST_UNITS = 0.5;

export const hoursOn = (card: string, units: number): number => Math.max(0, units) / rateOf(card);

/** Hours for a sentence. Rounded down, so that it never promises more. */
export function hoursText(hours: number): string {
  if (hours >= 10) return `${Math.floor(hours).toLocaleString("en-US")} hours`;
  if (hours >= 1) return `${Math.floor(hours * 2) / 2} ${hours < 1.5 ? "hour" : "hours"}`;
  return `${Math.max(0, Math.floor(hours * 60))} minutes`;
}

/** Units as people read them: 0.4, 12, 138. */
export const unitsText = (units: number): string => (units > 0 && units < 10 ? String(Math.round(units * 10) / 10) : Math.round(units).toLocaleString("en-US"));
