import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { getSql, type Sql } from "@/lib/db";
import {
  fetchMarkets,
  fetchOhlcvCloses,
  fetchPools,
  fetchTokenInfo,
  type CgPool,
} from "@/lib/seat/coingecko";
import { BASE58_RE, DEMO_WALLET, LANDING_PADS, PADS, type Pad } from "@/lib/seat/constants";
import {
  TOKEN_2022_PROGRAM_ID_STR,
  TOKEN_PROGRAM_ID_STR,
  delegationBlockReason,
} from "@/lib/seat/delegate-policy";
import { isArchivedMint } from "@/lib/seat/holdings";
import { quoteExitTape, type ExitQuote } from "@/lib/seat/jupiter";
import { decideTape, drawdownBandPct, emptyTape, triggerLabel, type TapeFields, type TapeReason } from "@/lib/seat/tape";
import { scoreHolding } from "@/lib/seat/risk-engine";
import { recordConfirmedRescue } from "@/lib/seat/squadron.functions";
import { rpcUrl } from "@/lib/seat/token-balance";
import type { Holding, Receipt } from "@/lib/seat/types";
import type { AutoPilotBoard, AutoPilotStatus, AutoPilotTrigger, AutoPilotView } from "@/lib/seat/autopilot.types";

const BUILD_URL = "https://api.jup.ag/swap/v2/build";
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const APPROVE_MAX_AGE_SEC = 15 * 60;

type GuardRow = {
  id: string;
  walletAddress: string;
  mint: string;
  symbol: string;
  decimals: number;
  tokenProgramId: string;
  userInputAta: string;
  approvedRawAmount: string;
  parachutePad: Pad;
  status: AutoPilotStatus;
  armedAt: string;
  usdValue: number;
  threshold: number;
  holdingJson: string;
  signature: string | null;
  solscan: string | null;
  note: string | null;
  demo: boolean;
  drillNonce: string;
  approveSignature: string | null;
} & TapeFields;

type JupAccount = { pubkey?: string; publicKey?: string; pubKey?: string; isSigner?: boolean; isWritable?: boolean };
type JupIx = { programId?: string; accounts?: JupAccount[]; data?: string };
type JupBuild = {
  computeBudgetInstructions?: JupIx[];
  setupInstructions?: JupIx[];
  swapInstruction?: JupIx | null;
  cleanupInstruction?: JupIx | null;
  otherInstructions?: JupIx[];
  tipInstruction?: JupIx | null;
  addressesByLookupTableAddress?: Record<string, string[]> | null;
  error?: string;
  errorMessage?: string;
};

type MemoryBag = { rows: GuardRow[]; forceMemory: boolean };
function bag(): MemoryBag {
  const g = globalThis as { __ejectorAutopilot?: MemoryBag };
  g.__ejectorAutopilot ??= { rows: [], forceMemory: false };
  return g.__ejectorAutopilot;
}

function decodeBase58(value: string) {
  let acc = 0n;
  for (const char of value) {
    const index = B58.indexOf(char);
    if (index < 0) throw new Error("Invalid base58");
    acc = acc * 58n + BigInt(index);
  }
  const bytes: number[] = [];
  while (acc > 0n) {
    bytes.push(Number(acc & 0xffn));
    acc >>= 8n;
  }
  for (const char of value) {
    if (char !== "1") break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

function decodeIxData(data: string) {
  if (!data) return Buffer.alloc(0);
  const asB64 = Buffer.from(data, "base64");
  if (asB64.toString("base64").replace(/=+$/g, "") === data.replace(/=+$/g, "")) return asB64;
  return Buffer.from(decodeBase58(data));
}

function nonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function asIso(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
}

function isPad(value: string): value is Pad {
  return PADS.includes(value as Pad);
}

function onCurve(address: string) {
  try {
    return BASE58_RE.test(address) && PublicKey.isOnCurve(new PublicKey(address).toBytes());
  } catch {
    return false;
  }
}

function isMint(address: string) {
  try {
    return BASE58_RE.test(address) && new PublicKey(address).toBytes().length === 32;
  } catch {
    return false;
  }
}

export function executorIdentity() {
  const raw = process.env.EXECUTOR_PRIVATE_KEY?.trim() || "";
  const published = process.env.VITE_EXECUTOR_PUBLIC_KEY?.trim() || "";
  const loaded = loadExecutor();
  const derived = loaded?.publicKey ?? null;
  const publishedOk = published && onCurve(published) ? published : null;
  return {
    executorPublicKey: derived ?? publishedOk,
    broadcastReady: Boolean(loaded && process.env.JUPITER_API_KEY?.trim() && !(derived && publishedOk && derived !== publishedOk)),
    pubkeyMismatch: Boolean(derived && publishedOk && derived !== publishedOk),
    keyInvalid: Boolean(raw) && !loaded,
  };
}

function loadExecutor() {
  const raw = process.env.EXECUTOR_PRIVATE_KEY?.trim();
  if (!raw) return null;
  try {
    const bytes = raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw) as number[]) : decodeBase58(raw);
    const keypair = bytes.length === 64 ? Keypair.fromSecretKey(bytes) : bytes.length === 32 ? Keypair.fromSeed(bytes) : null;
    if (!keypair) return null;
    return { keypair, publicKey: keypair.publicKey.toBase58() };
  } catch {
    return null;
  }
}

function programOf(id: string) {
  if (id === TOKEN_2022_PROGRAM_ID_STR) return TOKEN_2022_PROGRAM_ID;
  if (id === TOKEN_PROGRAM_ID_STR) return TOKEN_PROGRAM_ID;
  throw new Error("Unsupported token program.");
}

function programFromOwner(owner: PublicKey) {
  const id = owner.toBase58();
  if (id !== TOKEN_PROGRAM_ID_STR && id !== TOKEN_2022_PROGRAM_ID_STR) {
    throw new Error("Mint is not SPL Token or Token-2022.");
  }
  return owner;
}

async function onchainDecimals(connection: Connection, mint: PublicKey, data: Uint8Array) {
  const byte = data.length > 44 ? data[44] : 0;
  if (byte > 0 && byte <= 18) return byte;
  const parsed = await connection.getParsedAccountInfo(mint).catch(() => null);
  const body = parsed?.value?.data;
  const decimals =
    body && typeof body !== "string" && "parsed" in body
      ? Number((body.parsed as { info?: { decimals?: number } }).info?.decimals)
      : NaN;
  if (Number.isInteger(decimals) && decimals > 0 && decimals <= 18) return decimals;
  if (Number.isInteger(decimals) && decimals === 0) return null;
  return null;
}

const CU_LIMIT = 400_000;

function jupiterBudgetIx(ix: TransactionInstruction | null) {
  if (!ix) return null;
  if (ix.programId.equals(ComputeBudgetProgram.programId) && ix.data[0] === 2) return null;
  return ix;
}

