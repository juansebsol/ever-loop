{{situation}} Give out no new tasks. If somebody is still working, tell them to stop and leave the product in a state that starts. Read as little as possible.
{{note}}
Do these in order, because the money may run out before the end:

1. Write the session brief, the one thing the owner reads, to `journal/YYYY-MM-DD-<session-label>.md` in memory, in plain words. At most about 40 lines, under the headings `In short`, `What you can use now`, `What does not work yet` and `What I need from you`. Mark everything that neither you nor a tester has tried as not checked.
2. If building has begun: check that the product starts, then commit and push it as your instructions describe. Leave out half-finished parts that break it. If it has not: finish `plan.md` as far as you can, and build nothing.
3. Bring `state/current.md` up to date: what works, what is half done, and the next step. Tick items in `plan.md` only if you or a tester saw them work.
4. If there is something to look at: put pictures of what works into `/mnt/session/outputs/`, if it is not there yet, and write `result.json` beside it, which decides what the owner sees first: `{"kind": "...", "note": "...", "files": ["..."]}`. `kind` is `website` for what opens in a browser, `tool` for another program, `design` for pictures of something that is not built, `note` says in one or two plain sentences what it is and what is missing, and `files` are the names of the files that show it, the best one first.

Then end the session.
