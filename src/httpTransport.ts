import type { AccountStore } from "./accountStore.js";
import { UnreadableStoreError, type CredentialStore } from "./credentialStore.js";
import type { CheckResult } from "./credentialCheck.js";
import { resolveDownload, sendDownload } from "./reportFiles.js";
import { createServer, type IncomingMessage, type ServerResponse, type Server as HttpServer } from "node:http";
import { createHash, timingSafeEqual, randomUUID } from "node:crypto";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

const MIN_TOKEN_LENGTH = 32;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_SESSIONS = 25;
const MAX_SESSIONS_PER_OWNER = 8; // one token must not be able to fill every slot and lock everyone else out
const SESSION_IDLE_MS = 30 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const DEFAULT_NAME = "default";
const AUTH_LOG_WINDOW_MS = 10_000;
const RATE_WINDOW_MS = 60_000;
const GLOBAL_FAIL_FACTOR = 10;
const MAX_TRACKED_KEYS = 5_000;
const MAX_LOGGED_AGENT = 80;
export const DEFAULT_RATE_LIMIT_PER_MIN = 120;
export const DEFAULT_AUTH_FAIL_PER_MIN = 10;

/**
 * The only settings the admin page may read back. None is a secret: tool lists, request limits and
 * report retention. Keys, tokens and logins are never in this list.
 */
const REPORTED_SETTINGS = ["SIMPLEMDM_TOOL_ALLOWLIST", "SIMPLEMDM_TOOL_DENYLIST", "MCP_HTTP_RATE_LIMIT", "MCP_HTTP_AUTH_FAIL_LIMIT", "MCP_REPORTS_MAX_AGE_DAYS", "MCP_REPORTS_KEEP_LATEST"] as const;
const liveSettings = (): Record<string, string | null> =>
  Object.fromEntries(REPORTED_SETTINGS.map(name => [name, process.env[name] ?? null]));

/** An error that maps to a specific HTTP status instead of a generic 500. */
class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface TokenEntry {
  readonly name: string;
  readonly token: string;
}

/**
 * Build the token list from MCP_HTTP_TOKEN (one shared token, named "default") and
 * MCP_HTTP_TOKENS (comma-separated `name:token` pairs, one per person).
 */
export function parseTokens(single: string | undefined, multi: string | undefined, allowEmpty = false): TokenEntry[] {
  const entries: TokenEntry[] = [];
  if (single) entries.push({ name: DEFAULT_NAME, token: single });
  for (const raw of (multi ?? "").split(",").map(s => s.trim()).filter(Boolean)) {
    const cut = raw.indexOf(":");
    if (cut < 0) throw new Error("MCP_HTTP_TOKENS entries must look like name:token.");
    const name = raw.slice(0, cut);
    // The shared token is MCP_HTTP_TOKEN. A person called "default" in this list would be kept as a shared token
    // that no revoke can reach, and would skip the account-file guard on start.
    if (name === DEFAULT_NAME) throw new Error(`"${DEFAULT_NAME}" is reserved for MCP_HTTP_TOKEN. Rename that entry in MCP_HTTP_TOKENS.`);
    entries.push({ name, token: raw.slice(cut + 1) });
  }
  if (entries.length === 0 && !allowEmpty) throw new Error("Set MCP_HTTP_TOKEN or MCP_HTTP_TOKENS to enable HTTP mode.");
  const names = new Set<string>();
  for (const { name, token } of entries) {
    if (!NAME_PATTERN.test(name)) throw new Error(`Invalid token name "${name}" (use letters, digits, - and _; max 32).`);
    if (names.has(name)) throw new Error(`Duplicate token name "${name}".`);
    names.add(name);
    if (token.length < MIN_TOKEN_LENGTH) throw new Error(`Token "${name}" must be at least ${MIN_TOKEN_LENGTH} characters.`);
  }
  return entries;
}

/** Constant-time check of `Authorization: Bearer <token>` against every entry; returns the matching name. */
export function authenticate(header: string | undefined, entries: readonly TokenEntry[]): string | undefined {
  const match = /^Bearer (.+)$/.exec(header ?? "");
  if (!match) return undefined;
  // Compare fixed-length digests so the token length never decides whether the constant-time compare runs.
  const given = createHash("sha256").update(match[1]).digest();
  let found: string | undefined;
  for (const { name, token } of entries) {
    if (timingSafeEqual(given, createHash("sha256").update(token).digest())) found = name;
  }
  return found;
}

