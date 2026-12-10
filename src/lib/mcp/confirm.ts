import { armAutoPilotGuard, disarmAutoPilotGuard, verifySplSignature } from "@/lib/seat/autopilot";
import { rpcUrl } from "@/lib/seat/token-balance";
import { guardId, listWalletGuards } from "@/lib/mcp/guards";
import { verifyIntentToken } from "@/lib/mcp/intents";
import { publicExecutor, walletOverview } from "@/lib/mcp/overview";

type ParsedAccount = {
  pubkey: string;
  program: string;
  mint?: string;
  owner?: string;
  delegate?: string | null;
  delegatedAmount?: { amount?: string; decimals?: number };
  tokenAmount?: { amount?: string; decimals?: number };
};

async function rpc(method: string, params: unknown[]) {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) return null;
  return body.result ?? null;
}

function accountsOf(result: unknown, program: string): ParsedAccount[] {
  const value = (result as { value?: { pubkey?: string; account?: { data?: { parsed?: { info?: Omit<ParsedAccount, "pubkey" | "program"> } } } }[] } | null)?.value;
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    const info = row.account?.data?.parsed?.info;
    if (!info || !row.pubkey) return [];
    return [{ ...info, pubkey: row.pubkey, program }];
  });
}

function delegateStillSet(account: ParsedAccount | undefined, executor: string | null) {
  const amount = account?.delegatedAmount?.amount ?? "0";
  if (!account?.delegate || amount === "0") return false;
  return executor ? account.delegate === executor : true;
}

export async function confirmIntent(intentId: string, signature: string) {
  const verified = verifyIntentToken(intentId);
  if (!verified.ok) return { error: verified.error };
  const intent = verified.payload;
  if (intent.action !== "arm" && intent.action !== "disarm") {
    return { error: "confirm_guard_activation only accepts arm or disarm intents." };
  }
  const tx = (await rpc("getTransaction", [
    signature,
    { commitment: "confirmed", maxSupportedTransactionVersion: 1, encoding: "jsonParsed" },
  ])) as {
    meta?: { err?: unknown };
    transaction?: { message?: { accountKeys?: ({ pubkey?: string; signer?: boolean } | string)[] } };
  } | null;
  if (!tx) return { error: "Transaction is not confirmed yet. Wait and retry." };
  if (tx.meta?.err) return { error: "The transaction failed on-chain." };
  const keys = tx.transaction?.message?.accountKeys ?? [];
  const signedByWallet = keys.some((key) => {
    if (typeof key === "string") return key === intent.wallet;
    return key.pubkey === intent.wallet && key.signer === true;
  });
  if (!signedByWallet) return { error: "The intent wallet did not sign this transaction." };

  const [classic, token2022] = await Promise.all([
    rpc("getTokenAccountsByOwner", [intent.wallet, { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }, { encoding: "jsonParsed", commitment: "confirmed" }]),
    rpc("getTokenAccountsByOwner", [intent.wallet, { programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" }, { encoding: "jsonParsed", commitment: "confirmed" }]),
  ]);
  const accounts = [
    ...accountsOf(classic, "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
    ...accountsOf(token2022, "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"),
  ];
  const executor = publicExecutor();
  const guards = await listWalletGuards(intent.wallet);

  if (intent.action === "arm") {
    if (!executor) return { error: "VITE_EXECUTOR_PUBLIC_KEY is not configured." };
    const board = await walletOverview(intent.wallet);
    const armed = [];
    for (const mint of intent.mints) {
      const account = accounts.find((row) => row.mint === mint && row.delegate === executor && (row.delegatedAmount?.amount ?? "0") !== "0");
      if (!account?.delegatedAmount?.amount) return { error: `On-chain delegate was not found for ${mint}.` };
      const token = board.tokens.find((row) => row.mint === mint);
      const existing = guards.find((row) => row.mint === mint);
      const symbol = token?.symbol ?? existing?.symbol ?? "TOKEN";
      const result = await armAutoPilotGuard({
        walletAddress: intent.wallet,
        mint,
        symbol,
        decimals: account.delegatedAmount.decimals ?? account.tokenAmount?.decimals ?? existing?.decimals ?? 0,
        tokenProgramId: account.program,
        userInputAta: account.pubkey,
        approvedRawAmount: account.delegatedAmount.amount,
        parachutePad: intent.destination ?? "USDC",
        usdValue: token?.valueUsd ?? 0,
        threshold: board.riskProfile.threshold,
        holding: token ?? { mint, symbol, name: symbol, liquidityUsd: 0 },
        demo: false,
        approveSignature: signature,
        previousNonce: "",
      });
      armed.push(result.guard);
    }
    return {
      verified: true,
      action: intent.action,
      signature,
      solscanUrl: `https://solscan.io/tx/${signature}`,
      guards: armed,
    };
  }

  const disarmed = [];
  for (const mint of intent.mints) {
    const account = accounts.find((row) => row.mint === mint);
    if (delegateStillSet(account, executor)) return { error: `Delegate is still set for ${mint}.` };
    const existing = guards.find((row) => row.mint === mint);
    if (!existing) return { error: `No guard found for ${mint}.` };
    try {
      await verifySplSignature({
        signature,
        wallet: intent.wallet,
        mint,
        ata: existing.userInputAta,
        kind: "revoke",
      });
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Revoke could not be verified." };
    }
    const result = await disarmAutoPilotGuard({
      id: guardId(intent.wallet, mint),
      walletAddress: intent.wallet,
      drillNonce: existing.drillNonce,
    });
    disarmed.push(result.guard);
  }
  return {
    verified: true,
    action: intent.action,
    signature,
    solscanUrl: `https://solscan.io/tx/${signature}`,
    guards: disarmed,
  };
}
