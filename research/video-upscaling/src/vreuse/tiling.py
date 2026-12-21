"""Exact tiling: tiles own a core region and are inferred on a window that
extends the core by a halo (clamped at the frame edges). With a halo of at
least the model's receptive radius, the core of a tile's output is identical
to the same region of whole-frame inference. This is the property RePixel's
General/Art presets rely on (radius 34, 512 px core, no blending)."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Tile:
    index: int
    row: int
    col: int
    core: tuple[int, int, int, int]  # y0, y1, x0, x1 (LR)
    window: tuple[int, int, int, int]  # y0, y1, x0, x1 (LR), core + halo, clamped

    @property
    def window_pixels(self) -> int:
        y0, y1, x0, x1 = self.window
        return (y1 - y0) * (x1 - x0)

    @property
    def core_pixels(self) -> int:
        y0, y1, x0, x1 = self.core
        return (y1 - y0) * (x1 - x0)


class TileGrid:
    def __init__(self, height: int, width: int, core: int, halo: int):
        if core < 1 or halo < 0:
            raise ValueError("core must be >= 1 and halo >= 0")
        self.height, self.width, self.core, self.halo = height, width, core, halo
        tiles = []
        for r, y0 in enumerate(range(0, height, core)):
            for c, x0 in enumerate(range(0, width, core)):
                y1, x1 = min(y0 + core, height), min(x0 + core, width)
                win = (max(0, y0 - halo), min(height, y1 + halo), max(0, x0 - halo), min(width, x1 + halo))
                tiles.append(Tile(len(tiles), r, c, (y0, y1, x0, x1), win))
        self.tiles: list[Tile] = tiles
        self.rows = r + 1
        self.cols = c + 1

    @property
    def frame_pixels(self) -> int:
        return self.height * self.width

    @property
    def total_window_pixels(self) -> int:
        return sum(t.window_pixels for t in self.tiles)

    def boundaries(self) -> tuple[list[int], list[int]]:
        """Interior tile boundaries in LR coordinates (rows, cols)."""
        return list(range(self.core, self.height, self.core)), list(range(self.core, self.width, self.core))


def window_of(frame: np.ndarray, tile: Tile) -> np.ndarray:
    y0, y1, x0, x1 = tile.window
    return frame[y0:y1, x0:x1]


def core_from_window_output(out_window: np.ndarray, tile: Tile, scale: int) -> np.ndarray:
    """Crop the core region from the output of a window inference."""
    wy0, _, wx0, _ = tile.window
    y0, y1, x0, x1 = tile.core
    return out_window[(y0 - wy0) * scale : (y1 - wy0) * scale, (x0 - wx0) * scale : (x1 - wx0) * scale]


def hr_slice(tile: Tile, scale: int) -> tuple[slice, slice]:
    y0, y1, x0, x1 = tile.core
    return slice(y0 * scale, y1 * scale), slice(x0 * scale, x1 * scale)
