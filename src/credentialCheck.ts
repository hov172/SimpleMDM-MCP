/**
 * Checks a SimpleMDM key before the admin page's save is accepted. It runs on the
 * SERVER, so a candidate secret only ever goes to the addresses this server is configured to use, never to
 * a default chosen by whatever computer runs the admin page. Redirects are refused, so a secret cannot be
 * forwarded to another host.
 */
const CHECK_TIMEOUT_MS = 15_000;
const SIMPLEMDM_URL = "https://a.simplemdm.com/api/v1";

export interface CheckTargets { simplemdmUrl?: string }
export interface CheckResult { error?: string }

const MAX_PROBE_BYTES = 16 * 1024 * 1024; // a check never buffers more than this; a longer answer is inconclusive

/** The status, and whether the answer was a real JSON document (a proxy's sign-in or error page is not). */
async function probe(url: string, authorization: string): Promise<{ status: number; json: boolean; body: unknown } | undefined> {
  try {
    const res = await fetch(url, { headers: { authorization, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    const isJson = /json/i.test(res.headers.get("content-type") ?? "");
    if (res.status !== 200 || !isJson) { await res.body?.cancel(); return { status: res.status, json: false, body: undefined }; }
    // Read at most MAX_PROBE_BYTES. Beyond that the answer cannot be checked, so it counts as not recognised.
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body?.getReader();
    for (;;) {
      const part = await reader?.read();
      if (!part || part.done) break;
      size += part.value.length;
      if (size > MAX_PROBE_BYTES) { await reader?.cancel(); return { status: 200, json: false, body: undefined }; }
      chunks.push(Buffer.from(part.value));
    }
    try { return { status: 200, json: true, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }; } catch { return { status: 200, json: false, body: undefined }; }
  } catch {
    return undefined;
  }
}

const basic = (user: string, password: string): string => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

export async function verifyCredentials(set: Record<string, string>, targets: CheckTargets = {}): Promise<CheckResult> {
  const key = set.SIMPLEMDM_API_KEY;
  if (key !== undefined) {
    const got = await probe(`${targets.simplemdmUrl ?? SIMPLEMDM_URL}/account`, basic(key, ""));
    if (got === undefined) return { error: "The server could not reach SimpleMDM to check the key. Nothing was changed." };
    if (got.status === 401) return { error: "SimpleMDM rejected this key. Nothing was changed." };
    if (got.status !== 200) return { error: `SimpleMDM answered HTTP ${got.status}. Nothing was changed.` };
    const account = (got.body as { data?: unknown } | null)?.data;
    if (!got.json || typeof account !== "object" || account === null) return { error: "The answer did not look like SimpleMDM's (is a proxy in the way?). Nothing was changed." };
  }
  return {};
}
