import type { Group } from "three";
import type { Kind } from "../../server/types.ts";
import type { Look } from "../../world/look.ts";

/** Without a role and a color it is somebody who is not on the team. */
export type Who = Pick<Kind, "role" | "color">;

/** What can be seen in a face. */
export interface Mood {
  talks: boolean;
  works: boolean;
}

/** A person: the joints they move at, equal in every style. 0 hangs down, negative angles point forward. */
export interface Figure {
  root: Group;
  /** Goes up and down, and rocks. Its middle is the hip. */
  body: Group;
  torso: Group;
  head: Group;
  arms: [Group, Group];
  elbows: [Group, Group];
  legs: [Group, Group];
  knees: [Group, Group];
  mug: Group;
  paddle: Group;
  phone: Group;
  /** In front of the chest, held with both hands. */
  book: Group;
  /** The page of it that is turned. */
  page: Group;
  console: Group;
  /** Moves the face. `t` in seconds. */
  face(t: number, mood: Mood): void;
  /** Frees the memory of the graphics chip. */
  letGo(): void;
}

/** One way to draw everybody. They all move alike, whatever their size. */
export interface Style {
  /** How high the hip is when they stand, and how much higher than others they sit. */
  hip: number;
  sit: number;
  /** Short legs, which do not reach the floor from a chair. */
  dangles?: true;
  /** How much they rock from side to side when they walk. */
  rocks: number;
  /** The angles of arm and elbow that bring a paddle to a ball above the edge of the table, and how far the arm is from the body then, if that is not as always. */
  hits: [arm: number, elbow: number, spread?: number];
  /** The heights of the eyes and of the top, with the hair. */
  eyes: number;
  tall: number;
  /** How many meters of them a portrait shows. */
  portrait: number;
  build(look: Look, who: Who): Figure;
}
