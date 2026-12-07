import { Radio, Wallet } from "lucide-react";
import { shortMint } from "@/components/cockpit/format";

export function CockpitHeader({
  clock,
  replay,
  live,
  scanning,
  wallet,
  demo,
  onReplay,
  onConnect,
  onDemo,
}: {
  clock: string;
  replay: boolean;
  live: boolean;
  scanning: boolean;
  wallet: string | null;
  demo: boolean;
  onReplay: () => void;
  onConnect: () => void;
  onDemo: () => void;
}) {
  return (
    <header className="bezel mb-4 px-4 py-3">
      <span className="tick tick-tr" aria-hidden />
      <span className="tick tick-bl" aria-hidden />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-mono text-xs tracking-widest text-cyan">SOLANA · LONG TAIL · AVIONICS</p>
          <h1 className="text-2xl font-semibold tracking-wide text-hud sm:text-3xl">MAYDAY</h1>
          <p className="font-mono text-xs text-slate">{clock} · STRUCTURAL FAILURE DESK</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 border px-2 py-1 font-mono text-xs ${live ? "border-emerald text-emerald" : "border-amber text-amber"}`}
          >
            <Radio className="size-3" aria-hidden />
            {scanning ? "SCANNING" : live ? "LIVE COINGECKO" : "ARCHIVED DEMO"}
          </span>
          <button
            type="button"
            onClick={onReplay}
            className={`min-h-11 border px-3 font-mono text-xs tracking-wide ${replay ? "border-red bg-red text-void" : "border-line bg-elevated text-hud"}`}
          >
            {replay ? "REPLAY ARMED" : "REPLAY HISTORICAL RUG"}
          </button>
          <button
            type="button"
            onClick={onDemo}
            disabled={scanning}
            className={`min-h-11 border px-3 font-mono text-xs tracking-wide disabled:opacity-60 ${demo ? "border-amber text-amber" : "border-line bg-elevated text-hud"}`}
          >
            DEMO WALLET
          </button>
          <button
            type="button"
            onClick={onConnect}
            disabled={scanning}
            className="inline-flex min-h-11 items-center gap-2 border border-line bg-elevated px-3 font-mono text-xs text-hud disabled:opacity-60"
          >
            <Wallet className="size-4 text-cyan" aria-hidden />
            {scanning ? "SCANNING" : wallet && !demo ? shortMint(wallet) : "CONNECT WALLET"}
          </button>
        </div>
      </div>
    </header>
  );
}