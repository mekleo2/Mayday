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
import { finalizedBalances, signatureContextSlot, type ChainBalances } from "@/lib/seat/token-balance";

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

async function enrich(balance: CgBalance, market: CgMarket | undefined, citedAt: string): Promise<Holding> {
  const pools = await fetchPools(balance.address).catch(() => []);
  const pool = pools[0];
  const [closes, info] = pool
    ? await Promise.all([
        fetchOhlcvCloses(pool.address).catch(() => [] as number[]),
        fetchTokenInfo(balance.address).catch(() => ({ gtScore: null, top10Pct: null })),
      ])
    : [[] as number[], { gtScore: null, top10Pct: null }];
  const liquidity = pool?.reserveUsd || balance.reserveUsd || balance.valueUsd;
  return {
    id: balance.address,
    symbol: balance.symbol.replace(/^\$/, ""),
    name: balance.name,
    mint: balance.address,
    pool: pool?.address ?? "",
    narrative: narrativeOf(balance.symbol, balance.name),
    usdValue: Math.round(balance.valueUsd),
    liquidityUsd: Math.round(liquidity),
    liquidity5mAgo: Math.round(liquidity),
    liquidity15mAgo: Math.round(liquidity),
    buys5m: pool?.buys5m ?? 0,
    sells5m: pool?.sells5m ?? 0,
    buys1h: pool?.buys1h ?? 0,
    sells1h: pool?.sells1h ?? 0,
    priceChange5m: pool?.priceChangeM5 ?? 0,
    volume5m: Math.round(pool?.volumeM5 ?? 0),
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

const NATIVE_SOL = "So11111111111111111111111111111111111111112";

function knownMeta(mint: string): { symbol: string; name: string } | null {
  if (mint === NATIVE_SOL) return { symbol: "SOL", name: "Solana" };
  const pad = (Object.keys(LANDING_PADS) as Pad[]).find((key) => LANDING_PADS[key].mint === mint);
  if (!pad) return null;
  return { symbol: pad, name: LANDING_PADS[pad].name };
}

function overlayChain(balances: CgBalance[], chain: ChainBalances): CgBalance[] {
  const byMint = new Map(chain.tokens.map((token) => [token.mint, token]));
  const next = balances.map((row) => ({ ...row }));
  const seen = new Set<string>();
  for (const row of next) {
    const native = row.tokenType === "native" || row.address === NATIVE_SOL;
    if (native && chain.solLamports) {
      const ui = Number(chain.solLamports) / 1e9;
      row.rawAmount = chain.solLamports;
      row.valueUsd = row.priceUsd > 0 ? ui * row.priceUsd : row.valueUsd;
      seen.add(row.address);
      continue;
    }
    const token = byMint.get(row.address);
    if (!token) {
      row.rawAmount = "0";
      row.valueUsd = 0;
      continue;
    }
    seen.add(row.address);
    row.rawAmount = token.raw;
    row.valueUsd = row.priceUsd > 0 ? token.ui * row.priceUsd : token.raw === "0" ? 0 : row.valueUsd;
  }
  for (const token of chain.tokens) {
    if (seen.has(token.mint) || token.raw === "0") continue;
    const meta = knownMeta(token.mint);
    if (!meta) continue;
    const price = token.mint === LANDING_PADS.USDC.mint ? 1 : 0;
    next.push({
      address: token.mint,
      symbol: meta.symbol,
      name: meta.name,
      tokenType: "spl",
      valueUsd: price > 0 ? token.ui * price : 0,
      priceUsd: price,
      reserveUsd: 0,
      rawAmount: token.raw,
    });
  }
  return next;
}

export const scanWallet = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { address?: string; fresh?: unknown; signature?: unknown; part?: unknown };
    const address = String(raw.address ?? "").trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
      throw new Error("Invalid Solana address");
    }
    const signature = String(raw.signature ?? "").trim();
    const part = raw.part === "profile" || raw.part === "balances" ? raw.part : "full";
    return {
      address,
      fresh: raw.fresh === true,
      signature: /^[1-9A-HJ-NP-Za-km-z]{64,128}$/.test(signature) ? signature : "",
      part,
    };
  })
  .handler(async ({ data }): Promise<WalletScan> => {
    if (!process.env.COINGECKO_API_KEY?.trim()) {
      return archived("CoinGecko key is not configured. Archived demo tape.");
    }

    if (data.part === "profile") {
      try {
        const [pnl, trades] = await Promise.all([
          fetchPnlTokens(data.address).catch(() => []),
          fetchTrades(data.address).catch(() => []),
        ]);
        const flight = pnl.length > 0 || trades.length > 0 ? flightFromActivity(trades, pnl) : previewFlightRecord();
        return { ...archived(""), flight, reason: "Trading profile updated." };
      } catch {
        return archived("Trading profile request failed.");
      }
    }

    const citedAt = new Date().toISOString();
    try {
      const [balances, pnl, trades, rwa, chain] = await Promise.all([
        fetchBalances(data.address).catch(() => null),
        data.part === "balances" ? Promise.resolve([]) : fetchPnlTokens(data.address).catch(() => []),
        data.part === "balances" ? Promise.resolve([]) : fetchTrades(data.address).catch(() => []),
        loadRwa(),
        data.fresh
          ? (async () => {
              const slot = data.signature ? await signatureContextSlot(data.signature) : undefined;
              return finalizedBalances(data.address, slot);
            })()
          : Promise.resolve(null as ChainBalances | null),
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

      const priced = chain ? overlayChain(balances, chain) : balances;
      const candidates = priced
        .filter((row) => row.valueUsd >= 0.5 || (row.rawAmount != null && row.rawAmount !== "0"))
        .sort((a, b) => b.valueUsd - a.valueUsd)
        .slice(0, 12);

      if (candidates.length === 0) {
        return {
          live: false,
          holdings: [],
          flight,
          rwa: rwa.tape,
          rwaLive: rwa.live,
          reason: "CoinGecko returned no token balances for this wallet.",
        };
      }

      const markets = await fetchMarkets(candidates.map((row) => row.address)).catch(() => [] as CgMarket[]);
      const byMint = new Map(markets.map((market) => [market.address, market]));
      const holdings = (
        await Promise.all(candidates.map((candidate) => enrich(candidate, byMint.get(candidate.address), citedAt)))
      ).filter((row): row is Holding => Boolean(row));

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
