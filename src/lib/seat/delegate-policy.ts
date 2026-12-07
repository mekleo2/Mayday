import { BASE58_RE, LANDING_PADS, type Pad } from "@/lib/seat/constants";

export const TOKEN_PROGRAM_ID_STR = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID_STR = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const NATIVE_SOL = "So11111111111111111111111111111111111111112";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

export function outputTokenProgramId(pad: Pad) {
  return pad === "USDC" ? TOKEN_PROGRAM_ID_STR : TOKEN_2022_PROGRAM_ID_STR;
}

/** SOL, USDC, and xStocks are never delegable. Memecoins only. */
export function delegationBlockReason(mint: string): string | null {
  if (!BASE58_RE.test(mint)) return "That mint is not a Solana address.";
  if (mint === NATIVE_SOL || mint === SYSTEM_PROGRAM) return "Auto-Pilot never delegates SOL.";
  if (mint === LANDING_PADS.USDC.mint) return "Auto-Pilot never delegates USDC.";
  if (
    mint === LANDING_PADS.GLDx.mint ||
    mint === LANDING_PADS.SPYx.mint ||
    mint === LANDING_PADS.NVDAx.mint
  ) {
    return "Auto-Pilot never delegates xStocks.";
  }
  return null;
}
