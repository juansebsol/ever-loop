import { localDate } from "../../src/budget/dates.ts";
import type { ResultHint, ResultInfo } from "../server/types.ts";
import { whenText } from "./when.ts";

/** What a job made, in words. */

const SEE: Record<NonNullable<ResultHint["kind"]>, [one: string, several: string]> = {
  website: ["See the website", "See the website"],
  tool: ["See what was built", "See what was built"],
  design: ["See the design", "See the designs"],
  scripts: ["Read the script", "Read the scripts"],
  video: ["Watch the video", "Watch the videos"],
  report: ["Read the report", "Read the report"],
  text: ["Read the text", "Read the text"],
  pictures: ["See the pictures", "See the pictures"],
  files: ["See the files", "See the files"],
  game: ["Play the game", "Play the game"],
};

/** The button that leads to it. */
export const seeText = ({ kind, many, early, pick }: Pick<ResultHint, "kind" | "many" | "early" | "pick">): string => (early ? "See what is done" : pick ? "Pick a design" : kind ? SEE[kind][many ? 1 : 0] : "Read the brief");

const usd = (n: number) => `$${n.toFixed(2)}`;
const short = (n: number) => (Number.isInteger(n) ? `$${n}` : usd(n));

/** How it ended: "Finished at 4:12 PM for $31.40", "Stopped at 3:31 PM, at the $20 you allowed". */
export function endedText({ early, endedAt, costUsd, capUsd, mediaUsd, kind }: Pick<ResultInfo, "early" | "endedAt" | "costUsd" | "capUsd" | "mediaUsd" | "kind">, timeZone: string, now = Date.now()): string {
  const today = endedAt !== null && localDate(endedAt, timeZone) === localDate(new Date(now), timeZone);
  const when = endedAt === null ? "" : ` ${whenText(endedAt, timeZone, now).replace(today ? /^today / : "", "")}`;
  const besides = mediaUsd > 0 ? `, and ${usd(mediaUsd)} for ${kind === "video" ? "clips" : "AI media"}` : "";
  const cost = costUsd === null ? "" : usd(costUsd);
  switch (early) {
    case null:
      return `Finished${when}${cost && ` for ${cost}`}${besides}`;
    case "cap":
      return `Stopped${when}, at the ${capUsd === null ? "limit" : short(capUsd)} you allowed`;
    case "owner":
      return `Stopped${when} by you${cost && `, after ${cost}`}`;
    case "platform":
      return `Stopped${when} by a problem at Anthropic${cost && `, after ${cost}`}`;
  }
}
