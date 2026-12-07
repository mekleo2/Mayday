import { Shield } from "lucide-react";
import { Bezel } from "@/components/cockpit/Bezel";
import type { FlightRecord } from "@/lib/seat/types";

export function PilotFlightRecord({ flight }: { flight: FlightRecord }) {
  return (
    <Bezel className="p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-widest text-hud">
          <Shield className="size-4 text-cyan" aria-hidden />
          PILOT FLIGHT RECORD
        </h2>
        <div className="relative size-14 shrink-0 overflow-hidden border border-line" aria-hidden>
          <div className="radar-face absolute inset-0" />
          <div className="radar-sweep absolute inset-0" />
          <div className="absolute top-1/2 left-0 h-px w-full bg-line" />
          <div className="absolute top-0 left-1/2 h-full w-px bg-line" />
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <Metric label="ROUND TRIP" value={`${Math.round(flight.roundTripRate * 100)}%`} />
        <Metric label="LOSER HOLD" value={`${flight.loserHoldHours}h`} />
        <Metric label="WINNER HOLD" value={`${flight.winnerHoldHours}h`} />
      </dl>
      <p className="mt-3 font-mono text-xs leading-relaxed text-slate">
        Sensitivity {flight.sensitivity.toFixed(2)} tightened the eject line from 70 to {flight.threshold}.{" "}
        {flight.live ? "Live wallet tape." : "Archived preview tape."}
      </p>
      <p className="mt-1 overflow-x-auto font-mono text-xs whitespace-nowrap text-slate">{flight.source}</p>
    </Bezel>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-line bg-void px-2 py-2">
      <dt className="font-mono text-xs text-slate">{label}</dt>
      <dd className="font-mono text-lg text-hud">{value}</dd>
    </div>
  );
}
