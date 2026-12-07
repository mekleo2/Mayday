import { BASE58_RE } from "@/lib/seat/constants";
import { fetchBalances } from "@/lib/seat/coingecko";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

type ParsedRow = {
  pubkey?: string;
  account?: {
    data?: {
      parsed?: {
        info?: { mint?: string; tokenAmount?: { amount?: string } };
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

async function rpc(method: string, params: unknown[]) {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { result?: { value?: ParsedRow[] } };
  return body.result ?? null;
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
  const [byMint, classic, token2022] = await Promise.all([
    rpc("getTokenAccountsByOwner", [owner, { mint }, { encoding: "jsonParsed" }]),
    rpc("getTokenAccountsByOwner", [owner, { programId: TOKEN_PROGRAM }, { encoding: "jsonParsed" }]),
    rpc("getTokenAccountsByOwner", [owner, { programId: TOKEN_2022 }, { encoding: "jsonParsed" }]),
  ]);
  const found = new Map<string, bigint>();
  collect(byMint?.value, mint, found);
  collect(classic?.value, mint, found);
  collect(token2022?.value, mint, found);
  let total = 0n;
  for (const amount of found.values()) total += amount;
  return total > 0n ? total.toString() : null;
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
