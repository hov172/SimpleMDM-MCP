#!/usr/bin/env node
// Local admin UI for the Fly.io deployment (Option A). Runs on YOUR computer only.
//
//   FLY_APP=<app> node scripts/admin-ui.mjs [--no-open]
//
// Serves a small page on 127.0.0.1 (random port) and prints a URL containing a per-launch key.
// It manages per-person MCP tokens through the same registry file as scripts/fly-users.sh
// (reports/fly-users.txt) and applies them to Fly with `fly secrets import` over stdin.
// It never touches the SimpleMDM API key. Exits after 30 minutes idle.
//
// Optional: FLY_BIN, FLY_USERS_FILE, ADMIN_UI_PORT, ADMIN_UI_IDLE_MINUTES.
import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const APP_PATTERN = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const MAX_BODY_BYTES = 4096;
const LOG_LINES = 200;
const DEFAULT_IDLE_MS = 30 * 60 * 1000;
const STATIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "admin-ui");
const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
};
const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

function runFly(flyBin, args, input) {
  return new Promise(done => {
    const child = execFile(flyBin, args, { maxBuffer: 4 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) =>
      done({ ok: !error, out: String(stdout), err: String(stderr) }),
    );
    if (input !== undefined) child.stdin.end(input);
  });
}

function readRegistry(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(line => line.includes(":"))
    .map(line => {
      const at = line.indexOf(":");
      return { name: line.slice(0, at), token: line.slice(at + 1) };
    });
}

