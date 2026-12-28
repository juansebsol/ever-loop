import { returnTo } from "../../src/site.ts";

/**
 * The address of the website, where EverLoop runs in the visitor's browser
 * (`../web`). Null in the office on a computer. The few places that differ ask here.
 */
export const SITE = process.env.NEXT_PUBLIC_EVERLOOP_WEB ? location.origin : null;

export const RETURN_TO = returnTo(SITE ?? "");
