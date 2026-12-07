import { createServerFn } from "@tanstack/react-start";
import { coinGeckoConfigured, fetchMarkets } from "@/lib/seat/coingecko";
import { LANDING_PADS } from "@/lib/seat/constants";

export type LiveDelta = {
  live: boolean;
  reason: string;
  heldUsd: number | null;
  landedUsd: number | null;
  savedUsd: number | null;
  inputPriceUsd: number | null;
  padPriceUsd: number | null;
};

export const refreshLiveDelta = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as {
      inputMint?: string;
      padMint?: string;
      exitUsd?: number;
      exitPriceUsd?: number | null;
      padPriceUsd?: number | null;
    };
    return {
      inputMint: String(raw.inputMint ?? ""),
      padMint: String(raw.padMint ?? ""),
      exitUsd: Number(raw.exitUsd ?? 0) || 0,
      exitPriceUsd: raw.exitPriceUsd == null ? null : Number(raw.exitPriceUsd),
      padPriceUsd: raw.padPriceUsd == null ? null : Number(raw.padPriceUsd),
    };
  })
  .handler(async ({ data }): Promise<LiveDelta> => {
    if (!coinGeckoConfigured()) {
      return {
        live: false,
        reason: "CoinGecko key is not configured.",
        heldUsd: null,
        landedUsd: null,
        savedUsd: null,
        inputPriceUsd: null,
        padPriceUsd: null,
      };
    }
    if (!data.exitPriceUsd || !data.padPriceUsd || data.exitUsd <= 0) {
      return {
        live: false,
        reason: "Exit prices were not stored on this ripcord.",
        heldUsd: null,
        landedUsd: null,
        savedUsd: null,
        inputPriceUsd: null,
        padPriceUsd: null,
      };
    }
    try {
      const markets = await fetchMarkets([data.inputMint, data.padMint]);
      const price = (mint: string) => {
        const hit = markets.find((market) => market.address === mint);
        if (hit && hit.priceUsd > 0) return hit.priceUsd;
        if (mint === LANDING_PADS.USDC.mint) return 1;
        return 0;
      };
      const inputNow = price(data.inputMint);
      const padNow = price(data.padMint);
      if (!inputNow || !padNow) {
        return {
          live: false,
          reason: "CoinGecko has no live price for one of these mints.",
          heldUsd: null,
          landedUsd: null,
          savedUsd: null,
          inputPriceUsd: inputNow || null,
          padPriceUsd: padNow || null,
        };
      }
      const heldUsd = Math.round(data.exitUsd * (inputNow / data.exitPriceUsd));
      const landedUsd = Math.round(data.exitUsd * (padNow / data.padPriceUsd));
      return {
        live: true,
        reason: "Live CoinGecko marks versus the exit print.",
        heldUsd,
        landedUsd,
        savedUsd: landedUsd - heldUsd,
        inputPriceUsd: inputNow,
        padPriceUsd: padNow,
      };
    } catch {
      return {
        live: false,
        reason: "CoinGecko price refresh failed.",
        heldUsd: null,
        landedUsd: null,
        savedUsd: null,
        inputPriceUsd: null,
        padPriceUsd: null,
      };
    }
  });
