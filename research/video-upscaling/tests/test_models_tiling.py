import numpy as np
import pytest

from vreuse.models import Bicubic, ProxyCNN, bicubic_upscale
from vreuse.strategies import ModelEngine, build_strategy
from vreuse.tiling import TileGrid


def test_bicubic_preserves_constant_and_shape():
    lr = np.full((5, 7), 0.4, np.float32)
    hr = bicubic_upscale(lr, 4)
    assert hr.shape == (20, 28)
    assert np.allclose(hr, 0.4, atol=1e-6)


@pytest.mark.parametrize("body", [2, 5])
def test_receptive_radius_is_exact(body):
    m = ProxyCNN(channels=4, body=body)
    r = m.receptive_radius
    lr = np.random.default_rng(0).random((41, 41), dtype=np.float32)
    base = m(lr)
    c = 20  # LR pixel whose HR block we watch
    block = (slice(c * 4, c * 4 + 4), slice(c * 4, c * 4 + 4))
    far = lr.copy()
    far[c, c + r + 1] += 0.5
    assert np.array_equal(m(far)[block], base[block]), "pixel outside the radius changed the output"
    near = lr.copy()
    near[c, c + r] += 0.5
    assert not np.array_equal(m(near)[block], base[block]), "pixel at the radius did not change the output"


@pytest.mark.parametrize("core", [8, 13, 32])
def test_tiled_equals_full(core):
    m = ProxyCNN(channels=4, body=4)
    lr = np.random.default_rng(1).random((37, 53), dtype=np.float32)
    grid = TileGrid(37, 53, core, m.receptive_radius)
    out, st = build_strategy({"name": "tiled_full"}, ModelEngine(m), grid, 4).step(0, lr)
    assert np.abs(out - m(lr)).max() <= 1e-5
    assert st.window_px == grid.total_window_pixels


def test_small_halo_is_not_exact():
    m = ProxyCNN(channels=4, body=4)
    lr = np.random.default_rng(2).random((40, 40), dtype=np.float32)
    grid = TileGrid(40, 40, 10, m.receptive_radius - 2)
    out, _ = build_strategy({"name": "tiled_full"}, ModelEngine(m), grid, 4).step(0, lr)
    assert np.abs(out - m(lr)).max() > 1e-4


def test_grid_geometry():
    g = TileGrid(136, 240, 32, 8)
    assert len(g.tiles) == 5 * 8
    assert g.tiles[0].window == (0, 40, 0, 40)
    assert g.tiles[-1].core == (128, 136, 224, 240)
    assert abs(g.total_window_pixels / g.frame_pixels - 2.1568) < 1e-3


def test_bicubic_backend_declares_radius():
    assert Bicubic().receptive_radius == 2
