export const PADS = ["GLDx", "SPYx", "NVDAx", "USDC"] as const;
export type Pad = (typeof PADS)[number];

export type LandingPad = {
  ticker: Pad;
  name: string;
  standard: "Token-2022" | "SPL Token";
  mint: string;
};

/** Verified Backed xStocks + canonical USDC. Never resolve by ticker. */
export const LANDING_PADS: Record<Pad, LandingPad> = {
  GLDx: {
    ticker: "GLDx",
    name: "Gold xStock (SPDR GLD)",
    standard: "Token-2022",
    mint: "Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re",
  },
  SPYx: {
    ticker: "SPYx",
    name: "SP500 xStock (SPDR SPY)",
    standard: "Token-2022",
    mint: "XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W",
  },
  NVDAx: {
    ticker: "NVDAx",
    name: "NVIDIA xStock",
    standard: "Token-2022",
    mint: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
  },
  USDC: {
    ticker: "USDC",
    name: "USD Coin",
    standard: "SPL Token",
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
};

/** Archived 24h RWA tape used to rank the fallback pad. Not a live quote. */
export const RWA_DAY: Record<Exclude<Pad, "USDC">, number> = {
  NVDAx: 1.6,
  SPYx: 0.8,
  GLDx: 0.4,
};

export const BASE_EJECT_THRESHOLD = 70;

export const WEIGHTS = {
  liquidityVelocity: 0.35,
  buySellCollapse: 0.25,
  volumePrice: 0.15,
  liqFdv: 0.15,
  gtHolder: 0.1,
} as const;

export const ENDPOINTS = {
  pools: "/onchain/networks/solana/tokens/{mint}/pools",
  ohlcv: "/onchain/networks/solana/pools/{pool}/ohlcv/minute",
  balances: "/onchain/wallets/{address}/balances",
  pnl: "/onchain/wallets/{address}/pnl",
  trades: "/onchain/networks/solana/wallets/{address}/trades",
  gt: "/onchain/networks/solana/tokens/{mint}/info",
} as const;

export const SLIP_LADDER = [100, 300, 500] as const;

export const DEMO_WALLET = "Demo11111111111111111111111111111111111111";

export const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
