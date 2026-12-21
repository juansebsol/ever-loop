"""Upscaler backends.

All backends map a single-channel LR frame (float32, values in [0, 1]) to an
HR frame `scale` times larger, and declare their receptive radius in LR
pixels: the output for an LR pixel depends only on input pixels within that
distance. Tiling with a halo of at least that radius is then exact.

`ProxyCNN` mirrors the structure of SRVGGNetCompact (the Real-ESRGAN compact
model behind RePixel's General and Art presets): a 3x3 conv, a stack of
3x3 conv + PReLU layers, a 3x3 conv to scale^2 channels, a pixel shuffle and
a residual added to an upsampled copy of the input. Its weights are seeded
random numbers, so it reproduces the model's *compute pattern and receptive
field*, not its image quality. Results obtained with it are `cpu_proxy`
evidence.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


def _cubic(x: np.ndarray, a: float = -0.5) -> np.ndarray:
    x = np.abs(x)
    return np.where(
        x <= 1,
        (a + 2) * x**3 - (a + 3) * x**2 + 1,
        np.where(x < 2, a * x**3 - 5 * a * x**2 + 8 * a * x - 4 * a, 0.0),
    )


def _bicubic_axis(n: int, scale: int) -> tuple[np.ndarray, np.ndarray]:
    """Tap indices and weights (shape (n*scale, 4)) for upsampling one axis."""
    out = np.arange(n * scale)
    src = (out + 0.5) / scale - 0.5
    base = np.floor(src).astype(np.int64)
    frac = src - base
    idx = np.stack([base - 1, base, base + 1, base + 2], axis=1)
    w = np.stack([_cubic(frac + 1), _cubic(frac), _cubic(1 - frac), _cubic(2 - frac)], axis=1)
    return np.clip(idx, 0, n - 1), (w / w.sum(axis=1, keepdims=True)).astype(np.float32)


def bicubic_upscale(lr: np.ndarray, scale: int) -> np.ndarray:
    """Separable bicubic (Keys, a=-0.5) with edge replication. Receptive radius 2."""
    h, w = lr.shape
    ri, rw = _bicubic_axis(h, scale)
    ci, cw = _bicubic_axis(w, scale)
    rows = (lr[ri] * rw[:, :, None]).sum(axis=1)  # (h*s, w)
    return (rows[:, ci] * cw[None, :, :]).sum(axis=2).astype(np.float32)


class Upscaler:
    name: str = "upscaler"
    scale: int = 4
    receptive_radius: int = 0
    macs_per_lr_pixel: float = 0.0

    def __call__(self, lr: np.ndarray) -> np.ndarray:  # pragma: no cover - interface
        raise NotImplementedError

    def describe(self) -> dict:
        return {
            "name": self.name,
            "scale": self.scale,
            "receptive_radius": self.receptive_radius,
            "macs_per_lr_pixel": self.macs_per_lr_pixel,
        }


class Bicubic(Upscaler):
    name = "bicubic"

    def __init__(self, scale: int = 4):
        self.scale = scale
        self.receptive_radius = 2
        self.macs_per_lr_pixel = float(2 * 4 * scale * scale)

    def __call__(self, lr: np.ndarray) -> np.ndarray:
        return bicubic_upscale(lr, self.scale)


@dataclass
class ProxyCNN(Upscaler):
    """SRVGGNetCompact-shaped network with seeded weights.

    receptive radius = body + 2 (each 3x3 conv adds one pixel; the pixel
    shuffle adds none; the bicubic residual path adds two).
    """

    channels: int = 16
    body: int = 6
    scale: int = 4
    residual_scale: float = 0.05
    seed: int = 7
    name: str = "proxy-cnn"
    _layers: list = field(default_factory=list, repr=False)

    def __post_init__(self) -> None:
        rng = np.random.default_rng(self.seed)
        c, s2 = self.channels, self.scale * self.scale
        shapes = [(c, 1)] + [(c, c)] * self.body + [(s2, c)]
        self._layers = []
        for i, (cout, cin) in enumerate(shapes):
            std = np.sqrt(2.0 / (9 * cin))
            w = (rng.standard_normal((cout, 9 * cin)) * std).astype(np.float32)
            b = (rng.standard_normal(cout) * 0.01).astype(np.float32)
            last = i == len(shapes) - 1
            slope = None if last else (0.25 + 0.05 * rng.standard_normal(cout)).astype(np.float32)
            self._layers.append((w, b, slope))
        self.receptive_radius = max(self.body + 2, 2)
        self.macs_per_lr_pixel = float(9 * (c * 1 + c * c * self.body + s2 * c) + 2 * 4 * s2)
        # Normalize the residual branch with a constant measured once on a fixed probe,
        # so the network stays a pure function of its input.
        probe = np.random.default_rng(12345).random((24, 24), dtype=np.float32)
        r = self._residual(probe)
        self._norm = np.float32(1.0 / max(float(r.std()), 1e-6))

    @staticmethod
    def _conv3x3(x: np.ndarray, w: np.ndarray, b: np.ndarray) -> np.ndarray:
        cin, h, wd = x.shape
        xp = np.pad(x, ((0, 0), (1, 1), (1, 1)))
        cols = np.concatenate([xp[:, dy : dy + h, dx : dx + wd] for dy in range(3) for dx in range(3)], axis=0)
        y = w @ cols.reshape(9 * cin, h * wd)
        y += b[:, None]
        return y.reshape(-1, h, wd)

    def _residual(self, lr: np.ndarray) -> np.ndarray:
        x = lr[None].astype(np.float32)
        for w, b, slope in self._layers:
            x = self._conv3x3(x, w, b)
            if slope is not None:
                x = np.where(x >= 0, x, x * slope[:, None, None])
        s = self.scale
        h, wd = lr.shape
        return x.reshape(s, s, h, wd).transpose(2, 0, 3, 1).reshape(h * s, wd * s)

    def __call__(self, lr: np.ndarray) -> np.ndarray:
        base = bicubic_upscale(lr, self.scale)
        out = base + self.residual_scale * self._norm * self._residual(lr)
        return np.clip(out, 0.0, 1.0).astype(np.float32)

    def describe(self) -> dict:
        d = super().describe()
        d.update(channels=self.channels, body=self.body, residual_scale=self.residual_scale, seed=self.seed)
        return d


def build_model(spec: dict) -> Upscaler:
    kind = spec.get("name", "proxy-cnn")
    if kind == "bicubic":
        return Bicubic(scale=int(spec.get("scale", 4)))
    if kind == "proxy-cnn":
        return ProxyCNN(
            channels=int(spec.get("channels", 16)),
            body=int(spec.get("body", 6)),
            scale=int(spec.get("scale", 4)),
            residual_scale=float(spec.get("residual_scale", 0.05)),
            seed=int(spec.get("seed", 7)),
        )
    raise ValueError(f"unknown model {kind!r} (known: bicubic, proxy-cnn)")
