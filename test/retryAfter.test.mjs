// A Retry-After longer than the wait budget is returned at once: retrying sooner would use every retry before the cooldown ends.
import http from "node:http";
let hits = 0;
const srv = http.createServer((req, res) => { hits++; res.writeHead(429, { "retry-after": "120", "content-type": "application/json" }); res.end("{}"); });
await new Promise(r => srv.listen(0, "127.0.0.1", r));
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";

import { test, after } from "node:test";
import assert from "node:assert/strict";
const { fetchWithRetry } = await import("../dist/simplemdm-client.js");
after(() => srv.close());

test("a Retry-After longer than the wait budget is returned at once, not retried early", async () => {
  const res = await fetchWithRetry("simplemdm", `http://127.0.0.1:${srv.address().port}/x`, { method: "GET" });
  assert.equal(res.status, 429);
  assert.equal(hits, 1, "no early retries");
});
