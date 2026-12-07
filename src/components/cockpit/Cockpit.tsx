import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BlackBoxReceipt } from "@/components/cockpit/BlackBoxReceipt";
import { AutoPilotCard } from "@/components/cockpit/AutoPilotCard";
import { CockpitHeader } from "@/components/cockpit/CockpitHeader";
import { EjectorSwitch } from "@/components/cockpit/EjectorSwitch";
import { b64ToBytes, bytesToB64, money, wait } from "@/components/cockpit/format";
import { PilotFlightRecord } from "@/components/cockpit/PilotFlightRecord";
import { RiskRadar } from "@/components/cockpit/RiskRadar";
import { ThreatBrief } from "@/components/cockpit/ThreatBrief";
import type { SeatWallet } from "@/components/wallet/seat-wallet";
import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import { refreshLiveDelta } from "@/lib/seat/delta.functions";
import { baseHoldings, overlayRug } from "@/lib/seat/holdings";
import { executeEject, planEject } from "@/lib/seat/jupiter.functions";
import { archivedRwa, type RwaChanges } from "@/lib/seat/parachute";
import { previewFlightRecord, scoreHolding } from "@/lib/seat/risk-engine";
import { readSquadron, recordEject } from "@/lib/seat/squadron";
import { recordSquadron, reviseSquadronSaved, squadronTotals } from "@/lib/seat/squadron.functions";
import { runTriage } from "@/lib/seat/triage.functions";
import { deterministicTriage, toRequest } from "@/lib/seat/triage";
import type { AutoPilotStatus } from "@/lib/seat/autopilot.types";
import type { EjectPlan, FlightRecord, Holding, Receipt, TriageResult } from "@/lib/seat/types";
import { scanWallet } from "@/lib/seat/wallet.functions";

type Phase = "idle" | "arming" | "slip1" | "slip3" | "slip5" | "signing" | "done";

function phaseFor(bps: number): Phase {
  if (bps <= 100) return "slip1";
  if (bps <= 300) return "slip3";
  return "slip5";
}

