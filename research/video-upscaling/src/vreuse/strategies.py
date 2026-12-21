"""Frame-processing strategies.

Every strategy turns a sequence of LR frames into HR frames and reports,
per frame, exactly how much inference it ran (window pixels, including the
halo) and where its time went. Work is never counted by core area alone:
re-inferring one tile costs its whole window.

Strategies:
  full             whole frame in one pass (the quality reference)
  tiled_full       every tile, every frame (what a VRAM-limited GPU does today)
  reuse_exact      reuse a tile when its input window is bit-identical to the
                   window that produced the cached output (lossless)
  reuse_threshold  reuse when the windows differ by at most tau (3x3 local
                   mean of |difference|); reference is the anchor window
                   (default) or the previous frame
  reuse_refresh    reuse_threshold plus a forced full refresh every K frames
                   and on detected scene cuts
  motion_global    estimate one integer global shift per frame, reuse the
                   shifted previous output where the shifted input matches
"""

from __future__ import annotations

import importlib
import time
from dataclasses import dataclass, field

import numpy as np

from .metrics import boxmax_diff
from .models import Upscaler
from .motion import phase_correlation, shift
from .tiling import TileGrid, core_from_window_output, hr_slice, window_of


class Engine:
    """Produces fresh (non-reused) outputs."""

    measures_time = True

    def full(self, lr: np.ndarray, t: int) -> np.ndarray:  # pragma: no cover - interface
        raise NotImplementedError

    def tile(self, lr: np.ndarray, tile, t: int) -> np.ndarray:  # pragma: no cover - interface
        raise NotImplementedError


class ModelEngine(Engine):
    def __init__(self, model: Upscaler):
        self.model = model
        self.scale = model.scale

    def full(self, lr, t):
        return self.model(lr)

    def tile(self, lr, tile, t):
        return core_from_window_output(self.model(window_of(lr, tile)), tile, self.scale)


class CachedEngine(Engine):
    """Serves fresh outputs from precomputed whole-frame reference outputs,
    for example outputs of the real model recorded on a GPU. Exact for models
    with exact tiling. Inference time is not measured (evidence: simulated)."""

    measures_time = False

    def __init__(self, reference: list[np.ndarray], scale: int):
        self.reference = reference
        self.scale = scale

    def full(self, lr, t):
        return self.reference[t].copy()

    def tile(self, lr, tile, t):
        return self.reference[t][hr_slice(tile, self.scale)].copy()


@dataclass
class FrameStats:
    tiles_total: int
    tiles_inferred: int = 0
    window_px: int = 0
    cache_bytes: int = 0
    t_detect: float = 0.0
    t_motion: float = 0.0
    t_infer: float = 0.0
    t_stitch: float = 0.0
    notes: dict = field(default_factory=dict)

    @property
    def t_total(self) -> float:
        return self.t_detect + self.t_motion + self.t_infer + self.t_stitch


class Strategy:
    kind = "base"

    def __init__(self, label: str, params: dict, engine: Engine, grid: TileGrid, scale: int):
        self.label, self.params, self.engine, self.grid, self.scale = label, params, engine, grid, scale
        self.reset()

    def reset(self) -> None:
        pass

    def step(self, t: int, lr: np.ndarray) -> tuple[np.ndarray, FrameStats]:  # pragma: no cover - interface
        raise NotImplementedError

    def _infer_tile(self, out: np.ndarray, lr: np.ndarray, tile, t: int, st: FrameStats) -> None:
        t0 = time.perf_counter()
        core = self.engine.tile(lr, tile, t)
        t1 = time.perf_counter()
        out[hr_slice(tile, self.scale)] = core
        t2 = time.perf_counter()
        st.t_infer += t1 - t0
        st.t_stitch += t2 - t1
        st.tiles_inferred += 1
        st.window_px += tile.window_pixels


