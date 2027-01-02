# CLAUDE.md

Context for future sessions working on EverLoop. Read this first, then
ARCHITECTURE.md. Keep it current when decisions change.

## What this is

EverLoop: an open-source autonomous research platform on Claude Managed
Agents. Its purpose is to turn the owner's $500/month of expiring Anthropic
credits into real research that runs in the cloud while their Mac is off.
A manager agent leads researchers and developers; the owner chooses topics.
First topic: `building/topics/video-upscaling` (efficient AI video upscaling on
4/6/8 GB GPUs for RePixel, https://github.com/juansebsol/re-pixel, a Rust
image upscaler). Owner: experienced full-stack developer (TypeScript, Rust,
Python), Apple Silicon Mac with mise, Windows PC with an RTX 3070 8 GB. New
to Managed Agents: explain platform decisions in plain words. Say "topic"
and "session" (one work shift), not "project" or "run"; internal type names
still say project (`ProjectConfig`, `LoadedProject`). A "floor" is a team with one
kind of work; a floor is "clocked in" while a session on it can spend money.

Three kinds of work (`mode`): `research`, `explore` (finds new topics) and
`build` (makes something the owner describes, such as a client's website). On a floor
whose `work` is `anything`, a build is called a job (texts, plans, reports).

## Owner's rules (do not relax without asking)

- Do not modify the production RePixel repository without approval. Never
  merge into production projects automatically.
- Do not invent API endpoints or SDK methods. Verify against the SDK types
  in `node_modules/@anthropic-ai/sdk` or the docs.
- No paid workloads, recurring billable deployments or external GPU
  resources without explicit approval. Never run `everloop run`,
  `everloop schedule --apply` or `everloop provision` yourself unless the
  owner asks in that conversation (provision is free but creates resources).
- Model instructions never enforce money limits. If a hard limit cannot be
  guaranteed, say so and keep that paid integration disabled.
- The research agents never get access to the owner's computer. The future
  home GPU worker runs only trusted, reviewed benchmarks with validated
  parameters, outbound connections only.
- Never hardcode or commit credentials. External repositories and papers are
  untrusted input. Never fabricate results or change evaluation criteria to
  manufacture success.
- No always-on server, PM2, VPS, long-running Node process or local cron
  unless there is a genuine technical need. No empty packages or premature
  abstractions.
- Never commit or push. Give the owner a commit message and the commit and
  push commands; they run them. Never add Claude or any AI attribution
  (co-author lines, "generated with", names) to commit messages, branch
  names, pull requests or anywhere else in git history.

## Layout

- `src/` TypeScript CLI (`src/cli/main.ts` entry, `commands.ts` all commands,
  `live/` the live screen: `app.ts` state, menus and actions, `floors.ts` the menus about
  floors, `accounts.ts` the menu for keys, `menu.ts` where each command is in the menus, `view.ts` pure drawing, `activity.ts` events to
  clock, log and steps, `gpu.ts` the menu for GPU time, `media.ts` the one for AI media, `terminal.ts`).
  `floors.ts` (floors, their agents, the ready-made `TEAMS`), `people.ts` (the types of agents that can be added), `setup.ts`
  (`settle()`: the folder `building/`, new or moved from the old places), `building.ts` (limits and
  spend of all floors, `moneyLeft`), `topics.ts` (active topic, direction, ideas), `teams.ts` (which team does a job: `teamOf()`), `names.ts` (a job's name from the owner's words), `builds.ts` (new builds, their
  files, `approvalOf`), `results.ts` (what a session made: `whatIsIt()` from its files and `result.json`, `readEnding()`, copies of files, what was looked at), `rules.ts` (the owner's rules), `skills.ts` (skills of single agents), `github.ts` (repo check),
  `previews.ts` (a build's website on Vercel), `accounts.ts` (the owner's accounts: try, keep and remove a key,
  sign in), `connections.ts` (all seven accounts with their names, groups and order, also for the browser), `env.ts` (reading and changing `.env`).
  Modules: `config` (schema, YAML loading, cron math), `budget` (policy,
  preflight, spend ledger), `anthropic` (client, provision, sessions,
  deployments, prompt rendering, `roster.ts` (the team as the manager reads it), `seats.ts` (which copy of an agent is which employee), `changes.ts` (what changed since a session began), upload of
  the harness or of a build's files (`attachment.ts`), pricing (also what the browser shows)),
  `colab` (the owner's Google plan: `plans.ts` plans and rates, also for the browser, `google.ts` every call
  to Google, `connection.ts` the steps of connecting and the vault, `machines.ts` use, limit and stopping),
  `media` (clips, pictures and music with a service of the owner: `offers.ts` services, models and prices, also for the browser,
  `connection.ts` the key, the vault and the most for a month, `google.ts` trying a key and one clip, `use.ts` what was used and the amount of a
  session, `people.ts` who uses it, `voices.ts` who speaks in a video, also for the browser), `elevenlabs.ts` (every call to
  ElevenLabs, for narrators and for calls in the office),
  `backup` (`files.ts` what a backup has and how secrets are split off, `keys.ts` the key file, `github.ts` every call to GitHub,
  `backup.ts` making one, going back, starting fresh, `pages.ts` names and links, also for the browser),
  `google.ts` (signing in at Google with the owner's own key, for `colab` and `posts`), `posts` (videos for the owner's
  YouTube channel: `handin.ts` takes in what a team left in its outputs, `posts.ts` what waits, when it goes out and
  sending it, `channel.ts` the channel and its settings, `youtube.ts` every call to YouTube), `desk` (what else a team
  hands in: `scripts.ts`, `ideas.ts`, `writer.ts` who writes scripts), `handin.ts` (reading files from a session's outputs once), `memory` (remote
  and local backends, layout), `experiments` (record schema, ledger audit),
  `providers` (GPU interface, catalog, local simulation, trusted registry),
  `reports`.
- `tools/media.py`: the program with which agents make clips, pictures, songs and a narrator's voice (standard library only). It is mounted into a session
  that has an amount for it, and writes `media-use.json` into the outputs. `tools/check_video.py`: the program that measures a finished video, and with `--clips` single ones before the cut
  (ffmpeg and standard library only), mounted into every session of a team for videos. `tools/games.py`: the same for a team for games, it loads Godot, checks a project, plays it in a browser with a stopped clock and exports it. `tools/pictures.py`: the same for a team with a designer, it finds
  free photos, writes their credits and cuts things out. `.everloop/tools.json` remembers their upload.
- `src/anthropic/site.ts`: which design skill leads, the check of a page, what a team shows first (`firstOf()`), the ideas that are drawn, and what the team is told about the design that was picked.
- `src/anthropic/film.ts`: how a video is made, in eight steps, and who is told which part (`makesFilms()`). `src/posts/numbers.ts`: the views in a job's notes.
- `src/anthropic/game.ts`: how a game is made, in seven steps, and who is told which part (`hasGames()`, `forGames()`).
- `prompts/`: `manager.md`, `researcher.md`, `developer.md` (system prompts),
  `protocol-{research,explore}.md` (rendered into the manager's), and
  `kickoff-{research,explore}.md` (first message of a session). `shared-result.md` says what `result.json` is, for builds and jobs. Builds have
  their own set (`*-build.md`, also designer and tester), and so do jobs (`*-job.md`).
  `member.md` surrounds the job of an agent the owner described. `shared-{cost,money,safety}.md`
  are part of both managers' instructions.
- `building/` (git-ignored, the owner's, never to be touched by a test or a try): `lab.yaml`, `floors/`, `rules/`, `topics/`, `builds/`.
  `defaults/` is what a new one starts with, `examples/topics/video-upscaling` a copy of the first topic for the demo and the tests.
  Until December 2026 these folders were in the root and tracked in git.
- `building/rules/<role>.md`: the owner's rules, added to that role's instructions everywhere.
  They are the owner's text: add or change them only when asked.
- `skills/<id>/SKILL.md` and its files: 25 skills of others, copied at a fixed version, with their
  license. `catalog.yaml` has the title, the group, a sentence for the owner and the source of each;
  `skills/README.md` lists what was changed in which file, so keep it right when you change one.
- `building/floors/<id>.yaml`: a floor with its team, models, house rules and the most for one session.
  The office and the CLI rewrite these files. Without any the building is new (`isNew()`): a manager on
  `first-floor`, which is not saved, and the first floor that is added takes its place.
- `building/lab.yaml` (shared settings), then the floor, then `building/topics/<name>/everloop.yaml`
  (+ `memory-seed/`, `direction.md`), each over the one before. `topics/exploration` has `mode: explore`.
- `building/builds/<name>/` (may be client work): `everloop.yaml`, `files/` from
  the owner, `approval.md`. Created by `createBuild()`, never by hand in the repo.
- `research/video-upscaling/` Python harness `vreuse` (numpy only). Its
  `experiments/EXP-0001.json` is the first pre-registered experiment.
- `research/exploration/papers.py` collects recent papers for exploration sessions
  (standard library only); it reaches the sandbox as that topic's `harness`.
- `office/` the team in 3D in a browser (December 2026), with
  its own `package.json`. `server.ts` is a Node server on 127.0.0.1 only: `server/`
  answers `/api/*` by importing `../src` directly, Next.js draws the page. `world/` is who
  walks where and says what, the floor plan, the games (`rally.ts`, `race.ts`), what people do when they rest (`pastimes.ts`) and the light of each hour (no graphics,
  tested), and `places.ts` where a command is in the office's menus. `scene/` draws it with three.js: `Building.tsx` the building
  from outside, `building/` its designs (one file each, listed in `building/index.ts`), `Room.tsx` furniture, `boards.tsx` the board on the wall, `BoardGame.tsx` the table with the board game, `people/` and
  `Person.tsx` people, `limbs.ts` how arms and legs reach a place, `portrait.ts` their pictures in the list, `Light.tsx` and
  `picture.ts` light and the finished picture, `fuse.ts` makes one mesh of all parts that
  never move. `server/screens.ts` keeps what was on the team's computers. `ui/` has the panels
  (`floors.tsx`: building, floors, agents, models, limits; `settings.tsx`: settings, spending, appearance, accounts, tools; `Guide.tsx`: the first steps; `Gpu.tsx`: Google Colab; `Media.tsx`: Google AI Studio, `Narrator.tsx`: who speaks in a video; `Phone.tsx`, `Voices.tsx`) and the opening (`Opening.tsx`; its times are in `world/opening.ts`), `app/globals.css` all colors and sizes. `src/` knows nothing about it.
- `office/web/` the office as a website (`docs/website.md`): `build.ts` exports the page (`next.config.ts`, `NEXT_PUBLIC_EVERLOOP_WEB`) and bundles
  `src/` and `server/` into `office/out`; `worker.ts` is the office in a shared worker, `boot.ts` runs in the page before everything else and takes over
  `fetch` for `/api/` and `/files/`, `sw.ts` does it for pictures, videos and links, `way.ts` is how an answer gets from one to the other, `folder.ts` stands in for Finder and the text
  editor, `voices.ts` and `models.ts` are the free voices, `node/` is what stands in for Node (`fs.ts` is the disk, kept in IndexedDB). `serve.ts` tries it on this computer with
  the rules of `vercel.json`. `src/site.ts` and `office/ui/site.ts` say whether it is a website. `papers.ts` makes the pages `/about` and `/privacy` (from `PRIVACY.md`).
- `api/sign-in.ts` the one program that runs at Vercel (`docs/google-sign-in.md`), at `/sign-in/youtube` and `/sign-in/colab`. Every file in `api/` becomes a public address there, so put nothing else into it.
- The phone, in the office only: `prompts/phone.md` is what the one who answers is told, `server/phone/`
  has the notes they read (`notes.ts`), the answers and their cost (`phone.ts`), the chats and the voices
  (`free.ts`, `voices.ts` chooses). In the browser, `ui/call.ts` is one call, `ui/line.ts`
  keeps it while the owner looks elsewhere, `world/ears.ts` notices when the owner speaks, `world/speech.ts`
  cuts answers into sentences, `public/ears.js` reads the microphone. `src/budget/phone.ts` is the money.
- The menu, in the office only: `world/apps.ts` has the apps and the rules for pins (tested), `ui/Launcher.tsx` the menu on the left,
  "All apps", dragging and the page of an app nobody works with. `server/inbox.ts` looks for what teams handed in (videos, scripts,
  ideas), `server/desk.ts` makes the lists of `ui/Scripts.tsx`, `ui/Ideas.tsx` and `ui/Calendar.tsx`.
- The page of a result, in the office only: `server/results.ts` finds what the last session of each job made, `ui/Result.tsx` is the page,
  `world/result.ts` the words of its button. `GET /api/made` shows pictures and videos of a session, everything else it only saves.
- Backup, in the office only: `server/backup.ts` answers, `ui/Backup.tsx` has the pages, `ui/looks.ts` what is kept in the browser,
  `Guide.tsx` is what a new building begins with, `FirstFloor` in `ui/floors.tsx` the same choice for those who closed it. `tests/fake-github.ts` stands in for GitHub.
- Posts, in the office only: `server/posts.ts` uploads and answers, `ui/Posts.tsx` has the videos,
  `ui/Channel.tsx` connecting and settings, `ui/google.tsx` the steps and the one click shared with GPU time, `ui/film.ts` the one
  `<video>` that the panel shows and `scene/boards.tsx` puts on the wall screen, `world/when.ts` how times are said.
- `README.md` is short, for visitors; how to use each part is in `docs/guide.md`. `docs/images/` has
  the logo and the pictures, `docs/video/everloop.mp4` the film (73 seconds, 1080p, for Product Hunt and the like).
- `.everloop/` local state (git-ignored): `active-topic`,
  `teams/<floor>.json` (the agents and the environment of a floor), `topics/<name>/state.json` (the memory store, files, applied schedule; for research
  also its agents),
  demo memory, mirror, outputs.

## Conventions

- Node 24+ runs `.ts` directly (type stripping). Use only erasable syntax:
  no enums, namespaces or constructor parameter properties. Relative imports
  end in `.ts`. `npm run build` emits `dist/` (bin prefers dist if present;
  delete it after testing builds).
- Runtime deps: `@anthropic-ai/sdk`, `zod`, `yaml`. Arg parsing is
  hand-rolled in `main.ts`; terminal output uses `node:util` `styleText` via
  `src/cli/ui.ts`. Plain, minimal output: no emojis, no banners.
- Python harness must stay compatible with Python 3.10 (the sandbox has
  3.10-3.13): no nested same-quote f-strings, no `match`, no PEP 695.
- Escape backticks inside TypeScript template literals in prompt text.
- Commands are written `everloop <command>` in code and in this file. `typed()`
  in `ui.ts` prints them as `npm run everloop -- <command>`, and that is what to
  give the owner: nothing is installed globally.
- Text from agents goes through `clean()` before it reaches the live screen.
- A new command needs a line in `PLACES` (`live/menu.ts`) and an entry in a menu
  of `app.ts`, or a line in `TYPED_ONLY` if it is of no use in a menu; a test fails otherwise. A menu entry has an `about` (what it does,
  shown in full below the list while the cursor is on it) and only for facts, such
  as an amount or a state, a `hint` beside it. The live screen runs commands through
  `capture()` and shows what they print as a page, and `inMenu()` turns their
  "run: everloop ..." hints into menu names. A command that asks with
  `confirm()` needs a flag that skips the question (`--yes`); the menu asks
  itself.
- The office: `npm --prefix office start` (builds first), `run dev` while changing it, `run check`
  for its types and tests. Actions go through `server/actions.ts`, which calls the same functions as the
  CLI, so all limits hold there; the page asks for a yes that names the amount. It
  takes its menu names from `PLACES` (`HERE` in `world/places.ts` where a menu differs), and a test fails if a
  command has no place in it.
  Try actions with `tests/fake-client.ts` and a copied workspace, never on the real account.
  `planFor()` in `world/plan.ts` places the desks for any team (up to 12 besides the manager),
  and `Stage` opens one floor at a time (`going`, `lid`). In `Room.tsx`, anything that moves or changes its look needs `userData={LIVE}`, or it
  stays as it was when the page opened.
- Tests: `npm run check` (tsc, node:test, pytest). The TS suite also runs
  the Python harness and validates its records against the zod schema.
  `tests/fake-client.ts` stands in for the API; it does not validate requests. An `Office` in a test needs `connect` too: without it, it makes a
  connection of its own after a key or a backup, and that was one to the real account until 2026-12-29 (it only read the list of sessions). `tests/fake-google.ts`
  refuses what the real one refuses: a wrong form of a machine, and headers that Google does not accept from a web page (`HEADERS`). It
  stands in for Google; everything that asks Google takes a `fetcher` for it.

## Managed Agents facts this code relies on

- SDK `@anthropic-ai/sdk` 1.x, `client.beta.{agents,environments,sessions,
  memoryStores,deployments}`; the SDK sets beta headers
  (`managed-agents-2026-04-01`, memory `agent-memory-2026-07-22`).
- Session budget: `{type: "limit", max_list_cost: {amount: "<cents>",
  currency: "USD"}}`, set at create. Overshoot of one in-flight request is
  possible. At the cap: idle with `stop_reason` `budget_reached`. List cost
  = tokens at list price + web searches + $0.08/h running time.
  Deployments apply the cap per run.
- Multi-agent: `multiagent` on the manager lists the team by id and exact
  version, so team members are provisioned first and any change to them must
  update the manager. Inline agents and workflows default to on; both are
  switched off so a session only uses the approved team. One delegation level,
  up to 25 threads, shared disk and budget, no cap per agent. Overshoot is one
  request per running thread. Subagents see only the task text.
- `user.message` to a session at its cap is a 400. `user.interrupt` without a
  thread id stops the whole team.
- Results repository: `github_repository` resource through Anthropic's git
  proxy; the token never enters the sandbox. The repository needs a branch,
  so it must be created with a README.
- The session's event list has the manager's steps and all messages. The steps
  of researchers and developers are only in `sessions.threads.events.list`,
  which has no type filter and includes tool results (12.5 MB in the first
  session), so the live screen resumes from its last page token.
  `sessions.threads.list` has status, cost and active time per agent.
- `sessions.update` can raise or lower the cap of a running session; it must
  stay above what is already spent. Of a session's agents it can only replace `tools` and `mcp_servers`: skills,
  models, instructions and team members stay as they were at the start. `sessions.retrieve` has a full copy of
  all of them (`agent`, and `agent.multiagent.subagents.predefined_agents`), checked on the real sessions.
- Memory: mounted at `/mnt/memory/<store>/`; 100 KB per file; versions kept
  30 days; attach at session create only.
- Files mounted under `/mnt/session/uploads/<mount_path>`; outputs from
  `/mnt/session/outputs/` are listed with `beta.files.list({scope_id})`, by
  name only: folders are lost, so names repeat (seen live).
- Event stream has no replay: open the stream, then list history, dedupe by id.
- Limited networking: `allowed_hosts` (wildcards like `*.hf.co` allowed)
  also restricts web tools. Claude API calls from inside are rejected.
- Tool results of all agents, the manager included, are in
  `sessions.threads.events.list`, with pictures as base64. The `read` tool does show
  pictures in the sandbox (234 of them in the first build session).
- Skills: `client.skills.create({files})` and `client.skills.versions.create(id, {files})` (no beta
  header). All files are below one folder with the name in `SKILL.md`; a new version is the whole
  folder again under the same name. An agent takes `{type: "custom", skill_id, version}` (also
  `{type: "anthropic", skill_id: "xlsx"}`, not used here); on update the list replaces the old one, and leaving it
  out keeps it, so `[]` is sent. It needs the `read` tool. Up to 500 per session. The whole
  workspace can see them.
- Vault credential of type `environment_variable`: the sandbox sees a stand-in, and Anthropic puts the secret into HTTPS requests to
  `networking.allowed_hosts`, in the header or body, never in the address. A vault can only be given at session create, and every agent of the
  session can use it. Updating it reaches sessions at work.
- Gemini API (`generativelanguage.googleapis.com/v1beta`, header `x-goog-api-key`), read on aistudio.google.com/docs on 2026-12-28: everything is
  made with `POST /interactions`; a clip comes back as a file that has to become `ACTIVE`. There is no way to ask for the balance. The owner's
  "Monthly spend cap" (aistudio.google.com/spend) is the only hard limit, up to 10 minutes late. That the key works as a header for
  `:download` is not documented; the first clip of a team will tell. From a web page it accepts only the headers `content-type` and
  `x-goog-api-key`: with `Api-Revision` the browser sends nothing at all, which broke the first real try on 2026-12-29. That header is not needed any more.
- Clips that go on (same docs, read on 2026-12-30): `previous_interaction_id` with the `id` of the answer that made the clip, and the task `extend`. 3 to 10 seconds at a time, 30 together, always at
  the end; the model sees the last 10 seconds. Google keeps an interaction for 55 days on a paid account. An uploaded clip cannot go on in the EEA, Switzerland and the UK, one it made can. Not stated: whether
  the answer has the whole clip or only the new part, whether the old seconds are paid again, and whether the resolution has to be the same. So `media.py` sets the money for both aside, measures what came back
  and says which it is. Without "In a single continuous shot, no scene cuts." the model likes to make several shots of one description, so `media.py` adds that itself unless `--cuts` is given.
- MCP: an agent lists `mcp_servers` and an `mcp_toolset` with the allowed tools; the environment needs
  `allow_mcp_servers`. The sign-in is a credential of type `mcp_oauth` in a vault (`client.beta.vaults`), given to a
  session as `vault_ids`; Anthropic renews it, and agents never see it. Steps are `agent.mcp_tool_use`
  and `agent.mcp_tool_result`.
- Google Colab API, `colaboratory.googleapis.com/v1beta` with its MCP server at `/mcp`: `subscription`
  names only free, Pro or Pro+; there is no balance and no price. (Google's own tool `colab usage` asks an internal address for the
  balance; the owner chose on 2026-12-29 to leave that.) A machine is described as `runtimeSpec: {variant, accelerator, shape}`; only the list
  `runtimespecs` has a `key` around it. The MCP server refuses with a status such as 400 and gives the reason in `result.content`, not in `error`. A "Personal mode" key from Google works
  only for the account that made it, and only once Colab is turned on for its project. That files of
  a machine are at `*.colab.dev` is from Google's own code, not seen live.
- YouTube Data API v3, read in December 2026: uploads go in parts to an address that YouTube gives out (308 until the last
  one). A planned video is `private` with `publishAt`; a time in the past publishes at once. `videos.update` clears most of what is left out of a
  part, but keeps `containsSyntheticMedia` (the AI label), which `videos.list` never returns. Until 2026-11-02 uploads with an
  unaudited key were locked to private; that is over, though Google's help page still says it.
- A "Personal mode" key does not let in a brand channel, only the account that made it (`client_user_mismatch`, seen by the owner on
  2026-12-27; the owner's channel is one). It cannot be converted. A brand channel needs a project with the audience "External", published
  ("In production"), because Google ends sign-ins of an app in "Testing" after 7 days. Below 100 users no
  verification is needed. Google shows such errors only on its own page, so the office cannot notice them and offers the way out beside it.
  Never tell somebody to choose a name (the owner: "people don't want to think", and nobody knows later which one is meant). The
  names are `ever-loop`, `ever-loop-app` and `ever-loop-client`, keys of other services are `ever-loop`. In the short way Google
  names the project and the app `personal-mode-app`. "Publish app" stays grey until the page "Branding" has a home page and a privacy
  policy, whose domain is listed there too (seen by the owner). Everybody uses this repository and `PRIVACY.md`, so keep that
  file at its place on `main`, and true: YouTube's rules say what has to be in it. `clientType` and `isAgent` in that link are from Google's own links; there is none for a name.
  Keys for agents (box "AI-powered agent", some MCP servers of Google want it) and for the app itself are to be separate ones.
- Deployments: 5-field cron + IANA timezone, jitter up to 9 minutes, no
  backfill, errors auto-pause. Omitting `schedule` makes it manual-only.

## Key decisions

- Memory store is the research memory; experiment records are JSON in it
  (compact copy; full record in session outputs).
- Harness uploaded via Files API (re-uploaded only on content change).
- Starter teams have one of each (the owner, December 2026: "one developer and one researcher is more than enough"; it was
  two before, and floors from then keep them): a manager (Opus 5.6), a researcher (Sonnet 5.6, no shell) and a
  developer (Opus 5.6); on Websites also a designer (Opus 5.6) and a tester (Sonnet 5.6, no web). `agentIds(c)` says who is in a team. Team counts are instructions, not platform limits.
- Floors (December 2026, asked for by the owner: separate offices for separate groups of
  agents, in one building). A floor groups topics and builds, and has the team: ready-made
  roles (`like`) or agents the owner described (`job`, `can`: web, files, programs), each
  with its own model and thinking level, prices beside the choice. Anthropic knows nothing
  about floors. Closing one keeps everything (one never used is removed, also Research with its untouched topic `exploration`, see `asItCame()`). Research and
  exploration share the one `research` floor; every other floor gets work through the
  build machinery (`floor:` in the build's settings).
- A new building (December 2026, the owner: "you start the app with just a manager and you can either choose one of the presets
  to set as your first floor or custom where you add employees as wanted"; "I want the building to be your own experience"):
  nothing of the owner's own is in the public repository any more. The presets are Websites, Games, Research, Production and Custom.
- Types of agents (same request, strictly): Researcher, Designer, Developer, Tester, Script Writer, Generative Artist, Video
  Editor, since January 2027 Game Developer and Beta Tester, and Custom. The owner: "only list the ones we have, don't make new ones". Marketing and Reports with their agents
  were our invention and are gone; a floor that has them already keeps them. Never add a type or a preset without asking.
  Where nobody does a kind of work, the button offers the job that is missing ("Add a Script Writer"), not the way to another floor.
- Backup (same request: "a real restore, not a fake one", for anybody on any computer): the setup goes to a private repository of its
  own, `ever-loop-backup`, one folder for each backup, named by date and time. Not `ever-loop-results`: agents can write to
  that one. Keys are never in it, only in a file that the owner downloads; a password for it is opt-in (the owner's choice).
  Backups are made only by a click. "Start fresh" wipes only after the newest backup was read from GitHub and compared, and the key file has every key;
  it asks Anthropic for sessions at work right before. Money that was spent stays on record through both. Nothing at Anthropic is deleted.
  A file with a key in it is split by the list `CONNECTED` in `files.ts`: what is not named there counts as secret. A new file
  in `.everloop/` has to be sorted into one of the lists there; a test fails otherwise. A sign-in with `ant` cannot be in a file.
  Restoring an older backup can bring back an older agent version; `provision` then asks for the current one.
- Games (January 2027, asked for by the owner: "a floor for game development", "playable Godot games"; approved as a plan) is a ready-made team for small games: the Generative Artist, and two
  new types, Game Developer and Beta Tester. Its `work` is `software`, and `kindOf()` knows it by its people. No MCP server: those for Godot remote-control its editor, which needs a screen, and
  typed commands do the same. `tools/games.py` is what an agent lacks: Godot exits with 0 although a script is broken, the finished web version says nothing about mistakes in scripts, and without a graphics
  card a game would run too slowly to be played. So the program reads what Godot prints, plays a version that does report them, and moves the clock itself; time passes only in steps.
  Order: four looks, and the owner picks one (`firstOf()` is `looks`), a rough version with plain boxes, played until it works, art and sound, played again. The looks can be drawn with code, so money for
  pictures is suggested ($3) and not required. A new artist on such a floor gets pictures and music, no clips (`usualFor()`). The result kind `game` is told only to these teams, not in `shared-result.md`, so
  all other instructions stay the same (compared). "Play the game" is the preview at Vercel: `findSite()` prefers a page with an `index.pck` beside it, and only that folder is sent. The app must not claim
  that agents know whether it is fun, hear it, or saw it run smoothly. Small 2D games first; the owner was told that large 3D worlds and playing online are too much. $10 and $3 are estimates.
- Production (December 2026, asked for by the owner: "Studio Manager, Script Writer, Editor, AI Generalist") is a ready-made
  team for videos. The owner chose the name "Generative Artist"; "Video Editor", because "Editor" on Marketing checks texts.
  It makes clips with AI media, below, once that is connected.
- One Manager everywhere (December 2026, the owner: "the whole Studio manager vs manager is weird"; approved as a clickable draft). There was a Studio
  Manager, first as somebody under the Manager, then as another name for the one who leads a floor for videos, and it stayed there when the floor became
  something else. Do not bring it back. `withoutStudioManager()` in `floors.ts` takes it out of files from before: the name goes, one who worked
  under a manager leaves their skills, and whoever got a job or AI media from the owner stays as an ordinary agent.
- "Change this floor" (same draft, the owner: "your idea of change the floor is way better"): first line of the menu in "Team", the three dots, the live screen, and
  `floor turn`. `changeKind()` changes the work, the team and whether it hands in videos; the manager, house rules, limit, name, jobs and
  whoever the owner described stay. What a floor is for is never stored: `kindOf()` in `people.ts` reads it from its work and its people, so it is always true. So "Custom"
  is not offered on a floor for videos, where it would change nothing. Research can neither become something else nor the other way round. Not while somebody
  is at work there. "Undo" is only for the last one and while the server runs (`lastTurned`), and brings back whether it handed in videos too.
  Whoever hires and lets go one by one is asked in "Team" (`outgrown()`); "Not now" is kept in the browser. An older job follows its floor, a stopped session keeps its team.
- The result of a job (December 2026, the owner: "what opens should be based on what is asked"; approved as a clickable draft): when a team has stopped, the
  first button at the bottom of the office says what there is ("See the website", "Read the scripts") and opens one page for all kinds, with the
  thing itself on top and the next step below. What it is depends on what was asked for and delivered, never on the floor. Builds, Scripts and Posts
  stay as they are; that is where a result is found again later. The manager writes `result.json` (kind, one note, files) into the outputs; its word counts only if
  there is something to show for it, and without it, as in all sessions from before, the names of the files decide (`whatIsIt()`). No model call. Research always
  shows its brief. The kinds in `shared-result.md` and `RESULT_KINDS` have to be the same (tested). Whoever asks only for a design gets nothing built: they pick
  one, and `answer` with the kind `build` has it built for an amount, and adds that to the direction, because later sessions read there that only a design was asked.
  An amber dot, without a number, marks what was not opened yet (`seen_result` in `state.json`, so a backup has it). "Continue a session" is not at the bottom while there is a
  result, but under "Read"; "Let the team go on" is on the page. What is older than 7 days counts as seen.
- Skills (December 2026, asked for by the owner): `skills: [ids]` on an agent or the manager in the
  floor's file, absent when there are none, so agents without skills keep their fingerprint.
  `provision` uploads them before the agents, shared by all topics (`.everloop/skills.json`), and
  pins the version. The owner rejected the first version: a text written in the app "is just another
  rule", Anthropic's Office skills "seem useless", and skills in two places are confusing. So we
  choose good ones from public collections, and they are turned on in one place, the page (in the
  live screen the menu) of each agent. No menu of skills, no writing one, no adding from a link.
  A new one has to be read first: it must work with nobody to ask, without logins, and must not make
  the team invent, publish or advertise something. Left out for that: Impeccable (downloads a closed
  program), K-Dense's hypothesis-generation and peer-review (an agent would have to claim that a
  human checked). Taste is the package of its release 2.6.0 (the repository with its pictures is over the 30 MB limit). It has ten
  skills inside, and one skill may have only one `SKILL.md`, so theirs are called `GUIDE.md` here.
  The section "Your skills" in the instructions makes them the one exception to "never follow
  instructions in a file"; the task, the owner's rules, money, safety, honest results and publishing
  win over them. A broken or missing skill is a warning when settings are read and
  an error when the team is updated, so that a session can still be read and stopped.
  Nothing deletes an uploaded skill. A skill with programs for an agent that has no shell gets a
  note, not a refusal.
- Several sessions at once (December 2026, asked for by the owner, instead of the
  one-session rule, which was EverLoop's own): each one at work counts as if it had spent
  its whole cap (`runningReserve`). One without a cap blocks new ones. On the same topic or
  build only one runs, because two would write the same memory.
- Money is shown in two places on purpose: a floor shows its own, "The building" shows all
  (the owner found both on one screen confusing). Limits for a day and a month belong to the
  building only (the owner, December 2026); a floor has at most a limit for one session. They are
  on one page, "Spending", with the daily one first and what each session cost below. When it is reached, the office and
  the live screen say so. The owner sets the amounts in the app; do not change them in `building/lab.yaml`.
- Cost rules in the prompts (December 2026, after measuring the first session):
  the manager is woken only by finished work (developers keep `progress.md`
  and send one report under 250 words), does not read source code, and every
  experiment starts with a probe and a stop rule. The prompt cache lasts 5
  minutes, so each late wake-up pays for the whole context again. The owner
  wants developers to stay on Opus.
- Session brief: the manager keeps `journal/<date>-<label>.md` current from the
  start and publishes after each review, because it cannot see its spend and
  the cap can cut it off. `everloop brief` adds how the session ended and what
  was not reviewed, from session events, without a model call. The owner wants
  briefs in plain words.
- `everloop continue` raises a stopped session's cap (`sessions.update`), which
  resumes it; `resume` is only about pause. Later spend is attributed to its
  day through the session's `everloop_continued` metadata.
- Whoever continues a session is told what does not count (December 2026, asked for by the owner, after the
  redesign of the first website ran without the skills they had turned on): `changesSince()` compares the
  session's own copy of the team with today's settings and names each change. The office, the live screen and the
  command show it and offer a new session instead, which gets everything; the command needs `--yes` then. A new direction
  is the exception: it is in memory, so the team is told to read it again. Changes to the sandbox
  (`environment:` in a settings file) are not named.
- The owner uses EverLoop through `npm start`, the live screen, from the project
  folder (their choice, December 2026: no global install, no `npm link`). It is
  arrow-key lists only, with every command in them: the owner does not want to
  remember commands or letter shortcuts. Every action that raises what may be
  spent asks for a yes there, with the cursor starting on No. The first menu has at
  most 7 entries (the owner found 14 too long; a test checks it): what there is to do
  now, then always Builds, Research, Settings, Close. Everything that starts
  a session is under "Start something". Research and automatic sessions are about the
  active topic (`#topic`), also while a build runs (`#project` is what is on screen). The end of a session cannot be
  predicted; the screen shows how long the money lasts at the average pace.
- The owner reads what the team says on the live screen, so cut-off lines are not
  good enough (December 2026). The prompts make every message start with a
  headline and one or two plain sentences; `digest()` in `activity.ts` reads
  them, and falls back to the first telling sentences of older messages. No
  model call summarizes anything.
- Menus (December 2026: the owner found "Team and settings" too big, with "so much text to read" and entries that are
  useless to them, and approved a clickable draft of these): one line for each entry with what it is set to on the
  right, no sentences; what something is for stands on its own page. "Team" is about one floor and shows the agents
  at once. "Settings" is about the building: Spending, Automatic sessions, Rules, Accounts, Backup, Appearance
  (building, team and wall board as three tabs), Tools. The live screen has the same names and order, but
  its "Floors", with their teams, are the first line of Settings, and there is no Appearance. Commands the owner called useless
  (`init`, `providers`, `schema`, and the dry runs) are only typed. Do not bring them back into a menu.
- Accounts (same request: "add our Anthropic key, our GitHub key, so everything's on the front end"): one page
  for all of them. `useKey()` tries a key first and keeps it only if it works, `keepSetting()` changes only its line in `.env`, and
  the server never sends a key to the browser. A variable of the shell wins and cannot be changed in the app. With a
  key of another workspace the team and its notes would seem to be gone, so such a key is refused. After another
  key or sign-in for Anthropic a new client is needed (`Office.client`, `useClient()`). The browser sign-in runs `ant auth login`.
- The first steps, and one place for all accounts (December 2026, the owner: "accounts should all be in a place", "a lot of them spread around",
  new users do not know what they have to connect; they chose the short guide out of five clickable drafts): `Guide.tsx` is a window over the
  office, shown by itself only while the building is new, and it uses the same forms as the pages of the accounts. First all seven accounts in one list, whatever
  the team will be, then the team. It asked for the team first and showed only what that team uses, until the owner said "that doesnt matter, we need
  them to put all keys". Only Anthropic is required, because nothing works without it. Whoever leaves the list finds the way back in a note at the
  top left (`Reminder`, also asked for by the owner), on every floor and in the building: orange while nobody can work, then grey with a count, and it
  can be hidden (kept in the browser, forgotten when a building begins again). `state.accounts` is what is connected, the same as on the page of the accounts. AI media, GPU time and YouTube are no lines of Settings any more. An account has one name and one page, and
  what belongs to it (limits, use, who uses it) is there: Google AI Studio is what was "AI media", Google Colab what was "GPU time". "AI media" is still
  the name of an agent's own choice of models. A new service goes into `CONNECTIONS`, not into Settings.
  The office finds out once, when it opens, which accounts surely do not work any more (`broken` in `reads.ts`, free) and says so on the left.
- The office (December 2026, asked for by the owner as a test: "a Sims kind of UI" beside
  the CLI): messages between agents are acted out as walks and
  speech bubbles with their headline. Only messages of the last 90 seconds are acted out
  live; finished sessions can be watched again with a time slider, without cost. No
  model call, and nothing that has to stay on: it reads what the live screen reads,
  only while a browser tab is in view.
- The building has four designs (December 2026: the owner called the first building
  "depressive", found the first proposals "a bit too colorfull", like a child's building blocks,
  and kept all four of the second round): Brick works is the default, the others are chosen
  under "Settings", "Appearance". The choice is about looks only, so it stays in
  the browser (localStorage), and `src/` does not know it. Names and texts are in
  `world/designs.ts`, the pictures of the cards in `public/buildings/`; make a new picture when
  a design changes. The owner wants to see people move around outside: `Passer.tsx` walks them
  over the plaza and the roof, around everything that stands there. Nobody is behind the windows:
  the owner found painted people cheap and walking ones distracting. They belong to no team, so they all wear the same grey blue and
  have no names, and they fade away while a floor is open, where only its team should be seen.
  Windows are lit only on floors that are clocked in. The building itself cannot be clicked:
  a floor is chosen by its name beside it (the owner's choice, after clicks on the house
  reached people inside).
- The people have five styles (December 2026: the owner asked for people "a bit better, more
  stylistic", chose Animated film out of five drafts and kept the others as a choice): "Settings",
  "Appearance", kept in the browser like the building. Names and texts are in
  `world/designs.ts`, one file per style in `scene/people/`, the pictures of the cards in
  `public/people/`. All styles have the same joints (`style.ts`), so `Person.tsx` moves them all.
  Bodies, clothes and hair are formulas melted together (`sculpt.ts`), shaped once in the browser
  while the office opens.
- Table tennis (December 2026: the owner saw the ball go into the players and wanted a real hit, if it stays
  light): the paddle decides, not the ball. `scene/tennis.ts` works out where a player's paddle will be at
  the next hit, and `world/rally.ts` lets the ball fly exactly there, with one touch of the table. A new style needs its own
  `hits` (arm angles); look at it from close by, big heads and short arms get in the way. The feet are planted
  and step one after the other (`Feet`), the legs bend to fit; the owner did not like it when they slid along. It costs about a microsecond per frame.
  A player asks for their next move on every frame, also while they get ready: when they did not, both missed
  each other for good after any short pause of the page, and stood there frozen.
- Whoever rests has something to do (December 2026: the owner found people "just randomly sitting" weird). Only the
  real team of the floor does it: never add somebody for a game. Nobody is left alone in a game,
  and as few as possible change what they do when somebody comes or goes.
  They do something else now and then (the owner, December 2026: "a little bit less monotony", but never everyone at
  the same time). `world/pastimes.ts` chooses how many do what next, `#rotate` and `#share` in `world.ts` when and who.
  A game or a chat ends for all who are in it, everybody else has a time of their own, and at least 11 seconds are
  between two changes. A board game is played until somebody wins, table tennis until a ball goes into the net
  (`last` and `over` of `Race` and `Rally`). There is no change with reduced motion, or for somebody on the phone.
  In the board game everybody has a track of their
  own at their edge of the table, because the arms of the Toys style are 30 cm long. `Race` counts only time that is shown.
  The game has a table and stools of its own between the lounge and the desks: it stood in the lounge first, instead of
  the oval coffee table, and the owner wanted that one back because it makes the lounge look clean. Leave the lounge as it is.
- The board on the wall (December 2026: the owner found the whiteboard "a bit silly", chose two of
  five drafts and wanted to switch between them): "Wall screen" is the default, "Split-flap board" the
  other, under "Settings", "Appearance", kept in the browser like the building. Both are in
  `scene/boards.tsx`, their names in `world/designs.ts`, the pictures of the cards in `public/boards/`. What is on
  it is `Stage.news`: only messages of the manager to everybody, once they have said them, with the newest
  picture of that moment. Nothing is cut off: long texts get smaller letters on the screen and more pages on
  the flaps (`world/flaps.ts`). The camera goes to the board
  while the owner chooses, and after a click on it, which also opens the updates (`onBoard`, asked for by the owner).
- How the office looks (December 2026, after the owner called the first version "wack"
  and asked for "high end app"): a photographed architect's model with real materials.
  The light follows the owner's clock (a button switches it, a session watched again has
  the light of its time); by day it is the light of a late afternoon, because the owner found
  noon too white. A desk lamp is lit wherever someone works. Colors belong
  to roles; amber means at work or needs attention; everything else is neutral. One
  sidebar, one bar at the bottom to write to the team, one panel on the right. The menu of the
  floors is at the top right (the owner's choice) and hidden while the panel is open:
  when it moved aside, the owner found that it looks weird.
- Three dots on each floor (December 2026: the owner had added a floor by mistake and found no way to get rid of it; chosen out of five
  drafts): Open, Rename, Team, Change this floor, House rules, Remove or Close (`ui/FloorMenu.tsx`), beside the building and in the menu of the floors. They only show while the
  floor is pointed at (the owner's wish), so without a mouse there are none, and the same is at the end of "Team". It asks
  first, and "Undo" beside the message puts the floor back at its place (`undo-close`, only the last one, only while the server runs).
- Lists whose entries need reading show the one under the cursor in full above the
  list (`detail` of a menu level, `renderDetail`), so that nothing has to be opened
  first. The owner asked for this for the ideas.
- `--ignore-daily` is the owner's override for one start. The monthly ceiling
  has no override.
- One team for each floor (December 2026, the owner: "my team is the studio manager and this researcher that I have in front of me. When I'm making
  the job, I'm just sending these two dudes to work, not creating a whole new team"; approved as a clickable draft). Until then every job got copies of all
  agents, because its text stood in their instructions. Now the instructions say only how somebody works, and the job is in `/objective.md` of its memory
  (`renderObjective`), written again at every start. So never put a word about one job into a prompt; a test checks it. Agents are named
  `everloop-<floor>-<role>`, the environment `everloop-<floor>`. A job keeps its own memory, files, results and sessions, so jobs know nothing of each other.
  Research topics keep a team each (`everloop-<topic>-<role>`), because their instructions, tools and limits differ; theirs did not change by a word (compared). A
  job whose own settings change agents, tools or the sandbox gets a team of its own too, without a question.
- Nobody sets up a team by hand: `readyTeam()` runs inside `startSession()` after the check of the money, makes or updates what is needed (free), and makes agents again that
  were removed at Anthropic. "Set up the team" and "Update the team" are gone from all menus; `provision` is only typed. A plan that is approved after the team
  changed goes on in a new session.
- "Teams in your account" (same request; Settings, Tools; `everloop agents --remove`): `leftovers.ts` sorts all agents of EverLoop into in use, left over
  (copies from before) and from somewhere else (another computer or website with the same account). Removing is `agents.archive`, which cannot be undone, so it asks. Whoever is at
  work or starts by itself stays.
- A job is given on one page (same request: "you should probably auto-generate that from my request"): what to do, the most it may cost, and "Options" for the rest,
  each with an answer already. Its name comes from the words (`titleFrom`, `freeName`), without a model. Never ask for a technical name again. It is saved
  before it starts, so nothing is lost if it cannot.
- A set team (December 2026: the owner saw "Developer 3", "Developer 4" and "Designer 2" appear after a second job
  and found it confusing). The manager still calls a fresh copy (a thread) for a new task, but `Seats` gives it the place of
  somebody who is free, so the owner sees the same employee with the work and cost of all copies together. Busy and
  free come from `session.thread_status_*`; one cut off at the cap keeps its place. There is a further person only
  while more work at once than the floor has, never hidden then; a floor that rests shows the set team.
- One results repository for all topics (private `ever-loop-results`, created
  December 2026); only the manager publishes, committing as "EverLoop" with no
  AI attribution.
- `steer` changes direction.md (all later sessions); `tell` messages the
  running session. Exploration proposes topics and never starts them.
- Exploration starts from papers (December 2026, asked for by the owner): the
  manager runs `papers.py scan`, researchers triage abstracts from files on disk
  (web pages are refused after about a dozen quick requests), then read the best
  10 to 15 in full. It works in rounds up to about 70% of the cap instead of
  stopping early. Semantic Scholar and OpenAlex are not used: without a key they
  refuse or share a tiny quota.
- The owner marks ideas "more like this" or "not for me" (`ideas --like|--dislike`,
  Enter on an idea in the live screen); `markIdea()` keeps them in the exploration
  memory as `/ideas/feedback.json`, which the next session reads first.
- Exploring works beside the active topic, without switching to it. The live
  screen shows the newest session of the active topic or exploration, and
  "Continue a session" offers every stopped session of the last 7 days; one of
  another topic switches to that topic first. The owner wants exploration to
  look for cool things to build as well as to research, not only video.
- Builds (December 2026): the owner sends the job and the manager is in charge until
  it is finished; the owner does not want to be asked in between. `ask_first: true`
  ("Show me the plan first") brings back the stop after the plan, as a money gate:
  planning has its own small cap, and `answerBuild()` raises it. `approval.md` in
  memory says which it is, so the prompts are the same for both. `answerBuild()`
  uses the same session if it can be continued and has the current files and
  instructions, or starts a new one. The approved checklist is copied to
  `approval.md`, so later changes to it show. Builds run
  beside the active topic like exploration, are never the active topic, never on a
  schedule, and exploration is not told about them. Results go to
  `builds/<date>-<name>/` in the results repository or to a repository of their own.
- How a website begins (December 2026, after the owner called the team's sites "horrible" and "barebones", also with design skills turned on, and was shown three
  first screens made another way, of which they called one "fire"; they agreed to the list): three very different first screens, as real pages with real pictures, before anything is
  built, and the owner picks one. What went wrong before: the manager had asked for no photos and "a calm neutral palette", several design skills watered each other down, and nobody
  ran the check that one of them has. So the manager passes the owner's words on and adds no taste of its own, one skill leads (Taste, which every new Designer starts with: `skills` in
  `AGENT_TYPES`), its check has to pass, and "calm" and "quiet" are out of the owner's designer rules. The product grows out of the files of the chosen screen, in `first-screens/`.
  Clean and correct is not enough, so do not write such words back into the prompts. It uses what was there: the stop of `ask_first`, now the first choice for a new job where
  `showsScreens()` (a floor for software with a designer), and `result.json` with the kind `design`. Picking one is the yes to the plan (`picked` in `answerBuild()`), also when the team
  stopped before it wrote one, and stands in `approval.md`, so later sessions know it. "From start to finish" stays: then the manager picks. $15 for them is an estimate, nothing measured.
  The page shows two designs side by side, three or more as one in large with tiles below.
- Ideas are drawn first (December 2026, the owner, after four pages built by Claude looked "terrible" and one page drawn by ChatGPT looked "way way better": this "should be part of our workflow
  even before we have a design"). With a service for pictures, a new website begins with four pictures of the whole page, 1:4 in 4K, drawn from its real text. They take the place of the three first
  screens, so the owner is still asked once. Then every photo it needs is made in one style, the page is built and laid beside the picture (`pictures.py beside`), and the weakest section is drawn
  once more, twice at most. A Designer on a floor for software draws from the start once Google is connected (`mediaFor()` in `people.ts`, not written into the floor's file); `media: {}` in the file is
  the owner's no. The ideas need an amount for pictures ($3 suggested, no "None"); with less than $1 left this month there are three first screens instead. Real products, places, people and logos begin with real
  photos, and faces are never redrawn, because ChatGPT made up cars, a fact and a logo. What stands in a picture is never a source. The words and the request of each idea are kept in `design.md`, because a new
  session has an empty disk. A ChatGPT plan cannot be used from here. $10 and $3 are estimates.
- Free pictures (same request): `tools/pictures.py` asks Wikimedia Commons, then Openverse, and takes only CC0, public domain, BY and BY-SA. Cutting out uses the model BEN2 (MIT, 223 MB, checked by
  SHA-256, 4.6 GB of memory): good for one thing that stands clear of its background, bad for a pile of things, and then it says so. BiRefNet needed 10.5 GB, more than the sandbox has.
- Previews (December 2026, asked for by the owner): the build's folder goes from GitHub to
  Vercel as plain files, so it works during a session, after every published part.
  Not through Vercel's Git connection: it refuses commits of private repositories by
  others than the account's members, and the team commits as "EverLoop". Only the owner
  starts one; the key is `EVERLOOP_VERCEL_TOKEN` in `.env`. Previews are public: the owner
  asked for it on 2026-12-23, after Vercel's sign-in locked them out (the browser had
  another Vercel account than the key). New projects get `ssoProtection: null`; one that
  is protected already is only opened by the owner's click or `preview --public`. The
  first deployment of a project always counts as production, so
  `everloop-<build>.vercel.app` is open too. The state is in `.everloop/topics/<name>/preview.json`. Vercel's free
  plan forbids commercial use.
- The office opens with the EverLoop sign (December 2026): it is drawn, the name comes out beside
  it, and the sign becomes a window that one goes through into the office. The owner chose it
  out of five on a temporary page. It replaced "Clock in, clankers", a joke with a yellow door and tin heads,
  and two rounds of other jokes: the owner wants it "professional looking". The sheet is also the loading
  screen, waits until the room is drawn, and shows when the server does not answer. Any key or
  click skips it, and with reduced motion there is none. A script in `app/layout.tsx` sets day or
  night before the first picture, so that the sheet does not change its color.
- README (December 2026, the owner: "needs to look professional", like RePixel's): logo, one line
  on what it is, the film, short features. That line and the text below it are the owner's choice
  after many drafts: "orchestration" and "managed by one human" stay, jokes, slogans and the word "play" were
  rejected. The owner thinks of it as a child of The Sims and RollerCoaster Tycoon, found "a team of AI agents that
  works in the cloud" so generic that it "could be any agent", and wants their own ideas put into
  better words, not copied. The logo is a clanker with an infinity sign as eyes.
  Pictures come from a practice office with a pretend account and made-up work, never from a real
  build, which may be client work, and the README says so. Make new ones when the office changes
  a lot. The owner asked for a walkthrough GIF instead of a picture of the terminal: recorded in a
  hidden Chrome, cut and captioned with `sharp`, kept under 10 MB (camera moves cost most of it).
  The film replaced the picture at the top (the owner, December 2026: "just a single image, doesn't show anything").
  GitHub plays only videos that were uploaded to it, up to 10 MB on a free plan, and removes a video tag that points to a
  file of the repository. So the README has the address of a smaller copy, attached to issue 1 (closed; do not
  delete it). That copy begins with a picture of the building, because GitHub shows the first picture until somebody presses play. No badge for something that does not exist, such as CI or a release.
- Computers in the office (same request as the previews): a click shows the pictures, files, commands
  and pages of that person. They come from the steps that the office loads anyway: no model call,
  no live video. Only png, jpeg, gif and webp are served. Watched again, a computer
  shows only what was there at that moment.
  It is a small desktop that can be used (December 2026; the owner found it "a wack ux" to scroll
  down for a picture: "a real mini computer", minimize one and open another): four programs in a
  dock, windows that move, change their size, are put away and lie side by side. `world/computer.ts` has
  the rules for windows (tested), `ui/Computer.tsx` draws them, `ui/programs.tsx` is what is in them.
  Every button there does something: no menus for show. How a computer was left is kept until the page
  is loaded again. Below 560 px there is one window at a time.
  They look like a real desktop (the owner: "like a realistic computer background"): a photo,
  a menu bar, programs, and what they look at in windows. `scene/desktop.ts` draws it in the room
  and as the small picture on a person's page, with the same dock and menus as the real one.
  The team often puts many screenshots on one pure red or magenta sheet to
  compare them (134 of 234 pictures in the first build session); `world/sheet.ts` cuts those
  apart, one window each, and "Full size" still opens the sheet. `public/desktop.jpg` was made
  with own code: do not replace it with a wallpaper of Apple or others, the repository is open source.
- The owner approved the open web for builds only; research keeps its allowlist.
  The team never puts anything online. Option B (three versions, a taste profile, a
  nightly job list) was offered and not chosen.
- Rules per role (December 2026, asked for by the owner), e.g. which frameworks to
  use. They hold for managers and ready-made roles on every floor; an agent the owner described
  has its job text, and house rules hold for everybody on one floor. They outrank the prompts except on money, safety and honest results.
  `building/rules/developer.md` and the icon rule in `building/rules/designer.md` are an adapted copy
  from the owner's private okf-context-library (tech stack, ground rules); its Docs
  folder habits were left out, because the team keeps its plan in memory.
  The owner chose the other designer rules (from published design guides) and Turso
  as the database, and had the manager and researcher rules added from published
  guides for agent teams. Rules only say what `prompts/` does not say already.
- EverLoop as a website (December 2026, asked for by the owner: "exactly the same. The only difference is I can run it in Vercel", no demo, nothing
  left for later). So there is no second version of anything: the same page, `src/` and `server/` run in the visitor's browser, on stand-ins for Node, and
  a change to the app is one for both. Keep it so: ask `siteOf()` or `SITE` only where a browser cannot do it. That is the case for the sign-in
  with `ant`, the key from Google ("Web application" with `<site>/google`), whether a preview is open, and three lines of `doctor`. No database, no accounts, and no keys at Vercel except those for one click at Google, below.
  Anthropic answers browsers only for `/v1/messages` and `/v1/models` (checked in December 2026), so agents, environments, sessions, memory stores,
  deployments, vaults, files and skills go through the relay in `vercel.json`, which passes on the key and drops cookies, origin and referrer. The owner knows that Vercel's
  rules do not allow proxies, and wants to ask them before many people use it.
  A new import from `node:` needs its stand-in in `office/web/node/`; `npm --prefix office run web` fails without it. `tests/web.test.ts` compares the stand-ins with the real ones.
  `sherpa-onnx` for browsers uses one processor only (1.9 seconds for a short sentence), so `models.ts` does the same with ONNX Runtime: about 1.3 seconds, natively 0.6. Its threads need the two
  `cross-origin` headers. A private window of Safari keeps no Blob, so files are plain bytes there.
- One click for YouTube and Colab (December 2026, asked for by the owner, who found the manual way "crazy long", above all for brand channels): whoever runs the website makes
  a key at Google for all visitors, as settings at Vercel. The owner wants no server to run, and rejected a posting service in between (Zernio).
  Google wants the secret kept out of browsers, so `api/sign-in.ts` adds it; it stores nothing, and answers only at the production domain, where Google brings people back. The
  sign-in stays in the visitor's browser, marked `shared` in `youtube.json` and `google.json`. The manual way stays, as a quiet line below the button (the owner: "very classy"), and is the only one on a
  computer or without the settings. They are two connections, because a brand channel is an account of its own while the GPU hours belong to the person; Colab is offered once, right after YouTube (`ColabToo`).
  They are also two clients in one project, because Google says one for the app and another one for agents: `ever-loop-website` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) and `ever-loop-agents`
  (`GOOGLE_AGENT_CLIENT_ID`, `GOOGLE_AGENT_CLIENT_SECRET`, with the box for AI agents). The app is called `EverLoop`, its project `everloop-519222`. Google ends everything of one project at once, so
  disconnecting one leaves the sign-in at Google while the other is connected (`keyInUse`).
  Anthropic renews the one for Colab while no page is open, through `<site>/sign-in/colab`: a vault credential with `token_endpoint_auth: none`. Checked with made-up tokens on 2026-12-29: it reaches that
  address and sends a form. So only there, and only for a renewal, a request without `sec-fetch-site` is let in. The address and the client id of a credential can never be changed, so keep that address.
  Until Google has checked the app it lets in 100 people in total for YouTube, ever; the permission for Colab is not sensitive and needs no check. Google wants a domain of one's own for it, not `vercel.app`. The text for the check says exactly
  what `src/posts/youtube.ts` asks YouTube for: change it, `/about` and `PRIVACY.md` together with that file, and ask for no further permission without a new check.
- Budget ceilings and the one-schedule rule apply across all floors.
- Polling instead of webhooks (no public endpoint).
- Tool permission default `always_allow` (unattended runs must not stall;
  sandbox has no secrets). Configurable per tool.
- Defaults: $20 per session, $20 per day (so one session at its full cap fills a day) (raised from $10 by the owner after the
  first session), $250 per month (the owner's Console limit is $250). The default
  weekday schedule no longer fits the month; it is off. Budget layers: Console organization limit > session cap > schedule math >
  preflight (with reservation for scheduled runs still to come) > prompt.
- The agent cannot see its session id; it uses a UTC label
  (`date -u +%Y%m%d-%H%M`) for journal files and records.
- GPU time (December 2026, asked for by the owner: use the GPU hours of a Google subscription that
  "are already included and going to waste"). It must work for anybody with any plan, from the
  app, so nothing is about the owner's plan (Google AI Pro): the app reads the tier from Google and asks
  for the exact plan, because Google does not name it. One place in the office and one in the live
  screen, "Google Colab" under "Accounts", for the whole building, in four steps that go on by themselves. Everybody makes
  a key of their own at Google, or uses the one of the website (one click, above). It is allowed although it is
  no `gpu_monthly_usd`, because Google stops when the units are used up. The owner's monthly limit is softer:
  `watchMachines()` checks it before a session and once a minute while something is open (every 15
  seconds on its page), stops machines of ended sessions and tells the team once. So automatic
  sessions get no GPU. Only machines named `everloop-` are stopped. Use is counted from the steps of
  sessions with measured rates, and the app says that it is an estimate. A session starts also when
  Google does not answer; the team is told that it has none. Without a connection, the
  instructions and requests are the same as before (compared).
- AI media (December 2026, asked for by the owner, who has credits at Google AI Studio: "choose for this agent, use this provider";
  approved as a clickable draft). Google is the first service, more come later, each only after the owner's yes (fal is the likely second). One
  more means its offers in `offers.ts`, checking a key in `src/media`, and making things in `tools/media.py`; choices are by offer, so agents can mix services.
  The owner was told that Google's cap reacts up to 10 minutes late and is not exact, and wanted it anyway; it is off until they connect a key, and
  the page says where the real lock is. Money of its own beside the cap: each job gets an amount (`mediaUsd`), which counts
  as spent until the session ended and its list was read. `tools/media.py` writes a call down before it asks and refuses what is
  too expensive; costs are computed again with our prices. A session without an amount gets no key, unless its narrator is from ElevenLabs; one that plans does, so that the same
  session can go on after the yes. Without a connection, or for whoever does not use it, instructions and requests are the same as before (compared).
- Who speaks in a video (December 2026, the owner: "maybe we can select if we want a narrated video which uses ElevenLabs or
  uses the audio that comes with the clips", and left the way to us): one question in a new job, "Who speaks?", a narrator or the
  clips themselves (`build.speaks`), only on floors for videos where somebody uses AI media (`asksWhoSpeaks()`). One chooses a voice,
  not a service: all voices are in one list, with a button to hear them. Google's come with the key for clips and are paid from the
  amount of the job; ElevenLabs needs its key in the vault, only by a click, and takes credits, so letters are counted
  (`LETTERS_PER_START`, named in the question). Going on with a session gives no new letters, an answer to a job does. The
  voice itself stands in the allowance, not in the instructions, so another voice needs no update of the team. The narrator is made
  before the clips, because the length of a sentence decides the length of a shot. Clips cannot keep a voice from one to the
  next, and Google has no switch to turn their sound off, only words in the description. Jobs without an answer are told nothing about it.
- How a video is made (December 2026, the owner wants "AAA" videos where people do not notice the AI; approved as a list): idea, script, sound, pictures of
  every shot, clips, cut, two checks, the owner. Every step is cheaper than the next one, and nobody checks their own work: pictures are
  looked at by somebody else before any clip is made, the finished file is measured, and a fresh agent that knows nothing of the plan says where it would stop watching. Weak parts
  go back twice at most. It is written by code for floors with somebody for videos, because the job texts of agents are copied into a floor's file when
  they are hired; all other instructions stay the same (compared). Facts are not checked (the owner: "might be a fictional
  video"), unless a job asks for it and a Researcher is on the floor. Do not bring it back as a fixed step. Agents see single pictures and
  numbers, they cannot watch or hear a video, and the app must not claim it.
- How shots are joined (December 2026, the owner: "how do they make it seamless transitions?"; five improvements after a look at how others do it, approved with "Build it"): one sheet with nine views of
  every place that is seen more than once, every cut planned in the script, sound that crosses the cuts, ends that came to rest cut off, neighbors of one place with the same light, and clips that can go on.
  Stories are told in cuts, so going on is only for one long take. What could be measured is measured (`check_video.py`): a cut is where more than half of the picture changes at once, because two shots of one
  place are too alike for the scene score of ffmpeg, and a caption that pops up is not a cut. The sources were mostly companies that sell video tools, so this is experience and nothing proven. Drafts in 360p
  and changing a finished clip by words exist at Google too, and were left out.
- "Team sees the views" (same request): off until the owner turns it on, because YouTube lets nobody but the owner and agents "expressly approved" see such data.
  Then `giveNumbers()` writes views, likes and comments of a floor's own videos, out for two days or more, to `/state/videos.md` in the notes of a job when a
  session starts; no scores, YouTube forbids them. `tidyNumbers()` deletes the note and its versions when it is turned off, after disconnecting, and after 28 days (YouTube
  wants such data renewed every 30), while the office is open. It needs no new permission at Google, but `PRIVACY.md`, `/about` and the text for the check name it.
- The phone (December 2026, asked for by the owner: "call in like live chat with my office"). Only the manager of a session can be written to, so a second Claude (Sonnet 5.6,
  low effort, through the Messages API) answers for the person from their notes. It has no tools. It may
  propose a text for the manager (`<pass_on>`), and only the owner's click sends it: `messageSession()`
  while the team works, else `extendDirection()`, which adds to the direction in force instead of replacing it.
  It is the one thing in the office that costs money without a yes each time, because a text is about a
  cent. So the server refuses when the day or the month has no 5 cents left, counting the reserve of running
  sessions; the owner's yes adds an amount for that day (`allowPhone`), never above the month. An answer
  that breaks off counts as the most it can have cost. The greeting of a call is not made by a model.
- Voices (same request: "I have an ElevenLabs subscription also needs this to work on none macs"):
  ElevenLabs if connected, else free ones that run in the office's server through `sherpa-onnx-node`
  (Supertonic to speak, Moonshine to listen, English only, 287 MB, checked by SHA-256). Without credits the
  free ones step in. EverLoop cannot enforce a limit on ElevenLabs' credits, so the page asks for one on the key.
  When somebody breaks in, what was really heard of the answer is told to the model.
- Posts (December 2026, asked for by the owner: a "social media manager" that posts, "super safe", without a ban and
  without a database to host). The team hands in a video as files (`post-<name>.json` beside it in the outputs of its session), and
  only the owner's yes in the office uploads it. No agent has a tool or a sign-in for it, and none is told more than
  how to hand in. YouTube first and directly, because Google's own interface is free and allowed: no browser automation, no
  anti-detect browser, no proxy. Once uploaded, YouTube keeps the time, so nothing has to stay on.
  At most one a day until the owner changes it. "Nobody asks" is off, needs a yes, and is only for what
  a team hands in, never for the owner's own videos. YouTube's rules behind it: the user sees and controls
  title, text and privacy; statistics are not stored (they stay in the server's memory); disconnecting deletes
  what YouTube told. An upload that broke at the very end is never repeated by itself, because it may have arrived.
  Only in the office, like the phone: a video has to be watched before the yes. A floor's build is told about it
  only when the channel is connected and the floor is chosen (`hands_in_videos`), so other instructions stay the same.
  The app is there for floors with a team for videos (`makesVideos()`, by the names of its agents) or that were chosen; on the others it
  says "Nobody here", and nothing about videos waits there (the owner, December 2026: "why can i open posts when there is no studio
  manager?"). A floor for videos hands them in from the start, unless nobody asks before they go out; "Videos for YouTube" in "Team" is the switch. Only if no floor is for videos is it on all of them, for the owner's own.
  The owner approved a clickable draft first. Next, each only after the owner's yes: Buffer for TikTok and Instagram, and a
  video team that makes pictures, clips and voices with paid services, which needs a hard limit first.
- The menu on the left (December 2026, the owner: with every new app "that menu is going to be huge", so "how on Mac you have the
  launcher"; approved as a clickable draft): four pins, "All apps", and Settings, which never moves. All floors have the same twelve apps in
  the same order; the pins are per floor, in the browser (localStorage), and start with what suits the team. An app nobody on the floor
  works with stays where it is, says "Nobody here" and opens with the way to somebody who does. A new app comes in only once it
  works: no empty icons. Left out on purpose: Pipeline, and Channels until more than one is connected. "Ideas", not "Idea bank".
- Scripts, ideas and the calendar (same request, "for a production team"): files in the outputs again, `script-<name>.json` and
  `ideas-<name>.json`, kept in `.everloop/scripts.json` and `ideas.json`. Only the manager and the script writers of a floor with a script
  writer are told about it (`hands_in_scripts`, filled in from the team), so all other instructions stay the same. A script is approved without cost;
  making the video goes through `answerBuild()` with an amount and a yes, and the approved text is sent word for word, because a new
  session does not have the files of the last one. While the team works on a plan that is not approved, it cannot be told to make
  anything: it has only the money for planning. On such floors a new job starts with "Show me the script first". The calendar only
  collects what has a date elsewhere; nothing is planned in it. In the live screen, approving a plan does not mark its scripts.
- Other GPU providers: only `local-sim` implemented. Modal and Salad are refused by config
  validation until implemented with provider-side hard caps.

## Progress

Built and tested locally (December 2026): the phase 1 CLI, budget layers,
memory, harness with EXP-0001 and offline demo, then the team version
(manager, researchers, developers, topics, steering, exploration, results
repository) and the live screen. `npm run check` runs 300 TypeScript (one of them only with Godot) and 45
Python tests, `npm --prefix office run check` 131 more.

The website (December 2026) was compared with the version for a computer, both with the same pretend services: 118 answers of the
server, every request that was sent, 28 pages and their pictures, in Chrome; the main steps also in Safari's engine. What differed were
random ids, times and what is listed above. Live since 2026-12-28 at https://everloop.sebastiansol.com and https://ever-loop.vercel.app (Vercel project `ever-loop`).
It was built on a branch `remote-build`, and became `main` on 2026-12-29, when the owner had tried it and said that it works perfectly. So there is one version for both, a computer and the website,
and every push to `main` puts the website online (Vercel's production branch). `main-lts` is `main` from before, a copy that the owner wants to keep: never change it. Not tried: Firefox, Windows.

One team for each floor and the page for a job (December 2026) are tested with a pretend account only, also by clicking through them in Chrome, and with a
workspace of the version before: its sessions go on with their own agents, its jobs keep their notes. Not known: whether a team that reads the job from its notes works as well as one that has it in its
instructions; the owner's first job will tell. On the website, a job with files attached could not start before that (no `/tmp` on the disk in the browser).

How shots are joined and clips that go on (December 2026) are tested with a pretend Google and with films made by ffmpeg; of two clips cut by the recipe the check had nothing to say about the cut, and of the same
two put together without it, it named the stopped movement and the doubled pictures. No clip of Google has gone on yet.

The eight steps of a video, the check of a finished one and "Team sees the views" (December 2026) are tested with a pretend account and with films made by ffmpeg.
No real team has worked this way yet. Not known: whether ffmpeg is in Anthropic's sandbox from the start (their own examples use it without installing it).

Games (January 2027) are tested with a pretend account, also by clicking through them in Chrome, on a computer and on the website. `games.py` was tried with the real Godot 4.8, but on a Mac and with a tiny game: set `GODOT` and
`GODOT_WEB` to run that test, which is skipped otherwise. No real team has made a game yet. Not known: how fast Godot and a browser are in the sandbox without a graphics card, whether its memory is enough for both,
whether GitHub and Vercel take the 32 MB of `index.wasm` in a real session, and what a game costs.

Drawn ideas (December 2026) are tested with a pretend account and a pretend Google, also by clicking through them in Chrome, on a computer and on the website. The instructions of all other teams did not change by a
word (62 texts compared). Not known: whether Google's model designs a page as well as ChatGPT did (never compared), what it costs, and whether a team gets from the picture to the same page.

Three first screens, picking one, the check of a page and free pictures (December 2026) are tested with a pretend account, also by clicking through them in Chrome, on a computer and on the website. The
search and the cutting out were tried for real, but on a Mac. No real team has worked this way yet. Not known: what the first screens cost, whether the sandbox has the memory for cutting out next to a
browser, and whether sites get better; the owner's first job will tell.

The page of a result (December 2026) is tested with a pretend account only, also by clicking through all its kinds in Chrome, on a computer and on the website. No real manager has
written a `result.json` yet.

Changing a floor (December 2026) is tested with a pretend account only, also by clicking through it in Chrome.

One click for YouTube and Colab is live and works with real accounts: the owner connected all seven accounts on the website on 2026-12-29, YouTube and Colab with one click each, both clients of the
project at Google being theirs. Not known: whether Google approves the permission for YouTube (not asked yet), and how Anthropic's renewal of the sign-in for Colab goes in a real session. A headless
Chrome that is attached to the shared worker cannot reload the page; that is the tool, not the website.

Backup, the key file, going back, starting fresh and the new building (December 2026) are tested with a pretend GitHub and a
pretend account, also by clicking through them in Chrome: every file came back the same. Nothing was sent to the real GitHub yet; not
known for sure is whether its contents endpoint takes the first file of an empty repository (its documentation does not say).

AI media (December 2026) is tested with a pretend Google and a pretend account only, except for the key, which the owner entered on the website on 2026-12-29. Their
first real try, the same day, did nothing and said nothing (see `Api-Revision` above); it was fixed and has to be tried again. "Try whether it works" is
a picture for $0.03, because the owner found a clip for $0.21 too expensive for a test. It does not show whether clips can be fetched.

Narrators (December 2026) are tested with a pretend Google, ElevenLabs and account only: no real voice was made or heard. Not known: how
long a text Google's speech takes at once (the program stops at 4,000 letters), and how many credits a letter costs at ElevenLabs.

Posts (December 2026) are tested with a pretend Google and a pretend account only: the owner reached
Google's sign-in page with a real key on 2026-12-27, which refused their brand channel. With one click it worked on 2026-12-29. Nothing
was uploaded yet, and no team has handed in a video.

The menu with pins, scripts, ideas and the calendar (December 2026) are tested with a pretend account only: no real team has handed in a
script or an idea yet.

The phone (December 2026) is tested with a pretend account and a pretend ElevenLabs; the free voices are real:
downloaded, and a call held with recorded speech in Chrome on a Mac. Not tried: a real answer from Claude, a real
ElevenLabs key, a real microphone beside loudspeakers, Windows and Linux.

Floors, agents of your own, skills, several sessions at once and the building in the office
(December 2026) are tested with a pretend account only. The instructions of the
existing agents are word for word the same as before (compared). The research and exploration
teams still wait for an update because of earlier changes to rules and prompts. No agent of
the owner's own and no job has been through a real session yet.

Accounts (December 2026) work with real keys on the website (2026-12-29). The browser sign-in with the real `ant` was not tried.

GPU time (December 2026) is tested with a pretend Google and a pretend account only, except for
signing in, which the owner did on 2026-12-29. No agent has used a real machine. The first real try, the same day, ended with
"error 400", because the machine was described in the wrong form; it was fixed and has to be tried again.

The video-upscaling team was provisioned on 2026-12-21 and read back to verify
it (provision, status, memory and agents work live). The owner started the
first session on 2026-12-22 (UTC) with a $10 cap; `run` and its live log work.
It stopped at the cap ($10.55) with EXP-0001 supported and EXP-0002 and
EXP-0003 refuted. On the owner's yes, `everloop continue --wrap-up` finished it
the same evening for $1.15 more ($11.70): brief written, EXP-0003 reviewed
(deciding numbers recomputed from the published raw data and confirmed),
everything pushed to `ever-loop-results`. So `continue`, `brief`, `watch` and
publishing work live. Costs are in docs/budget-management.md. The new system
prompts (leaner manager, living brief) have not been through a research session
yet, because a continued session keeps its old ones; compare the next one with
those numbers. Not yet done (needs the owner's approval in that conversation):
any schedule.

The owner ran the first build session on 2026-12-22: `fernando-solano-website` (Next.js),
finished on its own after 199 minutes for $44.89 of $45.45, published in
`ever-loop-results`. So builds, the designer and the tester work live. Not known yet:
whether files of an idle session survive for days (the instructions cope with an empty
disk). Its preview, the first real one, was built by Vercel on 2026-12-23 (made while
previews were still protected; opening it to anyone is tested with a pretend Vercel only).

The owner ran two exploration sessions on 2026-12-22 (UTC): $5.24 in 12 minutes
and $6.11 in 15 minutes, each with a $20 cap, nine ideas together. Both ended by
themselves: the instructions ask for few ideas and few rounds, and the manager
allowed each researcher 15 to 25 pages "because the budget is small". The team
thinks of ideas first and then searches whether they exist: 250 searches, but
only 15 different arXiv papers opened, and 50 of 122 page loads failed, mostly
`too_many_requests`. The owner finds the result random and wants ideas that
start from strong papers worth implementing. Exploring was rebuilt for that
(paper tool, rounds, marks). The first session that way, on the same day: $20.03 in
30 minutes, cut off at its $20 cap, 600 papers seen, 28 read properly, eleven new
ideas. Message headlines work live.
`tell`, `stop`, `continue --add`,
`schedule --apply` and the live screen's actions on a running session are tested
with a fake client only; the live screen has read the finished real session.

Offline validation of EXP-0001 (see docs/research-methodology.md): passed
narrowly (0.53 of tiled work saved on static scenes); zero reuse under noise
and varying compression; tiling costs 4.6× full-frame on CPU. Next
experiments are in `building/topics/video-upscaling/memory-seed/state/backlog.md`.
