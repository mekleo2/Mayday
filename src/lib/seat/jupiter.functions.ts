import { createServerFn } from "@tanstack/react-start";
import { BASE58_RE, LANDING_PADS, PADS, type Pad } from "@/lib/seat/constants";
import { buildOrder, demoPlan, executeSigned, resolveRawAmount, shouldSimulate } from "@/lib/seat/jupiter";
import type { EjectPlan, ExecuteResult } from "@/lib/seat/types";

export const planEject = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as {
      inputMint?: string;
      amount?: string;
      pad?: string;
      owner?: string;
      demo?: boolean;
    };
    const pad = PADS.includes(raw.pad as Pad) ? (raw.pad as Pad) : "USDC";
    const owner = String(raw.owner ?? "").trim();
    const inputMint = String(raw.inputMint ?? "").trim();
    return {
      inputMint,
      amount: String(raw.amount ?? ""),
      pad,
      owner: BASE58_RE.test(owner) ? owner : "",
      demo: Boolean(raw.demo),
    };
  })
  .handler(async ({ data }): Promise<EjectPlan> => {
    const apiKey = process.env.JUPITER_API_KEY?.trim() || undefined;
    if (shouldSimulate({ ...data, apiKey })) {
      const plan = demoPlan(data.pad);
      if (!apiKey) plan.error = "JUPITER_API_KEY missing. Simulated ladder only.";
      else if (data.demo || data.owner.startsWith("Demo") || !data.owner) {
        plan.error = "Demo wallet. Simulated ladder only.";
      } else plan.error = "Archived mint. Simulated ladder only.";
      return plan;
    }
    const amount = await resolveRawAmount(data.owner, data.inputMint, data.amount);
    return buildOrder({
      inputMint: data.inputMint,
      outputMint: LANDING_PADS[data.pad].mint,
      amount,
      taker: data.owner,
      pad: data.pad,
      apiKey,
    });
  });

export const executeEject = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { signedTransaction?: string; requestId?: string };
    const signedTransaction = String(raw.signedTransaction ?? "");
    const requestId = String(raw.requestId ?? "");
    if (signedTransaction.length < 20 || requestId.length < 4) {
      throw new Error("Signed transaction and requestId are required.");
    }
    return { signedTransaction, requestId };
  })
  .handler(async ({ data }): Promise<ExecuteResult> => {
    return executeSigned({ ...data, apiKey: process.env.JUPITER_API_KEY?.trim() || undefined });
  });
