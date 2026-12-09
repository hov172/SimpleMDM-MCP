// Tests for scripts/admin-ui.mjs (Option A: local admin UI). Uses a fake `fly` and real HTTP
// requests against the server on 127.0.0.1; nothing touches Fly or the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createAdminServer } from "../scripts/admin-ui.mjs";

const KEY = "k".repeat(48);
const FAKE_FLY = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls.log"
if [ "$1 $2" = "secrets import" ]; then
  [ -n "$FAKE_FAIL" ] && { echo "boom" >&2; exit 1; }
  cat >> "$FAKE_DIR/secrets.in"; exit 0
fi
if [ "$1" = "logs" ]; then printf 'line one\\nline two\\n'; exit 0; fi
exit 0
`;

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "adminui-"));
  const fly = join(dir, "fakefly");
  writeFileSync(fly, FAKE_FLY);
  chmodSync(fly, 0o755);
  process.env.FAKE_DIR = dir;
  delete process.env.FAKE_FAIL;
  return { dir, fly, registry: join(dir, "reports", "fly-users.txt"), calls: () => (existsSync(join(dir, "calls.log")) ? readFileSync(join(dir, "calls.log"), "utf8") : ""), secrets: () => (existsSync(join(dir, "secrets.in")) ? readFileSync(join(dir, "secrets.in"), "utf8") : "") };
}

async function start(opts = {}) {
  const sb = sandbox();
  const admin = createAdminServer({ app: "test-app", flyBin: sb.fly, registry: sb.registry, key: KEY, ...opts });
  const { port } = await admin.listen(0);
  const call = (method, path, { headers = {}, body, key = KEY, host = `127.0.0.1:${port}`, json = true } = {}) =>
    new Promise((res, rej) => {
      const h = { host, ...headers };
      if (key) h["x-admin-key"] = key;
      let payload;
      if (body !== undefined) { payload = JSON.stringify(body); if (json) h["content-type"] = "application/json"; }
      const r = request({ host: "127.0.0.1", port, path, method, headers: h }, resp => {
        let text = "";
        resp.on("data", d => (text += d));
        resp.on("end", () => res({ status: resp.statusCode, headers: resp.headers, text, json: () => JSON.parse(text) }));
      });
      r.on("error", rej);
      if (payload) r.write(payload);
      r.end();
    });
  return { sb, admin, port, call };
}

test("binds to loopback only", async () => {
  const { admin } = await start();
  try { assert.equal(admin.server.address().address, "127.0.0.1"); } finally { await admin.close(); }
});

test("serves the page with strict security headers and no key needed", async () => {
  const { admin, call } = await start();
  try {
    const page = await call("GET", "/", { key: "" });
    assert.equal(page.status, 200);
    assert.match(page.headers["content-security-policy"], /default-src 'self'/);
    assert.match(page.headers["content-security-policy"], /frame-ancestors 'none'/);
    assert.equal(page.headers["x-content-type-options"], "nosniff");
    assert.equal(page.headers["referrer-policy"], "no-referrer");
    assert.equal((await call("GET", "/app.js", { key: "" })).status, 200);
    assert.equal((await call("GET", "/nope", { key: "" })).status, 404);
  } finally { await admin.close(); }
});

test("rejects a foreign Host header (DNS rebinding)", async () => {
  const { admin, call } = await start();
  try {
    assert.equal((await call("GET", "/api/status", { host: "evil.example.com" })).status, 403);
    assert.equal((await call("GET", "/", { host: "evil.example.com", key: "" })).status, 403);
  } finally { await admin.close(); }
});

test("API requires the per-launch key", async () => {
  const { admin, call } = await start();
  try {
    assert.equal((await call("GET", "/api/status", { key: "" })).status, 401);
    assert.equal((await call("GET", "/api/status", { key: "wrong" })).status, 401);
    assert.equal((await call("GET", "/api/status")).status, 200);
  } finally { await admin.close(); }
});

test("state-changing requests need JSON content type and a same-origin Origin", async () => {
  const { admin, call, port } = await start();
  try {
    assert.equal((await call("POST", "/api/users", { body: { name: "alice" }, json: false })).status, 415);
    assert.equal((await call("POST", "/api/users", { body: { name: "alice" }, headers: { origin: "https://evil.example.com" } })).status, 403);
    const ok = await call("POST", "/api/users", { body: { name: "alice" }, headers: { origin: `http://127.0.0.1:${port}` } });
    assert.equal(ok.status, 201);
  } finally { await admin.close(); }
});

test("add creates a token, applies it via stdin, and never exposes it on argv", async () => {
  const { admin, call, sb } = await start();
  try {
    const res = await call("POST", "/api/users", { body: { name: "alice" } });
    assert.equal(res.status, 201);
    const body = res.json();
    assert.match(body.token, /^[0-9a-f]{64}$/);
    assert.equal(body.url, "https://test-app.fly.dev/mcp");
    assert.match(body.command, /claude mcp add/);
    assert.match(sb.secrets(), new RegExp(`MCP_HTTP_TOKENS="alice:${body.token}"`));
    assert.ok(!sb.calls().includes(body.token), "token is not on any command line");
    assert.match(sb.calls(), /secrets import -a test-app/);
    if (process.platform !== "win32") assert.equal(statSync(sb.registry).mode & 0o777, 0o600);
  } finally { await admin.close(); }
});

