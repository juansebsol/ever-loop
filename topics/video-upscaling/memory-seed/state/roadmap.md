# Roadmap

| Direction | Status | Evidence | Notes |
|---|---|---|---|
| Spatial tile reuse across frames (exact and thresholded) | active | none yet | EXP-0001 |
| Motion-compensated reuse (global shift, then per-tile) | planned | none | H2 |
| Codec-assisted change detection | planned | none | H4 |
| Real model weights on CPU | planned | none | H3, needed before any quality claim |
| Recurrent / temporal VSR models (BasicVSR family) for small VRAM | to survey | none | Literature only until reuse results are in |
| Temporal blending for flicker (RePixel video.md option 2) | to survey | none | Complements reuse; different goal |
| GPU measurement on 4/6/8 GB cards | blocked | none | Needs an approved provider with a hard spend cap |
