import { createServerFn } from "@tanstack/react-start";
import { limitCurrentRequest } from "@/lib/seat/rate-limit";
import {
  CG,
  CoinGeckoRateLimitError,
  fetchBalances,
  fetchMarkets,
  fetchOhlcvCloses,
  fetchOhlcvClosesStrict,
  fetchPnlTokens,
  fetchPools,
  fetchPoolsStrict,
  fetchTokenBases,
  fetchTokenInfo,
  fetchTokenInfoStrict,
  fetchTrades,
  type CgBalance,
  type CgMarket,
  type CgTokenBase,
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

function rowFromChain(
  mint: string,
  raw: string,
  ui: number,
  base: CgTokenBase | undefined,
  citedAt: string,
): Holding {
  const meta = knownMeta(mint);
  const symbol = (base?.symbol || meta?.symbol || mint.slice(0, 4)).replace(/^\$/, "");
  const name = base?.name || meta?.name || "Unknown token";
  const price = base?.priceUsd || (mint === LANDING_PADS.USDC.mint ? 1 : 0);
  const usd = price > 0 ? ui * price : 0;
  const liquidity = Math.round(base?.reserveUsd ?? 0);
  return {
    id: mint,
    symbol,
    name,
    mint,
    pool: base?.poolAddress ?? "",
    narrative: narrativeOf(symbol, name),
    usdValue: Math.round(usd * 10000) / 10000,
    liquidityUsd: liquidity,
    liquidity5mAgo: liquidity,
    liquidity15mAgo: liquidity,
    buys5m: 0,
    sells5m: 0,
    buys1h: 0,
    sells1h: 0,
    priceChange5m: 0,
    volume5m: 0,
    fdv: Math.round(base?.fdvUsd ?? 0),
    gtScore: 0,
    topHolderPct: 0,
    spark: [price || 1, price || 1],
    citedAt,
    rawAmount: raw,
    priceUsd: price > 0 ? price : undefined,
    uiAmount: ui,
    enriched: false,
  };
}

async function holdingsFromChain(chain: ChainBalances, citedAt: string): Promise<Holding[]> {
  const mints: string[] = [];
  const sol = chain.solLamports && chain.solLamports !== "0" ? chain.solLamports : null;
  if (sol) mints.push(NATIVE_SOL);
  for (const token of chain.tokens) {
    if (token.raw !== "0") mints.push(token.mint);
  }
  const bases = await fetchTokenBases(mints);
  const byMint = new Map(bases.map((row) => [row.address, row]));
  const holdings: Holding[] = [];
  if (sol) holdings.push(rowFromChain(NATIVE_SOL, sol, Number(sol) / 1e9, byMint.get(NATIVE_SOL), citedAt));
  for (const token of chain.tokens) {
    if (token.raw === "0") continue;
    holdings.push(rowFromChain(token.mint, token.raw, token.ui, byMint.get(token.mint), citedAt));
  }
  return holdings;
}

async function holdingsFromCg(balances: CgBalance[], citedAt: string): Promise<Holding[]> {
  const kept = balances.filter(
    (row) => row.valueUsd > 0 || (row.rawAmount != null && row.rawAmount !== "0") || row.tokenType === "native",
  );
  const bases = await fetchTokenBases(kept.map((row) => row.address));
  const byMint = new Map(bases.map((row) => [row.address, row]));
  return kept.map((row) => {
    const base = byMint.get(row.address);
    const meta = knownMeta(row.address);
    const symbol = (base?.symbol || row.symbol || meta?.symbol || row.address.slice(0, 4)).replace(/^\$/, "");
    const name = base?.name || row.name || meta?.name || "Unknown token";
    const price = base?.priceUsd || row.priceUsd || (row.address === LANDING_PADS.USDC.mint ? 1 : 0);
    const ui = price > 0 && row.priceUsd > 0 ? row.valueUsd / row.priceUsd : 0;
    const usd = price > 0 && ui > 0 ? ui * price : row.valueUsd;
    const liquidity = Math.round(base?.reserveUsd || row.reserveUsd || 0);
    return {
      id: row.address,
      symbol,
      name,
      mint: row.address,
      pool: base?.poolAddress ?? "",
      narrative: narrativeOf(symbol, name),
      usdValue: Math.round(usd * 10000) / 10000,
      liquidityUsd: liquidity,
      liquidity5mAgo: liquidity,
      liquidity15mAgo: liquidity,
      buys5m: 0,
      sells5m: 0,
      buys1h: 0,
      sells1h: 0,
      priceChange5m: 0,
      volume5m: 0,
      fdv: Math.round(base?.fdvUsd ?? 0),
      gtScore: 0,
      topHolderPct: 0,
      spark: [price || 1, price || 1],
      citedAt,
      rawAmount: row.rawAmount ?? undefined,
      priceUsd: price > 0 ? price : undefined,
      uiAmount: ui > 0 ? ui : undefined,
      enriched: false,
    };
  });
}

async function scanBalances(address: string, signature: string): Promise<WalletScan> {
  const citedAt = new Date().toISOString();
  try {
    const [rwa, chain] = await Promise.all([
      loadRwa(),
      (async () => {
        const slot = signature ? await signatureContextSlot(signature) : undefined;
        return finalizedBalances(address, slot);
      })(),
    ]);
    const holdings = chain ? await holdingsFromChain(chain, citedAt) : await holdingsFromCg(await fetchBalances(address), citedAt);
    holdings.sort((a, b) => b.usdValue - a.usdValue);
    if (holdings.length === 0) {
      return {
        live: false,
        holdings: [],
        flight: previewFlightRecord(),
        rwa: rwa.tape,
        rwaLive: rwa.live,
        reason: "No token balances for this wallet.",
      };
    }
    return {
      live: true,
      holdings,
      flight: previewFlightRecord(),
      rwa: rwa.tape,
      rwaLive: rwa.live,
      reason: `Live CoinGecko · ${holdings.length} SPL · ${CG.multi("{addresses}")}?include=top_pools`,
    };
  } catch {
    return archived("CoinGecko request failed. Archived demo tape.");
  }
}

export type EnrichInput = {
  mint: string;
  symbol: string;
  name: string;
  usdValue: number;
  rawAmount: string;
  priceUsd: number;
  liquidityUsd: number;
  pool: string;
  fdv: number;
  uiAmount: number;
};

export type EnrichResult = { ok: true; holding: Holding } | { ok: false; rateLimited: true; mint: string };

async function enrichLive(input: EnrichInput): Promise<Holding> {
  const pools = await fetchPoolsStrict(input.mint);
  const pool = pools[0];
  const poolId = pool?.address || input.pool || "";
  const [closes, info] = await Promise.all([
    poolId ? fetchOhlcvClosesStrict(poolId, input.mint) : Promise.resolve([] as number[]),
    fetchTokenInfoStrict(input.mint),
  ]);
  const liquidity = Math.round(pool?.reserveUsd || input.liquidityUsd || input.usdValue || 0);
  const price = input.priceUsd > 0 ? input.priceUsd : 0;
  return {
    id: input.mint,
    symbol: input.symbol.replace(/^\$/, "") || input.mint.slice(0, 4),
    name: input.name || input.symbol || "Unknown token",
    mint: input.mint,
    pool: poolId,
    narrative: narrativeOf(input.symbol, input.name),
    usdValue: input.usdValue,
    liquidityUsd: liquidity,
    liquidity5mAgo: liquidity,
    liquidity15mAgo: liquidity,
    buys5m: pool?.buys5m ?? 0,
    sells5m: pool?.sells5m ?? 0,
    buys1h: pool?.buys1h ?? 0,
    sells1h: pool?.sells1h ?? 0,
    priceChange5m: pool?.priceChangeM5 ?? 0,
    volume5m: Math.round(pool?.volumeM5 ?? 0),
    fdv: Math.round(input.fdv || 0),
    gtScore: info.gtScore ?? 70,
    topHolderPct: info.top10Pct ?? 0,
    spark: sparkFrom(closes, price),
    citedAt: new Date().toISOString(),
    rawAmount: input.rawAmount || undefined,
    priceUsd: price > 0 ? price : undefined,
    uiAmount: input.uiAmount > 0 ? input.uiAmount : undefined,
    enriched: true,
  };
}

export const enrichHolding = createServerFn({ method: "POST" })
  .validator((input: unknown): EnrichInput => {
    const raw = (input ?? {}) as Partial<EnrichInput>;
    const mint = String(raw.mint ?? "").trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new Error("Invalid mint");
    const clip = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
    const rawAmount = clip(raw.rawAmount, 80);
    return {
      mint,
      symbol: clip(raw.symbol, 32) || mint.slice(0, 4),
      name: clip(raw.name, 80) || "Unknown token",
      usdValue: Number(raw.usdValue ?? 0) || 0,
      rawAmount: /^\d+$/.test(rawAmount) ? rawAmount : "",
      priceUsd: Number(raw.priceUsd ?? 0) || 0,
      liquidityUsd: Number(raw.liquidityUsd ?? 0) || 0,
      pool: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clip(raw.pool, 64)) ? clip(raw.pool, 64) : "",
      fdv: Number(raw.fdv ?? 0) || 0,
      uiAmount: Number(raw.uiAmount ?? 0) || 0,
    };
  })
  .handler(async ({ data }): Promise<EnrichResult> => {
    if (!process.env.COINGECKO_API_KEY?.trim()) return { ok: true, holding: fallbackHolding(data) };
    try {
      return { ok: true, holding: await enrichLive(data) };
    } catch (err) {
      if (err instanceof CoinGeckoRateLimitError) return { ok: false, rateLimited: true, mint: data.mint };
      throw err;
    }
  });

