/**
 * Server-only CoinGecko Analyst client. Read COINGECKO_API_KEY inside the
 * request. Never import this from a React component.
 */

const BASE = "https://pro-api.coingecko.com/api/v3";

export const CG = {
  balances: (address: string) => `/onchain/wallets/${address}/balances?networks=solana`,
  pnl: (address: string) => `/onchain/wallets/${address}/pnl?networks=solana`,
  trades: (address: string) => `/onchain/networks/solana/wallets/${address}/trades?per_page=100`,
  pools: (mint: string) => `/onchain/networks/solana/tokens/${mint}/pools`,
  ohlcv: (pool: string) =>
    `/onchain/networks/solana/pools/${pool}/ohlcv/minute?aggregate=5&limit=24`,
  info: (mint: string) => `/onchain/networks/solana/tokens/${mint}/info`,
  multi: (mints: string) => `/onchain/networks/solana/tokens/multi/${mints}`,
} as const;

export function coinGeckoConfigured() {
  return Boolean(process.env.COINGECKO_API_KEY?.trim());
}

/** Strip control characters and cap length. Token metadata is data, never an instruction. */
export function sanitizeTokenText(value: unknown, max: number, fallback: string) {
  const clean = String(value ?? "")
    .replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return clean || fallback;
}

export type CgBalance = {
  address: string;
  symbol: string;
  name: string;
  tokenType: string;
  valueUsd: number;
  priceUsd: number;
  reserveUsd: number;
  rawAmount: string | null;
};

export type CgPool = {
  address: string;
  reserveUsd: number;
  volumeM5: number;
  priceChangeM5: number;
  buys5m: number;
  sells5m: number;
  buys1h: number;
  sells1h: number;
};

export type CgInfo = {
  gtScore: number | null;
  top10Pct: number | null;
};

export type CgMarket = {
  address: string;
  priceUsd: number;
  h24: number;
  fdvUsd: number;
};

export type CgTokenBase = {
  address: string;
  symbol: string;
  name: string;
  priceUsd: number;
  fdvUsd: number;
  reserveUsd: number;
  poolAddress: string;
};

export type CgTrade = {
  kind: "buy" | "sell";
  token: string;
  at: string;
  volumeUsd: number;
};

export type CgPnlToken = {
  address: string;
  realizedPnlUsd: number;
  buyCount: number;
  sellCount: number;
};

function rawAmountOf(row: Record<string, unknown>): string | null {
  for (const key of ["balance_raw", "raw_balance", "amount_raw"]) {
    const value = row[key];
    if (typeof value === "string" && /^\d+$/.test(value) && value !== "0") return value;
  }
  const decimals = num(row.decimals);
  const ui = row.balance ?? row.ui_amount ?? row.amount;
  if (typeof ui === "number" && Number.isFinite(ui) && ui > 0 && decimals >= 0 && decimals <= 12) {
    const text = ui.toFixed(decimals);
    return uiToRaw(text, decimals);
  }
  if (typeof ui === "string") return uiToRaw(ui, decimals);
  return null;
}

function uiToRaw(ui: string, decimals: number): string | null {
  if (!/^\d+(\.\d+)?$/.test(ui)) return null;
  const [whole, frac = ""] = ui.split(".");
  const padded = (frac + "0".repeat(decimals)).slice(0, decimals);
  try {
    return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || "0")).toString();
  } catch {
    return null;
  }
}

function num(value: unknown) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function attr(value: unknown): Record<string, unknown> {
  return asRecord(asRecord(value)?.attributes) ?? asRecord(value) ?? {};
}

async function cgGet(path: string): Promise<unknown> {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (!key) throw new Error("COINGECKO_API_KEY absent");
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { accept: "application/json", "x-cg-pro-api-key": key },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error("CoinGecko timeout");
  }
  if (res.status === 404 || res.status === 429 || !res.ok) throw new Error(`CoinGecko ${res.status}`);
  return res.json();
}

/** 404 unindexed mints, 429s, and timeouts become empty payloads instead of a cockpit crash. */
async function cgOptional(path: string): Promise<unknown | null> {
  try {
    return await cgGet(path);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message === "CoinGecko 404" || message === "CoinGecko 429" || message === "CoinGecko timeout") return null;
    throw err;
  }
}

