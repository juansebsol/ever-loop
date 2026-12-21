# vreuse: cross-frame tile reuse benchmark

The trusted experiment harness for EverLoop's `video-upscaling` project. It
measures how much upscaling work can be skipped by reusing previously
upscaled tiles across video frames, and what that costs in quality,
on CPU, deterministically, with numpy as its only dependency.

```bash
pip install -e '.[test]'
python -m vreuse check                     # invariants the experiment relies on
python -m vreuse scenarios                 # the 12 synthetic scenarios
python -m vreuse run experiments/EXP-0001.json --memory <memory dir> --outputs <dir>
python -m pytest -q
```

## What it measures

- **Exact tiling.** Each tile is inferred on a window that extends its core
  by a halo equal to the model's receptive radius (34 px for RePixel's
  General/Art presets). The tile's core then equals whole-frame inference
  exactly. `check` and the tests verify this, and verify that a smaller
  halo is *not* exact.
- **Work is counted in window pixels, including the halo.** Skipping a tile
  saves its whole window; re-inferring one costs its whole window. "Work
  saved" is relative to `tiled_full`, which is what a VRAM-limited GPU does
  anyway.
- **Time** is measured per frame and split into detection, motion
  estimation, inference and stitching (data movement). It describes this
  numpy implementation on this CPU, and is never presented as a GPU speedup.
- **Quality** against whole-frame inference of the same model (PSNR, SSIM,
  worst frame, max error) and against ground truth; **temporal error**
  (flicker relative to ground-truth motion); **ghosting** (error where the
  content changed); **seams** (error steps at tile boundaries beyond those
  elsewhere).

## Strategies

| Name | What it does |
|---|---|
| `full` | Whole frame in one pass; the quality reference |
| `tiled_full` | Every tile every frame |
| `reuse_exact` | Reuse when the input window is bit-identical to the one that produced the cache (lossless) |
| `reuse_threshold` | Reuse when windows differ by at most tau (3x3 local mean of the absolute difference) against the anchor window, or the previous frame (`reference: previous`) |
| `reuse_refresh` | `reuse_threshold` plus a full refresh every K frames and on histogram scene cuts |
| `motion_global` | One integer global shift per frame (phase correlation); reuses the shifted previous output where the shifted input matches; per-pixel age limit |

## Experiment records and integrity

An experiment definition (`experiments/EXP-0001.json`) states the
hypothesis, the falsification condition and the success criteria before
anything runs. The harness:

1. pre-registers the record in memory (`status: proposed`) and freezes the
   criteria hash;
2. refuses to run a definition whose fingerprint (definition + harness code)
   matches an existing record, unless `--repeat-reason` says why;
3. evaluates the frozen criteria. Criteria named `sanity.*` validate the
   harness itself: if one fails the verdict is `inconclusive`, never
   `supported`. If the criteria changed after the proposal, no verdict is
   given;
4. writes the complete record to the outputs directory and a compact copy
   (key metrics) to memory, where files are limited to 100 KB;
5. never rewrites a completed record.

Records follow EverLoop's schema (`schemas/experiment.schema.json` in the
EverLoop repository); the EverLoop test suite validates harness output
against it.

## Evidence level

Results from this harness are `cpu_proxy`: the upscaler (`proxy-cnn`) has
the structure and receptive field of SRVGGNetCompact but seeded random
weights. It answers "how much work is skipped and how does error
propagate", not "how good does it look". `CachedEngine` evaluates strategies
from recorded whole-frame outputs (for example real model outputs produced
on a GPU); timings are then not measured and the evidence is `simulated`.

## Adding strategies

New, unreviewed code goes in `experimental/` (see its README), never into
`src/vreuse/`. Promotion into the trusted package is a human decision.
