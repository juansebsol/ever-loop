#!/usr/bin/env node
// Launcher: prefer the compiled build, fall back to running the TypeScript
// sources directly (Node >= 24 strips types natively).
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const built = join(root, "dist", "cli", "main.js");
const entry = existsSync(built) ? built : join(root, "src", "cli", "main.ts");
const { runCli } = await import(pathToFileURL(entry).href);
runCli();
