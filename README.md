# EverLoop

An open-source autonomous lab built on Claude Managed Agents. You choose a
topic to research or describe something to build or write; a small team of agents works
on it in Anthropic's cloud, with your computer off. Finished work goes to a results repository, and
everything the team learns is kept for the next session. Every session has a
hard spending cap.

The first topic is efficient AI video upscaling on 4-8 GB consumer GPUs for
[RePixel](https://github.com/juansebsol/re-pixel).

> Status: early. The first research session has run in the cloud from start to
> finish. See [ROADMAP.md](ROADMAP.md).

## How it works

A **topic** is one line of research. A **session** is one work shift on it:

1. The **manager** reads the topic's memory and your latest direction, and
   decides what to do.
2. **Researchers** read papers, documentation and data, and write cited briefs.
3. **Developers** implement and run the experiments.
4. The manager checks the raw results and decides for each one: **keep** it,
   **explore** it further, or **drop** it.
5. Kept work is published to the results repository. Notes, decisions and the
   next step go to memory, and the sandbox is discarded.

A session has no fixed length. It ends when the team is done or when the
money cap is reached; the team is told to aim for about 90 minutes. Between
sessions nothing runs and nothing is charged. The next session starts when
you run one, or on a schedule if you turn that on.

These are the teams you start with. Each works on a [floor](#floors) of its own,
and you can change them or add others:

| Role | Default | Can |
|---|---|---|
| Manager | 1 × Opus 5.6 | everything below, give out tasks, publish |
| Researcher | 2 × Sonnet 5.6 | search and read the web, write briefs; cannot run code |
| Developer | 2 × Opus 5.6 | write and run code, fetch documentation |
| Designer, for builds | 1 × Opus 5.6 | decide how it looks and reads, make sketches, judge finished screens |
| Tester, for builds | 1 × Sonnet 5.6 | try out what others built, as its user would; changes nothing |

What each role must always do, you decide in [your own rules](#your-rules-for-each-role).

## Floors

EverLoop is a building, and every floor has a team with one kind of work. It starts
with two: **Websites** and **Research**. Add as many as you like, for example one for
marketing. In the live screen: "Team and settings", then "Floors". In
[the office](#the-office): click "Add a floor" beside the building.

- **A new floor** starts with a ready-made team (websites and apps, marketing,
  reports) or with a manager alone.
- **You put the team together.** Take a ready-made role, or describe an agent in your
  own words: its name, its job, and what it may do (search the web, write files, run
  programs). A floor has one manager and up to 12 others.
- **Every agent has its own model and thinking level.** The prices stand beside them,
  from Haiku 5.5 to Fable 5.2.
- **Floors work at the same time**, and one floor can have several jobs under way. Each
  is a session with its own hard cap. A session at work counts as if it had already
  spent its whole cap, so together they stay within your limits for the day and the month.
- **Clocked in or clocked out:** a floor that is clocked in can spend money right now.
  One that is clocked out costs nothing.
- **Limits:** you set how much all floors together may spend in a day and in a month
  ("Spending limits", or "Change the limits" in the office's building view), and you choose
  an amount each time you start something. When the daily limit is reached, nothing new
  starts until midnight, unless you allow it for that one session.
- **Closing a floor** keeps what it made, and you can open it again.

```bash
npm run everloop -- floors                                       # who is at work, what each floor spent
npm run everloop -- floor new "Marketing" --team marketing
npm run everloop -- floor hire marketing "Trend spotter" --job "Finds what people in the trade talk about" --can web --model haiku-5.5
npm run everloop -- floor change marketing copywriter --model sonnet-5.6 --effort low
npm run everloop -- models                                       # what each model costs
npm run everloop -- limits --daily 60                            # of the whole building
```

A floor is a file, `floors/<floor>.yaml`. Teams plan, make and check things. They have
no logins, so they cannot post, send or buy anything: a marketing team hands you the
finished posts.

## Quick start

Requirements: Node 24+ (Node 26 via `mise` is configured), and Python 3.10+
for the offline demo.

```bash
npm install
npm run setup:python     # local venv for the experiment harness
npm start                # the live screen
```

Nothing is installed outside this folder. The **live screen** shows the running
session (time, cost, cap, how long the money lasts, what each agent is doing)
and has menus for everything: move with the arrow keys, choose with Enter, go
back with Esc. There is nothing to memorize. It asks before anything that lets
a session spend more. Closing it does not stop a session.

Everything is also a command, for scripts or if you prefer typing:
`npm run everloop -- <command>`. Look around without cost:

```bash
npm run everloop -- doctor                   # checks the setup
npm run everloop -- topic                    # your topics
npm run everloop -- prompt                   # the manager's instructions
npm run everloop -- run --dry-run            # the exact request, not sent
npm run everloop -- demo                     # the first experiment, on your computer (about 2 minutes)
```

Then with an Anthropic account:

```bash
ant auth login                    # or: export ANTHROPIC_API_KEY=...
npm run everloop -- provision                # free: creates the team and its memory in your account
npm run everloop -- run --cap 5              # billed: one session, stopped at $5
npm run everloop -- brief                    # what happened, even if it was cut off
npm run everloop -- continue --wrap-up       # billed: let a session that was cut off finish up
```

A topic's agents are created once and used by all its sessions. A new
topic gets its own, because their instructions contain its goal.

## Steering the research

| You want to | Command |
|---|---|
| Focus the next sessions on something | `npm run everloop -- steer "Focus on noisy footage"` |
| Correct the session that is running | `npm run everloop -- tell "Skip the GPU question"` (`--now` interrupts) |
| Work on something else | `npm run everloop -- topic new battery-life --goal "Find out what drains laptop batteries"`, then `npm run everloop -- topic switch battery-life` |
| Go back | `npm run everloop -- topic switch video-upscaling` (its memory was kept) |
| Get suggestions for topics, starting from recent papers | `npm run everloop -- explore`, then `npm run everloop -- ideas` |
| Say which ideas you like | `npm run everloop -- ideas IDEA-001 --like` or `--dislike`, with `--note "why"` |
| Research a suggestion | `npm run everloop -- topic new --from IDEA-001` |
| Go on with a session that stopped, up to 7 days later | `npm run everloop -- continue --add 10` |
| Start although today's limit is used up | `npm run everloop -- run --ignore-daily` |

Exploration is a separate topic with its own team. It starts from recent papers,
only proposes and never starts research by itself. Set it up once with
`npm run everloop -- provision exploration`.

## Build something

For work that is not research: a website, an app, a tool. In the live screen,
choose "Start something", then "Build something":

1. **You describe it**: type or paste your prompt, and optionally attach a folder
   with a logo, texts or photos. Choose what it may cost at most.
2. **The manager takes over.** It writes a plan with a checklist of what "done"
   means, and gives each piece of work to the right role.
3. **The team works**: researchers find out what is needed, a designer decides how
   it looks, developers build it part by part, and a tester who did not build it
   tries out every part, in a real browser for websites. Only then does it count
   as done and is published.
4. **You get** the code with instructions to start it, pictures and a brief, which
   also lists what the manager decided for you. Say what should change, and the
   team goes on.

It needs nothing from you in between. If you would rather see the plan first,
choose "Show me the plan first" (`--ask-first`): the team then stops after
planning, and builds only after your yes, for the amount you choose then.

The code goes to `builds/<date>-<name>/` in the results repository, or to a
repository of its own, which is better for work you hand over.

Good to know:

- Nothing is ever put online by the team. You publish the result yourself.
- Unlike research, a build may open **any website**. Whatever the team can read
  could in theory leak through a malicious page: your attached files and the
  repository it publishes to. Attach nothing confidential, and give work for a
  client its own repository.
- iPhone and Mac apps can be written but not run there; test them on your Mac.
- Settings and files stay in `builds/`, which Git ignores.

The same as commands: `npm run everloop -- build --help`.

### See the website

"Preview it in the browser", in the menu of a build, puts the website on
[Vercel](https://vercel.com) and gives you a link. It works as soon as the team has
published a first part, also while it goes on building, and costs no credits.

Anyone who has the link can open it, without an account. The website also gets a short
address, `everloop-<build>.vercel.app`, which someone could guess. To close a preview to
others, turn on Vercel Authentication for its project at Vercel, under Deployment
Protection; EverLoop leaves it that way until you choose "Let anyone with the link open it".

Once, before the first preview: create a key on
[Vercel's token page](https://vercel.com/account/tokens) and put it into `.env` as
`EVERLOOP_VERCEL_TOKEN=...`. The key stays on your computer; the team never gets it.
Vercel's free plan is for personal use, paid client work needs its paid plan. It
works for Next.js, Nuxt, Astro, SvelteKit, Gatsby, Vite and plain HTML.

## Your rules for each role

What a role must always or never do, such as which frameworks to use, stands in
`rules/<role>.md`, one file each for the manager, researchers, designers,
developers and testers. In the live screen, "Rules for the team" under "Team and
settings" shows them, adds one, removes one or opens the file. As a command:

```bash
npm run everloop -- rules developer
npm run everloop -- rules developer --add "No cookies without asking the visitor first"
```

- They hold for every topic and build. The manager also gets the rules of its
  team, so that it plans with them.
- They outrank the other instructions, except those about money, safety and honest
  results. They are still instructions: a model can get one wrong, and is told to
  say so when it cannot keep one.
- New rules reach the team with its next update, which is free and offered before
  the next session. A session that already started keeps the rules it began with.
- The files are part of this repository. Rules you add are public if it is.

## Results repository

One private repository for all topics and builds, for example `ever-loop-results`:

```
README.md                          one row per topic
topics/<topic>/README.md           where the topic stands, best results
topics/<topic>/experiments/<id>/   code, data and write-up of work worth keeping
topics/<topic>/dropped.md          what did not work, and why
topics/<topic>/reports/            one brief per session
ideas/                             shortlists from exploration
builds/<date>-<name>/              something the team built, with a README
```

To connect it:

1. Create a private GitHub repository **with a README** (an empty one has no
   branch to push to).
2. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new?name=EverLoop+results&expires_in=90&contents=write)
   (the link fills in the permission "Contents: Read and write"). Under
   "Repository access" choose "Only select repositories" and pick **only that
   repository**.
3. Put the token in `.env` as `EVERLOOP_GITHUB_TOKEN=...`. Git ignores that
   file.
4. Set `results_repository` in `lab.yaml`, then run `npm run everloop -- doctor` and
   `npm run everloop -- provision`, so the manager knows about the repository.

The team commits there as "EverLoop", not under your name.

Without it, everything still works: results stay in memory and in the session
outputs, which `npm run everloop -- sync` downloads.

## The office

On trial: your building in 3D, in your browser. From outside you see every floor, with
light in the windows of those that are clocked in, and what the whole building spends.
Click the name of a floor beside the building to go there: it opens, and the team is there as little people. You see
who works on what (the lamp on their desk is lit), they walk over to each other to talk,
and a click on a person or a bubble shows everything they said. Write to the team in the
bar at the bottom. All menus of the live screen are there too. Drag to turn the room,
scroll to get closer.

The building comes in four designs: Brick works, Timber house, Bronze tower and Stone
hall. Choose one under "Team and settings", "Building design"; floors and teams stay as
they are. The people on the plaza and the roof are only decoration, and
are gone while a floor is open.

The team comes in five styles: Animated film, Art toys, Oversized, Wooden figures and
Clankers. Choose one under "Team and settings", "How the team looks".

Click a computer to see what is on it: the pictures someone looked at, the files they
wrote and the commands they ran. It changes while they work, and costs nothing.

```bash
npm --prefix office install   # once
npm --prefix office start     # then open http://localhost:4310
```

Looking is free. Under "Read", "All sessions", you can watch any session of the last weeks
again. The office only answers your own computer, uses the same limits as the
CLI, and asks before it spends anything. Closing it does not stop a session.

## Commands

| | |
|---|---|
| `run`, `explore` | Start a session (`--cap`, `--ignore-daily`, `--dry-run`, `--no-watch`, `--no-repo`) |
| `continue` | Finish up a stopped session, or give it more money |
| `watch`, `tell`, `stop` | Follow a running session, send it a message, or stop it |
| `topic`, `steer`, `ideas` | Choose what is researched |
| `build` | Have something built: `new`, `plan`, `change`, `continue`, `approve` |
| `preview` | See a build's website in the browser |
| `floors`, `floor` | All floors; one floor and its team: `new`, `set`, `hire`, `change`, `dismiss`, `close`, `open` |
| `models`, `limits` | What each model costs; how much all floors together may spend |
| `rules` | Your own rules for each role |
| `brief` | What one session did |
| `report`, `status` | The whole topic; team, budget and recent sessions |
| `experiments`, `results`, `memory` | Look at records and notes |
| `sync` | Copy memory and session outputs to this computer |
| `costs`, `schedule`, `pause`, `resume` | Spending and automatic sessions |
| `init`, `login`, `doctor`, `provision`, `prompt`, `agents` | Setup |
| `demo`, `providers`, `schema` | Offline demo, GPU catalog, record schema |

Commands use the active topic unless you name one. `npm run everloop -- <command> --help`
shows the details.

## Safety

- The per-session cap is enforced by Anthropic for the whole team, not by
  instructions. EverLoop also checks your daily and monthly ceilings before
  every manual start. What cannot be guaranteed is written down in
  [docs/budget-management.md](docs/budget-management.md).
- The team works only in Anthropic's sandbox, with no route to your computer. For
  research the network is an allowlist; for builds it is open. The GitHub token never enters the sandbox and
  reaches only the results repository.
- Research subjects such as RePixel are read-only; changes are proposed as
  patches.
- Experiments are pre-registered, evidence levels are explicit, and the
  manager reviews raw results before anything is published.
- No paid GPU provider is enabled, and none will be without a provider-side
  hard cap and your approval.

## Development

```bash
npm run check            # typecheck, TypeScript tests, Python tests
```

Docs: [architecture](ARCHITECTURE.md) ·
[agent lifecycle](docs/agent-lifecycle.md) ·
[budget management](docs/budget-management.md) ·
[research methodology](docs/research-methodology.md) ·
[infrastructure](docs/infrastructure.md).
