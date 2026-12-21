# Experimental strategies (untrusted)

Code here was written by a research agent and has not been reviewed. It may
run inside the cloud research sandbox. It must never run on the project
owner's computer, or be packaged as a trusted benchmark, until a human has
reviewed it and moved it into `src/vreuse/`.

To try a new strategy:

1. Create `experimental/<name>.py` with a subclass of
   `vreuse.strategies.Strategy` that implements `step(t, lr)` and reports
   work honestly in `FrameStats` (whole windows, all overheads timed).
2. Reference it from an experiment definition:
   `{"module": "experimental.<name>:<ClassName>", "label": "<label>", ...params}`.
3. Run from the harness root (`python -m vreuse run ...`) so `experimental`
   is importable.

Do not edit the metrics, the scenarios or the evaluation code to make a new
strategy look better. If an evaluation change is genuinely needed, make it a
separate, documented change and re-run the affected baselines.
