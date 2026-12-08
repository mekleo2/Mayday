const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export type WalletFingerprint = {
  fingerprint: string;
  mints: string[];
};

type RpcRow = { id?: number; result?: unknown; error?: unknown };

async function rpcBatch(calls: { id: number; method: string; params: unknown[] }[]): Promise<RpcRow[]> {
  const res = await fetch("/api/solana/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(calls.map((call) => ({ jsonrpc: "2.0", id: call.id, method: call.method, params: call.params }))),
  });
  if (!res.ok) throw new Error("rpc");
  const body = (await res.json()) as RpcRow | RpcRow[];
  const rows = Array.isArray(body) ? body : [body];
  if (rows.some((row) => row.error)) throw new Error("rpc");
  return rows;
}

function resultOf(rows: RpcRow[], id: number) {
  return rows.find((row) => row.id === id)?.result;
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
export async function readWalletFingerprint(owner: string): Promise<WalletFingerprint> {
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
  const totals = new Map<string, bigint>();
  addAccounts(totals, resultOf(rows, 2));
  addAccounts(totals, resultOf(rows, 3));
  const mints = [...totals.keys()].sort();
  const parts = [`SOL:${lamportsOf(resultOf(rows, 1))}`, ...mints.map((mint) => `${mint}:${totals.get(mint)!.toString()}`)];
  return { fingerprint: parts.join("|"), mints };
}