function writeRegistry(path, entries) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, entries.map(e => `${e.name}:${e.token}\n`).join(""), { mode: 0o600 });
  chmodSync(path, 0o600);
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        if (size - chunk.length <= MAX_BODY_BYTES) reject(Object.assign(new Error("body too large"), { status: 413 }));
        return; // discard the rest; the 413 response closes the connection
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(Object.assign(new Error("invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

export function createAdminServer({ app, flyBin = "fly", registry, key, idleMs = DEFAULT_IDLE_MS, onIdle = () => {} }) {
  let queue = Promise.resolve();
  const serialized = task => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };
  let idleTimer;
  const touch = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => onIdle(), idleMs);
    idleTimer.unref();
  };

  const connect = entry => {
    const url = `https://${app}.fly.dev/mcp`;
    return { name: entry.name, token: entry.token, url, command: `claude mcp add --scope user --transport http simplemdm-fly ${url} --header "Authorization: Bearer ${entry.token}"` };
  };

  const apply = async entries => {
    const result = entries.length
      ? await runFly(flyBin, ["secrets", "import", "-a", app], `MCP_HTTP_TOKENS="${entries.map(e => `${e.name}:${e.token}`).join(",")}"\n`)
      : await runFly(flyBin, ["secrets", "unset", "-a", app, "MCP_HTTP_TOKENS"]);
    return result.ok;
  };

  const addUser = name =>
    serialized(async () => {
      if (typeof name !== "string" || !NAME_PATTERN.test(name)) return { status: 400, body: { error: "Name must be letters, digits, - or _ (max 32)." } };
      const before = readRegistry(registry);
      if (before.some(e => e.name === name)) return { status: 409, body: { error: `"${name}" already exists.` } };
      const entry = { name, token: randomBytes(32).toString("hex") };
      const after = [...before, entry];
      writeRegistry(registry, after);
      if (!(await apply(after))) {
        writeRegistry(registry, before);
        return { status: 502, body: { error: "Fly rejected the update; nothing was changed." } };
      }
      return { status: 201, body: connect(entry) };
    });

  const removeUser = name =>
    serialized(async () => {
      if (!NAME_PATTERN.test(name)) return { status: 400, body: { error: "Invalid name." } };
      const before = readRegistry(registry);
      if (!before.some(e => e.name === name)) return { status: 404, body: { error: `No such user "${name}".` } };
      const after = before.filter(e => e.name !== name);
      writeRegistry(registry, after);
      if (!(await apply(after))) {
        writeRegistry(registry, before);
        return { status: 502, body: { error: "Fly rejected the update; nothing was changed." } };
      }
      return { status: 200, body: { removed: name } };
    });

  async function api(req, url) {
    const path = url.pathname;
    if (req.method === "GET" && path === "/api/status") return { status: 200, body: { app, users: readRegistry(registry).map(e => e.name) } };
    if (req.method === "GET" && path === "/api/users") return { status: 200, body: { users: readRegistry(registry).map(e => e.name) } };
    if (req.method === "GET" && path === "/api/logs") {
      const result = await runFly(flyBin, ["logs", "-a", app, "--no-tail"]);
      if (!result.ok) return { status: 502, body: { error: "Could not read logs from Fly." } };
      return { status: 200, body: { lines: result.out.split("\n").filter(Boolean).slice(-LOG_LINES) } };
    }
    if (req.method === "POST" && path === "/api/users") return addUser((await readBody(req)).name);
    const match = /^\/api\/users\/([^/]+)$/.exec(path);
    if (match) {
      const name = decodeURIComponent(match[1]);
      if (req.method === "GET") {
        const entry = NAME_PATTERN.test(name) ? readRegistry(registry).find(e => e.name === name) : undefined;
        return entry ? { status: 200, body: connect(entry) } : { status: 404, body: { error: `No such user "${name}".` } };
      }
      if (req.method === "DELETE") return removeUser(name);
    }
    return { status: 404, body: { error: "Not found." } };
  }

  const server = createServer(async (req, res) => {
    touch();
    const send = (status, body, type = "application/json; charset=utf-8") => {
      res.writeHead(status, { ...SECURITY_HEADERS, "content-type": type, ...(status === 413 ? { connection: "close" } : {}) });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    try {
      const port = server.address().port;
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!hosts.includes(req.headers.host ?? "")) return send(403, { error: "Forbidden host." });
      const url = new URL(req.url ?? "/", `http://${hosts[0]}`);

      if (req.method === "GET" && STATIC_FILES[url.pathname]) {
        const [file, type] = STATIC_FILES[url.pathname];
        return send(200, readFileSync(join(STATIC_DIR, file), "utf8"), type);
      }
      if (!url.pathname.startsWith("/api/")) return send(404, { error: "Not found." });
      if (!safeEqual(req.headers["x-admin-key"] ?? "", key)) return send(401, { error: "Missing or wrong admin key. Use the URL printed in the terminal." });
      if (req.method !== "GET") {
        const origin = req.headers.origin;
        if (origin && !hosts.some(h => origin === `http://${h}`)) return send(403, { error: "Cross-origin request refused." });
        if (req.method === "POST" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) return send(415, { error: "Content-Type must be application/json." });
      }
      const result = await api(req, url);
      return send(result.status, result.body);
    } catch (error) {
      const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 500;
      return send(status, { error: status === 500 ? "Internal error." : error.message });
    }
  });

  return {
    server,
    listen: port =>
      new Promise((ok, fail) => {
        server.once("error", fail);
        server.listen(port, "127.0.0.1", () => {
          touch();
          ok({ port: server.address().port });
        });
      }),
    close: () =>
      new Promise(done => {
        clearTimeout(idleTimer);
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

async function main() {
  const app = process.env.FLY_APP ?? "";
  if (!APP_PATTERN.test(app)) {
    console.error("Set FLY_APP to your Fly app name (3-30 chars: lowercase letters, digits, dashes).");
    process.exit(1);
  }
  const flyBin = process.env.FLY_BIN ?? "fly";
  if (!(await runFly(flyBin, ["auth", "whoami"])).ok) {
    console.error("Not logged in to Fly. Run: fly auth login");
    process.exit(1);
  }
  const key = randomBytes(24).toString("hex");
  const idleMs = Number(process.env.ADMIN_UI_IDLE_MINUTES ?? 30) * 60 * 1000;
  const admin = createAdminServer({
    app,
    flyBin,
    registry: resolve(process.env.FLY_USERS_FILE ?? join("reports", "fly-users.txt")),
    key,
    idleMs,
    onIdle: async () => {
      console.log("Idle timeout reached; admin UI stopped.");
      await admin.close();
      process.exit(0);
    },
  });
  const { port } = await admin.listen(Number(process.env.ADMIN_UI_PORT ?? 0));
  const url = `http://127.0.0.1:${port}/#k=${key}`;
  console.log(`Admin UI for ${app}: ${url}`);
  console.log("Local only. Anyone with this URL can manage tokens, so do not share it. Ctrl-C to stop.");
  if (!process.argv.includes("--no-open")) execFile(process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open", [url], () => {});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
