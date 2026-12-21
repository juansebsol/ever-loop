import { join } from "node:path";
import { CATALOG } from "./catalog.ts";
import { LocalSimProvider } from "./local-sim.ts";
import { loadTrustedRegistry } from "./trusted.ts";
import { estimateOfferCost, type GpuJobSpec, type HardwareOffer } from "./types.ts";
import type { Paths } from "../paths.ts";

export interface ProviderInfo {
  id: string;
  displayName: string;
  implemented: boolean;
  simulated: boolean;
  status: string;
  offers: HardwareOffer[];
}

/** All providers EverLoop knows about, implemented or planned. */
export async function describeProviders(p: Paths): Promise<ProviderInfo[]> {
  const sim = createLocalSim(p);
  return [
    {
      id: sim.id,
      displayName: sim.displayName,
      implemented: true,
      simulated: true,
      status: "available (simulation only)",
      offers: await sim.listHardware(),
    },
    {
      id: "modal",
      displayName: "Modal serverless GPUs",
      implemented: false,
      simulated: false,
      status: "planned (Phase 3); needs a workspace spend limit before enabling",
      offers: CATALOG.filter((o) => o.provider === "modal"),
    },
    {
      id: "salad",
      displayName: "SaladCloud consumer GPUs",
      implemented: false,
      simulated: false,
      status: "planned (Phase 3); prepaid balance with auto-recharge off as the hard cap",
      offers: CATALOG.filter((o) => o.provider === "salad"),
    },
    {
      id: "local-rtx",
      displayName: "Personal RTX 3070 worker",
      implemented: false,
      simulated: false,
      status: "planned (Phase 3); trusted benchmarks only, outbound polling",
      offers: CATALOG.filter((o) => o.provider === "local-rtx"),
    },
  ];
}

export function createLocalSim(p: Paths): LocalSimProvider {
  return new LocalSimProvider({
    queueDir: join(p.state, "queue", "local-sim"),
    registry: loadTrustedRegistry(join(p.root, "configs", "trusted-benchmarks.json")),
  });
}

export interface Selection {
  offer: HardwareOffer;
  estimatedUsd: number;
  reason: string;
}

/**
 * Pick the cheapest offer that satisfies the job's hardware requirements and
 * fits both the job limit and the remaining GPU budget. Returns rejected
 * offers with reasons so the choice can be explained.
 */
export function selectHardware(
  offers: HardwareOffer[],
  spec: GpuJobSpec,
  remainingBudgetUsd: number,
): { selected: Selection | null; rejected: Array<{ offer: HardwareOffer; reason: string }> } {
  const rejected: Array<{ offer: HardwareOffer; reason: string }> = [];
  const candidates: Selection[] = [];
  const req = spec.requirements;
  for (const offer of offers) {
    const vram = offer.gpu?.vramGb ?? 0;
    if (vram < req.minVramGb) {
      rejected.push({ offer, reason: `${vram} GB VRAM < required ${req.minVramGb} GB` });
      continue;
    }
    if (!req.backends.some((b) => offer.backends.includes(b))) {
      rejected.push({ offer, reason: `no supported backend (needs ${req.backends.join("/")})` });
      continue;
    }
    const est = estimateOfferCost(spec, offer).usd;
    if (est > req.maxUsd) {
      rejected.push({ offer, reason: `estimate $${est.toFixed(4)} > job limit $${req.maxUsd}` });
      continue;
    }
    if (est > remainingBudgetUsd) {
      rejected.push({ offer, reason: `estimate $${est.toFixed(4)} > remaining GPU budget $${remainingBudgetUsd.toFixed(2)}` });
      continue;
    }
    candidates.push({ offer, estimatedUsd: est, reason: `cheapest compatible offer (${estimateOfferCost(spec, offer).breakdown})` });
  }
  candidates.sort((a, b) => a.estimatedUsd - b.estimatedUsd || (a.offer.gpu?.vramGb ?? 0) - (b.offer.gpu?.vramGb ?? 0));
  return { selected: candidates[0] ?? null, rejected };
}
