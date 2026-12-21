"""Global motion estimation and frame shifting."""

from __future__ import annotations

import numpy as np


def phase_correlation(prev: np.ndarray, cur: np.ndarray) -> tuple[int, int, float]:
    """Integer global shift (dy, dx) such that cur[y, x] ~= prev[y - dy, x - dx].

    Returns the shift and a confidence: the correlation peak divided by the
    mean absolute correlation surface (higher is more certain). Periodic
    content produces several near-equal peaks and therefore low confidence.
    """
    h, w = prev.shape
    win = np.outer(np.hanning(h), np.hanning(w)).astype(np.float32)
    a = np.fft.rfft2((prev - prev.mean()) * win)
    b = np.fft.rfft2((cur - cur.mean()) * win)
    r = b * np.conj(a)
    r /= np.maximum(np.abs(r), 1e-9)
    surface = np.fft.irfft2(r, s=(h, w))
    peak = int(np.argmax(surface))
    dy, dx = divmod(peak, w)
    if dy > h // 2:
        dy -= h
    if dx > w // 2:
        dx -= w
    conf = float(surface.flat[peak] / (np.abs(surface).mean() + 1e-12))
    return int(dy), int(dx), conf


def shift(frame: np.ndarray, dy: int, dx: int, fill: float = np.nan) -> np.ndarray:
    """out[y, x] = frame[y - dy, x - dx]; uncovered pixels get `fill`."""
    h, w = frame.shape
    out = np.full_like(frame, fill)
    ys, yd = (slice(0, h - dy), slice(dy, h)) if dy >= 0 else (slice(-dy, h), slice(0, h + dy))
    xs, xd = (slice(0, w - dx), slice(dx, w)) if dx >= 0 else (slice(-dx, w), slice(0, w + dx))
    if abs(dy) < h and abs(dx) < w:
        out[yd, xd] = frame[ys, xs]
    return out
