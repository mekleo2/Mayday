/** In-memory sliding window. One server instance, generous caps, no extra dependency. */

const buckets = new Map<string, number[]>();

export function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  const raw = first || request.headers.get("x-real-ip")?.trim() || request.headers.get("cf-connecting-ip")?.trim() || "";
  return raw.slice(0, 64) || "unknown";
}

export function allow(bucket: string, id: string, limit: number, windowMs: number, cost = 1) {
  const now = Date.now();
  const key = `${bucket}:${id}`;
  const fresh = (buckets.get(key) ?? []).filter((stamp) => now - stamp < windowMs);
  if (fresh.length + cost > limit) {
    buckets.set(key, fresh);
    return false;
  }
  for (let i = 0; i < cost; i++) fresh.push(now);
  buckets.set(key, fresh);
  if (buckets.size > 4000) {
    for (const [stale, stamps] of buckets) {
      if (stamps.every((stamp) => now - stamp >= windowMs)) buckets.delete(stale);
      if (buckets.size < 3000) break;
    }
  }
  return true;
}

/** Rate-limit the current server-function request. No request context (build, internal) is not limited. */
export async function limitCurrentRequest(bucket: string, limit: number, windowMs: number, cost = 1) {
  let request: Request | undefined;
  try {
    const { getRequest } = await import("@tanstack/react-start/server");
    request = getRequest();
  } catch {
    return;
  }
  if (!request) return;
  if (!allow(bucket, clientIp(request), limit, windowMs, cost)) {
    throw new Error("Too many requests. Wait a minute and try again.");
  }
}
