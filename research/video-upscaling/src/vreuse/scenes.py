"""Deterministic synthetic video scenarios.

Each scenario renders high-resolution (HR) ground-truth frames procedurally,
then produces the low-resolution (LR) input by 4x4 area averaging and, for
some scenarios, a degradation (sensor noise, block-DCT compression). The same
seed always produces the same frames on every platform numpy supports.

Frames are single-channel (luma) float32 in [0, 1]. Color is a documented
limitation: reuse decisions on luma alone can miss chroma-only changes.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Iterator

import numpy as np

from .degrade import add_noise, dct_compress


@dataclass(frozen=True)
class Scenario:
    name: str
    group: str
    description: str


SCENARIOS: dict[str, Scenario] = {
    s.name: s
    for s in [
        Scenario("static", "static_camera", "Textured scene, nothing moves"),
        Scenario("moving_foreground", "static_camera", "Static background, one object moving 2 LR px/frame"),
        Scenario("slow_pan", "camera_motion", "Camera pans 0.5 LR px/frame (sub-pixel)"),
        Scenario("fast_pan", "camera_motion", "Camera pans 3 LR px/frame right and 1 down"),
        Scenario("camera_noise", "static_camera", "Static scene with fresh sensor noise every frame (sigma 2/255)"),
        Scenario("compression", "static_camera", "Moving object; block-DCT compression whose quantizer varies per frame"),
        Scenario("lighting_change", "static_camera", "Static scene dimming 20% over the clip"),
        Scenario("occlusion", "static_camera", "A pole sweeps across the frame, covering and revealing background"),
        Scenario("scene_cut", "transition", "Hard cut to a different scene halfway through"),
        Scenario("repetitive_texture", "camera_motion", "Periodic texture (8 LR px period) panning 3 LR px/frame, plus one object"),
        Scenario("face_proxy", "static_camera", "Synthetic talking head: blinking, mouth movement, slight sway"),
        Scenario("animation", "static_camera", "Flat-shaded cartoon, character animated on twos"),
    ]
}

GROUPS = sorted({s.group for s in SCENARIOS.values()})


def _upsample_bilinear(small: np.ndarray, h: int, w: int) -> np.ndarray:
    sh, sw = small.shape
    ys = np.linspace(0, sh - 1, h)
    xs = np.linspace(0, sw - 1, w)
    rows = np.stack([np.interp(ys, np.arange(sh), small[:, j]) for j in range(sw)], axis=1)
    return np.stack([np.interp(xs, np.arange(sw), rows[i]) for i in range(h)], axis=0)


def _grid(h: int, w: int) -> tuple[np.ndarray, np.ndarray]:
    return np.mgrid[0:h, 0:w].astype(np.float32)


def texture(h: int, w: int, rng: np.random.Generator, flat: bool = False) -> np.ndarray:
    """Natural-ish texture: smooth field, hard-edged shapes, fine gratings."""
    img = _upsample_bilinear(rng.random((h // 48 + 2, w // 48 + 2)), h, w) * 0.5 + 0.25
    yy, xx = _grid(h, w)
    for _ in range(max(6, h * w // 30000)):
        y0, x0 = rng.integers(0, h), rng.integers(0, w)
        if rng.random() < 0.5:
            hh, ww = rng.integers(10, max(12, h // 5)), rng.integers(10, max(12, w // 5))
            mask = (yy >= y0) & (yy < y0 + hh) & (xx >= x0) & (xx < x0 + ww)
        else:
            r = rng.integers(8, max(10, min(h, w) // 8))
            mask = (yy - y0) ** 2 + (xx - x0) ** 2 < r * r
        img = np.where(mask, rng.uniform(0.1, 0.9), img)
    if not flat:
        for _ in range(max(2, h * w // 120000)):
            y0, x0 = rng.integers(0, h), rng.integers(0, w)
            r = rng.integers(20, max(24, min(h, w) // 4))
            mask = (yy - y0) ** 2 + (xx - x0) ** 2 < r * r
            f, th = rng.uniform(0.08, 0.4), rng.uniform(0, np.pi)
            grating = 0.15 * np.sin(f * (xx * np.cos(th) + yy * np.sin(th)))
            img = img + np.where(mask, grating, 0.0)
        img = img + 0.02 * rng.standard_normal((h, w))
    else:
        img = np.round(img * 6) / 6
    return np.clip(img, 0.02, 0.98).astype(np.float32)


def _paste_disc(img: np.ndarray, cy: float, cx: float, r: float, value: np.ndarray | float, outline: float | None = None) -> np.ndarray:
    h, w = img.shape
    yy, xx = _grid(h, w)
    d2 = (yy - cy) ** 2 + (xx - cx) ** 2
    out = np.where(d2 < r * r, value, img)
    if outline is not None:
        ring = (d2 < (r + 3) ** 2) & (d2 >= r * r)
        out = np.where(ring, outline, out)
    return out


def downsample(hr: np.ndarray, scale: int) -> np.ndarray:
    h, w = hr.shape
    return hr.reshape(h // scale, scale, w // scale, scale).mean(axis=(1, 3)).astype(np.float32)


Frame = tuple[np.ndarray, np.ndarray | None]  # (lr, hr ground truth or None)


def render(name: str, frames: int, lr_size: tuple[int, int], scale: int, seed: int) -> Iterator[Frame]:
    """Yield (lr, hr) pairs for a scenario. `lr_size` is (width, height)."""
    if name not in SCENARIOS:
        raise ValueError(f"unknown scenario {name!r}")
    lw, lh = lr_size
    h, w = lh * scale, lw * scale
    # Each scenario gets its own stream so adding scenarios never changes others.
    rng = np.random.default_rng([seed, list(SCENARIOS).index(name)])
    makers: dict[str, Callable[[], Iterator[Frame]]] = {}

    def lr_of(hr: np.ndarray) -> np.ndarray:
        return downsample(hr, scale)

    def static() -> Iterator[Frame]:
        bg = texture(h, w, rng)
        for _ in range(frames):
            yield lr_of(bg), bg

    def moving_foreground(degrade: Callable[[np.ndarray, int], np.ndarray] | None = None) -> Iterator[Frame]:
        bg = texture(h, w, rng)
        sprite = texture(h, w, rng)
        r = min(h, w) * 0.12
        cy = h * 0.55
        for t in range(frames):
            cx = w * 0.2 + 2 * scale * t
            hr = _paste_disc(bg, cy, cx, r, sprite)
            lr = lr_of(hr)
            yield (degrade(lr, t) if degrade else lr), hr

    def pan(dx_lr: float, dy_lr: float, periodic: bool = False) -> Iterator[Frame]:
        margin_x = int(abs(dx_lr) * scale * frames) + scale
        margin_y = int(abs(dy_lr) * scale * frames) + scale
        ch, cw = h + margin_y, w + margin_x
        if periodic:
            yy, xx = _grid(ch, cw)
            period = 8 * scale
            canvas = 0.5 + 0.3 * np.sin(2 * np.pi * xx / period) * np.cos(2 * np.pi * yy / period)
            canvas = _paste_disc(canvas, ch * 0.5, cw * 0.4, min(h, w) * 0.1, 0.9).astype(np.float32)
        else:
            canvas = texture(ch, cw, rng)
        for t in range(frames):
            ox, oy = int(round(dx_lr * scale * t)), int(round(dy_lr * scale * t))
            hr = canvas[oy : oy + h, ox : ox + w]
            yield lr_of(hr), hr

    def camera_noise() -> Iterator[Frame]:
        bg = texture(h, w, rng)
        base = lr_of(bg)
        for t in range(frames):
            yield add_noise(base, 2 / 255, seed=seed * 1000 + t), bg

    def compression() -> Iterator[Frame]:
        steps = [10 / 255, 12 / 255, 14 / 255]
        return moving_foreground(lambda lr, t: dct_compress(lr, steps[t % len(steps)]))

    def lighting_change() -> Iterator[Frame]:
        bg = texture(h, w, rng)
        for t in range(frames):
            gain = 1.0 - 0.2 * t / max(1, frames - 1)
            hr = (bg * gain).astype(np.float32)
            yield lr_of(hr), hr

    def occlusion() -> Iterator[Frame]:
        bg = texture(h, w, rng)
        pole = texture(h, w, rng) * 0.3
        width = w * 0.08
        _, xx = _grid(h, w)
        for t in range(frames):
            x0 = -width + (w + width) * t / max(1, frames - 1)
            hr = np.where((xx >= x0) & (xx < x0 + width), pole, bg).astype(np.float32)
            yield lr_of(hr), hr

    def scene_cut() -> Iterator[Frame]:
        a, b = texture(h, w, rng), texture(h, w, rng)
        for t in range(frames):
            hr = a if t < frames // 2 else b
            yield lr_of(hr), hr

    def face_proxy() -> Iterator[Frame]:
        bg = texture(h, w, rng) * 0.6 + 0.2
        yy, xx = _grid(h, w)
        for t in range(frames):
            sway = scale * 0.25 * t  # 0.25 LR px per frame
            cy, cx = h * 0.5, w * 0.5 + sway
            ry, rx = h * 0.32, h * 0.24
            face = ((yy - cy) / ry) ** 2 + ((xx - cx) / rx) ** 2 < 1
            img = np.where(face, 0.72 + 0.03 * np.sin(xx * 0.05) * np.sin(yy * 0.05), bg)
            blink = t % 12 in (8, 9)
            for ex in (-0.4, 0.4):
                ey_c, ex_c = cy - ry * 0.25, cx + rx * ex
                eye_h = 1.0 if blink else ry * 0.08
                eye = ((yy - ey_c) / eye_h) ** 2 + ((xx - ex_c) / (rx * 0.15)) ** 2 < 1
                img = np.where(eye, 0.15, img)
            mouth_open = 0.02 + 0.06 * (0.5 + 0.5 * np.sin(t * 1.3))
            mouth = ((yy - (cy + ry * 0.45)) / (ry * mouth_open)) ** 2 + ((xx - cx) / (rx * 0.4)) ** 2 < 1
            img = np.where(mouth, 0.25, img).astype(np.float32)
            yield lr_of(img), img

    def animation() -> Iterator[Frame]:
        bg = texture(h, w, rng, flat=True)
        for t in range(frames):
            step = t // 2  # animated on twos
            cx = w * 0.2 + 4 * scale * step
            cy = h * 0.6 - 2 * scale * abs((step % 6) - 3)
            hr = _paste_disc(bg, cy, cx, min(h, w) * 0.1, 0.85, outline=0.05).astype(np.float32)
            yield lr_of(hr), hr

    makers.update(
        static=static,
        moving_foreground=moving_foreground,
        slow_pan=lambda: pan(0.5, 0.0),
        fast_pan=lambda: pan(3.0, 1.0),
        camera_noise=camera_noise,
        compression=compression,
        lighting_change=lighting_change,
        occlusion=occlusion,
        scene_cut=scene_cut,
        repetitive_texture=lambda: pan(3.0, 0.0, periodic=True),
        face_proxy=face_proxy,
        animation=animation,
    )
    yield from makers[name]()
