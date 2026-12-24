import type { ComponentType } from "react";
import type { Vec } from "../kit.tsx";

/** A lamp outside, or the light that falls out of windows. */
export interface Lamp {
  at: Vec;
  strength: number;
  reach: number;
  /** Stands on the roof instead of the ground. */
  up?: true;
  color?: string;
}

/**
 * One look of the building. Every design has floors of the same size, so that a
 * room fits in. The underside of each part is at height 0.
 */
export interface Design {
  /** How far the roof goes up above the last floor, with everything on it. */
  high: number;
  lamps: Lamp[];
  /** One closed floor, counted from the ground up. Whoever works there has the light on. */
  Storey: ComponentType<{ i: number; lit: boolean }>;
  /** What an open floor stands on. Inside a closed one it cannot be seen. */
  Slab: ComponentType;
  /** The way in. It belongs to the ground floor, and goes away with it. */
  Door: ComponentType;
  /** `n` floors are below it. */
  Roof: ComponentType<{ n: number }>;
  /** The land around the house, and who walks there. */
  Plot: ComponentType;
  /** What is so high that it would hide an open floor. */
  Trees: ComponentType;
}
