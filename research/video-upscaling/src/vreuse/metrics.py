"""Quality and temporal metrics. All inputs are float32 images in [0, 1].

Values reported "_255" are in 8-bit intensity levels, which makes
thresholds easy to read (1.0 = one gray level).
"""

from __future__ import annotations

import numpy as np

PSNR_CAP_DB = 100.0  # identical images; JSON cannot carry infinity


def psnr(a: np.ndarray, b: np.ndarray) -> float:
    mse = float(np.mean((a.astype(np.float64) - b) ** 2))
    if mse <= 1e-20:
        return PSNR_CAP_DB
    return min(PSNR_CAP_DB, 10.0 * np.log10(1.0 / mse))


def _box(x: np.ndarray, k: int) -> np.ndarray:
    """Mean over k x k windows ('valid' region) using integral images."""
    c = np.cumsum(np.cumsum(np.pad(x, ((1, 0), (1, 0))), axis=0), axis=1)
    return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k)


def ssim(a: np.ndarray, b: np.ndarray, win: int = 7) -> float:
    """SSIM with a uniform 7x7 window (the scikit-image default variant)."""
    a = a.astype(np.float64)
    b = b.astype(np.float64)
    c1, c2 = (0.01) ** 2, (0.03) ** 2
    ma, mb = _box(a, win), _box(b, win)
    n = win * win
    cov_norm = n / (n - 1)
    va = (_box(a * a, win) - ma * ma) * cov_norm
    vb = (_box(b * b, win) - mb * mb) * cov_norm
    cab = (_box(a * b, win) - ma * mb) * cov_norm
    s = ((2 * ma * mb + c1) * (2 * cab + c2)) / ((ma * ma + mb * mb + c1) * (va + vb + c2))
    return float(s.mean())


def boxmax_diff(a: np.ndarray, b: np.ndarray, k: int = 3) -> float:
    """Largest k x k local mean of |a - b|. Tolerates isolated pixel noise
    better than a plain max, while still catching small moving objects."""
    d = np.abs(a - b)
    if d.shape[0] < k or d.shape[1] < k:
        return float(d.max())
    return float(_box(d.astype(np.float64), k).max())


def seam_excess_255(err: np.ndarray, rows: list[int], cols: list[int]) -> float:
    """How much larger the error jumps across tile boundaries than elsewhere.

    `err` is output minus reference (HR); `rows`/`cols` are HR boundary
    coordinates. Returns (mean |step| across boundaries) - (mean |step| at
    non-boundary positions), in gray levels. About 0 means no seams.
    """
    dx = np.abs(np.diff(err, axis=1))  # step between x-1 and x at index x-1
    dy = np.abs(np.diff(err, axis=0))
    bcols = [c - 1 for c in cols]
    brows = [r - 1 for r in rows]
    parts_b, parts_i = [], []
    if bcols:
        mask = np.zeros(dx.shape[1], bool)
        mask[bcols] = True
        parts_b.append(dx[:, mask].ravel())
        parts_i.append(dx[:, ~mask].ravel())
    if brows:
        mask = np.zeros(dy.shape[0], bool)
        mask[brows] = True
        parts_b.append(dy[mask].ravel())
        parts_i.append(dy[~mask].ravel())
    if not parts_b:
        return 0.0
    return float((np.concatenate(parts_b).mean() - np.concatenate(parts_i).mean()) * 255)


class SequenceMetrics:
    """Accumulates per-frame metrics for one strategy on one scenario."""

    def __init__(self, hr_rows: list[int], hr_cols: list[int], change_threshold: float = 4 / 255):
        self.rows, self.cols = hr_rows, hr_cols
        self.change_threshold = change_threshold
        self.frames: list[dict] = []
        self._sq_err_full = 0.0
        self._sq_err_gt = 0.0
        self._px = 0
        self._has_gt = True
        self._prev: tuple[np.ndarray, np.ndarray, np.ndarray | None] | None = None
        self._temporal: list[float] = []
        self._ghost_sum = 0.0
        self._ghost_px = 0

    def add(self, out: np.ndarray, full: np.ndarray, gt: np.ndarray | None) -> dict:
        err = out - full
        row = {
            "psnr_vs_full_db": psnr(out, full),
            "ssim_vs_full": ssim(out, full),
            "max_abs_err_vs_full": float(np.abs(err).max()),
            "seam_excess_255": seam_excess_255(err, self.rows, self.cols),
        }
        self._sq_err_full += float(np.sum(err.astype(np.float64) ** 2))
        self._px += err.size
        if gt is not None:
            row["psnr_vs_gt_db"] = psnr(out, gt)
            self._sq_err_gt += float(np.sum((out.astype(np.float64) - gt) ** 2))
        else:
            self._has_gt = False
        if self._prev is not None:
            p_out, p_full, p_gt = self._prev
            ref, p_ref = (gt, p_gt) if (gt is not None and p_gt is not None) else (full, p_full)
            t_err = float(np.abs((out - p_out) - (ref - p_ref)).mean() * 255)
            row["temporal_err_255"] = t_err
            self._temporal.append(t_err)
            changed = np.abs(full - p_full) > self.change_threshold
            n = int(changed.sum())
            if n:
                g = float(np.abs(err[changed]).sum())
                row["ghost_mae_255"] = g / n * 255
                self._ghost_sum += g
                self._ghost_px += n
        self._prev = (out, full, gt)
        self.frames.append(row)
        return row

    def summary(self) -> dict[str, float | None]:
        f = self.frames

        def col(k: str) -> list[float]:
            return [r[k] for r in f if k in r]

        mse_full = self._sq_err_full / max(1, self._px)
        out: dict[str, float | None] = {
            "psnr_vs_full_db": PSNR_CAP_DB if mse_full <= 1e-20 else min(PSNR_CAP_DB, 10 * np.log10(1 / mse_full)),
            "min_frame_psnr_vs_full_db": min(col("psnr_vs_full_db")),
            "ssim_vs_full": float(np.mean(col("ssim_vs_full"))),
            "max_abs_err_vs_full": max(col("max_abs_err_vs_full")),
            "seam_excess_255": float(np.mean(col("seam_excess_255"))),
            "max_seam_excess_255": max(col("seam_excess_255")),
            "temporal_err_255": float(np.mean(self._temporal)) if self._temporal else None,
            "ghost_mae_255": (self._ghost_sum / self._ghost_px * 255) if self._ghost_px else None,
        }
        if self._has_gt and self._px:
            mse_gt = self._sq_err_gt / self._px
            out["psnr_vs_gt_db"] = PSNR_CAP_DB if mse_gt <= 1e-20 else min(PSNR_CAP_DB, 10 * np.log10(1 / mse_gt))
        else:
            out["psnr_vs_gt_db"] = None
        return out
