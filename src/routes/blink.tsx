import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SeatWalletRoot, type SeatWallet } from "@/components/wallet/seat-wallet";
import { appOrigin } from "@/lib/seat/blink";
import { PADS, type Pad } from "@/lib/seat/constants";
import { submitSignedTransaction } from "@/lib/seat/delegate";

type ActionParameter = { name: string; label?: string; required?: boolean };
type ActionLink = { label?: string; href?: string; parameters?: ActionParameter[] };
type ActionPayload = {
  icon?: string;
  title?: string;
  description?: string;
  label?: string;
  links?: { actions?: ActionLink[] };
};

export const Route = createFileRoute("/blink")({
  validateSearch: (search: Record<string, unknown>) => ({
    mint: String(search.mint ?? ""),
    token: String(search.token ?? ""),
    pad: (PADS.includes(String(search.pad) as Pad) ? String(search.pad) : "USDC") as Pad,
    score: Number(search.score ?? 0) || 0,
    saved: search.saved == null || search.saved === "" ? "" : String(search.saved),
    id: String(search.id ?? ""),
  }),
  head: () => ({
    meta: [
      { title: "Rescue Blink · Mayday" },
      { name: "description", content: "Sign a non-custodial Mayday rescue from a shareable Solana Action card." },
    ],
  }),
  component: BlinkRoute,
});

function BlinkRoute() {
  return <SeatWalletRoot>{(seat) => <BlinkPage seat={seat} />}</SeatWalletRoot>;
}

