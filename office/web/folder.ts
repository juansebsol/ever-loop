import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, join } from "node:path";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { zip, type Packed } from "./pack.ts";
import { ROOT } from "./node/globals.ts";

/**
 * On a computer, the office opens a folder in the file manager and a text in
 * the editor. In a browser it opens a tab with this page instead.
 */

const BUILDING = `${ROOT}/building`;
const STATE = `${ROOT}/.everloop`;

const below = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** What is kept in the browser: the owner's own. The rest comes with the app. */
export const isOurs = (path: string): boolean => below(path, BUILDING) || below(path, STATE) || path.startsWith(`${ROOT}/.env`);

/** What can be looked at: the building, and what the teams made. Never a key. */
const OUTPUTS = new RegExp(`^${STATE}/topics/[^/]+/sessions/[^/]+/outputs(/|$)`);
const canSee = (path: string) => below(path, BUILDING) || OUTPUTS.test(path);
/** What the owner may change here: their rules and their files for a job. */
const canChange = (path: string) => below(path, `${BUILDING}/rules`) || /^\/builds\/[^/]+\/files(\/|$)/.test(path.slice(BUILDING.length));

const TEXT = /\.(md|txt|csv|json|ya?ml|html?|css|[cm]?[jt]sx?|py|rs|sh|sql|toml|svg|xml|log)$/i;
/** Shown as they are. Everything else is only for download: a page that somebody made must not run at this address. */
const SHOWN: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", mov: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav" };
const typeOf = (path: string) => SHOWN[path.split(".").at(-1)!.toLowerCase()];