function demoAta(mint: string) {
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("ejector-seat"), Buffer.from(mint).subarray(0, 32)],
    TOKEN_PROGRAM_ID,
  );
  return pda.toBase58();
}

function guardId(wallet: string, mint: string) {
  const part = (value: string) => value.replace(/[^A-Za-z0-9]/g, "").slice(0, 10);
  return `ap-${part(wallet)}-${part(mint)}`;
}

function toView(row: GuardRow): AutoPilotView {
  return {
    id: row.id,
    walletAddress: row.walletAddress,
    mint: row.mint,
    symbol: row.symbol,
    decimals: row.decimals,
    tokenProgramId: row.tokenProgramId,
    userInputAta: row.userInputAta,
    approvedRawAmount: row.approvedRawAmount,
    parachutePad: row.parachutePad,
    status: row.status,
    armedAt: row.armedAt,
    signature: row.signature,
    solscan: row.solscan,
    demo: row.demo,
    note: row.note,
    drawdownBandPct: row.drawdownBandPct,
    triggerReason: row.triggerReason,
  };
}

function numOrNull(value: unknown) {
  if (value == null || value === "") return null;
  const next = Number(value);
  return Number.isFinite(next) ? next : null;
}

function isoOrNull(value: unknown) {
  if (value == null || value === "") return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

const LIVE_STATUS = new Set<AutoPilotStatus>(["ARMED", "EXECUTED", "EXECUTING", "DISARMED", "POOL_GONE", "RETRY_EXHAUSTED"]);

function mapRow(row: Record<string, unknown>): GuardRow {
  const pad = String(row.parachute_pad ?? "USDC");
  const status = String(row.status ?? "DISARMED");
  return {
    id: String(row.id ?? ""),
    walletAddress: String(row.wallet_address ?? ""),
    mint: String(row.mint ?? ""),
    symbol: String(row.symbol ?? ""),
    decimals: Number(row.decimals ?? 0) || 0,
    tokenProgramId: String(row.token_program_id ?? ""),
    userInputAta: String(row.user_input_ata ?? ""),
    approvedRawAmount: String(row.approved_raw_amount ?? "0"),
    parachutePad: isPad(pad) ? pad : "USDC",
    status: LIVE_STATUS.has(status as AutoPilotStatus) ? (status as AutoPilotStatus) : "DISARMED",
    armedAt: asIso(row.armed_at),
    usdValue: Number(row.usd_value ?? 0) || 0,
    threshold: Number(row.threshold ?? 55) || 55,
    holdingJson: String(row.holding_json ?? ""),
    signature: row.signature ? String(row.signature) : null,
    solscan: row.solscan ? String(row.solscan) : null,
    note: row.note ? String(row.note) : null,
    demo: row.demo === true || row.demo === "t" || row.demo === "true",
    drillNonce: String(row.drill_nonce ?? ""),
    approveSignature: row.approve_signature ? String(row.approve_signature) : null,
    poolAddress: row.pool_address ? String(row.pool_address) : null,
    armExitUsd: numOrNull(row.arm_exit_usd),
    highExitUsd: numOrNull(row.high_exit_usd),
    pendingHighExitUsd: numOrNull(row.pending_high_exit_usd),
    prevExitUsd: numOrNull(row.prev_exit_usd),
    armLiquidityUsd: numOrNull(row.arm_liquidity_usd),
    prevLiquidityUsd: numOrNull(row.prev_liquidity_usd),
    drawdownBandPct: numOrNull(row.drawdown_band_pct),
    dipBreachedAt: isoOrNull(row.dip_breached_at),
    badQuoteStreak: Number(row.bad_quote_streak ?? 0) || 0,
    retryCount: Number(row.retry_count ?? 0) || 0,
    triggerReason: isTapeReason(row.trigger_reason) ? row.trigger_reason : null,
  };
}

async function withStore<T>(sqlFn: (sql: Sql) => Promise<T>, memFn: () => T): Promise<T> {
  const state = bag();
  if (state.forceMemory) return memFn();
  try {
    return await sqlFn(await getSql());
  } catch (err) {
    state.forceMemory = true;
    console.error("[autopilot] database unavailable, using server memory", err instanceof Error ? err.message : "");
    return memFn();
  }
}

async function readPair(wallet: string, mint: string) {
  return withStore(
    async (sql) => {
      const rows = await sql<Record<string, unknown>>`
        select * from autopilot_guards where wallet_address = ${wallet} and mint = ${mint} limit 1
      `;
      return rows[0] ? mapRow(rows[0]) : null;
    },
    () => bag().rows.find((row) => row.walletAddress === wallet && row.mint === mint) ?? null,
  );
}

async function upsert(row: GuardRow) {
  await withStore(
    async (sql) => {
      await sql`
        insert into autopilot_guards (
          id, wallet_address, mint, symbol, decimals, token_program_id, user_input_ata,
          approved_raw_amount, parachute_pad, status, armed_at, usd_value, threshold,
          holding_json, signature, solscan, note, demo, drill_nonce, approve_signature,
          pool_address, arm_exit_usd, high_exit_usd, pending_high_exit_usd, prev_exit_usd,
          arm_liquidity_usd, prev_liquidity_usd, drawdown_band_pct, dip_breached_at,
          bad_quote_streak, retry_count, trigger_reason
        ) values (
          ${row.id}, ${row.walletAddress}, ${row.mint}, ${row.symbol}, ${row.decimals},
          ${row.tokenProgramId}, ${row.userInputAta}, ${row.approvedRawAmount}, ${row.parachutePad},
          ${row.status}, ${row.armedAt}, ${row.usdValue}, ${row.threshold}, ${row.holdingJson},
          ${row.signature}, ${row.solscan}, ${row.note}, ${row.demo}, ${row.drillNonce}, ${row.approveSignature},
          ${row.poolAddress}, ${row.armExitUsd}, ${row.highExitUsd}, ${row.pendingHighExitUsd}, ${row.prevExitUsd},
          ${row.armLiquidityUsd}, ${row.prevLiquidityUsd}, ${row.drawdownBandPct}, ${row.dipBreachedAt},
          ${row.badQuoteStreak}, ${row.retryCount}, ${row.triggerReason}
        )
        on conflict (id) do update set
          symbol = excluded.symbol,
          decimals = excluded.decimals,
          token_program_id = excluded.token_program_id,
          user_input_ata = excluded.user_input_ata,
          approved_raw_amount = excluded.approved_raw_amount,
          parachute_pad = excluded.parachute_pad,
          status = excluded.status,
          armed_at = excluded.armed_at,
          usd_value = excluded.usd_value,
          threshold = excluded.threshold,
          holding_json = excluded.holding_json,
          signature = excluded.signature,
          solscan = excluded.solscan,
          note = excluded.note,
          demo = excluded.demo,
          drill_nonce = excluded.drill_nonce,
          approve_signature = excluded.approve_signature,
          pool_address = excluded.pool_address,
          arm_exit_usd = excluded.arm_exit_usd,
          high_exit_usd = excluded.high_exit_usd,
          pending_high_exit_usd = excluded.pending_high_exit_usd,
          prev_exit_usd = excluded.prev_exit_usd,
          arm_liquidity_usd = excluded.arm_liquidity_usd,
          prev_liquidity_usd = excluded.prev_liquidity_usd,
          drawdown_band_pct = excluded.drawdown_band_pct,
          dip_breached_at = excluded.dip_breached_at,
          bad_quote_streak = excluded.bad_quote_streak,
          retry_count = excluded.retry_count,
          trigger_reason = excluded.trigger_reason
      `;
      return true;
    },
    () => {
      const rows = bag().rows;
      const index = rows.findIndex((item) => item.id === row.id);
      if (index >= 0) rows[index] = row;
      else rows.push(row);
      return true;
    },
  );
}

async function patch(
  id: string,
  status: AutoPilotStatus,
  extra: Partial<GuardRow>,
  from: AutoPilotStatus[] = ["ARMED", "EXECUTING"],
) {
  const current = await withStore(
    async (sql) => {
      const rows = await sql<Record<string, unknown>>`select * from autopilot_guards where id = ${id} limit 1`;
      return rows[0] ? mapRow(rows[0]) : null;
    },
    () => bag().rows.find((row) => row.id === id) ?? null,
  );
  if (!current || !from.includes(current.status)) return null;
  const next: GuardRow = { ...current, ...extra, status };
  await upsert(next);
  return next;
}

/** ARMED → EXECUTING. A second tick loses the race and must not swap again. */
async function claimGuard(id: string) {
  return withStore(
    async (sql) => {
      const rows = await sql<Record<string, unknown>>`
        update autopilot_guards
        set status = 'EXECUTING'
        where id = ${id} and status = 'ARMED'
        returning *
      `;
      return rows[0] ? mapRow(rows[0]) : null;
    },
    () => {
      const row = bag().rows.find((item) => item.id === id && item.status === "ARMED");
      if (!row) return null;
      row.status = "EXECUTING";
      return row;
    },
  );
}

async function listArmed(id?: string) {
  return withStore(
    async (sql) => {
      const rows = id
        ? await sql<Record<string, unknown>>`
            select * from autopilot_guards where status = 'ARMED' and id = ${id} limit 8
          `
        : await sql<Record<string, unknown>>`
            select * from autopilot_guards where status = 'ARMED' order by armed_at asc limit 8
          `;
      return rows.map(mapRow);
    },
    () =>
      bag()
        .rows.filter((row) => row.status === "ARMED" && (!id || row.id === id))
        .slice(0, 8),
  );
}

export async function countArmedGuards() {
  return (await listArmed()).length;
}

function isTapeReason(value: unknown): value is TapeReason {
  return (
    value === "TRAILING_STOP" ||
    value === "LIQUIDITY_CLIFF" ||
    value === "FAST_DUMP" ||
    value === "SCORE_BLEED" ||
    value === "POOL_GONE" ||
    value === "RETRY_EXHAUSTED" ||
    value === "DRILL_3AM"
  );
}

function finite(value: unknown, fallback: number) {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
}

function snapshotOf(raw: unknown, mint: string, symbol: string, usd: number, rawAmount: string): Holding {
  const src = (raw ?? {}) as Partial<Holding>;
  const narrative =
    src.narrative === "ai" || src.narrative === "macro" || src.narrative === "major" || src.narrative === "meme"
      ? src.narrative
      : "meme";
  return {
    id: mint,
    symbol,
    name: String(src.name ?? symbol).slice(0, 48),
    mint,
    pool: String(src.pool ?? mint).slice(0, 64),
    narrative,
    usdValue: usd,
    liquidityUsd: finite(src.liquidityUsd, 0),
    liquidity5mAgo: 0,
    liquidity15mAgo: 0,
    buys5m: finite(src.buys5m, 0),
    sells5m: finite(src.sells5m, 0),
    buys1h: finite(src.buys1h, 0),
    sells1h: finite(src.sells1h, 0),
    priceChange5m: finite(src.priceChange5m, 0),
    volume5m: finite(src.volume5m, 0),
    fdv: 0,
    gtScore: 70,
    topHolderPct: 0,
    spark: Array.isArray(src.spark) ? src.spark.map((point) => finite(point, 0)).slice(0, 12) : [1, 1],
    citedAt: String(src.citedAt ?? new Date().toISOString()).slice(0, 40),
    rawAmount,
    priceUsd: src.priceUsd === undefined ? undefined : finite(src.priceUsd, 0),
  };
}

function holdingFrom(row: GuardRow): Holding {
  try {
    if (row.holdingJson) {
      const parsed = snapshotOf(JSON.parse(row.holdingJson), row.mint, row.symbol, row.usdValue, row.approvedRawAmount);
      return parsed;
    }
  } catch {
    /* Fall through to a calm tape so a bad snapshot cannot force an eject. */
  }
  return snapshotOf(null, row.mint, row.symbol, row.usdValue, row.approvedRawAmount);
}

async function liveHolding(row: GuardRow): Promise<Holding | null> {
  if (!process.env.COINGECKO_API_KEY?.trim() || isArchivedMint(row.mint) || row.demo) return null;
  try {
    const pools = await fetchPools(row.mint);
    const pool = row.poolAddress ? pools.find((item) => item.address === row.poolAddress) : pools[0];
    if (!pool) return null;
    const [closes, info, markets] = await Promise.all([
      fetchOhlcvCloses(pool.address).catch(() => [] as number[]),
      fetchTokenInfo(row.mint).catch(() => ({ gtScore: null, top10Pct: null })),
      fetchMarkets([row.mint]).catch(() => []),
    ]);
    const market = markets.find((item) => item.address === row.mint);
    const liquidity = Math.round(pool.reserveUsd);
    const spark = closes.filter((close) => close > 0).slice(-6);
    return {
      id: row.mint,
      symbol: row.symbol,
      name: row.symbol,
      mint: row.mint,
      pool: pool.address,
      narrative: holdingFrom(row).narrative,
      usdValue: row.usdValue,
      liquidityUsd: liquidity,
      liquidity5mAgo: liquidity,
      liquidity15mAgo: liquidity,
      buys5m: pool.buys5m,
      sells5m: pool.sells5m,
      buys1h: pool.buys1h,
      sells1h: pool.sells1h,
      priceChange5m: pool.priceChangeM5,
      volume5m: Math.round(pool.volumeM5),
      fdv: Math.round(market?.fdvUsd ?? 0),
      gtScore: info.gtScore ?? 70,
      topHolderPct: info.top10Pct ?? 0,
      spark: spark.length > 1 ? spark : [1, 1],
      citedAt: new Date().toISOString(),
      rawAmount: row.approvedRawAmount,
      priceUsd: market && market.priceUsd > 0 ? market.priceUsd : undefined,
    };
  } catch {
    return null;
  }
}

function toIx(raw: JupIx | null | undefined) {
  if (!raw?.programId) return null;
  try {
    return new TransactionInstruction({
      programId: new PublicKey(raw.programId),
      keys: (raw.accounts ?? []).flatMap((account) => {
        const pubkey = account.pubkey || account.publicKey || account.pubKey;
        if (!pubkey) return [];
        return [{ pubkey: new PublicKey(pubkey), isSigner: Boolean(account.isSigner), isWritable: Boolean(account.isWritable) }];
      }),
      data: decodeIxData(String(raw.data ?? "")),
    });
  } catch {
    return null;
  }
}

function lookupTables(map: Record<string, string[]> | null | undefined) {
  if (!map) return [];
  const tables: AddressLookupTableAccount[] = [];
  for (const [key, addresses] of Object.entries(map)) {
    if (!Array.isArray(addresses)) continue;
    try {
      tables.push(
        new AddressLookupTableAccount({
          key: new PublicKey(key),
          state: {
            deactivationSlot: BigInt("0xffffffffffffffff"),
            lastExtendedSlot: 0,
            lastExtendedSlotStartIndex: 0,
            addresses: addresses.map((address) => new PublicKey(address)),
          },
        }),
      );
    } catch {
      /* Skip a malformed lookup table. Compile will fail closed if an account is missing. */
    }
  }
  return tables;
}

async function fetchBuild(input: {
  inputMint: string;
  outputMint: string;
  amount: string;
  taker: string;
  destinationTokenAccount: string;
  apiKey: string;
  slippageBps: number | "rtse";
}) {
  const url = new URL(BUILD_URL);
  url.searchParams.set("inputMint", input.inputMint);
  url.searchParams.set("outputMint", input.outputMint);
  url.searchParams.set("amount", input.amount);
  url.searchParams.set("taker", input.taker);
  url.searchParams.set("destinationTokenAccount", input.destinationTokenAccount);
  url.searchParams.set("slippageBps", String(input.slippageBps));
  const res = await fetch(url, {
    headers: { "x-api-key": input.apiKey, accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  const body = (await res.json().catch(() => null)) as JupBuild | null;
  if (!res.ok || !body?.swapInstruction) {
    const detail = body?.errorMessage || body?.error || "empty build";
    const transient = res.status === 429 || res.status >= 500 || res.status === 408;
    throw new Error(`${transient ? "transient " : ""}Jupiter build HTTP ${res.status}: ${detail}`);
  }
  return body;
}

async function broadcastDelegatedSwap(row: GuardRow, slippageBps: number | "rtse") {
  const loaded = loadExecutor();
  const apiKey = process.env.JUPITER_API_KEY?.trim();
  if (!loaded || !apiKey) throw new Error("Executor or Jupiter is not configured.");
  const identity = executorIdentity();
  if (identity.pubkeyMismatch) throw new Error("Executor public key does not match EXECUTOR_PRIVATE_KEY.");
  const connection = new Connection(rpcUrl(), "confirmed");
  const user = new PublicKey(row.walletAddress);
  const mint = new PublicKey(row.mint);
  const outputMint = new PublicKey(LANDING_PADS[row.parachutePad].mint);
  const mintInfo = await connection.getAccountInfo(mint);
  if (!mintInfo || mintInfo.data.length < 45) throw new Error("Input mint account was not found on mainnet.");
  const inputProgram = programFromOwner(mintInfo.owner);
  if (inputProgram.toBase58() !== row.tokenProgramId) throw new Error("Input mint program does not match the armed guard.");
  const outputInfo = await connection.getAccountInfo(outputMint);
  if (!outputInfo || outputInfo.data.length < 45) throw new Error("Landing-pad mint was not found on mainnet.");
  const outputProgram = programFromOwner(outputInfo.owner);
  const decimals = await onchainDecimals(connection, mint, mintInfo.data);
  if (decimals == null) throw new Error("Mint decimals were not readable.");
  const userInputAta = getAssociatedTokenAddressSync(mint, user, false, inputProgram);
  if (userInputAta.toBase58() !== row.userInputAta) throw new Error("Stored token account is not this wallet's ATA.");
  const executorInputAta = getAssociatedTokenAddressSync(mint, loaded.keypair.publicKey, false, inputProgram);
  const userOutputAta = getAssociatedTokenAddressSync(outputMint, user, false, outputProgram);
  const build = await fetchBuild({
    inputMint: row.mint,
    outputMint: outputMint.toBase58(),
    amount: row.approvedRawAmount,
    taker: loaded.publicKey,
    destinationTokenAccount: userOutputAta.toBase58(),
    apiKey,
    slippageBps,
  });
  const instructions = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT }),
    ...(build.computeBudgetInstructions ?? []).map(toIx).map(jupiterBudgetIx),
    ...(build.setupInstructions ?? []).map(toIx),
    ...(build.otherInstructions ?? []).map(toIx),
    createAssociatedTokenAccountIdempotentInstruction(
      loaded.keypair.publicKey,
      executorInputAta,
      loaded.keypair.publicKey,
      mint,
      inputProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      loaded.keypair.publicKey,
      userOutputAta,
      user,
      outputMint,
      outputProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createTransferCheckedInstruction(
      userInputAta,
      mint,
      executorInputAta,
      loaded.keypair.publicKey,
      BigInt(row.approvedRawAmount),
      decimals,
      [],
      inputProgram,
    ),
    toIx(build.swapInstruction),
    createCloseAccountInstruction(executorInputAta, loaded.keypair.publicKey, loaded.keypair.publicKey, [], inputProgram),
    toIx(build.cleanupInstruction),
    toIx(build.tipInstruction),
  ].filter((ix): ix is TransactionInstruction => Boolean(ix));
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: loaded.keypair.publicKey,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message(lookupTables(build.addressesByLookupTableAddress));
  const tx = new VersionedTransaction(message);
  tx.sign([loaded.keypair]);
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
  try {
    await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  } catch {
    /* The signature was accepted. Solscan can still show a pending landing. */
  }
  const status = await connection.getSignatureStatuses([signature]);
  if (status.value[0]?.err) throw new Error("Executor transaction failed on-chain.");
  return { signature, solscan: `https://solscan.io/tx/${signature}` };
}

function rescueReceipt(row: GuardRow, score: number, simulated: boolean, signature: string | null, reason: TapeReason): Receipt {
  const exitUsd = Math.max(0, Math.round(row.armExitUsd ?? row.usdValue));
  const drop = simulated ? 0.68 : 0;
  const held = Math.round(exitUsd * (1 - drop));
  const saved = exitUsd - held;
  const stamp = Date.now();
  const symbol = row.symbol.replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "TOKEN";
  const why = triggerLabel(reason, row.drawdownBandPct) ?? "Auto-Protect rescue";
  return {
    id: `apr-${symbol}-${stamp}`.slice(0, 80),
    symbol: row.symbol,
    mint: row.mint,
    exitUsd,
    heldCounterfactualUsd: held,
    savedUsd: saved,
    savedPct: exitUsd > 0 ? Math.round((saved / exitUsd) * 100) : 0,
    pad: row.parachutePad,
    padMint: LANDING_PADS[row.parachutePad].mint,
    score,
    signature: signature ?? `sim${String(stamp).slice(-8)}`,
    at: new Date().toISOString(),
    demo: simulated,
    note: simulated
      ? `${why} AUTO-PILOT RESCUE · 3am test for ${row.symbol} into ${row.parachutePad}. No broadcast.`
      : `${why} AUTO-PILOT RESCUE · delegated ${row.symbol} into ${row.parachutePad}. Only the approved balance moved.`,
    inputPriceUsd: null,
    padPriceUsd: null,
    liveHeldUsd: null,
    liveLandedUsd: null,
    liveSavedUsd: null,
    solscan: signature ? `https://solscan.io/tx/${signature}` : null,
  };
}

async function activeDelegation(wallet: string, mint: string, ata: string, program: string) {
  const identity = executorIdentity();
  if (!identity.executorPublicKey || !onCurve(wallet) || !isMint(mint) || !isMint(ata)) return null;
  try {
    const derived = getAssociatedTokenAddressSync(
      new PublicKey(mint),
      new PublicKey(wallet),
      false,
      programOf(program),
    ).toBase58();
    if (derived !== ata) return null;
    const connection = new Connection(rpcUrl(), "confirmed");
    const info = await connection.getParsedAccountInfo(new PublicKey(ata));
    const parsed = info.value?.data;
    if (!parsed || typeof parsed === "string" || !("parsed" in parsed)) return null;
    const account = (
      parsed.parsed as { info?: { delegate?: string | null; delegatedAmount?: { amount?: string; decimals?: number } } }
    ).info;
    const amount = account?.delegatedAmount?.amount ?? "0";
    if (!account || account.delegate !== identity.executorPublicKey || !/^\d+$/.test(amount) || amount === "0") return null;
    const decimals = account.delegatedAmount?.decimals;
    return { amount, decimals: Number.isInteger(decimals) ? Number(decimals) : null };
  } catch {
    return null;
  }
}

async function delegateCleared(row: GuardRow) {
  if (row.demo || !onCurve(row.walletAddress) || !isMint(row.userInputAta)) return false;
  try {
    const connection = new Connection(rpcUrl(), "confirmed");
    const info = await connection.getParsedAccountInfo(new PublicKey(row.userInputAta));
    const parsed = info.value?.data;
    if (!parsed || typeof parsed === "string" || !("parsed" in parsed)) return false;
    const account = (parsed.parsed as { info?: { delegate?: string | null; delegatedAmount?: { amount?: string } } }).info;
    if (!account) return false;
    return !account.delegate || (account.delegatedAmount?.amount ?? "0") === "0";
  } catch {
    return false;
  }
}

function isTransient(err: unknown) {
  const message = (err instanceof Error ? `${err.name} ${err.message}` : String(err)).toLowerCase();
  return /transient|timeout|timed out|aborterror|econn|fetch failed|network|unreachable|blockhash|rate limit|429|502|503|504|http 5\d\d/.test(
    message,
  );
}

async function tapeOf(row: GuardRow): Promise<TapeFields> {
  return {
    poolAddress: row.poolAddress,
    armExitUsd: row.armExitUsd,
    highExitUsd: row.highExitUsd,
    pendingHighExitUsd: row.pendingHighExitUsd,
    prevExitUsd: row.prevExitUsd,
    armLiquidityUsd: row.armLiquidityUsd,
    prevLiquidityUsd: row.prevLiquidityUsd,
    drawdownBandPct: row.drawdownBandPct,
    dipBreachedAt: row.dipBreachedAt,
    badQuoteStreak: row.badQuoteStreak,
    retryCount: row.retryCount,
    triggerReason: row.triggerReason,
  };
}

async function landRescue(row: GuardRow, reason: TapeReason) {
  const wounded = reason === "FAST_DUMP" || reason === "LIQUIDITY_CLIFF";
  try {
    return await broadcastDelegatedSwap(row, "rtse");
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (wounded || /slippage|0x1771|6001|custom program error/i.test(message)) {
      return await broadcastDelegatedSwap(row, 800);
    }
    throw err;
  }
}

function held(row: GuardRow, score: number | null, verdict: AutoPilotTrigger["verdict"]): AutoPilotTrigger {
  return { ok: true, action: "held", verdict, score, error: null, receipt: null, guard: toView(row) };
}

function tapeScoreHolding(
  row: GuardRow,
  pool: CgPool,
  info: { gtScore: number | null; top10Pct: number | null },
  fdvUsd: number,
): Holding {
  const base = holdingFrom(row);
  const liquidity = Math.round(pool.reserveUsd);
  return {
    ...base,
    pool: pool.address || base.pool,
    liquidityUsd: liquidity,
    liquidity5mAgo: liquidity,
    liquidity15mAgo: liquidity,
    buys5m: pool.buys5m,
    sells5m: pool.sells5m,
    buys1h: pool.buys1h,
    sells1h: pool.sells1h,
    priceChange5m: pool.priceChangeM5,
    volume5m: Math.round(pool.volumeM5),
    fdv: fdvUsd > 0 ? Math.round(fdvUsd) : 0,
    gtScore: info.gtScore ?? 70,
    topHolderPct: info.top10Pct ?? 0,
  };
}

/** Empty, timed-out, or unmatched pool data is not a $0 pool. A returned reserve of 0 is real. */
function liveTapePool(pools: CgPool[], poolAddress: string | null): CgPool | null {
  if (pools.length === 0) return null;
  const pool = poolAddress ? (pools.find((item) => item.address === poolAddress) ?? null) : (pools[0] ?? null);
  if (!pool || !Number.isFinite(pool.reserveUsd)) return null;
  return pool;
}

async function evaluateTape(row: GuardRow): Promise<AutoPilotTrigger> {
  const apiKey = process.env.JUPITER_API_KEY?.trim();
  let quote: ExitQuote = { status: "transient_error" };
  let pools: Awaited<ReturnType<typeof fetchPools>> = [];
  let info: { gtScore: number | null; top10Pct: number | null } = { gtScore: null, top10Pct: null };
  let fdvUsd = 0;
  try {
    const [nextQuote, nextPools, nextInfo, markets] = await Promise.all([
      quoteExitTape(row.mint, row.approvedRawAmount, apiKey),
      fetchPools(row.mint).catch(() => []),
      fetchTokenInfo(row.mint).catch(() => ({ gtScore: null, top10Pct: null })),
      fetchMarkets([row.mint]).catch(() => []),
    ]);
    quote = nextQuote;
    pools = nextPools;
    info = nextInfo;
    fdvUsd = markets.find((market) => market.address === row.mint)?.fdvUsd ?? 0;
  } catch {
    quote = { status: "transient_error" };
  }
  const pool = liveTapePool(pools, row.poolAddress);
  const exitLabel = quote.status === "ok" ? quote.exitUsd.toFixed(4) : quote.status;
  if (!pool) {
    console.log(`[autopilot] ${row.symbol} exit=${exitLabel} liq=unknown fire=none reason=missing_pool`);
    return held(row, null, null);
  }
  const liquidity = pool.reserveUsd;
  const scored = scoreHolding(tapeScoreHolding(row, pool, info, fdvUsd), row.threshold);
  const knownDead = liquidity < 1000;
  const decision = decideTape(await tapeOf(row), {
    quote,
    liquidityUsd: liquidity,
    scoreBreach: scored.verdict === "EJECT_NOW" && !knownDead && row.badQuoteStreak === 0,
    now: new Date().toISOString(),
  });
  console.log(
    `[autopilot] ${row.symbol} exit=${exitLabel} high=${decision.next.highExitUsd ?? row.highExitUsd ?? "na"} liq=${liquidity} fire=${decision.fire ?? "none"} streak=${decision.next.badQuoteStreak}`,
  );
  if (decision.skip) return held(row, scored.score, scored.verdict);
  const noted = triggerLabel(decision.fire, decision.next.drawdownBandPct ?? row.drawdownBandPct);
  if (!decision.fire) {
    const saved = await patch(row.id, "ARMED", { ...decision.next, note: row.note }, ["ARMED"]);
    return held(saved ?? { ...row, ...decision.next }, scored.score, scored.verdict);
  }
  if (decision.fire === "POOL_GONE") {
    const saved = await patch(
      row.id,
      "POOL_GONE",
      { ...decision.next, note: noted },
      ["ARMED"],
    );
    const next = saved ?? { ...row, ...decision.next, status: "POOL_GONE" as const, note: noted };
    return {
      ok: true,
      action: "held",
      verdict: scored.verdict,
      score: scored.score,
      error: null,
      receipt: rescueReceipt(next, scored.score, true, null, "POOL_GONE"),
      guard: toView(next),
    };
  }
  const claimed = await claimGuard(row.id);
  if (!claimed) return held({ ...row, ...decision.next }, scored.score, "EJECT_NOW");
  const armed = { ...claimed, ...decision.next, triggerReason: decision.fire };
  const identity = executorIdentity();
  const realPosition = !armed.demo && !isArchivedMint(armed.mint) && onCurve(armed.walletAddress);
  const canBroadcast = realPosition && identity.broadcastReady;
  try {
    if (canBroadcast) {
      const landed = await landRescue(armed, decision.fire);
      const receipt = rescueReceipt(armed, scored.score, false, landed.signature, decision.fire);
      const saved = await patch(armed.id, "EXECUTED", { ...decision.next, signature: landed.signature, solscan: landed.solscan, note: receipt.note, triggerReason: decision.fire }, ["EXECUTING"]);
      await recordConfirmedRescue({ id: receipt.id, savedUsd: 0, signature: landed.signature });
      return { ok: true, action: "executed", verdict: "EJECT_NOW", score: scored.score, error: null, receipt, guard: saved ? toView(saved) : null };
    }
    const receipt = rescueReceipt(armed, scored.score, true, null, decision.fire);
    const saved = await patch(armed.id, "EXECUTED", { ...decision.next, note: receipt.note, triggerReason: decision.fire }, ["EXECUTING"]);
    return { ok: true, action: "simulated", verdict: "EJECT_NOW", score: scored.score, error: null, receipt, guard: saved ? toView(saved) : null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Auto-Pilot rescue failed.";
    const retries = armed.retryCount + 1;
    if (retries >= 3) {
      const stopped = await patch(armed.id, "RETRY_EXHAUSTED", { ...decision.next, retryCount: retries, triggerReason: "RETRY_EXHAUSTED", note: message }, ["EXECUTING"]);
      return { ok: false, action: "error", verdict: "EJECT_NOW", score: scored.score, error: message, receipt: null, guard: stopped ? toView(stopped) : null };
    }
    const released = await patch(armed.id, "ARMED", { ...decision.next, retryCount: retries, note: message }, ["EXECUTING"]);
    return { ok: false, action: "error", verdict: "EJECT_NOW", score: scored.score, error: message, receipt: null, guard: released ? toView(released) : null };
  }
}

async function evaluateGuard(
  row: GuardRow,
  simulate: boolean,
  nonceOk: boolean,
  liveTriageOnly = false,
): Promise<AutoPilotTrigger> {
  const drill = simulate && !liveTriageOnly;
  if (!drill && !row.demo && !isArchivedMint(row.mint)) {
    if (!nonceOk) {
      return {
        ok: false,
        action: "error",
        verdict: null,
        score: null,
        error: "Turn on Auto-Protect in this browser before running this.",
        receipt: null,
        guard: toView(row),
      };
    }
    return evaluateTape(row);
  }
  const live = await liveHolding(row);
  if (liveTriageOnly && !live) return held(row, null, null);
  const holding = live ?? holdingFrom(row);
  const scored = scoreHolding(holding, row.threshold);
  if (!drill) return held(row, scored.score, scored.verdict);
  if (!nonceOk) {
    return {
      ok: false,
      action: "error",
      verdict: scored.verdict,
      score: scored.score,
      error: "Turn on Auto-Protect first to run a 3AM rescue test.",
      receipt: null,
      guard: toView(row),
    };
  }
  if (!row.demo) {
    const preview = { ...row, triggerReason: "DRILL_3AM" as const };
    return {
      ok: true,
      action: "simulated",
      verdict: "EJECT_NOW",
      score: scored.score,
      error: null,
      receipt: rescueReceipt(preview, scored.score, true, null, "DRILL_3AM"),
      guard: toView(row),
    };
  }
  const claimed = await claimGuard(row.id);
  if (!claimed) return held(row, scored.score, "EJECT_NOW");
  const receipt = rescueReceipt({ ...claimed, triggerReason: "DRILL_3AM" }, scored.score, true, null, "DRILL_3AM");
  const saved = await patch(claimed.id, "EXECUTED", { triggerReason: "DRILL_3AM", note: receipt.note }, ["EXECUTING"]);
  return { ok: true, action: "simulated", verdict: "EJECT_NOW", score: scored.score, error: null, receipt, guard: saved ? toView(saved) : null };
}

export async function readAutoPilotBoard(wallet: string, mint: string): Promise<AutoPilotBoard> {
  const identity = executorIdentity();
  const row = wallet && mint ? await readPair(wallet, mint) : null;
  return {
    guard: row ? toView(row) : null,
    executorPublicKey: identity.executorPublicKey,
    broadcastReady: identity.broadcastReady,
    pubkeyMismatch: identity.pubkeyMismatch,
  };
}


async function armBaseline(demo: boolean, mint: string, raw: string, usd: number, threshold: number, _holding: Holding): Promise<TapeFields> {
  const tape = emptyTape();
  let liquidity: number | null = null;
  let poolAddress: string | null = null;
  let topHolderPct: number | null = null;
  if (!demo && process.env.COINGECKO_API_KEY?.trim()) {
    const [pools, info] = await Promise.all([
      fetchPools(mint).catch(() => []),
      fetchTokenInfo(mint).catch(() => ({ gtScore: null, top10Pct: null })),
    ]);
    if (pools[0]) {
      poolAddress = pools[0].address;
      liquidity = pools[0].reserveUsd;
    }
    topHolderPct = info.top10Pct;
  }
  let exit: number | null = usd > 0 ? usd : null;
  if (!demo) {
    const quote = await quoteExitTape(mint, raw, process.env.JUPITER_API_KEY?.trim());
    if (quote.status === "ok") exit = quote.exitUsd;
  }
  return {
    ...tape,
    poolAddress,
    armExitUsd: exit,
    highExitUsd: exit,
    prevExitUsd: exit,
    armLiquidityUsd: liquidity,
    prevLiquidityUsd: liquidity,
    drawdownBandPct: drawdownBandPct(threshold, liquidity, topHolderPct),
  };
}

type LooseIx = {
  programId?: { toBase58?: () => string } | string;
  parsed?: { type?: string; info?: Record<string, unknown> };
};

type LooseTx = {
  slot?: number;
  blockTime?: number | null;
  meta?: { err?: unknown; innerInstructions?: { instructions?: LooseIx[] }[] } | null;
  transaction: { message: { accountKeys: unknown[]; instructions?: LooseIx[] } };
};

function ixList(tx: LooseTx): LooseIx[] {
  const top = tx.transaction.message.instructions ?? [];
  const inner = (tx.meta?.innerInstructions ?? []).flatMap((group) => group.instructions ?? []);
  return [...top, ...inner];
}

function programOfIx(ix: LooseIx) {
  const id = ix.programId;
  if (typeof id === "string") return id;
  return id?.toBase58?.() ?? "";
}

function isTokenProgram(program: string) {
  return program === TOKEN_PROGRAM_ID_STR || program === TOKEN_2022_PROGRAM_ID_STR;
}

function signedByWallet(tx: LooseTx, wallet: string) {
  return tx.transaction.message.accountKeys.some((key) => {
    if (typeof key === "string") return key === wallet;
    if (!key || typeof key !== "object") return false;
    const row = key as { pubkey?: { toBase58?: () => string } | string; signer?: boolean };
    const pubkey = typeof row.pubkey === "string" ? row.pubkey : (row.pubkey?.toBase58?.() ?? "");
    return pubkey === wallet && row.signer === true;
  });
}

/** Confirm a recent approve or revoke. A copied base58 string is not enough. */
export async function verifySplSignature(input: {
  signature: string;
  wallet: string;
  mint: string;
  ata: string;
  kind: "approve" | "revoke";
}) {
  const identity = executorIdentity();
  if (input.kind === "approve" && !identity.executorPublicKey) {
    throw new Error("Set the executor public key before arming a live wallet.");
  }
  const connection = new Connection(rpcUrl(), "confirmed");
  const tx = (await connection.getParsedTransaction(input.signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 1,
  })) as LooseTx | null;
  if (!tx) throw new Error("That transaction is not confirmed yet.");
  if (tx.meta?.err) throw new Error("That transaction failed on-chain.");
  if (!signedByWallet(tx, input.wallet)) throw new Error("The wallet did not sign that transaction.");
  const blockTime = tx.blockTime;
  if (blockTime == null || Date.now() / 1000 - blockTime > APPROVE_MAX_AGE_SEC) {
    throw new Error("That transaction is older than 15 minutes. Sign a fresh one.");
  }
  const executor = identity.executorPublicKey;
  const matched = ixList(tx).some((ix) => {
    if (!isTokenProgram(programOfIx(ix))) return false;
    const type = ix.parsed?.type ?? "";
    const info = ix.parsed?.info ?? {};
    if (String(info.source ?? "") !== input.ata) return false;
    if (info.owner && String(info.owner) !== input.wallet) return false;
    if (input.kind === "revoke") return type === "revoke";
    if (type !== "approve" && type !== "approveChecked") return false;
    if (String(info.delegate ?? "") !== executor) return false;
    if (type === "approveChecked" && String(info.mint ?? "") !== input.mint) return false;
    return true;
  });
  if (!matched) {
    throw new Error(
      input.kind === "approve"
        ? "That signature is not an approve for this mint and the Mayday executor."
        : "That signature is not a revoke for this token account.",
    );
  }
  if (input.kind !== "approve") return;
  const later = await connection.getSignaturesForAddress(new PublicKey(input.ata), { limit: 20 }, "confirmed");
  let looked = 0;
  for (const row of later) {
    if (row.signature === input.signature) break;
    if (row.err) continue;
    if (looked >= 8) break;
    looked += 1;
    const follow = (await connection.getParsedTransaction(row.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 1,
    })) as LooseTx | null;
    if (!follow || follow.meta?.err) continue;
    const revoked = ixList(follow).some((ix) => {
      if (!isTokenProgram(programOfIx(ix))) return false;
      if (ix.parsed?.type !== "revoke") return false;
      return String(ix.parsed.info?.source ?? "") === input.ata;
    });
    if (revoked) throw new Error("A revoke landed after that approve. Sign a new approve.");
  }
}

export async function armAutoPilotGuard(input: {
  walletAddress: string;
  mint: string;
  symbol: string;
  decimals: number;
  tokenProgramId: string;
  userInputAta: string;
  approvedRawAmount: string;
  parachutePad: Pad;
  usdValue: number;
  threshold: number;
  holding: unknown;
  demo: boolean;
  approveSignature: string | null;
  previousNonce: string;
}) {
  const blocked = delegationBlockReason(input.mint);
  if (blocked) throw new Error(blocked);
  if (!isMint(input.mint)) throw new Error("That mint is not a Solana address.");
  const demo = input.demo || input.walletAddress === DEMO_WALLET;
  if (demo && input.walletAddress !== DEMO_WALLET) throw new Error("Demo Auto-Pilot only arms the demo wallet.");
  if (!demo && !onCurve(input.walletAddress)) throw new Error("Connect a mainnet wallet before arming Auto-Pilot.");
  if (!demo && isArchivedMint(input.mint)) throw new Error("Archived demo mints cannot be delegated.");
  if (!isPad(input.parachutePad)) throw new Error("Pick a landing pad.");
  const program = demo ? TOKEN_PROGRAM_ID_STR : input.tokenProgramId;
  if (program !== TOKEN_PROGRAM_ID_STR && program !== TOKEN_2022_PROGRAM_ID_STR) {
    throw new Error("Unsupported token program.");
  }
  let approveSignature: string | null = null;
  let raw = input.approvedRawAmount.replace(/\D/g, "");
  let decimals = Math.max(0, Math.min(18, Math.round(input.decimals || 0)));
  const existing = await readPair(input.walletAddress, input.mint);
  if (existing?.status === "EXECUTING") throw new Error("This mint is already being rescued.");
  if (existing?.status === "ARMED" && existing.drillNonce !== input.previousNonce) {
    throw new Error("This mint is already armed from another session.");
  }
  if (!demo) {
    const live = await activeDelegation(input.walletAddress, input.mint, input.userInputAta, program);
    if (!live) throw new Error("Approve the delegate in your wallet before arming.");
    raw = live.amount;
    if (live.decimals == null || live.decimals < 0 || live.decimals > 18) {
      throw new Error("Mint decimals were not readable.");
    }
    decimals = live.decimals;
    const ownsSession = Boolean(existing?.drillNonce && existing.drillNonce === input.previousNonce);
    if (input.approveSignature) {
      await verifySplSignature({
        signature: input.approveSignature,
        wallet: input.walletAddress,
        mint: input.mint,
        ata: input.userInputAta,
        kind: "approve",
      });
      approveSignature = input.approveSignature;
    } else if (!ownsSession) {
      throw new Error("Sign the approve transaction before arming.");
    }
  } else if (!raw || raw === "0") {
    throw new Error("This mint has no raw balance to delegate.");
  }
  const symbol = input.symbol.replace(/^\$/, "").replace(/[^\w.-]/g, "").slice(0, 16) || "TOKEN";
  const usd = Math.max(0, Math.min(50_000_000, Math.round(input.usdValue || 0)));
  const threshold = Math.max(20, Math.min(100, Math.round(input.threshold || 55)));
  const row: GuardRow = {
    id: guardId(input.walletAddress, input.mint),
    walletAddress: input.walletAddress,
    mint: input.mint,
    symbol,
    decimals,
    tokenProgramId: program,
    userInputAta: demo ? demoAta(input.mint) : input.userInputAta,
    approvedRawAmount: raw,
    parachutePad: input.parachutePad,
    status: "ARMED",
    armedAt: new Date().toISOString(),
    usdValue: usd,
    threshold,
    holdingJson: JSON.stringify(snapshotOf(input.holding, input.mint, symbol, usd, raw)),
    signature: null,
    solscan: null,
    note: null,
    demo,
    drillNonce: nonce(),
    approveSignature,
    ...(await armBaseline(demo, input.mint, raw, usd, threshold, snapshotOf(input.holding, input.mint, symbol, usd, raw))),
  };
  if (!demo && !isMint(row.userInputAta)) throw new Error("Token account is not a Solana address.");
  if (!demo) {
    const derived = getAssociatedTokenAddressSync(
      new PublicKey(row.mint),
      new PublicKey(row.walletAddress),
      false,
      programOf(program),
    ).toBase58();
    if (derived !== row.userInputAta) throw new Error("Token account is not this wallet's ATA.");
  }
  await upsert(row);
  const identity = executorIdentity();
  return {
    guard: toView(row),
    drillNonce: row.drillNonce,
    executorPublicKey: identity.executorPublicKey,
    broadcastReady: identity.broadcastReady,
  };
}

export async function armAutoPilotGuards(items: Parameters<typeof armAutoPilotGuard>[0][]) {
  const armed: Awaited<ReturnType<typeof armAutoPilotGuard>>[] = [];
  const failed: { mint: string; error: string }[] = [];
  for (const item of items) {
    try {
      armed.push(await armAutoPilotGuard(item));
    } catch (err) {
      failed.push({ mint: item.mint, error: err instanceof Error ? err.message : "Arm failed." });
    }
  }
  return { armed, failed };
}

export async function disarmAutoPilotGuard(input: { id: string; walletAddress: string; drillNonce: string }) {
  const row = await withStore(
    async (sql) => {
      const rows = await sql<Record<string, unknown>>`select * from autopilot_guards where id = ${input.id} limit 1`;
      return rows[0] ? mapRow(rows[0]) : null;
    },
    () => bag().rows.find((item) => item.id === input.id) ?? null,
  );
  if (!row || row.walletAddress !== input.walletAddress) throw new Error("Auto-Pilot guard was not found.");
  if (row.status !== "ARMED" && row.status !== "EXECUTING") return { guard: toView(row) };
  const cleared = row.drillNonce === input.drillNonce || (await delegateCleared(row));
  if (!cleared) throw new Error("Disarm from the browser that armed this guard, or revoke the delegate first.");
  const next: GuardRow = { ...row, status: "DISARMED", note: "Revoked by the wallet" };
  await upsert(next);
  return { guard: toView(next) };
}

export async function triggerAutoPilotGuard(input: {
  walletAddress: string;
  mint: string;
  simulate: boolean;
  drillNonce: string;
}): Promise<AutoPilotTrigger> {
  const row = await readPair(input.walletAddress, input.mint);
  if (!row || row.status !== "ARMED") {
    return {
      ok: false,
      action: "error",
      verdict: null,
      score: null,
      error: "Arm Auto-Pilot before the 3am drill.",
      receipt: null,
      guard: row ? toView(row) : null,
    };
  }
  const nonceOk = row.drillNonce === input.drillNonce && input.drillNonce.length > 0;
  if (!nonceOk) {
    return {
      ok: false,
      action: "error",
      verdict: null,
      score: null,
      error: "Turn on Auto-Protect in this browser before running this.",
      receipt: null,
      guard: toView(row),
    };
  }
  return evaluateGuard(row, input.simulate, true);
}

export async function runAutoPilotTick(input?: {
  id?: string;
  force?: boolean;
  forceAuthorized?: boolean;
  strictLive?: boolean;
}) {
  const rows = await listArmed(input?.id);
  const settled = await Promise.allSettled(
    rows.map(async (row) => {
      const demo = row.demo || row.walletAddress === DEMO_WALLET;
      const drill = Boolean(input?.force) && (Boolean(input?.forceAuthorized) || demo);
      if (drill) return evaluateGuard(row, true, true);
      if (demo || isArchivedMint(row.mint)) return evaluateGuard(row, false, false);
      return evaluateTape(row);
    }),
  );
  const results: AutoPilotTrigger[] = settled.map((item, index) => {
    if (item.status === "fulfilled") return item.value;
    const reason = item.reason;
    return {
      ok: false,
      action: "error" as const,
      verdict: null,
      score: null,
      error: reason instanceof Error ? reason.message : "Auto-Pilot tick failed.",
      receipt: null,
      guard: toView(rows[index]!),
    };
  });
  return { ok: true, checked: rows.length, results };
}
