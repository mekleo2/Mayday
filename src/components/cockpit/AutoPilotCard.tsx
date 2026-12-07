import { useEffect, useMemo, useState } from "react";
import { Bezel } from "@/components/cockpit/Bezel";
import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import { armAutoPilot, armAutoPilotBatch, disarmAutoPilot, readAutoPilot, triggerAutoPilot } from "@/lib/seat/autopilot.functions";
import type { AutoPilotStatus, AutoPilotView } from "@/lib/seat/autopilot.types";
import { TOKEN_PROGRAM_ID_STR, delegationBlockReason } from "@/lib/seat/delegate-policy";
import type { RwaChanges } from "@/lib/seat/parachute";
import type { Holding, Receipt } from "@/lib/seat/types";

type Busy = "arm" | "arm-all" | "arm-selected" | "disarm" | "drill" | null;

function messageOf(err: unknown) {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object" && err && "message" in err) return String((err as { message: unknown }).message);
  return "Auto-Pilot request failed.";
}

function nonceKey(id: string) {
  return `ejector-autopilot:${id}`;
}

function armableHoldings(holdings: Holding[]) {
  const seen = new Set<string>();
  const out: Holding[] = [];
  for (const holding of holdings) {
    if (seen.has(holding.mint) || delegationBlockReason(holding.mint)) continue;
    seen.add(holding.mint);
    out.push(holding);
  }
  return out;
}

