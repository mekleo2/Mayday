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
      <p className="font-mono text-xs tracking-widest text-cyan">SQUADRON EJECT · BLINK FALLBACK</p>
      <h1 className="mt-2 text-3xl font-semibold">Pull the ripcord on ${search.token}</h1>
      <p className="mt-3 text-sm leading-relaxed text-slate">
        Structural score {search.score}. Same link works in chat when an unfurler drops the action card.
        This page never holds a key.
      </p>
      <article className="bezel mt-6 p-4">
        <span className="tick tick-tr" aria-hidden />
        <span className="tick tick-bl" aria-hidden />
        <div className="hazard mb-3 h-2" />
        <p className="font-mono text-xs text-slate">LANDING PAD</p>
        <p className="text-xl font-semibold text-emerald">{pad.ticker}</p>
        <p className="font-mono text-xs text-slate">
          {pad.name} · {pad.standard}
        </p>
        <p className="mt-2 overflow-x-auto font-mono text-xs whitespace-nowrap text-cyan">{pad.mint}</p>
        <p className="mt-4 font-mono text-2xl text-emerald">{money(search.saved)} saved vs holding</p>
        <button
          type="button"
          onClick={pull}
          disabled={joined}
          className="pull mt-4 min-h-14 w-full border border-red font-semibold tracking-widest disabled:opacity-60"
        >
          {joined ? "RIPCORD PULLED" : "PULL MAYDAY"}
        </button>
        <p className="mt-3 font-mono text-xs leading-relaxed text-slate">
          {remote.count} confirmed across devices · {money(remote.usd)}. Demo tape on this device · {local.count} ·{" "}
          {money(local.usd)}. This button only logs the demo ripcord here. A funded wallet still signs Jupiter in the
          cockpit.
        </p>
        <Link
          to="/"
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center border border-line font-mono text-xs text-hud"
        >
          RETURN TO COCKPIT
        </Link>
      </article>
    </main>
  );
}
