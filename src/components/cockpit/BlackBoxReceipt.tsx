import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Bezel } from "@/components/cockpit/Bezel";
import { money } from "@/components/cockpit/format";
import { dialBlinkUrl, rescueActionUrl } from "@/lib/seat/blink";
import type { Receipt } from "@/lib/seat/types";

export function BlackBoxReceipt({
  receipt,
  copied,
  busy,
  deltaNote,
  onCopy,
  onRefresh,
}: {
  receipt: Receipt;
  copied: boolean;
  busy: boolean;
  deltaNote: string | null;
  onCopy: () => void;
  onRefresh: () => void;
}) {
  const saved = receipt.liveSavedUsd ?? receipt.savedUsd;
  const held = receipt.liveHeldUsd ?? receipt.heldCounterfactualUsd;
  const auto = receipt.note.startsWith("AUTO-PILOT RESCUE");
  const [blinkCopied, setBlinkCopied] = useState(false);
  const dial = dialBlinkUrl(
    rescueActionUrl({
      mint: receipt.mint,
      token: receipt.symbol,
      pad: receipt.pad,
      score: receipt.score,
      saved: receipt.savedUsd,
      id: receipt.id,
    }),
  );
  const shareText = `Mayday rescued $${receipt.symbol} into ${receipt.pad}. ${dial}`;
  return (
    <Bezel className="border-emerald/40 bg-emerald/10 p-4">
      <p className="text-sm font-medium text-emerald">Rescue complete</p>
      <h3 className="mt-1 text-lg font-semibold">
        {auto ? `Auto-Protect sold ${receipt.symbol}` : `You exited ${receipt.symbol}`}
      </h3>
      <p className="mt-1 text-sm text-slate">Landed in {receipt.pad}</p>
      <p className="mt-2 font-mono text-2xl tabular-nums text-emerald">
        Saved {money(saved)} ({saved >= 0 ? "+" : ""}
        {receipt.savedPct}% vs holding)
      </p>
      <p className="mt-1 text-sm leading-relaxed text-slate">
        Holding would be {money(held)}.
        {receipt.liveLandedUsd != null ? ` That asset is now ${money(receipt.liveLandedUsd)}.` : ""}
      </p>
      {receipt.solscan && (
        <a href={receipt.solscan} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex text-sm text-emerald">
          View transaction on Solscan
        </a>
      )}
      <p className="mt-2 font-mono text-xs leading-relaxed text-slate">
        {receipt.at}
        <br />
        {receipt.note}
      </p>
      {deltaNote && <p className="mt-2 text-sm text-amber">{deltaNote}</p>}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(dial).then(() => {
              setBlinkCopied(true);
              window.setTimeout(() => setBlinkCopied(false), 1600);
            });
          }}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/10 text-sm"
        >
          {blinkCopied || copied ? "Copied Blink link" : "Copy Rescue Blink"}
        </button>
        <a
          href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/10 text-sm"
        >
          Share on X
        </a>
      </div>
      <button
        type="button"
        onClick={() => downloadCard(receipt)}
        className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/10 text-sm"
      >
        <Download className="size-3" aria-hidden />
        Save image
      </button>
      {!receipt.demo && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={busy}
          className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/10 text-sm disabled:opacity-60"
        >
          <RefreshCw className="size-3" aria-hidden />
          {busy ? "Refreshing" : "Refresh saved amount"}
        </button>
      )}
      <Link
        to="/eject/$id"
        params={{ id: receipt.id }}
        search={{
          token: receipt.symbol,
          saved: receipt.savedUsd,
          pad: receipt.pad,
          score: receipt.score,
          mint: receipt.mint,
        }}
        className="mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-white/5 text-sm"
      >
        Open share page
      </Link>
    </Bezel>
  );
}

function downloadCard(receipt: Receipt) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const g = canvas.getContext("2d");
  if (!g) return;
  g.fillStyle = "#05070A";
  g.fillRect(0, 0, 1200, 630);
  for (let x = -40; x < 1280; x += 28) {
    g.fillStyle = "#FF2A3B";
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + 14, 0);
    g.lineTo(x - 20, 36);
    g.lineTo(x - 34, 36);
    g.closePath();
    g.fill();
  }
  g.fillStyle = "#05070A";
  g.fillRect(0, 36, 1200, 594);
  g.fillStyle = "#FF2A3B";
  g.font = "600 22px sans-serif";
  g.fillText("BLACK BOX  ·  MAYDAY", 56, 110);
  g.fillStyle = "#F1F5F9";
  g.font = "600 42px sans-serif";
  g.fillText(`Pulled the ripcord on $${receipt.symbol}`, 56, 180);
  g.fillStyle = "#00E676";
  g.font = "600 64px monospace";
  g.fillText(`Saved $${receipt.savedUsd}  (+${receipt.savedPct}%)`, 56, 280);
  g.fillStyle = "#F1F5F9";
  g.font = "500 28px sans-serif";
  g.fillText(`Landed in ${receipt.pad}   ·   holding would be $${receipt.heldCounterfactualUsd}`, 56, 350);
  g.fillStyle = "#94A3B8";
  g.font = "400 22px monospace";
  g.fillText(receipt.at, 56, 430);
  g.fillText(receipt.demo ? "DEMO ROUTE  ·  NOT A BROADCAST TX" : "JUPITER SWAP V2  ·  SIGNED EXIT", 56, 470);
  g.fillStyle = "#00E5FF";
  g.fillText(`SCORE ${receipt.score}`, 56, 540);
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = `mayday-${receipt.symbol}.png`;
  link.click();
}
