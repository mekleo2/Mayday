import { useEffect, useMemo, useRef, useState } from "react";
import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import { armAutoPilot, armAutoPilotBatch, disarmAutoPilot, readAutoPilot, triggerAutoPilot } from "@/lib/seat/autopilot.functions";
import type { AutoPilotStatus, AutoPilotView } from "@/lib/seat/autopilot.types";
import { TOKEN_PROGRAM_ID_STR, delegationBlockReason } from "@/lib/seat/delegate-policy";
import type { RwaChanges } from "@/lib/seat/parachute";
import { triggerLabel } from "@/lib/seat/tape";
import type { Holding, Receipt } from "@/lib/seat/types";

function receiptFromGuard(guard: AutoPilotView, holding: Holding): Receipt {
  const exitUsd = Math.max(0, Math.round(holding.usdValue));
  return {
    id: `apr-${guard.symbol}-${guard.id}`.slice(0, 80),
    symbol: guard.symbol,
    mint: guard.mint,
    exitUsd,
    heldCounterfactualUsd: exitUsd,
    savedUsd: 0,
    savedPct: 0,
    pad: guard.parachutePad,
    padMint: LANDING_PADS[guard.parachutePad].mint,
    score: "score" in holding && typeof holding.score === "number" ? holding.score : 0,
    signature: guard.signature ?? "executed",
    at: new Date().toISOString(),
    demo: guard.demo,
    note: guard.note ?? "AUTO-PILOT RESCUE",
    inputPriceUsd: null,
    padPriceUsd: null,
    liveHeldUsd: null,
    liveLandedUsd: null,
    liveSavedUsd: null,
    solscan: guard.solscan,
  };
}

type Busy = "arm" | "arm-all" | "arm-selected" | "disarm" | "drill" | null;

