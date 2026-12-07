import { createServerFn } from "@tanstack/react-start";
import { executeSigned } from "@/lib/seat/jupiter";
import { confirmIntent } from "@/lib/mcp/confirm";
import { verifyIntentToken } from "@/lib/mcp/intents";
import { buildFreshApproval, intentPreview } from "@/lib/mcp/prepare";

export const verifyIntent = createServerFn({ method: "POST" })
  .validator((input: unknown) => String((input as { intent?: string } | null)?.intent ?? ""))
  .handler(async ({ data }) => {
    const result = verifyIntentToken(data);
    if (!result.ok) return { ok: false as const, error: result.error };
    return { ok: true as const, intent: result.payload };
  });

export const previewIntent = createServerFn({ method: "POST" })
  .validator((input: unknown) => String((input as { intent?: string } | null)?.intent ?? ""))
  .handler(async ({ data }) => {
    try {
      const preview = await intentPreview(data);
      if ("error" in preview) return { ok: false as const, error: preview.error };
      return { ok: true as const, lines: preview.lines };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : "Live balances are unavailable." };
    }
  });

export const buildApproval = createServerFn({ method: "POST" })
  .validator((input: unknown) => String((input as { intent?: string } | null)?.intent ?? ""))
  .handler(async ({ data }) => {
    try {
      const built = await buildFreshApproval(data);
      if ("error" in built) return { ok: false as const, error: built.error };
      return { ok: true as const, ...built };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : "Could not build the transaction." };
    }
  });

export const finishApproval = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { intent?: string; signature?: string; signedTransaction?: string; requestId?: string };
    return {
      intent: String(raw.intent ?? ""),
      signature: String(raw.signature ?? ""),
      signedTransaction: String(raw.signedTransaction ?? ""),
      requestId: String(raw.requestId ?? ""),
    };
  })
  .handler(async ({ data }) => {
    const verified = verifyIntentToken(data.intent);
    if (!verified.ok) return { ok: false as const, error: verified.error };
    try {
      if (verified.payload.action === "exit") {
        const exec = await executeSigned({
          signedTransaction: data.signedTransaction,
          requestId: data.requestId,
          apiKey: process.env.JUPITER_API_KEY?.trim(),
        });
        if (exec.status !== "Success" || !exec.signature) return { ok: false as const, error: exec.error ?? "Exit was not confirmed." };
        return { ok: true as const, solscanUrl: exec.solscan ?? `https://solscan.io/tx/${exec.signature}`, guards: [] };
      }
      const confirmed = await confirmIntent(data.intent, data.signature);
      if ("error" in confirmed) return { ok: false as const, error: confirmed.error };
      return { ok: true as const, solscanUrl: confirmed.solscanUrl, guards: confirmed.guards };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : "Confirmation failed." };
    }
  });
