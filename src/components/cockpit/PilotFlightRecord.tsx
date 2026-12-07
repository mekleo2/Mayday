import type { FlightRecord } from "@/lib/seat/types";

export function ScanMark() {
  return (
    <div className="radar-badge" aria-hidden>
      <div className="radar-face absolute inset-0" />
      <div className="radar-sweep absolute inset-0" />
    </div>
  );
}

export function PilotFlightRecord({ flight }: { flight: FlightRecord }) {
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      <Metric label="Round trips" value={`${Math.round(flight.roundTripRate * 100)}%`} />
      <Metric label="Loser hold" value={`${flight.loserHoldHours}h`} />
      <Metric label="Winner hold" value={`${flight.winnerHoldHours}h`} />
      <p className="text-sm leading-relaxed text-slate sm:col-span-3">
        Your history tightened the auto-exit line from 70 to {flight.threshold} out of 100. Sensitivity{" "}
        <span className="font-mono tabular-nums">{flight.sensitivity.toFixed(2)}</span>.{" "}
        {flight.live ? "Calculated from this wallet." : "Using the demo history."}
      </p>
      <p className="overflow-x-auto font-mono text-xs whitespace-nowrap text-slate sm:col-span-3">{flight.source}</p>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-[#191C22] px-3 py-2">
      <dt className="text-xs text-slate">{label}</dt>
      <dd className="font-mono text-lg tabular-nums">{value}</dd>
    </div>
  );
}
