# Roadmap

As of 24 December 2026.

## Phase 1: a team in the cloud with persistent memory (research, exploring and building have run for real)

| Item | Status |
|---|---|
| Research Managed Agents docs, SDK, billing, limits | done |
| Inspect RePixel (read-only) | done |
| Architecture, repository structure, docs | done |
| Anthropic auth (SDK credential chain, `ant auth login`) and config | done |
| Shared settings (`lab.yaml`) and topics (`topics/*`), in a folder that Git ignores, with strict validation | done |
| Cloud environment creation (limited networking) | done, used in the first session |
| Agent team: manager, researchers, developers, with separate tools and models | done, used in the first session |
| Topics: create, switch, steer, message a running session | done; messages not yet tried on a real session |
| Exploration sessions that propose new topics | done, three sessions run |
| Builds: websites, apps and tools, from your description to the tested result | done, one website built and published |
| Designer and tester for builds, and your own rules for each role | done, used in the first build |
| Previews: a build's website on Vercel, with a link | done, used for the first build |
| Floors: teams of your own, a model per agent, several sessions at once | done, tried with a pretend account; not yet run against the API |
| Backup to a private GitHub repository, a file for the keys, and a new building to start with | done, tried with a pretend GitHub; not yet used on the real one |
| Skills for single agents, 25 from public collections included | done, tried with a pretend account; not yet run against the API |
| Results repository, published by the manager | done, used in the first session |
| Persistent memory (store, layout, seed, local mirror) | done, used in the first session |
| Manual session execution with native budget cap | done, used in the first session |
| Live monitoring with reconnect and history replay | done, used in the first session |
| Budget layers: session cap, schedule math, preflight with reservations | done |
| Trusted experiment harness (`vreuse`) and EXP-0001 | done, validated offline |
| Offline demonstration (`npm run everloop -- demo`) | done |
| CLI commands | done |
| Live screen (`npm start`) to follow and control sessions | done; its actions on a running session not yet tried on a real one |
| Office: the team in 3D in the browser, with everything the live screen can do | done; its actions tried with a pretend account only |
| Scheduled deployments (plan by default, `--apply` to create) | done, not yet run against the API |
| **Milestone:** a session started from the Mac runs EXP-0001 in the cloud, saves and publishes it, and a later session continues with the Mac off | first part done; the later session needs your approval |

## Phase 2: dependable autonomous research

- Run a few sessions by hand, then the weekday schedule; measure real cost
  per session and role, and tune `session_usd`, team size and effort.
- Real model weights on CPU in the harness (`cpu_model` evidence).
- Monthly journal rollups; optionally Dreams to reorganize memory.
- `npm run everloop -- report` as a static HTML page.

## Phase 3: GPU providers

- Done, and tested with a pretend Google only: GPU time from the owner's Google plan, in Colab.
  Next is the first real experiment there.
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

## Phase 5: more for the floors

- Floors that hand work to each other: research writes a brief, production uses it.
- Notifications through a serverless webhook receiver if polling stops being
  enough.
