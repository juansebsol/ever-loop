# RePixel (research subject, read-only)

Source: https://github.com/juansebsol/re-pixel (inspected at commit 58d5055,
Dec 2026). Re-check before relying on details; the repository changes.

- Rust 2024 edition, toolchain 1.100. Inference with Burn 0.22 on wgpu
  (Vulkan/Metal/DX12) and Candle 0.11 for CPU/Metal. No CUDA, no ONNX Runtime.
- General and Art presets: SRVGGNetCompact ×4. Receptive radius 34 px,
  maximum tile core 512 px, so a tile window is up to 580 px. Tiling is exact
  (no blending): tiled output equals whole-image output. Reuse keyed on the
  input window is therefore lossless for these presets.
- Other models use linear-fade or Hann-window tile blending, where reuse must
  account for overlapping contributions.
- Fine-detail preset (Kandinsky ImageSR 2.0, about 4B parameters) targets
  about 4 GB VRAM via Q8_0 weights, block streaming, strip-wise VAE and mixed
  precision. Not yet verified on a real 4 GB card.
- Video: no code. `docs/design/video.md` is accepted but no step is done. Its
  option 2 is a temporal blend for flicker, not skip-inference reuse.
- `repixel-cli` has `upscale` and `run --json` but no frame-sequence input.
  The library's `TileRunner` trait is the natural integration point for reuse.
- Project rules: Rust only, clean-room (no GPL/LGPL/AGPL code), license
  allowlist, agents never commit or push. Dual MIT/Apache-2.0. Reusable
  codecs and tiling belong upstream in craft-libs, not in RePixel itself.
- video.md asks for pure Rust with no C code, so ffmpeg bindings are not an
  option for production. ffmpeg is fine as a research tool in the sandbox.
- Several docs are out of date relative to the code (ROADMAP phase status,
  model-support.md header, architecture.md's single role and runner,
  video.md progress). Trust the code over the docs and say which you used.
