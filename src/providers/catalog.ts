import type { HardwareOffer } from "./types.ts";

/**
 * Hardware catalog used for planning and cost estimates before any provider
 * account exists. Prices were researched on 2026-12-21; see
 * docs/infrastructure.md for sources. Live provider APIs override these when
 * an adapter is implemented.
 */

const MODAL_CPU_CORE_HOUR = 0.0000131 * 3600; // per physical core (2 vCPU)
const MODAL_GIB_HOUR = 0.00000222 * 3600;
const MODAL_SIDECAR = 2 * MODAL_CPU_CORE_HOUR + 16 * MODAL_GIB_HOUR; // 2 cores + 16 GiB

export const CATALOG: readonly HardwareOffer[] = [
  {
    provider: "modal",
    id: "T4",
    gpu: { model: "NVIDIA T4", architecture: "turing", vramGb: 16 },
    vcpus: 4,
    ramGb: 16,
    usdPerHour: 0.54 + MODAL_SIDECAR,
    overheadSeconds: 60 + 60, // cold start (weights on a Volume) + default 60s scale-down window
    preemptible: true,
    backends: ["cuda", "vulkan"],
    priceSource: "modal.com/pricing ($0.000150/s GPU + CPU and memory), checked 2026-12-21",
    notes: "Starter plan includes $30/month credit. VRAM per NVIDIA spec; Modal does not state it.",
  },
  {
    provider: "modal",
    id: "L4",
    gpu: { model: "NVIDIA L4", architecture: "ada", vramGb: 24 },
    vcpus: 4,
    ramGb: 16,
    usdPerHour: 0.74 + MODAL_SIDECAR,
    overheadSeconds: 120,
    preemptible: true,
    backends: ["cuda", "vulkan"],
    priceSource: "modal.com/pricing ($0.000206/s GPU + CPU and memory), checked 2026-12-21",
  },
  {
    provider: "salad",
    id: "gtx1650",
    gpu: { model: "NVIDIA GTX 1650", architecture: "turing", vramGb: 4 },
    vcpus: 4,
    ramGb: 8,
    usdPerHour: 0.02,
    overheadSeconds: 600,
    preemptible: true,
    backends: ["cuda"],
    priceSource: "computeprices.com tracker (unofficial), Lowest priority, checked 2026-12-21",
    notes: "Consumer PC under WSL2; interruptible without warning; Vulkan untested.",
  },
  {
    provider: "salad",
    id: "rtx2060",
    gpu: { model: "NVIDIA RTX 2060", architecture: "turing", vramGb: 6 },
    vcpus: 4,
    ramGb: 8,
    usdPerHour: 0.02,
    overheadSeconds: 600,
    preemptible: true,
    backends: ["cuda"],
    priceSource: "computeprices.com tracker (unofficial), Lowest priority, checked 2026-12-21",
  },
  {
    provider: "salad",
    id: "rtx3070",
    gpu: { model: "NVIDIA RTX 3070", architecture: "ampere", vramGb: 8 },
    vcpus: 4,
    ramGb: 16,
    usdPerHour: 0.04,
    overheadSeconds: 600,
    preemptible: true,
    backends: ["cuda"],
    priceSource: "computeprices.com tracker (unofficial), Lowest priority, checked 2026-12-21",
  },
  {
    provider: "salad",
    id: "rtx3060-12gb",
    gpu: { model: "NVIDIA RTX 3060 12GB", architecture: "ampere", vramGb: 12 },
    vcpus: 4,
    ramGb: 16,
    usdPerHour: 0.03,
    overheadSeconds: 600,
    preemptible: true,
    backends: ["cuda"],
    priceSource: "computeprices.com tracker (unofficial), Lowest priority, checked 2026-12-21",
  },
  {
    provider: "local-rtx",
    id: "rtx3070-home",
    gpu: { model: "NVIDIA RTX 3070", architecture: "ampere", vramGb: 8 },
    vcpus: 16,
    ramGb: 32,
    usdPerHour: 0,
    overheadSeconds: 120,
    preemptible: true,
    backends: ["cuda", "vulkan", "directml", "cpu"],
    priceSource: "owned hardware; electricity not counted",
    notes: "Runs only reviewed, trusted benchmarks inside configured windows. Not implemented yet (Phase 3).",
  },
];
