import { getSql } from "@/lib/db";

export type GuardRecord = {
  mint: string;
  symbol: string;
  status: string;
  destination: string;
  drawdownBandPct: number | null;
  highExitUsd: number | null;
  triggerReason: string | null;
  drillNonce: string;
  userInputAta: string;
  tokenProgramId: string;
  approvedRawAmount: string;
  decimals: number;
  threshold: number;
};

function num(value: unknown) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

export async function listWalletGuards(wallet: string): Promise<GuardRecord[]> {
  try {
    const sql = await getSql();
    const rows = await sql<Record<string, unknown>>`
      select mint, symbol, status, parachute_pad, drawdown_band_pct, high_exit_usd, trigger_reason,
             drill_nonce, user_input_ata, token_program_id, approved_raw_amount, decimals, threshold
      from autopilot_guards
      where wallet_address = ${wallet}
    `;
    return rows.map((row) => ({
      mint: String(row.mint ?? ""),
      symbol: String(row.symbol ?? ""),
      status: String(row.status ?? ""),
      destination: String(row.parachute_pad ?? "USDC"),
      drawdownBandPct: num(row.drawdown_band_pct),
      highExitUsd: num(row.high_exit_usd),
      triggerReason: row.trigger_reason == null ? null : String(row.trigger_reason),
      drillNonce: String(row.drill_nonce ?? ""),
      userInputAta: String(row.user_input_ata ?? ""),
      tokenProgramId: String(row.token_program_id ?? ""),
      approvedRawAmount: String(row.approved_raw_amount ?? "0"),
      decimals: Number(row.decimals ?? 0),
      threshold: Number(row.threshold ?? 55),
    }));
  } catch {
    return [];
  }
}

export function guardId(wallet: string, mint: string) {
  const part = (value: string) => value.replace(/[^A-Za-z0-9]/g, "").slice(0, 10);
  return `ap-${part(wallet)}-${part(mint)}`;
}
