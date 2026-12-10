import { useCallback, useEffect, useRef } from "react";
import { enrichHolding } from "@/lib/seat/wallet.functions";
import type { Holding } from "@/lib/seat/types";

const TOP_N = 20;
const TOP_CONCURRENCY = 6;
const BATCH_SIZE = 20;
const BATCH_CONCURRENCY = 5;
const BATCH_PAUSE_MS = 350;
const BACKOFF_START_MS = 400;
const BACKOFF_CAP_MS = 8_000;

type EnrichArgs = {
  address: string | null;
  enabled: boolean;
  visibleMints: string[];
  getHolding: (mint: string) => Holding | undefined;
  onEnriched: (mint: string, holding: Holding) => void;
};

function sleep(ms: number, signal: AbortSignal, wake: { current: (() => void) | null }, interruptible: boolean) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = window.setTimeout(finish, ms);
    function finish() {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      if (wake.current === kick) wake.current = null;
      resolve();
    }
    function kick() {
      if (interruptible) finish();
    }
    wake.current = kick;
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function useHoldingEnrichment(args: EnrichArgs) {
  const argsRef = useRef(args);
  argsRef.current = args;
  const pins = useRef<string[]>([]);
  const wake = useRef<(() => void) | null>(null);
  const failures = useRef(new Map<string, number>());
  const finished = useRef(new Set<string>());

  const prioritize = useCallback((mint: string) => {
    if (finished.current.has(mint)) return;
    failures.current.delete(mint);
    pins.current = [mint, ...pins.current.filter((row) => row !== mint)];
    wake.current?.();
  }, []);

  useEffect(() => {
    if (!args.enabled || !args.address) return;
    const address = args.address;
    const ac = new AbortController();
    pins.current = [];
    failures.current = new Map();
    finished.current = new Set();
    let backoff = 0;
    let stopped = false;

    const stillHere = () => !stopped && !ac.signal.aborted && argsRef.current.address === address;

    function pending(mint: string) {
      if (finished.current.has(mint)) return false;
      const row = argsRef.current.getHolding(mint);
      if (!row || row.enriched !== false) return false;
      if (pins.current.includes(mint)) return (failures.current.get(mint) ?? 0) < 3;
      return (failures.current.get(mint) ?? 0) < 2;
    }

    async function enrichOne(mint: string): Promise<"ok" | "429" | "fail" | "skip" | "abort"> {
      if (finished.current.has(mint)) return "skip";
      if (!stillHere()) return "abort";
      const base = argsRef.current.getHolding(mint);
      if (!base || base.enriched !== false) {
        if (base && base.enriched !== false) {
          finished.current.add(mint);
          pins.current = pins.current.filter((row) => row !== mint);
        }
        return "skip";
      }
      try {
        const result = await enrichHolding({
          data: {
            mint: base.mint,
            symbol: base.symbol,
            name: base.name,
            usdValue: base.usdValue,
            rawAmount: base.rawAmount ?? "",
            priceUsd: base.priceUsd ?? 0,
            liquidityUsd: base.liquidityUsd,
            pool: base.pool,
            fdv: base.fdv,
            uiAmount: base.uiAmount ?? 0,
          },
          signal: ac.signal,
        });
        if (!stillHere()) return "abort";
        if (!result.ok) return "429";
        finished.current.add(mint);
        failures.current.delete(mint);
        pins.current = pins.current.filter((row) => row !== mint);
        backoff = 0;
        argsRef.current.onEnriched(mint, result.holding);
        return "ok";
      } catch {
        if (!stillHere()) return "abort";
        return "fail";
      }
    }

    async function pool(mints: string[], concurrency: number) {
      const queue = [...mints];
      const inflight = new Set<string>();
      let rateLimited = false;

      function take() {
        const pin = pins.current.find((mint) => pending(mint) && !inflight.has(mint));
        if (pin) {
          const index = queue.indexOf(pin);
          if (index >= 0) queue.splice(index, 1);
          inflight.add(pin);
          return pin;
        }
        while (queue.length > 0) {
          const next = queue.shift();
          if (!next || inflight.has(next) || !pending(next)) continue;
          inflight.add(next);
          return next;
        }
        return null;
      }

      async function worker() {
        while (!rateLimited && stillHere()) {
          const mint = take();
          if (!mint) return;
          try {
            const status = await enrichOne(mint);
            if (status === "429") rateLimited = true;
            if (status === "fail") {
              const count = (failures.current.get(mint) ?? 0) + 1;
              failures.current.set(mint, count);
              if (count >= 3) pins.current = pins.current.filter((row) => row !== mint);
            }
          } finally {
            inflight.delete(mint);
          }
        }
      }

      const width = Math.min(concurrency, Math.max(mints.length, 1));
      await Promise.all(Array.from({ length: width }, () => worker()));
      return rateLimited;
    }

    async function run() {
      while (stillHere()) {
        if (backoff > 0) {
          const wait = backoff;
          await sleep(wait, ac.signal, wake, true);
          if (!stillHere()) return;
        }
        const visible = argsRef.current.visibleMints.filter(pending);
        const pinList = pins.current.filter(pending);
        const top = visible.slice(0, TOP_N).filter((mint) => !pinList.includes(mint));
        if (pinList.length > 0 || top.length > 0) {
          const wave = [...pinList, ...top].slice(0, TOP_CONCURRENCY);
          const limited = await pool(wave, TOP_CONCURRENCY);
          if (!stillHere()) return;
          if (limited) backoff = backoff === 0 ? BACKOFF_START_MS : Math.min(BACKOFF_CAP_MS, backoff * 2);
          continue;
        }
        const rest = visible.filter((mint) => !pinList.includes(mint));
        if (rest.length === 0) {
          await sleep(200, ac.signal, wake, true);
          continue;
        }
        const limited = await pool(rest.slice(0, BATCH_SIZE), BATCH_CONCURRENCY);
        if (!stillHere()) return;
        if (limited) {
          backoff = backoff === 0 ? BACKOFF_START_MS : Math.min(BACKOFF_CAP_MS, backoff * 2);
          continue;
        }
        backoff = 0;
        await sleep(BATCH_PAUSE_MS, ac.signal, wake, true);
      }
    }

    void run();
    return () => {
      stopped = true;
      ac.abort();
      wake.current = null;
    };
  }, [args.address, args.enabled]);

  return prioritize;
}
