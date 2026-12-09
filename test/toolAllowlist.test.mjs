// SIMPLEMDM_TOOL_ALLOWLIST trims tools/list and rejects tools/call for hidden tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

process.env.SIMPLEMDM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "dummy-key";
const { filterTools, TOOLS } = await import("../dist/index.js");

test("filterTools: unset exposes everything; names and globs filter; unmatched reported", () => {
  assert.equal(filterTools(TOOLS, undefined).tools.length, TOOLS.length);
  assert.equal(filterTools(TOOLS, " , ").tools.length, TOOLS.length);
  const r = filterTools(TOOLS, "get_fleet_summary, list_*, nope_*");
  const names = r.tools.map(t => t.name);
  assert.ok(names.includes("get_fleet_summary"));
  assert.ok(names.includes("list_devices"));
  assert.ok(!names.includes("get_device"));
  assert.deepEqual(r.unmatched, ["nope_*"]);
  assert.equal(filterTools(TOOLS, "get_device.").tools.length, 0, "dot is literal, not regex");
});

function rpc(child, id, method, params) {
  return new Promise((resolve0, reject) => {
    let resolve = resolve0;
    let buf = "";
    const onData = (c) => {
      buf += c.toString("utf8");
      for (const line of buf.split("\n")) {
        if (!line.trim()) continue;
        try { const m = JSON.parse(line); if (m.id === id) { child.stdout.off("data", onData); resolve(m); } } catch { /* partial */ }
      }
    };
    child.stdout.on("data", onData);
    const timer = setTimeout(() => { child.stdout.off("data", onData); reject(new Error(`timeout ${method}`)); }, 8000);
    child.stdout.on("data", () => {}); // keep stream flowing
    const done = resolve; resolve = (m) => { clearTimeout(timer); done(m); };
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

test("stdio: allowlisted server lists only matching tools and refuses hidden ones", async () => {
  const child = spawn(process.execPath, ["dist/index.js"], {
    // Child must NOT inherit SIMPLEMDM_TEST_MODE — that flag skips the stdio transport.
    env: { ...process.env, SIMPLEMDM_TEST_MODE: undefined, SIMPLEMDM_API_KEY: "k", SIMPLEMDM_TOOL_ALLOWLIST: "check_for_update,get_fleet_summary" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = ""; child.stderr.on("data", (c) => { stderr += c; });
  try {
    await rpc(child, 1, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    const list = await rpc(child, 2, "tools/list", {});
    assert.deepEqual(list.result.tools.map(t => t.name).sort(), ["check_for_update", "get_fleet_summary"]);
    const call = await rpc(child, 3, "tools/call", { name: "get_device", arguments: { device_id: "1" } });
    assert.equal(call.result.isError, true);
    assert.match(call.result.content[0].text, /not exposed/);
    assert.match(stderr, /exposing 2 of \d+ tools/);
  } finally {
    child.kill("SIGTERM"); await new Promise((r) => child.once("exit", r));
  }
});

test("filterTools: denylist hides tools and combines with the allowlist", () => {
  const denied = filterTools(TOOLS, undefined, "run_*, generate_report").tools.map(t => t.name);
  assert.ok(!denied.includes("run_fleet_audit"));
  assert.ok(!denied.includes("generate_report"));
  assert.ok(denied.includes("get_fleet_summary"));
  const both = filterTools(TOOLS, "get_*", "get_device").tools.map(t => t.name);
  assert.ok(both.includes("get_fleet_summary"));
  assert.ok(!both.includes("get_device"));
});

test("filterTools: pathological wildcard patterns finish quickly (no regex backtracking)", () => {
  const tools = [{ name: "a".repeat(30) }, { name: "get_device_installed_apps_report" }];
  const nasty = "a*a*a*a*a*a*a*a*a*a*a*a*b"; // would take many seconds as a backtracking regex
  const started = Date.now();
  const r = filterTools(tools, nasty);
  assert.ok(Date.now() - started < 500, `took ${Date.now() - started} ms`);
  assert.equal(r.tools.length, 0);
  const many = Array(39).fill("a").join("*") + "*b"; // longest a page-validated 80-char pattern allows
  const t2 = Date.now();
  filterTools(tools, many, many);
  assert.ok(Date.now() - t2 < 500, "deny path is also linear");
});

test("filterTools: glob semantics are unchanged by the linear matcher", () => {
  const tools = ["get_device", "get_device_logs", "list_devices", "x_get_device", "get_", "a.b"].map(name => ({ name }));
  const names = spec => filterTools(tools, spec).tools.map(t => t.name).sort();
  assert.deepEqual(names("*"), tools.map(t => t.name).sort());
  assert.deepEqual(names("get_*"), ["get_", "get_device", "get_device_logs"]);
  assert.deepEqual(names("*_device"), ["get_device", "x_get_device"]);
  assert.deepEqual(names("get_*_logs"), ["get_device_logs"]);
  assert.deepEqual(names("*get*"), ["get_", "get_device", "get_device_logs", "x_get_device"]);
  assert.deepEqual(names("get_device"), ["get_device"]);
  assert.deepEqual(names("a.b"), ["a.b"], "dot is literal");
  assert.deepEqual(names("a?b"), [], "? is literal, not a wildcard");
  assert.deepEqual(names("**"), tools.map(t => t.name).sort(), "repeated stars collapse");
  assert.deepEqual(names("get_**_logs"), ["get_device_logs"]);
});
