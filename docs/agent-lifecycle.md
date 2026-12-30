# Agent lifecycle

How a topic goes from an idea to research that continues while your computer
is off. `npm start` opens the live screen, whose menus cover all of this; the
commands below do the same one step at a time.

## 1. Choose a topic (local, free)

```bash
npm run everloop -- topic                                        # list; * marks the active one
npm run everloop -- topic new battery-life --goal "Find out which background tasks drain laptop batteries most"
npm run everloop -- topic switch battery-life
npm run everloop -- doctor battery-life                          # validates settings and budget math
```

A topic is a folder in `building/topics/`: `everloop.yaml` (title, objective, question,
constraints), an optional `memory-seed/` and, once you steer it,
`direction.md`. The team is that of the floor, `building/floors/research.yaml`. Settings shared
by all floors (budget, schedule, results
repository, allowed hosts) live in `building/lab.yaml`. A topic can override any of
them; lists are replaced as a whole. Unknown keys are errors.

`topic switch` makes a topic active and pauses the one you leave, including
its schedule. Nothing is deleted. If the topic you return to had a schedule,
EverLoop asks before it starts again, because that spends money.

## 2. The team in your account (by itself, free)

The first session on a floor registers its team in your Anthropic account, and every
later one brings it up to date before it starts. You never have to do it yourself. To
look, or to do it without starting anything:

```bash
npm run everloop -- provision --dry-run     # what would be created or updated
npm run everloop -- provision
```

A floor has one team, and the same agents do every job there. What a job is about
stands in its own notes (`objective.md`), not in the agents' instructions, so a new
job needs no new agents. Research is different: its topics need different instructions,
so each topic keeps a team of its own. So does a job whose `everloop.yaml` sets other
agents, tools or limits for the sandbox than its floor.

EverLoop compares fingerprints and only changes what changed:

| Resource | One for each | Created | Updated when |
|---|---|---|---|
| Environment | floor, or research topic | first session | networking or packages change |
| Agents, one by one | floor, or research topic | first session, or when added to the floor | model, thinking level, job, prompt, your rules or tools change |
| Manager agent | floor, or research topic | last | its own settings change, or a team member got a new version |
| Memory store, with its layout | topic or job | its first session | never replaced; EverLoop-owned files are rewritten, others only created if missing |
| Harness or your files (if there are any) | topic or job | its first session | the source changes |

The manager refers to exact versions of its team, so it is always updated
after them. An agent that was removed at Anthropic is made again. Ids are stored in
`.everloop/teams/<floor>.json` and `.everloop/topics/<name>/state.json` (git-ignored).

Until December 2026 every job got agents of its own. Those copies cost nothing, and you can
remove them: "Settings", "Tools", "Teams in your account", or
`npm run everloop -- agents --remove left-over`. A team that is at work or starts by
itself stays. Notes and results are never removed, but Anthropic cannot bring back an agent.

## 3. Run a session (billed)

```bash
npm run everloop -- run --dry-run                       # shows the request and the budget check
npm run everloop -- run --cap 5 --note "Start with EXP-0001"
```

Before creating the session EverLoop:

1. checks the budget against platform-reported spend of all floors, and
   reserves money for what running sessions may still spend and for scheduled runs
   still to come,
2. refuses if a session on the same topic or build is running (others may), or if the
   floor is closed,
3. refuses if a results repository is configured but its token is missing
   (`--no-repo` runs without publishing),
4. sets up the team, or brings it up to date with your settings, prompts and files,
   so a session never runs with an outdated team,
5. writes the job, your current direction and this session's limits into memory,
6. creates the session with its hard budget cap, the memory store, the
   harness, the results repository and the kickoff message.

The session runs in Anthropic's cloud. The terminal follows it live; Ctrl-C
only detaches, and `npm run everloop -- watch` re-attaches at any time and replays what
you missed.

### Follow and control it from the live screen

`npm start` shows the running session and refreshes every few seconds:

- **Time** is time worked, without pauses. **Cost** and the cap come from the
  platform and cover the whole team.
- **At this pace the money lasts** divides what is left by the average cost per
  minute so far. When the team will be finished cannot be calculated: it
  decides that itself.
- Each agent has its status, working time, cost and latest step. An agent's
  cost can lag behind the total by one step.

- **Latest** shows the newest messages of the team, each with its headline and
  the sentences after it. The agents are told to start every message that way,
  in plain words. "Updates" under "Read" lists all of them; Enter opens
  one in full. Notes that only say a report was sent are left out there, and
  are in the full log.

The first menu has what there is to do now, and below it always the same places:
Builds, Research, and Settings. Below a list stands what the entry
under the cursor does.

