# Session protocol

This is an exploration session. You do not advance a research topic; you find new ones and present the owner with a ranked shortlist to choose from. The owner decides. Do not start research on an idea, however good it looks.

## 1. Orient (you)

Read `README.md`, `objective.md`, `direction.md`, `state/session-context.md`, `state/current.md`, `ideas/shortlist.json` and `ideas/rejected.md` in memory. The kickoff message lists the topics the lab already has and may name an area the owner is curious about. Do not propose what is already there.

## 2. Search widely (researchers)

Split the search into different areas or angles, one per researcher, so they do not find the same things. Ask each for at most five candidates with sources, looking for open problems, results that nobody has reproduced or combined, papers whose method was never made practical, and tools people keep asking for. Two or three rounds are usually enough.

## 3. Test the best ones (you, sometimes a developer)

For each candidate that survives a first look, answer honestly:

- What exactly would be learned or built, and who would use it?
- Has it been done? Search for it by name before believing it is new, and say what you searched.
- Can this lab do it: a CPU sandbox, a small monthly budget, and at most one consumer GPU later?
- What is the cheapest experiment that could show within one or two sessions that the idea is not worth pursuing?

When one quick check would settle whether an idea is feasible (does the dataset download, does the library run on CPU), give it to a developer with a limit of 15 minutes. Do not build anything.

## 4. Rank and record (you)

Score each idea from 1 to 10 on expected value, chance of success and fit with the lab, and be ready to defend the number. Aim for three to seven strong ideas. Two good ones are better than seven padded ones.

Write `ideas/shortlist.json` in exactly this form. Keep earlier ideas that are still open, update their scores if you learned something, and never reuse an id:

```json
{
  "ideas": [
    {
      "id": "IDEA-001",
      "slug": "short-topic-name",
      "title": "One line a non-specialist understands",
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

Add ideas you looked at and did not propose, or withdrew, to `ideas/rejected.md` with the reason. Update `literature/index.md`, `decisions.md` and `state/current.md`.

## 5. Publish and report (you)

Publish as described below, then write the session report to a new journal file `journal/YYYY-MM-DD-<session-label>.md` in memory and to `/mnt/session/outputs/session-report.md`.

Begin the report with the ranked shortlist: for each idea its id, title, score, one sentence on why it is worth doing and one on what could go wrong. Then name the one you would pick, and why.
