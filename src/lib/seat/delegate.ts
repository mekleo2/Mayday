import {
  TOKEN_2022_PROGRAM_ID_STR,
  TOKEN_PROGRAM_ID_STR,
  delegationBlockReason,
} from "@/lib/seat/delegate-policy";

/** Client-signed SPL approve / revoke. The executor secret never enters this file. */

export {
  TOKEN_2022_PROGRAM_ID_STR,
  TOKEN_PROGRAM_ID_STR,
  delegationBlockReason,
  outputTokenProgramId,
} from "@/lib/seat/delegate-policy";

export function browserRpc() {
  if (typeof window !== "undefined") return new URL("/api/solana/rpc", window.location.origin).toString();
  const fromEnv = import.meta.env.VITE_SOLANA_RPC_URL;
  return typeof fromEnv === "string" && fromEnv.trim() ? fromEnv.trim() : "https://api.mainnet-beta.solana.com";
}

export type DelegatedApprove = {
  transaction: { serialize: () => Uint8Array };
  userInputAta: string;
  tokenProgramId: string;
  approvedRawAmount: string;
  decimals: number;
};

export type ApproveLeg = {
  mint: string;
  userInputAta: string;
  tokenProgramId: string;
  approvedRawAmount: string;
  decimals: number;
};

/** One Solana transaction holds this many approve-checked instructions. */
const MAX_APPROVES_PER_TX = 8;

async function solana() {
  if (!import.meta.env.SSR) {
    const { installBrowserBuffer } = await import("@/lib/buffer-polyfill");
    installBrowserBuffer();
  }
  const web3 = await import("@solana/web3.js");
  const spl = await import("@solana/spl-token");
  return { web3, spl };
}

function programKey(web3: typeof import("@solana/web3.js"), programId: string) {
  if (programId !== TOKEN_PROGRAM_ID_STR && programId !== TOKEN_2022_PROGRAM_ID_STR) {
    throw new Error("Unsupported token program.");
  }
  return new web3.PublicKey(programId);
}

type Web3 = typeof import("@solana/web3.js");
type Spl = typeof import("@solana/spl-token");

async function readDecimals(
  connection: InstanceType<Web3["Connection"]>,
  mint: InstanceType<Web3["PublicKey"]>,
  data: Uint8Array,
): Promise<number | null> {
  const byte = data.length > 44 ? data[44] : 0;
  if (byte > 0 && byte <= 18) return byte;
  const parsed = await connection.getParsedAccountInfo(mint).catch(() => null);
  const body = parsed?.value?.data;
  const decimals =
    body && typeof body !== "string" && "parsed" in body
      ? Number((body.parsed as { info?: { decimals?: number } }).info?.decimals)
      : NaN;
  if (Number.isInteger(decimals) && decimals > 0 && decimals <= 18) return decimals;
  return null;
}

async function buildApproveLeg(
  web3: Web3,
  spl: Spl,
  connection: InstanceType<Web3["Connection"]>,
  owner: InstanceType<Web3["PublicKey"]>,
  delegate: InstanceType<Web3["PublicKey"]>,
  mintAddress: string,
): Promise<{ ok: true; ix: InstanceType<Web3["TransactionInstruction"]>; leg: ApproveLeg } | { ok: false; mint: string; reason: string }> {
  const blocked = delegationBlockReason(mintAddress);
  if (blocked) return { ok: false, mint: mintAddress, reason: blocked };
  let mint: InstanceType<Web3["PublicKey"]>;
  try {
    mint = new web3.PublicKey(mintAddress);
  } catch {
    return { ok: false, mint: mintAddress, reason: "That mint is not a Solana address." };
  }
  const mintInfo = await connection.getAccountInfo(mint);
  if (!mintInfo || mintInfo.data.length < 45) {
    return { ok: false, mint: mintAddress, reason: "Mint account was not found on mainnet." };
  }
  const programId = mintInfo.owner.toBase58();
  if (programId !== TOKEN_PROGRAM_ID_STR && programId !== TOKEN_2022_PROGRAM_ID_STR) {
    return { ok: false, mint: mintAddress, reason: "This mint is not SPL Token or Token-2022." };
  }
  const decimals = await readDecimals(connection, mint, mintInfo.data);
  if (decimals == null) {
    return { ok: false, mint: mintAddress, reason: "Mint decimals were not readable. ApproveChecked was not sent." };
  }
  const ata = spl.getAssociatedTokenAddressSync(mint, owner, false, mintInfo.owner);
  const balance = await connection.getTokenAccountBalance(ata).catch(() => null);
  const raw = balance?.value.amount;
  if (!raw || raw === "0") {
    return { ok: false, mint: mintAddress, reason: "The associated token account for this mint is empty." };
  }
  const ix = spl.createApproveCheckedInstruction(ata, mint, delegate, owner, BigInt(raw), decimals, [], mintInfo.owner);
  return {
    ok: true,
    ix,
    leg: {
      mint: mintAddress,
      userInputAta: ata.toBase58(),
      tokenProgramId: programId,
      approvedRawAmount: raw,
      decimals,
    },
  };
}

