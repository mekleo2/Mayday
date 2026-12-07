import { coinGeckoConfigured, fetchMarkets } from "@/lib/seat/coingecko";
import { LANDING_PADS, SLIP_LADDER, type Pad } from "@/lib/seat/constants";
import { isArchivedMint } from "@/lib/seat/holdings";
import type { EjectPlan, EjectTier, ExecuteResult } from "@/lib/seat/types";
import { rawSplBalance } from "@/lib/seat/token-balance";

const ORDER_URL = "https://api.jup.ag/swap/v2/order";
const EXECUTE_URL = "https://api.jup.ag/swap/v2/execute";

type OrderBody = {
  transaction?: string | null;
  requestId?: string;
  inAmount?: string;
  outAmount?: string;
  router?: string;
  feeBps?: number;
  slippageBps?: number;
  errorCode?: number | string;
  errorMessage?: string;
  error?: string;
};

export type SlippageMode = "rtse" | "fixed";

export type ExitQuote =
  | { status: "ok"; exitUsd: number; slippageBps: number | null; slippageMode: SlippageMode }
  | { status: "no_route" }
  | { status: "transient_error" };

const RTSE_FALLBACK = [500, 800] as const;

function reportedSlippage(order: OrderBody | null, fallback: number | null) {
  return typeof order?.slippageBps === "number" && Number.isFinite(order.slippageBps) ? order.slippageBps : fallback;
}

/** Quote-only tape. A null transaction is a valid quote. Never used to sign. */
export async function quoteExitTape(
  inputMint: string,
  amount: string,
  apiKey: string | undefined,
  slippageBps?: number,
  taker?: string,
): Promise<ExitQuote> {
  if (!apiKey || !/^\d+$/.test(amount) || amount === "0") return { status: "transient_error" };
  const explicit = typeof slippageBps === "number" && Number.isFinite(slippageBps);
  const attempts: Array<number | undefined> = explicit ? [Math.round(slippageBps)] : [undefined, ...RTSE_FALLBACK];
  for (const bps of attempts) {
    const result = await quoteOnce(inputMint, amount, apiKey, bps, taker);
    if (result.outcome === "transient") return { status: "transient_error" };
    if (result.outcome === "ok") {
      return {
        status: "ok",
        exitUsd: result.exitUsd,
        slippageBps: reportedSlippage(result.order, bps ?? null),
        slippageMode: bps == null ? "rtse" : "fixed",
      };
    }
    if (result.outcome === "no_route" || explicit) return { status: "no_route" };
  }
  return { status: "no_route" };
}

async function quoteOnce(
  inputMint: string,
  amount: string,
  apiKey: string,
  slippageBps: number | undefined,
  taker?: string,
) {
  const url = new URL(ORDER_URL);
  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", LANDING_PADS.USDC.mint);
  url.searchParams.set("amount", amount);
  if (taker) url.searchParams.set("taker", taker);
  if (slippageBps != null) url.searchParams.set("slippageBps", String(slippageBps));
  try {
    const res = await fetch(url, {
      headers: { "x-api-key": apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(3000),
    });
    if (res.status === 429 || res.status >= 500 || res.status === 408) return { outcome: "transient" as const };
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 400 && /taker|required|missing/i.test(text) && !/route/i.test(text) && !/slippage/i.test(text)) {
        return { outcome: "transient" as const };
      }
      if (/route/i.test(text) && !/slippage/i.test(text)) return { outcome: "no_route" as const };
      return { outcome: "rejected" as const };
    }
    const order = JSON.parse(text) as OrderBody;
    const code = order.errorCode;
    const raw = Number(order.outAmount);
    if (!Number.isFinite(raw) || raw <= 0 || (code !== undefined && code !== null && code !== 0 && code !== "0" && !order.outAmount)) {
      return { outcome: "no_route" as const };
    }
    return { outcome: "ok" as const, exitUsd: raw / 1e6, order };
  } catch {
    return { outcome: "transient" as const };
  }
}

