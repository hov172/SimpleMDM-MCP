import { resolveDownload, sendDownload } from "./reportFiles.js";
import { createServer, type IncomingMessage, type ServerResponse, type Server as HttpServer } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

const MIN_TOKEN_LENGTH = 32;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_SESSIONS = 25;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const DEFAULT_NAME = "default";
const AUTH_LOG_WINDOW_MS = 10_000;
const RATE_WINDOW_MS = 60_000;
const GLOBAL_FAIL_FACTOR = 10;
const MAX_TRACKED_KEYS = 5_000;
export const DEFAULT_RATE_LIMIT_PER_MIN = 120;
export const DEFAULT_AUTH_FAIL_PER_MIN = 10;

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
export function parseTokens(single: string | undefined, multi: string | undefined): TokenEntry[] {
  const entries: TokenEntry[] = [];
  if (single) entries.push({ name: DEFAULT_NAME, token: single });
  for (const raw of (multi ?? "").split(",").map(s => s.trim()).filter(Boolean)) {
    const cut = raw.indexOf(":");
    if (cut < 0) throw new Error("MCP_HTTP_TOKENS entries must look like name:token.");
    entries.push({ name: raw.slice(0, cut), token: raw.slice(cut + 1) });
  }
  if (entries.length === 0) throw new Error("Set MCP_HTTP_TOKEN or MCP_HTTP_TOKENS to enable HTTP mode.");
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
  const given = Buffer.from(match[1]);
  let found: string | undefined;
  for (const { name, token } of entries) {
    const want = Buffer.from(token);
    if (given.length === want.length && timingSafeEqual(given, want)) found = name;
  }
  return found;
}

interface Session {
  readonly owner: string;
  readonly transport: StreamableHTTPServerTransport;
  lastSeen: number;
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
  readonly maxSessions?: number;
  readonly idleMs?: number;
  readonly sweepMs?: number;
  /** Requests per minute per token name; 0 turns it off. */
  readonly rateLimitPerMin?: number;
  /** Failed bearer attempts per minute per source address before it is blocked; 0 turns it off. */
  readonly authFailPerMin?: number;
}

/** Fixed-window counter with a bounded key set. Returns seconds to wait when over the limit, else 0. */
class WindowCounter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  constructor(private readonly limit: number) {}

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
  if (tokens.length === 0) throw new Error("At least one token is required.");
  const maxSessions = limits.maxSessions ?? MAX_SESSIONS;
  const idleMs = limits.idleMs ?? SESSION_IDLE_MS;
  const sweepMs = limits.sweepMs ?? SWEEP_INTERVAL_MS;
  const sessions = new Map<string, Session>();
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
  const noteAuthFailure = (req: IncomingMessage): void => {
    authFailures++;
    const now = Date.now();
    if (now - lastAuthReport < AUTH_LOG_WINDOW_MS) return;
    const hint = String(req.headers["fly-client-ip"] ?? "");
    const from = /^[0-9a-f:.]{3,45}$/i.test(hint) ? ` from ${hint}` : "";
    console.error(`MCP auth failed${from} on ${req.method} /mcp (${authFailures} since last report)`);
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

  const openSession = async (owner: string): Promise<StreamableHTTPServerTransport> => {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: id => {
        sessions.set(id, { owner, transport, lastSeen: Date.now() });
        console.error(`MCP session opened by "${owner}" (${sessions.size} active)`);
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
    if (path !== "/mcp") return send(res, 404, "not found");
    // A valid token is never throttled by failures, so a forged address or a flood of bad guesses
    // cannot lock a real person out. Only wrong attempts are counted and answered with 429.
    const caller = authenticate(req.headers.authorization, tokens);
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
      const body = req.method === "POST" ? await readJson(req) : undefined;
      return session.transport.handleRequest(withCaller(req, caller), res, body);
    }

    const body = req.method === "POST" ? await readJson(req) : undefined;
    if (!isInitialize(body)) return send(res, 400, "no session; send initialize first");
    if (sessions.size >= maxSessions) return send(res, 503, "too many active sessions; try again later");
    const transport = await openSession(caller);
    await transport.handleRequest(withCaller(req, caller), res, body);
  };

  const http = createServer((req, res) => {
    // Set before anything else so SDK-written responses carry it too. Fly terminates TLS and redirects
    // plain HTTP, so every response a client sees here arrived over HTTPS.
    res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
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
      if (session.lastSeen < cutoff) void session.transport.close();
    }
  }, sweepMs);
  sweeper.unref();
  http.on("close", () => clearInterval(sweeper));

  http.listen(port, "0.0.0.0");
  return http;
}
