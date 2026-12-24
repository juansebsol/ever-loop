import type { StyleId } from "../../world/designs.ts";
import { clankers } from "./clankers.ts";
import { film } from "./film.ts";
import { oversized } from "./oversized.ts";
import type { Style } from "./style.ts";
import { toys } from "./toys.ts";
import { wooden } from "./wooden.ts";

export const PEOPLE: Record<StyleId, Style> = { film, toys, oversized, wooden, clankers };
