import { join } from "node:path";
import type { NextConfig } from "next";

export default {
  devIndicators: false,
  poweredByHeader: false,
  // As a website, the page is a few files, and the rest runs in the browser (`web/build.ts`).
  ...(process.env.NEXT_PUBLIC_EVERLOOP_WEB ? { output: "export" } : {}),
  // The names of the menus come from EverLoop itself, one folder up.
  turbopack: { root: join(import.meta.dirname, "..") },
} satisfies NextConfig;
