import { AlertTriangle } from "lucide-react";
import { Bezel } from "@/components/cockpit/Bezel";
import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import type { RwaChanges } from "@/lib/seat/parachute";

type Phase = "idle" | "arming" | "slip1" | "slip3" | "slip5" | "signing" | "done";

const RWA_ORDER: (keyof RwaChanges)[] = ["NVDAx", "SPYx", "GLDx", "USDC"];

export function EjectorSwitch({
  suggested,
  usdcSafe,
  coverOpen,
  phase,
  canPull,
  overrideArmed,
  slipLabel,
  rwa,
  rwaLive,
  onPad,
  onUsdc,
  onFlip,
  onPull,
}: {
  suggested: Pad;
  usdcSafe: boolean;
  coverOpen: boolean;
  phase: Phase;
  canPull: boolean;
  overrideArmed: boolean;
  slipLabel: string;
  rwa: RwaChanges;
  rwaLive: boolean;
  onPad: (pad: Pad) => void;
  onUsdc: () => void;
  onFlip: () => void;
  onPull: () => void;
}) {
  const pad = LANDING_PADS[suggested];
  return (
    <Bezel className="p-4">
      <h3 className="mb-2 font-mono text-xs tracking-widest text-slate">
        SMART PARACHUTE · {rwaLive ? "LIVE 24h" : "ARCHIVED 24h"}
      </h3>
      <div className="mb-3 grid grid-cols-2 gap-2">
        {RWA_ORDER.map((ticker) => {
          const value = rwa[ticker];
          const down = value < 0;
          return (
            <div key={ticker} className="border border-line bg-void px-2 py-2">
              <p className="font-mono text-xs text-slate">{ticker} 24h</p>
              <p className={`font-mono text-sm ${down ? "text-red" : "text-emerald"}`}>
                {value > 0 ? "+" : ""}
                {value.toFixed(1)}%
              </p>
            </div>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["USDC", "GLDx", "SPYx", "NVDAx"] as Pad[]).map((item) => {
          const active = suggested === item;
          return (
            <button
              key={item}
              type="button"
              onClick={() => onPad(item)}
              className={`min-h-11 border px-2 text-left ${active ? "border-emerald bg-emerald text-void" : "border-line bg-void text-hud"}`}
            >
              <span className="block font-semibold">{item}</span>
              <span className={`block font-mono text-xs ${active ? "text-void" : "text-slate"}`}>
                {LANDING_PADS[item].standard}
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 font-mono text-xs text-slate">{pad.name}</p>
      <p className="overflow-x-auto font-mono text-xs whitespace-nowrap text-cyan">{pad.mint}</p>
      <button
        type="button"
        onClick={onUsdc}
        className={`mt-2 min-h-11 w-full border font-mono text-xs ${usdcSafe ? "border-emerald text-emerald" : "border-line text-hud"}`}
      >
        {usdcSafe ? "US-SAFE USDC LOCKED" : "GLOBAL / US-SAFE USDC"}
      </button>

      <div className="relative mt-4">
        {overrideArmed && (
          <p className="mb-2 border border-amber px-2 py-1 text-center font-mono text-xs tracking-wide text-amber">
            MANUAL OVERRIDE ARMED
          </p>
        )}
        {!coverOpen && (
          <button
            type="button"
            onClick={onFlip}
            className="guard relative z-10 flex min-h-16 w-full items-center justify-center border border-red font-semibold tracking-widest text-hud"
          >
            FLIP SAFETY COVER
          </button>
        )}
        {coverOpen && (
          <button
            type="button"
            onClick={onPull}
            disabled={!canPull || phase !== "idle"}
            className="pull flex min-h-16 w-full items-center justify-center border border-red font-semibold tracking-widest disabled:opacity-50"
          >
            PULL MAYDAY
          </button>
        )}
      </div>
      <p className="mt-2 flex items-center gap-2 font-mono text-xs text-amber" aria-live="polite">
        <AlertTriangle className="size-3 shrink-0" aria-hidden />
        {overrideArmed ? "MANUAL OVERRIDE ARMED — YOU SIGN THE ROUTE" : canPull ? slipLabel : "COVER STAYS SAFE UNTIL EJECT_NOW"}
      </p>
      {phase !== "idle" && (
        <ol className="mt-2 grid grid-cols-3 gap-2 font-mono text-xs">
          <Tier label="100 BPS" hot={phase !== "arming"} />
          <Tier label="300 BPS" hot={phase === "slip3" || phase === "slip5" || phase === "signing" || phase === "done"} />
          <Tier
            label="500 BPS"
            hot={phase === "slip5" || phase === "signing" || phase === "done"}
            landed={phase === "done" || phase === "signing" || phase === "slip5"}
          />
        </ol>
      )}
    </Bezel>
  );
}

function Tier({ label, hot, landed }: { label: string; hot: boolean; landed?: boolean }) {
  return (
    <li className={`border px-2 py-2 text-center ${landed ? "border-emerald text-emerald" : hot ? "border-amber text-amber" : "border-line text-slate"}`}>
      {label}
    </li>
  );
}
