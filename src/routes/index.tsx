import { createFileRoute } from "@tanstack/react-router";
import { Cockpit } from "@/components/cockpit/Cockpit";
import { SeatWalletRoot } from "@/components/wallet/seat-wallet";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <SeatWalletRoot>{(seat) => <Cockpit seat={seat} />}</SeatWalletRoot>;
}