function emptyPlan(pad: Pad, error: string | null, demo: boolean, tiers: EjectTier[] = []): EjectPlan {
  return {
    demo,
    pad,
    outputMint: LANDING_PADS[pad].mint,
    tiers,
    signature: null,
    transaction: null,
    requestId: null,
    inAmount: null,
    outAmount: null,
    router: null,
    feeBps: null,
    slippageBps: null,
    inputPriceUsd: null,
    outputPriceUsd: null,
    error,
  };
}

export function demoPlan(pad: Pad): EjectPlan {
  const tiers: EjectTier[] = SLIP_LADDER.map((bps, index) => ({
    bps,
    status: index === SLIP_LADDER.length - 1 ? "landed" : "rejected",
    note:
      index === SLIP_LADDER.length - 1
        ? "Dead Man's Switch landed the emergency tier"
        : "Simulation rejected under rug congestion",
  }));
  return {
    ...emptyPlan(pad, null, true, tiers),
    slippageBps: SLIP_LADDER[SLIP_LADDER.length - 1],
  };
}

function blocked(order: OrderBody | null) {
  if (!order) return true;
  const code = order.errorCode;
  if (code !== undefined && code !== null && code !== 0 && code !== "0") return true;
  return typeof order.transaction !== "string" || order.transaction.length < 20;
}