function messageOf(err: unknown) {
  const raw =
    err instanceof Error && err.message
      ? err.message
      : typeof err === "object" && err && "message" in err
        ? String((err as { message: unknown }).message)
        : "Auto-Pilot request failed.";
  if (/arm auto-pilot/i.test(raw) && /3am/i.test(raw)) {
    return "Turn on Auto-Protect first to run a 3AM rescue test.";
  }
  return raw;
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
  pickedMints,
  onRoster,
  armAllTick = 0,
  onMeta,
  onRescue,
  onNote,
  onWalletRefresh,
  guardRefreshTick = 0,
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
  pickedMints: string[];
  onRoster: (roster: Record<string, AutoPilotStatus>) => void;
  armAllTick?: number;
  onMeta?: (meta: { executor: string | null; ready: boolean; tapeNote: string | null }) => void;
  onRescue: (receipt: Receipt) => void;
  onNote: (note: string) => void;
  onWalletRefresh?: (signature?: string | null) => void;
  guardRefreshTick?: number;
}) {
  const [guard, setGuard] = useState<AutoPilotView | null>(null);
  const [roster, setRoster] = useState<Record<string, AutoPilotStatus>>({});
  const [rosterReady, setRosterReady] = useState(false);
  const [executor, setExecutor] = useState<string | null>(null);
  const [broadcastReady, setBroadcastReady] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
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
    onRoster(roster);
  }, [roster, onRoster]);

  useEffect(() => {
    onMeta?.({
      executor,
      ready: broadcastReady,
      tapeNote: guard ? triggerLabel(guard.triggerReason, guard.drawdownBandPct) : null,
    });
  }, [executor, broadcastReady, guard, onMeta]);

  const seenArmAll = useRef(0);
  useEffect(() => {
    if (!armAllTick || armAllTick === seenArmAll.current) return;
    seenArmAll.current = armAllTick;
    void armAll();
  }, [armAllTick]);

  const seenStatus = useRef<Record<string, AutoPilotStatus>>({});
  const onRescueRef = useRef(onRescue);
  onRescueRef.current = onRescue;
  const onWalletRefreshRef = useRef(onWalletRefresh);
  onWalletRefreshRef.current = onWalletRefresh;
  const refreshGuardsRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!wallet) {
      setGuard(null);
      setRoster({});
      setRosterReady(false);
      seenStatus.current = {};
      return;
    }
    let cancel = false;
    const address = wallet;
    const mints = Array.from(new Set([holding.mint, ...armable.map((row) => row.mint)]));

    async function refresh() {
      if (cancel) return;
      if (!demo && document.visibilityState !== "visible") return;
      const boards = await Promise.all(
        mints.map((mint) => readAutoPilot({ data: { walletAddress: address, mint } }).catch(() => null)),
      );
      if (cancel) return;
      const next: Record<string, AutoPilotStatus> = {};
      boards.forEach((board, index) => {
        const mint = mints[index];
        if (!board) return;
        if (board.executorPublicKey) {
          setExecutor(board.executorPublicKey);
          setBroadcastReady(board.broadcastReady);
          setMismatch(board.pubkeyMismatch);
        }
        const status = board.guard?.status;
        if (status) next[mint] = status;
        if (board.guard && seenStatus.current[mint] && seenStatus.current[mint] !== "EXECUTED" && status === "EXECUTED") {
          const row = armable.find((item) => item.mint === mint) ?? holding;
          onRescueRef.current(receiptFromGuard(board.guard, row));
          onWalletRefreshRef.current?.(board.guard.signature);
        }
        if (status) seenStatus.current[mint] = status;
        if (mint === holding.mint) setGuard(board.guard);
      });
      setRoster(next);
      setRosterReady(true);
    }

    refreshGuardsRef.current = refresh;
    void refresh();
    if (demo) {
      return () => {
        cancel = true;
      };
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 15_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancel = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [wallet, holding, armable, mintKey, demo]);

  const seenGuardTick = useRef(0);
  useEffect(() => {
    if (!guardRefreshTick || guardRefreshTick === seenGuardTick.current) return;
    seenGuardTick.current = guardRefreshTick;
    void refreshGuardsRef.current();
  }, [guardRefreshTick]);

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
      const previous = guard ? sessionStorage.getItem(nonceKey(guard.id)) ?? "" : "";
      if (!demo) {
        if (!board.executorPublicKey) throw new Error("Set the executor public key before arming a live wallet.");
        const lib = await import("@/lib/seat/delegate");
        const existing = await lib.readExistingDelegation({
          owner: wallet,
          mint: holding.mint,
          delegate: board.executorPublicKey,
        });
        if (existing && previous) {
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
      seenStatus.current[holding.mint] = "ARMED";
      void refreshGuardsRef.current();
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
      for (const armedGuard of batch.armed) seenStatus.current[armedGuard.guard.mint] = "ARMED";
      void refreshGuardsRef.current();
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
    const want = new Set(pickedMints);
    const open = armable
      .filter((row) => want.has(row.mint) && roster[row.mint] !== "ARMED" && roster[row.mint] !== "EXECUTING")
      .slice(0, 8);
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
      seenStatus.current[next.guard.mint] = next.guard.status;
      void refreshGuardsRef.current();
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
      if (!result.ok) setError(messageOf(new Error(result.error ?? "The 3AM test did not run.")));
      else onNote(result.receipt?.demo ? "3am drill complete. Nothing was broadcast." : "Auto-Pilot rescue submitted.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  }

  const locked = disabled || busy !== null;
  const exitName = pad === "GLDx" ? "gold" : pad === "SPYx" ? "the S&P 500" : pad === "NVDAx" ? "Nvidia" : "USDC";
  const selectedReady = armable.some(
    (row) => pickedMints.includes(row.mint) && roster[row.mint] !== "ARMED" && roster[row.mint] !== "EXECUTING",
  );

  return (
    <div className="border-t border-white/10 pt-5">
      <h3 className="text-base font-semibold">24/7 Auto-Protect</h3>
      <p className="mt-2 text-sm leading-relaxed text-slate">
        Your tokens stay in your wallet. Mayday automatically swaps to {exitName} if liquidity collapses — even while you
        sleep. Revoke anytime.
      </p>
      {mismatch && (
        <p className="mt-2 text-sm text-amber">The published executor address does not match the signing key. Live protection uses the key that can sign.</p>
      )}
      {rosterReady && armable.length > 0 && (
        <p className="mt-2 text-sm text-slate">
          {watched} of {armable.length} tokens protected
        </p>
      )}
      {armable.length === 0 && <p className="mt-2 text-sm text-slate">No tokens here can be protected. USDC and safe assets stay put.</p>}
      {armed && guard && (
        <>
          <p className="mt-3 text-sm text-emerald">
            Protected 24/7 · {guard.symbol} exits into {guard.parachutePad}
            {guard.parachutePad !== pad ? `. Turn it on again to switch the exit to ${pad}.` : "."}
          </p>
          <p className="mt-1 text-sm text-slate">
            Trailing stop: -{Math.round(guard.drawdownBandPct ?? 30)}% from peak · Instant exit on rug
          </p>
        </>
      )}
      {guard?.status === "POOL_GONE" && (
        <p className="mt-3 text-sm text-amber">Pool liquidity is gone — tokens kept safely in your wallet.</p>
      )}
      {guard?.status === "RETRY_EXHAUSTED" && (
        <p className="mt-3 text-sm text-amber">Rescue tried 3 times and stopped. Tokens stayed in your wallet.</p>
      )}
      {guard?.status === "EXECUTING" && <p className="mt-3 text-sm text-amber">Rescue in progress{guard.note ? ` · ${guard.note}` : ""}</p>}
      {guard?.status === "EXECUTED" && (
        <p className="mt-3 text-sm text-emerald">{guard.solscan ? "Rescue complete. Signature recorded." : "Rescue drill complete."}</p>
      )}
      {blocked && <p className="mt-2 text-sm text-amber">{plainBlock(blocked)}</p>}
      {error && <p className="mt-2 text-sm text-amber">{error}</p>}
      {selectedReady && (
        <button
          type="button"
          onClick={armSelected}
          disabled={locked}
          className="mt-4 min-h-11 w-full rounded-xl border border-white/10 text-sm font-medium disabled:opacity-50"
        >
          {busy === "arm-selected" ? "Protecting selected…" : "Protect selected (1 signature)"}
        </button>
      )}
      {!armed && !inFlight && (
        <button
          type="button"
          onClick={arm}
          disabled={locked || Boolean(blocked)}
          className="mt-3 min-h-11 w-full rounded-xl bg-white text-sm font-semibold text-[#090A0C] disabled:opacity-50"
        >
          {busy === "arm" ? "Turning on…" : "Turn on Auto-Protect"}
        </button>
      )}
      {armed && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={disarm}
            disabled={locked}
            className="min-h-11 flex-1 rounded-xl border border-white/10 text-sm font-medium disabled:opacity-50"
          >
            {busy === "disarm" ? "Turning off…" : "Turn off"}
          </button>
          <button
            type="button"
            onClick={drill}
            disabled={locked}
            className="min-h-11 flex-1 rounded-xl bg-white/5 text-sm font-medium text-red disabled:opacity-50"
          >
            {busy === "drill" ? "Testing…" : "Test 3AM rescue"}
          </button>
        </div>
      )}
    </div>
  );
}

function plainBlock(reason: string) {
  if (reason.includes("USDC")) return "USDC is already a safe exit. Pick a token to protect.";
  if (reason.includes("xStocks")) return "This is already a safe asset.";
  if (reason.includes("SOL")) return "SOL stays in your wallet. Pick a token instead.";
  return reason;
}