function BlinkPage({ seat }: { seat: SeatWallet }) {
  const search = Route.useSearch();
  const query = actionQuery(search);
  const [payload, setPayload] = useState<ActionPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({ mint: search.mint });
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoadError(null);
    fetch(`/api/actions/eject${query ? `?${query}` : ""}`)
      .then(async (res) => {
        const body = (await res.json()) as ActionPayload & { message?: string };
        if (!res.ok) throw new Error(body.message ?? "Could not load this action.");
        return body;
      })
      .then((body) => {
        if (alive) setPayload(body);
      })
      .catch((err: unknown) => {
        if (alive) setLoadError(err instanceof Error ? err.message : "Could not load this action.");
      });
    return () => {
      alive = false;
    };
  }, [query]);

  const actions = payload?.links?.actions?.length
    ? payload.links.actions
    : [{ label: payload?.label ?? "Rescue Token", href: `${appOrigin()}/api/actions/eject${query ? `?${query}` : ""}` }];
  const actionUrl = `${appOrigin()}/api/actions/eject${query ? `?${query}` : ""}`;

  async function run(action: ActionLink) {
    const missing = (action.parameters ?? []).filter((field) => field.required && !fields[field.name]?.trim());
    if (missing.length) {
      setNote(`Enter ${missing[0]?.label ?? missing[0]?.name ?? "the mint"} first.`);
      return;
    }
    if (!seat.publicKey || seat.demo) {
      seat.openWallet();
      return;
    }
    setBusy(action.label ?? action.href ?? "action");
    setNote(null);
    setSignature(null);
    try {
      const href = fillHref(action.href ?? actionUrl, fields);
      const target = new URL(href, window.location.origin);
      const res = await fetch(`${target.pathname}${target.search}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: seat.publicKey }),
      });
      const body = (await res.json()) as { transaction?: string; message?: string };
      if (!res.ok || !body.transaction) throw new Error(body.message ?? "This action did not return a transaction.");
      const { VersionedTransaction } = await import("@solana/web3.js");
      const tx = VersionedTransaction.deserialize(b64ToBytes(body.transaction));
      const signed = await seat.signVersioned(tx);
      const landed = await submitSignedTransaction(signed.serialize());
      setSignature(landed);
      setNote("Signed and sent. Tokens stay in your wallet until this transaction lands.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "The wallet did not sign.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-10">
      <p className="text-center text-sm text-slate">Mayday rescue</p>
      <article className="card mx-auto mt-4 w-full p-5">
        {loadError && <p className="text-sm text-red">{loadError}</p>}
        {!payload && !loadError && <p className="text-sm text-slate">Loading the action…</p>}
        {payload && (
          <>
            <div className="flex items-start gap-3">
              {payload.icon && <img src={payload.icon} alt="" className="size-12 rounded-xl object-cover" />}
              <div>
                <h1 className="text-lg font-semibold">{payload.title ?? "Mayday"}</h1>
                <p className="mt-1 text-sm leading-relaxed text-slate">{payload.description}</p>
              </div>
            </div>
            <div className="mt-4 space-y-2">
              {uniqueFields(actions).map((field) => (
                <label key={field.name} className="block text-sm text-slate">
                  {field.label ?? field.name}
                  <input
                    value={fields[field.name] ?? ""}
                    onChange={(event) => setFields((prev) => ({ ...prev, [field.name]: event.target.value.trim() }))}
                    className="mt-1 min-h-11 w-full rounded-xl border border-white/10 bg-[#191C22] px-3 text-hud"
                  />
                </label>
              ))}
              {actions.map((action) => {
                const key = action.label ?? action.href ?? "action";
                const connected = Boolean(seat.publicKey) && !seat.demo;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void run(action)}
                    className="min-h-11 w-full rounded-xl bg-white text-sm font-semibold text-[#090A0C] disabled:opacity-60"
                  >
                    {busy === key ? "Waiting for your wallet…" : connected ? action.label ?? "Rescue" : "Connect wallet"}
                  </button>
                );
              })}
            </div>
            {note && <p className="mt-3 text-sm leading-relaxed text-slate">{note}</p>}
            {signature && (
              <a
                href={`https://solscan.io/tx/${signature}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex text-sm text-emerald"
              >
                View transaction on Solscan
              </a>
            )}
          </>
        )}
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            className="min-h-11 rounded-xl border border-white/10 text-sm"
            onClick={() => {
              void navigator.clipboard.writeText(actionUrl).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              });
            }}
          >
            {copied ? "Copied Action URL" : "Copy Action URL"}
          </button>
          <a
            href="https://builderz.dev/tools/solana-actions-inspector"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/10 text-sm"
          >
            Inspect on Builderz
          </a>
        </div>
        <button
          type="button"
          onClick={() => setJsonOpen((open) => !open)}
          className="mt-2 flex min-h-11 w-full items-center justify-between text-left text-sm text-slate"
        >
          <span>View Action JSON</span>
          <span aria-hidden>{jsonOpen ? "▴" : "▾"}</span>
        </button>
        {jsonOpen && (
          <pre className="mt-2 overflow-x-auto rounded-xl bg-[#191C22] p-3 text-xs leading-relaxed text-slate">
            {JSON.stringify(payload, null, 2)}
          </pre>
        )}
        <Link to="/" className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-white/10 text-sm">
          Back to Mayday
        </Link>
        <p className="mt-4 text-center text-xs text-slate">
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate underline decoration-white/20 underline-offset-2"
          >
            Data by CoinGecko API
          </a>
        </p>
      </article>
    </main>
  );
}

function actionQuery(search: { mint: string; token: string; pad: string; score: number; saved: string; id: string }) {
  const params = new URLSearchParams();
  if (search.mint) params.set("mint", search.mint);
  if (search.token) params.set("token", search.token);
  if (search.pad) params.set("pad", search.pad);
  if (search.score) params.set("score", String(search.score));
  if (search.saved) params.set("saved", search.saved);
  if (search.id) params.set("id", search.id);
  return params.toString();
}

function uniqueFields(actions: ActionLink[]) {
  const seen = new Set<string>();
  const fields: ActionParameter[] = [];
  for (const action of actions) {
    for (const field of action.parameters ?? []) {
      if (seen.has(field.name)) continue;
      seen.add(field.name);
      fields.push(field);
    }
  }
  return fields;
}

function fillHref(href: string, fields: Record<string, string>) {
  return href.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(fields[name] ?? ""));
}

function b64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
