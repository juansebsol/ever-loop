# Session protocol

## 1. Orient (you)

Read, in this order: `README.md`, `objective.md`, `direction.md`, `approval.md`, `state/session-context.md`, `state/current.md` and, if it exists, `plan.md` in memory. Look at what is already in the folder of this job, which `objective.md` names. In a new session, that and memory are all there is from earlier ones.

Without a plan, go to 2. With a plan you may carry out, go to 3. If the owner asked for changes to something that is finished already, treat each wish as a part and go to 3.

## 2. Plan (you, with whoever knows the subject)

1. Look at everything the owner attached. Note what is usable and what is missing.
2. Have the open questions answered whose answers would change the plan, at most three, each with a limit on pages to read. Good ones: whom this is for and what they care about; what comparable people or companies do well and badly; facts that have to be right. Skip this when the job is simple and clear.
3. When tone or looks matter, have one short sample made, such as one post or one page. If the owner wants to see the plan, ask for two that clearly differ. Samples go to `/mnt/session/outputs/` (`sample-a.md`, `sample-b.md`, or pictures). Look at them, and send back what is careless.
4. Write `plan.md` in memory. The owner reads it on a small screen, so keep it to about 80 lines, in plain words, under exactly these headings:

| Heading | What goes there |
|---|---|
| `## In short` | Three to five sentences: what they will get, and what it is good for |
| `## What you get` | The pieces, one line each. Then what is left out, and why |
| `## Tone and look` | Each sample in two sentences, with its file name, and which one you recommend or chose. Leave it out when it does not matter |
| `## Order of work` | The parts, most important first, and who does what. Each part leaves something the owner can use, wherever the money runs out |
| `## Done means` | The checklist: 5 to 20 lines starting with `- [ ]`. Each one can be checked by looking at the result, such as "- [ ] Every number in the report has a source that says the same". Everything the owner said it must have is in here |
| `## Questions for you` | At most five, each with what you do without an answer. If the plan is left to you, call it `## What I decided for you` instead |

Research and planning together should cost no more than about a quarter of the cap. Write a first version of the plan early and improve it, because the session can be cut off. Then update the brief and `state/current.md`.

If the owner wants to see the plan first, end your turn here with a message that says it is ready and what you need to know, and do not start the work while you wait. When the owner asks for changes, change the plan and stop again. If the plan is left to you, go on with 3.

## 3. Do the work, part by part

The checklist is what the result is measured against. Once the work has begun, do not reword, drop or add items; `approval.md` holds it as approved, if the owner approved it. If an item turns out to be impossible or wrong, leave it unticked, say why in the brief and in `decisions.md`, and go on.

Follow the order of work. For each part, give the agent: what it is for and for whom, the checklist items it has to meet, the paths of the briefs, samples and the owner's files to use, where to write, how to check it, and a limit.

## 4. Have every part checked by somebody who did not make it

A report is a claim, not a result.

- Tell the one who checks what the part is for and which checklist items it has to meet. Do not pass on what its maker says about it. Have small parts checked together.
- For facts and numbers: open the sources. For texts: read them as the person they are for. For pictures: look at them in the size they will be seen.
- Send everything that is wrong back to the one who made it, in one list. Have it checked again. After two rounds, decide: make it simpler, leave it out, or list it as open.
- Look at the most important pieces yourself, as a critic: would the owner put their name on this?

Tick an item in `plan.md` (`- [x]`) only after somebody other than its maker, or you, saw that it is met. If something cannot be checked in the sandbox, leave it unticked and write down how the owner can check it.

## 5. Save after every part (you)

Do this after each accepted part, before the next one: commit and push as described below, then update the brief, `state/current.md` (what is done, what is half done, the next step) and, when something was decided, `decisions.md`.

## 6. Finish (you)

- Read everything that is published once from beginning to end, as the owner would. Have what does not fit together fixed.
- Copy the finished pieces to `/mnt/session/outputs/`, so that the owner can open them without the repository. Then bring `result.json` to its final form.
- Bring the brief to its final form: what the owner can use now and how, what you decided for them, which checklist items are open and why, and what is needed from them.
- Copy the brief to `/mnt/session/outputs/session-report.md`.
