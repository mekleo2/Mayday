import { BASE_EJECT_THRESHOLD } from "@/lib/seat/constants";
import type { FlightRecord, Holding, ScoredHolding, SignalBreakdown, Verdict } from "@/lib/seat/types";

function clamp(n: number) {
  return Math.max(0, Math.min(100, n));
}

export function scoreSignals(h: Holding): SignalBreakdown {
  const drop5 =
    h.liquidity5mAgo > 0 ? Math.max(0, (h.liquidity5mAgo - h.liquidityUsd) / h.liquidity5mAgo) : 0;
  const drop15 =
    h.liquidity15mAgo > 0 ? Math.max(0, (h.liquidity15mAgo - h.liquidityUsd) / h.liquidity15mAgo) : 0;
  const liquidityVelocity = clamp(Math.max(drop5, drop15 * 0.85) * 115);

  const ratio5 = h.sells5m / Math.max(1, h.buys5m);
  const ratio1h = h.sells1h / Math.max(1, h.buys1h);
  const inversion = ratio5 / Math.max(0.35, ratio1h);
  const buySellCollapse = clamp((inversion - 1) * 28 + Math.max(0, ratio5 - 1.4) * 18);

  const priceDown = Math.max(0, -h.priceChange5m);
  const volHeavy = h.volume5m > h.liquidityUsd * 0.12 ? 28 : 0;
  const volumePrice = clamp(priceDown * 1.35 + volHeavy);

  const ratio = h.fdv > 0 ? h.liquidityUsd / h.fdv : 1;
  const liqFdv = clamp(ratio >= 0.08 ? 8 : ((0.08 - ratio) / 0.08) * 100);

  const gtRisk = 100 - h.gtScore;
  const gtHolder = clamp(gtRisk * 0.62 + h.topHolderPct * 1.15 * 0.38);

  return { liquidityVelocity, buySellCollapse, volumePrice, liqFdv, gtHolder };
}

export function structuralScore(signals: SignalBreakdown) {
  return Math.round(
    signals.liquidityVelocity * 0.35 +
      signals.buySellCollapse * 0.25 +
      signals.volumePrice * 0.15 +
      signals.liqFdv * 0.15 +
      signals.gtHolder * 0.1,
  );
}

export function verdictFor(score: number, threshold: number): Verdict {
  if (score >= threshold) return "EJECT_NOW";
  if (score >= threshold - 22) return "WATCH";
  return "HOLD";
}

export function scoreHolding(h: Holding, threshold: number): ScoredHolding {
  const signals = scoreSignals(h);
  let score = structuralScore(signals);
  let verdict = verdictFor(score, threshold);
  if (h.liquidityUsd < 1000) {
    score = Math.max(score, 75);
    verdict = "EJECT_NOW";
  } else if (h.liquidityUsd < 10_000) {
    score = Math.max(score, 45);
    verdict = verdictFor(score, threshold);
    if (verdict === "HOLD") verdict = "WATCH";
  }
  return {
    ...h,
    signals,
    score,
    shouldAlert: verdict !== "HOLD",
    verdict,
  };
}

export function poolRiskLabel(h: { liquidityUsd: number; verdict: Verdict }) {
  if (h.liquidityUsd < 1000) return "Thin pool";
  if (h.verdict === "EJECT_NOW") return "High risk";
  if (h.liquidityUsd < 10_000 || h.verdict === "WATCH") return "Watch";
  return "Safe";
}

/** Archived pilot record used until a CoinGecko Analyst key can read the wallet. */
export function previewFlightRecord(): FlightRecord {
  const sensitivity = 0.79;
  return {
    roundTripRate: 0.68,
    loserHoldHours: 14.2,
    winnerHoldHours: 2.1,
    sensitivity,
    threshold: Math.round(BASE_EJECT_THRESHOLD * sensitivity),
    source: "CoinGecko /onchain/wallets/{address}/pnl?networks=solana + /trades",
    live: false,
  };
}

export type ActivityTrade = { kind: "buy" | "sell"; token: string; at: string };
export type ActivityPnl = {
  address: string;
  realizedPnlUsd: number;
  buyCount: number;
  sellCount: number;
};

function average(values: number[]) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Round-trip rate and hold times from live PnL + trades. High round-trip tightens 70 toward 55. */
export function flightFromActivity(trades: ActivityTrade[], pnlTokens: ActivityPnl[]): FlightRecord {
  const open = new Map<string, number[]>();
  const closed: { token: string; hours: number }[] = [];
  const seen = new Set<string>();
  const ordered = [...trades].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  for (const trade of ordered) {
    if (!trade.token) continue;
    seen.add(trade.token);
    const at = Date.parse(trade.at);
    if (!Number.isFinite(at)) continue;
    const lots = open.get(trade.token) ?? [];
    if (trade.kind === "buy") {
      lots.push(at);
    } else {
      const opened = lots.shift();
      if (opened !== undefined) {
        closed.push({ token: trade.token, hours: Math.max(0, (at - opened) / 3_600_000) });
      }
    }
    open.set(trade.token, lots);
  }

  const pnl = new Map(pnlTokens.map((token) => [token.address, token]));
  const winnerHours: number[] = [];
  const loserHours: number[] = [];
  for (const lot of closed) {
    const row = pnl.get(lot.token);
    if (!row) continue;
    (row.realizedPnlUsd >= 0 ? winnerHours : loserHours).push(lot.hours);
  }

  const roundTrips = new Set<string>();
  if (pnlTokens.length > 0) {
    for (const token of pnlTokens) {
      seen.add(token.address);
      if (token.buyCount > 0 && token.sellCount > 0) roundTrips.add(token.address);
    }
  } else {
    const buys = new Set(ordered.filter((trade) => trade.kind === "buy").map((trade) => trade.token));
    for (const trade of ordered) {
      if (trade.kind === "sell" && buys.has(trade.token)) roundTrips.add(trade.token);
    }
  }

  const roundTripRate = seen.size === 0 ? 0 : roundTrips.size / seen.size;
  const sensitivity = Math.min(1, Math.max(0.55, Number((1 - roundTripRate * 0.31).toFixed(2))));
  return {
    roundTripRate,
    loserHoldHours: Number(average(loserHours).toFixed(1)),
    winnerHoldHours: Number(average(winnerHours).toFixed(1)),
    sensitivity,
    threshold: Math.round(BASE_EJECT_THRESHOLD * sensitivity),
    source:
      "GET /onchain/wallets/{address}/pnl?networks=solana · GET /onchain/networks/solana/wallets/{address}/trades",
    live: true,
  };
}
