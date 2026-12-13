import { createServerFn } from "@tanstack/react-start";
import { getSql } from "@/lib/db";
import { DEMO_WALLET } from "@/lib/seat/constants";

export type SquadronTotal = { count: number; usd: number };

type MemoryRow = { id: string; savedUsd: number; signature: string | null };

/** Live community total: a real mainnet signature only. Demo `sim…` rows never match. */
const MAINNET_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,128}$/;

function memory(): MemoryRow[] {
  const g = globalThis as { __ejectorSquadron?: MemoryRow[] };
  g.__ejectorSquadron ??= [];
  return g.__ejectorSquadron;
}

function isLiveRescue(row: { id: string; signature: string | null }) {
  return MAINNET_SIGNATURE.test(row.signature ?? "") && !row.id.includes(DEMO_WALLET);
}

function memoryTotal(): SquadronTotal {
  const rows = memory().filter(isLiveRescue);
  return {
    count: rows.length,
    usd: Math.round(rows.reduce((sum, row) => sum + row.savedUsd, 0)),
  };
}

function clampUsd(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-10_000_000, Math.min(10_000_000, Math.round(value)));
}

async function readDb(): Promise<SquadronTotal> {
  const sql = await getSql();
  const rows = await sql<{ count: number; usd: number }>`
    select count(*)::int as count, coalesce(sum(saved_usd), 0)::float8 as usd
    from squadron_ejects
    where signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,128}$'
      and position(${DEMO_WALLET} in id) = 0
  `;
  const row = rows[0];
  return {
    count: Number(row?.count ?? 0) || 0,
    usd: Math.round(Number(row?.usd ?? 0) || 0),
  };
}

export const squadronTotals = createServerFn({ method: "GET" }).handler(async (): Promise<SquadronTotal> => {
  try {
    return await readDb();
  } catch {
    return memoryTotal();
  }
});

async function persistSquadronRow(data: { id: string; savedUsd: number; signature: string }): Promise<SquadronTotal> {
  try {
    const sql = await getSql();
    await sql`
      insert into squadron_ejects (id, saved_usd, signature)
      values (${data.id}, ${data.savedUsd}, ${data.signature})
      on conflict (id) do nothing
    `;
    return await readDb();
  } catch {
    const rows = memory();
    if (!rows.some((row) => row.id === data.id)) {
      rows.push({ id: data.id, savedUsd: data.savedUsd, signature: data.signature });
    }
    return memoryTotal();
  }
}

export async function recordConfirmedRescue(data: {
  id: string;
  savedUsd: number;
  signature: string;
}): Promise<SquadronTotal | null> {
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(data.id)) return null;
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,128}$/.test(data.signature)) return null;
  return persistSquadronRow({ ...data, savedUsd: clampUsd(data.savedUsd) });
}

export const recordSquadron = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { id?: string; savedUsd?: number; signature?: string };
    const id = String(raw.id ?? "").slice(0, 80);
    const signature = String(raw.signature ?? "");
    if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) throw new Error("Invalid eject id");
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,128}$/.test(signature)) throw new Error("Invalid signature");
    return { id, savedUsd: clampUsd(Number(raw.savedUsd ?? 0)), signature };
  })
  .handler(async ({ data }) => persistSquadronRow(data));

export const reviseSquadronSaved = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = (input ?? {}) as { id?: string; savedUsd?: number; signature?: string };
    const id = String(raw.id ?? "");
    const signature = String(raw.signature ?? "");
    if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) throw new Error("Invalid eject id");
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,128}$/.test(signature)) throw new Error("Invalid signature");
    return { id, savedUsd: clampUsd(Number(raw.savedUsd ?? 0)), signature };
  })
  .handler(async ({ data }): Promise<SquadronTotal> => {
    try {
      const sql = await getSql();
      await sql`
        update squadron_ejects
        set saved_usd = ${data.savedUsd}
        where id = ${data.id} and signature = ${data.signature}
      `;
      return await readDb();
    } catch {
      const row = memory().find((item) => item.id === data.id && item.signature === data.signature);
      if (row) row.savedUsd = data.savedUsd;
      return memoryTotal();
    }
  });
