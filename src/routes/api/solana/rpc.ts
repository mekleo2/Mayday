import { createFileRoute } from "@tanstack/react-router";
import { allow, clientIp } from "@/lib/seat/rate-limit";
import { rpcUrl } from "@/lib/seat/token-balance";

const ALLOWED = new Set([
  "getBalance",
  "getTokenAccountsByOwner",
  "getAccountInfo",
  "getMultipleAccounts",
  "getTokenAccountBalance",
  "getLatestBlockhash",
  "sendTransaction",
  "getSignatureStatuses",
  "getTransaction",
  "getFeeForMessage",
  "simulateTransaction",
  "getSlot",
  "getBlockHeight",
  "getMinimumBalanceForRentExemption",
]);

function allowed(body: unknown) {
  const rows = Array.isArray(body) ? body : [body];
  if (rows.length === 0 || rows.length > 16) return false;
  return rows.every((row) => {
    if (!row || typeof row !== "object" || !("method" in row)) return false;
    return ALLOWED.has(String((row as { method: unknown }).method));
  });
}

function methodsOf(body: unknown) {
  const rows = Array.isArray(body) ? body : [body];
  return rows.map((row) => String((row as { method?: unknown } | null)?.method ?? ""));
}

export const Route = createFileRoute("/api/solana/rpc")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = await request.json().catch(() => null);
        const id = body && typeof body === "object" && "id" in body ? (body as { id: unknown }).id : null;
        if (!allowed(body)) {
          return Response.json(
            { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not allowed." } },
            { status: 400, headers: { "cache-control": "no-store" } },
          );
        }
        const ip = clientIp(request);
        const methods = methodsOf(body);
        const sends = methods.filter((method) => method === "sendTransaction").length;
        if (
          !allow("solana-rpc", ip, 360, 60_000, methods.length) ||
          (sends > 0 && !allow("solana-send", ip, 24, 60_000, sends))
        ) {
          return Response.json(
            { jsonrpc: "2.0", id, error: { code: -32429, message: "Too many RPC requests. Wait a minute and try again." } },
            { status: 429, headers: { "cache-control": "no-store", "retry-after": "60" } },
          );
        }
        try {
          const upstream = await fetch(rpcUrl(), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(12_000),
          });
          const text = await upstream.text();
          return new Response(text, {
            status: upstream.ok ? 200 : upstream.status,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : "Solana RPC proxy failed.";
          return Response.json(
            { jsonrpc: "2.0", id, error: { code: -32000, message } },
            { status: 502, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
