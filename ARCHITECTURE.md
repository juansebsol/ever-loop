# Architecture

EverLoop is a small command-line program plus a set of resources it creates
in your Anthropic account. The research itself runs entirely on Anthropic's
infrastructure (Claude Managed Agents). Your Mac is a control panel: you use
it to configure, start, watch and read research, and it can be off while
research runs.

```mermaid
flowchart LR
  subgraph Mac["Your Mac (only while you use it)"]
    CLI["everloop CLI (TypeScript)"]
    CFG["building/ (git-ignored): lab.yaml, floors, rules, topics, builds; and prompts/, skills/, research/*"]
    LOCAL[".everloop/ (git-ignored): resource ids, memory mirror, session outputs"]
  end
  subgraph Anthropic["Anthropic: Claude Managed Agents (runs while the Mac is off)"]
    AGENT["Agents (versioned): a manager and the team of its floor"]
    ENV["Environment: cloud sandbox template, limited networking (open for builds)"]
    MEM[("Memory store: research memory")]
    FILES[("Files API: harness, or files for a build")]
    DEP["Deployment: cron schedule (optional, off by default)"]
    SES["Session: the team in one fresh container, one hard budget cap"]
  end
  subgraph External["External (optional)"]
    WEB["Allowlisted research hosts: arXiv, GitHub, Hugging Face, ..."]
    GH[("GitHub results repository (optional)")]
    COLAB["Google Colab: GPU time of the owner's plan (optional)"]
    MEDIA["Google AI Studio: clips, pictures and music (optional)"]
    XI["ElevenLabs: voices for a narrator (optional)"]
    YT["YouTube: the owner's channel (optional)"]
    GPU["GPU providers: Modal, Salad, home RTX 3070 (disabled)"]
  end
  CFG --> CLI
  CLI -- "set up, before a session" --> AGENT & ENV & MEM & FILES
  CLI -- "run, watch, tell" --> SES
  CLI -- "schedule --apply" --> DEP
  DEP -- "fires on cron" --> SES
  SES -- "mounts" --> MEM & FILES
  SES -- "web_search, web_fetch" --> WEB
  SES -- "git proxy, token never enters the sandbox" --> GH
  SES -- "MCP, the sign-in stays in a vault" --> COLAB
  CLI -- "plan, machines, limit" --> COLAB
  SES -- "tools/media.py, the keys stay in a vault" --> MEDIA & XI
  CLI -- "a video, after the owner's yes" --> YT
  CLI -- "steer, sync, report, ideas" --> MEM
  CLI --> LOCAL
  CLI -. "trusted job specs (Phase 3)" .-> GPU
```

## What runs where

| Where | What | Needs |
|---|---|---|
| **Your Mac** | `everloop` CLI: validates config, provisions resources, starts and watches sessions, enforces budget preflight, downloads outputs, mirrors memory, renders reports. The offline demo and all tests. | Node 24+, Python 3.10+ for the demo. Nothing runs in the background. |
| **Anthropic** | The agents (Opus 5.6 and Sonnet 5.6), the sandbox container where their tools run (bash, files, web), the memory store, uploaded files, the session event log, scheduled deployments, budget enforcement. | An API credential; Managed Agents beta access. |
| **External** | The web (allowlisted hosts only for research, any for builds). Optional: one GitHub repository for results (fine-grained token, that repository only), Vercel for previews of websites, Google Colab for GPU time, Google AI Studio for clips and pictures, ElevenLabs for voices, and your YouTube channel. Later: GPU providers and the home RTX 3070 worker, each behind its own spend cap. | Nothing until you enable it. |

There is no EverLoop server, no daemon, no local cron, no webhook endpoint
and no database. State lives in three places: your config files (git), the
Anthropic resources (memory store, files, agent versions) and a small
git-ignored `.everloop/` directory holding resource ids, downloads and videos
that wait for your yes.

## Managed Agents concepts, and how EverLoop maps to them

