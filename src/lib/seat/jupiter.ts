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
  errorCode?: number | string;
  errorMessage?: string;
  error?: string;
};

export type ExitQuote =
  | { status: "ok"; exitUsd: number }
  | { status: "no_route" }
  | { status: "transient_error" };

/** Quote-only tape. A null transaction is a valid quote. Never used to sign. */
export async function quoteExitTape(inputMint: string, amount: string, apiKey: string | undefined): Promise<ExitQuote> {
  if (!apiKey || !/^\d+$/.test(amount) || amount === "0") return { status: "transient_error" };
  const url = new URL(ORDER_URL);
  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", LANDING_PADS.USDC.mint);
  url.searchParams.set("amount", amount);
  url.searchParams.set("slippageBps", "300");
  try {
    const res = await fetch(url, {
      headers: { "x-api-key": apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(3000),
    });
    if (res.status === 429 || res.status >= 500 || res.status === 408) return { status: "transient_error" };
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 400 && /taker|required|missing/i.test(text) && !/route/i.test(text)) {
        return { status: "transient_error" };
      }
      return { status: "no_route" };
    }
    const order = JSON.parse(text) as OrderBody;
    const code = order.errorCode;
    if (code !== undefined && code !== null && code !== 0 && code !== "0" && !order.outAmount) return { status: "no_route" };
    const raw = Number(order.outAmount);
    if (!Number.isFinite(raw) || raw <= 0) return { status: "no_route" };
    return { status: "ok", exitUsd: raw / 1e6 };
  } catch {
    return { status: "transient_error" };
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
  bps: number,
  apiKey: string,
): Promise<{ ok: boolean; status: number; order: OrderBody | null; note: string }> {
  const url = new URL(ORDER_URL);
  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", outputMint);
  url.searchParams.set("amount", amount);
  url.searchParams.set("taker", taker);
  url.searchParams.set("slippageBps", String(bps));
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

/** Dead Man's Switch: 100 → 300 → 500 bps until /order returns a signable transaction. */
export async function buildOrder(input: {
  inputMint: string;
  outputMint: string;
  amount: string;
  taker: string;
  pad: Pad;
  apiKey: string | undefined;
}): Promise<EjectPlan> {
  if (!input.apiKey) return { ...demoPlan(input.pad), error: "JUPITER_API_KEY missing" };
  if (!input.amount || input.amount === "0") {
    return emptyPlan(input.pad, "No raw token balance for this mint.", false);
  }
  const tiers: EjectTier[] = [];
  let last = "Jupiter could not build a transaction.";
  for (const bps of SLIP_LADDER) {
    try {
      const attempt = await orderOnce(
        input.inputMint,
        input.outputMint,
        input.amount,
        input.taker,
        bps,
        input.apiKey,
      );
      if (!attempt.ok || !attempt.order || blocked(attempt.order)) {
        last = attempt.note;
        tiers.push({ bps, status: "rejected", note: attempt.note });
        continue;
      }
      const order = attempt.order;
      tiers.push({ bps, status: "landed", note: attempt.note });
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
        slippageBps: bps,
        inputPriceUsd: prices.inputPriceUsd,
        outputPriceUsd: prices.outputPriceUsd,
        error: null,
      };
    } catch {
      last = "Jupiter unreachable";
      tiers.push({ bps, status: "rejected", note: last });
    }
  }
  return { ...emptyPlan(input.pad, last, false, tiers) };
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
