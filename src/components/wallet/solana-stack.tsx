import "@/lib/buffer-polyfill";
import { useEffect, useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { WalletModalProvider, useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter, SolflareWalletAdapter } from "@solana/wallet-adapter-wallets";
import "@solana/wallet-adapter-react-ui/styles.css";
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
        <WalletModalProvider>
          <Bridge demo={demo} setDemo={setDemo} pendingOpen={pendingOpen} clearPending={clearPending}>
            {children}
          </Bridge>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

function Bridge({
  demo,
  setDemo,
  pendingOpen,
  clearPending,
  children,
}: StackProps) {
  const wallet = useWallet();
  const modal = useWalletModal();
  const publicKey = wallet.publicKey?.toBase58() ?? null;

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
      modal.setVisible(true);
      clearPending();
    }
  }, [pendingOpen, modal, setDemo, clearPending]);

  const seat: SeatWallet = {
    ready: true,
    demo: demo && !publicKey,
    publicKey: demo && !publicKey ? DEMO_WALLET : publicKey,
    connecting: wallet.connecting,
    openWallet: () => {
      setDemo(false);
      modal.setVisible(true);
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

  return children(seat);
}
