import { appOrigin, blinkPageUrl } from "@/lib/seat/blink";
import { LANDING_PADS, type Pad } from "@/lib/seat/constants";
import { createDelegatedApproveBatch, createDelegatedApproveTransaction, createDelegatedRevokeTransaction } from "@/lib/seat/delegate";
import { buildOrder, quoteExitTape } from "@/lib/seat/jupiter";
import { drawdownBandPct } from "@/lib/seat/tape";
import { finalizedBalances, rawSplBalance, rpcUrl } from "@/lib/seat/token-balance";
import { listWalletGuards } from "@/lib/mcp/guards";
import { signIntent, type Destination, type IntentMode } from "@/lib/mcp/intents";
import { publicExecutor, selectArmTargets, usd2, walletOverview } from "@/lib/mcp/overview";

function b64(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64");
}

export function approvalUrl(token: string, origin?: string) {
  const base = (origin || appOrigin()).replace(/\/+$/, "");
  return `${base}/approve?intent=${encodeURIComponent(token)}`;
}

export async function prepareArm(input: {
  wallet: string;
  mode: IntentMode;
  mints?: string[];
  destination: Destination;
  includeUnsignedTx: boolean;
  origin?: string;
}) {
  const board = await walletOverview(input.wallet);
  const selected = selectArmTargets(board.tokens, board.guards, input.mode, input.mints, input.destination);
  if ("error" in selected) return { error: selected.error };
  const signed = signIntent({
    action: "arm",
    wallet: input.wallet,
    mode: input.mode,
    mints: selected.tokens.map((token) => token.mint),
    destination: input.destination,
  });
  if (!signed.ok) return { error: signed.error };
  const delegate = publicExecutor();
  let unsignedTransactionBase64: string | undefined;
  if (input.includeUnsignedTx) {
    if (!delegate) return { error: "VITE_EXECUTOR_PUBLIC_KEY is not configured." };
    const rpc = rpcUrl();
    const built =
      selected.tokens.length === 1
        ? await createDelegatedApproveTransaction({
            owner: input.wallet,
            mint: selected.tokens[0].mint,
            delegate,
            rpcUrl: rpc,
          }).then((tx) => ({ transaction: tx.transaction, skipped: [] as { mint: string; reason: string }[] }))
        : await createDelegatedApproveBatch({
            owner: input.wallet,
            delegate,
            mints: selected.tokens.map((token) => token.mint),
            rpcUrl: rpc,
          });
    if (!built.transaction) return { error: built.skipped[0]?.reason ?? "Could not build the approval transaction." };
    unsignedTransactionBase64 = b64(built.transaction.serialize());
  }
  return {
    mode: "handoff_and_inchat" as const,
    intentId: signed.token,
    approveUrl: approvalUrl(signed.token, input.origin),
    wallet: input.wallet,
    destination: input.destination,
    tokens: selected.tokens.map((token) => ({
      mint: token.mint,
      symbol: token.symbol,
      uiAmount: token.uiAmount,
      estimatedExitUsd: usd2(token.valueUsd),
      drawdownBandPct: token.drawdownBandPct,
    })),
    instructions:
      "Open approveUrl to sign with 1 click in Mayday, OR sign unsignedTransactionBase64 in an agent wallet and call confirm_guard_activation.",
    ...(unsignedTransactionBase64 ? { unsignedTransactionBase64, blockhashExpiresInSec: 60 } : {}),
  };
}

export async function prepareDisarm(input: {
  wallet: string;
  mode: IntentMode;
  mints?: string[];
  includeUnsignedTx: boolean;
  origin?: string;
}) {
  const guards = (await listWalletGuards(input.wallet)).filter((guard) => guard.status === "ARMED" || guard.status === "EXECUTING");
  const listed = new Set(input.mints ?? []);
  if (input.mode === "single" && listed.size !== 1) return { error: "single mode requires exactly one mint." };
  if (input.mode === "selected" && listed.size < 1) return { error: "selected mode requires at least one mint." };
  const targets = input.mode === "all" ? guards : guards.filter((guard) => listed.has(guard.mint));
  if (targets.length === 0) return { error: "No armed guards match that request." };
  const signed = signIntent({
    action: "disarm",
    wallet: input.wallet,
    mode: input.mode,
    mints: targets.map((guard) => guard.mint),
  });
  if (!signed.ok) return { error: signed.error };
  let unsignedTransactionBase64: string | undefined;
  if (input.includeUnsignedTx) {
    const tx = await buildRevokeTransaction(
      input.wallet,
      targets.map((guard) => ({ ata: guard.userInputAta, program: guard.tokenProgramId })),
    );
    if ("error" in tx) return { error: tx.error };
    unsignedTransactionBase64 = tx.base64;
  }
  return {
    mode: "handoff_and_inchat" as const,
    intentId: signed.token,
    approveUrl: approvalUrl(signed.token, input.origin),
    wallet: input.wallet,
    tokens: targets.map((guard) => ({
      mint: guard.mint,
      symbol: guard.symbol,
      destination: guard.destination,
      drawdownBandPct: guard.drawdownBandPct,
    })),
    instructions:
      "Open approveUrl to revoke with 1 click in Mayday, OR sign unsignedTransactionBase64 in an agent wallet and call confirm_guard_activation.",
    ...(unsignedTransactionBase64 ? { unsignedTransactionBase64, blockhashExpiresInSec: 60 } : {}),
  };
}

