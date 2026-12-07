import type { Pad } from "@/lib/seat/constants";
import type { Receipt, Verdict } from "@/lib/seat/types";

export type AutoPilotStatus = "ARMED" | "EXECUTING" | "EXECUTED" | "DISARMED" | "POOL_GONE" | "RETRY_EXHAUSTED";

export type AutoPilotView = {
  id: string;
  walletAddress: string;
  mint: string;
  symbol: string;
  decimals: number;
  tokenProgramId: string;
  userInputAta: string;
  approvedRawAmount: string;
  parachutePad: Pad;
  status: AutoPilotStatus;
  armedAt: string;
  signature: string | null;
  solscan: string | null;
  demo: boolean;
  note: string | null;
  drawdownBandPct: number | null;
  triggerReason: string | null;
};

export type AutoPilotBoard = {
  guard: AutoPilotView | null;
  executorPublicKey: string | null;
  broadcastReady: boolean;
  pubkeyMismatch: boolean;
};

export type AutoPilotTrigger = {
  ok: boolean;
  action: "held" | "executed" | "simulated" | "error";
  verdict: Verdict | null;
  score: number | null;
  error: string | null;
  receipt: Receipt | null;
  guard: AutoPilotView | null;
};
