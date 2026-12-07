import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { DEMO_WALLET } from "@/lib/seat/constants";
import { readWalletHint } from "@/lib/seat/wallet-session";

export type SignedPayload = { serialize: () => Uint8Array };

export type SeatWallet = {
  ready: boolean;
  demo: boolean;
  publicKey: string | null;
  connecting: boolean;
  reconnecting: boolean;
  openWallet: () => void;
  useDemo: () => void;
  disconnect: () => Promise<void>;
  switchWallet: () => void;
  signVersioned: (tx: unknown) => Promise<SignedPayload>;
};

type StackProps = {
  demo: boolean;
  setDemo: (demo: boolean) => void;
  pendingOpen: boolean;
  clearPending: () => void;
  children: (seat: SeatWallet) => ReactNode;
};

const idleSign = async (): Promise<SignedPayload> => {
  throw new Error("Connect a wallet before signing.");
};

export function SeatWalletRoot({ children }: { children: (seat: SeatWallet) => ReactNode }) {
  const [demo, setDemo] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [Stack, setStack] = useState<ComponentType<StackProps> | null>(null);

  useEffect(() => {
    setReconnecting(Boolean(readWalletHint()));
  }, []);

  useEffect(() => {
    let alive = true;
    import("@/components/wallet/solana-stack")
      .then((mod) => {
        if (alive) setStack(() => mod.SolanaStack);
      })
      .catch(() => {
        if (alive) setStack(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!Stack) {
    const seat: SeatWallet = {
      ready: false,
      demo,
      publicKey: demo ? DEMO_WALLET : null,
      connecting: false,
      reconnecting: reconnecting && !demo,
      openWallet: () => {
        setDemo(false);
        setPendingOpen(true);
      },
      useDemo: () => setDemo(true),
      disconnect: async () => setDemo(false),
      switchWallet: () => setPendingOpen(true),
      signVersioned: idleSign,
    };
    return children(seat);
  }

  return (
    <Stack demo={demo} setDemo={setDemo} pendingOpen={pendingOpen} clearPending={() => setPendingOpen(false)}>
      {children}
    </Stack>
  );
}
