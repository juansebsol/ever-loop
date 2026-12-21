"""Runs an experiment definition: every strategy on every scenario."""

from __future__ import annotations

import csv
import time
import tracemalloc
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np

from .metrics import SequenceMetrics, psnr
from .models import build_model
from .png import write_png
from .scenes import GROUPS, SCENARIOS, render
from .strategies import CachedEngine, ModelEngine, build_strategy
from .tiling import TileGrid

# Metrics that also get "min:" and "max:" aggregates in group summaries.
MINMAX_KEYS = (
    "psnr_vs_full_db",
    "min_frame_psnr_vs_full_db",
    "reuse_ratio",
    "work_saved_vs_tiled",
    "max_abs_err_vs_full",
    "max_seam_excess_255",
    "ghost_mae_255",
    "time_fraction_vs_tiled",
)


@dataclass
class RunResult:
    measurements: dict[str, dict[str, dict[str, float | None]]]
    summary: dict[str, dict[str, dict[str, float | None]]]
    wall_time_s: float
    peak_traced_mb: float
    artifacts: list[dict] = field(default_factory=list)
    timing_measured: bool = True


def _round(v: float | None, digits: int = 6) -> float | None:
    if v is None:
        return None
    v = float(v)
    if not np.isfinite(v):
        return None
    return float(f"{v:.{digits}g}")


def validate_definition(defn: dict) -> None:
    required = ["research_question", "hypothesis", "success_criteria", "baseline", "dataset", "model", "tiling", "strategies"]
    missing = [k for k in required if k not in defn]
    if missing:
        raise ValueError(f"experiment definition is missing: {', '.join(missing)}")
    ds = defn["dataset"]
    for s in ds["scenarios"]:
        if s not in SCENARIOS:
            raise ValueError(f"unknown scenario {s!r}")
    labels = [s.get("label") or s.get("name") or s.get("module") for s in defn["strategies"]]
    if len(set(labels)) != len(labels):
        raise ValueError("strategy labels must be unique (set 'label' when using a strategy twice)")
    for c in defn["success_criteria"]:
        if c["op"] not in (">=", "<=", ">", "<", "=="):
            raise ValueError(f"criterion {c['id']}: unknown op {c['op']!r}")


