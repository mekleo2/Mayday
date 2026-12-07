import type { FlightRecord, Holding } from "@/lib/seat/types";
import type { RwaChanges } from "@/lib/seat/parachute";

export const LAST_WALLET_KEY = "mayday:lastWallet";
const HINT_KEY = "mayday:walletHint";
const VIEW_PREFIX = "mayday:view:";
const VIEW_TTL_MS = 5 * 60 * 1000;

export type WalletView = {
  at: number;
  holdings: Holding[];
  flight: FlightRecord;
  rwa: RwaChanges;
  rwaLive: boolean;
};

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function session(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readWalletHint(): string | null {
  const value = storage()?.getItem(HINT_KEY)?.trim() ?? "";
  return value || null;
}

export function writeWalletHint(name: string) {
  const store = storage();
  if (!store || !name) return;
  try {
    store.setItem(HINT_KEY, name);
    if (!store.getItem(LAST_WALLET_KEY)) store.setItem(LAST_WALLET_KEY, JSON.stringify(name));
  } catch {
    // Private mode can reject storage writes.
  }
}

/** Put the adapter key back if a late inject or a non-user disconnect cleared it. */
export function restoreLastWallet() {
  const store = storage();
  const hint = readWalletHint();
  if (!store || !hint) return;
  try {
    if (!store.getItem(LAST_WALLET_KEY)) store.setItem(LAST_WALLET_KEY, JSON.stringify(hint));
  } catch {
    // Ignore.
  }
}

export function clearWalletMemory() {
  const local = storage();
  const tab = session();
  try {
    local?.removeItem(LAST_WALLET_KEY);
    local?.removeItem(HINT_KEY);
  } catch {
    // Ignore.
  }
  try {
    if (!tab) return;
    const keys: string[] = [];
    for (let i = 0; i < tab.length; i += 1) {
      const key = tab.key(i);
      if (key?.startsWith(VIEW_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => tab.removeItem(key));
  } catch {
    // Ignore.
  }
}

export function readWalletView(address: string): WalletView | null {
  try {
    const raw = session()?.getItem(VIEW_PREFIX + address);
    if (!raw) return null;
    const view = JSON.parse(raw) as WalletView;
    if (!view || typeof view.at !== "number" || Date.now() - view.at > VIEW_TTL_MS) return null;
    if (!Array.isArray(view.holdings)) return null;
    return view;
  } catch {
    return null;
  }
}

export function writeWalletView(address: string, view: Omit<WalletView, "at"> & { at?: number }) {
  try {
    session()?.setItem(
      VIEW_PREFIX + address,
      JSON.stringify({ ...view, at: view.at ?? Date.now() }),
    );
  } catch {
    // Ignore quota errors.
  }
}