interface Session {
  readonly owner: string;
  readonly transport: StreamableHTTPServerTransport;
  lastSeen: number;
  inflight: number; // requests being answered right now (a long tool call or an open stream must not be swept)
}

function send(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/plain", "x-content-type-options": "nosniff", "cache-control": "no-store" }).end(body);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "request body too large");
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

/** Attach the authenticated token name so tool handlers can see who is calling. */
function withCaller(req: IncomingMessage, caller: string): IncomingMessage & { auth: AuthInfo } {
  return Object.assign(req, { auth: { token: "", clientId: caller, scopes: [] } });
}

function isInitialize(body: unknown): boolean {
  return typeof body === "object" && body !== null && (body as { method?: string }).method === "initialize";
}

/**
 * Serve the MCP server over Streamable HTTP, bearer-token protected, with one
 * independent Server per client session so several people can connect at once.
 * Sessions are tied to the token that created them and expire after 30 idle minutes.
 */
export interface HttpLimits {
  /** Server-side accounts (hashed tokens), managed through /admin/accounts. */
  accounts?: AccountStore;
  /** Where the admin page may save the SimpleMDM key (encrypted). Without it /admin/credentials answers 404. */
  credentials?: CredentialStore;
  /** Checks a candidate key against the address THIS server uses, before it is saved. */
  verifyCredentials?: (set: Record<string, string>) => Promise<CheckResult>;
  /** Bearer token allowed to manage accounts. Without it the admin endpoints answer 404. */
  adminToken?: string;
  readonly maxSessions?: number;
  readonly idleMs?: number;
  readonly sweepMs?: number;
  /** Requests per minute per token name; 0 turns it off. */
  readonly rateLimitPerMin?: number;
  /** Failed bearer attempts per minute per source address before it is blocked; 0 turns it off. */
  readonly authFailPerMin?: number;
  /** Read-only facts about the running app for the admin page (version, tools, retention, safety). No secrets. */
  readonly describe?: () => Record<string, unknown>;
}

/** Fixed-window counter with a bounded key set. Returns seconds to wait when over the limit, else 0. */
class WindowCounter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  constructor(readonly limit: number) {}

  private current(key: string, now: number): { start: number; count: number } {
    let w = this.windows.get(key);
    if (!w || now - w.start >= RATE_WINDOW_MS) {
      if (!w && this.windows.size >= MAX_TRACKED_KEYS) this.windows.clear(); // bound memory under a flood of keys
      w = { start: now, count: 0 };
      this.windows.set(key, w);
    }
    return w;
  }

  /** Count one event; returns retry-after seconds if this one is over the limit. */
  hit(key: string, now = Date.now()): number {
    if (this.limit <= 0) return 0;
    const w = this.current(key, now);
    w.count++;
    return w.count > this.limit ? Math.ceil((w.start + RATE_WINDOW_MS - now) / 1000) : 0;
  }
}

/** Parse a non-negative whole-number env value, falling back when unset or invalid. */
export function limitFromEnv(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value !== undefined && value.trim() !== "" && Number.isInteger(n) && n >= 0 ? n : fallback;
}

