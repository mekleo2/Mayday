import "@/lib/buffer-polyfill";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { PhantomWalletAdapter, SolflareWalletAdapter } from "@solana/wallet-adapter-wallets";
import type { VersionedTransaction } from "@solana/web3.js";
import { DEMO_WALLET } from "@/lib/seat/constants";
import type { SeatWallet, SignedPayload } from "@/components/wallet/seat-wallet";

const endpoint =
  (import.meta.env.VITE_SOLANA_RPC_URL as string | undefined)?.trim() || "https://api.mainnet-beta.solana.com";

type StackProps = {
  demo: boolean;
  setDemo: (demo: boolean) => void;
  pendingOpen: boolean;
  clearPending: () => void;
  children: (seat: SeatWallet) => ReactNode;
};

export function SolanaStack({ demo, setDemo, pendingOpen, clearPending, children }: StackProps) {
  const wallets = useMemo(() => [new PhantomWalletAdapter(), new SolflareWalletAdapter()], []);
  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={wallets} autoConnect={false}>
        <Bridge demo={demo} setDemo={setDemo} pendingOpen={pendingOpen} clearPending={clearPending}>
          {children}
        </Bridge>
      </WalletProvider>
    </ConnectionProvider>
  );
}

function Bridge({ demo, setDemo, pendingOpen, clearPending, children }: StackProps) {
  const wallet = useWallet();
  const publicKey = wallet.publicKey?.toBase58() ?? null;
  const [picker, setPicker] = useState(false);

  useEffect(() => {
    const flag = globalThis as { __ejectorSeekerRegistered?: boolean };
    if (flag.__ejectorSeekerRegistered) return;
    flag.__ejectorSeekerRegistered = true;
    void import("@solana-mobile/seeker-connect-wallet-standard")
      .then(({ registerSeekerConnect }) => {
        try {
          registerSeekerConnect({
            relayDomain: "relay.solanamobile.com",
            identity: {
              name: "Mayday",
              uri: window.location.origin,
              icon: "/favicon.svg",
            },
          });
        } catch {
          flag.__ejectorSeekerRegistered = false;
        }
      })
      .catch(() => {
        flag.__ejectorSeekerRegistered = false;
      });
  }, []);

  useEffect(() => {
    if (publicKey) setDemo(false);
  }, [publicKey, setDemo]);

  useEffect(() => {
    if (pendingOpen) {
      setDemo(false);
      setPicker(true);
      clearPending();
    }
  }, [pendingOpen, setDemo, clearPending]);

  const seat: SeatWallet = {
    ready: true,
    demo: demo && !publicKey,
    publicKey: demo && !publicKey ? DEMO_WALLET : publicKey,
    connecting: wallet.connecting,
    openWallet: () => {
      setDemo(false);
      setPicker(true);
    },
    useDemo: () => {
      void wallet.disconnect().catch(() => undefined);
      setDemo(true);
    },
    disconnect: async () => {
      setDemo(false);
      await wallet.disconnect();
    },
    signVersioned: async (tx: unknown) => {
      if (!wallet.signTransaction) throw new Error("This wallet cannot sign the eject transaction.");
      const signed = await wallet.signTransaction(tx as VersionedTransaction);
      return signed as SignedPayload;
    },
  };

  return (
    <>
      {children(seat)}
      {picker ? <WalletPicker onClose={() => setPicker(false)} /> : null}
    </>
  );
}

function WalletPicker({ onClose }: { onClose: () => void }) {
  const { wallets, select } = useWallet();
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ranked = [...wallets].sort((a, b) => rank(a.readyState) - rank(b.readyState));
  const seen = new Set<string>();
  const unique = ranked.filter((wallet) => {
    if (seen.has(wallet.adapter.name)) return false;
    seen.add(wallet.adapter.name);
    return true;
  });
  const ready = unique.filter(
    (wallet) =>
      wallet.readyState === WalletReadyState.Installed || wallet.readyState === WalletReadyState.Loadable,
  );
  const install = unique.filter((wallet) => !ready.includes(wallet));

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-4 sm:items-center"
      role="presentation"
      onMouseDown={onClose}
    >
      <div
        className="bezel w-full max-w-sm bg-panel p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Connect a wallet"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="font-mono text-xs tracking-widest text-cyan">CONNECT WALLET</p>
          <button type="button" onClick={onClose} className="font-mono text-xs text-slate">
            CLOSE
          </button>
        </div>
        <div className="flex flex-col gap-2">
          {ready.map((wallet) => (
            <button
              key={wallet.adapter.name}
              type="button"
              className="flex min-h-11 items-center justify-between gap-3 border border-line bg-elevated px-3 font-mono text-xs text-hud"
              onClick={() => {
                setError(null);
                setOpening(wallet.adapter.name);
                select(wallet.adapter.name);
                void wallet.adapter.connect().then(
                  () => onClose(),
                  (err: unknown) => {
                    setOpening(null);
                    setError(err instanceof Error ? err.message : "That wallet did not open.");
                  },
                );
              }}
            >
              <span>{wallet.adapter.name}</span>
              <span className="text-emerald">
                {opening === wallet.adapter.name
                  ? "OPENING"
                  : wallet.readyState === WalletReadyState.Installed
                    ? "DETECTED"
                    : "OPEN APP"}
              </span>
            </button>
          ))}
          {install.map((wallet) => (
            <a
              key={wallet.adapter.name}
              href={wallet.adapter.url}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-11 items-center justify-between gap-3 border border-line px-3 font-mono text-xs text-slate"
            >
              <span>{wallet.adapter.name}</span>
              <span>INSTALL</span>
            </a>
          ))}
        </div>
        {error ? <p className="mt-3 font-mono text-[11px] leading-relaxed text-amber">{error}</p> : null}
        <p className="mt-3 font-mono text-[11px] leading-relaxed text-slate">
          Desktop opens the browser extension. A phone opens the Phantom or Solflare app on this site.
        </p>
      </div>
    </div>
  );
}

function rank(state: WalletReadyState) {
  if (state === WalletReadyState.Installed) return 0;
  if (state === WalletReadyState.Loadable) return 1;
  return 2;
}
