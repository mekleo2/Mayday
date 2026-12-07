import { ENDPOINTS, WEIGHTS } from "@/lib/seat/constants";
import { shortMint } from "@/components/cockpit/format";
import type { ScoredHolding, TriageResult } from "@/lib/seat/types";

const ROWS: { key: keyof typeof WEIGHTS; label: string; endpoint: string }[] = [
  { key: "liquidityVelocity", label: "Liquidity velocity", endpoint: ENDPOINTS.ohlcv },
  { key: "buySellCollapse", label: "5m vs 1h buy/sell", endpoint: ENDPOINTS.pools },
  { key: "volumePrice", label: "Volume-price divergence", endpoint: ENDPOINTS.ohlcv },
  { key: "liqFdv", label: "Liquidity / FDV stress", endpoint: ENDPOINTS.pools },
  { key: "gtHolder", label: "GT + holder decay", endpoint: ENDPOINTS.gt },
];

function endpointFor(template: string, mint: string, pool: string) {
  const path = template.replaceAll("{mint}", mint).replaceAll("{pool}", pool);
  return template.includes("ohlcv") ? `${path}?aggregate=5&limit=24` : path;
}

export function ThreatBrief({
  holding,
  open,
  busy,
  triage,
  executor,
  ready,
  cite,
  onToggle,
  onGround,
}: {
  holding: ScoredHolding;
  open: boolean;
  busy: boolean;
  triage: TriageResult | null;
  executor: string | null;
  ready: boolean;
  cite: string | null;
  onToggle: () => void;
  onGround: () => void;
}) {
  return (
    <div className="border-t border-white/10 pt-5">
      <button
        type="button"
        onClick={onGround}
        disabled={busy}
        className="min-h-11 w-full rounded-xl border border-white/15 bg-[#191C22] text-sm font-semibold disabled:opacity-60"
      >
        {busy ? "Checking…" : "Run AI Risk Check"}
      </button>
      {triage && (
        <div className="mt-3 rounded-xl bg-[#191C22] p-3">
          <p className="text-sm font-medium text-amber">
            {triage.verdict === "EJECT_NOW" ? "High risk" : triage.verdict === "WATCH" ? "Watch" : "Safe"} · exit into{" "}
            {triage.landingPad} · {triage.groundedBy === "grok" ? "Grok" : "Local check"}
          </p>
          <p className="mt-2 text-sm leading-relaxed">{triage.rationale}</p>
          <ul className="mt-3 space-y-2">
            {triage.citations.map((c) => (
              <li key={c.metric} className="text-xs text-slate">
                {c.metric}: {c.value}
                <span className="mt-1 block overflow-x-auto font-mono whitespace-nowrap">{c.sourceEndpoint}</span>
                <span className="block font-mono">{c.timestamp}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <button
        type="button"
        onClick={onToggle}
        className="mt-4 flex min-h-11 w-full items-center justify-between text-left text-sm text-slate"
      >
        <span>Risk breakdown and technical details</span>
        <span aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-4">
          <Spark points={holding.spark} hot={holding.verdict === "EJECT_NOW"} />
          <p className="text-sm text-slate">
            Pool <span className="font-mono">{shortMint(holding.pool)}</span> · 5m buys/sells{" "}
            <span className="font-mono tabular-nums">
              {holding.buys5m}/{holding.sells5m}
            </span>{" "}
            · 5m change <span className="font-mono tabular-nums">{holding.priceChange5m}%</span>
          </p>
          <ul className="space-y-3">
            {ROWS.map((row) => (
              <li key={row.key}>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-slate">
                    {row.label} · {Math.round(WEIGHTS[row.key] * 100)}%
                  </span>
                  <span className="font-mono tabular-nums">{Math.round(holding.signals[row.key])}</span>
                </div>
                <span className="mt-1 block overflow-x-auto font-mono text-xs whitespace-nowrap text-slate">
                  {endpointFor(row.endpoint, holding.mint, holding.pool)}
                </span>
                <span className="block font-mono text-xs text-slate">{holding.citedAt}</span>
              </li>
            ))}
          </ul>
          <p className="overflow-x-auto font-mono text-xs whitespace-nowrap text-slate">Mint {holding.mint}</p>
          <p className="text-sm text-slate">
            {ready ? "Auto-Pilot live and ready" : "Auto-Pilot is simulated until the executor and Jupiter are both set"}
          </p>
          {executor && <p className="overflow-x-auto font-mono text-xs whitespace-nowrap text-slate">Executor {executor}</p>}
          {cite && <p className="overflow-x-auto font-mono text-xs whitespace-nowrap text-slate">{cite}</p>}
        </div>
      )}
    </div>
  );
}

function Spark({ points, hot }: { points: number[]; hot: boolean }) {
  const max = Math.max(...points, 1);
  return (
    <div className="flex h-14 items-end gap-1" aria-hidden>
      {points.map((p, i) => (
        <div
          key={`${p}-${i}`}
          className={`flex-1 rounded-sm ${hot ? "bg-red/80" : "bg-emerald/70"}`}
          style={{ height: `${Math.max(8, (p / max) * 100)}%` }}
        />
      ))}
    </div>
  );
}