- **Agent**: a versioned configuration (model, system prompt, tools,
  permission policies). EverLoop creates one for each agent of a floor, for every
  topic or build: usually a manager, researchers and developers, and for builds a
  designer and a tester. Every change creates
  a new version, and sessions pin the version they ran with. Prompts are rendered
  from `prompts/`, the owner's rules in `building/rules/`, the floor and the topic's settings, and an
  agent is updated only when its fingerprint changes.
- **Skill**: a folder with a `SKILL.md`. The agent is told its name and description, and
  opens it when a task fits. EverLoop uploads the ones an agent on the team has, once for all
  topics, and again when a file changes. Each agent gets the exact version, so a changed skill
  reaches it only with an update of the team. What was uploaded is in `.everloop/skills.json`.
- **Multi-agent session**: the manager is the session's main agent and may
  start copies of the others, listed by exact version. Each gets its own
  conversation, model and tools; all share the sandbox disk, the memory mount
  and the session budget. Team members cannot start agents themselves.
  Ad-hoc agents and dynamic workflows are switched off, so a session can only
  use the team you configured.
- **Environment**: the template for each session's container (Ubuntu 24.04,
  x86_64, up to 8 GB RAM, 10 GB disk, no GPU). EverLoop uses `limited`
  networking with an explicit host allowlist, package managers allowed, MCP
  egress off unless the floor has GPU time. Builds use `unrestricted`.
- **Session**: one work shift. A fresh container every time: **nothing on
  disk survives a session**. It has a native budget (`max_list_cost`): when
  the cap is reached the platform stops the whole team (`budget_reached`).
  Events stream over SSE; history can be listed afterwards.
- **Memory store**: persistent text files mounted into the session at
  `/mnt/memory/<store>/`, with every write versioned. This is the research
  memory: the only thing a later session knows about earlier ones.
- **Files**: the trusted experiment harness is uploaded once (and again only
  when its content changes) and mounted read-only into every session. A build
  gets the files the owner attached instead.
  Outputs the agent writes to `/mnt/session/outputs/` are downloadable.
- **Deployment**: a stored session template plus an optional cron schedule.
  Anthropic starts the sessions; nothing on your side has to be running.
  Each run gets the same per-session budget cap.

## Research memory

```
/README.md                     rules for using the memory (EverLoop-owned)
/objective.md                  objective, question, constraints (EverLoop-owned)
/direction.md                  your latest direction, from `npm run everloop -- steer` (EverLoop-owned)
/state/session-context.md      budget and limits for the next session (EverLoop-owned)
/state/current.md              where the research stands, next step
/state/backlog.md              prioritized hypotheses
/state/roadmap.md, problems.md
/experiments/index.md          one line per experiment
/experiments/EXP-NNNN.json     full experiment records (schema-validated)
/failures.md, discoveries.md, decisions.md
/literature/index.md, /literature/<slug>.md
/best/implementations.md
/journal/YYYY-MM-DD-<label>.md one file per session, never rewritten
/ideas/shortlist.json          exploration topic only: proposed topics
/ideas/feedback.json           exploration topic only: what the owner thinks of them
/papers/seen.txt               exploration topic only: papers already looked at
```

Each topic has its own store. A session reads a few short orientation files first and reaches the rest
through indexes, so context stays small as history grows. History is
append-only. To avoid overwriting each other, the manager owns the shared
files, researchers write only literature notes, and developers write records
only through the harness. Memory versions are kept for 30 days by Anthropic, so
`npm run everloop -- sync` mirrors the store locally where you can commit it.

The memory of a build is smaller: `objective.md`, `direction.md`, `approval.md`
(how far the team may go, and the checklist if the owner approved it;
EverLoop-owned), `plan.md`, `design.md`, `state/`, `decisions.md`, `notes/` and `journal/`.

## Floors

A floor (`building/floors/<floor>.yaml`) is a team with one kind of work: `research`,
`software` or `anything`. Topics belong to the research floor; a build says in its
settings which floor it is for (`floor:`). An agent on it is a ready-made role
(`like: researcher`) or one the owner described (`job`, and in `can` what it may do),
each with a model, a thinking level and a number. Settings are merged in this order:
`lab.yaml`, the floor, the topic or build. A building without floors is new: it has a manager
on a floor that is not saved yet, and the first floor that is added takes its place.

