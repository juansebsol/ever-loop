import { join } from "node:path";
import type { NextConfig } from "next";

export default {
  devIndicators: false,
  poweredByHeader: false,
  // The names of the menus come from EverLoop itself, one folder up.
  turbopack: { root: join(import.meta.dirname, "..") },
} satisfies NextConfig;
