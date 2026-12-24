import type { DesignId } from "../../world/designs.ts";
import { brick } from "./brick.tsx";
import { bronze } from "./bronze.tsx";
import type { Design } from "./design.ts";
import { stone } from "./stone.tsx";
import { timber } from "./timber.tsx";

export const LOOKS: Record<DesignId, Design> = { brick, timber, bronze, stone };
