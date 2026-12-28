# Literature and implementations

Starting reading list, not yet reviewed. Verify every claim from the source
before relying on it, record the license of any code or weights, and add a
note in `/literature/<slug>.md` for anything you use.

| Work | Why it matters here | Reviewed | License of code/weights |
|---|---|---|---|
| Real-ESRGAN (Wang et al., ICCVW 2021) and SRVGGNetCompact models | The models RePixel runs; realesr-general-x4v3 and realesr-animevideov3 | no | check |
| EDVR (Wang et al., CVPRW 2019) | Alignment with deformable convolutions; cost reference for multi-frame VSR | no | check |
| BasicVSR and BasicVSR++ (Chan et al., CVPR 2021 and 2022) | Recurrent propagation; memory profile relevant to small VRAM | no | check |
| RealBasicVSR (Chan et al., CVPR 2022) | Real-world degradations in video SR | no | check |
| RVRT (Liang et al., NeurIPS 2022) | Recurrent video restoration transformer; quality ceiling, likely too heavy | no | check |
| Temporal consistency metrics (warping error, tOF/tLP) | How to measure flicker and ghosting | no | n/a |
| Video codec motion vectors (H.264/HEVC) | Free motion field for H4 | no | n/a |

Do not read GPL, LGPL or AGPL source code (RePixel is clean-room). Papers are fine.