| In the menu | What happens |
|---|---|
| Message the team | The manager reads it at its next step, or at once if you choose to interrupt |
| Raise, stop or start another › Wrap up | No new work: review, brief, publish. Lowers the cap to what is spent plus $2, if that is less |
| Raise, stop or start another › Raise the cap | Within your daily and monthly limits; going over today's limit asks separately |
| Raise, stop or start another › Stop the session | Interrupts the whole team. What is in memory is kept; the session can be continued |

Wrapping up is an instruction the team follows; the lowered cap is what the
platform enforces.

### How long is a session?

There is no fixed length. It ends when:

- the manager has finished the session's goal,
- the money cap is reached (work saved to memory by then is kept), or
- something fails that the team cannot work around.

The instructions aim for about 90 minutes (`limits.max_session_minutes`). That
is a target for the team, not a limit the platform enforces; the money cap is.

The cap can cut a session off at any moment, and the team cannot see how much
it has spent. The manager therefore starts the session brief at the beginning
and updates and publishes it after every review.

### Continue a stopped session (billed)

```bash
npm run everloop -- continue --wrap-up     # up to $2: review, brief, publish, no new work
npm run everloop -- continue --add 10      # up to $10 more to go on with the research
```

This raises the cap of the latest session, which then picks up where it
stopped, with its conversation and files. In the office, "Let the team go on" on the page of the result does the same. For an earlier session, name it:
`npm run everloop -- continue video-upscaling sesn_... --add 10`. In the live
screen, "Continue a session" lists every session that can still go on, of all
topics, also after you explored or worked on something else. It works for 7
days, for the money you name, and within your daily and monthly limits (`--ignore-daily` skips the
daily one). The session keeps the agents and instructions it started with; for a job, a
new session has today's team and goes on from its saved notes and results. Loading a long
conversation again costs money before any work is done, so for new research a
new session is usually cheaper: it starts empty and reads the memory.

## 4. Inside a session

The manager is the session's main agent. It can start the others of its floor, such as
researchers and developers, as separate agents, each with its own instructions, tools and
model. They share one sandbox disk and one budget, and they see only the task
the manager writes for them.

A research session follows `prompts/protocol-research.md`:

1. **Orient**: read direction, limits, state, experiment index, failures.
2. **Investigate**: researchers answer open questions with cited briefs.
3. **Pre-register**: the manager freezes hypothesis, baseline and success
   criteria before anything runs, and chooses a probe: a run of a few minutes
   that could already show the idea fails.
4. **Build and run**: developers run the probe, and the full experiment only if
   the probe does not stop it. They send one short report at the end, because
   every message to the manager costs money (see
   [budget management](budget-management.md)). Timing runs take turns through a
   lock, so that they do not disturb each other.
5. **Review**: the manager recomputes the deciding numbers from the raw
   results, checks them against the frozen criteria, then decides keep, explore
   or drop.
6. **Record** in memory, **publish** kept work, **report**.

An exploration session (`npm run everloop -- explore`, `prompts/protocol-explore.md`)
looks for new topics instead and leaves a ranked shortlist: `npm run everloop -- ideas`.
It works in rounds, until about 70% of the cap is used or a round adds nothing:

1. **Collect**: a small script (`research/exploration/papers.py`) lists about 240
   recent papers that people voted for, discussed, or that good venues accepted.
   This needs no model and costs nothing extra. Papers from earlier sessions are left out.
2. **First look**: the researchers read all abstracts and pick the promising ones.
3. **Read properly**: they read the best 10 to 15 papers in full and ask what could
   be built or tested from each that nobody has, and whether it exists already.
4. **Check and record**: a developer tries what is quick to try, and the manager
   updates the shortlist.

The cap is a hard limit; working in rounds up to 70% of it is an instruction.

In the live screen, "Ideas found so far" shows the idea under the cursor in full
above the list, so you read them by moving up and down. Enter on an idea lets you
say "More like this" or "Not for me", with a reason if you like, or make it a
topic. The next exploration session reads your marks before anything else
(`ideas/feedback.json` in its memory).

A build (`npm run everloop -- build`, `prompts/protocol-build.md`) goes from your
description to the result in one session, with the manager in charge:

1. **Plan**: researchers answer up to three questions that would change the plan, a
   designer sketches the most important screen when looks matter, and the manager
   writes `plan.md` with a checklist of what "done" means. It decides open
   questions itself and lists those decisions in the brief.
2. **Build**: part by part, most important first. The designer writes `design.md`,
   and developers build from it.
3. **Test**: a tester who did not build the part uses it as its user would
   (websites in a browser at phone and computer width). What is wrong goes back to
   the developer. The manager ticks only what the tester or it saw working.
4. **Publish** and update the brief after every part, then go on with the next.
   From the first part on, you can look at the website with "Website preview".