class Full(Strategy):
    kind = "full"

    def step(self, t, lr):
        st = FrameStats(tiles_total=len(self.grid.tiles))
        t0 = time.perf_counter()
        out = self.engine.full(lr, t)
        st.t_infer = time.perf_counter() - t0
        st.tiles_inferred = st.tiles_total
        st.window_px = self.grid.frame_pixels
        return out, st


class TiledFull(Strategy):
    kind = "tiled_full"

    def step(self, t, lr):
        st = FrameStats(tiles_total=len(self.grid.tiles))
        out = np.empty((lr.shape[0] * self.scale, lr.shape[1] * self.scale), np.float32)
        for tile in self.grid.tiles:
            self._infer_tile(out, lr, tile, t, st)
        return out, st


def _histogram(lr: np.ndarray, bins: int = 32) -> np.ndarray:
    h, _ = np.histogram(lr, bins=bins, range=(0.0, 1.0))
    return h / max(1, lr.size)


class Reuse(Strategy):
    """reuse_exact, reuse_threshold and reuse_refresh share this implementation."""

    kind = "reuse"

    def reset(self):
        p = self.params
        self.mode = p.get("mode", "threshold")  # exact | threshold
        self.tau = float(p.get("tau_255", 2.0)) / 255.0
        self.reference = p.get("reference", "anchor")  # anchor | previous
        self.refresh_every = int(p.get("refresh_every", 0))
        self.cut_threshold = p.get("cut_threshold")  # L1 histogram distance, None = off
        if self.reference not in ("anchor", "previous"):
            raise ValueError("reference must be 'anchor' or 'previous'")
        self.anchors: list[np.ndarray | None] = [None] * len(self.grid.tiles)
        self.out: np.ndarray | None = None
        self.prev_hist: np.ndarray | None = None

    def step(self, t, lr):
        st = FrameStats(tiles_total=len(self.grid.tiles))
        if self.out is None:
            self.out = np.zeros((lr.shape[0] * self.scale, lr.shape[1] * self.scale), np.float32)
        refresh = t == 0 or (self.refresh_every > 0 and t % self.refresh_every == 0)
        if self.cut_threshold is not None:
            t0 = time.perf_counter()
            hist = _histogram(lr)
            if self.prev_hist is not None and float(np.abs(hist - self.prev_hist).sum()) > float(self.cut_threshold):
                refresh = True
                st.notes["scene_cut"] = True
            self.prev_hist = hist
            st.t_detect += time.perf_counter() - t0
        for i, tile in enumerate(self.grid.tiles):
            win = window_of(lr, tile)
            anchor = self.anchors[i]
            reuse = False
            if not refresh and anchor is not None:
                t0 = time.perf_counter()
                if self.mode == "exact":
                    reuse = bool(np.array_equal(win, anchor))
                else:
                    reuse = boxmax_diff(win, anchor) <= self.tau
                st.t_detect += time.perf_counter() - t0
            if reuse:
                if self.reference == "previous":
                    self.anchors[i] = win.copy()
                continue
            self._infer_tile(self.out, lr, tile, t, st)
            self.anchors[i] = win.copy()
        t0 = time.perf_counter()
        frame = self.out.copy()
        st.t_stitch += time.perf_counter() - t0
        st.cache_bytes = sum(a.nbytes for a in self.anchors if a is not None) + self.out.nbytes
        return frame, st