def run_definition(
    defn: dict,
    outputs: Path | None = None,
    progress: Callable[[str], None] = print,
    reference_outputs: dict[str, list[np.ndarray]] | None = None,
) -> RunResult:
    validate_definition(defn)
    ds = defn["dataset"]
    lw, lh = ds["lr_size"]
    scale = int(ds.get("scale", 4))
    model = build_model({**defn["model"], "scale": scale})
    halo = int(defn["tiling"].get("halo", model.receptive_radius))
    if halo < model.receptive_radius and not defn["tiling"].get("allow_inexact", False):
        raise ValueError(f"halo {halo} < receptive radius {model.receptive_radius}: tiling would not be exact")
    grid = TileGrid(lh, lw, int(defn["tiling"]["core"]), halo)
    hr_rows = [r * scale for r in grid.boundaries()[0]]
    hr_cols = [c * scale for c in grid.boundaries()[1]]
    specs = defn["strategies"]
    labels = [s.get("label") or s.get("name") or s.get("module") for s in specs]
    progress(
        f"model {model.name} (receptive radius {model.receptive_radius}, {model.macs_per_lr_pixel:.0f} MAC/LR px), "
        f"LR {lw}x{lh} x{scale}, {len(grid.tiles)} tiles of {grid.core}px + halo {halo} "
        f"(tiled overhead {grid.total_window_pixels / grid.frame_pixels:.2f}x)"
    )

    measurements: dict[str, dict[str, dict[str, float | None]]] = {l: {} for l in labels}
    worst: dict[str, tuple[float, str, int, np.ndarray, np.ndarray]] = {}
    frame_rows: list[dict] = []
    timing_measured = reference_outputs is None
    tracemalloc.start()
    t_start = time.perf_counter()

    for scen in ds["scenarios"]:
        frames = list(render(scen, int(ds["frames"]), (lw, lh), scale, int(defn.get("seed", 0))))
        lr_frames = [f[0] for f in frames]
        if reference_outputs is not None:
            ref = reference_outputs[scen]
            engine = CachedEngine(ref, scale)
        else:
            engine = ModelEngine(model)
            ref = None
        # The whole-frame output is the quality reference for every strategy.
        if ref is None:
            ref = [model(lr) for lr in lr_frames]
        totals: dict[str, float] = {}
        for spec, label in zip(specs, labels):
            strat = build_strategy(spec, engine, grid, scale)
            sm = SequenceMetrics(hr_rows, hr_cols)
            agg = {"tiles_total": 0, "tiles_inferred": 0, "window_px": 0, "cache_bytes": 0, "t_detect": 0.0, "t_motion": 0.0, "t_infer": 0.0, "t_stitch": 0.0}
            for t, (lr, gt) in enumerate(frames):
                out, st = strat.step(t, lr)
                row = sm.add(out, ref[t], gt)
                for k in ("tiles_total", "tiles_inferred", "window_px", "t_detect", "t_motion", "t_infer", "t_stitch"):
                    agg[k] += getattr(st, k)
                agg["cache_bytes"] = max(agg["cache_bytes"], st.cache_bytes)
                frame_rows.append(
                    {
                        "scenario": scen,
                        "strategy": label,
                        "frame": t,
                        "tiles_inferred": st.tiles_inferred,
                        "window_px": st.window_px,
                        "t_ms": round(st.t_total * 1000, 3),
                        **{k: round(v, 6) for k, v in row.items()},
                        **{f"note_{k}": v for k, v in st.notes.items()},
                    }
                )
                p = row["psnr_vs_full_db"]
                if label not in worst or p < worst[label][0]:
                    worst[label] = (p, scen, t, out.copy(), ref[t].copy())
            n = len(frames)
            total_t = agg["t_detect"] + agg["t_motion"] + agg["t_infer"] + agg["t_stitch"]
            totals[label] = total_t
            m = sm.summary()
            m.update(
                reuse_ratio=1.0 - agg["tiles_inferred"] / agg["tiles_total"],
                work_fraction_vs_full=agg["window_px"] / (n * grid.frame_pixels),
                work_saved_vs_tiled=1.0 - agg["window_px"] / (n * grid.total_window_pixels),
                cache_mb=agg["cache_bytes"] / 2**20,
            )
            if timing_measured:
                m.update(
                    time_ms_per_frame=total_t / n * 1000,
                    t_detect_ms=agg["t_detect"] / n * 1000,
                    t_motion_ms=agg["t_motion"] / n * 1000,
                    t_infer_ms=agg["t_infer"] / n * 1000,
                    t_stitch_ms=agg["t_stitch"] / n * 1000,
                )
            measurements[label][scen] = m
        for label in labels:
            m = measurements[label][scen]
            for base in ("full", "tiled"):
                key = "full" if base == "full" else "tiled_full"
                m[f"time_fraction_vs_{base}"] = (totals[label] / totals[key]) if (timing_measured and key in totals and totals[key] > 0) else None
        progress(
            f"  {scen:20s} "
            + "  ".join(f"{l}: reuse {measurements[l][scen]['reuse_ratio']:.2f} psnr {measurements[l][scen]['psnr_vs_full_db']:.1f}" for l in labels if l not in ("full", "tiled_full"))
        )

    wall = time.perf_counter() - t_start
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    measurements = {l: {s: {k: _round(v) for k, v in m.items()} for s, m in by_s.items()} for l, by_s in measurements.items()}
    summary = summarize(measurements, ds["scenarios"])
    artifacts: list[dict] = []
    if outputs is not None:
        artifacts = write_artifacts(outputs, defn, frame_rows, worst)
    return RunResult(measurements, summary, wall, peak / 2**20, artifacts, timing_measured)