async function buildRevokeTransaction(owner: string, accounts: { ata: string; program: string }[]) {
  if (accounts.length === 0) return { error: "Nothing to revoke." };
  if (accounts.length === 1) {
    const tx = await createDelegatedRevokeTransaction({
      owner,
      userInputAta: accounts[0].ata,
      tokenProgramId: accounts[0].program,
      rpcUrl: rpcUrl(),
    });
    return { base64: b64(tx.serialize()) };
  }
  const { Connection, PublicKey, TransactionMessage, VersionedTransaction } = await import("@solana/web3.js");
  const { createRevokeInstruction, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } = await import("@solana/spl-token");
  const connection = new Connection(rpcUrl(), "confirmed");
  const payer = new PublicKey(owner);
  const instructions = accounts.map((account) =>
    createRevokeInstruction(
      new PublicKey(account.ata),
      payer,
      [],
      account.program === TOKEN_2022_PROGRAM_ID.toBase58() ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID,
    ),
  );
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message();
  return { base64: b64(new VersionedTransaction(message).serialize()) };
}

export async function prepareExit(input: {
  wallet: string;
  mint: string;
  destination: Destination;
  slippageBps?: number;
  includeUnsignedTx: boolean;
  origin?: string;
  symbol?: string;
}) {
  const raw = await rawSplBalance(input.wallet, input.mint);
  if (!raw || raw === "0") return { error: "That token balance is 0. Nothing to exit." };
  const explicit = typeof input.slippageBps === "number" && Number.isFinite(input.slippageBps) ? Math.round(input.slippageBps) : undefined;
  const [quote, chain, board] = await Promise.all([
    quoteExitTape(input.mint, raw, process.env.JUPITER_API_KEY?.trim(), explicit, input.wallet),
    finalizedBalances(input.wallet),
    walletOverview(input.wallet).catch(() => null),
  ]);
  if (quote.status === "no_route") return { error: "Jupiter has no route for this token. The pool may not be exitable." };
  if (quote.status !== "ok") return { error: "Jupiter quote failed. Try again in a moment." };
  const row = chain?.tokens.find((token) => token.mint === input.mint);
  const known = board?.tokens.find((token) => token.mint === input.mint);
  const signed = signIntent({
    action: "exit",
    wallet: input.wallet,
    mints: [input.mint],
    destination: input.destination,
    slippageBps: explicit,
  });
  if (!signed.ok) return { error: signed.error };
  const symbol = input.symbol || known?.symbol || "TOKEN";
  const uiAmount = row ? Number(raw) / 10 ** (Number.isFinite(row.decimals) ? row.decimals : 0) : (known?.uiAmount ?? 0);
  const exitUsd = usd2(quote.exitUsd);
  let unsignedTransactionBase64: string | undefined;
  let requestId: string | undefined;
  let signedSlippage = { slippageBps: quote.slippageBps, slippageMode: quote.slippageMode };
  if (input.includeUnsignedTx) {
    const plan = await buildOrder({
      inputMint: input.mint,
      outputMint: LANDING_PADS[input.destination].mint,
      amount: raw,
      taker: input.wallet,
      pad: input.destination,
      apiKey: process.env.JUPITER_API_KEY?.trim(),
      slippageBps: explicit,
    });
    if (!plan.transaction || !plan.requestId) return { error: plan.error ?? "Jupiter did not return a signable swap." };
    unsignedTransactionBase64 = plan.transaction;
    requestId = plan.requestId;
    signedSlippage = { slippageBps: plan.slippageBps, slippageMode: plan.slippageMode ?? quote.slippageMode };
  }
  const origin = (input.origin || appOrigin()).replace(/\/+$/, "");
  return {
    mode: "handoff_and_inchat" as const,
    intentId: signed.token,
    approveUrl: approvalUrl(signed.token, origin),
    blinkUrl: blinkPageUrl({ mint: input.mint, token: symbol, pad: input.destination as Pad, score: known?.riskScore ?? 0 }),
    wallet: input.wallet,
    quote: {
      inputMint: input.mint,
      symbol,
      uiAmount,
      destination: input.destination,
      estimatedOutputUsd: exitUsd,
      slippageBps: signedSlippage.slippageBps,
      slippageMode: signedSlippage.slippageMode === "rtse" ? "dynamic/RTSE" : "fixed",
      executableExitUsd: exitUsd,
      exitable: true,
    },
    drawdownBandPct: drawdownBandPct(55, null, null),
    instructions: "Open approveUrl to sign the exit in Mayday, or sign unsignedTransactionBase64 in an agent wallet and submit it yourself. Mayday never signs this swap.",
    ...(unsignedTransactionBase64 ? { unsignedTransactionBase64, requestId, blockhashExpiresInSec: 60 } : {}),
  };
}

