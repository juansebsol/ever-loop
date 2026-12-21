"""Input degradations applied to LR frames."""

from __future__ import annotations

import numpy as np


def add_noise(lr: np.ndarray, sigma: float, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return np.clip(lr + sigma * rng.standard_normal(lr.shape), 0.0, 1.0).astype(np.float32)


def _dct_matrix(n: int = 8) -> np.ndarray:
    k = np.arange(n)[:, None]
    x = np.arange(n)[None, :]
    m = np.sqrt(2.0 / n) * np.cos(np.pi * (2 * x + 1) * k / (2 * n))
    m[0] /= np.sqrt(2.0)
    return m.astype(np.float32)


_D8 = _dct_matrix(8)


def dct_compress(lr: np.ndarray, step: float) -> np.ndarray:
    """JPEG-like 8x8 block DCT quantization with a uniform step (luma only).

    Frequency-dependent steps (larger for high frequencies) approximate a
    quantization matrix. Edges that are not multiples of 8 are left as is.
    """
    h, w = lr.shape
    bh, bw = h // 8 * 8, w // 8 * 8
    out = lr.copy()
    blocks = lr[:bh, :bw].reshape(bh // 8, 8, bw // 8, 8).transpose(0, 2, 1, 3)
    coef = _D8 @ blocks @ _D8.T
    fy, fx = np.mgrid[0:8, 0:8]
    q = step * (1.0 + 0.5 * (fy + fx)).astype(np.float32)
    coef = np.round(coef / q) * q
    rec = _D8.T @ coef @ _D8
    out[:bh, :bw] = rec.transpose(0, 2, 1, 3).reshape(bh, bw)
    return np.clip(out, 0.0, 1.0).astype(np.float32)
