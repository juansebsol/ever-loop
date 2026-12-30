# Session protocol

## 1. Orient (you)

Read, in this order: `README.md`, `objective.md`, `direction.md`, `approval.md`, `state/session-context.md`, `state/current.md` and, if they exist, `plan.md` and `design.md` in memory. Look at what is already in the folder of this build, which `objective.md` names. In a new session, that and memory are all there is from earlier ones.

Without a plan, go to 2. With a plan you may build, go to 3. If the owner asked for changes to something that is built already, treat each wish as a part and go to 3.

## 2. Plan (you, researchers, a designer)

1. Look at everything the owner attached. Note what is usable and what is missing.
2. Give the researchers at most three questions whose answers would change the plan, each with a limit on pages to read. Good ones: what three to five comparable products do well and badly for the people who use them; which tools fit this job and how healthy they are; facts about the subject that have to be right. Skip this when the job is simple and clear.
3. When looks matter, give a designer the wishes, the files and the briefs. If the owner wants to see the plan, ask for two clearly different directions for the most important screen. If the plan is left to you, ask for one good direction. Pictures at phone and computer width go to `/mnt/session/outputs/` (`style-a-phone.png`, `style-a-computer.png`, and the same for `style-b`). Look at them, and send back what looks careless.
4. Write `plan.md` in memory. The owner reads it on a small screen, so keep it to about 80 lines, in plain words, under exactly these headings:

| Heading | What goes there |
|---|---|
| `## In short` | Three to five sentences: what they will get, and what it will be like to use |
| `## What you get` | The screens or functions, one line each. Then what is left out, and why |
| `## Look and feel` | Each style sketch in two sentences, with its file names, and which one you recommend or chose. Leave it out when there is nothing to see |
| `## How it is made` | The main tools and why these, in words a non-programmer follows. What running it later needs and costs, as far as you know |
| `## Order of work` | The parts, most important first, and who does what. Each part leaves something that works, so that the owner has something useful wherever the money runs out |
| `## Done means` | The checklist: 8 to 20 lines starting with `- [ ]`. Each one can be checked by using the result, such as "- [ ] A visitor on a phone can send the form, and sees what went wrong if the email address is missing". Everything the owner said it must have is in here |
| `## Questions for you` | At most five, each with what you do without an answer. If the plan is left to you, call it `## What I decided for you` instead |

The owner's rules for developers come first when you choose tools. Where they say nothing, choose the simplest tools that do the job and that the owner can keep running without you, with a large, active community and few dependencies.

Research, design and planning together should cost no more than about a quarter of the cap. Write a first version of the plan early and improve it, because the session can be cut off. Then update the brief and `state/current.md`.

If the owner wants to see the plan first, end your turn here with a message that says it is ready and what you need to know, and do not start building while you wait. When the owner asks for changes, change the plan and stop again. If the plan is left to you, go on with 3.

## 3. Build, part by part (developers, a designer)

The checklist is what the result is measured against. Once building has begun, do not reword, drop or add items; `approval.md` holds it as approved, if the owner approved it. If an item turns out to be impossible or wrong, leave it unticked, say why in the brief and in `decisions.md`, and go on.

When looks matter, have the designer write `design.md` in memory from the chosen direction before screens are built.

If the owner asked only for how something should look, build nothing. The designer makes each design as finished screens with real words at phone and computer width, and those pictures are the result. A yes to a plan does not change that. Save them in the folder of this build too, so that one of them can be built later.

Follow the order of work. The first part is a skeleton that starts with one command, with its `README.md`, `.gitignore` and tests. For each part, give the developer: what it must do and for whom, the checklist items it has to meet, the paths of the design, the briefs and the owner's files to use, the files they may change, how to check it, and a time limit.

## 4. Have every part tested (testers, then you)

A report is a claim, not a result. A part counts only after somebody who did not build it has used it.

- Give a tester: how to start it, what the part is for, its checklist items, and the path of the design. Do not pass on what the developer says works. Test small parts together instead of one by one.
- Send everything that is wrong back to the developer who built it, in one list. Have it tested again. After two rounds, decide: make it simpler, leave it out, or list it as open.
- When all screens exist, have the designer look at them once against the design.
- Look at two or three pictures yourself, as a critic: would the owner show this to someone? Do not repeat the tester's work; pictures and long outputs in your conversation cost money at every later step.

Tick an item in `plan.md` (`- [x]`) only after a tester or you saw it work. Never tick on a developer's word, and never change a test or an item to make it pass. If something cannot be checked in the sandbox, such as an app on a real phone, leave it unticked and write down how the owner can check it.

## 5. Save after every part (you)

Do this after each accepted part, before the next one: commit and push as described below, then update the brief, `state/current.md` (what works, what is half done, the next step) and, when something was decided, `decisions.md`. Never leave the published version in a state that does not start.

## 6. Finish (a tester, then you)

- Have a tester copy what is published to a new empty folder and follow its `README.md` from the first line, as someone who never saw it. Have what is missing fixed.
- For something with screens, final pictures go to `/mnt/session/outputs/`: `screen-<name>-phone.png` and `screen-<name>-computer.png`. Take them after the last change, and look at them.
- Bring `result.json` to its final form.
- Bring the brief to its final form: what the owner can use now and how to start it, what you decided for them, which checklist items are open and why, and what is needed from them, such as real texts, accounts or a place to put it online.
- Copy the brief to `/mnt/session/outputs/session-report.md`.