export async function buildFreshApproval(token: string) {
  const { verifyIntentToken } = await import("@/lib/mcp/intents");
  const verified = verifyIntentToken(token);
  if (!verified.ok) return { error: verified.error };
  const intent = verified.payload;
  const delegate = publicExecutor();
  if (intent.action === "arm") {
    if (!delegate) return { error: "VITE_EXECUTOR_PUBLIC_KEY is not configured." };
    const rpc = rpcUrl();
    const built =
      intent.mints.length === 1
        ? await createDelegatedApproveTransaction({ owner: intent.wallet, mint: intent.mints[0], delegate, rpcUrl: rpc }).then((tx) => ({
            transaction: tx.transaction,
          }))
        : await createDelegatedApproveBatch({ owner: intent.wallet, delegate, mints: intent.mints, rpcUrl: rpc });
    if (!built.transaction) return { error: "Could not build a fresh approval transaction." };
    return { action: intent.action, transactionBase64: b64(built.transaction.serialize()) };
  }
  if (intent.action === "disarm") {
    const guards = await listWalletGuards(intent.wallet);
    const targets = intent.mints.flatMap((mint) => {
      const guard = guards.find((row) => row.mint === mint);
      return guard ? [{ ata: guard.userInputAta, program: guard.tokenProgramId }] : [];
    });
    const tx = await buildRevokeTransaction(intent.wallet, targets);
    if ("error" in tx) return { error: tx.error };
    return { action: intent.action, transactionBase64: tx.base64 };
  }
  const raw = await rawSplBalance(intent.wallet, intent.mints[0] ?? "");
  if (!raw || raw === "0") return { error: "That token balance is 0. Nothing to exit." };
  const destination = intent.destination ?? "USDC";
  const plan = await buildOrder({
    inputMint: intent.mints[0],
    outputMint: LANDING_PADS[destination].mint,
    amount: raw,
    taker: intent.wallet,
    pad: destination,
    apiKey: process.env.JUPITER_API_KEY?.trim(),
    slippageBps: intent.slippageBps,
  });
  if (!plan.transaction || !plan.requestId) return { error: plan.error ?? "Jupiter did not return a signable swap." };
  return { action: "exit" as const, transactionBase64: plan.transaction, requestId: plan.requestId };
}

export type IntentLine = {
  mint: string;
  symbol: string;
  uiAmount: number | null;
  valueUsd: number | null;
  drawdownBandPct: number | null;
  estimatedOutputUsd: number | null;
  statusBadge: string | null;
};

export async function intentPreview(token: string): Promise<{ error: string } | { lines: IntentLine[] }> {
  const { verifyIntentToken } = await import("@/lib/mcp/intents");
  const verified = verifyIntentToken(token);
  if (!verified.ok) return { error: verified.error };
  const intent = verified.payload;
  if (intent.action === "exit") {
    const mint = intent.mints[0] ?? "";
    const raw = mint ? await rawSplBalance(intent.wallet, mint) : null;
    if (!raw || raw === "0") {
      return { lines: [{ mint, symbol: "TOKEN", uiAmount: 0, valueUsd: 0, drawdownBandPct: null, estimatedOutputUsd: null, statusBadge: null }] };
    }
    const [quote, board] = await Promise.all([
      quoteExitTape(mint, raw, process.env.JUPITER_API_KEY?.trim()),
      walletOverview(intent.wallet).catch(() => null),
    ]);
    const known = board?.tokens.find((row) => row.mint === mint);
    return {
      lines: [
        {
          mint,
          symbol: known?.symbol ?? "TOKEN",
          uiAmount: known?.uiAmount ?? null,
          valueUsd: known?.valueUsd ?? null,
          drawdownBandPct: known?.drawdownBandPct ?? null,
          estimatedOutputUsd: quote.status === "ok" ? usd2(quote.exitUsd) : null,
          statusBadge: known?.statusBadge ?? (quote.status === "no_route" ? "Thin pool" : null),
        },
      ],
    };
  }
  const board = await walletOverview(intent.wallet);
  return {
    lines: intent.mints.map((mint) => {
      const row = board.tokens.find((token) => token.mint === mint);
      return {
        mint,
        symbol: row?.symbol ?? "TOKEN",
        uiAmount: row?.uiAmount ?? null,
        valueUsd: row?.valueUsd ?? null,
        drawdownBandPct: row?.drawdownBandPct ?? null,
        estimatedOutputUsd: null,
        statusBadge: row?.statusBadge ?? null,
      };
    }),
  };
}
