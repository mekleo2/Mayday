import { BASE58_RE } from "@/lib/seat/constants";
import { fetchBalances } from "@/lib/seat/coingecko";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

type ParsedRow = {
  pubkey?: string;
  account?: {
    data?: {
      parsed?: {
        info?: { mint?: string; tokenAmount?: { amount?: string; decimals?: number } };
      };
    };
  };
};

export function rpcUrl() {
  const fromEnv = process.env.VITE_SOLANA_RPC_URL?.trim() || process.env.SOLANA_RPC_URL?.trim();
  if (fromEnv) return fromEnv;
  const alchemy = process.env.ALCHEMY_API_KEY?.trim();
  if (!alchemy) return "https://api.mainnet-beta.solana.com";
  if (/^https?:\/\//i.test(alchemy)) return alchemy;
  return `https://solana-mainnet.g.alchemy.com/v2/${alchemy}`;
}

async function rpc(method: string, params: unknown[]): Promise<unknown | null> {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { result?: unknown; error?: unknown };
  if (body.error || !("result" in body)) return null;
  return body.result ?? null;
}

function readConfig(minContextSlot?: number, encoding?: "jsonParsed") {
  const config: { commitment: "finalized"; encoding?: "jsonParsed"; minContextSlot?: number } = {
    commitment: "finalized",
  };
  if (encoding) config.encoding = encoding;
  if (minContextSlot != null && Number.isFinite(minContextSlot)) config.minContextSlot = minContextSlot;
  return config;
}

function collect(rows: ParsedRow[] | undefined, mint: string, into: Map<string, bigint>) {
  if (!rows) return;
  for (const row of rows) {
    const info = row.account?.data?.parsed?.info;
    const pubkey = row.pubkey;
    if (!pubkey || info?.mint !== mint) continue;
    const amount = info.tokenAmount?.amount;
    if (typeof amount === "string" && /^\d+$/.test(amount)) into.set(pubkey, BigInt(amount));
  }
}

async function rpcBalance(owner: string, mint: string) {
  const config = readConfig(undefined, "jsonParsed");
  const [byMint, classic, token2022] = await Promise.all([
    rpc("getTokenAccountsByOwner", [owner, { mint }, config]),
    rpc("getTokenAccountsByOwner", [owner, { programId: TOKEN_PROGRAM }, config]),
    rpc("getTokenAccountsByOwner", [owner, { programId: TOKEN_2022 }, config]),
  ]);
  const found = new Map<string, bigint>();
  collect((byMint as { value?: ParsedRow[] } | null)?.value, mint, found);
  collect((classic as { value?: ParsedRow[] } | null)?.value, mint, found);
  collect((token2022 as { value?: ParsedRow[] } | null)?.value, mint, found);
  let total = 0n;
  for (const amount of found.values()) total += amount;
  return total > 0n ? total.toString() : null;
}

export type ChainToken = { mint: string; raw: string; decimals: number; ui: number };

export type ChainBalances = { solLamports: string | null; tokens: ChainToken[] };

/** Slot the signature landed in, once the node will serve it. */
export async function signatureContextSlot(signature: string): Promise<number | undefined> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,128}$/.test(signature)) return undefined;
  const result = await rpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
  const value = (result as { value?: ({ slot?: number } | null)[] } | null)?.value?.[0];
  const slot = Number(value?.slot);
  return Number.isFinite(slot) && slot > 0 ? slot : undefined;
}

async function tokenAccounts(owner: string, filter: { mint: string } | { programId: string }, minContextSlot?: number) {
  const result = await rpc("getTokenAccountsByOwner", [owner, filter, readConfig(minContextSlot, "jsonParsed")]);
  const value = (result as { value?: ParsedRow[] } | null)?.value;
  return Array.isArray(value) ? value : null;
}

/** Full wallet token list plus SOL, read at finalized so a just-confirmed swap is visible. */
export async function finalizedBalances(owner: string, minContextSlot?: number): Promise<ChainBalances | null> {
  if (!BASE58_RE.test(owner)) return null;
  try {
    const [classic, token2022, sol] = await Promise.all([
      tokenAccounts(owner, { programId: TOKEN_PROGRAM }, minContextSlot),
      tokenAccounts(owner, { programId: TOKEN_2022 }, minContextSlot),
      rpc("getBalance", [owner, readConfig(minContextSlot)]),
    ]);
    if (!classic || !token2022) {
      if (minContextSlot != null) return finalizedBalances(owner);
      return null;
    }
    const tokens = new Map<string, ChainToken>();
    for (const row of [...classic, ...token2022]) {
      const info = row.account?.data?.parsed?.info;
      const mint = info?.mint;
      const amount = info?.tokenAmount?.amount;
      const decimals = Number(info?.tokenAmount?.decimals ?? 0);
      if (!mint || typeof amount !== "string" || !/^\d+$/.test(amount)) continue;
      const prev = tokens.get(mint);
      const raw = (BigInt(prev?.raw ?? "0") + BigInt(amount)).toString();
      const ui = Number(raw) / 10 ** (Number.isFinite(decimals) ? decimals : 0);
      tokens.set(mint, { mint, raw, decimals: Number.isFinite(decimals) ? decimals : 0, ui });
    }
    const lamports = typeof sol === "number" ? sol : (sol as { value?: number } | null)?.value;
    return {
      solLamports: typeof lamports === "number" && Number.isFinite(lamports) ? String(Math.trunc(lamports)) : null,
      tokens: [...tokens.values()],
    };
  } catch {
    if (minContextSlot != null) return finalizedBalances(owner);
    return null;
  }
}

export async function rawSplBalance(owner: string, mint: string): Promise<string | null> {
  if (!BASE58_RE.test(owner) || !BASE58_RE.test(mint)) return null;
  try {
    const fromRpc = await rpcBalance(owner, mint);
    if (fromRpc) return fromRpc;
  } catch {
    // Fall through to CoinGecko.
  }
  try {
    const rows = await fetchBalances(owner);
    const hit = rows.find((row) => row.address === mint);
    return hit?.rawAmount && hit.rawAmount !== "0" ? hit.rawAmount : null;
  } catch {
    return null;
  }
}