const PACKET_LIMIT = 1200;

function compileFitting(
  web3: Web3,
  owner: InstanceType<Web3["PublicKey"]>,
  blockhash: string,
  instructions: InstanceType<Web3["TransactionInstruction"]>[],
  legs: ApproveLeg[],
) {
  const ix = [...instructions];
  const kept = [...legs];
  const trimmed: ApproveLeg[] = [];
  while (ix.length > 0) {
    const message = new web3.TransactionMessage({
      payerKey: owner,
      recentBlockhash: blockhash,
      instructions: ix,
    }).compileToV0Message();
    const transaction = new web3.VersionedTransaction(message);
    if (transaction.serialize().length <= PACKET_LIMIT) {
      return { transaction, legs: kept, trimmed };
    }
    const dropped = kept.pop();
    ix.pop();
    if (dropped) trimmed.push(dropped);
  }
  return { transaction: null, legs: [] as ApproveLeg[], trimmed };
}

/** The executor is already approved, so arming does not need another signature. */
export async function readExistingDelegation(input: {
  owner: string;
  mint: string;
  delegate: string;
}): Promise<ApproveLeg | null> {
  if (delegationBlockReason(input.mint)) return null;
  const { web3, spl } = await solana();
  let owner: InstanceType<Web3["PublicKey"]>;
  let mint: InstanceType<Web3["PublicKey"]>;
  let delegate: InstanceType<Web3["PublicKey"]>;
  try {
    owner = new web3.PublicKey(input.owner);
    mint = new web3.PublicKey(input.mint);
    delegate = new web3.PublicKey(input.delegate);
  } catch {
    return null;
  }
  const connection = new web3.Connection(browserRpc(), "confirmed");
  const mintInfo = await connection.getAccountInfo(mint);
  if (!mintInfo || mintInfo.data.length < 45) return null;
  const programId = mintInfo.owner.toBase58();
  if (programId !== TOKEN_PROGRAM_ID_STR && programId !== TOKEN_2022_PROGRAM_ID_STR) return null;
  const ata = spl.getAssociatedTokenAddressSync(mint, owner, false, mintInfo.owner);
  const parsed = await connection.getParsedAccountInfo(ata);
  const data = parsed.value?.data;
  if (!data || typeof data === "string" || !("parsed" in data)) return null;
  const info = (
    data.parsed as {
      info?: {
        delegate?: string | null;
        delegatedAmount?: { amount?: string; decimals?: number };
        tokenAmount?: { decimals?: number };
      };
    }
  ).info;
  const amount = info?.delegatedAmount?.amount ?? "0";
  if (!info || info.delegate !== delegate.toBase58() || !/^\d+$/.test(amount) || amount === "0") return null;
  const decimals = info.delegatedAmount?.decimals ?? info.tokenAmount?.decimals ?? -1;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  return {
    mint: input.mint,
    userInputAta: ata.toBase58(),
    tokenProgramId: programId,
    approvedRawAmount: amount,
    decimals,
  };
}

