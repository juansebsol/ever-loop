# Budget management

EverLoop never relies on the agent's instructions to limit spending. Every
limit below says what enforces it, and the last section lists what cannot be
guaranteed.

## Your budget

| | Target | Configured in `projects/video-upscaling/everloop.yaml` |
|---|---|---|
| Anthropic credits | $500/month, expiring monthly | `anthropic_monthly_credits_usd: 500` (informational) |
| Research spend, per session | | `session_usd: 5` |
| Research spend, per day | $10 initially | `daily_usd: 10` |
| Research spend, per month | at most $450 | `monthly_usd: 450` |
| GPU | $0 target, $10 maximum | `gpu_monthly_usd: 10`; no paid provider is enabled |
| Infrastructure | $0 | nothing to run |

## Enforcement layers

### 1. Console spend limit (hard, organization level, you set it)

This is the only limit that also covers spend EverLoop does not know about.

- Create a **dedicated, non-default workspace** for EverLoop in the Claude
  Console, set its monthly spend limit (for example $450), and create the API
  key there (or select that workspace when signing in with `ant auth login`).
  A spend limit on the default workspace may not stop Managed Agents
  sessions, which is why a dedicated workspace is recommended.
- Set `EVERLOOP_WORKSPACE` to that workspace's id so session links open in
  the right place.
- Plan credits expire monthly. When credits run out, requests stop unless
  you have purchased credits or auto-reload. Keep auto-reload off if you want
  credits to be the ceiling.

### 2. Session budget (hard, platform-enforced, per session)

Every session EverLoop creates carries
`budget: {type: "limit", max_list_cost: {amount: "500", currency: "USD"}}`.
List cost covers model tokens at list price, web searches ($10 per 1,000)
and session running time ($0.08 per hour while running). It is priced at list
rates, so the cap fires at or before the actual charge.

- The check runs before each model request, so a session can overshoot the
  cap by **one in-flight request** (typically cents, at most a long turn).
- At the cap the session stops with `stop_reason: budget_reached`. EverLoop
  reports this; the agent's work up to that point is in memory if it saved
  as it went, which the prompt requires.
- A scheduled deployment applies the same cap **to each run**, not in total.

### 3. Schedule math (EverLoop, before a schedule is created)

`everloop schedule` computes the worst case: the most runs the cron
expression can start in one calendar day and in any 31-day window (with a
margin for daylight-saving changes and scheduling jitter), times the session
cap. If that exceeds the daily or monthly ceiling, the schedule is refused.
For `0 6,18 * * *`: 2 runs/day × $5 = $10/day, 62 runs × $5 = $310 per 31
days.

Applying a schedule always needs `--apply`, shows the worst-case monthly
spend, and asks for confirmation.

### 4. Preflight (EverLoop, before every manual run)

`everloop run` reads actual spend from the platform (`usage.list_cost` of
the agent's sessions, including scheduled ones) and starts a session only if
today's spend + the new session's full cap fits the daily ceiling, and the
same for the month. While a schedule is active it also **reserves the
worst-case cost of scheduled runs still to come** today and this month, so
manual and scheduled runs together cannot exceed the ceilings. Only one
session per project runs at a time.

With the default settings, an active schedule uses the whole $10 daily
ceiling, so manual runs are refused on scheduled days. Pause the schedule or
raise `daily_usd` to run extra sessions.

### 5. Soft limits (the agent's instructions)

Experiments per session, a time box, and "stop new work at about 80% of the
cap". These save money in the normal case but are not guarantees.

## What cannot be guaranteed

- **Overshoot by one request** per session (layer 2).
- **Spend outside EverLoop.** Preflight only sees this project's sessions.
  Other projects, other tools or manual API use in the same workspace are
  covered only by the Console spend limit (layer 1).
- **Scheduled runs cannot be blocked by EverLoop once applied.** A
  deployment starts sessions on its own. The schedule math bounds them, and
  `everloop pause` pauses the deployment.
- **Daily ceilings are evaluated in the schedule's timezone;** the Console
  limit is monthly.
- **GPU providers.** No paid provider is enabled. Each will be enabled only
  with a provider-side hard cap: a Modal workspace budget, a prepaid Salad
  balance with auto-recharge off. Until that is configured and verified, the
  integration stays disabled (config validation refuses it).

## Cost estimate

Opus 5.5 list prices: $4 per million input tokens, $20 per million output
tokens (thinking counts as output), $0.20 per million cached input tokens,
cache writes at 1.25× input. Plus $0.08 per session-hour and $0.01 per web
search.

A typical 60-minute research session (an estimate, to be replaced with
measured numbers after the first sessions):

| Item | Assumption | Cost |
|---|---|---|
| Cached context re-reads | 80 turns × 60k tokens | $0.96 |
| New context (cache writes) | 80 × 2.5k tokens | $1.00 |
| Output and thinking | 80 × 1.2k tokens | $1.92 |
| Web searches | 10 | $0.10 |
| Running time | 1 hour | $0.08 |
| **Total** | | **≈ $4** |

So a $5 cap fits a typical session, and heavy sessions will hit it and stop.

| Monthly scenario | Anthropic | GPU | Infra | Total |
|---|---|---|---|---|
| Manual, about one session a day | ≈ $120 | $0 | $0 | ≈ $120 |
| Schedule twice a day, typical | ≈ $250 | $0 | $0 | ≈ $250 |
| Schedule twice a day, every session at its cap | $310 (hard bound) | $0 | $0 | $310 |
| Configured ceiling | $450 | $10 | $0 | $460 |

The schedule bound leaves about $190 of monthly credits for other use. To use
more of the expiring credits, raise `session_usd` or the schedule frequency
and keep the schedule math within the ceilings; `everloop doctor` shows the
worst case for any change.

## Commands

```bash
everloop costs video-upscaling      # spend per session against the ceilings
everloop status video-upscaling     # today, month, next-session preflight
everloop schedule video-upscaling   # worst-case math, creates nothing
everloop pause video-upscaling      # block runs and pause the schedule
```
