import { Radar } from "lucide-react";
import { Bezel } from "@/components/cockpit/Bezel";
import { money } from "@/components/cockpit/format";
import type { ScoredHolding } from "@/lib/seat/types";

function tone(v: ScoredHolding["verdict"]) {
  if (v === "EJECT_NOW") return "text-red border-red";
  if (v === "WATCH") return "text-amber border-amber";
  return "text-emerald border-emerald";
}

function bar(v: ScoredHolding["verdict"]) {
  if (v === "EJECT_NOW") return "bg-red";
  if (v === "WATCH") return "bg-amber";
  return "bg-emerald";
}

export function RiskRadar({
  holdings,
  selectedId,
  onSelect,
}: {
  holdings: ScoredHolding[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <Bezel>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-widest">
          <Radar className="size-4 text-cyan" aria-hidden />
          WALLET RISK RADAR
        </h2>
        <span className="font-mono text-xs text-slate">{holdings.length} SPL</span>
      </div>
      <ul>
        {holdings.map((h) => {
          const active = h.id === selectedId;
          return (
            <li key={h.id}>
              <button
                type="button"
                onClick={() => onSelect(h.id)}
                className={`flex w-full flex-col gap-2 border-b border-line px-4 py-3 text-left ${active ? "bg-elevated" : "bg-transparent"}`}
              >
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">${h.symbol}</p>
                    <p className="font-mono text-xs text-slate">{h.name}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-lg">{h.score}</p>
                    <p className={`inline-block border px-1 font-mono text-xs ${tone(h.verdict)}`}>
                      {h.verdict.replace("_", " ")}
                    </p>
                  </div>
                </div>
                <div className="h-1.5 bg-void">
                  <div className={`h-full ${bar(h.verdict)}`} style={{ width: `${h.score}%` }} />
                </div>
                <p className="font-mono text-xs text-slate">
                  {money(h.usdValue)} · liq {money(h.liquidityUsd)}
                </p>
              </button>
            </li>
          );
        })}
      </ul>
    </Bezel>
  );
}
