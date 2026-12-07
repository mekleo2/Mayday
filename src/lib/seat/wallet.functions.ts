import { createServerFn } from "@tanstack/react-start";
import {
  CG,
  fetchBalances,
  fetchMarkets,
  fetchOhlcvCloses,
  fetchPnlTokens,
  fetchPools,
  fetchTokenInfo,
  fetchTrades,
  type CgBalance,
  type CgMarket,
} from "@/lib/seat/coingecko";
import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import type { Holding, Narrative } from "@/lib/seat/types";
import { archivedRwa, type RwaChanges } from "@/lib/seat/parachute";
import { flightFromActivity, previewFlightRecord } from "@/lib/seat/risk-engine";

const WSOL = "So11111111111111111111111111111111111111112";
const PAD_MINTS = new Set<string>([
  LANDING_PADS.USDC.mint,
  LANDING_PADS.GLDx.mint,
  LANDING_PADS.SPYx.mint,
  LANDING_PADS.NVDAx.mint,
  WSOL,
]);

const RWA_MINTS: Record<Exclude<Pad, never>, string> = {
  GLDx: LANDING_PADS.GLDx.mint,
  SPYx: LANDING_PADS.SPYx.mint,
  NVDAx: LANDING_PADS.NVDAx.mint,
  USDC: LANDING_PADS.USDC.mint,
};

export type WalletScan = {
  live: boolean;
  holdings: Holding[];
  flight: ReturnType<typeof previewFlightRecord>;
  rwa: RwaChanges;
  rwaLive: boolean;
  reason: string;
};

function archived(reason: string): WalletScan {
  return {
    live: false,
    holdings: [],
    flight: previewFlightRecord(),
    rwa: archivedRwa(),
    rwaLive: false,
    reason,
  };
}

function narrativeOf(symbol: string, name: string): Narrative {
  const text = `${symbol} ${name}`.toLowerCase();
  if (/nvda|nvidia|agent|gpt|\bai\b/.test(text)) return "ai";
  if (/gold|macro|bond|index/.test(text)) return "macro";
  return "meme";
}

function sparkFrom(closes: number[], fallback: number) {
  const source = closes.filter((close) => close > 0);
  if (source.length === 0) return [fallback || 1, fallback || 1];
  if (source.length <= 6) return source;
  const step = (source.length - 1) / 5;
  return Array.from({ length: 6 }, (_, i) => source[Math.round(i * step)] ?? source[source.length - 1]);
}

async function enrich(balance: CgBalance, market: CgMarket | undefined, citedAt: string): Promise<Holding | null> {
  const pools = await fetchPools(balance.address).catch(() => []);
  const pool = pools[0];
  if (!pool) return null;
  const [closes, info] = await Promise.all([
    fetchOhlcvCloses(pool.address).catch(() => [] as number[]),
    fetchTokenInfo(balance.address).catch(() => ({ gtScore: null, top10Pct: null })),
  ]);
  const liquidity = pool.reserveUsd || balance.reserveUsd;
  return {
    id: balance.address,
    symbol: balance.symbol.replace(/^\$/, ""),
    name: balance.name,
    mint: balance.address,
    pool: pool.address,
    narrative: narrativeOf(balance.symbol, balance.name),
    usdValue: Math.round(balance.valueUsd),
    liquidityUsd: Math.round(liquidity),
    liquidity5mAgo: Math.round(liquidity),
    liquidity15mAgo: Math.round(liquidity),
    buys5m: pool.buys5m,
    sells5m: pool.sells5m,
    buys1h: pool.buys1h,
    sells1h: pool.sells1h,
    priceChange5m: pool.priceChangeM5,
    volume5m: Math.round(pool.volumeM5),
    fdv: Math.round(market?.fdvUsd ?? 0),
    gtScore: info.gtScore ?? 70,
    topHolderPct: info.top10Pct ?? 0,
    spark: sparkFrom(closes, balance.priceUsd),
    citedAt,
    rawAmount: balance.rawAmount ?? undefined,
    priceUsd: balance.priceUsd > 0 ? balance.priceUsd : undefined,
  };
}

async function loadRwa(): Promise<{ tape: RwaChanges; live: boolean }> {
  try {
    const markets = await fetchMarkets(Object.values(RWA_MINTS));
    const byMint = new Map(markets.map((market) => [market.address, market.h24]));
    const tape = archivedRwa();
    let hits = 0;
    (Object.keys(RWA_MINTS) as Pad[]).forEach((pad) => {
      const change = byMint.get(RWA_MINTS[pad]);
      if (change === undefined) return;
      tape[pad] = change;
      hits += 1;
    });
    return { tape, live: hits > 0 };
  } catch {
    return { tape: archivedRwa(), live: false };
  }
}

export const scanWallet = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const address = String((input as { address?: string } | null)?.address ?? "").trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
      throw new Error("Invalid Solana address");
    }
    return { address };
  })
  .handler(async ({ data }): Promise<WalletScan> => {
    if (!process.env.COINGECKO_API_KEY?.trim()) {
      return archived("CoinGecko key is not configured. Archived demo tape.");
    }

    const citedAt = new Date().toISOString();
    try {
      const [balances, pnl, trades, rwa] = await Promise.all([
        fetchBalances(data.address).catch(() => null),
        fetchPnlTokens(data.address).catch(() => []),
        fetchTrades(data.address).catch(() => []),
        loadRwa(),
      ]);

      const flight =
        pnl.length > 0 || trades.length > 0 ? flightFromActivity(trades, pnl) : previewFlightRecord();

      if (!balances) {
        return {
          live: false,
          holdings: [],
          flight,
          rwa: rwa.tape,
          rwaLive: rwa.live,
          reason: "CoinGecko balance request failed. Archived demo tape.",
        };
      }

      const candidates = balances
        .filter((row) => row.tokenType !== "native")
        .filter((row) => !PAD_MINTS.has(row.address))
        .filter((row) => row.symbol.toUpperCase() !== "SOL")
        .filter((row) => row.valueUsd >= 1)
        .sort((a, b) => b.valueUsd - a.valueUsd)
        .slice(0, 5);

      if (candidates.length === 0) {
        return {
          live: false,
          holdings: [],
          flight,
          rwa: rwa.tape,
          rwaLive: rwa.live,
          reason: "No ejectable SPL tokens after excluding USDC, xStocks, and dust. Archived demo tape.",
        };
      }

      const markets = await fetchMarkets(candidates.map((row) => row.address)).catch(() => [] as CgMarket[]);
      const byMint = new Map(markets.map((market) => [market.address, market]));
      const holdings: Holding[] = [];
      for (const candidate of candidates) {
        const holding = await enrich(candidate, byMint.get(candidate.address), citedAt);
        if (holding) holdings.push(holding);
      }

      if (holdings.length === 0) {
        return {
          live: false,
          holdings: [],
          flight,
          rwa: rwa.tape,
          rwaLive: rwa.live,
          reason: "Pools were missing for this wallet. Archived demo tape.",
        };
      }

      return {
        live: true,
        holdings,
        flight,
        rwa: rwa.tape,
        rwaLive: rwa.live,
        reason: `Live CoinGecko · ${holdings.length} SPL · ${CG.balances("{address}")}`,
      };
    } catch {
      return archived("CoinGecko request failed. Archived demo tape.");
    }
  });