export function Cockpit({ seat }: { seat: SeatWallet }) {
  const [replay, setReplay] = useState(false);
  const [replayId, setReplayId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState("claw");
  const [padOverride, setPadOverride] = useState<Pad | null>(null);
  const [usdcSafe, setUsdcSafe] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [armPicks, setArmPicks] = useState<Record<string, boolean>>({});
  const [armRoster, setArmRoster] = useState<Record<string, AutoPilotStatus>>({});
  const onArmRoster = useCallback((next: Record<string, AutoPilotStatus>) => setArmRoster(next), []);
  const [triage, setTriage] = useState<TriageResult | null>(null);
  const [triageBusy, setTriageBusy] = useState(false);
  const [walletNote, setWalletNote] = useState(
    "No wallet connected. Pick Demo Wallet for the archived tape, or connect Phantom, Solflare, Backpack, or Seeker.",
  );
  const [remote, setRemote] = useState({ count: 0, usd: 0 });
  const [local, setLocal] = useState({ count: 0, usd: 0 });
  const [copied, setCopied] = useState(false);
  const [openCite, setOpenCite] = useState(true);
  const [clock, setClock] = useState("--:--:--");
  const [liveHoldings, setLiveHoldings] = useState<Holding[] | null>(null);
  const [flight, setFlight] = useState<FlightRecord>(() => previewFlightRecord());
  const [rwa, setRwa] = useState<RwaChanges>(() => archivedRwa());
  const [rwaLive, setRwaLive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [deltaBusy, setDeltaBusy] = useState(false);
  const [deltaNote, setDeltaNote] = useState<string | null>(null);
  const scanned = useRef<string | null>(null);

  useEffect(() => {
    setLocal(readSquadron());
    squadronTotals()
      .then(setRemote)
      .catch(() => undefined);
    const tick = () => setClock(new Date().toISOString().slice(11, 19) + " UTC");
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (seat.demo) {
      scanned.current = null;
      setLiveHoldings(null);
      setFlight(previewFlightRecord());
      setRwa(archivedRwa());
      setRwaLive(false);
      setScanning(false);
      setWalletNote("Demo wallet armed. Dead Man's Switch stays simulated. No key is requested.");
      return;
    }
    if (!seat.publicKey) {
      if (scanned.current) {
        scanned.current = null;
        setLiveHoldings(null);
        setWalletNote("Wallet disconnected. Archived demo tape is on the glass.");
      }
      return;
    }
    if (scanned.current === seat.publicKey) return;
    scanned.current = seat.publicKey;
    let cancel = false;
    setScanning(true);
    setWalletNote("Reading CoinGecko balances, PnL, and trades…");
    scanWallet({ data: { address: seat.publicKey } })
      .then((scan) => {
        if (cancel) return;
        setRwa(scan.rwa);
        setRwaLive(scan.rwaLive);
        setFlight(scan.flight);
        if (scan.live && scan.holdings.length > 0) {
          setLiveHoldings(scan.holdings);
          setSelectedId(scan.holdings[0].id);
        } else {
          setLiveHoldings(null);
          setSelectedId("claw");
        }
        setWalletNote(scan.reason);
      })
      .catch(() => {
        if (!cancel) setWalletNote("Wallet scan failed. Archived demo tape stays up.");
      })
      .finally(() => {
        if (!cancel) setScanning(false);
      });
    return () => {
      cancel = true;
    };
  }, [seat.demo, seat.publicKey]);

  const tape = useMemo(() => {
    const source = liveHoldings ?? baseHoldings();
    return replayId ? overlayRug(source, replayId) : source;
  }, [liveHoldings, replayId]);

  const holdings = useMemo(
    () => tape.map((holding) => scoreHolding(holding, flight.threshold)),
    [tape, flight.threshold],
  );

  const selected = holdings.find((h) => h.id === selectedId) ?? holdings[0];
  const suggested = usdcSafe ? "USDC" : (padOverride ?? "USDC");
  const realWallet = Boolean(seat.publicKey && !seat.demo);
  const overrideArmed = realWallet && coverOpen && selected.verdict !== "EJECT_NOW";

  useEffect(() => {
    setTriage(null);
    setPadOverride(null);
    setCoverOpen(false);
    setPhase("idle");
  }, [selected.id, replay]);

  function armReplay() {
    setReplay((on) => {
      const next = !on;
      setReplayId(next ? selectedId : null);
      return next;
    });
  }

  async function ground() {
    setTriageBusy(true);
    try {
      const result = await runTriage({
        data: { ...toRequest(selected, flight.threshold), wallet: seat.publicKey ?? "", usdcSafe },
      });
      setTriage(result);
    } catch {
      setTriage(deterministicTriage(toRequest(selected, flight.threshold)));
    } finally {
      setTriageBusy(false);
    }
  }

  function showReceipt(next: Receipt, simulated: boolean) {
    setReceipt(next);
    setDeltaNote(null);
    if (simulated) setLocal(recordEject(next.id, next.savedUsd));
  }

  function stageReceipt(next: Receipt, simulated: boolean) {
    showReceipt(next, simulated);
    setPhase("done");
  }

  async function eject() {
    if (!coverOpen || phase !== "idle") return;
    if (selected.verdict !== "EJECT_NOW" && !realWallet) return;
    setPhase("arming");
    setDeltaNote(null);
    let plan: EjectPlan;
    try {
      plan = await planEject({
        data: {
          inputMint: selected.mint,
          amount: selected.rawAmount ?? "",
          pad: suggested,
          owner: realWallet ? (seat.publicKey ?? "") : "",
          demo: !realWallet,
        },
      });
    } catch {
      setWalletNote("Jupiter order request failed.");
      setPhase("idle");
      return;
    }

    const tiers = plan.tiers.length > 0 ? plan.tiers : [{ bps: 100, status: "rejected" as const, note: "" }];
    for (const tier of tiers) {
      setPhase(phaseFor(tier.bps));
      await wait(320);
    }

    const id = `ej-${selected.symbol.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}-${Date.now()}`;
    const padMint = LANDING_PADS[suggested].mint;

    if (plan.demo || !plan.transaction || !plan.requestId) {
      if (!plan.demo) {
        setWalletNote(plan.error ?? "No executable Jupiter transaction. Nothing was signed.");
        setPhase("idle");
        return;
      }
      const drop = replay ? 0.68 : 0.22;
      const exitUsd = selected.usdValue;
      const held = Math.round(exitUsd * (1 - drop));
      const saved = exitUsd - held;
      stageReceipt(
        {
          id,
          symbol: selected.symbol,
          mint: selected.mint,
          exitUsd,
          heldCounterfactualUsd: held,
          savedUsd: saved,
          savedPct: Math.round((saved / Math.max(1, exitUsd)) * 100),
          pad: suggested,
          padMint,
          score: selected.score,
          signature: `sim${id.slice(-8)}`,
          at: new Date().toISOString(),
          demo: true,
          note: plan.error ?? "Demo Dead Man's Switch: 100 → 300 → 500 bps. Not a broadcast transaction.",
          inputPriceUsd: selected.priceUsd ?? null,
          padPriceUsd: null,
          liveHeldUsd: null,
          liveLandedUsd: null,
          liveSavedUsd: null,
          solscan: null,
        },
        true,
      );
      return;
    }

    setPhase("signing");
    setWalletNote("Approve the Jupiter transaction in your wallet. The server never sees a key.");
    try {
      const { VersionedTransaction } = await import("@solana/web3.js");
      const tx = VersionedTransaction.deserialize(b64ToBytes(plan.transaction));
      const signed = await seat.signVersioned(tx);
      const exec = await executeEject({
        data: {
          signedTransaction: bytesToB64(signed.serialize()),
          requestId: plan.requestId,
        },
      });
      if (!exec.signature || exec.status !== "Success") {
        setWalletNote(exec.error ?? "Jupiter execute did not confirm. Nothing was counted.");
        setPhase("idle");
        return;
      }
      const exitUsd = selected.usdValue;
      const next: Receipt = {
        id,
        symbol: selected.symbol,
        mint: selected.mint,
        exitUsd,
        heldCounterfactualUsd: exitUsd,
        savedUsd: 0,
        savedPct: 0,
        pad: suggested,
        padMint,
        score: selected.score,
        signature: exec.signature,
        at: new Date().toISOString(),
        demo: false,
        note: `Landed via ${plan.router ?? "Jupiter"} at ${plan.slippageBps ?? "?"} bps. Refresh live delta after the tape moves.`,
        inputPriceUsd: plan.inputPriceUsd ?? selected.priceUsd ?? null,
        padPriceUsd: plan.outputPriceUsd,
        liveHeldUsd: null,
        liveLandedUsd: null,
        liveSavedUsd: null,
        solscan: exec.solscan,
      };
      setReceipt(next);
      setDeltaNote(null);
      setPhase("done");
      setWalletNote(exec.solscan ? `Confirmed. ${exec.solscan}` : "Confirmed on mainnet.");
      const totals = await recordSquadron({
        data: { id, savedUsd: 0, signature: exec.signature },
      }).catch(() => null);
      if (totals) setRemote(totals);
    } catch (err) {
      setWalletNote(err instanceof Error ? err.message : "Signature rejected. Nothing was broadcast.");
      setPhase("idle");
    }
  }

  async function refreshDelta() {
    if (!receipt || receipt.demo) return;
    setDeltaBusy(true);
    try {
      const next = await refreshLiveDelta({
        data: {
          inputMint: receipt.mint,
          padMint: receipt.padMint,
          exitUsd: receipt.exitUsd,
          exitPriceUsd: receipt.inputPriceUsd,
          padPriceUsd: receipt.padPriceUsd,
        },
      });
      if (!next.live || next.savedUsd == null || next.heldUsd == null || next.landedUsd == null) {
        setDeltaNote(next.reason);
        return;
      }
      const savedPct = Math.round((next.savedUsd / Math.max(1, receipt.exitUsd)) * 100);
      setReceipt({
        ...receipt,
        heldCounterfactualUsd: next.heldUsd,
        savedUsd: next.savedUsd,
        savedPct,
        liveHeldUsd: next.heldUsd,
        liveLandedUsd: next.landedUsd,
        liveSavedUsd: next.savedUsd,
      });
      setDeltaNote(next.reason);
      if (/^[1-9A-HJ-NP-Za-km-z]{64,128}$/.test(receipt.signature)) {
        const totals = await reviseSquadronSaved({
          data: { id: receipt.id, savedUsd: next.savedUsd, signature: receipt.signature },
        }).catch(() => null);
        if (totals) setRemote(totals);
      }
    } catch {
      setDeltaNote("Live delta refresh failed.");
    } finally {
      setDeltaBusy(false);
    }
  }

  function squadronHref() {
    if (!receipt) return "/";
    const q = new URLSearchParams({
      token: receipt.symbol,
      saved: String(receipt.savedUsd),
      pad: receipt.pad,
      score: String(receipt.score),
      mint: receipt.mint,
    });
    return `/eject/${receipt.id}?${q.toString()}`;
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${squadronHref()}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  const slipLabel =
    phase === "arming"
      ? "REQUESTING JUPITER ORDER"
      : phase === "slip1"
        ? "TRYING 100 BPS"
        : phase === "slip3"
          ? "ESCALATING TO 300 BPS"
          : phase === "slip5"
            ? "DEAD MAN'S SWITCH 500 BPS"
            : phase === "signing"
              ? "AWAITING YOUR SIGNATURE"
              : phase === "done"
                ? "ROUTE LANDED"
                : "STANDBY";

  const squadronUsd = remote.usd + local.usd;
  const ejecting = phase !== "idle" && phase !== "done";

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-4 py-4 sm:px-6 sm:py-6">
      <CockpitHeader
        clock={clock}
        replay={replay}
        live={Boolean(liveHoldings)}
        scanning={scanning}
        wallet={seat.publicKey}
        demo={seat.demo}
        onReplay={armReplay}
        onConnect={seat.openWallet}
        onDemo={seat.useDemo}
      />

      {replay && selected.verdict === "EJECT_NOW" && (
        <p className="mb-4 border border-red bg-red px-3 py-2 font-mono text-xs tracking-wide text-void">
          STRUCTURAL FAILURE · ${selected.symbol} · SCORE {selected.score} · TRIPWIRE {flight.threshold}
        </p>
      )}

      <p className="mb-4 font-mono text-xs leading-relaxed text-slate">{walletNote}</p>

      <section className="mb-4 grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)]">
        <PilotFlightRecord flight={flight} />
        <div className="bezel min-w-0 p-4">
          <span className="tick tick-tr" aria-hidden />
          <span className="tick tick-bl" aria-hidden />
          <h2 className="font-mono text-xs tracking-widest text-slate">SQUADRON SAVED</h2>
          <p className="mt-2 font-mono text-3xl text-emerald">{money(squadronUsd)}</p>
          <p className="mt-1 font-mono text-xs leading-relaxed text-slate">
            {remote.count} confirmed across devices · {local.count} demo on this device
          </p>
        </div>
      </section>

      <section className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <RiskRadar
          holdings={holdings}
          selectedId={selected.id}
          picked={armPicks}
          watched={armRoster}
          onSelect={setSelectedId}
          onToggleArm={(mint) => setArmPicks((prev) => ({ ...prev, [mint]: !prev[mint] }))}
        />
        <div className="flex min-w-0 flex-col gap-4">
          <ThreatBrief
            holding={selected}
            open={openCite}
            busy={triageBusy}
            triage={triage}
            onToggle={() => setOpenCite((v) => !v)}
            onGround={ground}
          />
          <AutoPilotCard
            holding={selected}
            holdings={holdings}
            pad={suggested}
            threshold={flight.threshold}
            wallet={seat.publicKey}
            demo={!realWallet}
            usdcSafe={usdcSafe}
            rwa={rwa}
            rwaLive={rwaLive}
            disabled={ejecting}
            signVersioned={seat.signVersioned}
            pickedMints={Object.keys(armPicks).filter((mint) => armPicks[mint])}
            onRoster={onArmRoster}
            onRescue={(next) => {
              showReceipt(next, next.demo);
              if (!next.demo) squadronTotals().then(setRemote).catch(() => undefined);
              setWalletNote(
                next.demo
                  ? "Auto-Pilot drill complete. No transaction was broadcast."
                  : next.solscan ?? "Auto-Pilot rescue submitted.",
              );
            }}
            onNote={setWalletNote}
          />
          <EjectorSwitch
            suggested={suggested}
            usdcSafe={usdcSafe}
            coverOpen={coverOpen}
            phase={phase}
            canPull={selected.verdict === "EJECT_NOW" || overrideArmed}
            overrideArmed={overrideArmed}
            slipLabel={slipLabel}
            rwa={rwa}
            rwaLive={rwaLive}
            onPad={(pad) => {
              setUsdcSafe(pad === "USDC");
              setPadOverride(pad);
            }}
            onUsdc={() => setUsdcSafe((v) => !v)}
            onFlip={() => setCoverOpen(true)}
            onPull={eject}
          />
          {receipt && (
            <BlackBoxReceipt
              receipt={receipt}
              copied={copied}
              busy={deltaBusy}
              deltaNote={deltaNote}
              onCopy={copyLink}
              onRefresh={refreshDelta}
            />
          )}
        </div>
      </section>
      <p className="mt-6 font-mono text-xs text-slate">
        Non-custodial · scoped SPL delegate · Jupiter Swap V2 · revoke anytime
      </p>
    </main>
  );
}