Floors exist only in EverLoop. Anthropic sees agents, named
`everloop-<topic>-<agent>`, and sessions. Which floor a session belongs to follows from
its topic, so a floor needs no resources and costs nothing by itself. Sessions of
different topics and builds run at the same time; two on the same one do not, because
they would write the same memory.

## The building, and its backup

Everything somebody sets up is in `building/`, which Git ignores, so the repository has no team of
anybody. `settle()` creates it from `defaults/` when EverLoop starts, or moves the files there from where
they were before December 2026. What EverLoop notes by itself, such as which agent in the account
belongs to which topic, is in `.everloop/`.

A backup is both of them without anything secret, as plain files in a folder of a private repository, named by
date and time. GitHub names each file by its hash, so files that did not change are not sent again, and a
listing proves that a backup is the same as what is here. Files with a key in them are split: settings
go into the backup, keys and sign-ins only into the key file, which can be locked with a password (scrypt and
AES-256-GCM). Bringing one back checks every file by its hash in a folder beside the building, and replaces
the building only when all of them are there. The agents and their memory stay at Anthropic all the time; the
backup has their ids.

## Three kinds of work

`mode` in the settings decides which instructions, memory layout and network a
team gets. Team, budget, live screen, briefs and publishing are shared.

| Mode | Settings in | Starts from | Ends with |
|---|---|---|---|
| `research` | `building/topics/<name>/` | the topic's backlog and your direction | experiments kept, explored or dropped |
| `explore` | `building/topics/exploration/` | recent papers and your marks | a shortlist of ideas |
| `build` | `building/builds/<name>/` | your description and files | working, tested code; or first a plan, if you ask for it |

On a floor for `anything`, the same machinery does jobs that are not software, with
instructions of its own (`manager-job.md`, `protocol-job.md`): texts, plans, reports.

A build goes from your description to the result without asking; the session cap
is what limits it. With `ask_first`, the team stops after the plan, which on a floor for
software with a designer comes with designs to choose from: four drawn ideas with a
service for pictures (`firstOf()`), else three first screens. That stop is
a money gate, not only an instruction: the planning session has its own small
cap, and only your approval raises it or starts another session. That the team
does not build before the yes, within the planning cap, is an instruction.

## Budget enforcement

Layered, from hardest to softest (details in
[docs/budget-management.md](docs/budget-management.md)):

1. Organization spend limit in the Claude Console (you set it).
2. Native budget on every session and scheduled run, shared by the whole team.
3. Schedule math: worst-case runs per day and per 31 days times the session
   cap must fit the daily and monthly ceilings, or the schedule is refused.
4. Preflight before every manual run, from platform-reported spend of all floors, with a
   reservation for what running sessions may still spend and for scheduled runs still to come.
5. Soft limits in the prompt (experiments per session, time box).

## Trust boundaries

- The team only ever runs in Anthropic's sandbox. It has no route to your
  computer.
- The sandbox holds no secrets. The results repository's token stays in the
  platform's git proxy, works only for that repository and never enters the
  container. Configuration refuses a read-only subject as results repository.
- External content (papers, repositories, web pages) is untrusted input; the
  prompt says so. For research the network is an allowlist.
- Builds can reach any website, so a malicious page could try to make the team
  leak what it can read: the attached files, that build's memory and the clone of
  the repository it publishes to. A repository of its own keeps other work out.
- A preview is started by you, never by the team. Your computer copies the files
  of the build from GitHub to Vercel, which runs them there. Anyone who has the link
  can open it. A project that you closed to others at Vercel stays closed.
- With a Google plan connected, the sign-in for Colab lies in a vault of your Anthropic account.
  The platform adds it to calls of the Colab tools; agents see only the results. It is good for
  Colab alone. The machines there can open any website and hold no credentials.
- With Google AI Studio connected, its key lies in a vault too. The sandbox has a stand-in for it, and the
  platform puts the key into requests to that one host, only into their headers. Text on a website could make
  an agent use it for something else, up to the monthly cap you set at Google, but not read it. The same
  holds for a key from ElevenLabs, up to the credit limit you gave it there.
