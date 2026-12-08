import { compactMoney, money } from "@/components/cockpit/format";
import type { AutoPilotStatus } from "@/lib/seat/autopilot.types";
import { delegationBlockReason } from "@/lib/seat/delegate-policy";
import { poolRiskLabel } from "@/lib/seat/risk-engine";
import type { ScoredHolding } from "@/lib/seat/types";

function tone(h: ScoredHolding) {
  const label = poolRiskLabel(h);
  if (label === "Thin pool" || label === "High risk") return "bg-red/15 text-red";
  if (label === "Watch") return "bg-amber/15 text-amber";
  return "bg-emerald/15 text-emerald";
}

function bar(h: ScoredHolding) {
  const label = poolRiskLabel(h);
  if (label === "Thin pool" || label === "High risk") return "bg-red";
  if (label === "Watch") return "bg-amber";
  return "bg-emerald";
}

function watchBadge(status: AutoPilotStatus | undefined) {
  if (status === "ARMED" || status === "EXECUTING") return { text: "Protected", className: "text-emerald" };
  if (status === "EXECUTED") return { text: "Exited", className: "text-emerald" };
  if (status === "POOL_GONE") return { text: "Pool gone", className: "text-amber" };
  if (status === "RETRY_EXHAUSTED") return { text: "Stopped", className: "text-amber" };
  return null;
}

export function RiskRadar({
  holdings,
  selectedId,
  picked,
  watched,
  live,
  refreshing,
  onRefresh,
  onSelect,
  onToggleArm,
}: {
  holdings: ScoredHolding[];
  selectedId: string;
  picked: Record<string, boolean>;
  watched: Record<string, AutoPilotStatus>;
  live: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSelect: (id: string) => void;
  onToggleArm: (mint: string) => void;
}) {
  return (
    <section className="card min-w-0">
      <div className="px-4 py-4 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Your tokens</h2>
          <span className="flex items-center gap-2 text-xs text-slate">
            <span>{live ? "Live prices" : "Demo prices"} · {holdings.length} tokens</span>
            {live && onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={refreshing}
                aria-label="Refresh balances"
                className="inline-flex items-center gap-1 text-slate disabled:opacity-60"
              >
                <svg viewBox="0 0 16 16" className={`size-3 ${refreshing ? "animate-spin" : ""}`} aria-hidden>
                  <path
                    d="M13.5 8a5.5 5.5 0 0 1-9.4 3.9M2.5 8a5.5 5.5 0 0 1 9.4-3.9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                  <path d="M12.2 2.8v2.6H9.6M3.8 13.2v-2.6H6.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Refresh
              </button>
            )}
          </span>
        </div>
        <p className="mt-1 text-xs text-slate">Select tokens, then Protect selected.</p>
      </div>
      <ul>
        {holdings.map((h) => {
          const active = h.id === selectedId;
          const canArm = !delegationBlockReason(h.mint);
          const watching = watched[h.mint] === "ARMED" || watched[h.mint] === "EXECUTING";
          const badge = watchBadge(watched[h.mint]);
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
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone(h)}`}>{poolRiskLabel(h)}</span>
                    {badge && <span className={`text-xs font-medium ${badge.className}`}>{badge.text}</span>}
                  </div>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-white/10">
                  <div className={`h-full rounded-full ${bar(h)}`} style={{ width: `${h.score}%` }} />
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
