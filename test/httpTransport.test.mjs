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

async function toolNames(base, token, sessionId) {
  const res = await rpc(base, token, LIST, sessionId);
  return res.json.result.tools.map(t => t.name);
}

test("remote callers are read-only by default: write tools are hidden and refused", async () => {
  delete process.env.MCP_HTTP_ALLOW_WRITES;
  await withServer({}, async base => {
    const a = await rpc(base, ALICE, INIT);
    const names = await toolNames(base, ALICE, a.sessionId);
    assert.ok(names.includes("get_fleet_summary"), "read tools stay");
    for (const write of ["wipe_device", "lock_device", "delete_device", "create_script_job"]) assert.ok(!names.includes(write), `${write} is hidden`);
    const call = { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "lock_device", arguments: { device_id: "1" } } };
    const res = await rpc(base, ALICE, call, a.sessionId);
    assert.equal(res.json.result.isError, true);
    assert.match(res.json.result.content[0].text, /read-only for remote callers/);
  });
});

test("MCP_HTTP_ALLOW_WRITES=true lets remote callers reach the normal write gate", async () => {
  process.env.MCP_HTTP_ALLOW_WRITES = "true";
  try {
    await withServer({}, async base => {
      const a = await rpc(base, ALICE, INIT);
      assert.ok((await toolNames(base, ALICE, a.sessionId)).includes("wipe_device"));
      const call = { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "lock_device", arguments: { device_id: "1" } } };
      const res = await rpc(base, ALICE, call, a.sessionId);
      assert.ok(!/read-only for remote callers/.test(res.json.result.content[0].text), "past the remote gate; SIMPLEMDM_ALLOW_WRITES still applies");
    });
  } finally { delete process.env.MCP_HTTP_ALLOW_WRITES; }
});

test("invalid JSON gets 400 and responses carry hardening headers", async () => {
  await withServer({}, async base => {
    const res = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${ALICE}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{not json" });
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("strict-transport-security"), /max-age=\d+/);
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  });
});

test("failed bearer attempts are logged (throttled) without the token", async () => {
  const logged = [];
  const original = console.error;
  console.error = (...args) => { logged.push(args.join(" ")); };
  try {
    await withServer({}, async base => {
      const wrong = "w".repeat(40);
      for (let i = 0; i < 3; i++) assert.equal((await rpc(base, wrong, INIT)).status, 401);
      assert.equal((await rpc(base, undefined, INIT)).status, 401);
    });
  } finally { console.error = original; }
  const lines = logged.filter(l => l.includes("auth failed"));
  assert.equal(lines.length, 1, `one throttled line, got: ${lines.join(" | ")}`);
  assert.ok(!logged.join("\n").includes("w".repeat(40)), "the attempted token is never logged");
});

test("per-token rate limit returns 429 with Retry-After, and is per token", async () => {
  await withServer({ rateLimitPerMin: 3 }, async base => {
    const a = await rpc(base, ALICE, INIT);
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await rpc(base, ALICE, LIST, a.sessionId)).status);
    assert.ok(statuses.includes(429), `got ${statuses}`);
    const res = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${ALICE}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-session-id": a.sessionId }, body: JSON.stringify(LIST) });
    assert.equal(res.status, 429);
    assert.match(res.headers.get("retry-after"), /^\d+$/);
    assert.equal((await rpc(base, BOB, INIT)).status, 200, "bob is unaffected");
  });
});

test("rate limit 0 turns it off", async () => {
  await withServer({ rateLimitPerMin: 0 }, async base => {
    const a = await rpc(base, ALICE, INIT);
    for (let i = 0; i < 10; i++) assert.equal((await rpc(base, ALICE, LIST, a.sessionId)).status, 200);
  });
});

