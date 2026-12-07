const KEY = "ejector-seat-squadron";

export type SquadronState = {
  count: number;
  usd: number;
  seen: string[];
};

const empty: SquadronState = { count: 0, usd: 0, seen: [] };

export function readSquadron(): SquadronState {
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as SquadronState;
    return {
      count: Number(parsed.count) || 0,
      usd: Number(parsed.usd) || 0,
      seen: Array.isArray(parsed.seen) ? parsed.seen : [],
    };
  } catch {
    return empty;
  }
}

export function recordEject(id: string, usd: number): SquadronState {
  const current = readSquadron();
  if (current.seen.includes(id)) return current;
  const next: SquadronState = {
    count: current.count + 1,
    usd: Math.round(current.usd + usd),
    seen: [...current.seen, id].slice(-40),
  };
  window.localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}