test("rejects bad names and duplicates", async () => {
  const { admin, call } = await start();
  try {
    assert.equal((await call("POST", "/api/users", { body: { name: "bad name" } })).status, 400);
    assert.equal((await call("POST", "/api/users", { body: { name: "x".repeat(33) } })).status, 400);
    assert.equal((await call("POST", "/api/users", { body: {} })).status, 400);
    assert.equal((await call("POST", "/api/users", { body: { name: "alice" } })).status, 201);
    assert.equal((await call("POST", "/api/users", { body: { name: "alice" } })).status, 409);
  } finally { await admin.close(); }
});

test("list shows names only; show returns the token on request", async () => {
  const { admin, call } = await start();
  try {
    const added = (await call("POST", "/api/users", { body: { name: "alice" } })).json();
    const list = await call("GET", "/api/users");
    assert.deepEqual(list.json().users, ["alice"]);
    assert.ok(!list.text.includes(added.token), "list never contains tokens");
    assert.equal((await call("GET", "/api/users/alice")).json().token, added.token);
    assert.equal((await call("GET", "/api/users/nobody")).status, 404);
  } finally { await admin.close(); }
});

test("remove revokes, and removing the last user unsets the secret", async () => {
  const { admin, call, sb } = await start();
  try {
    await call("POST", "/api/users", { body: { name: "alice" } });
    await call("POST", "/api/users", { body: { name: "bob" } });
    assert.equal((await call("DELETE", "/api/users/alice")).status, 200);
    assert.deepEqual((await call("GET", "/api/users")).json().users, ["bob"]);
    assert.equal((await call("DELETE", "/api/users/alice")).status, 404);
    assert.equal((await call("DELETE", "/api/users/bob")).status, 200);
    assert.match(sb.calls(), /secrets unset -a test-app MCP_HTTP_TOKENS/);
  } finally { await admin.close(); }
});

test("a failed apply rolls the registry back and reports an error", async () => {
  const { admin, call, sb } = await start();
  try {
    await call("POST", "/api/users", { body: { name: "alice" } });
    process.env.FAKE_FAIL = "1";
    const res = await call("POST", "/api/users", { body: { name: "bob" } });
    assert.equal(res.status, 502);
    assert.deepEqual((await call("GET", "/api/users")).json().users, ["alice"]);
    assert.ok(!readFileSync(sb.registry, "utf8").includes("bob"));
  } finally { await admin.close(); }
});

test("interoperates with fly-users.sh: reads an existing registry", async () => {
  const sb = sandbox();
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(sb.dir, "reports"), { recursive: true });
  writeFileSync(sb.registry, `carol:${"a".repeat(64)}\n`);
  const admin = createAdminServer({ app: "test-app", flyBin: sb.fly, registry: sb.registry, key: KEY });
  const { port } = await admin.listen(0);
  try {
    const res = await new Promise(r => request({ host: "127.0.0.1", port, path: "/api/users", headers: { host: `127.0.0.1:${port}`, "x-admin-key": KEY } }, resp => { let t = ""; resp.on("data", d => (t += d)); resp.on("end", () => r(JSON.parse(t))); }).end());
    assert.deepEqual(res.users, ["carol"]);
  } finally { await admin.close(); }
});

test("logs endpoint returns recent lines from fly", async () => {
  const { admin, call, sb } = await start();
  try {
    const res = await call("GET", "/api/logs");
    assert.deepEqual(res.json().lines, ["line one", "line two"]);
    assert.match(sb.calls(), /logs -a test-app --no-tail/);
  } finally { await admin.close(); }
});

test("shuts down after the idle timeout", async () => {
  let idled = false;
  const { admin } = await start({ idleMs: 60, onIdle: () => { idled = true; } });
  await new Promise(r => setTimeout(r, 200));
  assert.ok(idled, "onIdle fired");
  await admin.close();
});

test("rejects oversized request bodies", async () => {
  const { admin, call } = await start();
  try {
    const res = await call("POST", "/api/users", { body: { name: "a", pad: "x".repeat(10_000) } });
    assert.equal(res.status, 413);
  } finally { await admin.close(); }
});

test("page script never uses innerHTML or inline handlers (XSS hygiene)", () => {
  const dir = resolve(import.meta.dirname, "../scripts/admin-ui");
  const js = readFileSync(join(dir, "app.js"), "utf8");
  const html = readFileSync(join(dir, "index.html"), "utf8");
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(js));
  assert.ok(!/\son[a-z]+=|<script(?![^>]*\ssrc=)/i.test(html), "no inline handlers or inline scripts");
});
