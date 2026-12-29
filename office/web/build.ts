import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Plugin } from "esbuild";
import { aboutPage, privacyPage } from "./papers.ts";

/**
 * Build the office as a website, in `office/out`: the same page, and beside it
 * EverLoop itself, which runs in the browser instead of in Node.
 *
 *   npm --prefix office run web
 *   npm --prefix office run web:start    (tries it on this computer)
 */

const WEB = import.meta.dirname;
const OFFICE = dirname(WEB);
const ROOT = dirname(OFFICE);
const OUT = join(OFFICE, "out");
/** For tests: a file that takes the place of `browser.ts`, with a pretend account. */
const pretend = process.env.EVERLOOP_PRETEND;

// The page, exactly as on a computer.
if (!process.argv.includes("--keep-page")) {
  rmSync(OUT, { recursive: true, force: true });
  execFileSync(process.execPath, [join(OFFICE, "node_modules/next/dist/bin/next"), "build"], { cwd: OFFICE, stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_EVERLOOP_WEB: "1" } });
}
// Only this comes before everything else in it.
const index = join(OUT, "index.html");
const page = readFileSync(index, "utf8");
const start = '<head><script src="/boot.js"></script>';
if (!page.includes(start)) writeFileSync(index, page.replace("<head>", start));

/** What Node offers comes from `node/`. */
const HERE: Record<string, string> = { fs: "fs", "fs/promises": "fs", path: "path", crypto: "crypto", stream: "stream", "stream/promises": "stream", http: "http", child_process: "child_process", os: "small", url: "small", util: "small", "timers/promises": "small", readline: "small", "readline/promises": "small" };
const node: Plugin = {
  name: "node",
  setup(b) {
    b.onResolve({ filter: /^(node:.+|fs|path|crypto)$/ }, ({ path, importer }) => {
      const name = HERE[path.replace("node:", "")];
      if (!name) return { errors: [{ text: `${path} is not there in a browser (${importer})` }] };
      return { path: join(WEB, "node", `${name}.ts`) };
    });
    b.onResolve({ filter: /^sherpa-onnx-node$/ }, () => ({ path: join(WEB, "node/sherpa.ts") }));
    if (pretend) b.onResolve({ filter: /^\.\/browser\.ts$/ }, () => ({ path: pretend }));
  },
};

const BUILT = String(Date.now());
await build({
  entryPoints: { office: join(WEB, "worker.ts"), boot: join(WEB, "boot.ts"), sw: join(WEB, "sw.ts"), voices: join(WEB, "voices.ts") },
  outdir: OUT,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome120", "firefox121", "safari17.4"],
  minify: !pretend,
  keepNames: true, // some errors are told apart by their name
  legalComments: "linked",
  define: { BUILT, "import.meta.main": "false", global: "globalThis", __dirname: '"/"', "import.meta.dirname": '"/ever-loop/src"', "import.meta.url": '"file:///ever-loop/src/index.ts"' },
  conditions: ["onnxruntime-web-use-extern-wasm"],
  plugins: [node],
  absWorkingDir: OFFICE,
  nodePaths: [join(OFFICE, "node_modules"), join(ROOT, "node_modules")],
  logLevel: "warning",
});
// The engine of the free voices. It is loaded only when somebody uses them.
for (const [from, to] of [["mjs", "js"], ["wasm", "wasm"]]) cpSync(join(OFFICE, `node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.${from}`), join(OUT, `ort.${to}`));

// What Google wants to read before it lets the website sign people in.
writeFileSync(join(OUT, "about.html"), aboutPage());
writeFileSync(join(OUT, "privacy.html"), privacyPage(readFileSync(join(ROOT, "PRIVACY.md"), "utf8")));
cpSync(join(WEB, "about.jpg"), join(OUT, "about.jpg"));
cpSync(join(ROOT, "docs/images/everloop-logo.svg"), join(OUT, "everloop-logo.svg"));
cpSync(join(OFFICE, "node_modules/@fontsource-variable/mona-sans/files/mona-sans-latin-wdth-normal.woff2"), join(OUT, "mona-sans.woff2"));

// What the office reads from the repository, in one file.
const SKIP = /^(\.venv|__pycache__|\.pytest_cache|\.DS_Store|node_modules|.*\.pyc)$/;
const files: Array<[string, Buffer]> = [];
const take = (path: string) => {
  if (SKIP.test(basename(path)) || !existsSync(join(ROOT, path))) return;
  const all = readdirSync(ROOT.concat("/", dirname(path)), { withFileTypes: true }).find((d) => d.name === basename(path))!;
  if (!all.isDirectory()) return void files.push([path, readFileSync(join(ROOT, path))]);
  for (const name of readdirSync(join(ROOT, path)).sort()) take(`${path}/${name}`);
};
for (const path of ["package.json", "configs", "defaults", "examples", "prompts", "research", "schemas", "skills", "tools"]) take(path);
const list = Buffer.from(JSON.stringify(files.map(([path, data]) => [path, data.length])));
const length = Buffer.alloc(4);
length.writeUInt32LE(list.length);
writeFileSync(join(OUT, "office.bin"), gzipSync(Buffer.concat([length, list, ...files.map(([, data]) => data)]), { level: 9 }));
console.log(`The website is in ${OUT}: ${files.length} files come with it.`);
