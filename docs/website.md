# EverLoop as a website

The office can also run as a website, so that nobody has to install anything. It is the same app:
the same page and the same program behind it. Only the program runs in the visitor's browser
instead of on their computer.

## Try it on your computer

```bash
npm install
npm --prefix office install
npm --prefix office run web
npm --prefix office run web:start
```

Then open http://localhost:4320. It has nothing to do with your own office: it starts empty, and what you
do there stays in that browser.

## Put it on Vercel

1. Import the repository at Vercel. Keep `./` as the root directory, and change "Application Preset" from "Services" to
   "Other". Do not import one of the folders it lists. There are no keys to enter, because everybody brings their own.
2. Vercel builds `main` first. If the website is on another branch, that first build is of no use, or fails. Open the project's
   "Settings", "Environments", "Production", enter the branch under "Branch Tracking", and save.
3. The next push to that branch puts the website online. Use the address under "Domains", not the long one of a single build.

[`vercel.json`](../vercel.json) says how it is built and what goes where.

4. If you want people to connect YouTube and Google Colab with one click, make a key at Google for each, for everybody. It takes two settings
   each at Vercel and a domain of your own: [One click for Google](google-sign-in.md). Without it, everybody makes keys of their own.

Choose the address before you use it for real. A browser keeps everything for one address, so a
new address starts empty. A backup brings everything over.

## Where things are

- **Keys, settings, jobs, chats and videos** are in the browser of the visitor, for this one website.
  There is no database and no account. Another browser or computer starts empty; use
  [Backup](guide.md#backup) to move.
- **The team** works at Anthropic, as always. It goes on when the browser is closed.
- **Two small parts run at Vercel,** and keep nothing. One is a relay to Anthropic, which does not let websites start
  sessions directly, so these requests go through the website's own address. The other one is for the one-click
  sign-ins at Google: it adds the secret half of the website's key, which must not be in a browser. Everything else, such as GitHub, Google, ElevenLabs and calls, goes there directly.

## What is different

| On your computer | On the website |
|---|---|
| Sign in to Anthropic with your browser, or use a key | A key |
| YouTube and Google Colab each need a key that you make at Google | One click each, if the website has keys for everybody. The manual way is there too |
| The key from Google is for a "Desktop app" | It is for a "Web application", with one address that the page shows you |
| Files open in Finder and in your text editor | They open in a new tab, where you can also change them |
| The office works while its program runs | It works while one tab is open. An upload or a download stops with the last one |
| Free voices need about half a second for a sentence | About one to two seconds |
| "Check everything" also looks for Node, tar and Python | It leaves them out |

The live screen in the terminal and the experiments on your own computer are not part of the website.

## Good to know

- **Clearing the browser's data deletes the building.** Safari also deletes it if somebody does not
  open the website for seven days in which they use Safari. Make a backup, and download the key file.
- **Requests.** While the office is on the screen, it asks Anthropic for news every three seconds. With three
  people at work that is about 7,000 requests in an hour, and all of them go through the relay. Vercel's free plan has a
  million a month, for all visitors together.
- **Ask Vercel before many people use it.** Its rules for fair use do not allow proxies, and the free
  plan is not for commercial use. The relay only passes on what this website needs, but the decision is theirs.

## How it is built

`api/` has the program for the one-click sign-in, which Vercel runs. [`papers.ts`](../office/web/papers.ts) makes the pages `/about` and
`/privacy`, the second one from [`PRIVACY.md`](../PRIVACY.md). Google wants to read both.

`office/web/` has all of it. [`build.ts`](../office/web/build.ts) exports the page, and bundles `src/` and
`office/server/` for the browser. What they expect from Node is in `office/web/node/`: a disk that is kept in the
browser's database, an HTTP server without a network, and so on. The program runs in a shared
worker, so all tabs see the same office. `src/` learns from [`src/site.ts`](../src/site.ts) that it runs on a website, and does so in few
places.
