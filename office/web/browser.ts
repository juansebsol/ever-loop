import type { Paths } from "../../src/paths.ts";
import type { Office, OfficeOptions } from "../server/office.ts";

/** What a test puts in the place of the real services. Empty in the app (see `build.ts`). */
export const browser: { pretend?: boolean; office?(p: Paths): Partial<OfficeOptions>; ready?(p: Paths, office: Office): Promise<void> } = {};
