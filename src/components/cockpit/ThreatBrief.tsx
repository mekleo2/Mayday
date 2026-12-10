import { useState } from "react";
import { WEIGHTS, type Pad } from "@/lib/seat/constants";
import { poolRiskLabel } from "@/lib/seat/risk-engine";
import { blinkPageUrl, appOrigin } from "@/lib/seat/blink";
import { compactMoney, shortMint } from "@/components/cockpit/format";
import type { ScoredHolding, TriageResult } from "@/lib/seat/types";

const ROWS: { key: keyof typeof WEIGHTS; label: string }[] = [
  { key: "liquidityVelocity", label: "Liquidity change" },
  { key: "buySellCollapse", label: "Buy and sell pressure" },
  { key: "volumePrice", label: "Volume versus price" },
  { key: "liqFdv", label: "Liquidity versus value" },
  { key: "gtHolder", label: "Security and holders" },
];

function oneDecimal(n: number) {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(Math.trunc(rounded)) : rounded.toFixed(1);
}

function ratioPercent(part: number, whole: number) {
  const pct = (part / Math.max(1, whole)) * 100;
  if (Math.abs(pct) < 1) return `${pct.toFixed(2)}%`;
  return `${oneDecimal(pct)}%`;
}

function clock(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function soften(text: string, score: number, threshold: number) {
  if (/eject line|cover closed|tripwire|smart parachute|no ejection|distributing at|avionics/i.test(text)) {
    const rounded = Math.round(score);
    if (score >= threshold) {
      return `Risk score is ${rounded}, at or above your ${threshold} auto-exit threshold. Exit now or turn on Auto-Protect.`;
    }
    return `Risk score is ${rounded} (below your ${threshold} auto-exit threshold). Keep monitoring or turn on Auto-Protect.`;
  }
  return text;
}

export function ThreatBrief({
  holding,
  open,
  busy,
  triage,
  executor,
  ready,
  tapeNote,
  tokenCount,
  threshold,
  pad,
  onToggle,
  onGround,
}: {
  holding: ScoredHolding;
  open: boolean;
  busy: boolean;
  triage: TriageResult | null;
  executor: string | null;
  ready: boolean;
  tapeNote?: string | null;
  tokenCount: number;
  threshold: number;
  pad: Pad;
  onToggle: () => void;
  onGround: () => void;
}) {
  const scanned = holding.enriched !== false;
  const liquidityChange =
    holding.liquidity5mAgo > 0 ? (1 - holding.liquidityUsd / holding.liquidity5mAgo) * 100 : holding.priceChange5m;
  const metrics = scanned
    ? [
        `5m liquidity change: ${oneDecimal(liquidityChange)}% (${compactMoney(holding.liquidityUsd)})`,
        `5m activity: ${holding.buys5m} buys · ${holding.sells5m} sells`,
        `Liquidity / value: ${ratioPercent(holding.liquidityUsd, holding.fdv)}`,
        `Security score: ${Math.round(holding.gtScore)} / 100 · Top holder ${oneDecimal(holding.topHolderPct)}%`,
      ]
    : [`Balance ${compactMoney(holding.usdValue)} · Pool ${compactMoney(holding.liquidityUsd)}`, "Full risk score is still loading."];
  const updated = clock(holding.citedAt);

  return (
    <div>
      <button
        type="button"
        onClick={onGround}
        disabled={busy || !scanned}
        className="min-h-11 w-full rounded-xl border border-white/15 bg-[#191C22] text-sm font-semibold disabled:opacity-60"
      >
        {busy ? "Checking…" : scanned ? "Run AI Risk Check" : "Scanning…"}
      </button>
      {triage && (
        <div className="mt-3 rounded-xl bg-[#191C22] p-3">
          <p className="text-sm font-medium text-amber">
            {poolRiskLabel(holding)} · Suggested exit: {pad} ·{" "}
            {triage.groundedBy === "grok" ? "Grok" : "Local check"}
          </p>
          <p className="mt-2 text-sm leading-relaxed">{soften(triage.rationale, holding.score, threshold)}</p>
          <ul className="mt-3 space-y-1.5">
            {metrics.map((line) => (
              <li key={line} className="text-sm text-slate">
                {line}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-slate">
            Source: CoinGecko on-chain data{updated ? ` · Updated ${updated}` : ""}
          </p>
        </div>
      )}
      <BlinkShare mint={holding.mint} token={holding.symbol} pad={pad} score={scanned ? holding.score : null} />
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
          {scanned ? (
            <>
              <Spark points={holding.spark} hot={holding.verdict === "EJECT_NOW"} />
              <ul className="space-y-2">
                {ROWS.map((row) => {
                  const raw = holding.signals[row.key];
                  const shown = Math.round(raw);
                  const weighted = raw * WEIGHTS[row.key];
                  return (
                    <li key={row.key} className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-slate">
                        {row.label} · {Math.round(WEIGHTS[row.key] * 100)}%
                      </span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {shown}/100 <span className="text-slate">(+{weighted.toFixed(1)})</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <div className="space-y-2">
              <div className="h-14 animate-pulse rounded-lg bg-white/5" />
              <p className="text-sm text-slate">Scanning the five risk signals and the 5-minute price tape.</p>
            </div>
          )}
          <CopyLine label="Token" value={holding.mint} />
          <p className="text-sm text-slate">{ready ? "Auto-Protect is live and ready." : "Auto-Protect stays simulated until the executor and Jupiter are both set."}</p>
          {tapeNote && <p className="text-sm leading-relaxed text-slate">{tapeNote}</p>}
          {executor && <CopyLine label="Executor" value={executor} />}
          <p className="text-sm leading-relaxed text-slate">Data source: CoinGecko On-Chain · {tokenCount} tokens scanned</p>
        </div>
      )}
    </div>
  );
}

function BlinkShare({ mint, token, pad, score }: { mint: string; token: string; pad: Pad; score: number | null }) {
  const [copied, setCopied] = useState(false);
  const link =
    score == null
      ? `${appOrigin()}/blink?${new URLSearchParams({ mint, token, pad }).toString()}`
      : blinkPageUrl({ mint, token, pad, score });
  return (
    <div className="mt-4">
      <p className="text-sm font-medium">Share Rescue Blink</p>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          className="min-h-11 rounded-xl border border-white/10 bg-[#191C22] text-sm"
          onClick={() => {
            void navigator.clipboard.writeText(link).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            });
          }}
        >
          {copied ? "Copied Blink link" : "Copy Blink Link"}
        </button>
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/10 text-sm"
        >
          Preview Blink
        </a>
      </div>
    </div>
  );
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start justify-between gap-3">
      <p className="min-w-0 text-sm break-all text-slate">
        {label} <span className="font-mono text-hud">{shortMint(value)}</span>
      </p>
      <button
        type="button"
        className="shrink-0 text-xs text-slate"
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Spark({ points, hot }: { points: number[]; hot: boolean }) {
  const series = points.filter((point) => Number.isFinite(point));
  const min = series.length ? Math.min(...series) : 0;
  const max = series.length ? Math.max(...series) : 0;
  const relRange = max > 0 ? (max - min) / max : 0;
  const flat = series.length === 0 || max <= 0;
  const calm = !flat && relRange < 0.001;
  const bars = flat ? [0, 0, 0, 0, 0, 0] : series;
  return (
    <div>
      <p className="mb-1 text-[11px] text-slate">2h price (5m candles)</p>
      <div className="flex h-14 items-end gap-1" aria-hidden>
        {bars.map((point, index) => {
          const height = flat ? 12 : calm ? 50 : Math.min(100, Math.max(18, 18 + ((point - min) / (max - min)) * 82));
          return (
            <div
              key={`${point}-${index}`}
              className={`flex-1 rounded-sm ${flat ? "bg-white/20" : hot ? "bg-red/80" : "bg-emerald/70"}`}
              style={{ height: `${height}%` }}
            />
          );
        })}
      </div>
    </div>
  );
}
