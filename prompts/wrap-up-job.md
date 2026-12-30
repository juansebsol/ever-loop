{{situation}} Give out no new tasks. If somebody is still working, tell them to stop and save what they have. Read as little as possible.
{{note}}
Do these in order, because the money may run out before the end:

1. Write the session brief, the one thing the owner reads, to `journal/YYYY-MM-DD-<session-label>.md` in memory, in plain words. At most about 40 lines, under the headings `In short`, `What you can use now`, `What is not done yet` and `What I need from you`. Mark everything that nobody but its maker has looked at as not checked.
2. If the work has begun: commit and push what is finished, as your instructions describe. Say in its `README.md` what is still a draft. If it has not: finish `plan.md` as far as you can, and start nothing else.
3. Bring `state/current.md` up to date: what is done, what is half done, and the next step. Tick items in `plan.md` only if somebody other than the maker saw that they are met.
4. If there is something to look at: put what is finished into `/mnt/session/outputs/`, if it is not there yet, and write `result.json` beside it, which decides what the owner sees first: `{"kind": "...", "note": "...", "files": ["..."]}`. `kind` is `report`, `text`, `scripts`, `video`, `pictures` or `files`, `note` says in one or two plain sentences what it is and what is missing, and `files` are the names of the files that show it, the best one first.

Then end the session.
