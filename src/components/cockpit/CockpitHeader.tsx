import { shortMint } from "@/components/cockpit/format";

export function CockpitHeader({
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
  const status = scanning ? "Scanning" : demo || !live ? "Demo" : "Live";
  const dot = demo || !live ? "bg-amber" : "bg-emerald";
  return (
    <header className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight">Mayday</h1>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2 py-0.5 text-xs text-slate">
            <span className={`size-1.5 rounded-full ${dot}`} aria-hidden />
            {status}
          </span>
        </div>
        <p className="mt-1 text-sm text-slate">24/7 rug protection for Solana</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {demo && (
          <button
            type="button"
            onClick={onReplay}
            className={`min-h-10 rounded-full px-3 text-sm ${replay ? "bg-red/15 text-red" : "bg-white/5 text-slate"}`}
          >
            {replay ? "Replay on" : "Replay rug"}
          </button>
        )}
        <button
          type="button"
          onClick={onDemo}
          disabled={scanning}
          className={`min-h-10 rounded-full px-3 text-sm disabled:opacity-50 ${demo ? "bg-white/10 text-hud" : "bg-white/5 text-hud"}`}
        >
          Try demo
        </button>
        <button
          type="button"
          onClick={onConnect}
          disabled={scanning}
          className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-semibold text-[#090A0C] disabled:opacity-50"
        >
          {scanning ? "Scanning…" : wallet && !demo ? shortMint(wallet) : "Connect wallet"}
        </button>
      </div>
    </header>
  );
}
