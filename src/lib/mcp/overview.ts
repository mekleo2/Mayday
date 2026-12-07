import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import { delegationBlockReason } from "@/lib/seat/delegate-policy";
import { poolRiskLabel, scoreHolding } from "@/lib/seat/risk-engine";
import { drawdownBandPct } from "@/lib/seat/tape";
import { scanWallet } from "@/lib/seat/wallet.functions";
import { listWalletGuards, type GuardRecord } from "@/lib/mcp/guards";

export type OverviewToken = {
  mint: string;
  symbol: string;
  name: string;
  uiAmount: number;
  rawAmount: string;
  valueUsd: number;
  liquidityUsd: number;
  riskScore: number;
  statusBadge: string;
  eligibleForAutoProtect: boolean;
  drawdownBandPct: number;
  guard: {
    status: string;
    destination: string;
    drawdownBandPct: number | null;
    highExitUsd: number | null;
    triggerReason: string | null;
  } | null;
};

function uiAmount(raw: string | undefined, price: number | undefined, usd: number) {
  if (price && price > 0 && usd > 0) return usd / price;
  return usd;
}

export async function walletOverview(wallet: string) {
  const [scan, guards] = await Promise.all([
    scanWallet({ data: { address: wallet, fresh: true, part: "full" } }),
    listWalletGuards(wallet),
  ]);
  const guardByMint = new Map(guards.map((guard) => [guard.mint, guard]));
  const threshold = scan.flight?.threshold ?? 55;
  const tokens: OverviewToken[] = (scan.holdings ?? []).map((holding) => {
    const scored = scoreHolding(holding, threshold);
    const guard = guardByMint.get(holding.mint) ?? null;
    const blocked = delegationBlockReason(holding.mint);
    const raw = holding.rawAmount && holding.rawAmount !== "0" ? holding.rawAmount : "0";
    return {
      mint: holding.mint,
      symbol: holding.symbol,
      name: holding.name,
      uiAmount: uiAmount(raw, holding.priceUsd, holding.usdValue),
      rawAmount: raw,
      valueUsd: holding.usdValue,
      liquidityUsd: holding.liquidityUsd,
      riskScore: scored.score,
      statusBadge: poolRiskLabel(scored),
      eligibleForAutoProtect: !blocked && raw !== "0" && holding.liquidityUsd >= 1000,
      drawdownBandPct: drawdownBandPct(threshold, holding.liquidityUsd, holding.topHolderPct),
      guard: guard
        ? {
            status: guard.status,
            destination: guard.destination,
            drawdownBandPct: guard.drawdownBandPct,
            highExitUsd: guard.highExitUsd,
            triggerReason: guard.triggerReason,
          }
        : null,
    };
  });
  const armedCount = tokens.filter((token) => token.guard?.status === "ARMED" || token.guard?.status === "EXECUTING").length;
  return {
    wallet,
    live: scan.live,
    reason: scan.reason,
    totalValueUsd: tokens.reduce((sum, token) => sum + token.valueUsd, 0),
    riskProfile: {
      threshold,
      defaultDrawdownBandPct: drawdownBandPct(threshold, null, null),
    },
    armedCount,
    tokens,
    guards,
  };
}

export function padMint(destination: Pad) {
  return LANDING_PADS[destination].mint;
}

export function publicExecutor() {
  const key = process.env.VITE_EXECUTOR_PUBLIC_KEY?.trim() ?? "";
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key) ? key : null;
}

export function selectArmTargets(
  tokens: OverviewToken[],
  guards: GuardRecord[],
  mode: "single" | "selected" | "all",
  mints: string[] | undefined,
  destination: string,
) {
  const listed = new Set(mints ?? []);
  if (mode === "single" && listed.size !== 1) return { error: "single mode requires exactly one mint." };
  if (mode === "selected" && listed.size < 1) return { error: "selected mode requires at least one mint." };
  const pool = mode === "all" ? tokens.filter((token) => token.eligibleForAutoProtect || listed.has(token.mint)) : tokens.filter((token) => listed.has(token.mint));
  const chosen = pool.filter((token) => {
    if (listed.has(token.mint)) return true;
    if (token.liquidityUsd < 1000) return false;
    const guard = guards.find((row) => row.mint === token.mint);
    if (guard?.status === "ARMED" && guard.destination === destination) return false;
    return token.eligibleForAutoProtect;
  });
  if (chosen.length === 0) return { error: "No eligible tokens to arm." };
  return { tokens: chosen.slice(0, 8) };
}