/** Approve the executor for this mint's ATA and the exact raw balance. User signs. */
export async function createDelegatedApproveTransaction(input: {
  owner: string;
  mint: string;
  delegate: string;
  rpcUrl?: string;
}): Promise<DelegatedApprove> {
  const blocked = delegationBlockReason(input.mint);
  if (blocked) throw new Error(blocked);
  const { web3, spl } = await solana();
  const connection = new web3.Connection(input.rpcUrl || browserRpc(), "confirmed");
  const owner = new web3.PublicKey(input.owner);
  const delegate = new web3.PublicKey(input.delegate);
  if (owner.equals(delegate)) throw new Error("The executor cannot be the wallet that owns the tokens.");
  const built = await buildApproveLeg(web3, spl, connection, owner, delegate, input.mint);
  if (!built.ok) throw new Error(built.reason);
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const fitted = compileFitting(web3, owner, blockhash, [built.ix], [built.leg]);
  if (!fitted.transaction) throw new Error("Approve transaction exceeds the Solana packet limit.");
  return {
    transaction: fitted.transaction,
    userInputAta: fitted.legs[0].userInputAta,
    tokenProgramId: fitted.legs[0].tokenProgramId,
    approvedRawAmount: fitted.legs[0].approvedRawAmount,
    decimals: fitted.legs[0].decimals,
  };
}

/**
 * One wallet signature. Each non-safe-haven mint gets its own approve-checked
 * instruction. Safe havens and empty accounts are skipped, not bundled.
 */
export async function createDelegatedApproveBatch(input: {
  owner: string;
  delegate: string;
  mints: string[];
  rpcUrl?: string;
}): Promise<{
  transaction: { serialize: () => Uint8Array } | null;
  legs: ApproveLeg[];
  skipped: { mint: string; reason: string }[];
}> {
  const mints = [...new Set(input.mints.map((mint) => mint.trim()).filter(Boolean))];
  const { web3, spl } = await solana();
  const connection = new web3.Connection(input.rpcUrl || browserRpc(), "confirmed");
  const owner = new web3.PublicKey(input.owner);
  const delegate = new web3.PublicKey(input.delegate);
  if (owner.equals(delegate)) throw new Error("The executor cannot be the wallet that owns the tokens.");
  const legs: ApproveLeg[] = [];
  const skipped: { mint: string; reason: string }[] = [];
  const instructions: InstanceType<Web3["TransactionInstruction"]>[] = [];
  for (const mint of mints) {
    if (instructions.length >= MAX_APPROVES_PER_TX) {
      skipped.push({ mint, reason: "One signature holds 8 approves. Arm the rest next." });
      continue;
    }
    const built = await buildApproveLeg(web3, spl, connection, owner, delegate, mint);
    if (!built.ok) {
      skipped.push({ mint, reason: built.reason });
      continue;
    }
    instructions.push(built.ix);
    legs.push(built.leg);
  }
  if (instructions.length === 0) {
    return { transaction: null, legs, skipped };
  }
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const fitted = compileFitting(web3, owner, blockhash, instructions, legs);
  for (const leg of fitted.trimmed) {
    skipped.push({ mint: leg.mint, reason: "Trimmed so the signed transaction stays under 1,200 bytes." });
  }
  return { transaction: fitted.transaction, legs: fitted.legs, skipped };
}

/** Revoke the executor delegate. User signs. One click, on-chain. */
export async function createDelegatedRevokeTransaction(input: {
  owner: string;
  userInputAta: string;
  tokenProgramId: string;
  rpcUrl?: string;
}) {
  const { web3, spl } = await solana();
  const connection = new web3.Connection(input.rpcUrl || browserRpc(), "confirmed");
  const owner = new web3.PublicKey(input.owner);
  const account = new web3.PublicKey(input.userInputAta);
  const program = programKey(web3, input.tokenProgramId);
  const ix = spl.createRevokeInstruction(account, owner, [], program);
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const message = new web3.TransactionMessage({
    payerKey: owner,
    recentBlockhash: blockhash,
    instructions: [ix],
  }).compileToV0Message();
  return new web3.VersionedTransaction(message);
}

export async function submitSignedTransaction(bytes: Uint8Array, rpcUrl?: string) {
  const { web3 } = await solana();
  const connection = new web3.Connection(rpcUrl || browserRpc(), "confirmed");
  const signature = await connection.sendRawTransaction(bytes, {
    maxRetries: 5,
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  // The browser proxy is HTTP only. web3's confirmTransaction waits on a
  // websocket that never opens, then reports a false blockhash expiry.
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const status = await connection.getSignatureStatuses([signature]);
    const row = status.value[0];
    if (row?.err) throw new Error("The wallet transaction failed on-chain.");
    if (row?.confirmationStatus === "confirmed" || row?.confirmationStatus === "finalized") return signature;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(`Sent ${signature}, but it was not confirmed yet. Check Solscan before signing again.`);
}
