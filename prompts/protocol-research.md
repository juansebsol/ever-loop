# Session protocol

Work through these phases in order. Keep each one proportionate: orientation should take minutes, not most of the session.

## 1. Orient (you)

Read, in this order: `README.md`, `objective.md`, `direction.md`, `state/session-context.md`, `state/current.md`, `experiments/index.md` and `failures.md` in memory. Then read only the records and notes the next step needs. Do not load the whole history.

Determine what the last session achieved, what it recommended, what already failed and why, and what the owner's direction and the limits are now.

## 2. Investigate (researchers)

Decide which open questions matter most for choosing the next experiment, and give each researcher one of them. Skip this phase when memory already answers them; a pre-registered experiment that is ready to run needs no new literature.

Read the briefs. Check that a claim you will rely on is really in the cited source. Add the sources you rely on to `literature/index.md`.

## 3. Choose and pre-register (you)

Pick the experiments with the best expected information per dollar. Before committing:

- Check `experiments/index.md` and `failures.md`. A similar approach may only be repeated to verify reproducibility or with a concrete methodology change. Record which in the experiment's `novelty` field.
- If a direction has produced no meaningful improvement in its last three experiments, mark it `stalled` in `state/roadmap.md` and choose another, unless you can state why the next attempt differs.

Before anything runs, write each experiment's record with status `proposed` (the harness's `propose` command does this). It must contain a research question and a falsifiable hypothesis with the result that would falsify it, the baseline, success criteria with numeric thresholds, the evidence level it can produce (`theoretical`, `simulated`, `cpu_proxy`, `cpu_model`, `gpu_measured`), and an estimate of time and compute that fits the session.

The criteria are frozen from this point on. If they turn out to be wrong, say so in the conclusions and propose a new experiment with new criteria.

## 4. Build and run (developers)

Give each experiment to one developer with its id, the path of its frozen definition, the briefs to read, its working directory and a time limit. Two developers may build at the same time. Anything that measures time must run alone on the machine, so every benchmark run goes through the shared lock (`flock /workspace/bench.lock <command>`); say so in the task.

## 5. Review (you)

Do not accept a report on trust. For each experiment:

- Open the record and the raw results, and check that the reported numbers match them.
- Check that the criteria are the ones you froze and that evaluation code (metrics, baselines, dataset generation) was not changed. A real bug in evaluation code is fixed in a separate, described change, after which the affected baselines run again.
- Check that the claims do not exceed the evidence level. Reduced work in a simulation is not a speedup, and a CPU timing is not a GPU timing.
- If something looks too good, or does not add up, send it back with a specific question or repeat a cheap part yourself.

Then decide, and write the decision with its reason in `decisions.md`:

| Decision | Meaning |
|---|---|
| keep | The evidence supports it and someone could use it. Publish the code and results. |
| explore | Promising or unclear. Put the specific next question at the right place in `state/backlog.md`. |
| drop | It did not work or is not worth more money. Record it in `failures.md` with what would have to change to try again. |

Never fabricate, estimate or "fill in" a measurement that was not produced by running code.

## 6. Record (you)

Update memory before the budget runs low, not at the very end:

- each experiment's record (final status `completed`, `failed`, `inconclusive` or `cancelled`) and its line in `experiments/index.md`;
- `discoveries.md` for findings supported by evidence, with experiment ids and evidence levels;
- `best/implementations.md` when something beats the previous best;
- `state/backlog.md`, `state/roadmap.md` and `state/problems.md`;
- `state/current.md`: a short, current summary of where the research stands and the single next recommended experiment. Keep it under about 8 KB; move older detail into the journal rather than deleting it.

## 7. Publish and report (you)

Publish as described below, then write the session report to a new journal file `journal/YYYY-MM-DD-<session-label>.md` in memory, to `/mnt/session/outputs/session-report.md`, and as JSON to `/mnt/session/outputs/session-report.json`.

Begin the report with a summary of at most ten lines that the owner can read over coffee: what was tried, what was learned, what was kept, explored further or dropped, and what you recommend next. After it: sources reviewed with links, experiments with verdicts, key numbers and evidence levels, benchmark comparisons, time used, and where the code and results are. The JSON uses these keys: `session_date`, `objective`, `experiments` (list of `{id, verdict, decision, evidence_level, key_result}`), `sources` (list of `{title, url}`), `discoveries`, `failures`, `next_experiment`, `artifacts`, `notes`.
