import { ENDPOINTS, WEIGHTS } from "@/lib/seat/constants";
import { Bezel } from "@/components/cockpit/Bezel";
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

function tone(v: ScoredHolding["verdict"]) {
  if (v === "EJECT_NOW") return "text-red border-red";
  if (v === "WATCH") return "text-amber border-amber";
  return "text-emerald border-emerald";
}

export function ThreatBrief({
  holding,
  open,
  busy,
  triage,
  onToggle,
  onGround,
}: {
  holding: ScoredHolding;
  open: boolean;
  busy: boolean;
  triage: TriageResult | null;
  onToggle: () => void;
  onGround: () => void;
}) {
  return (
    <Bezel className="p-4">
      <div className="mb-3 flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs text-cyan">SELECTED</p>
          <h3 className="text-xl font-semibold">${holding.symbol}</h3>
          <p className="overflow-x-auto font-mono text-xs whitespace-nowrap text-slate">{holding.mint}</p>
        </div>
        <p className={`shrink-0 border px-2 py-1 font-mono text-xs ${tone(holding.verdict)}`}>SCORE {holding.score}</p>
      </div>
      <Spark points={holding.spark} hot={holding.verdict === "EJECT_NOW"} />
      <p className="mt-2 font-mono text-xs text-slate">
        Pool {shortMint(holding.pool)} · 5m {holding.buys5m}/{holding.sells5m} buy/sell · Δ{" "}
        {holding.priceChange5m}% · cited {holding.citedAt}
      </p>
      <button type="button" onClick={onToggle} className="mt-3 min-h-11 font-mono text-xs text-cyan">
        {open ? "HIDE" : "SHOW"} THREAT BRIEFING
      </button>
      {open && (
        <ul className="mt-2 space-y-2 border border-line bg-void p-3">
          {ROWS.map((row) => (
            <li key={row.key} className="font-mono text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate">
                  {row.label} · {Math.round(WEIGHTS[row.key] * 100)}%
                </span>
                <span className="text-cyan">{Math.round(holding.signals[row.key])}</span>
              </div>
              <span className="mt-1 block overflow-x-auto font-mono whitespace-nowrap text-slate">
                {endpointFor(row.endpoint, holding.mint, holding.pool)}
              </span>
              <span className="block text-slate">{holding.citedAt}</span>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={onGround}
        disabled={busy}
        className="mt-3 min-h-11 w-full border border-cyan bg-void font-mono text-xs tracking-widest text-cyan disabled:opacity-60"
      >
        {busy ? "GROUNDING…" : "RUN GROUNDED TRIAGE"}
      </button>
      {triage && (
        <div className="mt-3 border border-line p-3">
          <p className="font-mono text-xs text-amber">
            {triage.verdict} → {triage.landingPad} · {triage.groundedBy === "grok" ? "GROK" : "DETERMINISTIC"}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-hud">{triage.rationale}</p>
          <ul className="mt-2 space-y-2">
            {triage.citations.map((c) => (
              <li key={c.metric} className="font-mono text-xs text-slate">
                {c.metric}: {c.value}
                <span className="mt-1 block overflow-x-auto font-mono whitespace-nowrap text-cyan">{c.sourceEndpoint}</span>
                <span className="block">{c.timestamp}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Bezel>
  );
}

function Spark({ points, hot }: { points: number[]; hot: boolean }) {
  const max = Math.max(...points, 1);
  return (
    <div className="flex h-16 items-end gap-1" aria-hidden>
      {points.map((p, i) => (
        <div
          key={`${p}-${i}`}
          className={`flex-1 ${hot ? "bg-red" : "bg-cyan"}`}
          style={{ height: `${Math.max(8, (p / max) * 100)}%` }}
        />
      ))}
    </div>
  );
}
