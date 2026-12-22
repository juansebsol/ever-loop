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

## Writing a definition

Start from a copy of `experiments/EXP-0001.json`. This section is meant to be
enough to write a definition without opening the source.

| Key | Content |
|---|---|
| `id` | `EXP-NNNN`. Left out, the next free number is used |
| `research_question`, `description` | Text |
| `hypothesis` | `statement`, `prediction`, `falsified_if` |
| `success_criteria` | List of `id`, `metric`, `scope`, `op` (`>=`, `<=`, `>`, `<`, `==`), `threshold`, `rationale` |
| `baseline` | `strategy`, `description` |
| `dataset` | `name`, `scenarios`, `frames`, `lr_size` `[width, height]`, `scale`, `sources` |
| `seed` | Integer |
| `model` | `{"name": "proxy-cnn", "channels", "body", "residual_scale", "seed"}` (receptive radius = `body` + 2) or `{"name": "bicubic"}` |
| `tiling` | `core` (tile size in input pixels). Optional: `halo` (default: the receptive radius) and `allow_inexact: true`, required for a smaller halo |
| `strategies` | List of `{"name": ..., settings}`; add a unique `label` to use one twice |
| `evidence_level`, `limitations`, `next_steps`, `novelty` | Copied into the record. `novelty` is `kind` (`new`, `reproduction`, `changed_methodology`), `related_experiments`, `justification` |

**Strategy settings.** `reuse_threshold`, `reuse_refresh` and `motion_global`
take `tau_255` (default 2). The two `reuse_` ones also take `reference`
(`anchor` or `previous`), `refresh_every` and `cut_threshold`; `motion_global`
takes `refresh_every` and `min_confidence`.

**Scope** is `<strategy label>@<where>`, where `<where>` is a scenario, a group
or `all`. Groups: `static_camera` (static, moving_foreground, camera_noise,
compression, lighting_change, occlusion, face_proxy, animation),
`camera_motion` (slow_pan, fast_pan, repetitive_texture) and `transition`
(scene_cut).

**Metrics** are averaged over the scenarios of a group:

- work: `reuse_ratio`, `work_saved_vs_tiled`, `work_fraction_vs_full`, `cache_mb`
- quality: `psnr_vs_full_db`, `min_frame_psnr_vs_full_db`, `ssim_vs_full`,
  `max_abs_err_vs_full` (0 to 1), `psnr_vs_gt_db`, `ghost_mae_255`,
  `seam_excess_255`, `max_seam_excess_255`, `temporal_err_255`
- time: `time_ms_per_frame`, `t_detect_ms`, `t_motion_ms`, `t_infer_ms`,
  `t_stitch_ms`, `time_fraction_vs_full`, `time_fraction_vs_tiled`

For the worst scenario of a group instead of the average, put `min:` or `max:`
in front of `psnr_vs_full_db`, `min_frame_psnr_vs_full_db`, `reuse_ratio`,
`work_saved_vs_tiled`, `max_abs_err_vs_full`, `max_seam_excess_255`,
`ghost_mae_255` or `time_fraction_vs_tiled`.

### Experiments on real clips

The command line runs only the synthetic scenarios. For real footage or real
weights, write the definition with the same keys (`dataset.scenarios` then
holds the clip names) and use the harness only for the record.

Pre-register, before anything runs:

```python
import json
from pathlib import Path
from vreuse.records import Ledger, base_record, code_sha256

defn = json.loads(Path("EXP-0004.json").read_text())
ledger = Ledger(Path("/mnt/memory/<store>"))
novelty = defn.get("novelty", {"kind": "new", "related_experiments": [], "justification": ""})
ledger.write(base_record(defn, defn["id"], "<session label>", "manager", novelty, code_sha256()))
```

After the run, with `summary` as `{strategy label: {group: {metric: value}}}`:

```python
from vreuse.records import criteria_sha256, now_iso, verdict_for
from vreuse.runner import evaluate

record = ledger.get(defn["id"])
criteria = defn["success_criteria"]
intact = record["criteria_sha256"] == criteria_sha256(criteria)
results = evaluate(criteria, summary, {})
verdict, text = verdict_for(criteria, results, intact)
record.update(
    status="completed" if verdict in ("supported", "refuted") else "inconclusive",
    updated_at=now_iso(),
    summary=summary,
    outcome={"verdict": verdict, "criteria_results": results, "criteria_intact": intact, "summary": text},
)
ledger.write(record)
```

A record must stay under 100 KB, and a finished record cannot be written again.

### Probe before a full run

Copy the definition, keep one or two scenarios and a few frames, and run the
copy **without `--memory`**. Nothing is recorded in memory, and the real
definition stays unrun:

```bash
python -m vreuse run probe.json --outputs <dir>/probe
```

### Checking a record

`summary.md` in the outputs has every criterion with its observed value. Each
record stores `criteria_sha256` and `source_revision.code_sha256`. Note both
from the `proposed` record; if either differs in the final one, the criteria or
the harness code changed in between.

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
