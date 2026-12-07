import { ENDPOINTS } from "@/lib/seat/constants";
import { suggestPad } from "@/lib/seat/parachute";
import type { Citation, ScoredHolding, TriageResult } from "@/lib/seat/types";

export type TriageRequest = {
  symbol: string;
  name: string;
  narrative: ScoredHolding["narrative"];
  score: number;
  threshold: number;
  usdValue: number;
  liquidityUsd: number;
  liquidity5mAgo: number;
  buys5m: number;
  sells5m: number;
  priceChange5m: number;
  fdv: number;
  gtScore: number;
  topHolderPct: number;
  pool: string;
  mint: string;
  verdictHint: ScoredHolding["verdict"];
  citedAt: string;
  wallet: string;
  usdcSafe: boolean;
};

export function citationsFor(h: TriageRequest): Citation[] {
  const drop =
    h.liquidity5mAgo > 0 ? Math.round((1 - h.liquidityUsd / h.liquidity5mAgo) * 100) : 0;
  const at = h.citedAt;
  return [
    {
      metric: "Pool liquidity 5m delta",
      value: `${drop}% · $${Math.round(h.liquidityUsd).toLocaleString()} now`,
      sourceEndpoint: ENDPOINTS.ohlcv,
      timestamp: at,
    },
    {
      metric: "Buy / sell tx 5m",
      value: `${h.buys5m} buys · ${h.sells5m} sells`,
      sourceEndpoint: ENDPOINTS.pools,
      timestamp: at,
    },
    {
      metric: "Liquidity / FDV",
      value: `${((h.liquidityUsd / Math.max(1, h.fdv)) * 100).toFixed(2)}%`,
      sourceEndpoint: ENDPOINTS.pools,
      timestamp: at,
    },
    {
      metric: "GT security + top holder",
      value: `GT ${h.gtScore} · top ${h.topHolderPct}%`,
      sourceEndpoint: ENDPOINTS.gt,
      timestamp: at,
    },
  ];
}

export function deterministicTriage(req: TriageRequest): TriageResult {
  const landingPad = suggestPad(req.narrative, req.priceChange5m);
  const rationale =
    req.verdictHint === "EJECT_NOW"
      ? `${req.symbol} scored ${req.score} against a ${req.threshold} tripwire. Liquidity left the pool while sells overwhelmed buys. Smart Parachute maps this tape to ${landingPad}.`
      : req.verdictHint === "WATCH"
        ? `${req.symbol} is distributing at ${req.score}, still under the ${req.threshold} eject line. Keep the cover closed.`
        : `${req.symbol} is inside tolerance at ${req.score}. No ejection.`;
  return {
    verdict: req.verdictHint,
    landingPad,
    rationale,
    citations: citationsFor(req),
    groundedBy: "deterministic",
  };
}

export function toRequest(h: ScoredHolding, threshold: number): TriageRequest {
  return {
    symbol: h.symbol,
    name: h.name,
    narrative: h.narrative,
    score: h.score,
    threshold,
    usdValue: h.usdValue,
    liquidityUsd: h.liquidityUsd,
    liquidity5mAgo: h.liquidity5mAgo,
    buys5m: h.buys5m,
    sells5m: h.sells5m,
    priceChange5m: h.priceChange5m,
    fdv: h.fdv,
    gtScore: h.gtScore,
    topHolderPct: h.topHolderPct,
    pool: h.pool,
    mint: h.mint,
    verdictHint: h.verdict,
    citedAt: h.citedAt,
    wallet: "",
    usdcSafe: false,
  };
}
