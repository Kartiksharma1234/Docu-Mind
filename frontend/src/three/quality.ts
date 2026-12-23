import { create } from "zustand";

export type Tier = "high" | "mid" | "low";

export interface QualitySettings {
  tier: Tier;
  mobile: boolean;
  dpr: number;
  shadows: boolean;
  shadowMapSize: number;
  dof: boolean;
  post: boolean;
  dust: number;
}

const isMobileViewport = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;

/** First guess from the device; PerformanceMonitor refines it once frames are measured. */
export function initialTier(): Tier {
  if (typeof navigator === "undefined") return "mid";
  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (isMobileViewport() || cores <= 4 || memory <= 4) return "mid";
  return "high";
}

export function settingsFor(tier: Tier, mobile = isMobileViewport()): QualitySettings {
  const ratio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  if (mobile) {
    // Phones: the "baked" variant: no realtime shadows, no post chain (renderer tone mapping only).
    return { tier, mobile, dpr: Math.min(ratio, tier === "high" ? 1.5 : 1), shadows: false, shadowMapSize: 512, dof: false, post: false, dust: 140 };
  }
  switch (tier) {
    case "high":
      return { tier, mobile, dpr: Math.min(ratio, 2), shadows: true, shadowMapSize: 2048, dof: true, post: true, dust: 420 };
    case "mid":
      return { tier, mobile, dpr: Math.min(ratio, 1.5), shadows: true, shadowMapSize: 1024, dof: false, post: true, dust: 260 };
    default:
      return { tier, mobile, dpr: 1, shadows: true, shadowMapSize: 512, dof: false, post: false, dust: 120 };
  }
}

const order: Tier[] = ["low", "mid", "high"];

/** Shared quality state (one 3D scene at a time). */
export const useQuality = create<{ tier: Tier; ceiling: Tier; step: (dir: -1 | 1) => void; reset: () => void }>((set, get) => ({
  tier: initialTier(),
  ceiling: initialTier(),
  step: (dir) => {
    const { tier, ceiling } = get();
    const next = order[Math.min(Math.max(order.indexOf(tier) + dir, 0), order.indexOf(ceiling))]!;
    if (next !== tier) set({ tier: next });
  },
  reset: () => set({ tier: initialTier(), ceiling: initialTier() }),
}));

/** Can this browser draw WebGL at all? */
export function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}
