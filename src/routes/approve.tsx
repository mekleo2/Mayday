import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { shortMint, b64ToBytes, bytesToB64 } from "@/components/cockpit/format";
import { SeatWalletRoot, type SeatWallet } from "@/components/wallet/seat-wallet";
import { submitSignedTransaction } from "@/lib/seat/delegate";
import { buildApproval, finishApproval, previewIntent, verifyIntent } from "@/lib/mcp/intent.functions";
import type { IntentPayload } from "@/lib/mcp/intents";
import type { IntentLine } from "@/lib/mcp/prepare";

export const Route = createFileRoute("/approve")({
  validateSearch: (search: Record<string, unknown>) => ({
    intent: String(search.intent ?? ""),
  }),
  head: () => ({
    meta: [
      { title: "Approve · Mayday" },
      { name: "description", content: "Review and sign a Mayday Auto-Protect or exit request. You keep the keys." },
    ],
  }),
  component: ApproveRoute,
});

function ApproveRoute() {
  return <SeatWalletRoot>{(seat) => <ApproveCard seat={seat} />}</SeatWalletRoot>;
}

function titleFor(action: IntentPayload["action"]) {
  if (action === "arm") return "Arm Auto-Protect";
  if (action === "disarm") return "Turn off Auto-Protect";
  return "Single Token Exit";
}

