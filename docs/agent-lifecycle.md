# Agent lifecycle

How a research project goes from a YAML file to research that continues
while your computer is off.

## 1. Configure (local, free)

```bash
everloop create my-project          # or edit projects/video-upscaling/everloop.yaml
everloop doctor my-project          # validates config, budget math, capabilities
everloop prompt my-project          # the exact system prompt the agent will get
```

`everloop.yaml` is validated strictly: unknown keys are errors, and budget
and capability problems are reported before anything is created.

## 2. Provision (creates resources, free)

```bash
everloop provision video-upscaling --dry-run   # what would be created or updated
everloop provision video-upscaling
```

Idempotent. Each run compares fingerprints and only changes what changed:

| Resource | Created | Updated when |
|---|---|---|
| Environment `everloop-<project>` | first run | networking or packages change |
| Memory store `everloop-<project>` | first run | never replaced; files seeded if absent |
| Memory layout | first run | EverLoop-owned files are rewritten; others are created only if missing |
| Harness file | first run | harness source content changes |
| Agent `everloop-<project>` | first run | model, effort, prompt or tools change (new agent version) |

Resource ids are stored in `.everloop/projects/<project>/state.json`
(git-ignored). Provisioning costs nothing; sessions are what is billed.

## 3. Run a session (billed)

```bash
everloop run video-upscaling --dry-run           # shows the request and preflight
everloop run video-upscaling --note "Start with EXP-0001"
```

Before creating the session EverLoop:

1. checks the budget against platform-reported spend (and reserves budget for
   scheduled runs still to come),
2. refuses if another session of the project is running,
3. writes `/state/session-context.md` into memory with this session's cap,
   remaining budget and limits,
4. creates the session with the hard budget cap, the memory store, the
   harness file and the kickoff message.

The session runs in Anthropic's cloud. The terminal follows it live, and
Ctrl-C only detaches: the session keeps running. `everloop watch` re-attaches
at any time and replays what happened in the meantime.

## 4. Inside a session

The system prompt (`prompts/research-agent.md`) defines a fixed protocol:

1. **Orient**: read the six orientation files from memory.
2. **Choose**: pick the experiment with the best expected information per
   dollar; check it was not already run or already failed.
3. **Pre-register**: hypothesis, falsification condition, success criteria,
   baseline, evidence level, all written before running.
4. **Implement and run**: with the trusted harness; new strategies only in
   `experimental/`; long runs in the background with polling.
5. **Analyze honestly**: report what the criteria say, including negative
   results.
6. **Record**: experiment record, index, failures, discoveries, decisions,
   backlog, current state.
7. **Report**: a journal entry in memory and a session report in the
   outputs.

The session ends when the agent is done, when the budget cap is reached, or
if you interrupt it.

## 5. After a session (local, free)

```bash
everloop status video-upscaling        # resources, budget, recent sessions
everloop report video-upscaling        # the morning report, from memory
everloop experiments video-upscaling   # all experiments plus integrity audit
everloop results video-upscaling EXP-0001
everloop sync video-upscaling          # mirror memory, download outputs
```

`sync` copies the memory store to `.everloop/projects/<project>/memory-mirror/`
(memory versions expire after 30 days at Anthropic; the mirror does not) and
downloads session outputs.

## 6. Schedule (billed, needs your explicit approval)

```bash
everloop schedule video-upscaling            # plan and worst-case cost; creates nothing
everloop schedule video-upscaling --apply    # creates or updates the deployment, asks to confirm
everloop pause video-upscaling               # pauses the deployment and blocks manual runs
everloop resume video-upscaling
```

The deployment stores the session template (agent version, environment,
memory, harness, budget cap, kickoff) and a cron schedule in your timezone.
Anthropic starts each run; your Mac can be off. With `schedule.enabled:
false`, `--apply` creates a manual-only deployment that never fires on its
own.

Platform behavior to know:

- Runs can start up to 15% of the interval late (at most 9 minutes).
- Missed runs are not made up after a pause.
- Errors can pause a deployment automatically; `everloop status` shows it.
- Scheduled runs do not refresh `session-context.md`, so the agent treats
  its money figures as unknown and relies on the hard cap.
- After `everloop provision` changes the agent, run `schedule --apply`
  again so the deployment uses the new version.

## 7. Continuity across sessions

Nothing on the sandbox disk survives. What carries over:

- **Memory store**: state, backlog, experiment records, journal.
- **Harness file**: re-attached to every session.
- **Lab repository** (optional): code the agent commits on its own branch.
- **Outputs**: downloaded by `everloop sync`.

The milestone this project is built around: you start a session from your
Mac, it runs a real CPU experiment in the cloud, saves the record and journal
to memory, and the next session, started manually or by the schedule with
your computer off, reads that memory and continues.