function fallbackHolding(input: EnrichInput): Holding {
  const liquidity = Math.round(input.liquidityUsd || 0);
  return {
    id: input.mint,
    symbol: input.symbol,
    name: input.name,
    mint: input.mint,
    pool: input.pool,
    narrative: narrativeOf(input.symbol, input.name),
    usdValue: input.usdValue,
    liquidityUsd: liquidity,
    liquidity5mAgo: liquidity,
    liquidity15mAgo: liquidity,
    buys5m: 0,
    sells5m: 0,
    buys1h: 0,
    sells1h: 0,
    priceChange5m: 0,
    volume5m: 0,
    fdv: Math.round(input.fdv || 0),
    gtScore: 70,
    topHolderPct: 0,
    spark: [input.priceUsd || 1, input.priceUsd || 1],
    citedAt: new Date().toISOString(),
    rawAmount: input.rawAmount || undefined,
    priceUsd: input.priceUsd > 0 ? input.priceUsd : undefined,
    uiAmount: input.uiAmount > 0 ? input.uiAmount : undefined,
    enriched: true,
  };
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
    await limitCurrentRequest(data.part === "full" ? "scan-full" : "scan-light", data.part === "full" ? 8 : 60, 60_000);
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

    if (data.part === "balances") return scanBalances(data.address, data.signature);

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