function formatAmount(n: number) {
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
  return n.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function formatUsd(n: number) {
  return n.toLocaleString(undefined, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function ApproveCard({ seat }: { seat: SeatWallet }) {
  const { intent: token } = Route.useSearch();
  const [intent, setIntent] = useState<IntentPayload | null>(null);
  const [lines, setLines] = useState<IntentLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [solscan, setSolscan] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [ios, setIos] = useState(false);
  const [probed, setProbed] = useState(false);
  const [injected, setInjected] = useState(true);
  const [links, setLinks] = useState<{ phantom: string; backpack: string; solflare: string; page: string } | null>(null);

  useEffect(() => {
    const page = window.location.href;
    const origin = window.location.origin;
    const enc = encodeURIComponent(page);
    const ref = encodeURIComponent(origin);
    const ua = navigator.userAgent;
    const iPadOs = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
    const apple = /iPhone|iPad|iPod/i.test(ua) || iPadOs;
    setLinks({
      page,
      phantom: `https://phantom.com/ul/browse/${enc}?ref=${ref}`,
      backpack: `https://backpack.app/ul/v1/browse/${enc}?ref=${ref}`,
      solflare: `https://solflare.com/ul/v1/browse/${enc}?ref=${ref}`,
    });
    setIos(apple);
    setMobile(/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || iPadOs);
    const browser = window as Window & { solana?: unknown; phantom?: { solana?: unknown } };
    setInjected(Boolean(browser.solana || browser.phantom?.solana));
    setProbed(true);
  }, []);

  useEffect(() => {
    let cancel = false;
    if (!token) {
      setError("This approval link is not valid.");
      return;
    }
    verifyIntent({ data: { intent: token } })
      .then((result) => {
        if (cancel) return;
        if (!result.ok) setError(result.error);
        else setIntent(result.intent);
      })
      .catch(() => {
        if (!cancel) setError("This approval link is not valid.");
      });
    return () => {
      cancel = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token || !intent) return;
    let cancel = false;
    previewIntent({ data: { intent: token } })
      .then((result) => {
        if (cancel || !result.ok) return;
        setLines(result.lines);
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [token, intent]);

  const mismatch = Boolean(seat.publicKey && intent && !seat.demo && seat.publicKey !== intent.wallet);
  const showWalletLinks = probed && (mobile || ios) && !injected && links;
  const hideConnect = !probed || (ios && !injected);

  async function approve() {
    if (!intent || !seat.publicKey || mismatch) return;
    setBusy(true);
    setError(null);
    try {
      const built = await buildApproval({ data: { intent: token } });
        if (!built.ok || !("transactionBase64" in built) || !built.transactionBase64) {
          setError(!built.ok ? (built.error ?? "Could not build the transaction.") : "Could not build the transaction.");
          return;
        }
      const { VersionedTransaction } = await import("@solana/web3.js");
      const tx = VersionedTransaction.deserialize(b64ToBytes(built.transactionBase64));
      const signed = await seat.signVersioned(tx);
      const bytes = signed.serialize();
      if (intent.action === "exit") {
        const done = await finishApproval({
          data: { intent: token, signedTransaction: bytesToB64(bytes), requestId: "requestId" in built ? built.requestId ?? "" : "" },
        });
        if (!done.ok) setError(done.error ?? "Exit was not confirmed.");
        else setSolscan(done.solscanUrl ?? null);
        return;
      }
      const signature = await submitSignedTransaction(bytes);
      let last = "Transaction is not finalized yet. Wait and retry.";
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const done = await finishApproval({ data: { intent: token, signature } });
        if (done.ok) {
          setSolscan(done.solscanUrl ?? null);
          return;
        }
        last = done.error ?? last;
        if (!/not finalized/i.test(done.error ?? "")) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      setError(last);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The wallet did not sign.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-md px-4 py-8">
      <p className="text-sm text-slate">Mayday</p>
      <h1 className="mt-2 text-2xl font-semibold">{intent ? titleFor(intent.action) : "Approval"}</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate">You sign in your wallet. Mayday never receives a private key.</p>

      {error && !intent && (
        <p className="mt-6 rounded-2xl bg-amber/15 px-4 py-3 text-sm text-amber">{error}</p>
      )}

      {intent && (
        <section className="card mt-6 p-4">
          <p className="text-xs text-slate">Wallet</p>
          <p className="mt-1 font-mono text-sm">{shortMint(intent.wallet)}</p>
          {intent.destination && (
            <>
              <p className="mt-4 text-xs text-slate">Exit into</p>
              <p className="mt-1 text-sm">{intent.destination}</p>
            </>
          )}
          <p className="mt-4 text-xs text-slate">Tokens</p>
          <ul className="mt-2 space-y-2">
            {intent.mints.map((mint) => {
              const line = lines?.find((row) => row.mint === mint);
              return (
                <li key={mint} className="rounded-xl bg-[#191C22] px-3 py-3 text-sm">
                  <p className="font-semibold">{line?.symbol ?? shortMint(mint)}</p>
                  <p className="mt-1 font-mono text-xs text-slate">{shortMint(mint)}</p>
                  {line ? (
                    <p className="mt-2 text-slate">
                      {line.uiAmount != null ? `${formatAmount(line.uiAmount)} · ` : ""}
                      {line.valueUsd != null ? formatUsd(line.valueUsd) : "Balance updating"}
                      {intent.action === "exit"
                        ? line.estimatedOutputUsd != null
                          ? ` · live exit about ${formatUsd(line.estimatedOutputUsd)}`
                          : " · no Jupiter route"
                        : line.drawdownBandPct != null
                          ? ` · trailing stop ${line.drawdownBandPct}%`
                          : ""}
                      {line.statusBadge ? ` · ${line.statusBadge}` : ""}
                    </p>
                  ) : (
                    <p className="mt-2 text-slate">Checking live balance…</p>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-xs text-slate">This link expires 15 minutes after it was created.</p>
        </section>
      )}

      {intent && !solscan && (
        <div className="mt-4">
          {!seat.publicKey || seat.demo ? (
            hideConnect ? null : (
              <button type="button" onClick={seat.openWallet} className="min-h-12 w-full rounded-xl bg-white text-sm font-semibold text-[#090A0C]">
                Connect wallet
              </button>
            )
          ) : mismatch ? (
            <div className="rounded-2xl bg-amber/15 px-4 py-3 text-sm text-amber">
              This link is for {shortMint(intent.wallet)}. Switch wallet to approve.
              <button type="button" onClick={seat.switchWallet} className="mt-3 min-h-11 w-full rounded-xl bg-white text-sm font-semibold text-[#090A0C]">
                Switch wallet
              </button>
            </div>
          ) : (
            <button type="button" disabled={busy} onClick={() => void approve()} className="min-h-12 w-full rounded-xl bg-white text-sm font-semibold text-[#090A0C] disabled:opacity-50">
              {busy ? "Waiting for your signature…" : "Approve & Sign"}
            </button>
          )}
          {error && <p className="mt-3 text-sm text-amber">{error}</p>}
        </div>
      )}

      {solscan && (
        <section className="card mt-4 p-4">
          <p className="text-sm font-semibold text-emerald">Signed and confirmed.</p>
          <a href={solscan} target="_blank" rel="noreferrer" className="mt-3 block text-sm text-slate underline">
            View on Solscan
          </a>
          <Link to="/" className="mt-4 flex min-h-12 items-center justify-center rounded-xl bg-white text-sm font-semibold text-[#090A0C]">
            Open Mayday Cockpit
          </Link>
        </section>
      )}

      {showWalletLinks && links && (
        <section className="mt-6 space-y-2">
          <p className="text-sm text-slate">Open this page in your wallet app.</p>
          <a href={links.phantom} className="flex min-h-12 items-center justify-center rounded-xl bg-[#191C22] text-sm font-semibold">
            Open in Phantom
          </a>
          <a href={links.backpack} className="flex min-h-12 items-center justify-center rounded-xl bg-[#191C22] text-sm font-semibold">
            Open in Backpack
          </a>
          <a href={links.solflare} className="flex min-h-12 items-center justify-center rounded-xl bg-[#191C22] text-sm font-semibold">
            Open in Solflare
          </a>
          <button
            type="button"
            className="min-h-11 w-full text-sm text-slate"
            onClick={() => void navigator.clipboard.writeText(links.page)}
          >
            Copy link
          </button>
        </section>
      )}
      <p className="mt-6 text-center text-xs text-slate">
        <a
          href="https://www.coingecko.com/en/api"
          target="_blank"
          rel="noopener noreferrer"
          className="text-slate underline decoration-white/20 underline-offset-2"
        >
          Data by CoinGecko API
        </a>
      </p>
    </main>
  );
}
