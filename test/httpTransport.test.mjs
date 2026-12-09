import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SIMPLEMDM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "dummy-key";

const { authenticate, parseTokens, startHttpServer } = await import("../dist/httpTransport.js");
const { createServer } = await import("../dist/index.js");

const ALICE = "a".repeat(40);
const BOB = "b".repeat(40);
const TOKENS = parseTokens(undefined, `alice:${ALICE},bob:${BOB}`);

test("parseTokens combines the shared token and named tokens", () => {
  const entries = parseTokens("s".repeat(32), `alice:${ALICE}`);
  assert.deepEqual(entries.map(e => e.name), ["default", "alice"]);
});

test("parseTokens rejects missing, short, malformed, and duplicate tokens", () => {
  assert.throws(() => parseTokens(undefined, undefined), /Set MCP_HTTP_TOKEN/);
  assert.throws(() => parseTokens("short", undefined), /at least 32/);
  assert.throws(() => parseTokens(undefined, ALICE), /name:token/);
  assert.throws(() => parseTokens(undefined, `bad name:${ALICE}`), /Invalid token name/);
  assert.throws(() => parseTokens(undefined, `a:${ALICE},a:${BOB}`), /Duplicate/);
});

test("authenticate returns the owner's name only for an exact bearer token", () => {
  assert.equal(authenticate(`Bearer ${ALICE}`, TOKENS), "alice");
  assert.equal(authenticate(`Bearer ${BOB}`, TOKENS), "bob");
  assert.equal(authenticate(`Bearer ${ALICE}x`, TOKENS), undefined);
  assert.equal(authenticate(ALICE, TOKENS), undefined);
  assert.equal(authenticate(undefined, TOKENS), undefined);
});

const INIT = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } };
const LIST = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };

async function rpc(base, token, body, sessionId) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const res = await fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await res.text();
  const data = text.split("\n").find(l => l.startsWith("data:"));
  return { status: res.status, sessionId: res.headers.get("mcp-session-id"), json: data ? JSON.parse(data.slice(5)) : undefined };
}

test("several clients hold independent sessions at the same time", async () => {
  const http = startHttpServer(createServer, TOKENS, 0);
  await new Promise(r => http.once("listening", r));
  const base = `http://127.0.0.1:${http.address().port}`;
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal((await rpc(base, undefined, INIT)).status, 401);
    assert.equal((await rpc(base, ALICE, LIST)).status, 400);

    const a = await rpc(base, ALICE, INIT);
    const b = await rpc(base, BOB, INIT);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.notEqual(a.sessionId, b.sessionId);

    // Bob connecting did not kick Alice off: both sessions still list tools.
    const listA = await rpc(base, ALICE, LIST, a.sessionId);
    const listB = await rpc(base, BOB, LIST, b.sessionId);
    assert.ok(listA.json.result.tools.length > 0);
    assert.equal(listB.json.result.tools.length, listA.json.result.tools.length);

    // A token cannot use another token's session; unknown sessions are rejected.
    assert.equal((await rpc(base, BOB, LIST, a.sessionId)).status, 403);
    assert.equal((await rpc(base, ALICE, LIST, "no-such-session")).status, 404);
  } finally {
    http.closeAllConnections();
    http.close();
  }
});

async function withServer(limits, fn) {
  const http = startHttpServer(createServer, TOKENS, 0, limits);
  await new Promise(r => http.once("listening", r));
  try {
    await fn(`http://127.0.0.1:${http.address().port}`);
  } finally {
    http.closeAllConnections();
    http.close();
  }
}

test("session cap: extra clients get 503 until a slot frees", async () => {
  await withServer({ maxSessions: 1 }, async base => {
    assert.equal((await rpc(base, ALICE, INIT)).status, 200);
    assert.equal((await rpc(base, BOB, INIT)).status, 503);
  });
});

test("idle sessions expire and then answer 404", async () => {
  await withServer({ idleMs: 30, sweepMs: 15 }, async base => {
    const a = await rpc(base, ALICE, INIT);
    assert.equal((await rpc(base, ALICE, LIST, a.sessionId)).status, 200);
    await new Promise(r => setTimeout(r, 200));
    assert.equal((await rpc(base, ALICE, LIST, a.sessionId)).status, 404);
  });
});

test("remote callers cannot request show_secrets, and tool calls are logged by token name", async () => {
  const logged = [];
  const original = console.error;
  console.error = (...args) => { logged.push(args.join(" ")); };
  try {
    await withServer({}, async base => {
      const a = await rpc(base, ALICE, INIT);
      const call = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_device", arguments: { device_id: "1", show_secrets: true } } };
      const res = await rpc(base, ALICE, call, a.sessionId);
      assert.equal(res.json.result.isError, true);
      assert.match(res.json.result.content[0].text, /show_secrets is disabled/);
    });
  } finally {
    console.error = original;
  }
  assert.ok(logged.some(l => l.includes('tool call: get_device by "alice"')), logged.join("\n"));
});
