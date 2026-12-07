import { compactMoney, money } from "@/components/cockpit/format";
import type { AutoPilotStatus } from "@/lib/seat/autopilot.types";
import { delegationBlockReason } from "@/lib/seat/delegate-policy";
import type { ScoredHolding } from "@/lib/seat/types";

function tone(v: ScoredHolding["verdict"]) {
  if (v === "EJECT_NOW") return "bg-red/15 text-red";
  if (v === "WATCH") return "bg-amber/15 text-amber";
  return "bg-emerald/15 text-emerald";
}

function bar(v: ScoredHolding["verdict"]) {
  if (v === "EJECT_NOW") return "bg-red";
  if (v === "WATCH") return "bg-amber";
  return "bg-emerald";
}

function label(v: ScoredHolding["verdict"]) {
  if (v === "EJECT_NOW") return "High risk";
  if (v === "WATCH") return "Watch";
  return "Safe";
}

export function RiskRadar({
  holdings,
  selectedId,
  picked,
  watched,
  live,
  onSelect,
  onToggleArm,
}: {
  holdings: ScoredHolding[];
  selectedId: string;
  picked: Record<string, boolean>;
  watched: Record<string, AutoPilotStatus>;
  live: boolean;
  onSelect: (id: string) => void;
  onToggleArm: (mint: string) => void;
}) {
  return (
    <section className="card min-w-0">
      <div className="px-4 py-4 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Your tokens</h2>
          <span className="text-xs text-slate">{live ? "Live prices" : "Demo prices"} · {holdings.length} tokens</span>
        </div>
        <p className="mt-1 text-xs text-slate">Select tokens, then Protect selected.</p>
      </div>
      <ul>
        {holdings.map((h) => {
          const active = h.id === selectedId;
          const canArm = !delegationBlockReason(h.mint);
          const watching = watched[h.mint] === "ARMED" || watched[h.mint] === "EXECUTING";
          return (
            <li key={h.id} className={`flex border-t border-white/10 ${active ? "bg-white/[0.03]" : ""}`}>
              {canArm ? (
                <label className="flex items-center pl-4 sm:pl-5">
                  <input
                    type="checkbox"
                    className="peer sr-only"
                    checked={watching || Boolean(picked[h.mint])}
                    disabled={watching}
                    aria-label={watching ? `${h.symbol} is protected` : `Include ${h.symbol}`}
                    onChange={() => onToggleArm(h.mint)}
                  />
                  <span className="flex size-5 items-center justify-center rounded-md border border-white/20 bg-[#191C22] peer-checked:border-emerald peer-checked:bg-emerald peer-checked:[&>svg]:block peer-disabled:opacity-80 [&>svg]:hidden">
                    <svg viewBox="0 0 12 12" className="size-3 text-[#090A0C]" aria-hidden>
                      <path d="M2.2 6.2 4.7 8.7 9.8 3.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </label>
              ) : (
                <span className="w-9 shrink-0" aria-hidden />
              )}
              <button type="button" onClick={() => onSelect(h.id)} className="flex min-w-0 flex-1 flex-col gap-2 px-4 py-4 text-left sm:pr-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">${h.symbol}</p>
                    <p className="truncate text-sm text-slate">{h.name}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone(h.verdict)}`}>{label(h.verdict)}</span>
                    {watching && <span className="text-xs font-medium text-emerald">Protected</span>}
                  </div>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-white/10">
                  <div className={`h-full rounded-full ${bar(h.verdict)}`} style={{ width: `${h.score}%` }} />
                </div>
                <p className="font-mono text-xs tabular-nums text-slate">
                  {money(h.usdValue)} · {compactMoney(h.liquidityUsd)} liq
                </p>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
