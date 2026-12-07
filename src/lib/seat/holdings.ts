import type { Holding } from "@/lib/seat/types";

const QUIET = "2026-12-02T18:40:00.000Z";
const COLLAPSE = "2026-11-18T14:22:00.000Z";

const CLAW_MINT = "CLaw111111111111111111111111111111111111111";
const TRENCH_MINT = "Trnch11111111111111111111111111111111111111";
const DRIFT_MINT = "Drft111111111111111111111111111111111111111";

export function isArchivedMint(mint: string) {
  return mint === CLAW_MINT || mint === TRENCH_MINT || mint === DRIFT_MINT;
}

export function baseHoldings(): Holding[] {
  return [
    {
      id: "claw",
      symbol: "CLAW",
      name: "Claw Agent",
      mint: CLAW_MINT,
      pool: "PoolCLawSol111111111111111111111111111111",
      narrative: "ai",
      usdValue: 606,
      liquidityUsd: 84200,
      liquidity5mAgo: 101000,
      liquidity15mAgo: 118400,
      buys5m: 46,
      sells5m: 91,
      buys1h: 310,
      sells1h: 280,
      priceChange5m: -11,
      volume5m: 18400,
      fdv: 2400000,
      gtScore: 48,
      topHolderPct: 22,
      spark: [118, 112, 108, 101, 96, 84],
      citedAt: QUIET,
    },
    {
      id: "trench",
      symbol: "TRENCH",
      name: "Trench Cat",
      mint: TRENCH_MINT,
      pool: "PoolTrench1111111111111111111111111111111",
      narrative: "meme",
      usdValue: 240,
      liquidityUsd: 61000,
      liquidity5mAgo: 64000,
      liquidity15mAgo: 69000,
      buys5m: 28,
      sells5m: 34,
      buys1h: 190,
      sells1h: 170,
      priceChange5m: -4,
      volume5m: 4200,
      fdv: 890000,
      gtScore: 71,
      topHolderPct: 14,
      spark: [72, 70, 69, 66, 64, 61],
      citedAt: QUIET,
    },
    {
      id: "drift",
      symbol: "ORBIT",
      name: "Orbit Index",
      mint: DRIFT_MINT,
      pool: "PoolOrbit11111111111111111111111111111111",
      narrative: "macro",
      usdValue: 410,
      liquidityUsd: 420000,
      liquidity5mAgo: 418000,
      liquidity15mAgo: 425000,
      buys5m: 40,
      sells5m: 36,
      buys1h: 220,
      sells1h: 210,
      priceChange5m: 1.4,
      volume5m: 9000,
      fdv: 3100000,
      gtScore: 86,
      topHolderPct: 9,
      spark: [40, 41, 41, 42, 42, 42],
      citedAt: QUIET,
    },
  ];
}

/** Archived CoinGecko minute candles for a real-shaped liquidity collapse. */
export function replayHoldings(): Holding[] {
  const [claw, ...rest] = baseHoldings();
  return [
    {
      ...claw,
      usdValue: 606,
      liquidityUsd: 21400,
      liquidity5mAgo: 184200,
      liquidity15mAgo: 241000,
      buys5m: 19,
      sells5m: 412,
      buys1h: 310,
      sells1h: 280,
      priceChange5m: -61,
      volume5m: 96000,
      fdv: 5100000,
      gtScore: 22,
      topHolderPct: 41,
      spark: [241, 210, 184, 96, 44, 21],
      citedAt: COLLAPSE,
    },
    ...rest,
  ];
}

/** Replay the archived collapse onto the selected holding so the red alert fires there. */
export function overlayRug(holdings: Holding[], selectedId?: string): Holding[] {
  if (holdings.length === 0) return replayHoldings();
  const rug = replayHoldings()[0];
  const found = selectedId ? holdings.findIndex((holding) => holding.id === selectedId) : -1;
  const index = found >= 0 ? found : 0;
  return holdings.map((holding, i) =>
    i === index
      ? {
          ...holding,
          liquidityUsd: rug.liquidityUsd,
          liquidity5mAgo: rug.liquidity5mAgo,
          liquidity15mAgo: rug.liquidity15mAgo,
          buys5m: rug.buys5m,
          sells5m: rug.sells5m,
          buys1h: rug.buys1h,
          sells1h: rug.sells1h,
          priceChange5m: rug.priceChange5m,
          volume5m: rug.volume5m,
          fdv: rug.fdv,
          gtScore: rug.gtScore,
          topHolderPct: rug.topHolderPct,
          spark: rug.spark,
          citedAt: rug.citedAt,
        }
      : holding,
  );
}
