import { compactMoney, listMoney } from "@/components/cockpit/format";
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

function amountText(h: ScoredHolding) {
  const ui = h.uiAmount ?? (h.priceUsd && h.priceUsd > 0 ? h.usdValue / h.priceUsd : null);
  if (ui == null || !Number.isFinite(ui) || ui <= 0) return null;
  if (ui >= 1000) return ui.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (ui >= 1) return ui.toLocaleString(undefined, { maximumFractionDigits: 4 });
  return ui.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

export function RiskRadar({
  holdings,
  selectedId,
  picked,
  watched,
  live,
  refreshing,
  query,
  hideDust,
  onQuery,
  onToggleDust,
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
  query: string;
  hideDust: boolean;
  onQuery: (value: string) => void;
  onToggleDust: () => void;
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
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="Search symbol, name, or mint"
          aria-label="Search tokens"
          className="mt-3 min-h-9 w-full rounded-lg border border-white/10 bg-[#191C22] px-3 text-sm outline-none placeholder:text-slate"
        />
        <button
          type="button"
          aria-pressed={hideDust}
          onClick={onToggleDust}
          className="mt-2 flex items-center gap-2 text-xs text-slate"
        >
          <span className={`relative h-4 w-7 rounded-full ${hideDust ? "bg-emerald/80" : "bg-white/15"}`}>
            <span className={`absolute top-0.5 size-3 rounded-full bg-[#090A0C] ${hideDust ? "left-3.5" : "left-0.5"}`} />
          </span>
          {"Hide dust (< $0.01)"}
        </button>
      </div>
      <ul className="token-scroll">
        {holdings.length === 0 && (
          <li className="border-t border-white/10 px-4 py-6 text-sm text-slate sm:px-5">
            {hideDust ? "No tokens above $0.01. Turn off Hide dust to see the rest." : "No tokens match this search."}
          </li>
        )}
        {holdings.map((h, index) => {
          const active = h.id === selectedId;
          const canArm = !delegationBlockReason(h.mint);
          const watching = watched[h.mint] === "ARMED" || watched[h.mint] === "EXECUTING";
          const badge = watchBadge(watched[h.mint]);
          const ready = h.enriched !== false;
          const thin = h.liquidityUsd < 1000;
          const amount = amountText(h);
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
                    {ready ? (
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone(h)}`}>{poolRiskLabel(h)}</span>
                    ) : thin ? (
                      <span className="rounded-full bg-red/15 px-2 py-0.5 text-xs font-medium text-red">Thin pool</span>
                    ) : index < 20 ? (
                      <span className="inline-block h-4 w-16 animate-pulse rounded-full bg-white/10" />
                    ) : (
                      <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-slate">Scanning…</span>
                    )}
                    {badge && <span className={`text-xs font-medium ${badge.className}`}>{badge.text}</span>}
                  </div>
                </div>
                {ready ? (
                  <div className="h-1 overflow-hidden rounded-full bg-white/10">
                    <div className={`h-full rounded-full ${bar(h)}`} style={{ width: `${h.score}%` }} />
                  </div>
                ) : index < 20 && !thin ? (
                  <div className="h-1 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full w-1/3 animate-pulse rounded-full bg-white/15" />
                  </div>
                ) : (
                  <div className="h-1 rounded-full bg-white/5" />
                )}
                <p className="font-mono text-xs tabular-nums text-slate">
                  {listMoney(h.usdValue)}
                  {amount ? ` · ${amount} ${h.symbol}` : ""} · {compactMoney(h.liquidityUsd)} liq
                </p>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}