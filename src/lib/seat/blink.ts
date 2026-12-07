import { LANDING_PADS, type Pad } from "@/lib/seat/constants";

export type BlinkQuery = {
  id: string;
  token: string;
  saved: number;
  pad: Pad;
  score: number;
  mint: string;
};

export function bareBlinkPayload(origin: string) {
  const mintField = { name: "mint", label: "Paste SPL token mint address", required: true };
  const pads = ["USDC", "GLDx", "SPYx", "NVDAx"] as const;
  return {
    type: "action",
    icon: `${origin}/og.png`,
    title: "Mayday — Emergency Wallet Rescue",
    description:
      "Non-custodial Solana emergency exit. Enter any SPL token mint to route an immediate Jupiter rescue swap into USDC or tokenized RWAs — you sign in your wallet.",
    label: "Rescue Token",
    links: {
      actions: pads.map((pad) => ({
        type: "transaction",
        label: pad === "USDC" ? "Rescue into USDC" : `Rescue into ${pad}`,
        href: `${origin}/api/actions/eject?mint={mint}&pad=${pad}`,
        parameters: [mintField],
      })),
    },
  };
}

export function blinkDescription(q: Pick<BlinkQuery, "score" | "saved" | "pad">) {
  const score = Math.round(q.score);
  const exit = `Non-custodial Jupiter exit into ${q.pad}. You sign in your wallet.`;
  if (q.saved > 0) {
    const saved = Number.isInteger(q.saved) ? q.saved.toLocaleString("en-US") : q.saved.toLocaleString("en-US", { maximumFractionDigits: 2 });
    return `Risk score ${score}/100 · $${saved} saved · ${exit}`;
  }
  return `Risk score ${score}/100 · ${exit}`;
}

export function blinkPayload(origin: string, q: BlinkQuery) {
  const pad = LANDING_PADS[q.pad];
  const params = new URLSearchParams({
    id: q.id,
    token: q.token,
    saved: String(q.saved),
    pad: q.pad,
    score: String(q.score),
    mint: q.mint,
  });
  return {
    type: "action",
    icon: `${origin}/og.png`,
    title: "Mayday — Emergency Wallet Rescue",
    description: blinkDescription(q),
    label: "Mayday — Emergency Wallet Rescue",
    links: {
      actions: [
        {
          type: "transaction",
          label: `Land in ${pad.ticker}`,
          href: `${origin}/api/actions/eject?${params.toString()}`,
        },
      ],
    },
  };
}

export function appOrigin() {
  const fromEnv = String(import.meta.env.VITE_APP_URL || "https://mayday-one-iota.vercel.app").replace(/\/+$/, "");
  return fromEnv || "https://mayday-one-iota.vercel.app";
}

export function rescueActionUrl(q: {
  mint: string;
  token: string;
  pad: Pad;
  score: number;
  saved?: number;
  id?: string;
}) {
  const params = new URLSearchParams({
    mint: q.mint,
    token: q.token,
    pad: q.pad,
    score: String(Math.round(q.score)),
  });
  if (q.saved != null) params.set("saved", String(q.saved));
  if (q.id) params.set("id", q.id);
  return `${appOrigin()}/api/actions/eject?${params.toString()}`;
}

export function blinkPageUrl(q: {
  mint: string;
  token: string;
  pad: Pad;
  score: number;
  saved?: number;
  id?: string;
}) {
  const params = new URLSearchParams({
    mint: q.mint,
    token: q.token,
    pad: q.pad,
    score: String(Math.round(q.score)),
  });
  if (q.saved != null) params.set("saved", String(q.saved));
  if (q.id) params.set("id", q.id);
  return `${appOrigin()}/blink?${params.toString()}`;
}

export function completedPayload(origin: string, q: BlinkQuery) {
  const pad = LANDING_PADS[q.pad];
  return {
    type: "completed",
    icon: `${origin}/og.png`,
    title: `Ripcord staged · ${pad.ticker}`,
    description: `No key is held on the server. Open /eject/${q.id} to confirm the Black Box, or sign a Jupiter Swap V2 route from your wallet in the cockpit.`,
  };
}
