# Hypothesis backlog

Ordered by priority. Each item: hypothesis, why it is promising, the
cheapest falsifying test, and a rough cost. Re-order as evidence arrives;
move tested items to `/experiments/index.md`.

## H1. Anchored tile reuse on static-camera content (EXP-0001)

- **Hypothesis**: reusing a tile's upscaled output when its input window
  (core + receptive-field halo) differs from the window that produced the
  cached output by less than τ avoids at least half of inference work on
  static-camera scenes while staying within 40 dB PSNR of full per-frame
  upscaling and introducing no visible seams.
- **Why**: much consumer video (talking heads, screen content, animation) is
  mostly static; RePixel's General/Art models tile exactly, so exact reuse is
  lossless and thresholded reuse has bounded error.
- **Falsifying test**: EXP-0001 in the harness. CPU only, minutes.

## H2. Reuse collapses under camera motion without compensation

- **Hypothesis**: on pan scenes, tile-grid reuse falls below 20% of tiles;
  global motion compensation (phase correlation, integer shift) recovers most
  of the reuse for pure pans but not for zoom/rotation or parallax.
- **Falsifying test**: `motion_global` vs `reuse_threshold` on slow/fast pan
  scenes; add a zoom scene in `experimental/` if needed.

## H3. Real-model CPU evidence

- **Hypothesis**: the proxy network's reuse/error behaviour matches the real
  SRVGGNetCompact (realesr-general-x4v3) closely enough to rank strategies.
- **Why**: everything so far is `cpu_proxy`. Real weights (BSD-3-Clause,
  Real-ESRGAN releases on GitHub) on CPU via torch-cpu or onnxruntime would
  give `cpu_model` evidence on small frames.
- **Falsifying test**: add a backend in `experimental/`, run tiled_full vs
  full equivalence and EXP-0001's scenarios at 96×64. Check the weights'
  license before downloading; record it in `/literature/index.md`.

## H4. Codec motion vectors as free change/motion detection

- **Hypothesis**: decoder motion vectors and skip flags (H.264/HEVC) predict
  reusable tiles nearly as well as pixel differencing, at a fraction of the
  detection cost.
- **Falsifying test**: encode harness scenes with ffmpeg (available in the
  sandbox), export motion vectors, compare predicted vs actual reusable tiles.
- **Note**: RePixel's video design is pure Rust with no C code, so a
  production version would need a Rust decoder that exposes motion vectors.
  Check that exists before investing more than one experiment.

## H5. Reuse error accumulation and refresh policy

- **Hypothesis**: anchored comparison (against the window that produced the
  cache) prevents drift; comparing against the previous frame instead lets
  slow gradual change (lighting fades) accumulate unbounded error.
- **Falsifying test**: lighting-change scene, `reuse_threshold` with
  anchored vs previous-frame reference, error vs frame index.

## H6. Memory: tile cache size vs VRAM budget

- **Hypothesis**: an LRU cache of upscaled tiles for a 1080p→4K stream fits
  in host RAM, and only the active tile window needs VRAM; peak VRAM stays at
  the single-image tiled level.
- **Falsifying test**: analytic model plus measured CPU peak memory in the
  harness; GPU confirmation later via a trusted benchmark job.
