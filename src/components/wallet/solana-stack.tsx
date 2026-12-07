import "@/lib/buffer-polyfill";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import type { VersionedTransaction } from "@solana/web3.js";
import { DEMO_WALLET } from "@/lib/seat/constants";
import {
  LAST_WALLET_KEY,
  clearWalletMemory,
  readWalletHint,
  restoreLastWallet,
  writeWalletHint,
} from "@/lib/seat/wallet-session";
import type { SeatWallet, SignedPayload } from "@/components/wallet/seat-wallet";

const ENDPOINT =
  (import.meta.env.VITE_SOLANA_RPC_URL as string | undefined)?.trim() || "https://api.mainnet-beta.solana.com";

type StackProps = {
  demo: boolean;
  setDemo: (demo: boolean) => void;
  pendingOpen: boolean;
  clearPending: () => void;
  children: (seat: SeatWallet) => ReactNode;
};

export function SolanaStack({ demo, setDemo, pendingOpen, clearPending, children }: StackProps) {
  restoreLastWallet();
  const endpoint = useMemo(() => ENDPOINT, []);
  const wallets = useMemo(() => [], []);
  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={wallets} autoConnect localStorageKey={LAST_WALLET_KEY}>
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
  const [reconnecting, setReconnecting] = useState(() => Boolean(readWalletHint()));
  const userDisconnect = useRef(false);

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
    if (publicKey) {
      setDemo(false);
      setPicker(false);
      setReconnecting(false);
      const name = wallet.wallet?.adapter.name;
      if (name) writeWalletHint(name);
      return;
    }
    if (!userDisconnect.current && readWalletHint()) setReconnecting(true);
  }, [publicKey, setDemo, wallet.wallet]);

  useEffect(() => {
    if (publicKey || userDisconnect.current) return;
    const hint = readWalletHint();
    if (!hint) return;
    let tries = 0;
    const id = window.setInterval(() => {
      tries += 1;
      const match = wallet.wallets.find((item) => item.adapter.name === hint);
      const ready =
        match &&
        (match.readyState === WalletReadyState.Installed || match.readyState === WalletReadyState.Loadable);
      if (ready && !match.adapter.connected && !wallet.connecting) {
        void match.adapter.autoConnect().catch(() => undefined);
        window.clearInterval(id);
        return;
      }
      if (match?.adapter.connected || tries >= 5) window.clearInterval(id);
    }, 100);
    return () => window.clearInterval(id);
  }, [publicKey, wallet.connecting, wallet.wallets]);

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
    reconnecting: reconnecting && !publicKey && !demo,
    openWallet: () => {
      setDemo(false);
      setPicker(true);
    },
    useDemo: () => {
      const hint = readWalletHint();
      void wallet.disconnect().finally(() => {
        if (hint && !userDisconnect.current) {
          try {
            localStorage.setItem(LAST_WALLET_KEY, JSON.stringify(hint));
          } catch {
            // Ignore.
          }
        }
      });
      setDemo(true);
      setReconnecting(false);
    },
    disconnect: async () => {
      userDisconnect.current = true;
      setReconnecting(false);
      setDemo(false);
      setPicker(false);
      clearWalletMemory();
      await wallet.disconnect();
    },
    switchWallet: () => {
      userDisconnect.current = true;
      setReconnecting(false);
      setDemo(false);
      clearWalletMemory();
      void wallet.disconnect().finally(() => {
        userDisconnect.current = false;
        setPicker(true);
      });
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
        className="card w-full max-w-sm p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Connect a wallet"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-base font-semibold">Connect a wallet</p>
          <button type="button" onClick={onClose} className="text-sm text-slate">
            Close
          </button>
        </div>
        <div className="flex flex-col gap-2">
          {ready.map((wallet) => (
            <button
              key={wallet.adapter.name}
              type="button"
              className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-[#191C22] px-3 text-sm"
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
                  ? "Opening"
                  : wallet.readyState === WalletReadyState.Installed
                    ? "Detected"
                    : "Open app"}
              </span>
            </button>
          ))}
          {install.map((wallet) => (
            <a
              key={wallet.adapter.name}
              href={wallet.adapter.url}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 text-sm text-slate"
            >
              <span>{wallet.adapter.name}</span>
              <span>Install</span>
            </a>
          ))}
        </div>
        {error ? <p className="mt-3 text-sm leading-relaxed text-amber">{error}</p> : null}
        <p className="mt-3 text-xs leading-relaxed text-slate">
          On a computer this opens the browser extension. On a phone it opens Phantom or Solflare.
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