const html = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const at = (path: string) => `/files${path.split("/").map(encodeURIComponent).join("/")}`;
const size = (bytes: number) => (bytes < 1000 ? `${bytes} bytes` : bytes < 1e6 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

const STYLE = `:root{color-scheme:light dark;--ink:light-dark(#191e26,#eceff5);--dim:light-dark(#5b6472,#9aa4b5);--line:light-dark(#c9d1d6,#2a3342);--card:light-dark(#f7f9fa,#1b2331)}
*{box-sizing:border-box}body{margin:0;padding:40px 24px 64px;font:16px/1.5 system-ui,sans-serif;background:light-dark(#dde3e6,#141a25);color:var(--ink)}
main{max-width:860px;margin:auto}h1{margin:0;font-size:26px;line-height:1.25;letter-spacing:-.02em;overflow-wrap:anywhere}.where{margin:4px 0 22px;color:var(--dim);font-size:14px;overflow-wrap:anywhere}
.bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 18px}button,.button{font:inherit;font-weight:560;padding:9px 16px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:inherit;cursor:pointer;text-decoration:none}
button.main{background:var(--ink);color:light-dark(#fff,#141a25);border-color:transparent}button:disabled{opacity:.5;cursor:default}:focus-visible{outline:2px solid #3b7de0;outline-offset:2px}
ul{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:14px;background:var(--card);overflow:hidden}li{display:flex;gap:14px;align-items:center;padding:11px 16px}li+li{border-top:1px solid var(--line)}li a:first-child{flex:1;color:inherit;overflow-wrap:anywhere}li span{color:var(--dim);font-size:14px;white-space:nowrap}li button{padding:4px 10px;font-size:14px}
.empty{padding:36px 16px;text-align:center;color:var(--dim)}textarea{width:100%;min-height:70vh;padding:18px;border:1px solid var(--line);border-radius:14px;background:var(--card);color:inherit;font:14.5px/1.6 ui-monospace,Menlo,Consolas,monospace;resize:vertical}
img,video{display:block;max-width:100%;border-radius:14px}[role=status]{color:var(--dim);font-size:14px}body[data-over] ul,body[data-over] .empty{outline:3px solid #3b7de0;outline-offset:3px}`;

/** Runs in the page. `boot.js` before it is what makes `fetch` reach the office. */
const SCRIPT = `const say=t=>document.querySelector("[role=status]").textContent=t,own={"X-EverLoop":"office"},text=document.querySelector("textarea");
const send=async(to,body)=>{const r=await fetch(to,{method:"POST",headers:own,body});if(!r.ok)throw Error((await r.json()).error)};
if(text){let was=text.value;const b=document.querySelector("#save"),mark=()=>{b.disabled=text.value===was};
const save=async()=>{const now=text.value;b.disabled=true;try{await send(location.pathname,new Blob([now]));was=now;say("Saved")}catch(e){say(e.message)}mark()};
b.onclick=save;text.oninput=()=>{mark();say("")};addEventListener("keydown",e=>{if((e.metaKey||e.ctrlKey)&&e.key==="s"){e.preventDefault();if(!b.disabled)save()}});addEventListener("beforeunload",e=>{if(text.value!==was)e.preventDefault()});mark()}
const add=document.querySelector("#add");if(add){const base=location.pathname.replace(/\\/$/,"")+"/";
const put=async list=>{try{let n=0;for(const[path,file]of list){say("Adding "+path);await send(base+path.split("/").map(encodeURIComponent).join("/"),file);n++}if(n)location.reload()}catch(e){say(e.message)}};
const from=files=>put([...files].map(f=>[f.webkitRelativePath||f.name,f]));
for(const i of document.querySelectorAll("input[type=file]"))i.onchange=()=>from(i.files);
for(const b of document.querySelectorAll("[data-for]"))b.onclick=()=>document.querySelector(b.dataset.for).click();
for(const b of document.querySelectorAll("[data-remove]"))b.onclick=async()=>{if(b.textContent==="Remove"){b.textContent="Really?";setTimeout(()=>b.textContent="Remove",4000);return}try{const r=await fetch(base+encodeURIComponent(b.dataset.remove),{method:"DELETE",headers:own});if(!r.ok)throw Error((await r.json()).error);location.reload()}catch(e){say(e.message)}};
const walk=async(entry,path)=>{if(entry.isFile)return[[path+entry.name,await new Promise((a,b)=>entry.file(a,b))]];const r=entry.createReader(),all=[];for(;;){const some=await new Promise((a,b)=>r.readEntries(a,b));if(!some.length)break;for(const x of some)all.push(...await walk(x,path+entry.name+"/"))}return all};
addEventListener("dragover",e=>{e.preventDefault();document.body.dataset.over=""});addEventListener("dragleave",e=>{if(!e.relatedTarget)delete document.body.dataset.over});
addEventListener("drop",async e=>{e.preventDefault();delete document.body.dataset.over;const entries=[...e.dataTransfer.items].map(i=>i.webkitGetAsEntry()).filter(Boolean);const all=[];for(const x of entries)all.push(...await walk(x,""));put(all)})}`;

function show(res: ServerResponse, title: string, where: string, bar: string, body: string): void {
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${html(title)}</title><script src="/boot.js"></script><style>${STYLE}</style>
<main><h1>${html(title)}</h1><p class="where">${html(where)}</p><div class="bar">${bar}<span role="status"></span></div>${body}</main><script>${SCRIPT}</script></html>`;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page);
}

function list(res: ServerResponse, path: string): void {
  const mine = canChange(path);
  const all = readdirSync(path, { withFileTypes: true }).filter((d) => d.name !== ".DS_Store");
  const rows = all
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .map((d) => {
      const file = join(path, d.name);
      const folder = d.isDirectory();
      return `<li><a href="${at(file)}">${html(d.name)}${folder ? "/" : ""}</a><span>${folder ? "Folder" : size(statSync(file).size)}</span>${folder ? "" : `<a class="button" href="${at(file)}?download" download="${html(d.name)}">Download</a>`}${mine ? `<button type="button" data-remove="${html(d.name)}">Remove</button>` : ""}</li>`;
    });
  const up = canSee(dirname(path)) && existsSync(dirname(path)) ? `<a class="button" href="${at(dirname(path))}">Up</a>` : "";
  const add = mine ? `<button type="button" class="main" id="add" data-for="#files">Add files</button><button type="button" data-for="#folder">Add a folder</button><input type="file" id="files" multiple hidden><input type="file" id="folder" webkitdirectory hidden>` : "";
  const zipped = all.length ? `<a class="button" href="${at(path)}?download" download="${html(basename(path))}.zip">Download all</a>` : "";
  show(res, basename(path), path, add + zipped + up, rows.length ? `<ul>${rows.join("")}</ul>` : `<ul><li class="empty" style="display:block">${mine ? "Nothing here yet. Drop files or folders here." : "Nothing here yet."}</li></ul>`);
}

function everything(path: string, from = path): Packed[] {
  return readdirSync(from, { withFileTypes: true }).flatMap((d) => {
    const file = join(from, d.name);
    return d.isDirectory() ? everything(path, file) : [{ path: `${basename(path)}/${file.slice(path.length + 1)}`, data: readFileSync(file) }];
  });
}

const NAME = (name: string) => `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;

async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://office");
  // Dots are gone from an address already, but not those that were written as %2e%2f.
  const path = join("/", decodeURIComponent(url.pathname.slice("/files".length)));
  const no = (status: number, error: string) => void res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ error }));
  if (!url.pathname.startsWith("/files/") || !canSee(path)) return no(404, "There is nothing here");

  if (req.method === "POST" || req.method === "DELETE") {
    if (req.headers["x-everloop"] !== "office") return no(403, "Only the office itself may do that");
    if (!canChange(path) || !canChange(dirname(path))) return no(403, "This cannot be changed here");
    if (req.method === "DELETE") rmSync(path, { recursive: true });
    else if (existsSync(path) && TEXT.test(path)) {
      const parts: Buffer[] = [];
      for await (const chunk of req as AsyncIterable<Buffer>) parts.push(chunk);
      writeFileSync(path, Buffer.concat(parts));
    } else {
      mkdirSync(dirname(path), { recursive: true });
      await pipeline(req, createWriteStream(path));
    }
    return void res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  }
  if (req.method !== "GET") return no(405, "Not possible");
  if (!existsSync(path)) return no(404, "This is not there any more");
  const s = statSync(path);
  const download = url.searchParams.has("download");
  if (s.isDirectory()) {
    if (!download) return list(res, path);
    const data = zip(everything(path));
    return void res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": data.length, "Content-Disposition": NAME(`${basename(path)}.zip`) }).end(data);
  }
  if (!download && TEXT.test(path) && s.size < 2e6) {
    const text = readFileSync(path, "utf8");
    const mine = canChange(path);
    // The first line break after <textarea> does not count.
    return show(res, basename(path), path, `${mine ? '<button type="button" class="main" id="save" disabled>Save</button>' : ""}<a class="button" href="${at(path)}?download" download="${html(basename(path))}">Download</a>`, `<textarea spellcheck="false" aria-label="${html(basename(path))}"${mine ? "" : " readonly"}>\n${html(text)}</textarea>`);
  }
  const type = download ? undefined : typeOf(path);
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
  const from = range ? Number(range[1]) : 0;
  const to = range?.[2] ? Math.min(Number(range[2]), s.size - 1) : s.size - 1;
  if (from > to && s.size) return void res.writeHead(416, { "Content-Range": `bytes */${s.size}` }).end();
  res.writeHead(range ? 206 : 200, {
    "Content-Type": type ?? "application/octet-stream",
    "Content-Length": to - from + 1,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    ...(range ? { "Content-Range": `bytes ${from}-${to}/${s.size}` } : {}),
    ...(type ? {} : { "Content-Disposition": NAME(basename(path)) }),
  });
  await pipeline(createReadStream(path, { start: from, end: to }), res).catch(() => {});
}

export function folder(req: IncomingMessage, res: ServerResponse): void {
  answer(req, res).catch((e: unknown) => {
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
  });
}
