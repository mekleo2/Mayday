const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export type WalletFingerprint = {
  fingerprint: string;
  mints: string[];
};

type RpcRow = { id?: number; result?: unknown; error?: unknown };

async function rpcBatch(calls: { id: number; method: string; params: unknown[] }[]): Promise<RpcRow[] | null> {
  const res = await fetch("/api/solana/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(calls.map((call) => ({ jsonrpc: "2.0", id: call.id, method: call.method, params: call.params }))),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as RpcRow | RpcRow[] | null;
  return Array.isArray(body) ? body : body ? [body] : null;
}

function rowById(rows: RpcRow[], id: number) {
  const row = rows.find((item) => item.id === id);
  if (!row || row.error != null || !("result" in row)) return null;
  return row;
}

function lamportsOf(result: unknown) {
  if (typeof result === "number" && Number.isFinite(result)) return String(Math.trunc(result));
  const value = (result as { value?: number } | null)?.value;
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
  throw new Error("rpc");
}

function addAccounts(totals: Map<string, bigint>, result: unknown) {
  const value = (result as { value?: unknown[] } | null)?.value;
  if (!Array.isArray(value)) throw new Error("rpc");
  for (const row of value) {
    const info = (row as { account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: { amount?: string } } } } } })
      .account?.data?.parsed?.info;
    const mint = info?.mint;
    const amount = info?.tokenAmount?.amount;
    if (!mint || typeof amount !== "string" || !/^\d+$/.test(amount) || amount === "0") continue;
    totals.set(mint, (totals.get(mint) ?? 0n) + BigInt(amount));
  }
}

/** Confirmed SOL plus non-zero SPL and Token-2022 balances, via the same-origin RPC proxy. */
export async function readWalletFingerprint(owner: string): Promise<WalletFingerprint | null> {
  const confirmed = { commitment: "confirmed" };
  const rows = await rpcBatch([
    { id: 1, method: "getBalance", params: [owner, confirmed] },
    {
      id: 2,
      method: "getTokenAccountsByOwner",
      params: [owner, { programId: TOKEN_PROGRAM }, { encoding: "jsonParsed", commitment: "confirmed" }],
    },
    {
      id: 3,
      method: "getTokenAccountsByOwner",
      params: [owner, { programId: TOKEN_2022 }, { encoding: "jsonParsed", commitment: "confirmed" }],
    },
  ]);
  if (!rows) return null;
  const balance = rowById(rows, 1);
  const classic = rowById(rows, 2);
  const token2022 = rowById(rows, 3);
  if (!balance || !classic || !token2022) return null;
  try {
    const totals = new Map<string, bigint>();
    addAccounts(totals, classic.result);
    addAccounts(totals, token2022.result);
    const mints = [...totals.keys()].sort();
    const parts = [`SOL:${lamportsOf(balance.result)}`, ...mints.map((mint) => `${mint}:${totals.get(mint)!.toString()}`)];
    return { fingerprint: parts.join("|"), mints };
  } catch {
    return null;
  }
}