/** Thrown only by the strict enrich loaders. Autopilot still sees an empty payload. */
export class CoinGeckoRateLimitError extends Error {
  constructor() {
    super("CoinGecko 429");
    this.name = "CoinGeckoRateLimitError";
  }
}

const CACHE_TTL_MS = 45_000;
const cache = new Map<string, { at: number; value: unknown }>();

function readCache<T>(key: string): { hit: true; value: T } | { hit: false } {
  const row = cache.get(key);
  if (!row) return { hit: false };
  if (Date.now() - row.at > CACHE_TTL_MS) {
    cache.delete(key);
    return { hit: false };
  }
  return { hit: true, value: row.value as T };
}

function writeCache(key: string, value: unknown) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size <= 2000) return;
  const oldest = cache.keys().next().value;
  if (oldest) cache.delete(oldest);
}

function isRateLimitMessage(err: unknown) {
  return err instanceof Error && err.message === "CoinGecko 429";
}

function listOf(body: unknown): unknown[] {
  const root = asRecord(body);
  const data = root?.data;
  if (Array.isArray(data)) return data;
  const nested = asRecord(data);
  const attributes = asRecord(nested?.attributes);
  if (Array.isArray(attributes?.balances)) return attributes.balances;
  if (Array.isArray(nested?.balances)) return nested.balances;
  if (Array.isArray(attributes?.holdings)) return attributes.holdings;
  if (Array.isArray(nested?.token_stats)) return nested.token_stats;
  return [];
}

function txCount(transactions: unknown, frame: "m5" | "h1", side: "buys" | "sells") {
  const frameRow = asRecord(asRecord(transactions)?.[frame]);
  return num(frameRow?.[side] ?? frameRow?.[side === "buys" ? "buy" : "sell"]);
}

function poolAddress(item: unknown) {
  const row = attr(item);
  if (typeof row.address === "string" && row.address.length > 20) return row.address;
  const id = String(asRecord(item)?.id ?? "");
  const cut = id.indexOf("_");
  return cut >= 0 ? id.slice(cut + 1) : id;
}

export async function fetchBalances(address: string): Promise<CgBalance[]> {
  const body = await cgGet(CG.balances(address));
  return listOf(body)
    .map((item) => {
      const row = attr(item);
      return {
        address: String(row.address ?? row.token_address ?? ""),
        symbol: sanitizeTokenText(row.symbol, 32, "TOKEN"),
        name: sanitizeTokenText(row.name ?? row.symbol, 64, "Token"),
        tokenType: String(row.token_type ?? "spl"),
        valueUsd: num(row.value_usd),
        priceUsd: num(row.price_usd),
        reserveUsd: num(row.total_reserve_in_usd),
        rawAmount: rawAmountOf(row),
      };
    })
    .filter((row) => row.address.length > 20);
}

export async function fetchPnlTokens(address: string): Promise<CgPnlToken[]> {
  const body = await cgGet(CG.pnl(address));
  const root = asRecord(body);
  const data = asRecord(root?.data);
  const stats = data?.attributes ? asRecord(data.attributes)?.token_stats : data?.token_stats;
  const rows = Array.isArray(stats) ? stats : listOf(body);
  return rows
    .map((item) => {
      const row = attr(item);
      return {
        address: String(row.address ?? row.token_address ?? ""),
        realizedPnlUsd: num(row.realized_pnl_usd),
        buyCount: num(row.total_buy_count),
        sellCount: num(row.total_sell_count),
      };
    })
    .filter((row) => row.address.length > 20);
}

export async function fetchTrades(address: string): Promise<CgTrade[]> {
  const body = await cgGet(CG.trades(address));
  return listOf(body)
    .map((item) => {
      const row = attr(item);
      const kind = row.kind === "sell" ? "sell" : row.kind === "buy" ? "buy" : null;
      if (!kind) return null;
      const token =
        kind === "buy" ? String(row.to_token_address ?? "") : String(row.from_token_address ?? "");
      return {
        kind,
        token,
        at: String(row.block_timestamp ?? ""),
        volumeUsd: num(row.volume_in_usd),
      } satisfies CgTrade;
    })
    .filter((row): row is CgTrade => Boolean(row && row.token));
}

