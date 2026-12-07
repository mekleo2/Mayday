import { useEffect, useRef, useState } from "react";
import { shortMint } from "@/components/cockpit/format";

export function CockpitHeader({
  replay,
  live,
  wallet,
  demo,
  reconnecting,
  onReplay,
  onConnect,
  onDemo,
  onDisconnect,
  onSwitch,
}: {
  clock: string;
  replay: boolean;
  live: boolean;
  scanning: boolean;
  wallet: string | null;
  demo: boolean;
  reconnecting?: boolean;
  onReplay: () => void;
  onConnect: () => void;
  onDemo: () => void;
  onDisconnect?: () => void;
  onSwitch?: () => void;
}) {
  const status = demo || !live ? "Demo" : "Live";
  const dot = demo || !live ? "bg-amber" : "bg-emerald";
  const connected = Boolean(wallet && !demo);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  useEffect(() => {
    if (!connected) setOpen(false);
  }, [connected]);

  async function copyAddress() {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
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
          className={`min-h-10 rounded-full px-3 text-sm ${demo ? "bg-white/10 text-hud" : "bg-white/5 text-hud"}`}
        >
          Try demo
        </button>
        {connected ? (
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-semibold text-[#090A0C]"
              aria-expanded={open}
              aria-haspopup="menu"
            >
              {shortMint(wallet!)}
            </button>
            {open && (
              <div
                role="menu"
                className="absolute right-0 z-30 mt-2 w-44 rounded-xl border border-white/10 bg-[#12151A] p-1 shadow-lg"
              >
                <button type="button" role="menuitem" onClick={() => void copyAddress()} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white/5">
                  {copied ? "Copied" : "Copy address"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onSwitch?.();
                  }}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white/5"
                >
                  Switch wallet
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onDisconnect?.();
                  }}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm text-red hover:bg-white/5"
                >
                  Disconnect
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onConnect}
            className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-semibold text-[#090A0C]"
          >
            {reconnecting ? "Reconnecting…" : "Connect wallet"}
          </button>
        )}
      </div>
    </div>
  );
}
