import { LANDING_PADS, type Pad } from "@/lib/seat/constants";

export type BlinkQuery = {
  id: string;
  token: string;
  saved: number;
  pad: Pad;
  score: number;
  mint: string;
};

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
    icon: `${origin}/og.jpg`,
    title: "Mayday — Emergency Wallet Rescue",
    description: `Structural score ${q.score}. $${q.saved} saved versus holding. Non-custodial — you sign. Landing mint ${pad.mint}.`,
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

export function completedPayload(origin: string, q: BlinkQuery) {
  const pad = LANDING_PADS[q.pad];
  return {
    type: "completed",
    icon: `${origin}/og.jpg`,
    title: `Ripcord staged · ${pad.ticker}`,
    description: `No key is held on the server. Open /eject/${q.id} to confirm the Black Box, or sign a Jupiter Swap V2 route from your wallet in the cockpit.`,
  };
}
