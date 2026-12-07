import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { money } from "@/components/cockpit/format";
import { LANDING_PADS, PADS, type Pad } from "@/lib/seat/constants";
import { readSquadron, recordEject } from "@/lib/seat/squadron";
import { squadronTotals } from "@/lib/seat/squadron.functions";

export const Route = createFileRoute("/eject/$id")({
  validateSearch: (search: Record<string, unknown>) => ({
    token: String(search.token ?? "TOKEN"),
    saved: Number(search.saved ?? 0) || 0,
    pad: (PADS.includes(String(search.pad) as Pad) ? String(search.pad) : "USDC") as Pad,
    score: Number(search.score ?? 0) || 0,
    mint: String(search.mint ?? ""),
  }),
  head: () => ({
    meta: [
      { title: "Squadron Eject · Mayday" },
      {
        name: "description",
        content:
          "Hosted Squadron Blink fallback. Same eject receipt, no custodial key, works when a chat unfurler drops the action card.",
      },
    ],
  }),
  component: EjectPage,
});

function EjectPage() {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  const [joined, setJoined] = useState(false);
  const [local, setLocal] = useState({ count: 0, usd: 0 });
  const [remote, setRemote] = useState({ count: 0, usd: 0 });
  const pad = LANDING_PADS[search.pad];

  useEffect(() => {
    setLocal(readSquadron());
    squadronTotals()
      .then(setRemote)
      .catch(() => undefined);
  }, []);

  function pull() {
    if (joined) return;
    setLocal(recordEject(`squad-${id}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80), search.saved));
    setJoined(true);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-8">
      <p className="text-sm text-slate">Shared rescue</p>
      <h1 className="mt-2 text-3xl font-semibold">Exit ${search.token}</h1>
      <p className="mt-3 text-sm leading-relaxed text-slate">
        Score {search.score}. This page never holds a key. A funded wallet still signs the swap in Mayday.
      </p>
      <article className="card mt-6 p-5">
        <p className="text-sm text-slate">Exit into</p>
        <p className="text-xl font-semibold text-emerald">{pad.ticker}</p>
        <p className="text-sm text-slate">{pad.name}</p>
        <p className="mt-4 font-mono text-2xl tabular-nums text-emerald">{money(search.saved)} saved vs holding</p>
        <button
          type="button"
          onClick={pull}
          disabled={joined}
          className="mt-4 min-h-12 w-full rounded-xl bg-white font-semibold text-[#090A0C] disabled:opacity-60"
        >
          {joined ? "Saved" : "Count this rescue"}
        </button>
        <p className="mt-3 text-sm leading-relaxed text-slate">
          {money(remote.usd)} saved across devices. {money(local.usd)} on this device. This button only records the demo total here.
        </p>
        <Link
          to="/"
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-white/10 text-sm"
        >
          Back to Mayday
        </Link>
      </article>
    </main>
  );
}
