import type { Pad } from "@/lib/seat/constants";

export type Narrative = "ai" | "meme" | "macro" | "major";
export type Verdict = "HOLD" | "WATCH" | "EJECT_NOW";

export type Holding = {
  id: string;
  symbol: string;
  name: string;
  mint: string;
  pool: string;
  narrative: Narrative;
  usdValue: number;
  liquidityUsd: number;
  liquidity5mAgo: number;
  liquidity15mAgo: number;
  buys5m: number;
  sells5m: number;
  buys1h: number;
  sells1h: number;
  priceChange5m: number;
  volume5m: number;
  fdv: number;
  gtScore: number;
  topHolderPct: number;
  spark: number[];
  /** CoinGecko sample time for every citation on this row. */
  citedAt: string;
  /** Raw base units when a live scan could read them. */
  rawAmount?: string;
  priceUsd?: number;
  /** UI amount from the RPC balance. Absent on the archived demo tape. */
  uiAmount?: number;
  /** False until the 5-signal enrich finishes. Missing means the row is already complete. */
  enriched?: boolean;
};

export type SignalBreakdown = {
  liquidityVelocity: number;
  buySellCollapse: number;
  volumePrice: number;
  liqFdv: number;
  gtHolder: number;
};

export type ScoredHolding = Holding & {
  score: number;
  signals: SignalBreakdown;
  shouldAlert: boolean;
  verdict: Verdict;
};

export type Citation = {
  metric: string;
  value: string;
  sourceEndpoint: string;
  timestamp: string;
};

export type TriageResult = {
  verdict: Verdict;
  landingPad: Pad;
  rationale: string;
  citations: Citation[];
  groundedBy: "grok" | "deterministic";
};

export type FlightRecord = {
  roundTripRate: number;
  loserHoldHours: number;
  winnerHoldHours: number;
  sensitivity: number;
  threshold: number;
  source: string;
  live: boolean;
};

export type Receipt = {
  id: string;
  symbol: string;
  mint: string;
  exitUsd: number;
  heldCounterfactualUsd: number;
  savedUsd: number;
  savedPct: number;
  pad: Pad;
  padMint: string;
  score: number;
  signature: string;
  at: string;
  demo: boolean;
  note: string;
  inputPriceUsd: number | null;
  padPriceUsd: number | null;
  liveHeldUsd: number | null;
  liveLandedUsd: number | null;
  liveSavedUsd: number | null;
  solscan: string | null;
};

export type EjectTier = {
  bps: number;
  status: "rejected" | "landed";
  note: string;
};

export type EjectPlan = {
  demo: boolean;
  pad: Pad;
  outputMint: string;
  tiers: EjectTier[];
  signature: string | null;
  transaction: string | null;
  requestId: string | null;
  inAmount: string | null;
  outAmount: string | null;
  router: string | null;
  feeBps: number | null;
  slippageBps: number | null;
  inputPriceUsd: number | null;
  outputPriceUsd: number | null;
  error: string | null;
};

export type ExecuteResult = {
  demo: boolean;
  status: "Success" | "Failed";
  signature: string | null;
  solscan: string | null;
  error: string | null;
};
