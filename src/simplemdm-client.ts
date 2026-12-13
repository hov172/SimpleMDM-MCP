// SimpleMDM HTTP client — shared between src/index.ts and the report data layer.

const BASE = "https://a.simplemdm.com/api/v1";
export const API_KEY = process.env.SIMPLEMDM_API_KEY ?? "";
const AUTH_HEADER = API_KEY ? `Basic ${Buffer.from(`${API_KEY}:`).toString("base64")}` : "";

/** A whole number from the environment at or above `min`; anything else (blank, "abc", negative) is the fallback, never NaN. */
export function positiveIntEnv(name: string, fallback: number, min = 1): number {
  if (!process.env[name]?.trim()) return fallback; // unset or blank: Number("") is 0 and would pass a min of 0
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
}

const REQUEST_TIMEOUT_MS = positiveIntEnv("SIMPLEMDM_TIMEOUT_MS", 30_000);
const MAX_RETRIES = positiveIntEnv("SIMPLEMDM_MAX_RETRIES", 3, 0);
const MAX_RETRY_AFTER_MS = 30_000; // an upstream "Retry-After: 3600" must not park a tool call for an hour: it is returned instead of retried
const REPEATABLE_METHODS = new Set(["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(readonly upstream: string, readonly status: number, readonly bodyExcerpt: string) {
    super(`${upstream} ${status}`);
  }
}

/**
 * Retry 429 and 5xx with Retry-After / exponential backoff. A POST or PATCH may already have been
 * applied when a timeout, network error or 5xx comes back, so repeating it could create a second
 * device, job or push message: those are tried once. A 429 is a refusal before any work, so it is
 * the one answer that is safe to retry for every method.
 */
export async function fetchWithRetry(upstream: string, url: string, init: RequestInit): Promise<Response> {
  const repeatable = REPEATABLE_METHODS.has((init.method ?? "GET").toUpperCase());
  let lastErr: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const retryable = res.status === 429 || (repeatable && res.status >= 500);
      if (retryable && attempt < MAX_RETRIES) {
        const retryAfter = Number(res.headers.get("retry-after"));
        // A cooldown longer than the wait budget is returned as is: retrying sooner would burn every retry before it ends.
        if (Number.isFinite(retryAfter) && retryAfter * 1000 > MAX_RETRY_AFTER_MS) return res;
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : Math.min(1000 * 2 ** attempt, 10_000);
        await sleep(delayMs);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (!repeatable || attempt >= MAX_RETRIES) break;
      await sleep(Math.min(1000 * 2 ** attempt, 10_000));
    }
  }
  throw new Error(`${upstream} request failed after ${repeatable ? MAX_RETRIES + 1 : 1} attempt${repeatable && MAX_RETRIES > 0 ? "s" : ""}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

export async function throwForStatus(upstream: string, res: Response): Promise<never> {
  const body = await res.text().catch(() => "");
  // Cap body excerpt to avoid leaking large upstream payloads into client errors.
  const excerpt = body.slice(0, 500);
  throw new HttpError(upstream, res.status, excerpt);
}

// Raw-content GET for the /download endpoints, which return file bodies
// (mobileconfig XML, declaration JSON) rather than the {data} JSON envelope.
export async function simpleMDMText(path: string): Promise<{ content: string; contentType: string }> {
  if (!API_KEY) {
    throw new Error(
      "SIMPLEMDM_API_KEY is not set. This tool requires direct SimpleMDM API access; " +
      "without an API key, LOCAL_APP_MODE serves only the local-app-bridged tools " +
      "(get_fleet_summary, get_security_posture, the get_munkireport_* tools, and the filevault report resource).",
    );
  }
  const res = await fetchWithRetry("SimpleMDM", `${BASE}${path}`, { headers: { Authorization: AUTH_HEADER } });
  if (!res.ok) await throwForStatus("SimpleMDM", res);
  return { content: await res.text(), contentType: res.headers.get("content-type") ?? "" };
}

export async function simpleMDM(path: string, opts: RequestInit = {}): Promise<unknown> {
  // Fail fast with the actual cause. Startup permits a missing key in
  // LOCAL_APP_MODE, but only the two local-app tools work without one — every
  // other tool lands here and would otherwise surface an opaque upstream 401.
  if (!API_KEY) {
    throw new Error(
      "SIMPLEMDM_API_KEY is not set. This tool requires direct SimpleMDM API access; " +
      "without an API key, LOCAL_APP_MODE serves only the local-app-bridged tools " +
      "(get_fleet_summary, get_security_posture, the get_munkireport_* tools, and the filevault report resource).",
    );
  }
  const headers: Record<string, string> = {
    Authorization: AUTH_HEADER,
    ...(opts.headers as Record<string, string> ?? {}),
  };
  if (opts.body != null) headers["Content-Type"] = "application/json";
  const res = await fetchWithRetry("SimpleMDM", `${BASE}${path}`, { ...opts, headers });
  if (!res.ok) await throwForStatus("SimpleMDM", res);
  if (res.status === 204) return { success: true };
  return res.json();
}
