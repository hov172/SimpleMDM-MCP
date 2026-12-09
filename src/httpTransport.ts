import { createServer, type IncomingMessage, type ServerResponse, type Server as HttpServer } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const MIN_TOKEN_LENGTH = 32;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** Constant-time check of an `Authorization: Bearer <token>` header. */
export function isAuthorized(header: string | undefined, token: string): boolean {
  const match = /^Bearer (.+)$/.exec(header ?? "");
  if (!match) return false;
  const given = Buffer.from(match[1]);
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

function send(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/plain" }).end(body);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body too large");
    chunks.push(chunk as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

/**
 * Serve the MCP server over Streamable HTTP, bearer-token protected.
 * ponytail: one active MCP session at a time (the server is a singleton);
 * a new `initialize` replaces the old session. Per-session servers if
 * several clients must connect concurrently.
 */
export function startHttpServer(server: Server, token: string, port: number): HttpServer {
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`MCP_HTTP_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters.`);
  }
  let transport: StreamableHTTPServerTransport | undefined;

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const path = (req.url ?? "").split("?")[0];
    if (path === "/healthz") return send(res, 200, "ok");
    if (path !== "/mcp") return send(res, 404, "not found");
    if (!isAuthorized(req.headers.authorization, token)) return send(res, 401, "unauthorized");

    const body = req.method === "POST" ? await readJson(req) : undefined;
    const isInit = typeof body === "object" && body !== null && (body as { method?: string }).method === "initialize";
    if (isInit) {
      await transport?.close().catch(() => undefined);
      transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
      await server.connect(transport);
    }
    if (!transport) return send(res, 400, "no active session; send initialize first");
    await transport.handleRequest(req, res, body);
  };

  const http = createServer((req, res) => {
    handler(req, res).catch(err => {
      console.error(`HTTP error: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent) send(res, 500, "internal error");
    });
  });
  http.listen(port, "0.0.0.0");
  return http;
}
