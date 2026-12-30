# Infrastructure

## The research sandbox (Anthropic)

Each session runs in a fresh cloud container created from the topic's
environment. The whole team shares it. Facts from the Managed Agents documentation (December 2026):

| | |
|---|---|
| OS and CPU | Ubuntu 24.04, x86_64. Core count is not documented; the harness records it per run. |
| Memory and disk | Up to 8 GB RAM, 10 GB disk. |
| GPU | None. With a Google plan connected, the team can use machines in [Google Colab](#google-colab-your-own-plan). |
| Preinstalled | Python 3.10-3.13 with numpy, Node 22 and 24, Rust and cargo, Go, Java 21, Ruby, PHP, PostgreSQL, Redis, ffmpeg, git, Playwright with Chromium. |
| Persistence | None on disk. Memory stores (`/mnt/memory/`) and outputs (`/mnt/session/outputs/`) persist. |
| Tool limits | One bash call runs about 5 minutes at most. Background processes can be stopped if the sandbox receives no tool calls for a few minutes, so the agent polls long jobs. Tool output over 100k characters is moved to a file. |
| Networking | `limited`: only `allowed_hosts` plus, with `allow_package_managers`, the package registries and github.com. The same allowlist restricts `web_search` and `web_fetch`. Blocked requests get a 403 naming the host. Builds use `unrestricted`: any website. |
| Anthropic API from inside | Rejected from limited sandboxes, so the agent cannot create sessions, agents or deployments. |

The allowlist in `building/lab.yaml` covers arXiv, GitHub (including
raw and codeload), Hugging Face, CVF Open Access, OpenReview, Papers with
Code, Semantic Scholar, docs.rs, crates.io, PyTorch and media.xiph.org (test
video clips), Wikipedia and Hacker News. Add a host there; the
next session updates the environment.

A build needs documentation, examples and packages from anywhere, so its
environment is `unrestricted`. It belongs to the floor, so this never opens the network of
research. `building/builds/<name>/everloop.yaml` says so too, and you can set it back to
`limited` there; that job then gets a team and an environment of its own.

CPU timings from the sandbox are evidence about the sandbox's CPU only. The
experiment harness records platform, CPU model and core count with every
result.

## No always-on infrastructure

Phase 1 needs no server. Scheduling is a Managed Agents deployment (Anthropic
starts the sessions). Results are pulled on demand (`npm run everloop -- sync`,
`watch`, `report`) instead of pushed by webhook, because a webhook needs a
public HTTPS endpoint. If notifications become important, the lightest
option is a small serverless function receiving Managed Agents webhooks;
that is a later, optional addition.

## Google Colab (your own plan)

The agents reach Colab through Google's own MCP server
(`https://colaboratory.googleapis.com/mcp`), so nothing of yours has to run. How to connect it is
in the [guide](guide.md#gpu-time). It is tested with a pretend Google so far, not with a real
session.

- **Who renews the sign-in:** Anthropic, from the vault. It asks Google, or the website if Colab was connected
  there with one click, because the secret half of that key is only there (`api/sign-in.ts`).
- **Which plan:** the Colab API (`v1beta`) names a tier (free, Pro, Pro+), the cards an account may
  use and the machines that exist. It gives neither the exact plan nor a balance.
- **How fast units are used up:** Google publishes no fixed rates. EverLoop uses measured ones: 1.15 an hour
  for a T4, 1.94 for an L4 and 10.05 for an RTX PRO 6000. It counts any other card as 20 an hour.
  Plans and rates are in `src/colab/plans.ts`.
- **A hard limit exists:** without units, Google stops. That is why this is allowed, while the
  providers below are not.
- **What agents may do:** start, use and stop machines, from a fixed list of tools. All of their
  machines are named `everloop-...`, and EverLoop stops only those.
- **Network:** a floor with GPU time may also reach `*.colab.dev`, where files of a machine are.
  The machines themselves can open any website. They hold no credentials.
- **No 4, 6 or 8 GB cards.** How much memory something needs can be measured there, but not how fast
  it is on such a card.

## Other GPU providers (researched, not enabled)

GPU work there is behind a common provider interface (`src/providers/types.ts`):
`checkAvailability`, `listHardware`, `estimateCost`, `submit`, `status`,
`results`, `cancel`, `release`, with timeouts and a maximum cost per job.
Only `local-sim` is implemented; it simulates the queue, timeouts and cost
accounting so the interface is tested before money is involved.

`npm run everloop -- providers` lists the catalog with prices and sources;
`npm run everloop -- providers simulate` runs a job through the simulated queue.

### Modal (serverless, T4 and L4)

- Starter plan includes $30/month of credit; a card is required.
- T4 16 GB: $0.000150/s (about $0.54/h); L4 24 GB: $0.000206/s (about
  $0.74/h), plus CPU ($0.0000131 per core-second) and memory ($0.00000222
  per GiB-second). Containers stay up for a scale-down window (60 s by
  default) that is billed.
- Workspace budgets and spend limits are set in the Modal dashboard: this is
  the hard cap EverLoop would require before enabling Modal.
- Function timeouts from 1 s to 24 h. A JavaScript SDK (`modal`, beta) can
  call deployed functions; the worker functions themselves are Python.
- Fits: reproducible, short GPU benchmarks on datacenter GPUs. The 16 and
  24 GB cards do not match consumer 4-8 GB targets, though VRAM use can be
  measured and limited.

### SaladCloud (consumer GPUs)

- Consumer GPUs at low hourly prices (lowest priority tier, from an
  unofficial price tracker): GTX 1650 4 GB about $0.015-0.02/h, RTX 2060
  6 GB $0.02/h, RTX 3060 $0.03/h, RTX 3070 8 GB $0.04/h. vCPU and RAM
  included.
- Nodes are home PCs running WSL2: interruptible without warning, cold
  starts of several minutes. Job queues retry up to 3 times; long jobs must
  checkpoint to object storage.
- Prepaid only. A prepaid balance with auto-recharge off is a hard cap.
- CUDA support is standard; Vulkan support (needed for RePixel's wgpu
  backend) is not documented and would need to be verified.
- Fits: exactly the 4/6/8 GB consumer cards this research targets, for
  cents per run, if interruptions and cold starts are acceptable.

### Home RTX 3070 worker (design, Phase 4)

Constraints: the agent must never have unrestricted access to your PC, the
PC must not be exposed publicly, and only trusted, reviewed benchmarks may
run on it.

Proposed design:

1. **Queue in a GitHub repository, approval by merge.** The agent proposes a
   GPU job as a file (benchmark id, version, parameters) in a pull request
   to a dedicated queue repository. Merging it is your approval.
2. **Outbound only.** A Windows scheduled task wakes the PC at set times
   ("wake the computer to run this task"), pulls the repository over HTTPS,
   and runs pending approved jobs. Nothing listens for inbound connections.
3. **Trusted benchmarks only.** The worker checks each job against
   `configs/trusted-benchmarks.json`: registered id and version, code
   hash, parameter types and ranges, timeout. It runs the reviewed
   implementation with those parameters; it never executes code from the
   job itself.
4. **Isolation.** Benchmarks run as a dedicated low-privilege Windows user
   (or in WSL2 or a container with GPU passthrough), with no access to your
   files.
5. **Results** are committed back to the repository as data (JSON and
   images), where the next research session reads them.

The validation in step 3 is implemented and tested now
(`src/providers/trusted.ts`); the worker itself is Phase 4.

## Credentials

- You enter keys under "Settings", "Accounts", or put them into `.env` yourself. EverLoop
  keeps them in `.env` and `.everloop/`, git-ignored and readable only by you. The
  office's server never sends a key to the browser.
- Anthropic: `ant auth login` (browser sign-in, kept by Anthropic's own program), a key in
  `EVERLOOP_ANTHROPIC_KEY`, or `ANTHROPIC_API_KEY` from the shell.
- GitHub results repository (optional): a fine-grained token scoped to that one
  repository, in `EVERLOOP_GITHUB_TOKEN` (shell or the git-ignored `.env`). It
  is passed to the session's git proxy and never enters the sandbox. With a
  schedule, Anthropic stores it with the deployment.
- Vercel (optional): a token for website previews, in `EVERLOOP_VERCEL_TOKEN`.
- ElevenLabs (optional): a key for calls, in `.everloop/voices.json`. For a narrator in videos it is also in
  `.everloop/media.json` and in a vault of your Anthropic account, and the platform puts it only into requests to
  `api.elevenlabs.io`.
- EverLoop reads only `EVERLOOP_*` names from `.env`. A variable of the shell wins.
- Google (optional): the key and the sign-in for Colab, in `.everloop/google.json` (git-ignored,
  readable only by you) and in a vault of your Anthropic account, which keeps the sign-in fresh.
- Google AI Studio (optional): a key for clips, pictures and music, in `.everloop/media.json` (git-ignored,
  readable only by you) and in a vault of your Anthropic account. The sandbox gets a stand-in, which the
  platform replaces in requests to `generativelanguage.googleapis.com`.
- YouTube (optional): a key and a sign-in of its own, in `.everloop/youtube.json` (git-ignored, readable
  only by you). It never leaves your computer, except to Google, and no agent can use it.
- Nothing else is needed.
