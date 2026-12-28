# Current state

_No research sessions have run yet._

## Where the research stands

- The trusted harness (`vreuse`, uploaded as
  `/mnt/session/uploads/harness.tar.gz`) implements the CPU reuse experiment:
  synthetic scenes, ×4 upscaling with a receptive-field-matched proxy
  network, exact tiling, six strategies (two baselines, four kinds of reuse) and quality/consistency
  metrics. Its own test suite passes.
- EXP-0001, the first pre-registered experiment, is defined at
  `experiments/EXP-0001.json` in the harness and has not been run in the
  cloud yet.
- The upscaler is a proxy (seeded random weights), so results are
  `cpu_proxy` evidence about work avoided and error propagation, not about
  real model quality or GPU speed.

## Next recommended experiment

Run EXP-0001 as pre-registered, then the top item in `/state/backlog.md`.
