import type { Pad } from "@/lib/seat/constants";
import type { RwaChanges } from "@/lib/seat/parachute";

type Phase = "idle" | "arming" | "slip1" | "slip3" | "slip5" | "signing" | "done";

const PAD_COPY: Record<Pad, string> = {
  USDC: "US Dollar",
  GLDx: "Gold",
  SPYx: "S&P 500",
  NVDAx: "Nvidia",
};

export function EjectorSwitch({
  suggested,
  usdcSafe,
  coverOpen,
  phase,
  canPull,
  overrideArmed,
  slipLabel,
  rwa,
  onPad,
  onUsdc,
  onFlip,
  onPull,
  part = "all",
  manualExitPct,
  onManualExitPct,
  sellEstimate,
  manualExitNote,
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
  part?: "pads" | "manual" | "all";
  manualExitPct?: 25 | 50 | 75 | 100;
  onManualExitPct?: (pct: 25 | 50 | 75 | 100) => void;
  sellEstimate?: string | null;
  manualExitNote?: string | null;
}) {
  const confirm = coverOpen && (canPull || overrideArmed);
  const exitUnlocked = coverOpen || canPull;
  const exitLabel = confirm
    ? manualExitPct && manualExitPct < 100
      ? `Confirm manual exit (${manualExitPct}%)`
      : "Confirm manual exit"
    : canPull
      ? "Confirm manual exit"
      : "Unlock manual exit";
  const pads = part !== "manual" && (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">Exit into</h3>
        <button type="button" onClick={onUsdc} className="text-sm text-slate">
          <span className={`mr-2 inline-block size-2 rounded-full ${usdcSafe ? "bg-emerald" : "bg-white/20"}`} aria-hidden />
          US-safe (USDC only)
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["USDC", "GLDx", "SPYx", "NVDAx"] as Pad[]).map((item) => {
          const active = suggested === item;
          const change = rwa[item];
          const down = change < 0;
          const showChange = Math.abs(change) >= 0.05;
          return (
            <button
              key={item}
              type="button"
              onClick={() => onPad(item)}
              className={`min-h-16 rounded-xl px-3 py-2 text-left ${active ? "bg-white text-[#090A0C]" : "bg-[#191C22] text-hud"}`}
            >
              <span className="block text-sm font-semibold">{item}</span>
              <span className={`block text-xs ${active ? "text-[#090A0C]/70" : "text-slate"}`}>{PAD_COPY[item]}</span>
              {showChange && (
                <span className={`mt-1 block font-mono text-xs tabular-nums ${active ? "text-[#090A0C]/70" : down ? "text-red" : "text-emerald"}`}>
                  {change > 0 ? "+" : ""}
                  {change.toFixed(1)}%
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
  const manual = part !== "pads" && (
    <div className={part === "manual" ? "border-t border-white/10 pt-5" : "mt-4"}>
      {exitUnlocked && onManualExitPct && manualExitPct && (
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex rounded-full bg-[#191C22] p-0.5">
            {([25, 50, 75, 100] as const).map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={phase !== "idle"}
                onClick={() => onManualExitPct(pct)}
                className={`min-h-8 rounded-full px-2.5 text-xs ${manualExitPct === pct ? "bg-white font-medium text-[#090A0C]" : "text-slate"}`}
              >
                {pct}%
              </button>
            ))}
          </div>
          {sellEstimate && <span className="font-mono text-xs tabular-nums text-slate">{sellEstimate}</span>}
        </div>
      )}
      <button
        type="button"
        onClick={confirm ? onPull : onFlip}
        disabled={confirm && phase !== "idle"}
        className="min-h-11 w-full rounded-xl bg-red/15 text-sm font-medium text-red disabled:opacity-50"
      >
        {exitLabel}
      </button>
      {manualExitNote && <p className="mt-2 text-sm text-amber">{manualExitNote}</p>}
      <p className="mt-2 text-sm text-slate">
        {overrideArmed
          ? "Manual exit is unlocked. You sign the swap."
          : canPull
            ? "Risk is high. Confirm to exit. You sign in your wallet."
            : "Available when risk is high, or unlock a manual exit."}
        {phase !== "idle" ? ` ${slipLabel}` : ""}
      </p>
    </div>
  );
  return (
    <div className={part === "manual" ? "" : "border-t border-white/10 pt-5"}>
      {pads}
      {manual}
    </div>
  );
}
