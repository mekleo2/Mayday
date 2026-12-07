import { createServerFn } from "@tanstack/react-start";
import { DEMO_WALLET, PADS, type Pad } from "@/lib/seat/constants";
import {
  armAutoPilotGuard,
  armAutoPilotGuards,
  disarmAutoPilotGuard,
  readAutoPilotBoard,
  triggerAutoPilotGuard,
} from "@/lib/seat/autopilot";
import type { AutoPilotBoard, AutoPilotTrigger } from "@/lib/seat/autopilot.types";

function text(value: unknown, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

export const readAutoPilot = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { walletAddress?: string; mint?: string };
    return { walletAddress: text(raw.walletAddress, 64), mint: text(raw.mint, 64) };
  })
  .handler(async ({ data }): Promise<AutoPilotBoard> => readAutoPilotBoard(data.walletAddress, data.mint));

function armFields(raw: Record<string, unknown>) {
  const pad = text(raw.parachutePad, 8);
  return {
    walletAddress: text(raw.walletAddress, 64),
    mint: text(raw.mint, 64),
    symbol: text(raw.symbol, 16),
    decimals: Number(raw.decimals ?? 0),
    tokenProgramId: text(raw.tokenProgramId, 64),
    userInputAta: text(raw.userInputAta, 64),
    approvedRawAmount: text(raw.approvedRawAmount, 40),
    parachutePad: (PADS.includes(pad as Pad) ? pad : "USDC") as Pad,
    usdValue: Number(raw.usdValue ?? 0),
    threshold: Number(raw.threshold ?? 55),
    holding: typeof raw.holding === "object" && raw.holding ? raw.holding : null,
    demo: Boolean(raw.demo) || text(raw.walletAddress, 64) === DEMO_WALLET,
    approveSignature: text(raw.approveSignature, 128) || null,
    previousNonce: text(raw.previousNonce, 64),
  };
}

export const armAutoPilot = createServerFn({ method: "POST" })
  .validator((input: unknown) => armFields((input ?? {}) as Record<string, unknown>))
  .handler(async ({ data }) => armAutoPilotGuard(data));

export const armAutoPilotBatch = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { items?: unknown };
    const items = Array.isArray(raw.items) ? raw.items : [];
    return { items: items.slice(0, 8).map((item) => armFields((item ?? {}) as Record<string, unknown>)) };
  })
  .handler(async ({ data }) => armAutoPilotGuards(data.items));

export const disarmAutoPilot = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { id?: string; walletAddress?: string; drillNonce?: string };
    return {
      id: text(raw.id, 48),
      walletAddress: text(raw.walletAddress, 64),
      drillNonce: text(raw.drillNonce, 64),
    };
  })
  .handler(async ({ data }) => disarmAutoPilotGuard(data));

export const triggerAutoPilot = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { walletAddress?: string; mint?: string; simulate?: boolean; drillNonce?: string };
    return {
      walletAddress: text(raw.walletAddress, 64),
      mint: text(raw.mint, 64),
      simulate: Boolean(raw.simulate),
      drillNonce: text(raw.drillNonce, 64),
    };
  })
  .handler(async ({ data }): Promise<AutoPilotTrigger> => triggerAutoPilotGuard(data));
