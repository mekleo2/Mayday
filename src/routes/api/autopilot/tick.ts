import { createFileRoute } from "@tanstack/react-router";
import { runAutoPilotTick } from "@/lib/seat/autopilot";

const headers = {
  "content-type": "application/json",
  "cache-control": "no-store",
};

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

async function tick(input?: { id?: string; force?: boolean; forceAuthorized?: boolean; strictLive?: boolean }) {
  try {
    const result = await runAutoPilotTick(input?.id || input?.force || input?.strictLive ? input : undefined);
    return Response.json(result, { headers });
  } catch (err) {
    const error = err instanceof Error ? err.message : "Auto-Pilot tick failed.";
    return Response.json({ ok: false, error }, { status: 500, headers });
  }
}

export const Route = createFileRoute("/api/autopilot/tick")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const denied = denyGet(request);
        if (denied) return denied;
        return tick();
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
