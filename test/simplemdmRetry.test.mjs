// Writes must not be repeated after a failure that may already have been applied; reads still retry.
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";
process.env.SIMPLEMDM_MAX_RETRIES = "2";

import { test } from "node:test";
import assert from "node:assert/strict";

const { fetchWithRetry, positiveIntEnv } = await import("../dist/simplemdm-client.js");

const realFetch = globalThis.fetch;
const withFetch = async (statuses, run) => {
  let calls = 0;
  globalThis.fetch = async () => new Response("x", { status: statuses[Math.min(calls++, statuses.length - 1)], headers: { "retry-after": "0" } });
  try { await run(); } finally { globalThis.fetch = realFetch; }
  return calls;
};

test("a POST that answers 500 is tried once", async () => {
  const calls = await withFetch([500], async () => { assert.equal((await fetchWithRetry("T", "http://x", { method: "POST" })).status, 500); });
  assert.equal(calls, 1);
});

test("a POST that throws is tried once", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("socket hang up"); };
  try { await assert.rejects(fetchWithRetry("T", "http://x", { method: "POST" }), /after 1 attempt:/); } finally { globalThis.fetch = realFetch; }
  assert.equal(calls, 1);
});

test("a POST refused with 429 is retried, a GET with 500 is retried", async () => {
  assert.equal(await withFetch([429, 200], async () => { await fetchWithRetry("T", "http://x", { method: "POST" }); }), 2);
  assert.equal(await withFetch([500, 200], async () => { await fetchWithRetry("T", "http://x", {}); }), 2);
});

test("positiveIntEnv ignores junk", () => {
  process.env.ZZ_N = "abc"; assert.equal(positiveIntEnv("ZZ_N", 7), 7);
  process.env.ZZ_N = "0"; assert.equal(positiveIntEnv("ZZ_N", 7), 7);
  assert.equal(positiveIntEnv("ZZ_N", 7, 0), 0);
  process.env.ZZ_N = "12.9"; assert.equal(positiveIntEnv("ZZ_N", 7), 12);
});