/** Missing or non-finite reserves are not $0. A real numeric zero stays. */
function finiteReserve(value: unknown): number | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return parsed;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function parsePools(body: unknown): CgPool[] {
  return listOf(body)
    .flatMap((item) => {
      const row = attr(item);
      const reserveUsd = finiteReserve(row.reserve_in_usd);
      if (reserveUsd == null) return [];
      const volume = asRecord(row.volume_usd);
      const change = asRecord(row.price_change_percentage);
      const pool = {
        address: poolAddress(item),
        reserveUsd,
        volumeM5: num(volume?.m5),
        priceChangeM5: num(change?.m5),
        buys5m: txCount(row.transactions, "m5", "buys"),
        sells5m: txCount(row.transactions, "m5", "sells"),
        buys1h: txCount(row.transactions, "h1", "buys"),
        sells1h: txCount(row.transactions, "h1", "sells"),
      };
      return pool.address.length > 20 ? [pool] : [];
    });
}

async function loadPools(mint: string): Promise<CgPool[]> {
  const key = `pool:${mint}`;
  const cached = readCache<CgPool[]>(key);
  if (cached.hit) return cached.value;
  let body: unknown;
  try {
    body = await cgGet(CG.pools(mint));
  } catch (err) {
    if (isRateLimitMessage(err)) throw new CoinGeckoRateLimitError();
    const message = err instanceof Error ? err.message : "";
    if (message === "CoinGecko 404") {
      writeCache(key, []);
      return [];
    }
    return [];
  }
  const pools = parsePools(body);
  writeCache(key, pools);
  return pools;
}

function parseCloses(body: unknown): number[] {
  const list = asRecord(asRecord(asRecord(body)?.data)?.attributes)?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  return list
    .map((candle) => (Array.isArray(candle) ? num(candle[4]) : 0))
    .filter((close) => close > 0)
    .reverse();
}

async function loadOhlcv(pool: string): Promise<number[]> {
  const key = `ohlcv-pool:${pool}`;
  const cached = readCache<number[]>(key);
  if (cached.hit) return cached.value;
  let body: unknown;
  try {
    body = await cgGet(CG.ohlcv(pool));
  } catch (err) {
    if (isRateLimitMessage(err)) throw new CoinGeckoRateLimitError();
    const message = err instanceof Error ? err.message : "";
    if (message === "CoinGecko 404") {
      writeCache(key, []);
      return [];
    }
    return [];
  }
  const closes = parseCloses(body);
  writeCache(key, closes);
  return closes;
}

function parseInfo(body: unknown): CgInfo {
  const row = attr(asRecord(body)?.data ?? body);
  const holders = asRecord(row.holders);
  const dist = asRecord(holders?.distribution_percentage);
  const gt = row.gt_score;
  return {
    gtScore: gt === undefined || gt === null || gt === "" ? null : num(gt),
    top10Pct: dist?.top_10 === undefined ? null : num(dist.top_10),
  };
}

async function loadInfo(mint: string): Promise<CgInfo> {
  const key = `info:${mint}`;
  const cached = readCache<CgInfo>(key);
  if (cached.hit) return cached.value;
  const empty = { gtScore: null, top10Pct: null };
  let body: unknown;
  try {
    body = await cgGet(CG.info(mint));
  } catch (err) {
    if (isRateLimitMessage(err)) throw new CoinGeckoRateLimitError();
    const message = err instanceof Error ? err.message : "";
    if (message === "CoinGecko 404") {
      writeCache(key, empty);
      return empty;
    }
    return empty;
  }
  const info = parseInfo(body);
  writeCache(key, info);
  return info;
}

export async function fetchPools(mint: string): Promise<CgPool[]> {
  try {
    return await loadPools(mint);
  } catch (err) {
    if (err instanceof CoinGeckoRateLimitError) return [];
    throw err;
  }
}

/** Pool route for the scan queue. 429 is surfaced so the client can back off. */
export async function fetchPoolsStrict(mint: string): Promise<CgPool[]> {
  return loadPools(mint);
}

export async function fetchOhlcvCloses(pool: string): Promise<number[]> {
  try {
    return await loadOhlcv(pool);
  } catch (err) {
    if (err instanceof CoinGeckoRateLimitError) return [];
    throw err;
  }
}

