# Roadmap

## Phase 1: one agent, one experiment, persistent memory (built; cloud run pending)

| Item | Status |
|---|---|
| Research Managed Agents docs, SDK, billing, limits | done |
| Inspect RePixel (read-only) | done |
| Architecture, repository structure, docs | done |
| Anthropic auth (SDK credential chain, `ant auth login`) and config | done |
| Project config (`everloop.yaml`) with strict validation | done |
| Cloud environment creation (limited networking) | done, not yet run against the API |
| Research agent (versioned, rendered prompt, toolset policies) | done, not yet run against the API |
| Persistent memory (store, layout, seed, local mirror) | done, not yet run against the API |
| Manual session execution with native budget cap | done, not yet run against the API |
| Live monitoring with reconnect and history replay | done, not yet run against the API |
| Budget layers: session cap, schedule math, preflight with reservations | done |
| Trusted experiment harness (`vreuse`) and EXP-0001 | done, validated offline |
| Offline demonstration (`everloop demo`) | done |
| CLI commands | done |
| Scheduled deployments (plan by default, `--apply` to create) | done, not yet run against the API |
| **Milestone:** a session started from the Mac runs EXP-0001 in the cloud, saves it to memory, and a later session continues with the Mac off | needs your credentials and approval |

## Phase 2: dependable autonomous research

- Run the schedule for a week at $10/day; measure real cost per session and
  tune `session_usd`, effort and the protocol.
- Real model weights on CPU in the harness (`cpu_model` evidence).
- Monthly journal rollups; optionally Dreams to reorganize memory.
- Lab repository on GitHub for agent-written code, with a fine-grained token.
- `everloop report` as a static HTML page.

## Phase 3: GPU providers

- Modal (T4/L4) and SaladCloud (4-8 GB consumer GPUs) behind the provider
  interface, each enabled only with a verified provider-side hard cap.
- Trusted GPU benchmarks: real RePixel or reference implementations,
  reviewed, hashed and registered with parameter rules.
- Asynchronous job flow: the agent proposes, you approve, results return to
  memory for the next session.

## Phase 4: home RTX 3070 worker

- Outbound-only Windows worker: scheduled wake, GitHub-based queue with
  approval by merge, trusted benchmarks only, isolated user or WSL2.
- RePixel benchmarks on the actual target hardware.

## Phase 5: more projects, dashboard

- Several research projects with separate budgets.
- A small web dashboard (read-only first) over the same memory and records.
- Notifications through a serverless webhook receiver if polling stops being
  enough.
