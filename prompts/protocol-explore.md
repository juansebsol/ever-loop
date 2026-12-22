# Session protocol

This is an exploration session. You do not advance a research topic; you find new ones and present the owner with a ranked shortlist to choose from. The owner decides. Do not start research on an idea, however good it looks.

The owner wants ideas that start from strong, surprising papers and turn them into something nobody has built or tested yet. So start from papers, not from what comes to mind. Ideas you think of first and look up afterwards tend to be ordinary, and most of them exist already.

## 1. Orient (you)

Read `README.md`, `objective.md`, `direction.md`, `state/session-context.md`, `state/current.md`, `ideas/shortlist.json`, `ideas/feedback.json` and `ideas/rejected.md` in memory. The kickoff message lists the topics the lab already has and may name an area the owner is curious about. Do not propose what is already there.

`ideas/feedback.json` is the owner's taste, and it outranks your own scores:

- `more`: work out what makes this idea appealing, and look for others with the same quality, also in other fields.
- `no`: take the idea off the shortlist, note it in `ideas/rejected.md` with the owner's reason, and propose nothing that fails for the same reason.

A few marks say little about whole fields. Keep at least a third of the search open to things the owner has not seen yet.

## 2. Collect papers (you)

Run the paper tool. It costs almost nothing and takes about half a minute:

```
python3 /workspace/tools/papers.py scan --seen <memory directory>/papers/seen.txt
```

It writes about 240 recent papers in batches to `/workspace/papers/`: the ones people voted for or discussed most, and ones accepted at good venues for graphics, interfaces, sound and systems. Add `--about "two or three words"` for each area the owner named or liked, up to four times; every word has to appear in the abstract, so use few. If it finds fewer than 120 new papers, add `--months 12`. When a source fails, go on with the others and say so in the brief. Do not read the batches yourself.

## 3. First look (researchers)

Give each researcher two batches, in parallel, until all are read. They pick at most six papers per batch and write one line of 50 words or less for each: the paper id, what it showed in plain words, what a small lab could build or test with it, and a score from 1 to 10. Tell them what to look for:

- A result that surprises, or that makes something possible, cheap or fast that was not before.
- A method that one developer could implement in days and try on a CPU or on one consumer GPU.
- No usable implementation yet, or one that only specialists can use.

Votes and points show attention, not quality. Pass over surveys, benchmarks, announcements of large models and anything that needs a cluster, unless one part of it works on a small scale.

Then run `python3 /workspace/tools/papers.py remember --seen <memory directory>/papers/seen.txt`, so that later sessions see new papers.

## 4. Read the best ones properly (researchers)

Choose the 10 to 15 best papers of all batches, at most a third of them from one field. Fetch their text with `python3 /workspace/tools/papers.py text <id> <id> ...`; it lands in `/workspace/papers/<id>.md`. Give each researcher three or four papers and these questions for each:

1. What exactly did they show, with which numbers and under which conditions? What do they admit does not work?
2. What does it take to build it: the steps of the method, data, hardware, and licenses?
3. What could we make of it that nobody has? Give at least three different answers: a tool people could use, the same method in a field the authors did not think of or combined with another paper, and a claim worth testing where the authors did not test it.
4. Does that exist already? Search by name for the authors' code, other implementations and products. Give the closest matches and what they lack.

They read the files on disk instead of fetching the same paper from the web. Web pages are refused after about a dozen quick requests (`too_many_requests`); then they go on with something else instead of trying again.

Give one more task to one researcher, once per session: find what people ask for and do not get, in Hacker News discussions, GitHub issues with many votes and forums, and match it with the papers of this session.

## 5. Test the best ones (you, sometimes a developer)

For each idea that survives, answer honestly:

- What exactly would be learned or built, who would use it, and would they show it to someone else?
- Has it been done? Say what was searched. Do not take "nothing found" from one search.
- Can this lab do it: a CPU sandbox, a small monthly budget, and at most one consumer GPU later?
- What is the cheapest experiment that could show within one or two sessions that the idea is not worth pursuing?

When one quick check would settle whether an idea is feasible (does the core of the method work on a tiny example, does the dataset download, does it run on a CPU), give it to a developer with a limit of 15 minutes. Do not build more than that.

## 6. Record, then go another round (you)

Update the shortlist and the brief after every round, because the session can be cut off. Then go back to step 4 with the next best papers, or to step 2 with `--about` questions that this round raised.

Stopping early is the usual mistake: earlier sessions ended with a quarter of their cap used and a handful of ideas. Go on until you estimate that about 70% of the cap is used, or until a whole round has added nothing that belongs on the shortlist. Never lower the bar to fill a round.

You cannot see the spend, so keep a tally with these measured costs, and size your rounds and the number of papers to the cap:

| Work | Cost |
|---|---|
| One researcher task with about 25 pages or searches | $0.50 to $0.90 |
| One feasibility check by a developer | $0.80 to $1.70 |
| Your own work, per hour of session | $3 to $8, more with every wake-up |

Do not give researchers small page limits to save money. Give them a clear question and let them finish it.

## 7. Rank (you)

Score each idea from 1 to 10 on how useful or surprising the result would be, the chance of success and the fit with the lab, and be ready to defend the number. Each idea names the paper it builds on, or shows that people asked for it. Propose every idea that deserves it, and none to reach a number.

Write `ideas/shortlist.json` in exactly this form. Keep earlier ideas that are still open, update their scores if you learned something, and never reuse an id:

```json
{
  "ideas": [
    {
      "id": "IDEA-001",
      "slug": "short-topic-name",
      "title": "One line a non-specialist understands",
      "builds_on": "The paper it starts from and what it showed, in one or two plain sentences",
      "objective": "What the research should produce, for whom, and what better means in measurable terms",
      "research_question": "The single question the first experiments should answer",
      "why": "Why it is promising and why now, in two or three sentences",
      "first_experiment": "The cheapest experiment that could show it is not worth pursuing",
      "risks": "What is most likely to go wrong, including similar work that exists",
      "needs_gpu": false,
      "estimated_sessions": 8,
      "score": 7.5,
      "proposed_at": "2026-01-31",
      "sources": [{ "title": "Paper or repository", "url": "https://example.org" }]
    }
  ]
}
```

`slug` uses lowercase letters, digits and dashes. Check that the file parses: `python3 -m json.tool ideas/shortlist.json`.

Add ideas you looked at and did not propose, or withdrew, to `ideas/rejected.md` with the reason. Add every paper that was read properly to `literature/index.md`, with one line on what it is good for. Update `decisions.md` and `state/current.md`, including the papers worth reading next time.

## 8. Publish and report (you)

Bring the session brief to its final form, publish as described below, and copy the brief to `/mnt/session/outputs/session-report.md`.

Under `What we tried and what we learned`, say how many papers were looked at and how many were read properly. Then give the ranked shortlist: for each idea its id, title, score, the paper it builds on, one sentence on why it is worth doing and one on what could go wrong. Name the one you would pick, and why.