async function orderOnce(
  inputMint: string,
  outputMint: string,
  amount: string,
  taker: string,
  slippage: number | "rtse",
  apiKey: string,
): Promise<{ ok: boolean; status: number; order: OrderBody | null; note: string }> {
  const url = new URL(ORDER_URL);
  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", outputMint);
  url.searchParams.set("amount", amount);
  url.searchParams.set("taker", taker);
  if (slippage !== "rtse") url.searchParams.set("slippageBps", String(slippage));
  const res = await fetch(url, {
    headers: { "x-api-key": apiKey, accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return { ok: false, status: res.status, order: null, note: text.slice(0, 180) || `Jupiter HTTP ${res.status}` };
  }
  const order = (await res.json()) as OrderBody;
  if (blocked(order)) {
    return {
      ok: false,
      status: res.status,
      order,
      note: order.errorMessage || order.error || (order.errorCode ? `error ${order.errorCode}` : "transaction empty"),
    };
  }
  return { ok: true, status: res.status, order, note: `Router ${order.router ?? "jupiter"}` };
}

async function markPrices(inputMint: string, outputMint: string) {
  if (!coinGeckoConfigured()) return { inputPriceUsd: null as number | null, outputPriceUsd: null as number | null };
  try {
    const markets = await fetchMarkets([inputMint, outputMint]);
    const price = (mint: string) => {
      const hit = markets.find((market) => market.address === mint);
      if (hit && hit.priceUsd > 0) return hit.priceUsd;
      if (mint === LANDING_PADS.USDC.mint) return 1;
      return null;
    };
    return { inputPriceUsd: price(inputMint), outputPriceUsd: price(outputMint) };
  } catch {
    return { inputPriceUsd: null, outputPriceUsd: null };
  }
}

export async function resolveRawAmount(owner: string, mint: string, hinted: string) {
  const clean = hinted.trim();
  if (/^\d+$/.test(clean) && clean !== "0") return clean;
  if (!owner) return "";
  return (await rawSplBalance(owner, mint)) ?? "";
}

/** RTSE by default. An explicit slippageBps overrides it. 500 then 800 only if RTSE is rejected. */
export async function buildOrder(input: {
  inputMint: string;
  outputMint: string;
  amount: string;
  taker: string;
  pad: Pad;
  apiKey: string | undefined;
  slippageBps?: number;
}): Promise<EjectPlan & { slippageMode: SlippageMode | null }> {
  if (!input.apiKey) return { ...demoPlan(input.pad), error: "JUPITER_API_KEY missing", slippageMode: null };
  if (!input.amount || input.amount === "0") {
    return { ...emptyPlan(input.pad, "No raw token balance for this mint.", false), slippageMode: null };
  }
  const explicit = typeof input.slippageBps === "number" && Number.isFinite(input.slippageBps);
  const attempts: Array<number | "rtse"> = explicit ? [Math.round(input.slippageBps!)] : ["rtse", ...RTSE_FALLBACK];
  const tiers: EjectTier[] = [];
  let last = "Jupiter could not build a transaction.";
  for (const attempt of attempts) {
    try {
      const result = await orderOnce(input.inputMint, input.outputMint, input.amount, input.taker, attempt, input.apiKey);
      const mode: SlippageMode = attempt === "rtse" ? "rtse" : "fixed";
      if (!result.ok || !result.order || blocked(result.order)) {
        last = result.note;
        tiers.push({
          bps: attempt === "rtse" ? 0 : attempt,
          status: "rejected",
          note: attempt === "rtse" ? `RTSE rejected: ${result.note}` : result.note,
        });
        if (explicit) break;
        continue;
      }
      const order = result.order;
      const slippageBps = reportedSlippage(order, attempt === "rtse" ? null : attempt);
      tiers.push({
        bps: slippageBps ?? 0,
        status: "landed",
        note: attempt === "rtse" ? `RTSE ${result.note}` : result.note,
      });
      const prices = await markPrices(input.inputMint, input.outputMint);
      return {
        demo: false,
        pad: input.pad,
        outputMint: input.outputMint,
        tiers,
        signature: null,
        transaction: order.transaction ?? null,
        requestId: order.requestId ?? null,
        inAmount: order.inAmount ?? input.amount,
        outAmount: order.outAmount ?? null,
        router: order.router ?? null,
        feeBps: typeof order.feeBps === "number" ? order.feeBps : null,
        slippageBps,
        slippageMode: mode,
        inputPriceUsd: prices.inputPriceUsd,
        outputPriceUsd: prices.outputPriceUsd,
        error: null,
      };
    } catch {
      last = "Jupiter unreachable";
      tiers.push({ bps: attempt === "rtse" ? 0 : attempt, status: "rejected", note: last });
      if (explicit) break;
    }
  }
  return { ...emptyPlan(input.pad, last, false, tiers), slippageMode: null };
}

export async function executeSigned(input: {
  signedTransaction: string;
  requestId: string;
  apiKey: string | undefined;
}): Promise<ExecuteResult> {
  if (!input.apiKey) {
    return { demo: true, status: "Failed", signature: null, solscan: null, error: "JUPITER_API_KEY missing" };
  }
  const res = await fetch(EXECUTE_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": input.apiKey,
      accept: "application/json",
    },
    body: JSON.stringify({
      signedTransaction: input.signedTransaction,
      requestId: input.requestId,
    }),
    signal: AbortSignal.timeout(20000),
  });
  const body = (await res.json().catch(() => null)) as {
    status?: string;
    signature?: string;
    error?: string;
  } | null;
  const signature = body?.signature || null;
  const status = body?.status === "Success" ? "Success" : "Failed";
  if (!res.ok || status !== "Success" || !signature) {
    return {
      demo: false,
      status: "Failed",
      signature,
      solscan: signature ? `https://solscan.io/tx/${signature}` : null,
      error: body?.error || `Execute HTTP ${res.status}`,
    };
  }
  return {
    demo: false,
    status: "Success",
    signature,
    solscan: `https://solscan.io/tx/${signature}`,
    error: null,
  };
}

export function shouldSimulate(input: { demo: boolean; owner: string; inputMint: string; apiKey: string | undefined }) {
  return (
    input.demo ||
    !input.apiKey ||
    !input.owner ||
    input.owner.startsWith("Demo") ||
    isArchivedMint(input.inputMint)
  );
}
