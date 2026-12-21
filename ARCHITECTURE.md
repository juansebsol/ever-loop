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
    CFG["projects/*/everloop.yaml, prompts/, research/*"]
    LOCAL[".everloop/ (git-ignored): resource ids, memory mirror, session outputs"]
  end
  subgraph Anthropic["Anthropic: Claude Managed Agents (runs while the Mac is off)"]
    AGENT["Agent (versioned): model, system prompt, tools"]
    ENV["Environment: cloud sandbox template, limited networking"]
    MEM[("Memory store: research memory")]
    FILES[("Files API: harness.tar.gz")]
    DEP["Deployment: cron schedule (optional, off by default)"]
    SES["Session: fresh container, hard budget cap"]
  end
  subgraph External["External (optional)"]
    WEB["Allowlisted research hosts: arXiv, GitHub, Hugging Face, ..."]
    GH[("GitHub lab repository (off by default)")]
    GPU["GPU providers: Modal, Salad, home RTX 3070 (disabled)"]
  end
  CFG --> CLI
  CLI -- "provision" --> AGENT & ENV & MEM & FILES
  CLI -- "run, watch" --> SES
  CLI -- "schedule --apply" --> DEP
  DEP -- "fires on cron" --> SES
  SES -- "mounts" --> MEM & FILES
  SES -- "web_search, web_fetch" --> WEB
  SES -- "git proxy, token never enters the sandbox" --> GH
  CLI -- "sync, report, experiments" --> MEM
  CLI --> LOCAL
  CLI -. "trusted job specs (Phase 3)" .-> GPU
```

## What runs where

| Where | What | Needs |
|---|---|---|
| **Your Mac** | `everloop` CLI: validates config, provisions resources, starts and watches sessions, enforces budget preflight, downloads outputs, mirrors memory, renders reports. The offline demo and all tests. | Node 24+, Python 3.10+ for the demo. Nothing runs in the background. |
| **Anthropic** | The agent loop (Claude Opus 5.5), the sandbox container where its tools run (bash, files, web), the memory store, uploaded files, the session event log, scheduled deployments, budget enforcement. | An API credential; Managed Agents beta access. |
| **External** | Web research (allowlisted hosts only). Optional: a GitHub repository for code (fine-grained token, one repo). Later: GPU providers and the home RTX 3070 worker, each behind its own spend cap. | Nothing until you enable it. |

There is no EverLoop server, no daemon, no local cron, no webhook endpoint
and no database. State lives in three places: your config files (git), the
Anthropic resources (memory store, files, agent versions) and a small
git-ignored `.everloop/` directory holding resource ids and downloads.

## Managed Agents concepts, and how EverLoop maps to them

- **Agent**: a versioned configuration (model, system prompt, tools,
  permission policies). Created once per project; every change creates a new
  version, and sessions pin the version they ran with.
  EverLoop renders the system prompt from `prompts/research-agent.md` and the
  project's `everloop.yaml`, and updates the agent only when its fingerprint
  changes.
- **Environment**: the template for each session's container (Ubuntu 24.04,
  x86_64, up to 8 GB RAM, 10 GB disk, no GPU). EverLoop uses `limited`
  networking with an explicit host allowlist, package managers allowed, MCP
  egress off.
- **Session**: one research run. A fresh container every time: **nothing on
  disk survives a session**. It has a native budget (`max_list_cost`): when
  the cap is reached the platform stops the agent (`budget_reached`). Events
  stream over SSE; history can be listed afterwards.
- **Memory store**: persistent text files mounted into the session at
  `/mnt/memory/<store>/`, with every write versioned. This is the research
  memory: the only thing a later session knows about earlier ones.
- **Files**: the trusted experiment harness is uploaded once (and again only
  when its content changes) and mounted read-only into every session.
  Outputs the agent writes to `/mnt/session/outputs/` are downloadable.
- **Deployment**: a stored session template plus an optional cron schedule.
  Anthropic starts the sessions; nothing on your side has to be running.
  Each run gets the same per-session budget cap.

## Research memory

```
/README.md                     rules for using the memory (EverLoop-owned)
/objective.md                  objective, question, constraints (EverLoop-owned)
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
```

A session reads six short orientation files first and reaches the rest
through indexes, so context stays small as history grows. History is
append-only. Memory versions are kept for 30 days by Anthropic, so
`everloop sync` mirrors the store locally where you can commit it.

## Budget enforcement

Layered, from hardest to softest (details in
[docs/budget-management.md](docs/budget-management.md)):

1. Organization or workspace spend limit in the Claude Console (you set it).
2. Native per-session budget on every session and scheduled run.
3. Schedule math: worst-case runs per day and per 31 days times the session
   cap must fit the daily and monthly ceilings, or the schedule is refused.
4. Preflight before every manual run, from platform-reported spend, with a
   reservation for scheduled runs still to come.
5. Soft limits in the prompt (experiments per session, time box).

## Trust boundaries

- The research agent only ever runs in Anthropic's sandbox. It has no route
  to your computer.
- The sandbox holds no secrets. A lab repository token goes through the
  platform's git proxy and never enters the container.
- External content (papers, repositories, web pages) is untrusted input; the
  prompt says so and the sandbox has nothing worth exfiltrating.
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
  config/                        everloop.yaml schema, loading, cron math
  budget/                        budget policy, preflight, spend ledger
  anthropic/                     client, provisioning, sessions, deployments,
                                 prompts, harness upload, pricing
  memory/                        memory backends (remote store, local dir), layout
  experiments/                   experiment record schema and ledger audit
  providers/                     GPU provider interface, catalog, local simulation,
                                 trusted benchmark registry
  reports/                       project report rendering
prompts/                         agent system prompt and session kickoff templates
projects/<name>/everloop.yaml    one research project
projects/<name>/memory-seed/     initial memory (backlog, literature, state)
research/video-upscaling/        trusted experiment harness (Python, numpy only)
configs/                         project template, trusted benchmark registry
schemas/                         generated JSON Schema for experiment records
tests/                           TypeScript tests (node:test)
docs/                            methodology, infrastructure, budget, lifecycle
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
| GitHub lab repository optional and off by default | It needs a token; memory plus downloaded outputs are enough for Phase 1. |
| Polling (`watch`, `sync`) instead of webhooks | Webhooks need a public HTTPS endpoint, which means infrastructure. |
| GPU jobs asynchronous, proposed by the agent, approved by you | A session waiting for a GPU job would bill running time; paid GPU is disabled anyway. |
| `always_allow` tool permissions by default | Unattended runs must not stall on approvals; the sandbox has no secrets and limited egress. `auto` or `always_ask` per tool can be configured. |
