import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import { delegationBlockReason } from "@/lib/seat/delegate-policy";
import { poolRiskLabel, scoreHolding } from "@/lib/seat/risk-engine";
import { drawdownBandPct } from "@/lib/seat/tape";
import { finalizedBalances } from "@/lib/seat/token-balance";
import { scanWallet } from "@/lib/seat/wallet.functions";
import { listWalletGuards, type GuardRecord } from "@/lib/mcp/guards";

const NATIVE_SOL = "So11111111111111111111111111111111111111112";
const SYSTEM_SOL = "11111111111111111111111111111111";

function isNativeSol(mint: string) {
  return mint === NATIVE_SOL || mint === SYSTEM_SOL;
}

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

export function usd2(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function uiFromRaw(raw: string, decimals: number) {
  if (!/^\d+$/.test(raw)) return 0;
  const places = Number.isFinite(decimals) ? Math.max(0, Math.min(18, Math.trunc(decimals))) : 0;
  return Number(raw) / 10 ** places;
}

export async function walletOverview(wallet: string) {
  const [scan, guards, chain] = await Promise.all([
    scanWallet({ data: { address: wallet, fresh: true, part: "full" } }),
    listWalletGuards(wallet),
    finalizedBalances(wallet),
  ]);
  const guardByMint = new Map(guards.map((guard) => [guard.mint, guard]));
  const chainByMint = new Map((chain?.tokens ?? []).map((token) => [token.mint, token]));
  const threshold = scan.flight?.threshold ?? 55;
  const tokens: OverviewToken[] = (scan.holdings ?? []).map((holding) => {
    const scored = scoreHolding(holding, threshold);
    const guard = guardByMint.get(holding.mint) ?? null;
    const blocked = delegationBlockReason(holding.mint);
    const onChain = chainByMint.get(holding.mint);
    let raw = "0";
    let uiAmount = 0;
    if (isNativeSol(holding.mint)) {
      const lamports =
        chain?.solLamports && /^\d+$/.test(chain.solLamports)
          ? chain.solLamports
          : holding.rawAmount && /^\d+$/.test(holding.rawAmount)
            ? holding.rawAmount
            : null;
      if (lamports) {
        raw = lamports;
        uiAmount = Number(lamports) / 1e9;
      }
    } else if (onChain) {
      raw = onChain.raw;
      uiAmount = uiFromRaw(onChain.raw, onChain.decimals);
    } else if (holding.rawAmount && /^\d+$/.test(holding.rawAmount) && holding.rawAmount !== "0") {
      raw = holding.rawAmount;
      uiAmount = holding.mint === LANDING_PADS.USDC.mint ? uiFromRaw(raw, 6) : 0;
    }
    const price =
      holding.mint === LANDING_PADS.USDC.mint
        ? holding.priceUsd && holding.priceUsd > 0
          ? holding.priceUsd
          : 1
        : holding.priceUsd;
    const valueUsd = price && price > 0 && uiAmount > 0 ? usd2(uiAmount * price) : raw === "0" ? 0 : usd2(holding.usdValue);
    return {
      mint: holding.mint,
      symbol: holding.symbol,
      name: holding.name,
      uiAmount,
      rawAmount: raw,
      valueUsd,
      liquidityUsd: holding.liquidityUsd,
      riskScore: scored.score,
      statusBadge: poolRiskLabel(scored),
      eligibleForAutoProtect: !blocked && uiAmount > 0 && valueUsd >= 0.5 && holding.liquidityUsd >= 1000,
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
    totalValueUsd: usd2(tokens.reduce((sum, token) => sum + token.valueUsd, 0)),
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
    if (token.uiAmount <= 0 || token.valueUsd < 0.5) return false;
    if (token.liquidityUsd < 1000) return false;
    const guard = guards.find((row) => row.mint === token.mint);
    if (guard?.status === "ARMED" && guard.destination === destination) return false;
    return token.eligibleForAutoProtect;
  });
  if (chosen.length === 0) return { error: "No eligible tokens to arm." };
  return { tokens: chosen.slice(0, 8) };
}
