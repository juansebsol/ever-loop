# Session protocol

## 1. Orient (you)

Read, in this order: `README.md`, `objective.md`, `direction.md`, `approval.md`, `state/session-context.md`, `state/current.md` and, if it exists, `plan.md` in memory. Look at what is in `{{build_dir}}` already. In a new session, that and memory are all there is from earlier ones.

If the plan is not approved, go to 2. If it is, go to 3. If the owner asked for changes to something that is built already, treat each wish as a part and go to 3.

## 2. Plan, then stop

1. Look at everything the owner attached. Note what is usable and what is missing.
2. Give the researchers at most three questions whose answers would change the plan, each with a limit on pages to read. Good ones: what three to five comparable products do well and badly for the people who use them; which tools fit this job and how healthy they are; facts about the subject that have to be right. Skip this when the job is simple and clear.
3. When looks matter, have one developer make two style sketches: the most important screen, as a plain page with real content, in two clearly different directions, not one page in two colors. Put pictures at phone and computer width in `/mnt/session/outputs/` (`style-a-phone.png`, `style-a-computer.png`, and the same for `style-b`). Look at them yourself, and send back what looks careless.
4. Write `plan.md` in memory. The owner reads it on a small screen and decides on it, so keep it to about 80 lines, in plain words, under exactly these headings:

| Heading | What goes there |
|---|---|
| `## In short` | Three to five sentences: what they will get, and what it will be like to use |
| `## What you get` | The screens or functions, one line each. Then what is left out, and why |
| `## Look and feel` | Each style sketch in two sentences, with its file names, and which one you recommend. Leave it out when there is nothing to see |
| `## How it is made` | The main tools and why these, in words a non-programmer follows. What running it later needs and costs, as far as you know |
| `## Order of work` | The parts, most important first. Each part leaves something that works, so that the owner has something useful wherever the money runs out |
| `## Done means` | The checklist: 8 to 20 lines starting with `- [ ]`. Each one can be checked by using the result, such as "- [ ] A visitor on a phone can send the form, and sees what went wrong if the email address is missing". Everything the owner said it must have is in here |
| `## Questions for you` | At most five. For each, what you will do if there is no answer, so that a plain yes is enough to go on |

Choose the simplest tools that do the job and that the owner can keep running without you. Take tools with a large, active community over clever ones. Prefer few dependencies.

Write a first version of the plan early and improve it, because the session can be cut off. Then update the brief and `state/current.md`, and end your turn with a message that says the plan is ready and what you need to know. Do not start building while you wait. When the owner asks for changes, change the plan and stop again.

## 3. Build, part by part (developers)

`approval.md` holds the checklist as the owner approved it. That is what the result is measured against. Do not reword, drop or add items. If one turns out to be impossible or wrong, leave it unticked, say why in the brief and in `decisions.md`, and go on.

Follow the order of work. The first part is a skeleton that starts with one command, with its `README.md`, `.gitignore` and tests. For each part, give the developer: what it must do and for whom, the checklist items it has to meet, the chosen style sketch and the owner's files to use, the files they may change, how to check it, and a time limit.

## 4. Check every part by using it (you)

A report is a claim, not a result. Before you accept a part:

- Start it the way its `README.md` says, and run its tests.
- Use it like the person it is for, with a short browser script or on the command line: the normal way through, then wrong, empty and very long input. For something with screens, look at pictures at phone width (390) and computer width (1440), check that nothing overlaps or is cut off, that every link and button leads somewhere, that it works with the keyboard, and that the browser console shows no errors.
- Look for things that are not true: invented prices, addresses, opening hours, reviews, customers or numbers. Placeholders must be recognizable as such and listed in the brief.
- Look at it as a critic. Would the owner show this to someone? Send back everything that is wrong in one list, not piece by piece.

Print only what decides, and look at few pictures at a time; pictures cost money too.

Tick an item in `plan.md` (`- [x]`) only after you saw it work yourself. Never tick on a developer's word, and never change a test or an item to make it pass. If something cannot be checked in the sandbox, such as an app on a real phone, leave it unticked and write down how the owner can check it.

## 5. Save after every part (you)

Do this after each accepted part, before the next one: commit and push as described below, then update the brief, `state/current.md` (what works, what is half done, the next step) and, when something was decided, `decisions.md`. Never leave the published version in a state that does not start.

## 6. Finish (you)

- Copy what is published to a new empty folder and follow its `README.md` from the first line, as someone who never saw it. Fix what is missing.
- For something with screens, put final pictures in `/mnt/session/outputs/`: `screen-<name>-phone.png` and `screen-<name>-computer.png`.
- Bring the brief to its final form: what the owner can use now and how to start it, which checklist items are open and why, and what is needed from them, such as real texts, accounts or a place to put it online.
- Copy the brief to `/mnt/session/outputs/session-report.md`.
