import numpy as np
import pytest

from vreuse.models import ProxyCNN
from vreuse.motion import phase_correlation, shift
from vreuse.scenes import SCENARIOS, render
from vreuse.strategies import CachedEngine, ModelEngine, build_strategy
from vreuse.tiling import TileGrid

MODEL = ProxyCNN(channels=4, body=4)


def run(name, scen, frames=6, size=(64, 48), core=16, **params):
    fr = list(render(scen, frames, size, 4, 3))
    grid = TileGrid(size[1], size[0], core, MODEL.receptive_radius)
    s = build_strategy({"name": name, **params}, ModelEngine(MODEL), grid, 4)
    outs, stats = [], []
    for t, (lr, _) in enumerate(fr):
        o, st = s.step(t, lr)
        outs.append(o)
        stats.append(st)
    return fr, outs, stats


@pytest.mark.parametrize("scen", list(SCENARIOS))
def test_exact_reuse_is_lossless_everywhere(scen):
    fr, outs, _ = run("reuse_exact", scen)
    for (lr, _), o in zip(fr, outs):
        assert np.abs(o - MODEL(lr)).max() <= 1e-5


def test_static_scene_reuses_everything_after_first_frame():
    _, _, stats = run("reuse_exact", "static")
    assert stats[0].tiles_inferred == stats[0].tiles_total
    assert all(s.tiles_inferred == 0 for s in stats[1:])


def test_work_counts_whole_windows():
    _, _, stats = run("reuse_threshold", "moving_foreground")
    for s in stats[1:]:
        assert s.window_px >= s.tiles_inferred * 16 * 16 or s.tiles_inferred == 0


@pytest.mark.parametrize("scen", ["fast_pan", "repetitive_texture"])
def test_motion_global_is_lossless_on_integer_pans(scen):
    fr, outs, stats = run("motion_global", scen, frames=6, size=(96, 64), tau_255=0, refresh_every=100)
    for (lr, _), o in zip(fr, outs):
        assert np.abs(o - MODEL(lr)).max() <= 1e-5
    assert sum(s.tiles_total - s.tiles_inferred for s in stats) > 0, "expected some reuse on an integer pan"


def test_previous_frame_reference_drifts_more_than_anchor():
    errs = {}
    for ref in ("anchor", "previous"):
        fr, outs, _ = run("reuse_threshold", "lighting_change", frames=24, tau_255=2, reference=ref)
        errs[ref] = max(float(np.abs(o - MODEL(lr)).max()) for (lr, _), o in zip(fr, outs))
    assert errs["previous"] > errs["anchor"]


def test_refresh_and_scene_cut():
    _, _, stats = run("reuse_refresh", "scene_cut", frames=8, refresh_every=100)
    assert stats[4].notes.get("scene_cut") and stats[4].tiles_inferred == stats[4].tiles_total


def test_cached_engine_matches_model_engine():
    fr = list(render("moving_foreground", 4, (64, 48), 4, 3))
    ref = [MODEL(lr) for lr, _ in fr]
    grid = TileGrid(48, 64, 16, MODEL.receptive_radius)
    a = build_strategy({"name": "reuse_threshold"}, ModelEngine(MODEL), grid, 4)
    b = build_strategy({"name": "reuse_threshold"}, CachedEngine(ref, 4), grid, 4)
    for t, (lr, _) in enumerate(fr):
        oa, sa = a.step(t, lr)
        ob, sb = b.step(t, lr)
        assert np.abs(oa - ob).max() <= 1e-5 and sa.tiles_inferred == sb.tiles_inferred


def test_phase_correlation_recovers_shift():
    img = np.random.default_rng(4).random((64, 80), dtype=np.float32)
    moved = shift(img, 3, -5, 0.0)
    dy, dx, conf = phase_correlation(img, moved)
    assert (dy, dx) == (3, -5) and conf > 10


def test_unknown_strategy_is_rejected():
    with pytest.raises(ValueError):
        build_strategy({"name": "magic"}, ModelEngine(MODEL), TileGrid(16, 16, 8, 6), 4)
