import { createFileRoute } from "@tanstack/react-router";
import { countArmedGuards, runAutoPilotTick } from "@/lib/seat/autopilot";

const headers = {
  "content-type": "application/json",
  "cache-control": "no-store",
};

const LOOP_ITERS = 6;
const LOOP_BUDGET_MS = 55_000;
const LOOP_GAP_MS = 10_000;
const LOOP_MIN_SLEEP_MS = 2_000;

function cronSecret() {
  return process.env.CRON_SECRET?.trim() ?? "";
}

function bearerMatches(request: Request) {
  const secret = cronSecret();
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

function denyGet(request: Request) {
  const secret = cronSecret();
  const production = process.env.NODE_ENV === "production";
  if (production) {
    if (!secret || !bearerMatches(request)) {
      return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers });
    }
    return null;
  }
  if (!secret || bearerMatches(request)) return null;
  return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers });
}

function wantsForce(body: { force?: unknown; simulate?: unknown }) {
  return body.force === true || body.simulate === true || body.force === "true" || body.simulate === "true";
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function executedOf(results: { action: string }[]) {
  return results.filter((row) => row.action === "executed" || row.action === "simulated").length;
}

async function tick(input?: { id?: string; force?: boolean; forceAuthorized?: boolean; strictLive?: boolean }) {
  try {
    const result = await runAutoPilotTick(input?.id || input?.force || input?.strictLive ? input : undefined);
    return Response.json(result, { headers });
  } catch (err) {
    const error = err instanceof Error ? err.message : "Auto-Pilot tick failed.";
    return Response.json({ ok: false, error }, { status: 500, headers });
  }
}

async function watchLoop(mode: "single" | "active-loop") {
  const started = Date.now();
  const passes: { iter: number; at: string; armed: number; executed: number; elapsedMs: number }[] = [];
  let executedCount = 0;
  let armedCount = 0;
  const limit = mode === "single" ? 1 : LOOP_ITERS;

  for (let iter = 1; iter <= limit; iter++) {
    const elapsed = Date.now() - started;
    if (elapsed >= LOOP_BUDGET_MS) break;
    const passStart = Date.now();
    const armedBefore = await countArmedGuards();
    if (mode !== "single" && iter === 1 && armedBefore === 0) {
      const elapsedMs = Date.now() - started;
      console.log(`[autopilot] iter=1/${LOOP_ITERS} armed=0 executed=0 elapsedMs=${elapsedMs}`);
      return Response.json(
        {
          ok: true,
          mode: "idle",
          iterations: 1,
          elapsedMs,
          armedCount: 0,
          executedCount: 0,
          passes: [{ iter: 1, at: new Date().toISOString(), armed: 0, executed: 0, elapsedMs }],
        },
        { headers },
      );
    }
    const result = await runAutoPilotTick();
    const executed = executedOf(result.results);
    executedCount += executed;
    armedCount = await countArmedGuards();
    const elapsedMs = Date.now() - started;
    console.log(
      `[autopilot] iter=${iter}/${limit} armed=${armedCount} executed=${executed} elapsedMs=${elapsedMs}`,
    );
    passes.push({ iter, at: new Date().toISOString(), armed: armedCount, executed, elapsedMs });
    if (armedCount === 0 || iter === limit) break;
    const sleepFor = Math.max(LOOP_MIN_SLEEP_MS, LOOP_GAP_MS - (Date.now() - passStart));
    // Sleep when the next pass can still start inside the budget. At ~40.5s
    // this reaches iter 6/6 near t=50s instead of stopping after iter 5/6.
    if (Date.now() - started + sleepFor >= LOOP_BUDGET_MS) break;
    await sleep(sleepFor);
  }

  return Response.json(
    {
      ok: true,
      mode: mode === "single" ? "single" : "active-loop",
      iterations: passes.length,
      elapsedMs: Date.now() - started,
      armedCount,
      executedCount,
      passes,
    },
    { headers },
  );
}

export const Route = createFileRoute("/api/autopilot/tick")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const denied = denyGet(request);
        if (denied) return denied;
        const single = new URL(request.url).searchParams.get("single") === "1";
        try {
          return await watchLoop(single ? "single" : "active-loop");
        } catch (err) {
          const error = err instanceof Error ? err.message : "Auto-Pilot tick failed.";
          return Response.json({ ok: false, error }, { status: 500, headers });
        }
      },
      POST: async ({ request }) => {
        const body = (await request.json().catch(() => ({}))) as {
          id?: unknown;
          force?: unknown;
          simulate?: unknown;
        };
        if (body.id !== undefined && (typeof body.id !== "string" || !/^ap-[A-Za-z0-9-]{4,40}$/.test(body.id))) {
          return Response.json({ ok: false, error: "Invalid guard id." }, { status: 400, headers });
        }
        const authorized = bearerMatches(request);
        return tick({
          id: typeof body.id === "string" ? body.id : undefined,
          force: wantsForce(body),
          forceAuthorized: authorized,
          strictLive: !authorized,
        });
      },
    },
  },
});
