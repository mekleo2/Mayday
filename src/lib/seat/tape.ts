import type { ExitQuote } from "@/lib/seat/jupiter";

export type TapeReason =
  | "TRAILING_STOP"
  | "LIQUIDITY_CLIFF"
  | "FAST_DUMP"
  | "SCORE_BLEED"
  | "POOL_GONE"
  | "RETRY_EXHAUSTED"
  | "DRILL_3AM";

export type TapeFields = {
  poolAddress: string | null;
  armExitUsd: number | null;
  highExitUsd: number | null;
  pendingHighExitUsd: number | null;
  prevExitUsd: number | null;
  armLiquidityUsd: number | null;
  prevLiquidityUsd: number | null;
  drawdownBandPct: number | null;
  dipBreachedAt: string | null;
  badQuoteStreak: number;
  retryCount: number;
  triggerReason: TapeReason | null;
};

export function emptyTape(): TapeFields {
  return {
    poolAddress: null,
    armExitUsd: null,
    highExitUsd: null,
    pendingHighExitUsd: null,
    prevExitUsd: null,
    armLiquidityUsd: null,
    prevLiquidityUsd: null,
    drawdownBandPct: null,
    dipBreachedAt: null,
    badQuoteStreak: 0,
    retryCount: 0,
    triggerReason: null,
  };
}

/** Wallet line 70 → 35%, 60 → 30%, 39 → 18%. Thin pools and large holders tighten it. */
export function drawdownBandPct(threshold: number, liquidityUsd: number | null, topHolderPct: number | null) {
  let band: number;
  if (threshold >= 70) band = 35;
  else if (threshold <= 39) band = 18;
  else band = 18 + ((threshold - 39) / (70 - 39)) * (35 - 18);
  band = Math.min(38, Math.max(15, band));
  const thin = liquidityUsd != null && liquidityUsd < 100_000;
  const concentrated = topHolderPct != null && topHolderPct > 30;
  if (thin || concentrated) band = Math.max(12, band - (thin && concentrated ? 8 : 5));
  return Math.round(band * 10) / 10;
}

export function triggerLabel(reason: string | null, band: number | null) {
  const pct = Math.round(band ?? 0);
  switch (reason) {
    case "TRAILING_STOP":
      return `Triggered by: Trailing stop (-${pct}% from peak)`;
    case "LIQUIDITY_CLIFF":
      return "Triggered by: Liquidity cliff";
    case "FAST_DUMP":
      return "Triggered by: Fast dump";
    case "SCORE_BLEED":
      return "Triggered by: Risk score crossed your line";
    case "POOL_GONE":
      return "Pool liquidity is gone — tokens kept safely in your wallet";
    case "RETRY_EXHAUSTED":
      return "Rescue tried 3 times and stopped. Tokens stayed in your wallet.";
    case "DRILL_3AM":
      return "3AM test. Nothing was broadcast.";
    default:
      return null;
  }
}

function deadQuote(quote: ExitQuote, armExit: number, liquidity: number | null) {
  if (quote.status === "no_route") return true;
  if (quote.status !== "ok") return false;
  const collapsed = liquidity != null && liquidity < 1_000;
  const tiny = quote.exitUsd < 0.05 || (armExit > 0 && quote.exitUsd < armExit * 0.02);
  return tiny && collapsed;
}

export function decideTape(
  state: TapeFields,
  obs: { quote: ExitQuote; liquidityUsd: number | null; scoreBreach: boolean; now: string },
): { next: TapeFields; fire: TapeReason | null; skip: boolean } {
  if (obs.quote.status === "transient_error") return { next: state, fire: null, skip: true };

  const next: TapeFields = { ...state };
  const arm = state.armExitUsd ?? 0;
  const liq = obs.liquidityUsd;

  if (obs.quote.status === "no_route" || deadQuote(obs.quote, arm, liq)) {
    next.badQuoteStreak = state.badQuoteStreak + 1;
    if (obs.quote.status === "ok") {
      next.prevExitUsd = obs.quote.exitUsd;
      if (liq != null) next.prevLiquidityUsd = liq;
    }
    if (next.badQuoteStreak >= 2) {
      next.triggerReason = "POOL_GONE";
      return { next, fire: "POOL_GONE", skip: false };
    }
    return { next, fire: null, skip: false };
  }

  const exit = obs.quote.exitUsd;
  next.badQuoteStreak = 0;
  if (state.armExitUsd == null || state.armExitUsd <= 0) {
    next.armExitUsd = exit;
    next.highExitUsd = exit;
    next.prevExitUsd = exit;
    next.pendingHighExitUsd = null;
    if (liq != null && state.armLiquidityUsd == null) {
      next.armLiquidityUsd = liq;
      next.prevLiquidityUsd = liq;
    }
    return { next, fire: null, skip: false };
  }

  const high = state.highExitUsd != null && state.highExitUsd > 0 ? state.highExitUsd : arm;
  const prevExit = state.prevExitUsd;
  const prevLiq = state.prevLiquidityUsd;
  if (exit > high) {
    const liquidityOk = liq == null || prevLiq == null || prevLiq <= 0 || liq >= prevLiq * 0.9;
    if (exit <= high * 2 || liquidityOk) {
      next.highExitUsd = exit;
      next.pendingHighExitUsd = null;
    } else if (state.pendingHighExitUsd != null && state.pendingHighExitUsd > high) {
      next.highExitUsd = exit;
      next.pendingHighExitUsd = null;
    } else {
      next.pendingHighExitUsd = exit;
    }
  } else if (state.pendingHighExitUsd != null) {
    next.pendingHighExitUsd = null;
  }

  const peak = next.highExitUsd != null && next.highExitUsd > 0 ? next.highExitUsd : high;
  let fire: TapeReason | null = null;
  if (peak > 0 && exit <= peak * (1 - 0.45)) fire = "FAST_DUMP";
  else if (prevExit != null && prevExit > 0) {
    const drop = (prevExit - exit) / prevExit;
    const liqDrop = liq != null && prevLiq != null && prevLiq > 0 ? (prevLiq - liq) / prevLiq : 0;
    if (drop >= 0.35 || (drop >= 0.25 && liqDrop >= 0.1)) fire = "FAST_DUMP";
  }
  if (!fire && liq != null) {
    const fromArm =
      state.armLiquidityUsd != null && state.armLiquidityUsd > 0 && (state.armLiquidityUsd - liq) / state.armLiquidityUsd >= 0.35;
    const fromPrev = prevLiq != null && prevLiq > 0 && (prevLiq - liq) / prevLiq >= 0.25;
    if (fromArm || fromPrev) fire = "LIQUIDITY_CLIFF";
  }
  const band = (state.drawdownBandPct ?? 30) / 100;
  const drawdown = peak > 0 ? (peak - exit) / peak : 0;
  if (!fire && drawdown >= band && drawdown < 0.45) {
    if (state.dipBreachedAt) fire = "TRAILING_STOP";
    else next.dipBreachedAt = obs.now;
  } else if (!fire) {
    next.dipBreachedAt = null;
  }
  if (!fire && obs.scoreBreach) fire = "SCORE_BLEED";
  next.prevExitUsd = exit;
  if (liq != null) next.prevLiquidityUsd = liq;
  if (fire) next.triggerReason = fire;
  return { next, fire, skip: false };
}
