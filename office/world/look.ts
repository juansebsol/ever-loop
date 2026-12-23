import type { Role } from "../server/types.ts";

/** One color per role, everywhere: clothes, rugs, name tags. */
export const ROLE_COLORS: Record<Role, string> = {
  manager: "#d5405f",
  researcher: "#3c7be0",
  designer: "#a457c4",
  developer: "#ee8a1d",
  tester: "#4f9d3a",
};

export const HAIR = ["short", "bob", "bun", "curls", "cap", "long"] as const;

export interface Look {
  skin: string;
  hair: (typeof HAIR)[number];
  hairColor: string;
  trousers: string;
  glasses: boolean;
}

const SKIN = ["#f3cdaa", "#e2ad82", "#c68a5c", "#a36a42", "#7a4a2d", "#f0bf9a"];
const HAIR_COLORS = ["#2b211d", "#5a3a22", "#8d5a2b", "#d8a64a", "#b2492c", "#3d3a40"];
const TROUSERS = ["#31475a", "#3f3b52", "#5b5348", "#2f4d48"];

/** Everyone looks like themselves each time they come in: the look follows from the name. */
export function lookOf(name: string, role: Role): Look {
  let n = 7;
  for (const ch of name) n = (n * 33 + ch.charCodeAt(0)) >>> 0;
  const pick = <T>(list: readonly T[], shift: number): T => list[(n >>> shift) % list.length]!;
  return { skin: pick(SKIN, 1), hair: pick(HAIR, 4), hairColor: pick(HAIR_COLORS, 9), trousers: pick(TROUSERS, 13), glasses: role === "researcher" || (n >>> 16) % 4 === 0 };
}
