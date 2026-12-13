import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BlackBoxReceipt } from "@/components/cockpit/BlackBoxReceipt";
import { AutoPilotCard } from "@/components/cockpit/AutoPilotCard";
import { CockpitHeader } from "@/components/cockpit/CockpitHeader";
import { EjectorSwitch } from "@/components/cockpit/EjectorSwitch";
import { b64ToBytes, bytesToB64, money, wait } from "@/components/cockpit/format";
import { useHoldingEnrichment } from "@/components/cockpit/enrich-queue";
import { PilotFlightRecord, ScanMark } from "@/components/cockpit/PilotFlightRecord";
import { RiskRadar } from "@/components/cockpit/RiskRadar";
import { ThreatBrief } from "@/components/cockpit/ThreatBrief";
import type { SeatWallet } from "@/components/wallet/seat-wallet";
import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import { refreshLiveDelta } from "@/lib/seat/delta.functions";
import { baseHoldings, overlayRug } from "@/lib/seat/holdings";
import { executeEject, planEject } from "@/lib/seat/jupiter.functions";
import { archivedRwa, type RwaChanges } from "@/lib/seat/parachute";
import { poolRiskLabel, previewFlightRecord, scoreHolding } from "@/lib/seat/risk-engine";
import { readSquadron, recordEject } from "@/lib/seat/squadron";
import { recordSquadron, reviseSquadronSaved, squadronTotals } from "@/lib/seat/squadron.functions";
import { runTriage } from "@/lib/seat/triage.functions";
import { delegationBlockReason } from "@/lib/seat/delegate-policy";
import { deterministicTriage, toRequest } from "@/lib/seat/triage";
import type { AutoPilotStatus } from "@/lib/seat/autopilot.types";
import type { EjectPlan, FlightRecord, Holding, Receipt, TriageResult } from "@/lib/seat/types";
import { scanWallet } from "@/lib/seat/wallet.functions";
import { readWalletFingerprint } from "@/lib/seat/wallet-watcher";
import { readWalletView, writeWalletView } from "@/lib/seat/wallet-session";

type Phase = "idle" | "arming" | "slip1" | "slip3" | "slip5" | "signing" | "done";
type ExitPct = 25 | 50 | 75 | 100;

const balanceInflight = new Map<string, Promise<void>>();

function rememberView(address: string, patch: { holdings?: Holding[]; flight?: FlightRecord; rwa?: RwaChanges; rwaLive?: boolean }) {
  const current = readWalletView(address);
  if (!current && !patch.holdings) return;
  writeWalletView(address, {
    holdings: patch.holdings ?? current?.holdings ?? [],
    flight: patch.flight ?? current?.flight ?? previewFlightRecord(),
    rwa: patch.rwa ?? current?.rwa ?? archivedRwa(),
    rwaLive: patch.rwaLive ?? current?.rwaLive ?? false,
  });
}

function mergeHoldings(prev: Holding[] | null, incoming: Holding[]): Holding[] {
  if (!prev || prev.length === 0) return incoming;
  const prior = new Map(prev.map((row) => [row.mint, row]));
  return incoming.map((row) => {
    const old = prior.get(row.mint);
    if (!old || old.enriched === false) return row;
    return {
      ...old,
      usdValue: row.usdValue,
      rawAmount: row.rawAmount ?? old.rawAmount,
      priceUsd: row.priceUsd ?? old.priceUsd,
      uiAmount: row.uiAmount ?? old.uiAmount,
    };
  });
}

function phaseFor(bps: number): Phase {
  if (bps <= 100) return "slip1";
  if (bps <= 300) return "slip3";
  return "slip5";
}

function manualSellAmount(raw: string | undefined, pct: ExitPct): { amount: string } | { error: string } {
  const clean = raw?.trim() ?? "";
  if (pct === 100 && !/^\d+$/.test(clean)) return { amount: "" };
  if (!/^\d+$/.test(clean)) return { error: "Amount too small to exit — choose a higher percentage." };
  const rawBalance = BigInt(clean);
  const sellRaw = pct === 100 ? rawBalance : (rawBalance * BigInt(pct)) / 100n;
  if (sellRaw <= 0n) return { error: "Amount too small to exit — choose a higher percentage." };
  return { amount: sellRaw.toString() };
}

