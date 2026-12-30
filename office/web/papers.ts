import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * The two pages of the website that are only for reading: what EverLoop is
 * (`/about`), and what happens with data (`/privacy`). Google asks for both
 * before it lets an app sign people in, on the website's own address.
 */

const SOURCE = "https://github.com/juansebsol/ever-loop";

const STYLE = `
@font-face{font-family:"Mona Sans";src:url(/mona-sans.woff2) format("woff2");font-weight:200 900;font-stretch:75% 125%;font-display:swap}
:root{color-scheme:light dark;--space:light-dark(#dfe5e8,#141a24);--ink:light-dark(#191e26,#eceff5);--soft:light-dark(#4f5966,#a2adbf);--line:light-dark(rgb(25 30 38/.13),rgb(214 226 255/.14))}
*{box-sizing:border-box;margin:0}
body{background:var(--space);color:var(--ink);font:400 17px/1.55 "Mona Sans",system-ui,sans-serif;-webkit-font-smoothing:antialiased;text-wrap:pretty}
.page{max-width:1120px;margin:0 auto;padding:28px 32px 56px}
a{color:inherit;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-underline-offset:3px}
a:hover{text-decoration-color:currentColor}
:focus-visible{outline:2px solid var(--ink);outline-offset:3px;border-radius:4px}
header{display:flex;align-items:center;justify-content:space-between;gap:20px}
.sign{display:flex;align-items:center;gap:11px;font-size:19px;font-weight:660;font-stretch:112%;letter-spacing:-.01em;text-decoration:none}
h1,h2{font-weight:660;font-stretch:112%;letter-spacing:-.025em;text-wrap:balance}
h2{font-size:21px;line-height:1.25;letter-spacing:-.015em}
footer{display:flex;flex-wrap:wrap;gap:8px 26px;margin-top:64px;padding-top:22px;border-top:1px solid var(--line);color:var(--soft);font-size:15px}
`;

const ABOUT = `
.first{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.22fr);align-items:center;gap:44px;margin-top:52px}
h1{font-size:clamp(36px,4.1vw,52px);line-height:1.05}
.first p{max-width:34ch;margin-top:20px;color:var(--soft);font-size:19px;line-height:1.5}
.open{display:inline-block;margin-top:30px;padding:13px 24px 14px;border-radius:14px;background:var(--ink);color:var(--space);font-weight:600;text-decoration:none}
.open:hover{background:color-mix(in srgb,var(--ink) 86%,var(--space))}
.first img{display:block;width:100%;height:auto;border-radius:22px}
.more{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.22fr);gap:32px 44px;margin-top:64px}
.more p{max-width:60ch;margin-top:9px;color:var(--soft)}
@media(max-width:820px){.page{padding:20px 20px 40px}.first,.more{grid-template-columns:minmax(0,1fr)}.first{gap:32px;margin-top:36px}.more{margin-top:44px}.first p{max-width:none}}
`;

const PRIVACY = `
main{max-width:70ch;margin-top:44px}
h1{font-size:clamp(34px,5vw,48px);line-height:1.05}
h2{margin:42px 0 0}
h3{margin:28px 0 0;font-size:17px;font-weight:660}
main :is(p,ul,.wide){margin-top:13px}
ul{padding-left:21px}
li+li{margin-top:7px}
.wide{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:16px}
th,td{padding:10px 18px 11px 0;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-weight:620}
code{overflow-wrap:anywhere;font-size:.88em}
@media(max-width:820px){.page{padding:20px 20px 40px}}
`;

const LOGO = '<img src="/everloop-logo.svg" alt="" width="36" height="34">';

const page = (title: string, about: string, style: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<meta name="description" content="${about}">
<link rel="icon" href="/everloop-logo.svg">
<style>${STYLE}${style}</style>
</head>
<body>
<div class="page">
<header><a class="sign" href="/about">${LOGO}EverLoop</a><a href="/">Open the office</a></header>
${body}
<footer><a href="/about">About EverLoop</a><a href="/privacy">Privacy policy</a><a href="${SOURCE}">Source code</a><a href="${SOURCE}/issues">Questions</a></footer>
</div>
</body>
</html>
`;

export const aboutPage = () =>
  page(
    "EverLoop",
    "AI orchestration in a tiny 3D office: a whole team of real AI agents, managed by one human.",
    ABOUT,
    `<main>
<div class="first">
<div>
<h1>AI orchestration in a tiny 3D office</h1>
<p>A whole team of real AI agents, managed by one human. You hire them, run the building and inspect the finished projects.</p>
<a class="open" href="/">Open the office</a>
</div>
<img src="/about.jpg" width="1255" height="800" alt="A brick building in 3D with three floors. Two of them are lit and marked as clocked in, and people walk around outside.">
</div>
<div class="more">
<section>
<h2>Your team at work</h2>
<p>Describe a job, and a manager puts the team on it: research, a website, a video. You watch them at their desks, call them if you like, and check what they finish. If you connect Google Colab, they can run experiments on the graphics cards of your own plan.</p>
</section>
<section>
<h2>Your YouTube channel, if you connect one</h2>
<p>The videos your team makes wait in the office until you have watched them. After your yes, EverLoop uploads them to your channel, with the title, text and time you chose. It shows you how many views, likes and comments they get, and it changes a video or takes it back when you ask. If you turn on "Team sees the views", your team also reads these numbers before it makes the next video. That is all it uses your YouTube account for. The AI agents never get your sign-in, and you can disconnect at any time.</p>
<p>What happens with your data is in the <a href="/privacy">privacy policy</a>.</p>
</section>
</div>
</main>`,
  );

/** A heading that a link on the same page can point to, as on GitHub. */
const heading = (tag: "h2" | "h3") => ({ children }: { children?: ReactNode }) => createElement(tag, { id: String(children).toLowerCase().replace(/[^\w\- ]/g, "").replaceAll(" ", "-") }, children);

/** `text`: `PRIVACY.md`, so that there is only one of it. */
export const privacyPage = (text: string) =>
  page(
    "Privacy, EverLoop",
    "What EverLoop does with your data, and who gets what.",
    PRIVACY,
    `<main>${renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm], components: { h2: heading("h2"), h3: heading("h3") } }, text)).replaceAll("<table>", '<div class="wide"><table>').replaceAll("</table>", "</table></div>")}</main>`,
  );