export function startHttpServer(
  makeServer: () => Server,
  tokens: readonly TokenEntry[],
  port: number,
  limits: HttpLimits = {},
): HttpServer {
  const { accounts, adminToken } = limits;
  if (adminToken !== undefined && adminToken.length < MIN_TOKEN_LENGTH) throw new Error(`The admin token must be at least ${MIN_TOKEN_LENGTH} characters.`);
  if (tokens.length === 0 && !accounts && !adminToken) throw new Error("At least one token is required.");
  const maxSessions = limits.maxSessions ?? MAX_SESSIONS;
  const idleMs = limits.idleMs ?? SESSION_IDLE_MS;
  const sweepMs = limits.sweepMs ?? SWEEP_INTERVAL_MS;
  const sessions = new Map<string, Session>();
  let pendingOpens = 0;
  const pendingByOwner = new Map<string, number>();
  /** Holds one slot, globally and for the owner, from the check until the session is registered (or the open fails). Releasing twice is harmless. */
  const reserveOpen = (owner: string): (() => void) => {
    pendingOpens++;
    pendingByOwner.set(owner, (pendingByOwner.get(owner) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      pendingOpens--;
      const left = (pendingByOwner.get(owner) ?? 1) - 1;
      if (left > 0) pendingByOwner.set(owner, left); else pendingByOwner.delete(owner);
    };
  };
  const rate = new WindowCounter(limits.rateLimitPerMin ?? DEFAULT_RATE_LIMIT_PER_MIN);
  const failedPerSource = limits.authFailPerMin ?? DEFAULT_AUTH_FAIL_PER_MIN;
  const failedAuth = new WindowCounter(failedPerSource);
  // Fly does not document whether it overwrites a client-supplied Fly-Client-IP, so the per-source
  // key may be forged. This global budget backstops that: rotating fake addresses still runs out.
  const failedAuthAll = new WindowCounter(failedPerSource * GLOBAL_FAIL_FACTOR);
  const sourceOf = (req: IncomingMessage): string => {
    const hint = String(req.headers["fly-client-ip"] ?? "");
    return /^[0-9a-f:.]{3,45}$/i.test(hint) ? hint : "unknown";
  };
  const tooMany = (res: ServerResponse, seconds: number): void => {
    res.setHeader("retry-after", String(Math.max(1, seconds)));
    send(res, 429, "too many requests");
  };
  let authFailures = 0;
  let lastAuthReport = 0;

  // Throttled so a probe cannot flood the logs. Never logs the attempted token. The client address
  // is Fly's Fly-Client-IP header; whether a client can spoof it is not documented, so treat it as
  // a hint, not proof.
  const noteAuthFailure = (req: IncomingMessage, area = "/mcp"): void => {
    authFailures++;
    const now = Date.now();
    if (now - lastAuthReport < AUTH_LOG_WINDOW_MS) return;
    const hint = String(req.headers["fly-client-ip"] ?? "");
    const from = /^[0-9a-f:.]{3,45}$/i.test(hint) ? ` from ${hint}` : "";
    console.error(`MCP auth failed${from} on ${req.method} ${area} (${authFailures} since last report)`);
    authFailures = 0;
    lastAuthReport = now;
  };

  // Signed report download links. The signature is the credential: no bearer token, valid for minutes,
  // bound to one file. Wrong signatures are throttled with the same counters as wrong tokens.
  const serveDownload = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "method not allowed");
    const found = resolveDownload(req);
    if (found.status === 200) return sendDownload(req, res, found.file);
    if (found.status === 404) return send(res, 404, "not found");
    const wait = Math.max(failedAuth.hit(sourceOf(req)), failedAuthAll.hit("all"));
    return wait ? tooMany(res, wait) : send(res, 403, "invalid or expired link");
  };

  const isAdmin = (header: string | undefined): boolean => {
    const given = /^Bearer (.+)$/.exec(header ?? "")?.[1];
    return Boolean(adminToken && given && authenticate(header, [{ name: "admin", token: adminToken }]));
  };

  // Account management. Tokens are shown once, when created; only hashes are kept.
  const serveAdmin = async (req: IncomingMessage, res: ServerResponse, path: string): Promise<void> => {
    if (!accounts || !adminToken) return send(res, 404, "not found");
    if (!isAdmin(req.headers.authorization)) {
      noteAuthFailure(req, "/admin");
      const wait = Math.max(failedAuth.hit(sourceOf(req)), failedAuthAll.hit("all"));
      return wait ? tooMany(res, wait) : send(res, 401, "unauthorized");
    }
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    if (path === "/admin/settings") {
      if (req.method !== "GET") return send(res, 405, "method not allowed");
      // `settings` is what the environment sets (null = not set); `effective` is what is in force, defaults included.
      const effective = {
        ...(limits.describe?.() ?? {}),
        limits: { ratePerMinute: rate.limit, authFailPerMinute: failedPerSource, maxSessions, maxSessionsPerToken: MAX_SESSIONS_PER_OWNER, idleMinutes: Math.round(idleMs / 60_000), maxBodyMiB: MAX_BODY_BYTES / 1024 / 1024 },
        live: { openSessions: sessions.size, people: accounts?.list().length ?? 0 },
        credentials: limits.credentials ? { saved: limits.credentials.names(), unreadable: limits.credentials.unreadable, pendingRestart: limits.credentials.pendingRestart } : null,
      };
      return json(200, { settings: liveSettings(), effective });
    }
    if (path === "/admin/credentials") {
      const store = limits.credentials;
      if (!store) return send(res, 404, "not found");
      // Write-only: only names are ever returned, never a value.
      if (req.method === "GET") return json(200, { set: store.names(), unreadable: store.unreadable, pendingRestart: store.pendingRestart });
      if (req.method !== "PUT") return send(res, 405, "method not allowed");
      const body = await readJson(req) as { set?: unknown; unset?: unknown; replaceUnreadable?: unknown } | undefined;
      try {
        const candidate = body?.set && typeof body.set === "object" ? Object.fromEntries(Object.entries(body.set).filter(([, v]) => typeof v === "string")) as Record<string, string> : {};
        if (limits.verifyCredentials && Object.keys(candidate).length) {
          const checked = await limits.verifyCredentials(candidate);
          if (checked.error) return json(400, { error: checked.error });
        }
        const names = store.update(body?.set, body?.unset, body?.replaceUnreadable === true);
        const changed = [...Object.keys(body?.set && typeof body.set === "object" ? body.set : {}).map(n => `+${n}`), ...(Array.isArray(body?.unset) ? body.unset.map(n => `-${String(n)}`) : [])];
        console.error(`[admin] credentials changed (names only): ${changed.join(" ") || "nothing"}`);
        return json(200, { set: names, pendingRestart: true });
      } catch (err) {
        if (err instanceof UnreadableStoreError) return json(409, { error: err.message, unreadable: true });
        return json(400, { error: err instanceof Error ? err.message : String(err) });
      }
    }
    let name: string;
    try {
      name = decodeURIComponent(path.slice("/admin/accounts".length).replace(/^\//, ""));
    } catch {
      return send(res, 400, "bad request");
    }
    if (name === "" && req.method === "GET") return json(200, { accounts: accounts.list() });
    if (name === "" && req.method === "POST") {
      const body = await readJson(req) as { name?: unknown } | undefined;
      try {
        if (typeof body?.name !== "string") throw new Error("name must be a string.");
        const token = accounts.create(body.name);
        console.error(`[admin] account "${body.name}" created`);
        return json(201, { name: body.name, token });
      } catch (err) {
        return json(400, { error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (name === "export" && req.method === "GET") {
      console.error("[admin] accounts exported");
      return json(200, accounts.exportBundle(adminToken));
    }
    if (name === "import" && req.method === "POST") {
      try {
        const result = accounts.importBundle(await readJson(req), adminToken);
        console.error(`[admin] accounts imported: ${result.added.length} added, ${result.skipped.length} already present`);
        return json(200, result);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        console.error("[admin] accounts import refused");
        return json(400, { error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (name.endsWith("/reset") && req.method === "POST") {
      const who = name.slice(0, -"/reset".length);
      const token = accounts.rotate(who);
      if (token === undefined) return json(404, { error: `No account "${who}".` });
      // The old token must stop working now, so end its live sessions as a revoke does.
      for (const session of [...sessions.values()]) if (session.owner === who) void session.transport.close();
      console.error(`[admin] account "${who}" token reset`);
      return json(200, { name: who, token });
    }
    if (name !== "" && req.method === "DELETE") {
      if (!accounts.revoke(name)) return json(404, { error: `No account "${name}".` });
      // Revoking must end live sessions too, or the token would keep working until it idles out.
      for (const session of [...sessions.values()]) if (session.owner === name) void session.transport.close();
      console.error(`[admin] account "${name}" revoked`);
      return json(200, { revoked: name });
    }
    return send(res, 405, "method not allowed");
  };

  // Who is connecting, for the log only. The address is Fly's hint (see sourceOf); the User-Agent is
  // client-supplied, so it is cut to printable ASCII and a short length before it reaches the log.
  const describeClient = (req: IncomingMessage): string => {
    const agent = String(req.headers["user-agent"] ?? "").replace(/[^\x20-\x7e]/g, "?").slice(0, MAX_LOGGED_AGENT);
    return `from ${sourceOf(req)}${agent ? ` (${agent})` : ""}`;
  };

  const openSession = async (owner: string, client: string, release: () => void): Promise<StreamableHTTPServerTransport> => {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: id => {
        sessions.set(id, { owner, transport, lastSeen: Date.now(), inflight: 0 });
        release(); // the reservation becomes the registered session, counted once
        console.error(`MCP session opened by "${owner}" ${client} (${sessions.size} active)`);
      },
    });
    transport.onclose = () => {
      if (transport.sessionId && sessions.delete(transport.sessionId)) {
        console.error(`MCP session closed for "${owner}" (${sessions.size} active)`);
      }
    };
    await makeServer().connect(transport);
    return transport;
  };

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = (req.url ?? "").split("?")[0];
    if (path === "/healthz") return send(res, 200, "ok");
    if (path.startsWith("/dl/")) return serveDownload(req, res);
    if (path === "/admin/accounts" || path.startsWith("/admin/accounts/") || path === "/admin/settings" || path === "/admin/credentials") return serveAdmin(req, res, path);
    if (path !== "/mcp") return send(res, 404, "not found");
    // A valid token is never throttled by failures, so a forged address or a flood of bad guesses
    // cannot lock a real person out. Only wrong attempts are counted and answered with 429.
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const caller = authenticate(req.headers.authorization, tokens) ?? (bearer ? accounts?.authenticate(bearer) : undefined);
    if (!caller) {
      noteAuthFailure(req);
      const wait = Math.max(failedAuth.hit(sourceOf(req)), failedAuthAll.hit("all"));
      return wait ? tooMany(res, wait) : send(res, 401, "unauthorized");
    }
    const overRate = rate.hit(caller);
    if (overRate) return tooMany(res, overRate);

    const sessionId = req.headers["mcp-session-id"];
    if (typeof sessionId === "string") {
      const session = sessions.get(sessionId);
      if (!session) return send(res, 404, "unknown or expired session; send initialize again");
      if (session.owner !== caller) return send(res, 403, "session belongs to another token");
      session.lastSeen = Date.now();
      session.inflight++;
      res.on("close", () => { session.inflight--; session.lastSeen = Date.now(); });
      const body = req.method === "POST" ? await readJson(req) : undefined;
      return session.transport.handleRequest(withCaller(req, caller), res, body);
    }

    const body = req.method === "POST" ? await readJson(req) : undefined;
    if (!isInitialize(body)) return send(res, 400, "no session; send initialize first");
    // Count sessions still being opened too, or concurrent initializes would all pass the limit.
    if (sessions.size + pendingOpens >= maxSessions) return send(res, 503, "too many active sessions; try again later");
    // Opens still in flight count against their owner too, or one token could start many at once and pass the check together.
    let ownSessions = pendingByOwner.get(caller) ?? 0;
    for (const s of sessions.values()) if (s.owner === caller) ownSessions++;
    if (ownSessions >= MAX_SESSIONS_PER_OWNER) return send(res, 429, "too many open sessions for this token; close one or wait for it to expire");
    const release = reserveOpen(caller); // no await between the checks above and this line
    let transport: StreamableHTTPServerTransport | undefined;
    try {
      transport = await openSession(caller, describeClient(req), release);
      await transport.handleRequest(withCaller(req, caller), res, body);
    } catch (err) {
      if (transport && !transport.sessionId) void transport.close(); // never registered: do not leak it
      throw err;
    } finally {
      release();
    }
  };

  const http = createServer((req, res) => {
    // Set before anything else so SDK-written responses carry it too. Fly terminates TLS and redirects
    // plain HTTP, so every response a client sees here arrived over HTTPS.
    res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
    res.setHeader("x-content-type-options", "nosniff");
    handler(req, res).catch(err => {
      if (err instanceof HttpError) {
        if (!res.headersSent) send(res, err.status, err.message);
        return;
      }
      console.error(`HTTP error: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent) send(res, 500, "internal error");
    });
  });

  const sweeper = setInterval(() => {
    const cutoff = Date.now() - idleMs;
    for (const session of [...sessions.values()]) {
      if (session.inflight === 0 && session.lastSeen < cutoff) void session.transport.close();
    }
  }, sweepMs);
  sweeper.unref();
  http.on("close", () => clearInterval(sweeper));

  http.listen(port, "0.0.0.0");
  return http;
}
