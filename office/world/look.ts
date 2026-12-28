import type { AgentColor, Kind, Role } from "../server/types.ts";

/** One color per role, everywhere: clothes, chairs, names. */
export const ROLE_COLORS: Record<Role, string> = {
  manager: "#b8465e",
  researcher: "#4c7cc4",
  designer: "#9068bb",
  developer: "#d58a3e",
  tester: "#559a72",
};

/** For agents the owner described. None of them can be taken for a role, or for the amber of work. */
export const OWN_COLORS: Record<AgentColor, string> = {
  teal: "#2b9698",
  pink: "#d27ba6",
  indigo: "#4b52a6",
  olive: "#8b9040",
  rust: "#a4522f",
  slate: "#6d7886",
};

export const colorOf = ({ role, color }: Pick<Kind, "role" | "color">): string => (role ? ROLE_COLORS[role] : OWN_COLORS[color ?? "slate"]);

export const HAIR = ["short", "bob", "bun", "curls", "swept", "long"] as const;

export interface Look {
  skin: string;
  hair: (typeof HAIR)[number];
  hairColor: string;
  trousers: string;
  shoes: string;
  glasses: boolean;
  /** A little taller or smaller than the others. */
  size: number;
}

const SKIN = ["#efc6a4", "#dba57b", "#bd8358", "#9a643f", "#70452c", "#e8b792"];
const HAIR_COLORS = ["#1f1917", "#46301f", "#7a4f2a", "#b98c4a", "#8a3f26", "#33313a", "#a7a29b"];
const TROUSERS = ["#2b3340", "#37343f", "#57504a", "#2f3b38", "#8b8478"];
const SHOES = ["#f1efea", "#26282d", "#a9764c"];

/** Everyone looks like themselves each time they come in: the look follows from the name. */
export function lookOf(name: string, role: Role | null): Look {
  let n = 7;
  for (const ch of name) n = (n * 33 + ch.charCodeAt(0)) >>> 0;
  const pick = <T>(list: readonly T[], shift: number): T => list[(n >>> shift) % list.length]!;
  return {
    skin: pick(SKIN, 1),
    hair: pick(HAIR, 4),
    hairColor: pick(HAIR_COLORS, 9),
    trousers: pick(TROUSERS, 13),
    shoes: pick(SHOES, 6),
    glasses: role === "researcher" || (n >>> 16) % 4 === 0,
    size: 0.96 + ((n >>> 11) % 9) / 100,
  };
}

type Named = { managerName: string } | null | undefined;

/** What to show for somebody. In the data the manager is always "Manager", but a floor can call them something else. */
export const calledOn = (floor: Named) => (name: string) => (name === "Manager" ? (floor?.managerName ?? name) : name);

/** Who said something, and to whom. */
export const fromTo = (f: { who: string; to?: string | null }, floor: Named) => [f.who, ...(f.to ? [f.to] : [])].map(calledOn(floor)).join(" to ");