test("repeated failed auth from one source is throttled with 429, but a correct token always works", async () => {
  await withServer({ authFailPerMin: 3 }, async base => {
    const wrong = "w".repeat(40);
    const send = token => fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "fly-client-ip": "203.0.113.9" }, body: JSON.stringify(INIT) });
    for (let i = 0; i < 3; i++) assert.equal((await send(wrong)).status, 401);
    assert.equal((await send(wrong)).status, 429);
    assert.equal((await send(ALICE)).status, 200, "a valid token is never locked out, so a forged address cannot frame a real user");
    const other = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${ALICE}`, "content-type": "application/json", accept: "application/json, text/event-stream", "fly-client-ip": "203.0.113.10" }, body: JSON.stringify(INIT) });
    assert.equal(other.status, 200, "another source is fine");
  });
});

test("rotating forged source addresses cannot dodge the throttle: a global failure budget applies, and valid tokens still pass", async () => {
  await withServer({ authFailPerMin: 3 }, async base => {
    const wrong = "w".repeat(40);
    const send = (token, ip) => fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "fly-client-ip": ip }, body: JSON.stringify(INIT) });
    const statuses = [];
    for (let i = 1; i <= 32; i++) statuses.push((await send(wrong, `198.51.100.${i}`)).status);
    assert.equal(statuses[0], 401);
    assert.equal(statuses.at(-1), 429, "every address was new, yet the global budget ran out");
    assert.equal((await send(ALICE, "198.51.100.200")).status, 200, "valid tokens are unaffected by the flood");
  });
});

test("session-open log names the client address and a cleaned User-Agent, never the token", async () => {
  const lines = [];
  const original = console.error;
  console.error = (...a) => { lines.push(a.join(" ")); };
  const http = startHttpServer(createServer, TOKENS, 0);
  await new Promise(r => http.once("listening", r));
  try {
    const res = await fetch(`http://127.0.0.1:${http.address().port}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${ALICE}`, "fly-client-ip": "203.0.113.9", "user-agent": "Test-Client/1.0 " + "x".repeat(200) },
      body: JSON.stringify(INIT),
    });
    assert.equal(res.status, 200);
  } finally {
    console.error = original;
    http.closeAllConnections();
    await new Promise(r => http.close(r));
  }
  const line = lines.find(l => l.includes("session opened"));
  assert.match(line, /opened by "alice" from 203\.0\.113\.9 \(Test-Client\/1\.0 x+\)/);
  assert.ok(line.length < 200 && !line.includes(ALICE));
});

test("one token cannot take every session slot", async () => {
  await withServer({}, async base => {
    for (let i = 0; i < 8; i++) assert.equal((await rpc(base, ALICE, INIT)).status, 200);
    assert.equal((await rpc(base, ALICE, INIT)).status, 429);
    assert.equal((await rpc(base, BOB, INIT)).status, 200); // other people are unaffected
  });
});

test("overlapping initializes from one token cannot pass the per-token limit together", async () => {
  // A slow session setup keeps many opens in flight at once, which is when a check that only counts
  // registered sessions lets every one of them through.
  const slow = () => {
    const server = createServer();
    const connect = server.connect.bind(server);
    server.connect = async transport => { await new Promise(r => setTimeout(r, 80)); return connect(transport); };
    return server;
  };
  const http = startHttpServer(slow, TOKENS, 0, {});
  await new Promise(r => http.once("listening", r));
  const base = `http://127.0.0.1:${http.address().port}`;
  try {
    const results = await Promise.all(Array.from({ length: 14 }, () => rpc(base, ALICE, INIT)));
    assert.equal(results.filter(r => r.status === 200).length, 8);
    assert.equal(results.filter(r => r.status === 429).length, 6);
    assert.equal((await rpc(base, BOB, INIT)).status, 200); // the other person still has room
  } finally {
    http.closeAllConnections();
    http.close();
  }
});

test('a person named "default" in MCP_HTTP_TOKENS is refused: that name belongs to MCP_HTTP_TOKEN', () => {
  assert.throws(() => parseTokens(undefined, `default:${"d".repeat(40)}`), /reserved for MCP_HTTP_TOKEN/);
  assert.throws(() => parseTokens("s".repeat(40), `default:${"d".repeat(40)},amy:${"a".repeat(40)}`), /reserved for MCP_HTTP_TOKEN/);
  assert.deepEqual(parseTokens("s".repeat(40), `amy:${"a".repeat(40)}`).map(e => e.name), ["default", "amy"]);
});