With "Show me the plan first" (`ask_first: true` in `building/builds/<name>/everloop.yaml`),
the session ends after the plan. "Approve the plan, and build it" copies the
checklist to `approval.md`, so that a later change to it would show. "Ask for
changes to the plan" sends the team back to it. Both ask for an amount.

What you say to a build that stopped goes to the same session while it can be
continued (7 days, no new files attached, and the same team, instructions and rules);
that team still knows what it did. Otherwise a new session starts from memory and
the repository.

Every job has notes of its own, so what a team learned in one does not get into another.

A job on a floor for anything else (`prompts/protocol-job.md`), such as marketing,
goes the same way: plan with a checklist, do the work part by part, have every part
checked by an agent who did not make it, publish, brief.

Your own rules for a role, in `building/rules/<role>.md`, are added at the end of its
instructions in every topic and build. The house rules of a floor are added for
everybody on it. An agent you described yourself has its job as you wrote it, inside
the common instructions for the team (`prompts/member.md`).

Print the exact instructions with
`npm run everloop -- prompt [topic] [agent]`.

What is enforced and what is an instruction:

| Rule | Enforced by |
|---|---|
| Session cap for the whole team | Platform |
| Only the configured agents can be started; no ad-hoc agents, no dynamic workflows | Platform (agent settings) |
| Researchers cannot run code or push; testers have no web tools; your own agents have only what you ticked | Platform (tools not available) |
| Model and thinking level of each agent | Platform (agent settings) |
| Network allowlist (research and exploring; builds are open); the token reaches one repository | Platform |
| With "Show me the plan first": a build costs no more than the planning cap before your yes | Platform |
| With "Show me the plan first": nothing but style sketches is built before your yes | Instruction |
| Testers change nothing in the product, and parts count only after a test | Instruction |
| Your rules for each role | Instruction |
| How many of each agent work at once, as set on the floor | Instruction (the platform allows up to 25 agents per session) |
| Only the manager commits and pushes | Instruction for everybody else |
| Criteria do not change after pre-registration | Harness check and `npm run everloop -- experiments --audit` |

## 5. Steer

```bash
npm run everloop -- steer "Focus on noisy and compressed footage"   # from the next session, until changed
npm run everloop -- steer                                           # show the current direction
npm run everloop -- tell "Skip the literature part"                 # the running session, at its next step
npm run everloop -- tell "Stop, the dataset is wrong" --now         # interrupts the whole team first
```

`steer` writes `building/topics/<topic>/direction.md` and the team's memory, newest
entry first. The manager is told that it outranks the backlog. `tell` is for
the session in progress; later sessions only know about it if the manager
records it.

## 6. After a session (free)

```bash
npm run everloop -- brief                   # what the latest session did
npm run everloop -- report                  # the whole topic: direction, state, decisions, experiments
npm run everloop -- status                  # team, budget, recent sessions
npm run everloop -- experiments --audit     # all experiments plus integrity checks
npm run everloop -- results EXP-0001
npm run everloop -- sync                    # copy memory, download outputs
```

`brief` shows the manager's own brief and adds what it could not cover: how the
session ended, and results the manager had not reviewed. It is built from the
session's records, so it exists for every session. `run` prints it at the end.

`sync` copies the memory store to `.everloop/topics/<topic>/memory-mirror/`
(old versions of memory files expire after 30 days at Anthropic; the copy
does not) and downloads session outputs. The platform lists those files without
their folders, so when a name repeats, older files get the time they were
written added.

## 7. Schedule (billed, needs your explicit approval)

```bash
npm run everloop -- schedule            # plan and worst-case cost; creates nothing
npm run everloop -- schedule --apply    # creates or updates the deployment, asks to confirm
npm run everloop -- pause               # pauses it and blocks manual runs
npm run everloop -- resume
```

Set `schedule.enabled: true` in `building/lab.yaml` first; while it is false, `--apply`
creates a deployment that never starts on its own. Only one topic can have an
active schedule at a time.

Platform behavior to know:

- Runs can start up to 15% of the interval late (at most 9 minutes).
- Missed runs are not made up after a pause.
- Errors can pause a deployment automatically; `npm run everloop -- status` shows it.
- Scheduled runs read your latest direction, because `steer` writes it to
  memory. They do not get fresh money figures and rely on the hard cap.
- After you change the team, or when you replace the GitHub
  token, run `schedule --apply` again so the deployment uses the new one.

## 8. What carries over

Nothing on the sandbox disk survives. What does:

- **Memory store**: direction, state, backlog, decisions, records, journal.
- **Results repository**: published code, write-ups and reports.
- **Session outputs**: downloaded by `npm run everloop -- sync`.
- **Harness file**: attached to every session.
