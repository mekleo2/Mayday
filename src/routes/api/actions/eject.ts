import { createFileRoute } from "@tanstack/react-router";
import { bareBlinkPayload, blinkPayload, completedPayload, type BlinkQuery } from "@/lib/seat/blink";
import { BASE58_RE, LANDING_PADS, PADS, type Pad } from "@/lib/seat/constants";
import { buildOrder } from "@/lib/seat/jupiter";
import { isArchivedMint } from "@/lib/seat/holdings";
import { rawSplBalance } from "@/lib/seat/token-balance";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids",
  "Content-Type": "application/json",
  "X-Action-Version": "2.1.3",
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

function blinkSymbol(value: string | null) {
  const clean = (value ?? "").trim();
  return /^[A-Za-z0-9._-]{1,16}$/.test(clean) ? clean : "TOKEN";
}

function readQuery(url: URL): BlinkQuery {
  const padRaw = url.searchParams.get("pad") ?? "USDC";
  const pad = (PADS.includes(padRaw as Pad) ? padRaw : "USDC") as Pad;
  return {
    id: url.searchParams.get("id") ?? "ej-demo",
    token: blinkSymbol(url.searchParams.get("token")),
    saved: Number(url.searchParams.get("saved") ?? 0) || 0,
    pad,
    score: Number(url.searchParams.get("score") ?? 0) || 0,
    mint: url.searchParams.get("mint") ?? "",
  };
}

function originOf(request: Request) {
  const configured = process.env.VITE_APP_URL?.trim().replace(/\/+$/, "") ?? "";
  if (/^https?:\/\//i.test(configured) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(configured)) {
    return configured;
  }
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

export const Route = createFileRoute("/api/actions/eject")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 200, headers }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const origin = originOf(request);
        if (!url.searchParams.get("mint")?.trim()) {
          return Response.json(bareBlinkPayload(origin), { headers });
        }
        return Response.json(blinkPayload(origin, readQuery(url)), { headers });
      },
      POST: async ({ request }) => {
        const url = new URL(request.url);
        const query = readQuery(url);
        if (url.searchParams.get("demo") === "1") {
          return Response.json(completedPayload(originOf(request), query), { headers });
        }
        const body = (await request.json().catch(() => null)) as { account?: string } | null;
        const account = String(body?.account ?? "").trim();
        if (!BASE58_RE.test(account)) {
          return Response.json({ message: "Wallet account is required." }, { status: 400, headers });
        }
        if (!BASE58_RE.test(query.mint) || isArchivedMint(query.mint)) {
          return Response.json(
            { message: "This blink needs a live SPL mint. Archived demo mints are not swappable." },
            { status: 400, headers },
          );
        }
        const apiKey = process.env.JUPITER_API_KEY?.trim();
        if (!apiKey) {
          return Response.json({ message: "Jupiter is not configured on this host." }, { status: 400, headers });
        }
        const amount = await rawSplBalance(account, query.mint);
        if (!amount || amount === "0") {
          return Response.json({ message: "This wallet holds none of that mint." }, { status: 400, headers });
        }
        const plan = await buildOrder({
          inputMint: query.mint,
          outputMint: LANDING_PADS[query.pad].mint,
          amount,
          taker: account,
          pad: query.pad,
          apiKey,
        });
        if (!plan.transaction) {
          return Response.json(
            { message: plan.error ?? "Jupiter could not build this eject." },
            { status: 400, headers },
          );
        }
        return Response.json(
          {
            type: "transaction",
            transaction: plan.transaction,
            message: `Mayday — Emergency Wallet Rescue. Eject ${query.token} into ${LANDING_PADS[query.pad].ticker}. You sign. Non-custodial.`,
          },
          { headers },
        );
      },
    },
  },
});