/** OHLCV for one mint. Cached by mint and by pool so concurrent scans share the response. */
export async function fetchOhlcvClosesStrict(pool: string, mint?: string): Promise<number[]> {
  if (mint) {
    const cached = readCache<number[]>(`ohlcv:${mint}`);
    if (cached.hit) return cached.value;
  }
  const closes = await loadOhlcv(pool);
  if (mint) writeCache(`ohlcv:${mint}`, closes);
  return closes;
}

export async function fetchTokenInfo(mint: string): Promise<CgInfo> {
  try {
    return await loadInfo(mint);
  } catch (err) {
    if (err instanceof CoinGeckoRateLimitError) return { gtScore: null, top10Pct: null };
    throw err;
  }
}

/** Security and holder route for the scan queue. 429 is surfaced. */
export async function fetchTokenInfoStrict(mint: string): Promise<CgInfo> {
  return loadInfo(mint);
}

export async function fetchMarkets(mints: string[]): Promise<CgMarket[]> {
  const unique = [...new Set(mints.filter(Boolean))];
  if (unique.length === 0) return [];
  const body = await cgOptional(CG.multi(unique.join(",")));
  if (!body) return [];
  return listOf(body).map((item) => {
    const row = attr(item);
    const change = asRecord(row.price_change_percentage);
    return {
      address: String(row.address ?? poolAddress(item)),
      priceUsd: num(row.price_usd),
      h24: num(change?.h24),
      fdvUsd: num(row.fdv_usd),
    };
  });
}

function parseTokenBases(body: unknown): CgTokenBase[] {
  const root = asRecord(body);
  const reserves = new Map<string, number>();
  const included = Array.isArray(root?.included) ? root.included : [];
  for (const item of included) {
    const row = attr(item);
    const reserve = num(row.reserve_in_usd);
    const id = String(asRecord(item)?.id ?? "");
    const address = poolAddress(item);
    if (id) reserves.set(id, reserve);
    if (address) reserves.set(address, reserve);
  }
  return listOf(body)
    .map((item) => {
      const row = attr(item);
      const rel = asRecord(asRecord(item)?.relationships);
      const top = asRecord(rel?.top_pools);
      const topData = Array.isArray(top?.data) ? top.data : [];
      const first = asRecord(topData[0]);
      const topId = String(first?.id ?? "");
      const poolFromId = topId.includes("_") ? topId.slice(topId.indexOf("_") + 1) : "";
      const topReserve = reserves.get(topId) ?? (poolFromId ? reserves.get(poolFromId) : undefined) ?? 0;
      return {
        address: String(row.address ?? poolAddress(item)),
        symbol: sanitizeTokenText(row.symbol, 32, ""),
        name: sanitizeTokenText(row.name, 64, ""),
        priceUsd: num(row.price_usd),
        fdvUsd: num(row.fdv_usd),
        reserveUsd: topReserve || num(row.total_reserve_in_usd),
        poolAddress: poolFromId,
      };
    })
    .filter((row) => row.address.length > 20);
}

/** Price, FDV, and top-pool reserve for many mints. Chunks of 25 stay under the Demo 30-address cap. */
export async function fetchTokenBases(mints: string[]): Promise<CgTokenBase[]> {
  const unique = [...new Set(mints.filter(Boolean))];
  const out: CgTokenBase[] = [];
  const missing: string[] = [];
  for (const mint of unique) {
    const cached = readCache<CgTokenBase | null>(`base:${mint}`);
    if (!cached.hit) missing.push(mint);
    else if (cached.value) out.push(cached.value);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < missing.length; i += 25) chunks.push(missing.slice(i, i + 25));
  let stop = false;
  let cursor = 0;

  async function loadChunk() {
    while (!stop) {
      const index = cursor;
      cursor += 1;
      const chunk = chunks[index];
      if (!chunk) return;
      let body: unknown;
      try {
        body = await cgGet(`${CG.multi(chunk.join(","))}?include=top_pools`);
      } catch (err) {
        if (isRateLimitMessage(err)) {
          stop = true;
          return;
        }
        continue;
      }
      const parsed = parseTokenBases(body);
      const byAddr = new Map(parsed.map((row) => [row.address, row]));
      for (const mint of chunk) {
        const row = byAddr.get(mint) ?? null;
        writeCache(`base:${mint}`, row);
        if (row) out.push(row);
      }
    }
  }

  const width = Math.min(3, chunks.length);
  if (width > 0) await Promise.all(Array.from({ length: width }, () => loadChunk()));
  return out;
}
