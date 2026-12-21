# EverLoop

An open-source autonomous research lab built on Claude Managed Agents.
EverLoop turns a research objective into a long-running agent that runs
experiments in Anthropic's cloud, remembers what it learned, and continues
in later sessions, with your computer off. Every session has a hard spending
cap, and every result is recorded with its evidence level.

The first project researches efficient AI video upscaling on 4-8 GB consumer
GPUs for [RePixel](https://github.com/juansebsol/re-pixel), starting with
reuse of upscaled regions across frames.

> Status: Phase 1 is built and tested locally. Creating Anthropic resources
> and running cloud sessions needs your credentials and approval. See
> [ROADMAP.md](ROADMAP.md).

## How it works

```
everloop.yaml ──▶ everloop provision ──▶ agent + environment + memory store + harness (Anthropic)
                   everloop run ────────▶ session in a fresh cloud sandbox, hard $ cap
                                          ├─ reads research memory
                                          ├─ pre-registers and runs an experiment
                                          └─ writes records, journal, next steps to memory
                   everloop report ◀───── memory (the next session starts from here)
```

Details: [ARCHITECTURE.md](ARCHITECTURE.md).

## Quick start

Requirements: Node 24+ (Node 26 via `mise` is configured), Python 3.10+ for
the offline demo.

```bash
npm install
npm run setup:python             # local venv for the experiment harness
node bin/everloop.js doctor      # or: npm link, then `everloop doctor`
```

Try everything offline, without credentials or cost:

```bash
everloop demo video-upscaling                        # runs EXP-0001 locally (about 2 minutes)
everloop experiments video-upscaling --demo --audit
everloop results video-upscaling EXP-0001 --demo
everloop report video-upscaling --demo
everloop run video-upscaling --dry-run               # the exact session request, not sent
```

Then, with your approval and credentials:

```bash
ant auth login                    # or: export ANTHROPIC_API_KEY=...
everloop provision video-upscaling --dry-run
everloop provision video-upscaling        # free: creates agent, environment, memory store
everloop run video-upscaling              # billed: one session, capped at $5
everloop report video-upscaling
```

Use a dedicated Console workspace with its own spend limit (see
[docs/budget-management.md](docs/budget-management.md)).

## Commands

| | |
|---|---|
| `init`, `login`, `doctor` | Workspace, credentials, configuration and budget checks |
| `create <name>` | Scaffold a new research project |
| `provision <project>` | Create or update agent, environment, memory store, harness (idempotent, `--dry-run`) |
| `prompt <project>` | Print the agent's system prompt |
| `run <project>` | Start a session (`--note`, `--dry-run`, `--no-watch`) |
| `watch <project> [session]` | Follow a session live; Ctrl-C detaches |
| `status`, `costs` | Resources, budget, schedule, sessions, spend |
| `experiments`, `results` | Experiment records and integrity audit |
| `memory <project> [ls\|cat\|seed]` | Browse research memory |
| `report <project>` | Morning report from memory |
| `sync <project>` | Mirror memory locally, download session outputs |
| `schedule <project>` | Plan a schedule; `--apply` creates it (asks first) |
| `pause`, `resume` | Stop or allow sessions and the schedule |
| `providers` | GPU providers, hardware and prices; `simulate` runs the local queue |
| `demo [project]` | Offline run of the harness with local memory |
| `schema` | Write `schemas/experiment.schema.json` |

`--demo` or `--local` on the read commands use the offline demo memory or the
local mirror instead of the cloud store.

## Safety

- Budgets are enforced by the platform (per-session cap) and by EverLoop
  (schedule math, preflight from actual spend), never by instructions alone.
  What cannot be guaranteed is written down in
  [docs/budget-management.md](docs/budget-management.md).
- The agent runs only in Anthropic's sandbox, with an allowlisted network,
  no secrets and no route to your computer.
- Subject repositories are read-only; changes are proposed as patches.
- Experiments are pre-registered; criteria cannot change silently;
  duplicates are refused; evidence levels are explicit.
- No paid GPU provider is enabled, and none will be without a provider-side
  hard cap and your approval.

## Development

```bash
npm run typecheck
npm test                 # TypeScript tests (node:test)
npm run test:python      # harness tests (pytest)
npm run check            # all of the above
```

Docs: [research methodology](docs/research-methodology.md) ·
[infrastructure](docs/infrastructure.md) ·
[budget management](docs/budget-management.md) ·
[agent lifecycle](docs/agent-lifecycle.md).