def summarize(measurements: dict, scenarios: list[str]) -> dict:
    groups = {g: [s for s in scenarios if SCENARIOS[s].group == g] for g in GROUPS}
    groups = {g: ss for g, ss in groups.items() if ss}
    groups["all"] = list(scenarios)
    out: dict = {}
    for label, by_s in measurements.items():
        out[label] = {}
        for g, ss in groups.items():
            keys = sorted({k for s in ss for k in by_s[s]})
            agg: dict[str, float | None] = {}
            for k in keys:
                vals = [by_s[s][k] for s in ss if by_s[s].get(k) is not None]
                agg[k] = _round(float(np.mean(vals))) if vals else None
                if k in MINMAX_KEYS:
                    agg[f"min:{k}"] = _round(min(vals)) if vals else None
                    agg[f"max:{k}"] = _round(max(vals)) if vals else None
            out[label][g] = agg
    return out


def write_artifacts(outputs: Path, defn: dict, frame_rows: list[dict], worst: dict) -> list[dict]:
    outputs.mkdir(parents=True, exist_ok=True)
    arts = []
    keys: list[str] = []
    for r in frame_rows:
        for k in r:
            if k not in keys:
                keys.append(k)
    with open(outputs / "per_frame.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(frame_rows)
    arts.append({"path": "per_frame.csv", "description": "Per-frame metrics for every strategy and scenario"})
    for label, (p, scen, t, out, full) in worst.items():
        if label == "full" or p >= 99.0:
            continue
        err = np.clip(np.abs(out - full) * 16, 0, 1)
        name = f"worst-{label}-{scen}-f{t:03d}.png"
        write_png(outputs / name, np.concatenate([full, out, err], axis=1))
        arts.append({"path": name, "description": f"Worst frame of {label} ({scen}, frame {t}, {p:.1f} dB vs full): full | {label} | |error| x16"})
    return arts


def evaluate(criteria: list[dict], summary: dict, measurements: dict) -> list[dict]:
    ops = {">=": np.greater_equal, "<=": np.less_equal, ">": np.greater, "<": np.less, "==": np.equal}
    results = []
    for c in criteria:
        strategy, _, where = c.get("scope", "*").partition("@")
        observed = None
        note = ""
        if strategy in summary and where in summary[strategy]:
            observed = summary[strategy][where].get(c["metric"])
        elif strategy in measurements and where in measurements[strategy]:
            observed = measurements[strategy][where].get(c["metric"])
        else:
            note = f"scope {c.get('scope')!r} not found in results"
        if observed is None and not note:
            note = f"metric {c['metric']!r} not available for {c.get('scope')}"
        passed = None if observed is None else bool(ops[c["op"]](observed, c["threshold"]))
        results.append({"id": c["id"], "observed": observed, "passed": passed, "note": note})
    return results


def quick_check(model_spec: dict | None = None) -> list[str]:
    """Invariants the experiment depends on. Returns problems (empty = ok)."""
    problems = []
    model = build_model(model_spec or {"name": "proxy-cnn", "channels": 4, "body": 4})
    lr = np.random.default_rng(1).random((40, 56), dtype=np.float32)
    full = model(lr)
    grid = TileGrid(40, 56, 16, model.receptive_radius)
    engine = ModelEngine(model)
    tiled, _ = build_strategy({"name": "tiled_full"}, engine, grid, model.scale).step(0, lr)
    if float(np.abs(tiled - full).max()) > 1e-5:
        problems.append(f"tiled inference differs from full inference by {float(np.abs(tiled - full).max()):.2e}")
    small = TileGrid(40, 56, 16, max(0, model.receptive_radius - 2))
    tiled_small, _ = build_strategy({"name": "tiled_full"}, engine, small, model.scale).step(0, lr)
    if float(np.abs(tiled_small - full).max()) < 1e-4:
        problems.append("a halo smaller than the receptive radius should change the output, but did not")
    reuse = build_strategy({"name": "reuse_exact"}, engine, grid, model.scale)
    reuse.step(0, lr)
    again, st = reuse.step(1, lr)
    if st.tiles_inferred != 0 or psnr(again, full) < 99:
        problems.append("exact reuse of an unchanged frame should infer nothing and match full output")
    return problems
