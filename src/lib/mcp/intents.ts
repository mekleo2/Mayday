import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export type IntentAction = "arm" | "disarm" | "exit";
export type IntentMode = "single" | "selected" | "all";
export type Destination = "USDC" | "GLDx" | "SPYx" | "NVDAx";

export type IntentPayload = {
  id: string;
  action: IntentAction;
  wallet: string;
  mode?: IntentMode;
  mints: string[];
  destination?: Destination;
  slippageBps?: number;
  iat: number;
  exp: number;
};

const TTL_SEC = 15 * 60;

function intentSecret() {
  return process.env.MCP_INTENT_SECRET?.trim() || process.env.CRON_SECRET?.trim() || "";
}

function signBody(body: string, secret: string) {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function signIntent(
  input: Omit<IntentPayload, "id" | "iat" | "exp"> & { id?: string },
): { ok: true; token: string; payload: IntentPayload } | { ok: false; error: string } {
  const secret = intentSecret();
  if (!secret) return { ok: false, error: "MCP_INTENT_SECRET or CRON_SECRET is not configured." };
  const now = Math.floor(Date.now() / 1000);
  const payload: IntentPayload = {
    id: input.id ?? randomUUID(),
    action: input.action,
    wallet: input.wallet,
    mode: input.mode,
    mints: input.mints,
    destination: input.destination,
    slippageBps: input.slippageBps,
    iat: now,
    exp: now + TTL_SEC,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { ok: true, token: `${body}.${signBody(body, secret)}`, payload };
}

export function verifyIntentToken(token: string): { ok: true; payload: IntentPayload } | { ok: false; error: string } {
  const secret = intentSecret();
  if (!secret) return { ok: false, error: "MCP_INTENT_SECRET or CRON_SECRET is not configured." };
  const [body, sig] = token.split(".");
  if (!body || !sig) return { ok: false, error: "This approval link is not valid." };
  const expected = signBody(body, secret);
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    return { ok: false, error: "This approval link is not valid." };
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as IntentPayload;
    if (!payload?.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return { ok: false, error: "This approval link expired after 15 minutes — ask your AI assistant to generate a fresh one." };
    }
    if (!payload.wallet || !payload.action || !Array.isArray(payload.mints)) {
      return { ok: false, error: "This approval link is not valid." };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, error: "This approval link is not valid." };
  }
}