class MotionGlobal(Strategy):
    kind = "motion_global"

    def reset(self):
        p = self.params
        self.tau = float(p.get("tau_255", 2.0)) / 255.0
        self.refresh_every = int(p.get("refresh_every", 12))
        self.min_confidence = float(p.get("min_confidence", 0.0))
        self.radius = int(self.grid.halo)
        self.prev_lr: np.ndarray | None = None
        self.prev_out: np.ndarray | None = None
        self.age: np.ndarray | None = None

    def step(self, t, lr):
        st = FrameStats(tiles_total=len(self.grid.tiles))
        s = self.scale
        refresh = self.prev_lr is None or (self.refresh_every > 0 and t % self.refresh_every == 0)
        if refresh:
            out = np.empty((lr.shape[0] * s, lr.shape[1] * s), np.float32)
            for tile in self.grid.tiles:
                self._infer_tile(out, lr, tile, t, st)
            age = np.zeros(lr.shape, np.int32)
        else:
            t0 = time.perf_counter()
            dy, dx, conf = phase_correlation(self.prev_lr, lr)
            if conf < self.min_confidence:
                dy = dx = 0
            st.notes.update(dy=dy, dx=dx, confidence=round(conf, 2))
            # An output pixel within the receptive radius of a frame edge depends on
            # the edge padding. Along an axis that moved, its distance to the edges
            # changes, so pixels within that band in the old frame or in the new
            # frame cannot be reused. Marking them NaN forces those tiles to infer.
            ref = self.prev_lr.copy()
            r = self.radius
            if r > 0:
                if dy:
                    ref[:r] = np.nan
                    ref[-r:] = np.nan
                if dx:
                    ref[:, :r] = np.nan
                    ref[:, -r:] = np.nan
            ref = shift(ref, dy, dx, np.nan)
            if r > 0:
                if dy:
                    ref[:r] = np.nan
                    ref[-r:] = np.nan
                if dx:
                    ref[:, :r] = np.nan
                    ref[:, -r:] = np.nan
            age = shift(self.age.astype(np.float32), dy, dx, 1e9) + 1
            st.t_motion += time.perf_counter() - t0
            t0 = time.perf_counter()
            out = shift(self.prev_out, dy * s, dx * s, 0.0)
            st.t_stitch += time.perf_counter() - t0
            for tile in self.grid.tiles:
                t0 = time.perf_counter()
                rwin = window_of(ref, tile)
                y0, y1, x0, x1 = tile.core
                ok = (
                    not np.isnan(rwin).any()
                    and float(age[y0:y1, x0:x1].max()) < self.refresh_every
                    and boxmax_diff(window_of(lr, tile), rwin) <= self.tau
                )
                st.t_detect += time.perf_counter() - t0
                if not ok:
                    self._infer_tile(out, lr, tile, t, st)
                    age[y0:y1, x0:x1] = 0
            age = age.astype(np.int32)
        self.prev_lr, self.prev_out, self.age = lr, out, age
        st.cache_bytes = lr.nbytes + out.nbytes + age.nbytes
        return out, st


BUILTIN = {
    "full": (Full, {}),
    "tiled_full": (TiledFull, {}),
    "reuse_exact": (Reuse, {"mode": "exact"}),
    "reuse_threshold": (Reuse, {"mode": "threshold"}),
    "reuse_refresh": (Reuse, {"mode": "threshold", "refresh_every": 12, "cut_threshold": 0.15}),
    "motion_global": (MotionGlobal, {}),
}


def build_strategy(spec: dict, engine: Engine, grid: TileGrid, scale: int) -> Strategy:
    """`spec` is {"name": ..., "label": ..., **params} or {"module": "pkg.mod:Class", ...}."""
    params = {k: v for k, v in spec.items() if k not in ("name", "label", "module")}
    label = spec.get("label") or spec.get("name") or spec.get("module")
    if "module" in spec:
        mod_name, _, cls_name = spec["module"].partition(":")
        cls = getattr(importlib.import_module(mod_name), cls_name)
        if not (isinstance(cls, type) and issubclass(cls, Strategy)):
            raise TypeError(f"{spec['module']} is not a vreuse Strategy")
        return cls(label, params, engine, grid, scale)
    name = spec.get("name")
    if name not in BUILTIN:
        raise ValueError(f"unknown strategy {name!r} (known: {', '.join(BUILTIN)})")
    cls, defaults = BUILTIN[name]
    return cls(label, {**defaults, **params}, engine, grid, scale)