- The experiment harness under `research/` is trusted, reviewed code.
  Agent-written strategies go in its `experimental/` package and are never
  promoted or run on your PC without review.
- The future home GPU worker will only accept jobs for registered, reviewed
  benchmarks with validated parameters (`configs/trusted-benchmarks.json`),
  over outbound connections only.

## Repository structure

```
bin/everloop.js                  launcher (built JS if present, else TS sources)
src/
  cli/                           commands, argument parsing, terminal output
  cli/live/                      the live screen (npm start)
  floors.ts                      floors, their teams, ready-made teams
  people.ts                      the types of agents that can be added
  setup.ts                       the folder of a building: creating it, and moving older files there
  building.ts                    limits and spend of all floors together
  teams.ts                       which team does a job: that of the floor, or one of its own
  topics.ts                      active topic, direction, ideas, new topics
  builds.ts                      new builds, their files, how far the team may go
  results.ts                     what a session made, from the files it left, and how it ended
  names.ts                       the name of a job, from what the owner wrote
  previews.ts                    a build's website on Vercel, to look at
  rules.ts                       the owner's rules for each role
  skills.ts                      know-how for single agents: reading and checking
  github.ts                      read-only check of the results repository
  google.ts                      a sign-in at Google with a key of the owner's own, or with the website's
  posts/                         videos for the owner's YouTube channel: handing in, planning, uploading
  media/                         clips, pictures, music and voices: offers and prices, the keys, what was used
  elevenlabs.ts                  every call to ElevenLabs, for a narrator and for calls in the office
  backup/                        backups on GitHub, the key file, going back, starting fresh
  colab/                         GPU time from the owner's Google plan: plans, sign-in, machines
  config/                        lab.yaml + everloop.yaml schema, loading, cron math
  budget/                        budget policy, preflight, spend ledger
  anthropic/                     client, provisioning, sessions, deployments,
                                 teams left over in the account, prompts, upload of the harness or files, pricing
  memory/                        memory backends (remote store, local dir), layout
  experiments/                   experiment record schema and ledger audit
  providers/                     GPU provider interface, catalog, local simulation,
                                 trusted benchmark registry
  reports/                       topic report and session brief
tools/media.py                   the program with which agents make clips, pictures, music and voices
tools/check_video.py             the program with which a team for videos measures single clips and a finished one
tools/games.py                   the program with which a team for games checks, plays and exports a Godot game
tools/pictures.py                the program with which a team with a designer finds free photos and cuts things out
office/                          the building in 3D in a browser
office/web/                      the same as a website, with everything in the visitor's browser
prompts/                         instructions per role, session protocols, kickoff messages
skills/<skill>/SKILL.md          know-how for single agents, copied from others (catalog.yaml: from whom)
building/                        everything the owner set up (git-ignored)
  lab.yaml                       settings shared by all topics
  floors/<floor>.yaml            one floor: its team, models and session limit
  rules/<role>.md                the owner's own rules, added to the instructions
  topics/<name>/everloop.yaml    one topic
  topics/<name>/memory-seed/     initial memory (backlog, literature, state)
  topics/exploration/            the topic that looks for new topics
  builds/<name>/                 one build: settings, files, approval
defaults/                        what a new building starts with
examples/topics/                 a research topic to look at, also for the demo
research/video-upscaling/        trusted experiment harness (Python, numpy only)
research/exploration/            script that collects recent papers for exploration
configs/                         trusted benchmark registry
schemas/                         generated JSON Schema for experiment records
tests/                           TypeScript tests (node:test)
docs/                            guide, methodology, infrastructure, budget, lifecycle,
                                 pictures for the README
.everloop/                       local state (git-ignored)
```

## Decisions

