import { Copy, Download, RefreshCw } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Bezel } from "@/components/cockpit/Bezel";
import { money } from "@/components/cockpit/format";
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
  return (
    <Bezel className="border-red p-4">
      <div className="hazard mb-3 h-2" />
      <p className="font-mono text-xs tracking-widest text-red">BLACK BOX</p>
      <h3 className="mt-1 text-lg font-semibold">
        {auto ? `Auto-Pilot rescued $${receipt.symbol}` : `Pulled the ripcord on $${receipt.symbol}`}
      </h3>
      <p className="mt-2 font-mono text-2xl text-emerald">
        Saved {money(saved)} ({saved >= 0 ? "+" : ""}
        {receipt.savedPct}% vs holding)
      </p>
      <p className="mt-1 text-sm leading-relaxed text-hud">
        Landed in {receipt.pad}. Holding would be {money(held)}.
        {receipt.liveLandedUsd != null ? ` Pad mark now ${money(receipt.liveLandedUsd)}.` : ""}
      </p>
      <p className="mt-2 font-mono text-xs leading-relaxed text-slate">
        {receipt.at}
        <br />
        {receipt.note}
      </p>
      {deltaNote && <p className="mt-2 font-mono text-xs leading-relaxed text-amber">{deltaNote}</p>}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 border border-cyan font-mono text-xs text-cyan"
        >
          <Copy className="size-3" aria-hidden />
          {copied ? "COPIED" : "COPY SQUADRON BLINK"}
        </button>
        <button
          type="button"
          onClick={() => downloadCard(receipt)}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 border border-line font-mono text-xs text-hud"
        >
          <Download className="size-3" aria-hidden />
          SAVE PNG
        </button>
      </div>
      {!receipt.demo && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={busy}
          className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 border border-amber font-mono text-xs text-amber disabled:opacity-60"
        >
          <RefreshCw className="size-3" aria-hidden />
          {busy ? "REFRESHING" : "REFRESH LIVE DELTA"}
        </button>
      )}
      {receipt.solscan && (
        <a
          href={receipt.solscan}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex min-h-11 w-full items-center justify-center border border-cyan font-mono text-xs text-cyan"
        >
          VIEW ON SOLSCAN
        </a>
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
        className="mt-2 inline-flex min-h-11 w-full items-center justify-center border border-line font-mono text-xs text-hud"
      >
        OPEN SQUADRON PAGE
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
