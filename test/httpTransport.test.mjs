import { test } from "node:test";
import assert from "node:assert/strict";
import { isAuthorized, startHttpServer } from "../dist/httpTransport.js";

const TOKEN = "t".repeat(40);

test("isAuthorized accepts only the exact bearer token", () => {
  assert.equal(isAuthorized(`Bearer ${TOKEN}`, TOKEN), true);
  assert.equal(isAuthorized(`Bearer ${TOKEN}x`, TOKEN), false);
  assert.equal(isAuthorized(TOKEN, TOKEN), false);
  assert.equal(isAuthorized(undefined, TOKEN), false);
});

test("startHttpServer rejects short tokens", () => {
  assert.throws(() => startHttpServer({}, "short", 0), /at least 32/);
});

test("HTTP server: healthz open, /mcp requires the token", async () => {
  const http = startHttpServer({}, TOKEN, 0);
  await new Promise(r => http.once("listening", r));
  const base = `http://127.0.0.1:${http.address().port}`;
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/mcp`, { method: "POST" })).status, 401);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    const noSession = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: "{}" });
    assert.equal(noSession.status, 400);
  } finally {
    http.close();
  }
});
