import { RWA_DAY, type Pad } from "@/lib/seat/constants";
import type { Narrative } from "@/lib/seat/types";

export type RwaChanges = Record<"GLDx" | "SPYx" | "NVDAx" | "USDC", number>;

export function archivedRwa(): RwaChanges {
  return { NVDAx: RWA_DAY.NVDAx, SPYx: RWA_DAY.SPYx, GLDx: RWA_DAY.GLDx, USDC: 0 };
}

export function strongestRwa(changes?: Partial<RwaChanges>): Pad {
  const table = { ...RWA_DAY, ...changes };
  const ranked = (Object.entries(table) as [Exclude<Pad, "USDC">, number][])
    .filter(([pad]) => pad !== ("USDC" as Pad))
    .sort((a, b) => b[1] - a[1]);
  return ranked[0]?.[0] ?? "NVDAx";
}

/**
 * Deterministic Smart Parachute.
 * AI → NVDAx. Macro or large-cap stress → GLDx, calm → SPYx.
 * Everything else → strongest 24h RWA. USDC is an explicit override.
 */
export function suggestPad(narrative: Narrative, priceChange5m = 0, changes?: Partial<RwaChanges>): Pad {
  if (narrative === "ai") return "NVDAx";
  if (narrative === "macro" || narrative === "major") {
    return priceChange5m <= -8 ? "GLDx" : "SPYx";
  }
  return strongestRwa(changes);
}