export function AutoPilotCard({
  holding,
  holdings,
  pad,
  threshold,
  wallet,
  demo,
  usdcSafe,
  rwa,
  rwaLive,
  disabled,
  signVersioned,
  onRescue,
  onNote,
}: {
  holding: Holding;
  holdings: Holding[];
  pad: Pad;
  threshold: number;
  wallet: string | null;
  demo: boolean;
  usdcSafe: boolean;
  rwa: RwaChanges;
  rwaLive: boolean;
  disabled: boolean;
  signVersioned: (tx: unknown) => Promise<{ serialize: () => Uint8Array }>;
  onRescue: (receipt: Receipt) => void;
  onNote: (note: string) => void;
}) {
  const [guard, setGuard] = useState<AutoPilotView | null>(null);
  const [roster, setRoster] = useState<Record<string, AutoPilotStatus>>({});
  const [rosterReady, setRosterReady] = useState(false);
  const [executor, setExecutor] = useState<string | null>(null);
  const [broadcastReady, setBroadcastReady] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const blocked = delegationBlockReason(holding.mint);
  const armed = guard?.status === "ARMED";
  const armable = useMemo(() => armableHoldings(holdings), [holdings]);
  const mintKey = armable.map((row) => row.mint).join("|");
  const ranked = useMemo(() => [...armable].sort((a, b) => b.usdValue - a.usdValue), [armable]);
  const top = ranked.slice(0, 8);
  const unarmedTop = top.filter((row) => roster[row.mint] !== "ARMED" && roster[row.mint] !== "EXECUTING");
  const watched = armable.filter((row) => roster[row.mint] === "ARMED" || roster[row.mint] === "EXECUTING").length;
  const inFlight = guard?.status === "EXECUTING";

  useEffect(() => {
    if (!wallet) {
      setGuard(null);
      setRoster({});
      setRosterReady(false);
      return;
    }
    let cancel = false;
    setError(null);
    setRosterReady(false);
    const mints = Array.from(new Set([holding.mint, ...armable.map((row) => row.mint)]));
    Promise.all(mints.map((mint) => readAutoPilot({ data: { walletAddress: wallet, mint } }).catch(() => null)))
      .then((boards) => {
        if (cancel) return;
        const next: Record<string, AutoPilotStatus> = {};
        boards.forEach((board, index) => {
          const mint = mints[index];
          if (!board) return;
          if (board.guard) next[mint] = board.guard.status;
          if (board.executorPublicKey) {
            setExecutor(board.executorPublicKey);
            setBroadcastReady(board.broadcastReady);
            setMismatch(board.pubkeyMismatch);
          }
          if (mint === holding.mint) setGuard(board.guard);
        });
        setRoster(next);
        setRosterReady(true);
      })
      .catch(() => {
        if (!cancel) setError("Guard status unavailable.");
      });
    return () => {
      cancel = true;
    };
  }, [wallet, holding.mint, mintKey]);

  function padFor(row: Holding): Pad {
    if (usdcSafe || row.mint !== holding.mint) return "USDC";
    return pad;
  }

  async function arm() {
    if (!wallet) {
      onNote("Connect a wallet or use Demo Wallet before arming Auto-Pilot.");
      return;
    }
    if (blocked) {
      setError(blocked);
      return;
    }
    setBusy("arm");
    setError(null);
    try {
      const board = await readAutoPilot({ data: { walletAddress: wallet, mint: holding.mint } });
      setExecutor(board.executorPublicKey);
      setBroadcastReady(board.broadcastReady);
      setMismatch(board.pubkeyMismatch);
      let decimals = 6;
      let tokenProgramId = TOKEN_PROGRAM_ID_STR;
      let userInputAta = "11111111111111111111111111111111";
      let approvedRawAmount = holding.rawAmount && /^\d+$/.test(holding.rawAmount) ? holding.rawAmount : "1000000";
      let approveSignature: string | null = null;
      let resumed = false;
      if (!demo) {
        if (!board.executorPublicKey) throw new Error("Set the executor public key before arming a live wallet.");
        const lib = await import("@/lib/seat/delegate");
        const existing = await lib.readExistingDelegation({
          owner: wallet,
          mint: holding.mint,
          delegate: board.executorPublicKey,
        });
        if (existing) {
          resumed = true;
          decimals = existing.decimals;
          tokenProgramId = existing.tokenProgramId;
          userInputAta = existing.userInputAta;
          approvedRawAmount = existing.approvedRawAmount;
        } else {
          const built = await lib.createDelegatedApproveTransaction({
            owner: wallet,
            mint: holding.mint,
            delegate: board.executorPublicKey,
          });
          const signed = await signVersioned(built.transaction);
          approveSignature = await lib.submitSignedTransaction(signed.serialize());
          decimals = built.decimals;
          tokenProgramId = built.tokenProgramId;
          userInputAta = built.userInputAta;
          approvedRawAmount = built.approvedRawAmount;
        }
      }
      const previous = guard ? sessionStorage.getItem(nonceKey(guard.id)) ?? "" : "";
      const armedGuard = await armAutoPilot({
        data: {
          walletAddress: wallet,
          mint: holding.mint,
          symbol: holding.symbol,
          decimals,
          tokenProgramId,
          userInputAta,
          approvedRawAmount,
          parachutePad: pad,
          usdValue: holding.usdValue,
          threshold,
          holding,
          demo,
          approveSignature,
          previousNonce: previous,
        },
      });
      sessionStorage.setItem(nonceKey(armedGuard.guard.id), armedGuard.drillNonce);
      setGuard(armedGuard.guard);
      setRoster((prev) => ({ ...prev, [holding.mint]: "ARMED" }));
      onNote(
        demo
          ? "Auto-Pilot armed on the demo tape. No delegation was signed."
          : resumed
            ? "On-chain approval was already confirmed. Auto-Pilot is now watching this mint."
            : "Auto-Pilot armed. Only this mint's exact balance is delegated.",
      );
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  }

  async function armMany(open: Holding[], kind: "arm-all" | "arm-selected") {
    if (!wallet) {
      onNote("Connect a wallet or use Demo Wallet before arming Auto-Pilot.");
      return;
    }
    if (open.length === 0) {
      onNote(kind === "arm-selected" ? "Tick the tokens you want watched, then arm selected." : "Every non-safe-haven holding is already armed.");
      return;
    }
    setBusy(kind);
    setError(null);
    try {
      let approveSignature: string | null = null;
      let skipped: string[] = [];
      const legs: {
        mint: string;
        decimals: number;
        tokenProgramId: string;
        userInputAta: string;
        approvedRawAmount: string;
      }[] = [];
      if (!demo) {
        const board = await readAutoPilot({ data: { walletAddress: wallet, mint: open[0].mint } });
        setExecutor(board.executorPublicKey);
        setBroadcastReady(board.broadcastReady);
        setMismatch(board.pubkeyMismatch);
        if (!board.executorPublicKey) throw new Error("Set the executor public key before arming a live wallet.");
        const lib = await import("@/lib/seat/delegate");
        const built = await lib.createDelegatedApproveBatch({
          owner: wallet,
          delegate: board.executorPublicKey,
          mints: open.map((row) => row.mint),
        });
        skipped = built.skipped.map((row) => row.reason);
        if (!built.transaction || built.legs.length === 0) {
          throw new Error(built.skipped[0]?.reason ?? "No non-safe-haven SPL balance could be approved.");
        }
        const signed = await signVersioned(built.transaction);
        approveSignature = await lib.submitSignedTransaction(signed.serialize());
        legs.push(...built.legs);
      } else {
        for (const row of open) {
          legs.push({
            mint: row.mint,
            decimals: 6,
            tokenProgramId: TOKEN_PROGRAM_ID_STR,
            userInputAta: "11111111111111111111111111111111",
            approvedRawAmount: row.rawAmount && /^\d+$/.test(row.rawAmount) ? row.rawAmount : "1000000",
          });
        }
      }
      const items = legs.flatMap((leg) => {
        const row = open.find((candidate) => candidate.mint === leg.mint);
        if (!row) return [];
        return [
          {
            walletAddress: wallet,
            mint: row.mint,
            symbol: row.symbol,
            decimals: leg.decimals,
            tokenProgramId: leg.tokenProgramId,
            userInputAta: leg.userInputAta,
            approvedRawAmount: leg.approvedRawAmount,
            parachutePad: padFor(row),
            usdValue: row.usdValue,
            threshold,
            holding: row,
            demo,
            approveSignature,
            previousNonce: "",
          },
        ];
      });
      const batch = await armAutoPilotBatch({ data: { items } });
      const nextRoster = { ...roster };
      for (const armedGuard of batch.armed) {
        sessionStorage.setItem(nonceKey(armedGuard.guard.id), armedGuard.drillNonce);
        nextRoster[armedGuard.guard.mint] = "ARMED";
        if (armedGuard.guard.mint === holding.mint) setGuard(armedGuard.guard);
      }
      setRoster(nextRoster);
      const symbols = batch.armed.map((row) => row.guard.symbol).join(", ");
      if (batch.armed.length === 0) {
        setError(batch.failed[0]?.error ?? "No guards were armed.");
        return;
      }
      const skipNote = skipped.length > 0 ? ` ${skipped.length} skipped.` : "";
      const failNote = batch.failed.length > 0 ? ` ${batch.failed.length} guard records failed.` : "";
      onNote(
        demo
          ? `Auto-Pilot armed ${symbols}. No delegation was signed. Each mint has its own guard.${failNote}`
          : `Auto-Pilot armed ${symbols} in one signature. Each mint is watched on its own guard.${skipNote}${failNote}`,
      );
      if (batch.failed.length > 0) setError(batch.failed.map((row) => row.error).join(" "));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  }

  function armAll() {
    const open = [...armable]
      .filter((row) => roster[row.mint] !== "ARMED" && roster[row.mint] !== "EXECUTING")
      .sort((a, b) => b.usdValue - a.usdValue)
      .slice(0, 8);
    return armMany(open, "arm-all");
  }

  function armSelected() {
    const open = unarmedTop.filter((row) => picked[row.mint]).slice(0, 8);
    return armMany(open, "arm-selected");
  }

  async function disarm() {
    if (!guard || !wallet) return;
    setBusy("disarm");
    setError(null);
    try {
      if (!demo && !guard.demo) {
        const lib = await import("@/lib/seat/delegate");
        const tx = await lib.createDelegatedRevokeTransaction({
          owner: wallet,
          userInputAta: guard.userInputAta,
          tokenProgramId: guard.tokenProgramId,
        });
        const signed = await signVersioned(tx);
        await lib.submitSignedTransaction(signed.serialize());
      }
      const next = await disarmAutoPilot({
        data: {
          id: guard.id,
          walletAddress: wallet,
          drillNonce: sessionStorage.getItem(nonceKey(guard.id)) ?? "",
        },
      });
      sessionStorage.removeItem(nonceKey(guard.id));
      setGuard(next.guard);
      setRoster((prev) => ({ ...prev, [next.guard.mint]: next.guard.status }));
      onNote(demo ? "Auto-Pilot disarmed." : "Delegation revoked. Auto-Pilot is disarmed.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  }

  async function drill() {
    if (!guard || !wallet) return;
    setBusy("drill");
    setError(null);
    try {
      const result = await triggerAutoPilot({
        data: {
          walletAddress: wallet,
          mint: holding.mint,
          simulate: true,
          drillNonce: sessionStorage.getItem(nonceKey(guard.id)) ?? "",
        },
      });
      if (result.guard) {
        setGuard(result.guard);
        setRoster((prev) => ({ ...prev, [result.guard!.mint]: result.guard!.status }));
      }
      if (result.receipt) onRescue(result.receipt);
      if (!result.ok) setError(result.error ?? "The 3am drill did not run.");
      else onNote(result.receipt?.demo ? "3am drill complete. Nothing was broadcast." : "Auto-Pilot rescue submitted.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  }

  const locked = disabled || busy !== null;

  return (
    <Bezel className="p-4">
      <h3 className="font-mono text-xs tracking-widest text-slate">AUTO-PILOT GUARD · 24/7</h3>
      <p className="mt-2 border border-cyan px-2 py-2 font-mono text-xs leading-relaxed text-cyan">
        SCOPED SPL DELEGATE • TOKENS STAY IN YOUR WALLET • 1-CLICK REVOKE
      </p>
      <p className="mt-2 font-mono text-xs leading-relaxed text-slate">
        {broadcastReady
          ? "Executor key is ready. A real EJECT_NOW can broadcast one delegated swap."
          : "Rescue stays simulated until the executor key and Jupiter are both configured."}
      </p>
      {executor && (
        <p className="mt-1 overflow-x-auto font-mono text-xs whitespace-nowrap text-cyan">{executor}</p>
      )}
      {mismatch && (
        <p className="mt-2 font-mono text-xs leading-relaxed text-amber">
          The published executor pubkey does not match the private key. Live arming uses the key that can sign.
        </p>
      )}
      {rosterReady && armable.length > 0 && (
        <p className="mt-2 font-mono text-xs leading-relaxed text-slate">
          {watched} of {armable.length} non-safe-haven SPL watched
        </p>
      )}
      {armable.length === 0 && (
        <p className="mt-2 font-mono text-xs leading-relaxed text-slate">No non-safe-haven SPL holdings to arm.</p>
      )}
      {armable.length > 8 && (
        <p className="mt-2 font-mono text-xs leading-relaxed text-slate">
          One signature arms up to 8. {armable.length - 8} smaller holdings stay on the manual switch.
        </p>
      )}
      {unarmedTop.length > 0 && (
        <div className="mt-3">
          <p className="font-mono text-xs leading-relaxed text-slate">
            Tick a few, then arm selected. The token open on the left uses your parachute. The rest land in USDC.
          </p>
          <ul className="mt-2 flex flex-col gap-1">
            {unarmedTop.map((row) => (
              <li key={row.mint}>
                <label className="flex min-h-11 items-center gap-2 font-mono text-xs">
                  <input
                    type="checkbox"
                    checked={Boolean(picked[row.mint])}
                    disabled={locked}
                    onChange={() => setPicked((prev) => ({ ...prev, [row.mint]: !prev[row.mint] }))}
                  />
                  <span className="text-hud">${row.symbol}</span>
                  <span className="text-slate">${Math.round(row.usdValue)}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      {armed && guard && (
        <div className="mt-3 border border-emerald px-2 py-2">
          <p className="font-mono text-xs tracking-widest text-emerald">ARMED • WATCHING 24/7</p>
          <p className="mt-1 text-sm text-hud">
            {guard.symbol} into {guard.parachutePad}
          </p>
          <p className="overflow-x-auto font-mono text-xs whitespace-nowrap text-cyan">
            {LANDING_PADS[guard.parachutePad].mint}
          </p>
          <p className="mt-1 overflow-x-auto font-mono text-xs whitespace-nowrap text-slate">
            raw {guard.approvedRawAmount}
          </p>
          {guard.parachutePad !== pad && (
            <p className="mt-1 font-mono text-xs leading-relaxed text-amber">Re-arm to point the parachute at {pad}.</p>
          )}
        </div>
      )}
      {guard?.status === "EXECUTING" && (
        <p className="mt-3 font-mono text-xs leading-relaxed text-amber">
          RESCUE IN FLIGHT{guard.note ? ` · ${guard.note}` : ""}
        </p>
      )}
      {guard?.status === "EXECUTED" && (
        <p className="mt-3 font-mono text-xs leading-relaxed text-emerald">
          RESCUE COMPLETE
          {guard.solscan ? " · signature recorded" : " · simulated drill"}
        </p>
      )}
      {blocked && <p className="mt-2 font-mono text-xs leading-relaxed text-amber">{blocked}</p>}
      {error && <p className="mt-2 font-mono text-xs leading-relaxed text-amber">{error}</p>}
      <button
        type="button"
        onClick={armSelected}
        disabled={locked || !unarmedTop.some((row) => picked[row.mint])}
        className="mt-3 min-h-11 w-full border border-cyan font-mono text-xs tracking-widest text-cyan disabled:opacity-50"
      >
        {busy === "arm-selected" ? "ARMING SELECTED…" : "ARM SELECTED (1-SIGNATURE)"}
      </button>
      <button
        type="button"
        onClick={armAll}
        disabled={locked || armable.length === 0 || (Boolean(wallet) && (!rosterReady || unarmedTop.length === 0))}
        className="mt-3 min-h-11 w-full border border-cyan font-mono text-xs tracking-widest text-cyan disabled:opacity-50"
      >
        {busy === "arm-all" ? "ARMING ALL…" : "ARM ALL (1-SIGNATURE)"}
      </button>
      {!armed && !inFlight && (
        <button
          type="button"
          onClick={arm}
          disabled={locked || Boolean(blocked)}
          className="mt-3 min-h-11 w-full border border-cyan font-mono text-xs tracking-widest text-cyan disabled:opacity-50"
        >
          {busy === "arm" ? "ARMING…" : "ARM AUTO-PILOT"}
        </button>
      )}
      {armed && (
        <div className="mt-3 flex flex-col gap-2">
          <button
            type="button"
            onClick={disarm}
            disabled={locked}
            className="min-h-11 w-full border border-amber font-mono text-xs tracking-widest text-amber disabled:opacity-50"
          >
            {busy === "disarm" ? "REVOKING…" : "DISARM / REVOKE"}
          </button>
          <button
            type="button"
            onClick={drill}
            disabled={locked}
            className="min-h-11 w-full border border-red font-mono text-xs tracking-widest text-red disabled:opacity-50"
          >
            {busy === "drill" ? "TRIGGERING…" : "SIMULATE 3AM RUG TRIGGER"}
          </button>
        </div>
      )}
    </Bezel>
  );
}