| Decision | Why |
|---|---|
| Managed Agents rather than a self-hosted agent loop | Research must continue with the Mac off, without a server to run. Anthropic hosts the loop, the sandbox and scheduling. |
| One TypeScript package, three runtime dependencies | Official SDK, zod, yaml. No CLI framework, no monorepo: the project is small. |
| Node runs the TypeScript sources directly | Node 24+ strips types natively, so there is no build step in development; `npm run build` exists for distribution. |
| Resources provisioned by code, idempotently, ids stored locally | Repeatable, reviewable (`--dry-run`), and recoverable. |
| Memory store as the research memory | It is the platform's native persistence across sessions; plain text the agent reads with normal file tools. |
| Experiment harness uploaded as a file | Same trusted code in every session without needing a GitHub token. |
| A fixed team with a manager, not dynamic workflows | Roles limit what each agent can do (researchers have no shell), and the number of agents stays what you approved. |
| Researchers and testers on Sonnet, the others on Opus | Reading and trying things out is the bulk of the tokens and the easier part; judgment, design and code are not. Configurable per role. |
| A tester who did not build it | Whoever built something knows how it is meant and overlooks what is wrong. It also keeps screenshots and logs out of the manager's context, which is paid for again at every step. |
| The owner's rules in files of their own | They hold for every topic and build, survive changes to the prompts, and need no knowledge of them. |
| Skills listed with the agent, and pinned to a version | Everything about an agent stands in one place, and nothing changes in the middle of a job. |
| One team for each floor, which does every job there | The owner thinks in teams ("my marketing people"), and a team outlives its jobs. Research topics have one each, because they need different instructions. |
| What a job is about in its notes, not in the agents' instructions | A new job needs no new agents, and a changed one counts at once. |
| The team set up and updated at the start of a session, without a question | It is free, and a question about it means nothing to somebody who sees their team in front of them. |
| Floors only in EverLoop, not at Anthropic | A floor only groups work. Which one a session belongs to follows from its topic, so there is nothing to create or to keep in step. |
| As a website, the same program runs in the browser, on stand-ins for Node | Every feature stays the same without a second version of it, and nobody's keys are on a server. Only calls that Anthropic refuses to browsers go through a relay. |
| Several sessions at once, each counted with its whole cap | Limits hold even if every session uses up its cap, and nothing has to watch them. |
| Exploration as a separate topic | It has its own memory and protocol, and cannot mix proposals with research in progress. |
| Builds beside the topics, not as topics | They need a plan and a checklist instead of hypotheses, may be work for a client, and never run on a schedule. |
| Direction as a file outside the prompt | You can change it at any time without creating new agent versions, and scheduled runs pick it up. |
| A repository of its own for backups | The team can write to the one with the results, so a backup there could be changed or read by an agent. |
| Keys in a file, not in the backup | A private repository can be shared or opened by mistake, and Git keeps what was once in it. |
| One results repository for all topics, optional | One place to read and one narrow token. Without it, memory and downloaded outputs still hold everything. |
| Polling (`watch`, `sync`) instead of webhooks | Webhooks need a public HTTPS endpoint, which means infrastructure. |
| GPU jobs asynchronous, proposed by the agent, approved by you | A session waiting for a GPU job would bill running time; paid GPU is disabled anyway. |
| GPU time from the owner's Google plan through Google's MCP server | It is paid for already and cannot cost more. Anthropic calls Google directly, so it works with the Mac off. |
| Clips are made by a program of ours in the sandbox, not by a tool of the agents | It counts before it asks, so a job stops at its amount. It works while your computer is off. |
| Videos are handed in as files, and only the owner's computer talks to YouTube | No agent has a tool or a sign-in that could post. YouTube itself keeps the time, so nothing has to stay on after the upload. |
| On the website, a key at Google for everybody for YouTube and another one for Colab, whose secret halves are only at Vercel, where `api/sign-in.ts` adds them | Making a key takes ten minutes or more. Google wants the secret kept out of browsers, and a small program that runs only when somebody asks needs no server and no database. The sign-in for YouTube stays in the browser. The one for Colab is also in the vault, and Anthropic renews it through the same program. |
| Usage of the plan is counted from the steps of sessions | Google gives no balance. The steps say when a machine was started and stopped, and stay readable. |
| `always_allow` tool permissions by default | Unattended runs must not stall on approvals; the sandbox has no secrets. `auto` or `always_ask` per tool can be configured. |
