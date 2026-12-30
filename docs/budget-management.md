# Budget management

EverLoop never relies on the agents' instructions to limit spending. Every
limit below says what enforces it, and a section at the end lists what cannot
be guaranteed.

## Your budget

| | Setting in `building/lab.yaml` | In a new building |
|---|---|---|
| One session, whole team | `session_usd` | $20 (`run --cap 5` lowers it for one session) |
| One day, all floors | `daily_usd` | $20 |
| One month, all floors | `monthly_usd` | $100 |
| GPU | `gpu_monthly_usd` | $10 maximum, $0 today: no paid provider is enabled. GPU time from a [Google plan](guide.md#gpu-time) is not counted here, because it costs nothing extra |
| Monthly credits | `anthropic_monthly_credits_usd` | $500 (informational) |

$100 a month at $20 a session is five sessions that use their whole cap. The ceilings are shared by all floors. With these values one
session at its full cap fills a day, so for several at once, raise `daily_usd` or give
each a smaller cap: `npm run everloop -- limits --daily 60`.

In the office and the live screen, all three are under "Settings", then
"Spending". Days and months are only limited for the whole building. A floor can
say how much one of its sessions may have (`session_usd` in `building/floors/<floor>.yaml`).

`session_usd` is the most you can choose; the amount itself you choose each time you
start something. When the daily limit is reached, the office and the live screen say so,
and nothing new starts until midnight (in the time zone of `building/lab.yaml`), unless you allow
it for that one session. The monthly limit has no such exception: raise it, or wait for the
next month. Lowering a limit does not change sessions that are at work: they
keep the cap they started with, until you stop them.

## Enforcement layers

### 1. Console spend limit (hard, you set it)

This is the only limit that also covers spend EverLoop does not know about.
Set a monthly limit for the **organization** in the Claude Console and keep it
at or slightly above `monthly_usd`.

Workspaces can have limits of their own, but the documentation does not say
clearly how those apply to Managed Agents sessions, so do not rely on a
workspace limit alone. If credits should be the ceiling, keep auto-reload off.

### 2. Session budget (hard, platform-enforced, per session)

Every session carries
`budget: {type: "limit", max_list_cost: {amount: "1000", currency: "USD"}}`
(the amount is in cents). It covers the whole team: tokens of every agent at
list price, web searches ($10 per 1,000) and running time ($0.08 per hour).

- The check runs before each model request, so the total can exceed the cap by
  **one request per agent that is working at that moment**: with the
  ready-made team for research, at most three; with the one for websites, at most five.
  That is typically cents each, and can be more for a very long answer. Several sessions at once each have
  their own small overshoot.
- At the cap everyone stops (`budget_reached`). Work saved to memory by then
  is kept, which is why the manager is told to save as it goes and to wind
  down at about 70%.
- There is no cap per agent. One expensive agent can use up the session.
- A schedule applies the same cap **to each run**, not in total.

Dynamic workflows and ad-hoc agents, which are on by default for agents that
manage a team, are switched off. They would let one session start many more
agents than the team you approved, and spend the cap much faster.

### 3. Schedule math (EverLoop, before a schedule is created)

`npm run everloop -- schedule` computes the worst case: the most runs the cron expression
can start in one calendar day and in any 31-day window (with a margin for
daylight-saving changes and jitter), times the session cap. If that exceeds a
ceiling, the schedule is refused. For the default `0 6 * * 1-5` (weekdays at
6:00): 1 run a day × $20 = $20 fits, but 23 runs × $20 = $460 per 31 days does
not fit $250. Choose fewer days or a lower session cap before enabling it.

Applying needs `--apply`, shows the worst case and asks for confirmation. Only
one topic can have an active schedule.

### 4. Preflight (EverLoop, before every manual run)

`npm run everloop -- run` reads actual spend from the platform for the sessions of
**all floors**, including scheduled and archived ones. It starts a session
only if today's spend plus the new session's full cap fits the daily ceiling,
and the same for the month. An active schedule's
remaining runs are reserved first.

Any number of sessions can run at the same time. Each counts as if it had already
spent its whole cap, so together they cannot go over a ceiling, apart from the small
overshoot above. The office shows that money as "set aside". A running session without
a cap (one that was not started by EverLoop) blocks new ones, because nobody knows what
it will cost. On the same topic or build only one session runs at a time: two would
write the same notes.

Two starts within the same second, from two windows, are not coordinated: each may
see the money as free. The caps of both still hold.

To start one session past the daily ceiling, add `--ignore-daily`. The session
cap and the monthly ceiling still apply; to go past those, change your limits
(and your Console limit).

`npm run everloop -- continue` runs the same check for the extra money. It raises the cap
of a stopped session to what it has spent plus the amount you give, and that
extra spend counts on the day you continue it.

With the default settings a scheduled run reserves the whole $20 of its day, so
a manual run that day is refused. Raise `daily_usd`, or pause the schedule.

### 5. Instructions (not a guarantee)

The team size, experiments per session, the time target and the wind-down at
70% save money in the normal case. Nothing enforces them.

## What cannot be guaranteed

- **Small overshoot** of the session cap (layer 2).
- **Spend outside EverLoop.** Other tools or manual API use in the same
  account are covered only by the Console limit.
- **Deleted sessions.** EverLoop reads spend from the session list. If you
  delete a session in the Console, its cost disappears from EverLoop's
  figures, though not from your bill. Archive sessions instead.
- **Scheduled runs start on their own** once applied. The schedule math bounds
  them, and `npm run everloop -- pause` or `npm run everloop -- topic switch` stops them.
- **Daily ceilings** use the schedule's timezone; the Console limit is monthly.
- **GPU time from your Google plan** cannot cost money: without units, Google stops. The limit you
  set for the team is checked before a session and about once a minute while EverLoop is open. A
  team that works while everything is closed can pass it, up to what your plan has.
- **AI clips, pictures and music** are paid at Google, outside the cap of a session. You choose an amount
  for each job, and the program that makes the clips counts and stops there. The most for a month is checked
  before every start, and a job at work counts with its whole amount. But that agents use only this program is
  an instruction, not a lock. The lock is the monthly spend cap that you set at Google, and Google can notice
  it up to 10 minutes late.
- **A narrator from ElevenLabs** takes credits of your plan there, not dollars. The same program stops at 10,000
  letters each time you start the team; a session that you only continue keeps what it had left. The lock is
  the credit limit of the key at ElevenLabs. A narrator from Google is paid from the amount of the job.
- **Paid GPU providers.** None is enabled. Each will need a provider-side hard cap
  first; until then the configuration check refuses it.

## Cost estimate

List prices per million tokens (cached input is what agents re-read each step):

| Model | Input | Output | Cached input |
|---|---|---|---|
| Fable 5.2 | $8 | $40 | $0.20 |
| Opus 5.6 (manager, developers) and 5.5 | $4 | $20 | $0.20 |
| Sonnet 5.6 (researchers) and 5.5 | $2 | $10 | $0.10 |
| Haiku 5.5, up to 100,000 tokens of context | $0.10 | $0.50 | $0.01 |

You choose the model and the thinking level of every agent on its floor;
`npm run everloop -- models` shows the prices there too. Beyond 100,000 tokens Haiku
costs five times as much.

Writing to the cache costs 1.25 times the input price.

Measured in the first session (2026-12-22, three experiments, 76 minutes). It
ended at $10.55 against a $10 cap, before the manager could publish:

| Agent | Cost | Working time |
|---|---|---|
| Developer (Opus 5.6), one | $5.35 | 72 min |
| Manager (Opus 5.6) | $3.94 | 5 min |
| Researcher (Sonnet 5.6), one | $1.16 | 3 min |
| Running time | $0.10 | |

Most of the manager's cost was reading: only $0.59 of it was output. The prompt
cache lasts five minutes, so an agent that is woken after a longer wait pays
for its whole context again. Two progress messages from the developer cost
$1.24 that way, and the final report $0.74, which used up the last of the cap.

`npm run everloop -- continue --wrap-up` finished that session for another $1.15: review,
brief, publishing and memory. About $0.75 of that was expected just for loading
the long conversation again.

The instructions were changed after that:

- Developers write progress to a file and send one short report at the end.
- The manager works from notes, reports and deciding numbers, not source code.
- A probe of a few minutes comes before every full experiment.

For the same work this should bring the manager to between $1 and $2. That is
an estimate until the next session is measured, and like all instructions it is
not a guarantee: the session cap is. Check it with `npm run everloop -- costs` and the
session's page in the Console.

The other kinds of work, measured in December 2026:

| Session | Cost | Time | How it ended |
|---|---|---|---|
| Exploring, the first two | $5.24 and $6.11 | 12 and 15 min | by itself |
| Exploring from papers | $20.03 | 30 min | at its $20 cap |
| Building a website, with designer and tester | $44.89 | 199 min | by itself, below its $45.45 cap |

If good sessions keep stopping at the cap, raise `session_usd` and `daily_usd`
together, or give the manager less to do. Running developers on Sonnet 5.6
halves their price per token: `npm run everloop -- floor change research developer --model sonnet-5.6`.

| Month | Anthropic |
|---|---|
| 12 sessions, each at its $20 cap | $240 |
| Configured ceiling | $100 |

The rest of the $500 in credits is unused at these settings. To use more, raise
your Console limit, then `monthly_usd` and `daily_usd`; `npm run everloop -- doctor`
shows the worst case for any change.

## Commands

```bash
npm run everloop -- floors        # which floors are at work, and what each one spent
npm run everloop -- limits        # the ceilings; --session, --daily, --monthly change them
npm run everloop -- costs         # spend per session against the ceilings, all floors
npm run everloop -- status        # today, this month, and whether the next session fits
npm run everloop -- schedule      # worst-case math, creates nothing
npm run everloop -- pause         # block runs and pause the schedule
```