export function Cockpit({ seat }: { seat: SeatWallet }) {
  const [replay, setReplay] = useState(false);
  const [replayId, setReplayId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState("claw");
  const [padOverride, setPadOverride] = useState<Pad | null>(null);
  const [usdcSafe, setUsdcSafe] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [manualExitPct, setManualExitPct] = useState<ExitPct>(100);
  const [manualExitNote, setManualExitNote] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [armPicks, setArmPicks] = useState<Record<string, boolean>>({});
  const [armRoster, setArmRoster] = useState<Record<string, AutoPilotStatus>>({});
  const onArmRoster = useCallback((next: Record<string, AutoPilotStatus>) => setArmRoster(next), []);
  const [triage, setTriage] = useState<TriageResult | null>(null);
  const [triageBusy, setTriageBusy] = useState(false);
  const [walletNote, setWalletNote] = useState(
    "Connect a wallet, or try the demo. Nothing moves until you sign.",
  );
  const [remote, setRemote] = useState({ count: 0, usd: 0 });
  const [local, setLocal] = useState({ count: 0, usd: 0 });
  const [copied, setCopied] = useState(false);
  const [openCite, setOpenCite] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [armAllTick, setArmAllTick] = useState(0);
  const [guardMeta, setGuardMeta] = useState<{ executor: string | null; ready: boolean; tapeNote: string | null }>({
    executor: null,
    ready: false,
    tapeNote: null,
  });
  const onGuardMeta = useCallback(
    (meta: { executor: string | null; ready: boolean; tapeNote: string | null }) => setGuardMeta(meta),
    [],
  );
  const [clock, setClock] = useState("--:--:--");
  const [liveHoldings, setLiveHoldings] = useState<Holding[] | null>(null);
  const [flight, setFlight] = useState<FlightRecord>(() => previewFlightRecord());
  const [rwa, setRwa] = useState<RwaChanges>(() => archivedRwa());
  const [rwaLive, setRwaLive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [manualRefresh, setManualRefresh] = useState(false);
  const [tokenQuery, setTokenQuery] = useState("");
  const [hideDust, setHideDust] = useState(true);
  const [guardRefreshTick, setGuardRefreshTick] = useState(0);
  const [deltaBusy, setDeltaBusy] = useState(false);
  const [deltaNote, setDeltaNote] = useState<string | null>(null);
  const scanned = useRef<string | null>(null);
  const walletRef = useRef<string | null>(null);
  walletRef.current = seat.demo ? null : seat.publicKey;
  const holdingsRef = useRef<Holding[] | null>(null);
  const balanceTimer = useRef<number | null>(null);

  const pullBalances = useCallback(async (address: string, keepSelection: boolean, fresh = false, signature = "") => {
    const key = `${address}:${fresh}:${signature}`;
    const existing = balanceInflight.get(key);
    if (existing) return existing;
    const job = (async () => {
      if (!readWalletView(address)) setScanning(true);
      const balances = scanWallet({ data: { address, fresh, signature, part: "balances" } })
        .then((scan) => {
          if (walletRef.current !== address) return;
          setRwa(scan.rwa);
          setRwaLive(scan.rwaLive);
          if (scan.live && scan.holdings.length > 0) {
            let merged: Holding[] = scan.holdings;
            setLiveHoldings((prev) => {
              merged = mergeHoldings(prev, scan.holdings);
              return merged;
            });
            if (walletRef.current !== address) return;
            holdingsRef.current = merged;
            setSelectedId((current) =>
              keepSelection && merged.some((row) => row.id === current) ? current : merged[0].id,
            );
            rememberView(address, { holdings: merged, rwa: scan.rwa, rwaLive: scan.rwaLive });
          } else if (!keepSelection) {
            setLiveHoldings(null);
            setSelectedId("claw");
          }
          if (!keepSelection && scan.reason) setWalletNote(scan.reason);
        })
        .catch(() => {
          if (!keepSelection && walletRef.current === address) setWalletNote("Wallet scan failed. Archived demo tape stays up.");
        })
        .finally(() => {
          if (walletRef.current === address) setScanning(false);
        });
      const profile = scanWallet({ data: { address, part: "profile" } })
        .then((scan) => {
          if (walletRef.current !== address) return;
          setFlight(scan.flight);
          rememberView(address, { flight: scan.flight });
        })
        .catch(() => undefined);
      await Promise.allSettled([balances, profile]);
    })().finally(() => {
      balanceInflight.delete(key);
    });
    balanceInflight.set(key, job);
    return job;
  }, []);

  const refreshBalancesSoon = useCallback(
    (address: string, signature = "") => {
      void pullBalances(address, true, true, signature);
      if (balanceTimer.current) window.clearTimeout(balanceTimer.current);
      balanceTimer.current = window.setTimeout(() => {
        balanceTimer.current = null;
        if (walletRef.current !== address) return;
        void pullBalances(address, true, true, signature);
      }, 3000);
    },
    [pullBalances],
  );

  useEffect(() => {
    return () => {
      if (balanceTimer.current) window.clearTimeout(balanceTimer.current);
    };
  }, []);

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
      if (balanceTimer.current) {
        window.clearTimeout(balanceTimer.current);
        balanceTimer.current = null;
      }
      setLiveHoldings(null);
      setFlight(previewFlightRecord());
      setRwa(archivedRwa());
      setRwaLive(false);
      setScanning(false);
      setWalletNote("Demo wallet armed. Dead Man's Switch stays simulated. No key is requested.");
      return;
    }
    if (!seat.publicKey) {
      if (balanceTimer.current) {
        window.clearTimeout(balanceTimer.current);
        balanceTimer.current = null;
      }
      if (scanned.current) {
        scanned.current = null;
        setLiveHoldings(null);
        setWalletNote("Wallet disconnected. Archived demo tape is on the glass.");
      }
      return;
    }
    if (scanned.current === seat.publicKey) return;
    setTokenQuery("");
    setHideDust(true);
    const cached = readWalletView(seat.publicKey);
    if (cached) {
      setLiveHoldings(cached.holdings);
      setFlight(cached.flight);
      setRwa(cached.rwa);
      setRwaLive(cached.rwaLive);
      setSelectedId((current) =>
        cached.holdings.some((row) => row.id === current) ? current : (cached.holdings[0]?.id ?? current),
      );
    } else if (scanned.current && scanned.current !== seat.publicKey) {
      setLiveHoldings(null);
      setFlight(previewFlightRecord());
    }
    scanned.current = seat.publicKey;
    if (!cached) setWalletNote("Reading balances…");
    void pullBalances(seat.publicKey, Boolean(cached), true);
  }, [seat.demo, seat.publicKey, pullBalances]);

  useEffect(() => {
    if (seat.demo || !seat.publicKey) return;
    const address = seat.publicKey;
    let stopped = false;
    let baseline: { fingerprint: string; mints: Set<string> } | null = null;
    let poll: number | null = null;
    let follow: number | null = null;
    let lastVisibleCheck = 0;

    const clearFollow = () => {
      if (follow == null) return;
      window.clearTimeout(follow);
      follow = null;
    };
    const stopPoll = () => {
      if (poll == null) return;
      window.clearInterval(poll);
      poll = null;
    };

    async function tick() {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const next = await readWalletFingerprint(address);
        if (!next || stopped || walletRef.current !== address) return;
        const mints = new Set(next.mints);
        if (!baseline) {
          baseline = { fingerprint: next.fingerprint, mints };
          return;
        }
        const previous = baseline;
        const added = next.mints.some((mint) => !previous.mints.has(mint));
        const removed = [...previous.mints].some((mint) => !mints.has(mint));
        if (previous.fingerprint === next.fingerprint && !added && !removed) return;
        const busy =
          [...balanceInflight.keys()].some((key) => key.startsWith(`${address}:`)) ||
          (phaseRef.current !== "idle" && phaseRef.current !== "done");
        if (busy) return;
        baseline = { fingerprint: next.fingerprint, mints };
        void pullBalances(address, true, true);
        if (added || removed) {
          clearFollow();
          follow = window.setTimeout(() => {
            follow = null;
            if (stopped || walletRef.current !== address) return;
            void pullBalances(address, true, true);
          }, 12_000);
        }
      } catch {
        // A missed poll is retried on the next interval.
      }
    }

    function start() {
      if (document.visibilityState !== "visible") return;
      void tick();
      if (poll == null) poll = window.setInterval(() => void tick(), 8_000);
    }

    function onVisibility() {
      if (document.visibilityState !== "visible") {
        stopPoll();
        return;
      }
      const now = Date.now();
      if (now - lastVisibleCheck < 5_000) {
        if (poll == null) poll = window.setInterval(() => void tick(), 8_000);
        return;
      }
      lastVisibleCheck = now;
      stopPoll();
      start();
    }

    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      stopPoll();
      clearFollow();
    };
  }, [seat.demo, seat.publicKey, pullBalances]);

  const tape = useMemo(() => {
    const source = liveHoldings ?? baseHoldings();
    return replayId ? overlayRug(source, replayId) : source;
  }, [liveHoldings, replayId]);

  const holdings = useMemo(
    () => tape.map((holding) => scoreHolding(holding, flight.threshold)),
    [tape, flight.threshold],
  );
  holdingsRef.current = liveHoldings;

  const visibleHoldings = useMemo(() => {
    const q = tokenQuery.trim().toLowerCase();
    return [...holdings]
      .sort((a, b) => b.usdValue - a.usdValue)
      .filter((holding) => {
        if (hideDust && holding.usdValue < 0.01) return false;
        if (!q) return true;
        return (
          holding.symbol.toLowerCase().includes(q) ||
          holding.name.toLowerCase().includes(q) ||
          holding.mint.toLowerCase().includes(q)
        );
      });
  }, [holdings, hideDust, tokenQuery]);

  const onEnriched = useCallback((mint: string, holding: Holding) => {
    const address = walletRef.current;
    if (!address) return;
    setLiveHoldings((prev) => {
      if (!prev || walletRef.current !== address) return prev;
      const next = prev.map((row) =>
        row.mint === mint
          ? {
              ...holding,
              enriched: true as const,
              usdValue: row.usdValue,
              rawAmount: row.rawAmount,
              priceUsd: row.priceUsd,
              uiAmount: row.uiAmount,
            }
          : row,
      );
      holdingsRef.current = next;
      rememberView(address, { holdings: next });
      return next;
    });
  }, []);

  const prioritizeMint = useHoldingEnrichment({
    address: seat.demo ? null : seat.publicKey,
    enabled: Boolean(!seat.demo && seat.publicKey && liveHoldings),
    visibleMints: visibleHoldings.map((holding) => holding.mint),
    getHolding: (mint) => holdingsRef.current?.find((row) => row.mint === mint),
    onEnriched,
  });

  const selected = holdings.find((h) => h.id === selectedId) ?? holdings[0];
  const suggested = usdcSafe ? "USDC" : (padOverride ?? "USDC");
  const realWallet = Boolean(seat.publicKey && !seat.demo);
  const overrideArmed = realWallet && coverOpen && selected.verdict !== "EJECT_NOW";

  useEffect(() => {
    setTriage(null);
    setPadOverride(null);
    setCoverOpen(false);
    setManualExitPct(100);
    setManualExitNote(null);
    setPhase("idle");
  }, [selected.id, replay]);

  useEffect(() => {
    if (phase === "done") {
      setManualExitPct(100);
      setManualExitNote(null);
    }
  }, [phase]);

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
    setManualExitNote(null);
    if (selected.mint === LANDING_PADS[suggested].mint) {
      setManualExitNote("This token is already the exit asset.");
      return;
    }
    const sized = manualSellAmount(selected.rawAmount, manualExitPct);
    if ("error" in sized) {
      setManualExitNote(sized.error);
      return;
    }
    setPhase("arming");
    setDeltaNote(null);
    let plan: EjectPlan;
    try {
      plan = await planEject({
        data: {
          inputMint: selected.mint,
          amount: sized.amount,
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
        if (manualExitPct < 100) setManualExitNote("Amount too small for a swap quote — try a higher percentage.");
        else setWalletNote(plan.error ?? "No executable Jupiter transaction. Nothing was signed.");
        setPhase("idle");
        return;
      }
      const drop = replay ? 0.68 : 0.22;
      const exitUsd = Math.round((selected.usdValue * manualExitPct) / 100);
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
      const exitUsd = Math.round((selected.usdValue * manualExitPct) / 100);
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
      if (seat.publicKey) {
        refreshBalancesSoon(seat.publicKey, exec.signature);
        setGuardRefreshTick((n) => n + 1);
      }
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
      ? "Asking Jupiter for a price"
      : phase === "slip1"
        ? "Trying a tight price"
        : phase === "slip3"
          ? "Widening the price"
          : phase === "slip5"
            ? "Last attempt before stopping"
            : phase === "signing"
              ? "Waiting for your signature"
              : phase === "done"
                ? "Swap sent"
                : "";

  const squadronUsd = seat.demo ? local.usd : remote.usd;
  const ejecting = phase !== "idle" && phase !== "done";
  const protectable = holdings.filter((row) => row.usdValue >= 0.01 && !delegationBlockReason(row.mint)).length;
  const protectedCount = holdings.filter(
    (row) => armRoster[row.mint] === "ARMED" || armRoster[row.mint] === "EXECUTING",
  ).length;
  const scannedReady = selected.enriched !== false;
  const statusLine = !scannedReady
    ? selected.liquidityUsd < 1000
      ? "Pool liquidity is almost gone — this token may not be exitable. Full risk score is still loading."
      : "Scanning this token. Balance and price are live — the full risk score is still loading."
    : selected.liquidityUsd < 1000
      ? "Pool liquidity is almost gone — this token may not be exitable."
      : selected.liquidityUsd < 10_000
        ? "Thin liquidity. Turn on Auto-Protect for a tighter exit band if volume drops."
        : selected.verdict === "EJECT_NOW"
          ? "Liquidity looks stressed. Exit now, or turn on Auto-Protect so Mayday can leave if it gets worse."
          : selected.verdict === "WATCH"
            ? "This token needs a closer look. Turn on Auto-Protect to exit automatically if a rug starts."
            : "No active rug signals. Turn on Auto-Protect to exit automatically if a rug starts.";
  const selectedLabel = scannedReady ? poolRiskLabel(selected) : selected.liquidityUsd < 1000 ? "Thin pool" : "Scanning";
  const selectedTone =
    !scannedReady && selectedLabel === "Scanning"
      ? "bg-white/10 text-slate"
      : selectedLabel === "Thin pool" || selectedLabel === "High risk"
        ? "bg-red/15 text-red"
        : selectedLabel === "Watch"
          ? "bg-amber/15 text-amber"
          : "bg-emerald/15 text-emerald";

  return (
    <div className="min-h-screen">
      <header className="w-full border-b border-white/10">
        <div className="mx-auto w-full max-w-[1440px] px-6 py-4 lg:px-10">
          <CockpitHeader
            clock={clock}
            replay={replay}
            live={Boolean(liveHoldings)}
            scanning={scanning}
            wallet={seat.publicKey}
            demo={seat.demo}
            reconnecting={seat.reconnecting}
            onReplay={armReplay}
            onConnect={seat.openWallet}
            onDemo={seat.useDemo}
            onDisconnect={() => void seat.disconnect()}
            onSwitch={seat.switchWallet}
          />
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1440px] px-6 py-6 lg:px-10">
      {replay && selected.enriched !== false && selected.verdict === "EJECT_NOW" && (
        <p className="mb-4 rounded-2xl bg-red/15 px-4 py-3 text-sm text-red">
          Replay is showing a historical rug on ${selected.symbol}. Score {selected.score}. Auto-exit line {flight.threshold}.
        </p>
      )}

      <section className="card mb-4 p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <ScanMark />
            <div>
              <p className="text-sm font-medium">
                {protectedCount > 0 ? "24/7 Auto-Protect active" : scanning ? "Scanning wallet" : "Scanning live"}
              </p>
              <p className="font-mono text-sm tabular-nums text-slate">
                {protectedCount} of {protectable} tokens protected
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setArmAllTick((n) => n + 1)}
            disabled={ejecting || protectable === 0}
            className="min-h-11 rounded-xl bg-white px-4 text-sm font-semibold text-[#090A0C] disabled:opacity-50"
          >
            Protect all (1 signature)
          </button>
        </div>
        <div className="mt-4 grid gap-3 border-t border-white/10 pt-4 sm:grid-cols-3">
          <div>
            <p className="text-xs text-slate">{seat.demo ? "Demo saved" : "Community saved"}</p>
            <p className="font-mono text-2xl tabular-nums text-emerald">{money(squadronUsd)}</p>
          </div>
          <div>
            <p className="text-xs text-slate">Your risk threshold</p>
            <p className="font-mono text-2xl tabular-nums">Auto-exit at {flight.threshold}/100</p>
          </div>
          <div className="flex items-end">
            <button type="button" onClick={() => setProfileOpen((v) => !v)} className="text-sm text-slate">
              Your trading profile {profileOpen ? "▴" : "▾"}
            </button>
          </div>
        </div>
        {profileOpen && <PilotFlightRecord flight={flight} />}
      </section>

      {walletNote && !walletNote.includes("/onchain/") && <p className="mb-4 text-sm text-slate">{walletNote}</p>}

      <section className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-2 xl:grid-cols-12">
        <div className="min-w-0 lg:col-span-1 xl:col-span-4">
        <RiskRadar
          holdings={visibleHoldings}
          selectedId={selected.id}
          picked={armPicks}
          watched={armRoster}
          live={Boolean(liveHoldings)}
          refreshing={manualRefresh}
          query={tokenQuery}
          hideDust={hideDust}
          onQuery={setTokenQuery}
          onToggleDust={() => setHideDust((on) => !on)}
          onRefresh={() => {
            if (!seat.publicKey || seat.demo || manualRefresh) return;
            setManualRefresh(true);
            void pullBalances(seat.publicKey, true, true).finally(() => setManualRefresh(false));
          }}
          onSelect={(id) => {
            setSelectedId(id);
            const row = holdings.find((holding) => holding.id === id);
            if (row?.enriched === false) prioritizeMint(row.mint);
          }}
          onToggleArm={(mint) => setArmPicks((prev) => ({ ...prev, [mint]: !prev[mint] }))}
        />
        </div>
        <div className="card min-w-0 p-4 sm:p-5 lg:col-span-1 xl:col-span-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">${selected.symbol}</h2>
              <p className="text-sm text-slate">{selected.name}</p>
            </div>
            <p
              className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${selectedTone}`}
            >
              {scannedReady ? `Score ${selected.score} · ${selectedLabel}` : selectedLabel}
            </p>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-slate">{statusLine}</p>
          <EjectorSwitch
            suggested={suggested}
            usdcSafe={usdcSafe}
            coverOpen={coverOpen}
            phase={phase}
            canPull={scannedReady && (selected.verdict === "EJECT_NOW" || overrideArmed)}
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
            part="pads"
          />
          <AutoPilotCard
            holding={selected}
            holdings={holdings.filter((row) => row.usdValue >= 0.01 || row.mint === selected.mint)}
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
            armAllTick={armAllTick}
            onMeta={onGuardMeta}
            onRescue={(next) => {
              showReceipt(next, next.demo);
              if (!next.demo) squadronTotals().then(setRemote).catch(() => undefined);
              setWalletNote(
                next.demo ? "3AM test finished. Nothing was broadcast." : next.solscan ?? "Auto-Protect rescue submitted.",
              );
            }}
            onNote={setWalletNote}
            onWalletRefresh={(signature) => {
              if (seat.publicKey && !seat.demo) void pullBalances(seat.publicKey, true, true, signature ?? "");
            }}
            guardRefreshTick={guardRefreshTick}
          />
          <EjectorSwitch
            suggested={suggested}
            usdcSafe={usdcSafe}
            coverOpen={coverOpen}
            phase={phase}
            canPull={scannedReady && (selected.verdict === "EJECT_NOW" || overrideArmed)}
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
            part="manual"
            manualExitPct={manualExitPct}
            onManualExitPct={(pct) => {
              setManualExitPct(pct);
              setManualExitNote(null);
            }}
            sellEstimate={selected.usdValue > 0 ? `~$${Math.round((selected.usdValue * manualExitPct) / 100)}` : null}
            manualExitNote={manualExitNote}
          />
          {receipt && (
            <div className="mt-5">
              <BlackBoxReceipt
                receipt={receipt}
                copied={copied}
                busy={deltaBusy}
                deltaNote={deltaNote}
                onCopy={copyLink}
                onRefresh={refreshDelta}
              />
            </div>
          )}
        </div>
        <div className="card min-w-0 p-4 sm:p-5 lg:col-span-2 xl:col-span-4">
          <ThreatBrief
            holding={selected}
            open={openCite}
            busy={triageBusy}
            triage={triage}
            executor={guardMeta.executor}
            ready={guardMeta.ready}
            tapeNote={guardMeta.tapeNote}
            tokenCount={holdings.length}
            threshold={flight.threshold}
            pad={suggested}
            onToggle={() => setOpenCite((v) => !v)}
            onGround={ground}
          />
        </div>
      </section>
      <p className="mt-8 text-center text-xs text-slate">
        Non-custodial · Tokens stay in your wallet · Powered by Jupiter & Solana · Revoke anytime
      </p>
      <p className="mt-2 text-center text-xs text-slate">
        <a
          href="https://www.coingecko.com/en/api"
          target="_blank"
          rel="noopener noreferrer"
          className="text-slate underline decoration-white/20 underline-offset-2"
        >
          Data by CoinGecko API
        </a>
      </p>
      </main>
    </div>
  );
}
