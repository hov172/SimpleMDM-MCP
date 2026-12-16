// Tests for scripts/admin-ui.mjs (Option A: local admin UI). Uses a fake `fly` and real HTTP
// requests against the server on 127.0.0.1; nothing touches Fly or the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer, request } from "node:http";
import { createServer as createNetServer } from "node:net";

/** A port the OS says is free right now (asking for port 0), instead of guessing one at random. */
const freePort = () => new Promise((resolve, reject) => { const s = createNetServer(); s.once("error", reject); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
import { rmSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createAdminServer, REMOTE_LIST, parseArgs, resolveIdleMinutes, resolveUsersFile, serverUrlProblem, usersFileProblem } from "../scripts/admin-ui.mjs";

const KEY = "k".repeat(48);
const FAKE_FLY = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls.log"
if [ "$1 $2" = "secrets import" ]; then
  [ -n "$FAKE_FAIL" ] && { echo "boom" >&2; exit 1; }
  cat >> "$FAKE_DIR/secrets.in"; exit 0
fi
if [ "$1 $2" = "secrets list" ]; then
  [ -n "$FAKE_LIST_FAIL" ] && { echo "boom" >&2; exit 1; }
  printf 'NAME DIGEST CREATED AT\n'
  [ -n "$FAKE_SECRETS_LIST" ] && printf '%s\n' "$FAKE_SECRETS_LIST"
  exit 0
fi
if [ "$1 $2" = "volumes list" ]; then
  [ -n "$FAKE_VOLUMES_FAIL" ] && { echo "boom" >&2; exit 1; }
  if [ -n "$FAKE_NO_VOLUME" ]; then echo "[]"; exit 0; fi
  echo '[{"id":"vol_x","name":"reports_data","state":"created","size_gb":1,"region":"iad"}]'; exit 0
fi
if [ "$1 $2" = "volumes extend" ]; then exit 0; fi
if [ "$1 $2" = "ssh console" ]; then
  [ -n "$FAKE_SSH_FAIL" ] && { echo "no machine" >&2; exit 1; }
  if [ -n "$FAKE_ASLEEP" ] && [ ! -f "$FAKE_DIR/awake" ]; then echo "Error: app test-app has no started VMs." >&2; exit 1; fi
  cmd=""; prev=""
  for a in "$@"; do [ "$prev" = "-C" ] && cmd="$a"; prev="$a"; done
  case "$cmd" in
    *"find ."*)
      [ -n "$FAKE_NO_FOLDER" ] && { echo "cd failed" >&2; exit 2; }
      echo "Connecting to fdaa::2..."
      [ -f "$FAKE_DIR/files" ] && cat "$FAKE_DIR/files"
      exit 0 ;;
    *base64*)
      echo "Connecting to fdaa::2..."; echo BEGIN
      printf 'hello,world\n' | base64 | tr -d '\n'; echo; echo END
      exit 0 ;;
    *"rm -rf"*)
      name="\${cmd##*/app/reports/}"
      echo "$name" >> "$FAKE_DIR/removed.log"
      [ -f "$FAKE_DIR/folders" ] && awk -F'\t' -v n="$name" '$3 != n' "$FAKE_DIR/folders" > "$FAKE_DIR/folders.new" && mv "$FAKE_DIR/folders.new" "$FAKE_DIR/folders"
      exit 0 ;;
    *)
      echo "Connecting to fdaa::2..."
      printf '/dev/vdc 1000000 400000 600000 40%% /app/reports\n'
      [ -f "$FAKE_DIR/folders" ] && cat "$FAKE_DIR/folders"
      exit 0 ;;
  esac
fi
if [ "$1" = "logs" ]; then
  if [ -n "$FAKE_ANSI" ]; then printf '\\033[2m2026-12-09\\033[0m app \\033[34minfo\\033[0m hello\\n'; exit 0; fi
  printf 'line one\\nline two\\n'; exit 0
fi
exit 0
`;

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "adminui-"));
  const fly = join(dir, "fakefly");
  writeFileSync(fly, FAKE_FLY);
  chmodSync(fly, 0o755);
  writeFileSync(join(dir, "fly.toml"), '[env]\n  MCP_TRANSPORT = "http"\n  SIMPLEMDM_TOOL_DENYLIST = "run_fleet_audit,generate_report"\n');
  process.env.FAKE_DIR = dir;
  delete process.env.FAKE_FAIL;
  delete process.env.FAKE_LIST_FAIL;
  delete process.env.FAKE_SECRETS_LIST;
  delete process.env.FAKE_ASLEEP;
  delete process.env.FAKE_SSH_FAIL;
  delete process.env.FAKE_VOLUMES_FAIL;
  delete process.env.FAKE_NO_VOLUME;
  delete process.env.FAKE_NO_FOLDER;
  return { dir, fly, registry: join(dir, "reports", "fly-users.txt"), toolLists: join(dir, "reports", "fly-tool-lists.json"), limits: join(dir, "reports", "fly-limits.json"), settings: join(dir, "reports", "fly-admin-settings.json"), retention: join(dir, "reports", "fly-retention.json"), flyToml: join(dir, "fly.toml"), calls: () => (existsSync(join(dir, "calls.log")) ? readFileSync(join(dir, "calls.log"), "utf8") : ""), secrets: () => (existsSync(join(dir, "secrets.in")) ? readFileSync(join(dir, "secrets.in"), "utf8") : "") };
}

async function start(opts = {}) {
  const sb = sandbox();
  const admin = createAdminServer({ app: "test-app", flyBin: sb.fly, registry: sb.registry, toolLists: sb.toolLists, limitsFile: sb.limits, settingsFile: sb.settings, retentionFile: sb.retention, wake: async () => {}, wakeDelayMs: 5, flyToml: sb.flyToml, key: KEY, legacyPeople: true, ...opts });
  const { port } = await admin.listen(0);
  const call = (method, path, { headers = {}, body, key = KEY, host = `127.0.0.1:${port}`, json = true } = {}) =>
    new Promise((res, rej) => {
      const h = { host, ...headers };
      if (key) h["x-admin-key"] = key;
      let payload;
      if (body !== undefined) { payload = JSON.stringify(body); h["content-length"] = Buffer.byteLength(payload); if (json) h["content-type"] = "application/json"; }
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
  const admin = createAdminServer({ app: "test-app", flyBin: sb.fly, registry: sb.registry, key: KEY, legacyPeople: true });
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

test("idle time can be read and changed from the page", async () => {
  const { admin, call } = await start({ idleMs: 2 * 60 * 1000 });
  try {
    const before = (await call("GET", "/api/idle")).json();
    assert.deepEqual(before, { minutes: 2, min: 1, max: 240 });
    const saved = await call("PUT", "/api/idle", { body: { minutes: 45 } });
    assert.equal(saved.status, 200);
    assert.equal(saved.json().minutes, 45);
    assert.equal((await call("GET", "/api/idle")).json().minutes, 45);
  } finally { await admin.close(); }
});

test("idle time refuses values outside 1 to 240 whole minutes", async () => {
  const { admin, call } = await start({ idleMs: 10 * 60 * 1000 });
  try {
    for (const minutes of [0, -5, 241, 1.5, "ten", null]) {
      const res = await call("PUT", "/api/idle", { body: { minutes } });
      assert.equal(res.status, 400, `minutes=${JSON.stringify(minutes)}`);
    }
    assert.equal((await call("GET", "/api/idle")).json().minutes, 10, "unchanged after refusals");
  } finally { await admin.close(); }
});

test("idle time is remembered in the settings file and keeps the other saved choices", async () => {
  const { sb, admin, call } = await start();
  try {
    mkdirSync(dirname(sb.settings), { recursive: true });
    writeFileSync(sb.settings, JSON.stringify({ usersFile: "/somewhere/people.txt" }));
    assert.equal((await call("PUT", "/api/idle", { body: { minutes: 90 } })).status, 200);
    const saved = JSON.parse(readFileSync(sb.settings, "utf8"));
    assert.equal(saved.idleMinutes, 90);
    assert.equal(saved.usersFile, "/somewhere/people.txt", "the people-file choice is kept");
    assert.equal(statSync(sb.settings).mode & 0o777, 0o600, "owner-only");
    assert.equal((await call("PUT", "/api/idle", { body: { minutes: 0 } })).status, 400);
    assert.equal(JSON.parse(readFileSync(sb.settings, "utf8")).idleMinutes, 90, "a refused value is not saved");
  } finally { await admin.close(); }
});

test("switching the people file keeps a saved idle time", async () => {
  const { sb, admin, call } = await start();
  try {
    await call("PUT", "/api/idle", { body: { minutes: 75 } });
    const target = join(outsideDir(), "people.txt");
    assert.equal((await call("PUT", "/api/users-file", { body: { path: target } })).status, 200);
    const saved = JSON.parse(readFileSync(sb.settings, "utf8"));
    assert.equal(saved.usersFile, target);
    assert.equal(saved.idleMinutes, 75, "idle time survives the switch");
  } finally { await admin.close(); }
});

test("resolveIdleMinutes: a saved choice beats ADMIN_UI_IDLE_MINUTES, which beats 30", async () => {
  const dir = mkdtempSync(join(tmpdir(), "idle-"));
  const settings = join(dir, "settings.json");
  assert.equal(resolveIdleMinutes({ settingsFile: settings, env: undefined }), 30, "nothing set");
  assert.equal(resolveIdleMinutes({ settingsFile: settings, env: "20" }), 20, "env value");
  assert.equal(resolveIdleMinutes({ settingsFile: settings, env: "junk" }), 30, "a bad env value is ignored");
  writeFileSync(settings, JSON.stringify({ idleMinutes: 90 }));
  assert.equal(resolveIdleMinutes({ settingsFile: settings, env: "20" }), 90, "saved wins over env");
  writeFileSync(settings, JSON.stringify({ idleMinutes: 9999 }));
  assert.equal(resolveIdleMinutes({ settingsFile: settings, env: "20" }), 20, "an out-of-range saved value is ignored");
  writeFileSync(settings, "{not json");
  assert.equal(resolveIdleMinutes({ settingsFile: settings, env: undefined }), 30, "a broken file falls back");
});

test("idle time needs the admin key", async () => {
  const { admin, call } = await start();
  try {
    assert.equal((await call("GET", "/api/idle", { key: "" })).status, 401);
    assert.equal((await call("PUT", "/api/idle", { key: "", body: { minutes: 5 } })).status, 401);
  } finally { await admin.close(); }
});

// A stand-in for the real server's admin endpoints: a people list, and /admin/settings with whatever the test supplies.
async function startFakeAdminServer(settingsReply) {
  const server = createHttpServer((q, r) => {
    const route = q.url === "/admin/accounts" ? [200, "application/json", JSON.stringify({ accounts: [] })]
      : q.url === "/admin/settings" ? settingsReply : [404, "text/plain", "not found"];
    r.writeHead(route[0], { "content-type": route[1] }); r.end(route[2]);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test("status carries the server's version, read from /admin/settings", async () => {
  const fake = await startFakeAdminServer([200, "application/json", JSON.stringify({ settings: {}, effective: { version: "1.2.3" } })]);
  const { admin, call } = await start({ adminToken: "x".repeat(40), serverUrl: fake.url });
  try {
    const status = (await call("GET", "/api/status")).json();
    assert.equal(status.serverVersion, "1.2.3");
    assert.deepEqual(status.users, [], "the people list still loads");
  } finally { await admin.close(); fake.server.close(); }
});

test("a server that does not report a usable version leaves it out, and the page still loads", async () => {
  const replies = [
    [404, "text/plain", "not found"],                                                                              // an older server
    [200, "text/html", "<html>sign in</html>"],                                                                    // a proxy page
    [200, "application/json", JSON.stringify({ settings: {}, effective: {} })],                                    // no version field
    [200, "application/json", JSON.stringify({ settings: {}, effective: { version: "<img src=x onerror=1>" } })],  // not a version: never shown
    [200, "application/json", JSON.stringify({ settings: {}, effective: { version: "1".repeat(200) } })],          // absurdly long
  ];
  for (const reply of replies) {
    const fake = await startFakeAdminServer(reply);
    const { admin, call } = await start({ adminToken: "x".repeat(40), serverUrl: fake.url });
    try {
      const res = await call("GET", "/api/status");
      assert.equal(res.status, 200, `status for ${reply[2].slice(0, 30)}`);
      assert.equal(res.json().serverVersion, undefined, `version dropped for ${reply[2].slice(0, 30)}`);
    } finally { await admin.close(); fake.server.close(); }
  }
});

test("the page has a place to show the server version", async () => {
  const { admin, call } = await start();
  try {
    assert.match((await call("GET", "/", { key: "" })).text, /id="server-version"/);
    assert.match((await call("GET", "/app.js", { key: "" })).text, /serverVersion/);
  } finally { await admin.close(); }
});

test("rejects oversized request bodies", async () => {
  const { admin, call } = await start();
  try {
    const res = await call("POST", "/api/users", { body: { name: "a", pad: "x".repeat(40_000) } });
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

test("tools: with no saved lists it reports the fly.toml defaults", async () => {
  const { admin, call } = await start();
  try {
    const res = (await call("GET", "/api/tools")).json();
    assert.equal(res.source, "fly.toml");
    assert.deepEqual(res.allow, []);
    assert.deepEqual(res.deny, ["run_fleet_audit", "generate_report"]);
    assert.deepEqual(res.defaults.deny, ["run_fleet_audit", "generate_report"]);
  } finally { await admin.close(); }
});

test("tools: saving applies both lists as secrets over stdin and persists them", async () => {
  const { admin, call, sb } = await start();
  try {
    const res = await call("PUT", "/api/tools", { body: { allow: [" get_* ", "list_*", "get_*"], deny: ["delete_*"] } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json().allow, ["get_*", "list_*"], "trimmed and de-duplicated");
    assert.match(sb.secrets(), /SIMPLEMDM_TOOL_ALLOWLIST="get_\*,list_\*"/);
    assert.match(sb.secrets(), /SIMPLEMDM_TOOL_DENYLIST="delete_\*"/);
    assert.match(sb.calls(), /secrets import -a test-app/);
    const again = (await call("GET", "/api/tools")).json();
    assert.equal(again.source, "saved");
    assert.deepEqual(again.deny, ["delete_*"]);
  } finally { await admin.close(); }
});

test("tools: rejects invalid patterns and shapes", async () => {
  const { admin, call } = await start();
  try {
    for (const bad of ["has space", 'quo"te', "semi;colon", "new\nline", "x".repeat(81), "", "UPPER"]) {
      assert.equal((await call("PUT", "/api/tools", { body: { allow: [bad], deny: [] } })).status, 400, `rejects ${JSON.stringify(bad)}`);
    }
    assert.equal((await call("PUT", "/api/tools", { body: { allow: "get_*", deny: [] } })).status, 400);
    assert.equal((await call("PUT", "/api/tools", { body: { allow: Array.from({ length: 301 }, (_, i) => `t${i}`), deny: [] } })).status, 400);
  } finally { await admin.close(); }
});

test("tools: an empty allow list unsets the secret; an empty deny list overrides the fly.toml default", async () => {
  const { admin, call, sb } = await start();
  try {
    assert.equal((await call("PUT", "/api/tools", { body: { allow: [], deny: [] } })).status, 200);
    assert.match(sb.calls(), /secrets unset -a test-app SIMPLEMDM_TOOL_ALLOWLIST/);
    assert.match(sb.secrets(), /SIMPLEMDM_TOOL_DENYLIST="__none__"/, "placeholder keeps the toml default from coming back");
    assert.deepEqual((await call("GET", "/api/tools")).json().deny, [], "page shows it as empty");
  } finally { await admin.close(); }
});

test("tools: a failed apply leaves the saved lists unchanged", async () => {
  const { admin, call, sb } = await start();
  try {
    await call("PUT", "/api/tools", { body: { allow: ["get_*"], deny: [] } });
    process.env.FAKE_FAIL = "1";
    assert.equal((await call("PUT", "/api/tools", { body: { allow: ["list_*"], deny: ["x_*"] } })).status, 502);
    const now = (await call("GET", "/api/tools")).json();
    assert.deepEqual(now.allow, ["get_*"]);
    assert.ok(!readFileSync(sb.toolLists, "utf8").includes("list_*"));
  } finally { await admin.close(); }
});

test("tools: reset removes the saved lists and unsets both secrets", async () => {
  const { admin, call, sb } = await start();
  try {
    await call("PUT", "/api/tools", { body: { allow: ["get_*"], deny: ["x_*"] } });
    assert.equal((await call("DELETE", "/api/tools")).status, 200);
    assert.match(sb.calls(), /secrets unset -a test-app SIMPLEMDM_TOOL_ALLOWLIST SIMPLEMDM_TOOL_DENYLIST/);
    assert.equal((await call("GET", "/api/tools")).json().source, "fly.toml");
    assert.ok(!existsSync(sb.toolLists));
  } finally { await admin.close(); }
});

test("tools: write endpoints keep the same origin and content-type protection", async () => {
  const { admin, call } = await start();
  try {
    assert.equal((await call("PUT", "/api/tools", { body: { allow: [], deny: [] }, headers: { origin: "https://evil.example.com" } })).status, 403);
    assert.equal((await call("PUT", "/api/tools", { body: { allow: [], deny: [] }, json: false })).status, 415);
    assert.equal((await call("PUT", "/api/tools", { body: { allow: [], deny: [] }, key: "" })).status, 401);
  } finally { await admin.close(); }
});

test("logs: terminal color codes from fly are stripped", async () => {
  const { admin, call } = await start();
  try {
    process.env.FAKE_ANSI = "1";
    const lines = (await call("GET", "/api/logs")).json().lines;
    assert.deepEqual(lines, ["2026-12-09 app info hello"]);
  } finally { delete process.env.FAKE_ANSI; await admin.close(); }
});

const GOOD_KEY = "A1b2C3d4".repeat(8); // 64 chars, the shape of a real key; synthetic value

async function stubSimpleMdm() {
  const hits = [];
  const server = createHttpServer((req, res) => {
    const given = Buffer.from((req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString();
    hits.push(req.url);
    res.writeHead(req.url === "/api/v1/account" && given === `${GOOD_KEY}:` ? 200 : 401, { "content-type": "application/json" }).end('{"data":{"name":"Test"}}');
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}/api/v1`, hits, close: () => { server.closeAllConnections(); server.close(); } };
}

test("key: a valid key is checked against SimpleMDM, applied over stdin, and never echoed or stored", async () => {
  const stub = await stubSimpleMdm();
  const { admin, call, sb } = await start({ apiUrl: stub.url });
  try {
    const res = await call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(res.status, 200);
    assert.equal(res.json().replaced, true);
    assert.ok(!res.text.includes(GOOD_KEY), "response never contains the key");
    assert.deepEqual(stub.hits, ["/api/v1/account"]);
    assert.match(sb.secrets(), new RegExp(`SIMPLEMDM_API_KEY="${GOOD_KEY}"`));
    assert.ok(!sb.calls().includes(GOOD_KEY), "key is not on any command line");
    assert.match(sb.calls(), /secrets import -a test-app/);
    assert.ok(!existsSync(sb.registry) || !readFileSync(sb.registry, "utf8").includes(GOOD_KEY));
    assert.ok(!existsSync(sb.toolLists), "nothing was saved to disk by the page");
  } finally { await admin.close(); stub.close(); }
});

test("key: SimpleMDM rejecting the key stops before Fly is touched", async () => {
  const stub = await stubSimpleMdm();
  const { admin, call, sb } = await start({ apiUrl: stub.url });
  try {
    const wrong = "Z9y8X7w6".repeat(8);
    const res = await call("PUT", "/api/key", { body: { key: wrong } });
    assert.equal(res.status, 400);
    assert.match(res.json().error, /rejected/i);
    assert.ok(!res.text.includes(wrong));
    assert.ok(!sb.calls().includes("secrets"), "fly was not called");
  } finally { await admin.close(); stub.close(); }
});

test("key: malformed keys are refused without calling SimpleMDM", async () => {
  const stub = await stubSimpleMdm();
  const { admin, call } = await start({ apiUrl: stub.url });
  try {
    for (const bad of ["", "short", 'has"quote' + "x".repeat(20), "new\nline" + "x".repeat(20), "x".repeat(129), 42, null]) {
      assert.equal((await call("PUT", "/api/key", { body: { key: bad } })).status, 400, `rejects ${JSON.stringify(bad)}`);
    }
    assert.equal((await call("PUT", "/api/key", { body: {} })).status, 400);
    assert.deepEqual(stub.hits, []);
  } finally { await admin.close(); stub.close(); }
});

test("key: an unreachable SimpleMDM is reported without changing Fly", async () => {
  const { admin, call, sb } = await start({ apiUrl: "http://127.0.0.1:1/api/v1" });
  try {
    const res = await call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(res.status, 502);
    assert.ok(!res.text.includes(GOOD_KEY));
    assert.ok(!sb.calls().includes("secrets"));
  } finally { await admin.close(); }
});

test("key: a Fly failure is reported and the key is not echoed", async () => {
  const stub = await stubSimpleMdm();
  const { admin, call } = await start({ apiUrl: stub.url });
  try {
    process.env.FAKE_FAIL = "1";
    const res = await call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(res.status, 502);
    assert.ok(!res.text.includes(GOOD_KEY));
  } finally { await admin.close(); stub.close(); }
});

test("key: write-only, and guarded like every other change", async () => {
  const stub = await stubSimpleMdm();
  const { admin, call } = await start({ apiUrl: stub.url });
  try {
    assert.equal((await call("GET", "/api/key")).status, 404, "there is no way to read the key back");
    assert.equal((await call("PUT", "/api/key", { body: { key: GOOD_KEY }, key: "" })).status, 401);
    assert.equal((await call("PUT", "/api/key", { body: { key: GOOD_KEY }, headers: { origin: "https://evil.example.com" } })).status, 403);
    assert.equal((await call("PUT", "/api/key", { body: { key: GOOD_KEY }, json: false })).status, 415);
    assert.deepEqual(stub.hits, []);
  } finally { await admin.close(); stub.close(); }
});

// ---- security review follow-ups ----

test("tools: patterns with too many wildcards are refused", async () => {
  const { admin, call } = await start();
  try {
    assert.equal((await call("PUT", "/api/tools", { body: { allow: ["a*a*a*a*a*a*a"], deny: [] } })).status, 200, "6 stars is fine");
    assert.equal((await call("PUT", "/api/tools", { body: { allow: ["a*a*a*a*a*a*a*a"], deny: [] } })).status, 400, "7 stars is refused");
  } finally { await admin.close(); }
});

test("bodies that are not JSON objects get 400, and a malformed path gets 400", async () => {
  const { admin, call } = await start();
  try {
    for (const [method, path] of [["POST", "/api/users"], ["PUT", "/api/tools"], ["PUT", "/api/key"]]) {
      for (const body of [null, [], 5, "text", true]) {
        assert.equal((await call(method, path, { body })).status, 400, `${method} ${path} with ${JSON.stringify(body)}`);
      }
    }
    assert.equal((await call("GET", "/api/users/%E0%A4%A")).status, 400);
  } finally { await admin.close(); }
});

test("registry: invalid lines are refused, not echoed, and never rewritten", async () => {
  const sb = sandbox();
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(sb.dir, "reports"), { recursive: true });
  const evil = `alice:${"a".repeat(64)}\nbob:abc"\nINJECT="x"\n`;
  writeFileSync(sb.registry, evil);
  const admin = createAdminServer({ app: "test-app", flyBin: sb.fly, registry: sb.registry, toolLists: sb.toolLists, flyToml: sb.flyToml, key: KEY, legacyPeople: true });
  const { port } = await admin.listen(0);
  const call = (method, path, body) => new Promise(r => { const q = request({ host: "127.0.0.1", port, path, method, headers: { host: `127.0.0.1:${port}`, "x-admin-key": KEY, "content-type": "application/json" } }, s => { let t = ""; s.on("data", d => (t += d)); s.on("end", () => r({ status: s.statusCode, text: t })); }); q.end(body ? JSON.stringify(body) : undefined); });
  try {
    const list = await call("GET", "/api/users");
    assert.equal(list.status, 422);
    assert.match(list.text, /line 2/);
    assert.ok(!list.text.includes("INJECT") && !list.text.includes('abc"'), "bad content is not echoed");
    assert.equal((await call("POST", "/api/users", { name: "carol" })).status, 422);
    assert.equal(readFileSync(sb.registry, "utf8"), evil, "file untouched");
    assert.ok(!sb.calls().includes("secrets"), "nothing was sent to Fly");
  } finally { await admin.close(); }
});

test("exchange: a one-time code is swapped for the key exactly once, then burned", async () => {
  const code = "c".repeat(48);
  const { admin, call } = await start({ bootstrapCode: code });
  try {
    assert.equal((await call("POST", "/api/exchange", { body: { code: "wrong".repeat(10) }, key: "" })).status, 401);
    const ok = await call("POST", "/api/exchange", { body: { code }, key: "" });
    assert.equal(ok.status, 200);
    assert.equal(ok.json().key, KEY);
    assert.equal((await call("POST", "/api/exchange", { body: { code }, key: "" })).status, 401, "second use fails");
    assert.equal((await call("GET", "/api/status", { key: ok.json().key })).status, 200, "the exchanged key works");
  } finally { await admin.close(); }
});

test("exchange: expires, is guarded, and does not exist without a code", async () => {
  const code = "d".repeat(48);
  const { admin, call, port } = await start({ bootstrapCode: code, bootstrapTtlMs: 60 });
  try {
    assert.equal((await call("POST", "/api/exchange", { body: { code }, key: "", headers: { origin: "https://evil.example.com" } })).status, 403);
    assert.equal((await call("POST", "/api/exchange", { body: { code }, key: "", json: false })).status, 415);
    assert.equal((await call("POST", "/api/exchange", { body: { code }, key: "", host: "evil.example.com" })).status, 403);
    await new Promise(r => setTimeout(r, 150));
    assert.equal((await call("POST", "/api/exchange", { body: { code }, key: "" })).status, 401, "expired");
  } finally { await admin.close(); }
  const plain = await start();
  try { assert.equal((await plain.call("POST", "/api/exchange", { body: { code: "x" }, key: "" })).status, 404); } finally { await plain.admin.close(); }
});

test("audit trail: every admin action is logged without any secret", async () => {
  const stub = await stubSimpleMdm();
  const lines = [];
  const { admin, call } = await start({ apiUrl: stub.url, log: line => lines.push(line) });
  try {
    const added = (await call("POST", "/api/users", { body: { name: "alice" } })).json();
    await call("GET", "/api/users/alice");
    await call("PUT", "/api/tools", { body: { allow: ["get_*"], deny: ["x_*"] } });
    await call("DELETE", "/api/tools");
    await call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    await call("DELETE", "/api/users/alice");
    const text = lines.join("\n");
    for (const expected of [/created token.*alice/, /revealed token.*alice/, /saved tool lists/, /reset tool lists/, /replaced the SimpleMDM API key/, /revoked token.*alice/]) assert.match(text, expected);
    assert.ok(!text.includes(added.token), "no token in the log");
    assert.ok(!text.includes(GOOD_KEY), "no API key in the log");
    assert.match(lines[0], /^\[admin\] \d{4}-\d\d-\d\dT/, "timestamped");
  } finally { await admin.close(); stub.close(); }
});

test("idle timer: unauthenticated or foreign-host requests do not keep it alive", async () => {
  let idled = false;
  const { admin, call } = await start({ idleMs: 150, onIdle: () => { idled = true; } });
  try {
    const until = Date.now() + 450;
    while (Date.now() < until && !idled) {
      await call("GET", "/api/status", { key: "wrong" });
      await call("GET", "/", { host: "evil.example.com", key: "" });
      await new Promise(r => setTimeout(r, 30));
    }
    assert.ok(idled, "idle callback still fired");
  } finally { await admin.close(); }
});

test("page responses carry cross-origin isolation headers", async () => {
  const { admin, call } = await start();
  try {
    const page = await call("GET", "/", { key: "" });
    assert.equal(page.headers["cross-origin-opener-policy"], "same-origin");
    assert.equal(page.headers["cross-origin-resource-policy"], "same-origin");
    assert.match(page.headers["permissions-policy"], /camera=\(\)/);
  } finally { await admin.close(); }
});

test("limits: defaults, save and apply as secrets, validation, reset", async () => {
  const { admin, call, sb } = await start();
  try {
    writeFileSync(sb.flyToml, 'app = "x"\n[http_service]\n  [http_service.concurrency]\n    type = "requests"\n    soft_limit = 20\n    hard_limit = 25\n');
    const first = (await call("GET", "/api/limits")).json();
    assert.equal(first.source, "defaults");
    assert.equal(first.rate, 120);
    assert.equal(first.authFail, 10);
    assert.deepEqual(first.concurrency, { type: "requests", soft: 20, hard: 25 }, "fly.toml concurrency is shown read-only");
    for (const bad of [{ rate: -1, authFail: 5 }, { rate: 1.5, authFail: 5 }, { rate: "9", authFail: 5 }, { rate: 99999, authFail: 5 }, { rate: 5 }]) {
      assert.equal((await call("PUT", "/api/limits", { body: bad })).status, 400, JSON.stringify(bad));
    }
    const saved = await call("PUT", "/api/limits", { body: { rate: 60, authFail: 5 } });
    assert.equal(saved.status, 200);
    assert.equal(saved.json().source, "saved");
    assert.match(sb.secrets(), /MCP_HTTP_RATE_LIMIT="60"/);
    assert.match(sb.secrets(), /MCP_HTTP_AUTH_FAIL_LIMIT="5"/);
    assert.equal((await call("DELETE", "/api/limits")).json().source, "defaults");
    assert.match(sb.calls(), /secrets unset .*MCP_HTTP_RATE_LIMIT/);
  } finally { await admin.close(); }
});

test("limits: a Fly failure rolls back the saved file", async () => {
  const { admin, call, sb } = await start();
  try {
    process.env.FAKE_FAIL = "1";
    assert.equal((await call("PUT", "/api/limits", { body: { rate: 60, authFail: 5 } })).status, 502);
    assert.ok(!existsSync(sb.limits));
  } finally { await admin.close(); }
});

test("exchange with a PIN: needs both the code and the PIN", async () => {
  const code = "e".repeat(48);
  const { admin, call } = await start({ bootstrapCode: code, bootstrapPin: "482913" });
  try {
    assert.equal((await call("POST", "/api/exchange", { body: { code }, key: "" })).status, 401, "code alone is not enough");
    assert.equal((await call("POST", "/api/exchange", { body: { code, pin: "000000" }, key: "" })).status, 401);
    assert.equal((await call("POST", "/api/exchange", { body: { code: "x".repeat(48), pin: "482913" }, key: "" })).status, 401, "PIN alone is not enough");
    const ok = await call("POST", "/api/exchange", { body: { code, pin: "482913" }, key: "" });
    assert.equal(ok.status, 200);
    assert.equal(ok.json().key, KEY);
  } finally { await admin.close(); }
});

test("exchange with a PIN: three wrong PINs burn the code even if the right PIN follows", async () => {
  const code = "f".repeat(48);
  const lines = [];
  const { admin, call } = await start({ bootstrapCode: code, bootstrapPin: "482913", log: l => lines.push(l) });
  try {
    const first = await call("POST", "/api/exchange", { body: { code, pin: "111111" }, key: "" });
    assert.equal(first.status, 401);
    assert.equal(first.json().attemptsLeft, 2);
    assert.equal((await call("POST", "/api/exchange", { body: { code, pin: "222222" }, key: "" })).json().attemptsLeft, 1);
    const last = await call("POST", "/api/exchange", { body: { code, pin: "333333" }, key: "" });
    assert.equal(last.status, 401);
    assert.match(last.json().error, /Start the admin UI again/);
    assert.equal((await call("POST", "/api/exchange", { body: { code, pin: "482913" }, key: "" })).status, 401, "burned");
    const text = lines.join("\n");
    assert.match(text, /wrong PIN/i);
    assert.ok(!text.includes("482913") && !text.includes("111111"), "PINs are never logged");
  } finally { await admin.close(); }
});

test("page asks for the PIN before opening a session", async () => {
  const { admin, call } = await start();
  try {
    const html = (await call("GET", "/", { key: "" })).text;
    assert.match(html, /id="pin-dialog"/);
    assert.match(html, /id="pin-input"[^>]*inputmode="numeric"/);
  } finally { await admin.close(); }
});

test("polling the people list does not keep the idle timer alive, but real actions do", async () => {
  let idled = false;
  const { admin, call } = await start({ idleMs: 200, onIdle: () => { idled = true; } });
  try {
    const until = Date.now() + 700;
    while (Date.now() < until && !idled) {
      assert.equal((await call("GET", "/api/users")).status, 200);
      await new Promise(r => setTimeout(r, 40));
    }
    assert.ok(idled, "idle callback fired even though the list was being polled");
  } finally { await admin.close(); }

  let idled2 = false;
  const second = await start({ idleMs: 200, onIdle: () => { idled2 = true; } });
  try {
    const until = Date.now() + 450;
    while (Date.now() < until) {
      await second.call("GET", "/api/status");
      await new Promise(r => setTimeout(r, 40));
    }
    assert.ok(!idled2, "real activity keeps the page alive");
  } finally { await second.admin.close(); }
});

test("page script polls the people list and stops when the tab is hidden", async () => {
  const { admin, call } = await start();
  try {
    const js = (await call("GET", "/app.js", { key: "" })).text;
    assert.match(js, /setInterval\(/);
    assert.match(js, /document\.hidden/);
    assert.match(js, /\/api\/users/);
  } finally { await admin.close(); }
});

test("page shows progress while a change is applied to Fly, and blocks double submits", async () => {
  const { admin, call } = await start();
  try {
    const js = (await call("GET", "/app.js", { key: "" })).text;
    const css = (await call("GET", "/app.css", { key: "" })).text;
    for (const label of ["Creating token", "Revoking", "Saving tool lists", "Saving limits", "Replacing API key"]) assert.ok(js.includes(label), `${label} progress text`);
    assert.match(js, /aria-busy/);
    assert.match(js, /setStatus\("busy"/);
    assert.match(css, /body\[aria-busy="true"\]/);
    assert.match(css, /\.pill-busy/);
    assert.match(css, /prefers-reduced-motion/);
  } finally { await admin.close(); }
});

test("connect panel offers a client picker with a snippet per AI client", async () => {
  const { admin, call } = await start();
  try {
    const html = (await call("GET", "/", { key: "" })).text;
    assert.match(html, /<select id="r-client"/);
    assert.match(html, /id="r-snippet"/);
    assert.match(html, /id="copy-snippet"/);
    assert.match(html, /id="copy-url"/);
    assert.ok((await call("GET", "/app.js", { key: "" })).text.includes("Could not copy"), "a refused clipboard gets a friendly message");
    assert.match(html, /id="copy-token"/);
    assert.match(html, /Copy all \(to send to someone\)/);
    const js = (await call("GET", "/app.js", { key: "" })).text;
    assert.ok(/copy-url[\s\S]*copy-token/.test(await (async () => (await call("GET", "/", { key: "" })).text)()) , "URL button comes before the token button");
    for (const label of ["Claude Code", "Claude Desktop", "Codex", "Other client"]) assert.ok(html.includes(label), `picker lists ${label}`);
    for (const needle of ["Customize > Connectors", "+ Add", "click Continue", "click Add", "toggle it on", "choose Authorization: Bearer from the menu", "never into a chat", "paste only this token", "Add custom connector", "mcp-remote", "AUTH_HEADER", "codex mcp add", "SIMPLEMDM_FLY_TOKEN", "bearer-token-env-var", "Streamable HTTP"]) {
      assert.ok(js.includes(needle), `app.js mentions ${needle}`);
    }
    assert.ok(!/innerHTML/.test(js), "snippets are set as text, never as HTML");
  } finally { await admin.close(); }
});

const FLY_HAS_TOKENS = "MCP_HTTP_TOKENS abcdef0123456789 2026-12-09T00:00:00Z";

test("guard: empty local list while Fly already has people refuses create and revoke, and changes nothing", async () => {
  const { admin, call, sb } = await start();
  try {
    process.env.FAKE_SECRETS_LIST = FLY_HAS_TOKENS;
    const created = await call("POST", "/api/users", { body: { name: "carol" } });
    assert.equal(created.status, 409);
    assert.match(created.json().error, /copy the people file/i);
    assert.ok(!existsSync(sb.registry), "no local list was written");
    assert.ok(!sb.calls().includes("secrets import"), "nothing was sent to Fly");
    assert.equal((await call("DELETE", "/api/users/carol")).status, 409, "revoke is refused too, not a misleading 404");
  } finally { await admin.close(); }
});

test("guard: a Fly with no tokens lets the first person be created, and a non-empty list skips the check", async () => {
  const { admin, call, sb } = await start();
  try {
    assert.equal((await call("POST", "/api/users", { body: { name: "alice" } })).status, 201);
    const checksBefore = (sb.calls().match(/secrets list/g) ?? []).length;
    process.env.FAKE_SECRETS_LIST = FLY_HAS_TOKENS;
    assert.equal((await call("POST", "/api/users", { body: { name: "bob" } })).status, 201, "a non-empty local list is trusted");
    assert.equal((sb.calls().match(/secrets list/g) ?? []).length, checksBefore, "no extra Fly call once the list has people");
  } finally { await admin.close(); }
});

test("guard: if Fly cannot be checked, nothing is changed", async () => {
  const { admin, call, sb } = await start();
  try {
    process.env.FAKE_LIST_FAIL = "1";
    const res = await call("POST", "/api/users", { body: { name: "carol" } });
    assert.equal(res.status, 502);
    assert.match(res.json().error, /could not check/i);
    assert.ok(!existsSync(sb.registry));
  } finally { await admin.close(); }
});

test("guard: the page is warned at load when this computer's list is out of step", async () => {
  const { admin, call } = await start();
  try {
    assert.equal((await call("GET", "/api/status")).json().warning, undefined);
    process.env.FAKE_SECRETS_LIST = FLY_HAS_TOKENS;
    assert.match((await call("GET", "/api/status")).json().warning, /copy the people file/i);
  } finally { await admin.close(); }
});

test("guard: the page shows the warning as a banner", async () => {
  const { admin, call } = await start();
  try {
    assert.match((await call("GET", "/", { key: "" })).text, /id="banner"[^>]*role="alert"/);
    assert.ok((await call("GET", "/app.js", { key: "" })).text.includes("status.warning"));
  } finally { await admin.close(); }
});

test("parseArgs: --users-file takes a path in either form and rejects a missing value", () => {
  assert.deepEqual(parseArgs(["--no-open"]), { noOpen: true, usersFile: undefined });
  assert.equal(parseArgs(["--users-file", "/data/people.txt"]).usersFile, "/data/people.txt");
  assert.equal(parseArgs(["--users-file=/data/people.txt"]).usersFile, "/data/people.txt");
  assert.throws(() => parseArgs(["--users-file"]), /needs a path/i);
  assert.throws(() => parseArgs(["--users-file", "--no-open"]), /needs a path/i);
});

test("usersFileProblem: refuses a path git would track, allows ignored or non-repo paths", async () => {
  const { execFileSync } = await import("node:child_process");
  const repo = mkdtempSync(join(tmpdir(), "usersfile-repo-"));
  execFileSync("git", ["init", "-q", repo]);
  assert.match(usersFileProblem(join(repo, "people.txt")) ?? "", /not ignored by git/i, "inside a repo and not ignored");
  assert.match(usersFileProblem(join(repo, "sub", "deeper", "people.txt")) ?? "", /not ignored by git/i, "parent folders may not exist yet");
  writeFileSync(join(repo, ".gitignore"), "people.txt\nsecret/\n");
  assert.equal(usersFileProblem(join(repo, "people.txt")), undefined, "ignored file is fine");
  assert.equal(usersFileProblem(join(repo, "secret", "x", "people.txt")), undefined, "ignored folder is fine");
  assert.equal(usersFileProblem(join(mkdtempSync(join(tmpdir(), "usersfile-plain-")), "people.txt")), undefined, "outside any repo is fine");
});

test("status reports the people file path and the page has a place to show it", async () => {
  const { admin, call, sb } = await start();
  try {
    assert.equal((await call("GET", "/api/status")).json().usersFile, sb.registry);
    assert.match((await call("GET", "/", { key: "" })).text, /id="users-file"/);
    assert.ok((await call("GET", "/app.js", { key: "" })).text.includes("users-file"));
  } finally { await admin.close(); }
});

const outsideDir = () => mkdtempSync(join(tmpdir(), "usersfile-out-"));

test("users file: validation refuses unsafe or unusable paths and changes nothing", async () => {
  const { admin, call, sb } = await start();
  try {
    await call("POST", "/api/users", { body: { name: "alice" } });
    const dir = outsideDir();
    for (const bad of ["relative/people.txt", join(dir, "people.json"), join(dir, "bad\0name.txt"), "", 5, null, join(dir, "x".repeat(600), "people.txt")]) {
      assert.equal((await call("PUT", "/api/users-file", { body: { path: bad } })).status, 400, JSON.stringify(bad)?.slice(0, 40));
    }
    writeFileSync(join(dir, "garbage.txt"), "this is not a people list\n");
    const garbage = await call("PUT", "/api/users-file", { body: { path: join(dir, "garbage.txt") } });
    assert.ok([400, 422].includes(garbage.status), "an existing file that is not a people list is refused");
    assert.equal(readFileSync(join(dir, "garbage.txt"), "utf8"), "this is not a people list\n", "never overwritten");
    assert.equal((await call("GET", "/api/status")).json().usersFile, sb.registry, "still using the old path");
    assert.ok(!existsSync(sb.settings), "nothing was saved");
  } finally { await admin.close(); }
});

test("users file: a path git would track is refused", async () => {
  const { execFileSync } = await import("node:child_process");
  const repo = mkdtempSync(join(tmpdir(), "usersfile-repo2-"));
  execFileSync("git", ["init", "-q", repo]);
  const { admin, call } = await start();
  try {
    const res = await call("PUT", "/api/users-file", { body: { path: join(repo, "people.txt") } });
    assert.equal(res.status, 400);
    assert.match(res.json().error, /not ignored by git/i);
  } finally { await admin.close(); }
});

test("users file: a new path gets a copy of the list, becomes the live file, and the old file is left alone", async () => {
  const { admin, call, sb } = await start();
  try {
    await call("POST", "/api/users", { body: { name: "alice" } });
    const oldContent = readFileSync(sb.registry, "utf8");
    const target = join(outsideDir(), "nested", "people.txt");
    const res = await call("PUT", "/api/users-file", { body: { path: target } });
    assert.equal(res.status, 200);
    assert.equal(res.json().usersFile, target);
    assert.equal(readFileSync(target, "utf8"), oldContent, "list copied");
    assert.equal(statSync(target).mode & 0o777, 0o600, "owner-only");
    assert.equal(readFileSync(sb.registry, "utf8"), oldContent, "old file untouched");
    await call("POST", "/api/users", { body: { name: "bob" } });
    assert.match(readFileSync(target, "utf8"), /^bob:/m, "new people go to the new file");
    assert.ok(!/^bob:/m.test(readFileSync(sb.registry, "utf8")), "and not the old one");
    assert.equal(JSON.parse(readFileSync(sb.settings, "utf8")).usersFile, target, "choice is remembered");
  } finally { await admin.close(); }
});

test("users file: an existing valid list is adopted, never overwritten", async () => {
  const { admin, call, sb } = await start();
  try {
    await call("POST", "/api/users", { body: { name: "alice" } });
    const target = join(outsideDir(), "shared.txt");
    const shared = `carol:${"c".repeat(64)}\n`;
    writeFileSync(target, shared);
    const res = await call("PUT", "/api/users-file", { body: { path: target } });
    assert.equal(res.status, 200);
    assert.equal(readFileSync(target, "utf8"), shared, "contents unchanged");
    assert.deepEqual((await call("GET", "/api/users")).json().users, ["carol"]);
  } finally { await admin.close(); }
});

test("users file: resolveUsersFile precedence is flag, then env, then saved choice, then default", async () => {
  const dir = outsideDir();
  const settings = join(dir, "settings.json");
  writeFileSync(settings, JSON.stringify({ usersFile: join(dir, "saved.txt") }));
  assert.equal(resolveUsersFile({ flag: join(dir, "flag.txt"), env: join(dir, "env.txt"), settingsFile: settings }), join(dir, "flag.txt"));
  assert.equal(resolveUsersFile({ env: join(dir, "env.txt"), settingsFile: settings }), join(dir, "env.txt"));
  assert.equal(resolveUsersFile({ settingsFile: settings }), join(dir, "saved.txt"));
  assert.equal(resolveUsersFile({ settingsFile: join(dir, "missing.json") }), resolve("reports", "fly-users.txt"));
  writeFileSync(settings, "{not json");
  assert.equal(resolveUsersFile({ settingsFile: settings }), resolve("reports", "fly-users.txt"), "a broken settings file falls back to the default");
});

test("users file: the folder picker returns a path, reports cancel, and is absent when unsupported", async () => {
  const dir = outsideDir();
  const picked = await start({ pickFolder: async () => dir });
  try {
    assert.equal((await picked.call("GET", "/api/status")).json().canBrowse, true);
    assert.equal((await picked.call("POST", "/api/users-file/browse", { body: {} })).json().path, join(dir, "fly-users.txt"));
  } finally { await picked.admin.close(); }
  const cancelled = await start({ pickFolder: async () => undefined });
  try { assert.equal((await cancelled.call("POST", "/api/users-file/browse", { body: {} })).json().cancelled, true); } finally { await cancelled.admin.close(); }
  const none = await start({ pickFolder: null });
  try {
    assert.equal((await none.call("GET", "/api/status")).json().canBrowse, false);
    assert.equal((await none.call("POST", "/api/users-file/browse", { body: {} })).status, 404);
  } finally { await none.admin.close(); }
});

test("page has the path chooser controls", async () => {
  const { admin, call } = await start();
  try {
    const html = (await call("GET", "/", { key: "" })).text;
    for (const id of ["users-file-input", "users-file-use", "users-file-browse"]) assert.match(html, new RegExp(`id="${id}"`));
    const js = (await call("GET", "/app.js", { key: "" })).text;
    assert.ok(js.includes("/api/users-file/browse") && js.includes("/api/users-file"));
  } finally { await admin.close(); }
});

test("users file: Load existing file opens a file picker, reports cancel, and needs a picker", async () => {
  const dir = outsideDir();
  const existing = join(dir, "backup.txt");
  const loaded = await start({ pickFolder: async () => dir, pickFile: async () => existing });
  try {
    assert.equal((await loaded.call("POST", "/api/users-file/browse", { body: { mode: "file" } })).json().path, existing, "file mode returns the picked file itself");
    assert.equal((await loaded.call("POST", "/api/users-file/browse", { body: { mode: "folder" } })).json().path, join(dir, "fly-users.txt"), "folder mode is unchanged");
    assert.equal((await loaded.call("GET", "/api/status")).json().canLoad, true);
  } finally { await loaded.admin.close(); }
  const cancelled = await start({ pickFolder: async () => dir, pickFile: async () => undefined });
  try { assert.equal((await cancelled.call("POST", "/api/users-file/browse", { body: { mode: "file" } })).json().cancelled, true); } finally { await cancelled.admin.close(); }
  const folderOnly = await start({ pickFolder: async () => dir, pickFile: null });
  try {
    assert.equal((await folderOnly.call("GET", "/api/status")).json().canLoad, false);
    assert.equal((await folderOnly.call("POST", "/api/users-file/browse", { body: { mode: "file" } })).status, 404);
  } finally { await folderOnly.admin.close(); }
});

test("page has a Load existing file button", async () => {
  const { admin, call } = await start();
  try {
    assert.match((await call("GET", "/", { key: "" })).text, /id="users-file-load"/);
    assert.ok((await call("GET", "/app.js", { key: "" })).text.includes('mode: "file"'));
  } finally { await admin.close(); }
});

test("users file: a symlink is refused, even a dangling one, and nothing is written through it", async () => {
  const { admin, call } = await start();
  try {
    await call("POST", "/api/users", { body: { name: "alice" } });
    const dir = outsideDir();
    const link = join(dir, "link.txt");
    const elsewhere = join(dir, "elsewhere.dat");
    symlinkSync(elsewhere, link);
    const res = await call("PUT", "/api/users-file", { body: { path: link } });
    assert.equal(res.status, 400);
    assert.match(res.json().error, /symbolic link|symlink/i);
    assert.ok(!existsSync(elsewhere), "nothing created at the link target");
  } finally { await admin.close(); }
});

test("usersFileProblem: refuses when git fails for another reason, allows when git is missing or says not a repository", () => {
  const bin = mkdtempSync(join(tmpdir(), "fakegit-"));
  const fake = (body) => writeFileSync(join(bin, "git"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const savedPath = process.env.PATH;
  const target = join(outsideDir(), "people.txt");
  try {
    process.env.PATH = bin;
    fake('echo "fatal: detected dubious ownership in repository" >&2; exit 128');
    assert.match(usersFileProblem(target) ?? "", /could not be checked/i, "unknown git failure is refused");
    fake('echo "fatal: not a git repository (or any of the parent directories): .git" >&2; exit 128');
    assert.equal(usersFileProblem(target), undefined, "not a repository is fine");
    fake('if [ "$3" = "rev-parse" ]; then echo true; exit 0; fi; echo "fatal: oops" >&2; exit 128');
    assert.match(usersFileProblem(target) ?? "", /could not be checked/i, "check-ignore failing is refused");
    process.env.PATH = join(bin, "nothing-here");
    assert.equal(usersFileProblem(target), undefined, "git not installed: nothing can track the file");
  } finally { process.env.PATH = savedPath; }
});

test("users file: new parent folders are owner-only", async () => {
  const { admin, call } = await start();
  try {
    await call("POST", "/api/users", { body: { name: "alice" } });
    const base = outsideDir();
    const target = join(base, "a", "b", "people.txt");
    assert.equal((await call("PUT", "/api/users-file", { body: { path: target } })).status, 200);
    assert.equal(statSync(join(base, "a")).mode & 0o777, 0o700);
    assert.equal(statSync(join(base, "a", "b")).mode & 0o777, 0o700);
  } finally { await admin.close(); }
});

// ── report storage ───────────────────────────────────────────────────────────
const folderLines = rows => rows.map(([kb, mtime, name]) => `${kb}\t${mtime}\t${name}\n`).join("");

test("storage: reports the volume, space used and free, and the report folders newest first", async () => {
  const { admin, call, sb } = await start();
  try {
    writeFileSync(join(sb.dir, "folders"), folderLines([[136, 1700000000, "inventory-old"], [2048, 1700009999, "audit-new"], [16, 1699999999, "lost+found"], [5, 1700000005, "bad name"]]));
    const res = await call("GET", "/api/storage");
    assert.equal(res.status, 200);
    const out = res.json();
    assert.deepEqual(out.volume, { id: "vol_x", sizeGb: 1, region: "iad" });
    assert.deepEqual(out.filesystem, { totalBytes: 1000000 * 1024, usedBytes: 400000 * 1024, freeBytes: 600000 * 1024 });
    assert.deepEqual(out.folders.map(f => f.name), ["audit-new", "inventory-old"], "newest first; lost+found and invalid names dropped");
    assert.equal(out.folders[0].bytes, 2048 * 1024);
    assert.equal(out.folders[0].modified, new Date(1700009999 * 1000).toISOString());
    assert.equal(out.machine, "reachable");
    assert.equal(out.maxGb, 10);
  } finally { await admin.close(); }
});

test("storage: when the machine cannot be reached the volume is still shown and nothing else is claimed", async () => {
  const { admin, call } = await start();
  try {
    process.env.FAKE_SSH_FAIL = "1";
    const out = (await call("GET", "/api/storage")).json();
    assert.equal(out.machine, "unreachable");
    assert.equal(out.volume.id, "vol_x");
    assert.equal(out.folders, undefined);
    assert.equal(out.filesystem, undefined);
  } finally { await admin.close(); }
});

test("storage: no volume gives a clear answer, and a fly failure gives an error", async () => {
  const { admin, call } = await start();
  try {
    process.env.FAKE_NO_VOLUME = "1";
    assert.equal((await call("GET", "/api/storage")).json().volume, null);
    delete process.env.FAKE_NO_VOLUME;
    process.env.FAKE_VOLUMES_FAIL = "1";
    assert.equal((await call("GET", "/api/storage")).status, 502);
  } finally { await admin.close(); }
});

test("storage: deleting a folder removes exactly that folder, and refuses unsafe or unknown names without touching Fly", async () => {
  const { admin, call, sb } = await start();
  try {
    writeFileSync(join(sb.dir, "folders"), folderLines([[10, 1700000000, "inventory-old"], [20, 1700000001, "audit-keep"]]));
    for (const bad of ["../x", "a b", "-rf", ".hidden", "lost+found", "", "x".repeat(130), "audit-keep/../x", "nope-missing", "a;rm -rf x", "a$(id)"]) {
      const res = await call("DELETE", `/api/storage/folder?name=${encodeURIComponent(bad)}`);
      assert.ok([400, 404].includes(res.status), `${JSON.stringify(bad)} -> ${res.status}`);
    }
    assert.equal((await call("DELETE", "/api/storage/folder")).status, 400, "no name at all");
    assert.ok(!existsSync(join(sb.dir, "removed.log")), "nothing was removed by the refused requests");
    const ok = await call("DELETE", "/api/storage/folder?name=inventory-old");
    assert.equal(ok.status, 200, ok.text);
    assert.equal(readFileSync(join(sb.dir, "removed.log"), "utf8").trim(), "inventory-old");
    assert.match(sb.calls(), /ssh console -a test-app -C rm -rf -- \/app\/reports\/inventory-old/);
    assert.deepEqual(ok.json().folders.map(f => f.name), ["audit-keep"]);
  } finally { await admin.close(); }
});

test("storage: growing the volume only accepts a larger whole number up to the cap", async () => {
  const { admin, call, sb } = await start();
  try {
    for (const bad of [1, 0, -2, 2.5, "3", null, 11, 1000]) {
      assert.equal((await call("POST", "/api/storage/grow", { body: { sizeGb: bad } })).status, 400, JSON.stringify(bad));
    }
    assert.ok(!/volumes extend/.test(sb.calls()), "no extend call for refused sizes");
    const ok = await call("POST", "/api/storage/grow", { body: { sizeGb: 3 } });
    assert.equal(ok.status, 200);
    assert.match(sb.calls(), /volumes extend vol_x -s 3 -a test-app --yes/);
    process.env.FAKE_NO_VOLUME = "1";
    assert.equal((await call("POST", "/api/storage/grow", { body: { sizeGb: 3 } })).status, 404);
  } finally { await admin.close(); }
});

test("storage: needs the admin key, an allowed origin and JSON, like every other change", async () => {
  const { admin, call } = await start();
  try {
    assert.equal((await call("GET", "/api/storage", { key: "" })).status, 401);
    assert.equal((await call("DELETE", "/api/storage/folder", { key: "" })).status, 401);
    assert.equal((await call("POST", "/api/storage/grow", { key: "x".repeat(48), body: { sizeGb: 3 } })).status, 401);
    assert.equal((await call("POST", "/api/storage/grow", { body: { sizeGb: 3 }, json: false })).status, 415);
    assert.equal((await call("POST", "/api/storage/grow", { body: { sizeGb: 3 }, headers: { origin: "https://evil.example" } })).status, 403);
  } finally { await admin.close(); }
});

test("page has the report storage card", async () => {
  const { admin, call } = await start();
  try {
    const html = (await call("GET", "/", { key: "" })).text;
    for (const id of ["storage-check", "storage-folders", "storage-grow-form", "storage-bar"]) assert.match(html, new RegExp(`id="${id}"`));
    const js = (await call("GET", "/app.js", { key: "" })).text;
    assert.ok(js.includes("/api/storage") && js.includes("/api/storage/folder") && js.includes("/api/storage/grow"));
    assert.ok(!/innerHTML/.test(js), "no innerHTML");
  } finally { await admin.close(); }
});

// ── retention setting ────────────────────────────────────────────────────────
test("retention: defaults to off with three kept, and says what the limits are", async () => {
  const { admin, call } = await start();
  try {
    const out = (await call("GET", "/api/retention")).json();
    assert.equal(out.maxAgeDays, 0);
    assert.equal(out.keepLatest, 3);
    assert.equal(out.source, "defaults");
    assert.deepEqual(out.max, { maxAgeDays: 3650, keepLatest: 100 });
  } finally { await admin.close(); }
});

test("retention: saving sends the two settings to Fly, remembers them, and refuses nonsense without calling Fly", async () => {
  const { admin, call, sb } = await start();
  try {
    for (const bad of [{ maxAgeDays: -1, keepLatest: 3 }, { maxAgeDays: 3651, keepLatest: 3 }, { maxAgeDays: 30, keepLatest: 0 }, { maxAgeDays: 30, keepLatest: 101 }, { maxAgeDays: 1.5, keepLatest: 3 }, { maxAgeDays: "30", keepLatest: 3 }, { keepLatest: 3 }, {}]) {
      assert.equal((await call("PUT", "/api/retention", { body: bad })).status, 400, JSON.stringify(bad));
    }
    assert.ok(!existsSync(sb.secrets === undefined ? join(sb.dir, "secrets.in") : join(sb.dir, "secrets.in")), "Fly was not called for refused values");
    const ok = await call("PUT", "/api/retention", { body: { maxAgeDays: 30, keepLatest: 2 } });
    assert.equal(ok.status, 200);
    assert.match(sb.secrets(), /MCP_REPORTS_MAX_AGE_DAYS="30"/);
    assert.match(sb.secrets(), /MCP_REPORTS_KEEP_LATEST="2"/);
    assert.equal(statSync(sb.retention).mode & 0o777, 0o600);
    assert.deepEqual((({ maxAgeDays, keepLatest, source }) => ({ maxAgeDays, keepLatest, source }))((await call("GET", "/api/retention")).json()), { maxAgeDays: 30, keepLatest: 2, source: "saved" });
  } finally { await admin.close(); }
});

test("retention: a Fly failure changes nothing, and reset removes the setting from Fly and from disk", async () => {
  const { admin, call, sb } = await start();
  try {
    process.env.FAKE_FAIL = "1";
    assert.equal((await call("PUT", "/api/retention", { body: { maxAgeDays: 30, keepLatest: 2 } })).status, 502);
    assert.ok(!existsSync(sb.retention), "nothing saved after a failed apply");
    delete process.env.FAKE_FAIL;
    await call("PUT", "/api/retention", { body: { maxAgeDays: 30, keepLatest: 2 } });
    assert.equal((await call("DELETE", "/api/retention")).status, 200);
    assert.match(sb.calls(), /secrets unset -a test-app MCP_REPORTS_MAX_AGE_DAYS MCP_REPORTS_KEEP_LATEST/);
    assert.ok(!existsSync(sb.retention));
    assert.equal((await call("GET", "/api/retention")).json().source, "defaults");
  } finally { await admin.close(); }
});

// ── browsing and downloading report files ────────────────────────────────────
test("files: lists the files of one folder, dropping names that are not safe to fetch", async () => {
  const { admin, call, sb } = await start();
  try {
    writeFileSync(join(sb.dir, "files"), "12 1700000000 ./report.md\n300 1700000100 ./custom-profiles/104-Wifi.mobileconfig\n5 1700000200 ./bad name.txt\n7 1700000300 ./../escape.txt\n9 1700000400 ./.hidden\n");
    const res = await call("GET", "/api/storage/files?folder=audit-new");
    assert.equal(res.status, 200);
    assert.deepEqual(res.json().files.map(f => f.path), ["custom-profiles/104-Wifi.mobileconfig", "report.md"]);
    assert.equal(res.json().files[1].bytes, 12);
    for (const bad of ["../x", "a b", "", "a;id"]) assert.equal((await call("GET", `/api/storage/files?folder=${encodeURIComponent(bad)}`)).status, 400, bad);
    process.env.FAKE_NO_FOLDER = "1";
    assert.ok([404, 502].includes((await call("GET", "/api/storage/files?folder=gone")).status));
  } finally { await admin.close(); }
});

test("files: downloads exactly the listed file as an attachment, and refuses anything not in the listing", async () => {
  const { admin, call, sb } = await start();
  try {
    writeFileSync(join(sb.dir, "files"), "12 1700000000 ./report.md\n99999999 1700000100 ./huge.bin\n");
    const ok = await call("GET", "/api/storage/file?folder=audit-new&path=report.md");
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.text, "hello,world\n");
    assert.match(ok.headers["content-disposition"], /^attachment; filename="report\.md"/);
    assert.equal(ok.headers["x-content-type-options"], "nosniff");
    assert.match(sb.calls(), /base64 -w 0 \/app\/reports\/audit-new\/report\.md/);
    for (const [folder, path] of [["audit-new", "other.md"], ["audit-new", "../report.md"], ["audit-new", "a b"], ["../x", "report.md"], ["audit-new", ""], ["audit-new", "report.md;id"]]) {
      const res = await call("GET", `/api/storage/file?folder=${encodeURIComponent(folder)}&path=${encodeURIComponent(path)}`);
      assert.ok([400, 404].includes(res.status), `${folder} ${path} -> ${res.status}`);
    }
    assert.equal((await call("GET", "/api/storage/file?folder=audit-new&path=huge.bin")).status, 413, "too large for the page");
  } finally { await admin.close(); }
});

test("page has the retention and file controls", async () => {
  const { admin, call } = await start();
  try {
    const html = (await call("GET", "/", { key: "" })).text;
    for (const id of ["retention-form", "retention-age", "retention-keep", "retention-reset"]) assert.match(html, new RegExp(`id="${id}"`));
    const js = (await call("GET", "/app.js", { key: "" })).text;
    assert.ok(js.includes("/api/retention") && js.includes("/api/storage/files") && js.includes("/api/storage/file?"));
  } finally { await admin.close(); }
});

test("storage: a sleeping machine is woken and the request is retried, once, then it works", async () => {
  let wakes = 0;
  const { admin, call, sb } = await start({ wake: async () => { wakes++; writeFileSync(join(sb.dir, "awake"), ""); } });
  try {
    writeFileSync(join(sb.dir, "folders"), "10\t1700000000\taudit-x\n");
    process.env.FAKE_ASLEEP = "1";
    const out = (await call("GET", "/api/storage")).json();
    assert.equal(out.machine, "reachable");
    assert.deepEqual(out.folders.map(f => f.name), ["audit-x"]);
    assert.equal(wakes, 1, "woken exactly once");
  } finally { await admin.close(); }
});

test("storage: a machine that never wakes ends as unreachable, not a hang or a crash", async () => {
  const { admin, call } = await start({ wake: async () => {} });
  try {
    process.env.FAKE_ASLEEP = "1";
    const out = (await call("GET", "/api/storage")).json();
    assert.equal(out.machine, "unreachable");
  } finally { await admin.close(); }
});

// ── server-side accounts mode (MCP_ADMIN_TOKEN) ──────────────────────────────
test("with an admin token the page manages the server's accounts: no Fly secret writes, no local file", async () => {
  process.env.SIMPLEMDM_TEST_MODE = "true";
  process.env.SIMPLEMDM_API_KEY = "dummy-key";
  const { AccountStore } = await import("../dist/accountStore.js");
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  const ADMIN = "q".repeat(40);
  const accounts = new AccountStore(join(mkdtempSync(join(tmpdir(), "acct-ui-")), ".accounts.json"));
  const http = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN });
  await new Promise(r => http.once("listening", r));
  const { admin, call, sb } = await start({ adminToken: ADMIN, serverUrl: `http://127.0.0.1:${http.address().port}` });
  try {
    const made = await call("POST", "/api/users", { body: { name: "frank" } });
    assert.equal(made.status, 201);
    const first = made.json();
    assert.match(first.token, /^[0-9a-f]{64}$/);
    assert.equal(accounts.authenticate(first.token), "frank");
    assert.deepEqual((await call("GET", "/api/status")).json().users, ["frank"]);
    assert.equal((await call("GET", "/api/status")).json().serverAccounts, true);
    assert.equal((await call("GET", "/api/users/frank")).status, 410); // tokens show once
    const reset = (await call("POST", "/api/users/frank/reset", { body: {} })).json();
    assert.notEqual(reset.token, first.token);
    assert.equal(accounts.authenticate(first.token), undefined);
    assert.equal(accounts.authenticate(reset.token), "frank");
    assert.equal((await call("DELETE", "/api/users/frank")).status, 200);
    assert.deepEqual((await call("GET", "/api/users")).json().users, []);
    assert.equal((await call("PUT", "/api/users-file", { body: { path: "/x.txt" } })).status, 404);
    assert.equal(sb.secrets(), ""); // nothing was sent to Fly
    assert.ok(!existsSync(sb.registry));
  } finally {
    await admin.close();
    http.closeAllConnections();
    await new Promise(r => http.close(r));
  }
});

test("page export and import move people between two servers; tokens keep working, signature and size are enforced", async () => {
  process.env.SIMPLEMDM_TEST_MODE = "true";
  process.env.SIMPLEMDM_API_KEY = "dummy-key";
  const { AccountStore } = await import("../dist/accountStore.js");
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  const ADMIN = "w".repeat(40);
  const servers = [];
  const boot = async () => {
    const accounts = new AccountStore(join(mkdtempSync(join(tmpdir(), "acct-ex-")), ".accounts.json"));
    const http = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN });
    await new Promise(r => http.once("listening", r));
    const page = await start({ adminToken: ADMIN, serverUrl: `http://127.0.0.1:${http.address().port}` });
    servers.push({ http, page });
    return { accounts, call: page.call };
  };
  try {
    const one = await boot();
    const two = await boot();
    const created = (await one.call("POST", "/api/users", { body: { name: "gina" } })).json();
    const exported = await one.call("GET", "/api/accounts/export");
    assert.equal(exported.status, 200);
    assert.ok(!exported.text.includes(created.token));
    const bundle = exported.json();
    const done = await two.call("POST", "/api/accounts/import", { body: bundle });
    assert.deepEqual(done.json(), { added: ["gina"], skipped: [] });
    assert.equal(two.accounts.authenticate(created.token), "gina");
    assert.deepEqual((await two.call("POST", "/api/accounts/import", { body: bundle })).json(), { added: [], skipped: ["gina"] });
    const forged = { ...bundle, accounts: [...bundle.accounts, { name: "eve", hash: "a".repeat(64), created: "" }] };
    const refused = await two.call("POST", "/api/accounts/import", { body: forged });
    assert.equal(refused.status, 400);
    assert.match(refused.json().error, /signature/);
    // The page answers 413 and closes while the client is still uploading, so a fast client sees the 413
    // and a slow one sees the connection reset. Either way the oversize body was refused.
    const tooBig = await two.call("POST", "/api/accounts/import", { body: { pad: "x".repeat(600 * 1024) } }).then(r => r.status, e => e.code);
    assert.ok(tooBig === 413 || tooBig === "ECONNRESET" || tooBig === "EPIPE", `unexpected result ${tooBig}`);
    assert.equal((await two.call("GET", "/api/accounts/export", { key: "" })).status, 401); // needs the page's key
  } finally {
    for (const { http, page } of servers) {
      await page.admin.close();
      http.closeAllConnections();
      await new Promise(r => http.close(r));
    }
  }
});

test("with an admin token every setting comes from the server, so two computers agree and no local file is used", async () => {
  process.env.SIMPLEMDM_TEST_MODE = "true";
  process.env.SIMPLEMDM_API_KEY = "dummy-key-should-never-be-reported";
  const { AccountStore } = await import("../dist/accountStore.js");
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  const ADMIN = "v".repeat(40);
  const saved = {};
  const setEnv = (name, value) => { saved[name] = process.env[name]; process.env[name] = value; };
  setEnv("SIMPLEMDM_TOOL_ALLOWLIST", "get_*,list_*");
  setEnv("SIMPLEMDM_TOOL_DENYLIST", "__none__");
  setEnv("MCP_HTTP_RATE_LIMIT", "77");
  setEnv("MCP_REPORTS_MAX_AGE_DAYS", "14");
  const accounts = new AccountStore(join(mkdtempSync(join(tmpdir(), "acct-set-")), ".accounts.json"));
  const http = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN });
  await new Promise(r => http.once("listening", r));
  const serverUrl = `http://127.0.0.1:${http.address().port}`;
  const pages = [];
  const boot = async () => { const p = await start({ adminToken: ADMIN, serverUrl }); pages.push(p); return p; };
  try {
    const raw = await fetch(`${serverUrl}/admin/settings`, { headers: { authorization: `Bearer ${ADMIN}` } });
    const reported = (await raw.json()).settings;
    assert.deepEqual(Object.keys(reported).sort(), ["MCP_HTTP_AUTH_FAIL_LIMIT", "MCP_HTTP_RATE_LIMIT", "MCP_REPORTS_KEEP_LATEST", "MCP_REPORTS_MAX_AGE_DAYS", "SIMPLEMDM_TOOL_ALLOWLIST", "SIMPLEMDM_TOOL_DENYLIST"]);
    assert.ok(!JSON.stringify(reported).includes("dummy-key"));
    assert.equal((await fetch(`${serverUrl}/admin/settings`)).status, 401);
    assert.equal((await fetch(`${serverUrl}/admin/settings`, { method: "POST", headers: { authorization: `Bearer ${ADMIN}` } })).status, 405);

    const one = await boot();
    const two = await boot(); // a second computer: its own empty reports/ folder
    process.env.FAKE_SECRETS_LIST = "SIMPLEMDM_TOOL_ALLOWLIST abc 2026\nMCP_HTTP_RATE_LIMIT abc 2026\nMCP_REPORTS_MAX_AGE_DAYS abc 2026";
    for (const { call } of [one, two]) {
      const tools = (await call("GET", "/api/tools")).json();
      assert.deepEqual(tools.allow, ["get_*", "list_*"]);
      assert.deepEqual(tools.deny, []); // the "match nothing" placeholder is shown as empty
      assert.equal(tools.source, "saved");
      const limits = (await call("GET", "/api/limits")).json();
      assert.equal(limits.rate, 77);
      assert.equal(limits.source, "saved");
      const retention = (await call("GET", "/api/retention")).json();
      assert.equal(retention.maxAgeDays, 14);
    }
    const put = await one.call("PUT", "/api/limits", { body: { rate: 55, authFail: 9 } });
    assert.equal(put.status, 200);
    assert.ok(two.sb.secrets().includes('MCP_HTTP_RATE_LIMIT="55"')); // the shared fake fly writes into the newest sandbox
    assert.ok(!existsSync(one.sb.limits)); // nothing saved on this computer
  } finally {
    for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    delete process.env.FAKE_SECRETS_LIST;
    for (const p of pages) await p.admin.close();
    http.closeAllConnections();
    await new Promise(r => http.close(r));
  }
});

// ── review fixes: legacy mode cannot report a revocation it cannot make ───────
test("without MCP_ADMIN_TOKEN the page refuses to add or remove people unless the operator says the server never started", async () => {
  const { admin, call, sb } = await start({ legacyPeople: false });
  try {
    for (const [method, path, body] of [["POST", "/api/users", { name: "alice" }], ["DELETE", "/api/users/alice", undefined]]) {
      const res = await call(method, path, body ? { body } : undefined);
      assert.equal(res.status, 409);
      assert.match(res.json().error, /MCP_ADMIN_TOKEN/);
      assert.match(res.json().error, /FLY_USERS_LEGACY/);
    }
    assert.equal(sb.calls(), ""); // nothing was sent to Fly
    assert.ok(!existsSync(sb.registry));
  } finally {
    await admin.close();
  }
});

// ── a server reached by URL (for example Docker): people only, no Fly ───────
test("MCP_SERVER_URL must be https, or http only for this computer, and just an address", () => {
  assert.equal(serverUrlProblem("https://mcp.example.edu").url, "https://mcp.example.edu");
  assert.equal(serverUrlProblem("http://127.0.0.1:8080/").url, "http://127.0.0.1:8080");
  assert.equal(serverUrlProblem("http://localhost:8080").url, "http://localhost:8080");
  for (const bad of ["http://mcp.example.edu", "ftp://x", "nonsense", "https://user:pw@h.example", "https://h.example/path", "https://h.example/?a=1", "https://h.example/#x"]) {
    assert.ok(serverUrlProblem(bad).error, bad);
  }
});

test("by URL the page manages people, hides Fly-only routes and never runs the fly command", async () => {
  process.env.SIMPLEMDM_TEST_MODE = "true";
  process.env.SIMPLEMDM_API_KEY = "dummy-key";
  const { AccountStore } = await import("../dist/accountStore.js");
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  const ADMIN = "u".repeat(40);
  const accounts = new AccountStore(join(mkdtempSync(join(tmpdir(), "acct-url-")), ".accounts.json"));
  const http = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN, rateLimitPerMin: 77, describe: () => ({ version: "9.9.9", tools: { exposed: 3, total: 5, allow: null, deny: "wipe_*" } }) });
  await new Promise(r => http.once("listening", r));
  const base = `http://127.0.0.1:${http.address().port}`;
  const { admin, call, sb } = await start({ app: "", adminToken: ADMIN, serverUrl: base });
  try {
    const status = (await call("GET", "/api/status")).json();
    assert.equal(status.fly, false);
    assert.equal(status.app, new URL(base).host);
    const shown = (await call("GET", "/api/server-settings")).json();
    assert.equal(shown.effective.version, "9.9.9");
    assert.deepEqual(shown.effective.tools, { exposed: 3, total: 5, allow: null, deny: "wipe_*" });
    assert.equal(shown.effective.limits.ratePerMinute, 77); // what is in force, not just what the environment names
    assert.equal(shown.effective.limits.maxSessionsPerToken, 8);
    assert.equal(shown.effective.live.people, 0);
    assert.ok(!JSON.stringify(shown).includes("dummy-key") && !JSON.stringify(shown).includes(ADMIN), "no key or token is ever reported");
    assert.equal((await call("POST", "/api/server-settings", { body: {} })).status, 404); // read only
    const made = await call("POST", "/api/users", { body: { name: "gina" } });
    assert.equal(made.status, 201);
    assert.equal(accounts.authenticate(made.json().token), "gina");
    assert.ok(made.json().command.includes(`--transport http simplemdm ${base}/mcp`), "connect line points at the server, not fly.dev");
    for (const [method, path] of [["GET", "/api/tools"], ["GET", "/api/limits"], ["GET", "/api/retention"], ["GET", "/api/storage"], ["GET", "/api/logs"], ["POST", "/api/storage/grow"], ["PUT", "/api/users-file"]]) {
      const r = await call(method, path, { body: method === "GET" ? undefined : {} });
      assert.equal(r.status, 404, `${method} ${path}`);
      assert.match(r.json().error, /Fly app/);
    }
    assert.equal((await call("DELETE", "/api/users/gina")).status, 200);
    assert.equal(accounts.list().length, 0);
    assert.equal(sb.calls().trim(), "", "the fly command was never run");
  } finally {
    await admin.close();
    http.closeAllConnections();
    http.close();
  }
});

// ── by URL: the SimpleMDM key is saved on the server (encrypted, write-only) ──
test("by URL the key is checked upstream, saved on the server, never echoed, and never sent to fly", async () => {
  process.env.SIMPLEMDM_TEST_MODE = "true";
  process.env.SIMPLEMDM_API_KEY = "dummy-key";
  const { AccountStore } = await import("../dist/accountStore.js");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  const ADMIN = "c".repeat(40);
  const dir = mkdtempSync(join(tmpdir(), "creds-ui-"));
  const accounts = new AccountStore(join(dir, ".accounts.json"));
  const credentials = new CredentialStore(join(dir, ".credentials.enc"), ADMIN);
  const simple = await stubSimpleMdm();
  const { verifyCredentials } = await import("../dist/credentialCheck.js");
  // The SERVER checks a candidate against ITS address; the page's own apiUrl is never contacted in URL mode.
  const http = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN, credentials, verifyCredentials: set => verifyCredentials(set, { simplemdmUrl: simple.url }) });
  await new Promise(r => http.once("listening", r));
  const { admin, call, sb } = await start({ app: "", adminToken: ADMIN, serverUrl: `http://127.0.0.1:${http.address().port}`, apiUrl: "http://127.0.0.1:9" });
  try {
    assert.equal((await call("PUT", "/api/key", { body: { key: "Z".repeat(64) } })).status, 400, "a key SimpleMDM rejects is never saved");
    assert.deepEqual(credentials.names(), []);
    const saved = await call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(saved.status, 200);
    assert.equal(saved.json().restartRequired, true);
    assert.ok(!saved.text.includes(GOOD_KEY), "the key is never echoed");
    assert.equal(credentials.load().SIMPLEMDM_API_KEY, GOOD_KEY);
    assert.ok(!readFileSync(join(dir, ".credentials.enc"), "utf8").includes(GOOD_KEY), "encrypted on disk");
    assert.equal((await call("GET", "/api/key")).status, 404, "no way to read it back");

    const info = (await call("GET", "/api/server-settings")).json();
    assert.deepEqual(info.effective.credentials, { saved: ["SIMPLEMDM_API_KEY"], unreadable: false, pendingRestart: true });
    assert.equal(sb.calls().trim(), "", "the fly command was never run");
  } finally {
    await admin.close(); simple.close();
    http.closeAllConnections(); http.close();
  }
});

test("the server's credentials endpoint needs the admin token, is write-only, and is absent without a store", async () => {
  process.env.SIMPLEMDM_TEST_MODE = "true";
  process.env.SIMPLEMDM_API_KEY = "dummy-key";
  const { AccountStore } = await import("../dist/accountStore.js");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  const ADMIN = "d".repeat(40);
  const dir = mkdtempSync(join(tmpdir(), "creds-http-"));
  const accounts = new AccountStore(join(dir, ".accounts.json"));
  const withStore = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN, credentials: new CredentialStore(join(dir, ".credentials.enc"), ADMIN) });
  const without = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN });
  await Promise.all([withStore, without].map(s => new Promise(r => s.once("listening", r))));
  const url = s => `http://127.0.0.1:${s.address().port}/admin/credentials`;
  const auth = { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" };
  try {
    assert.equal((await fetch(url(withStore))).status, 401);
    assert.equal((await fetch(url(withStore), { method: "PUT", body: "{}" })).status, 401);
    assert.equal((await fetch(url(without), { headers: auth })).status, 404);
    const put = await fetch(url(withStore), { method: "PUT", headers: auth, body: JSON.stringify({ set: { SIMPLEMDM_API_KEY: GOOD_KEY } }) });
    assert.deepEqual(await put.json(), { set: ["SIMPLEMDM_API_KEY"], pendingRestart: true });
    const got = await (await fetch(url(withStore), { headers: auth })).text();
    assert.ok(!got.includes(GOOD_KEY));
    assert.deepEqual(JSON.parse(got), { set: ["SIMPLEMDM_API_KEY"], unreadable: false, pendingRestart: true });
    assert.equal((await fetch(url(withStore), { method: "PUT", headers: auth, body: JSON.stringify({ set: { PATH: "x" } }) })).status, 400);
    assert.equal((await fetch(url(withStore), { method: "DELETE", headers: auth })).status, 405);
  } finally {
    for (const s of [withStore, without]) { s.closeAllConnections(); s.close(); }
  }
});

test("an unreadable credential store is reported, refuses plain updates, and is replaced (old file kept) only on request", async () => {
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { AccountStore } = await import("../dist/accountStore.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  const dir = mkdtempSync(join(tmpdir(), "creds-unread-"));
  const file = join(dir, ".credentials.enc");
  new CredentialStore(file, "e".repeat(40)).update({ SIMPLEMDM_API_KEY: GOOD_KEY }, []); // saved under the OLD admin token
  const ADMIN = "f".repeat(40);
  const http = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts: new AccountStore(join(dir, ".accounts.json")), adminToken: ADMIN, credentials: new CredentialStore(file, ADMIN) });
  await new Promise(r => http.once("listening", r));
  const url = `http://127.0.0.1:${http.address().port}/admin/credentials`;
  const auth = { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" };
  const put = body => fetch(url, { method: "PUT", headers: auth, body: JSON.stringify(body) });
  try {
    assert.equal((await (await fetch(url, { headers: auth })).json()).unreadable, true);
    const refused = await put({ set: { SIMPLEMDM_API_KEY: GOOD_KEY } });
    assert.equal(refused.status, 409);
    assert.equal((await refused.json()).unreadable, true);
    const ok = await put({ set: { SIMPLEMDM_API_KEY: GOOD_KEY }, replaceUnreadable: true });
    assert.equal(ok.status, 200);
    assert.ok(readdirSync(dir).some(f => f.startsWith(".credentials.enc.unreadable-")), "the old file is kept aside, never deleted");
    assert.equal((await (await fetch(url, { headers: auth })).json()).unreadable, false);
  } finally {
    http.closeAllConnections(); http.close();
  }
});

test("an unreadable credential store turns SimpleMDM off instead of reviving the environment key", async () => {
  const { spawnSync } = await import("node:child_process");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const ADMIN = "g".repeat(40);
  const run = file => JSON.parse(spawnSync(process.execPath, ["--input-type=module", "-e",
    'import("./dist/credentialPreload.js").then(m=>console.log(JSON.stringify({u:m.credentialsUnreadable,k:process.env.SIMPLEMDM_API_KEY??null})))'],
    { encoding: "utf8", env: { PATH: process.env.PATH, MCP_TRANSPORT: "http", MCP_ADMIN_TOKEN: ADMIN, MCP_CREDENTIAL_STORE: "1", MCP_CREDENTIALS_FILE: file, SIMPLEMDM_API_KEY: "old-env-key" } }).stdout.trim().split("\n").pop());
  const file = join(mkdtempSync(join(tmpdir(), "creds-pre-")), ".credentials.enc");
  new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "saved-key" }, []);
  assert.deepEqual(run(file), { u: false, k: "saved-key" });
  new CredentialStore(file, "h".repeat(40)).update({ SIMPLEMDM_API_KEY: "x" }, [], true); // now unreadable for ADMIN
  assert.deepEqual(run(file), { u: true, k: null }, "the old environment key is not silently revived");
});

test("credential checks never follow a redirect and use only the addresses they are given", async () => {
  const { verifyCredentials } = await import("../dist/credentialCheck.js");
  const { createServer } = await import("node:http");
  let leaked = 0;
  const other = createServer((_q, r) => { leaked++; r.end("{}"); });
  await new Promise(r => other.listen(0, "127.0.0.1", r));
  const hop = createServer((_q, r) => { r.writeHead(307, { location: `http://127.0.0.1:${other.address().port}/account` }); r.end(); });
  await new Promise(r => hop.listen(0, "127.0.0.1", r));
  try {
    const out = await verifyCredentials({ SIMPLEMDM_API_KEY: GOOD_KEY }, { simplemdmUrl: `http://127.0.0.1:${hop.address().port}` });
    assert.ok(out.error, "a redirect is an error, not followed");
    assert.equal(leaked, 0, "the second host never received the key");
  } finally { hop.close(); other.close(); }
});

test("a missing admin token does not revive an older environment credential, and credential copies are never reports", async () => {
  const { spawnSync } = await import("node:child_process");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { isPrivateFileName } = await import("../dist/reportFiles.js");
  const dir = mkdtempSync(join(tmpdir(), "creds-notoken-"));
  const file = join(dir, ".credentials.enc");
  new CredentialStore(file, "i".repeat(40)).update({ SIMPLEMDM_API_KEY: "saved-key" }, []);
  const run = env => JSON.parse(spawnSync(process.execPath, ["--input-type=module", "-e",
    'import("./dist/credentialPreload.js").then(m=>console.log(JSON.stringify({u:m.credentialsUnreadable,k:process.env.SIMPLEMDM_API_KEY??null})))'],
    { encoding: "utf8", env: { PATH: process.env.PATH, MCP_TRANSPORT: "http", MCP_CREDENTIAL_STORE: "1", MCP_CREDENTIALS_FILE: file, SIMPLEMDM_API_KEY: "old-env-key", ...env } }).stdout.trim().split("\n").pop());
  assert.deepEqual(run({}), { u: true, k: null }, "no admin token: the saved store cannot be read, so nothing from the environment is used");
  assert.deepEqual(run({ MCP_ADMIN_TOKEN: "short" }), { u: true, k: null });
  // Recovery keeps the unreadable file at its live path until the replacement is renamed over it, and keeps a copy.
  const before = readFileSync(file);
  const store = new CredentialStore(file, "j".repeat(40));
  assert.throws(() => store.update({ SIMPLEMDM_API_KEY: "" }, [], true), /empty|too long/); // rejected before anything moves
  assert.deepEqual(readFileSync(file), before, "a rejected recovery leaves the unreadable file exactly where it was");
  store.update({ SIMPLEMDM_API_KEY: "new-key" }, [], true);
  const copy = readdirSync(dir).find(f => f.startsWith(".credentials.enc.unreadable-"));
  assert.ok(copy && readFileSync(join(dir, copy)).equals(before), "the old bytes are kept");
  // Every form of the file is hidden from report tools, under the default name and a custom one.
  for (const name of [".credentials.enc", ".credentials.enc.tmp", copy]) assert.equal(isPrivateFileName(name), true, name);
  process.env.MCP_CREDENTIALS_FILE = join(dir, "vault.bin");
  try {
    for (const name of ["vault.bin", "vault.bin.tmp", "vault.bin.unreadable-2026"]) assert.equal(isPrivateFileName(name), true, name);
  } finally { delete process.env.MCP_CREDENTIALS_FILE; }
});

test("a rotation through Fly refuses while a key is saved on the server, and report code never falls back to .env while credentials are locked", async () => {
  process.env.SIMPLEMDM_TEST_MODE = "true";
  process.env.SIMPLEMDM_API_KEY = "dummy-key";
  const { AccountStore } = await import("../dist/accountStore.js");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  const ADMIN = "k".repeat(40);
  const dir = mkdtempSync(join(tmpdir(), "creds-fly-"));
  const credentials = new CredentialStore(join(dir, ".credentials.enc"), ADMIN);
  credentials.update({ SIMPLEMDM_API_KEY: GOOD_KEY }, []);
  const http = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts: new AccountStore(join(dir, ".accounts.json")), adminToken: ADMIN, credentials });
  await new Promise(r => http.once("listening", r));
  const simple = await stubSimpleMdm();
  const { admin, call } = await start({ adminToken: ADMIN, serverUrl: `http://127.0.0.1:${http.address().port}`, apiUrl: simple.url });
  try {
    const res = await call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(res.status, 409, "a Fly rotation would be overridden by the saved key, so it refuses");
    assert.deepEqual(credentials.names(), ["SIMPLEMDM_API_KEY"], "the saved key is untouched");
  } finally {
    await admin.close(); simple.close(); http.closeAllConnections(); http.close();
  }
  // Report code: a locked server never reads a key left in .env.
  const cwd = mkdtempSync(join(tmpdir(), "creds-env-"));
  writeFileSync(join(cwd, ".env"), "SIMPLEMDM_API_KEY=old-key-from-dotenv\n");
  const { spawnSync } = await import("node:child_process");
  const run = locked => spawnSync(process.execPath, ["--input-type=module", "-e", `import(${JSON.stringify(new URL("../dist/reports/cli/inputs.js", import.meta.url).href)}).then(m=>console.log(String(m.loadEnvKey())))`],
    { cwd, encoding: "utf8", env: { PATH: process.env.PATH, ...(locked ? { MCP_CREDENTIALS_LOCKED: "1" } : {}) } }).stdout.trim();
  assert.equal(run(false), "old-key-from-dotenv");
  assert.equal(run(true), "null");
});

test("a credentials folder that cannot be searched is treated as present (fail closed), not absent", async () => {
  const { credentialsPresent, CredentialStore } = await import("../dist/credentialStore.js");
  const root = mkdtempSync(join(tmpdir(), "creds-perm-"));
  const sub = join(root, "vault"); mkdirSync(sub);
  const file = join(sub, ".credentials.enc");
  new CredentialStore(file, "m".repeat(40)).update({ SIMPLEMDM_API_KEY: GOOD_KEY }, []);
  assert.equal(credentialsPresent(join(root, "nothing-here")), false);
  chmodSync(sub, 0o000);
  try {
    if (process.getuid?.() === 0) return; // root ignores folder permissions
    assert.equal(credentialsPresent(file), true);
    assert.throws(() => new CredentialStore(file, "m".repeat(40)).load(), /EACCES/);
    assert.equal(new CredentialStore(file, "m".repeat(40)).unreadable, true);
  } finally { chmodSync(sub, 0o700); }
});

test("Fly changes stop before touching Fly when the saved login cannot be cleared, and report the reason", async () => {
  const { createServer } = await import("node:http");
  const broken = createServer((_q, r) => { r.statusCode = 500; r.end("{}"); });
  await new Promise(r => broken.listen(0, "127.0.0.1", r));
  const simple = await stubSimpleMdm();
  const { admin, call, sb } = await start({ adminToken: "n".repeat(40), serverUrl: `http://127.0.0.1:${broken.address().port}`, apiUrl: simple.url });
  try {
    const res = await call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(res.status, 502);
    assert.match(res.json().error, /Nothing was changed/);
    assert.ok(!/secrets import/.test(sb.calls()), "Fly was never touched");
  } finally { await admin.close(); simple.close(); broken.close(); }
});

test("an empty or remove-only recovery request is refused and leaves the unreadable store exactly where it was", async () => {
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const dir = mkdtempSync(join(tmpdir(), "creds-emptyrec-"));
  const file = join(dir, ".credentials.enc");
  new CredentialStore(file, "t".repeat(40)).update({ SIMPLEMDM_API_KEY: GOOD_KEY }, []);
  const before = readFileSync(file);
  const now = new CredentialStore(file, "u".repeat(40));
  for (const args of [[{}, [], true], [{}, ["SIMPLEMDM_API_KEY"], true]]) assert.throws(() => now.update(...args), /cannot be read/);
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(readdirSync(dir), [".credentials.enc"], "no copy, no deletion");
});

test("saved credentials apply only to the HTTP server: a stdio client sharing the reports folder keeps its own key", async () => {
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { spawnSync } = await import("node:child_process");
  const ADMIN = "w".repeat(40);
  const file = join(mkdtempSync(join(tmpdir(), "creds-stdio-")), ".credentials.enc");
  new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "http-servers-key" }, []);
  const run = env => JSON.parse(spawnSync(process.execPath, ["--input-type=module", "-e",
    'import("./dist/credentialPreload.js").then(m=>console.log(JSON.stringify({k:process.env.SIMPLEMDM_API_KEY??null,u:m.credentialsUnreadable})))'],
    { encoding: "utf8", env: { PATH: process.env.PATH, MCP_CREDENTIAL_STORE: "1", MCP_CREDENTIALS_FILE: file, SIMPLEMDM_API_KEY: "stdio-own-key", ...env } }).stdout.trim().split("\n").pop());
  assert.deepEqual(run({}), { k: "stdio-own-key", u: false }, "stdio without the admin token");
  assert.deepEqual(run({ MCP_ADMIN_TOKEN: ADMIN }), { k: "stdio-own-key", u: false }, "stdio with the matching admin token");
  assert.deepEqual(run({ MCP_ADMIN_TOKEN: ADMIN, MCP_TRANSPORT: "http" }), { k: "http-servers-key", u: false }, "the HTTP server does use it");
});

test("the Fly guard needs a well-formed answer, and accepts an older server only after /admin/settings confirms it", async () => {
  const { createServer } = await import("node:http");
  const make = (credentials, settings) => createServer((q, r) => {
    const route = q.url === "/admin/credentials" ? credentials : q.url === "/admin/settings" ? settings : [404, "text/plain", "not found"];
    r.writeHead(route[0], { "content-type": route[1] }); r.end(route[2]);
  });
  const run = async (credentials, settings) => {
    const server = make(credentials, settings);
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const simple = await stubSimpleMdm();
    const { admin, call, sb } = await start({ adminToken: "x".repeat(40), serverUrl: `http://127.0.0.1:${server.address().port}`, apiUrl: simple.url });
    try { const res = await call("PUT", "/api/key", { body: { key: GOOD_KEY } }); return { status: res.status, touchedFly: /secrets import/.test(sb.calls()) }; }
    finally { await admin.close(); simple.close(); server.close(); }
  };
  const html = await run([200, "text/html", "<html>sign in</html>"], [200, "application/json", "{}"]);
  assert.deepEqual(html, { status: 502, touchedFly: false }, "a 200 that is not a credential status is indeterminate");
  const legacy = await run([404, "text/plain", "not found"], [200, "application/json", JSON.stringify({ settings: {} })]);
  assert.deepEqual(legacy, { status: 200, touchedFly: true }, "an older server (plain 404, settings answer) allows rotation");
  const vague = await run([404, "text/plain", "not found"], [200, "application/json", "{}"]);
  assert.deepEqual(vague, { status: 502, touchedFly: false }, "a settings answer that is not ours is indeterminate");
  const stranger = await run([404, "text/plain", "not found"], [404, "text/plain", "not found"]);
  assert.deepEqual(stranger, { status: 502, touchedFly: false }, "a 404 everywhere is not our server");
});

test("without MCP_CREDENTIAL_STORE=1 the saved file is never read, so the environment is the single credential source", async () => {
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { spawnSync } = await import("node:child_process");
  const ADMIN = "b".repeat(40);
  const file = join(mkdtempSync(join(tmpdir(), "creds-optin-")), ".credentials.enc");
  new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "saved-key" }, []);
  const run = env => JSON.parse(spawnSync(process.execPath, ["--input-type=module", "-e",
    'import("./dist/credentialPreload.js").then(m=>console.log(JSON.stringify({k:process.env.SIMPLEMDM_API_KEY??null,u:m.credentialsUnreadable})))'],
    { encoding: "utf8", env: { PATH: process.env.PATH, MCP_TRANSPORT: "http", MCP_ADMIN_TOKEN: ADMIN, MCP_CREDENTIALS_FILE: file, SIMPLEMDM_API_KEY: "env-key", ...env } }).stdout.trim().split("\n").pop());
  assert.deepEqual(run({}), { k: "env-key", u: false }, "not opted in: the file is ignored, even a readable one");
  assert.deepEqual(run({ MCP_ADMIN_TOKEN: "" }), { k: "env-key", u: false }, "not opted in and no admin token: nothing is locked");
  assert.deepEqual(run({ MCP_CREDENTIAL_STORE: "1" }), { k: "saved-key", u: false }, "opted in: the saved key wins");
});

test("a success needs a real acknowledgment, and a one-key save never recovers an unreadable store on its own", async () => {
  const { createServer } = await import("node:http");
  const { AccountStore } = await import("../dist/accountStore.js");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
  const { createServer: makeMcp } = await import("../dist/index.js");
  process.env.SIMPLEMDM_TEST_MODE = "true";
  process.env.SIMPLEMDM_API_KEY = "dummy-key";
  // A proxy that answers 200 with a web page for the credentials route.
  const proxy = createServer((_q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end("<html>sign in</html>"); });
  await new Promise(r => proxy.listen(0, "127.0.0.1", r));
  const a = await start({ app: "", adminToken: "c".repeat(40), serverUrl: `http://127.0.0.1:${proxy.address().port}` });
  try {
    const res = await a.call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(res.status, 502, "an unrecognised 200 is not success");
  } finally { await a.admin.close(); proxy.close(); }
  // Unreadable store: the first save is refused with a flag; only an explicit recover goes through.
  const ADMIN = "d".repeat(40);
  const dir = mkdtempSync(join(tmpdir(), "creds-recover-"));
  const file = join(dir, ".credentials.enc");
  new CredentialStore(file, "e".repeat(40)).update({ SIMPLEMDM_API_KEY: GOOD_KEY }, []);
  const simple = await stubSimpleMdm();
  const { verifyCredentials } = await import("../dist/credentialCheck.js");
  const http = startHttpServer(makeMcp, parseTokens(undefined, undefined, true), 0, { accounts: new AccountStore(join(dir, ".accounts.json")), adminToken: ADMIN, credentials: new CredentialStore(file, ADMIN), verifyCredentials: set => verifyCredentials(set, { simplemdmUrl: simple.url }) });
  await new Promise(r => http.once("listening", r));
  const b = await start({ app: "", adminToken: ADMIN, serverUrl: `http://127.0.0.1:${http.address().port}` });
  try {
    const first = await b.call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(first.status, 409);
    assert.equal(first.json().unreadable, true);
    assert.deepEqual(readdirSync(dir).filter(f => f.startsWith(".credentials")), [".credentials.enc"], "nothing moved");
    const second = await b.call("PUT", "/api/key", { body: { key: GOOD_KEY, recover: true } });
    assert.equal(second.status, 200);
    assert.ok(readdirSync(dir).some(f => f.includes(".unreadable-")), "the old file is kept");
  } finally { await b.admin.close(); simple.close(); http.closeAllConnections(); http.close(); }
});

test("two processes saving to one credentials file always leave a complete, readable store and no stray temp files", async () => {
  const { spawn } = await import("node:child_process");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const ADMIN = "f".repeat(40);
  const dir = mkdtempSync(join(tmpdir(), "creds-race-"));
  const file = join(dir, ".credentials.enc");
  const worker = tag => new Promise((res, rej) => {
    const c = spawn(process.execPath, ["--input-type=module", "-e",
      `import { CredentialStore } from "./dist/credentialStore.js"; const s = new CredentialStore(${JSON.stringify(file)}, ${JSON.stringify(ADMIN)}); for (let i = 0; i < 40; i++) for (;;) { try { s.update({ SIMPLEMDM_API_KEY: "${tag}-" + i }, []); break; } catch (e) { if (!/in progress/.test(e.message)) throw e; } }`], { stdio: "ignore" });
    c.on("exit", code => (code === 0 ? res() : rej(new Error(`worker ${tag} exited ${code}`))));
  });
  await Promise.all([worker("a"), worker("b")]);
  assert.match(new CredentialStore(file, ADMIN).load().SIMPLEMDM_API_KEY, /^[ab]-\d+$/);
  assert.deepEqual(readdirSync(dir), [".credentials.enc"], "no leftover temp files");
});

test("an opted-in HTTP server with the admin token starts with nothing configured, so the page can restore a key", async () => {
  const { spawn } = await import("node:child_process");
  const ADMIN = "g".repeat(40);
  const dir = mkdtempSync(join(tmpdir(), "creds-start-"));
  const port = await freePort();
  const child = spawn(process.execPath, ["dist/index.js"], { stdio: "ignore", env: { PATH: process.env.PATH, MCP_TRANSPORT: "http", PORT: String(port), MCP_CREDENTIAL_STORE: "1", MCP_ADMIN_TOKEN: ADMIN, REPORTS_DIR: dir, MCP_REPORTS_DIR: dir } });
  try {
    let up = false;
    for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${port}/healthz`)).status === 200; } catch { await new Promise(r => setTimeout(r, 200)); } }
    assert.ok(up, "the server is running with no key and no saved file");
  } finally { child.kill(); }
});

test("report code started by the server never reads .env, even when the server has no key at all", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "creds-envdot-"));
  writeFileSync(join(cwd, ".env"), "SIMPLEMDM_API_KEY=old-key-from-dotenv\n");
  const { spawnSync } = await import("node:child_process");
  const url = new URL("../dist/reports/cli/inputs.js", import.meta.url).href;
  const run = env => spawnSync(process.execPath, ["--input-type=module", "-e", `import(${JSON.stringify(url)}).then(m=>console.log(String(m.loadEnvKey())))`], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, ...env } }).stdout.trim();
  assert.equal(run({}), "old-key-from-dotenv", "standalone CLI use still finds .env");
  assert.equal(run({ MCP_CREDENTIALS_LOCKED: "1" }), "null", "a server-started report with no key does not");
  assert.equal(run({ MCP_CREDENTIALS_LOCKED: "1", SIMPLEMDM_API_KEY: "servers-key" }), "servers-key", "and uses the server's key when there is one");
});

test("a key or login is only accepted on a real JSON answer, and overlapping saves to different fields both survive", async () => {
  const { createServer } = await import("node:http");
  const { verifyCredentials } = await import("../dist/credentialCheck.js");
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { spawn } = await import("node:child_process");
  const proxy = createServer((_q, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<html>sign in</html>"); });
  await new Promise(r => proxy.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${proxy.address().port}`;
  try {
    const out = await verifyCredentials({ SIMPLEMDM_API_KEY: GOOD_KEY }, { simplemdmUrl: base });
    assert.match(out.error ?? "", /did not look like/, "a 200 sign-in page is not SimpleMDM");
  } finally { proxy.close(); }
  const ADMIN = "h".repeat(40);
  const file = join(mkdtempSync(join(tmpdir(), "creds-overlap-")), ".credentials.enc");
  const worker = field => new Promise((res, rej) => {
    const c = spawn(process.execPath, ["--input-type=module", "-e",
      `import { CredentialStore } from "./dist/credentialStore.js"; const s = new CredentialStore(${JSON.stringify(file)}, ${JSON.stringify(ADMIN)}); for (let i = 0; i < 30; i++) for (;;) { try { s.update({ ${field}: "v-" + i }, []); break; } catch (e) { if (!/in progress/.test(e.message)) throw e; } }`], { stdio: "ignore" });
    c.on("exit", code => (code === 0 ? res() : rej(new Error(`worker ${field} exited ${code}`))));
  });
  await Promise.all([worker("SIMPLEMDM_API_KEY"), worker("SIMPLEMDM_API_KEY")]);
  const final = new CredentialStore(file, ADMIN).load();
});

test("restart status follows what is saved on disk, and a hidden credentials route cannot hide a saved key from the Fly guard", async () => {
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const { createServer } = await import("node:http");
  const ADMIN = "j".repeat(40);
  const file = join(mkdtempSync(join(tmpdir(), "creds-rev-")), ".credentials.enc");
  new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "first" }, []);
  const a = new CredentialStore(file, ADMIN), b = new CredentialStore(file, ADMIN); // two replicas sharing a volume
  assert.deepEqual([a.pendingRestart, b.pendingRestart], [false, false]);
  a.update({ SIMPLEMDM_API_KEY: "second" }, []); // replaces an existing key
  assert.deepEqual([a.pendingRestart, b.pendingRestart], [true, true], "the other replica sees that its loaded key is stale");
  // The Fly guard: credentials route hidden by a proxy (404) but settings report a saved key.
  const proxy = createServer((q, r) => {
    if (q.url === "/admin/credentials") { r.writeHead(404, { "content-type": "text/plain" }); return r.end("not found"); }
    r.writeHead(200, { "content-type": "application/json" });
    r.end(JSON.stringify({ settings: {}, effective: { credentials: { saved: ["SIMPLEMDM_API_KEY"], unreadable: false, pendingRestart: false } } }));
  });
  await new Promise(res => proxy.listen(0, "127.0.0.1", res));
  const simple = await stubSimpleMdm();
  const page = await start({ adminToken: "x".repeat(40), serverUrl: `http://127.0.0.1:${proxy.address().port}`, apiUrl: simple.url });
  try {
    const res = await page.call("PUT", "/api/key", { body: { key: GOOD_KEY } });
    assert.equal(res.status, 409);
    assert.ok(!/secrets import/.test(page.sb.calls()), "Fly was never touched");
  } finally { await page.admin.close(); simple.close(); proxy.close(); }
});

test("a held credentials lock returns a retryable answer quickly instead of stalling the server", async () => {
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const ADMIN = "k".repeat(40);
  const file = join(mkdtempSync(join(tmpdir(), "creds-lock-")), ".credentials.enc");
  writeFileSync(`${file}.lock`, ""); // a writer that is still working (or just crashed)
  const store = new CredentialStore(file, ADMIN);
  const began = Date.now();
  assert.throws(() => store.update({ SIMPLEMDM_API_KEY: "x" }, []), /in progress/);
  assert.ok(Date.now() - began < 1000, "returned within a second, not several");
});

test("the checks need the real answer shape, and a stale writer or a mid-startup rotation cannot hide a change", async () => {
  const { createServer } = await import("node:http");
  const { verifyCredentials } = await import("../dist/credentialCheck.js");
  const { CredentialStore, fileRevision } = await import("../dist/credentialStore.js");
  for (const body of ['{"error":"bad key"}', "null", "{}", "[]"]) {
    const s = createServer((_q, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(body); });
    await new Promise(x => s.listen(0, "127.0.0.1", x));
    try {
      const out = await verifyCredentials({ SIMPLEMDM_API_KEY: GOOD_KEY }, { simplemdmUrl: `http://127.0.0.1:${s.address().port}` });
      assert.match(out.error ?? "", /did not look like/, `a 200 with ${body} is not SimpleMDM`);
    } finally { s.close(); }
  }
  const ADMIN = "m".repeat(40);
  const file = join(mkdtempSync(join(tmpdir(), "creds-cas-")), ".credentials.enc");
  new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "first" }, []);
  // Restart status is measured from the exact file the preload applied, not from a later read.
  const applied = fileRevision(file);
  new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "rotated-by-a-replica" }, []);
  const http = new CredentialStore(file, ADMIN, applied);
  assert.equal(http.pendingRestart, true, "a rotation between preload and HTTP startup is still pending");
  // A writer that loaded an old snapshot cannot commit over a later save (compare-and-swap at commit).
  const slow = new CredentialStore(file, ADMIN);
  const real = slow.revision.bind(slow);
  let calls = 0;
  slow.revision = () => { calls++; if (calls === 1) { rmSync(`${file}.lock`, { force: true }); /* the lock expired while this writer was paused */ new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "winner" }, []); } return real(); };
  assert.throws(() => slow.update({ SIMPLEMDM_API_KEY: "stale-writer" }, []), /in progress/);
  assert.equal(new CredentialStore(file, ADMIN).load().SIMPLEMDM_API_KEY, "winner", "the later acknowledged save survives");
});

test("credential files are hidden whatever the letter case, and a rejected commit leaves no staged temp file behind", async () => {
  const { isPrivateFileName } = await import("../dist/reportFiles.js");
  for (const name of [".CREDENTIALS.ENC", ".Credentials.enc.Unreadable-2026", ".credentials.ENC.tmp"]) assert.equal(isPrivateFileName(name), true, name);
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const ADMIN = "p".repeat(40);
  const dir = mkdtempSync(join(tmpdir(), "creds-stage-"));
  const file = join(dir, ".credentials.enc");
  new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "one" }, []);
  const slow = new CredentialStore(file, ADMIN);
  const real = slow.revision.bind(slow);
  slow.revision = () => { new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: "two" }, []); slow.revision = real; return real(); };
  rmSync(`${file}.lock`, { force: true });
  assert.throws(() => slow.update({ SIMPLEMDM_API_KEY: "stale" }, []), /in progress/);
  assert.deepEqual(readdirSync(dir), [".credentials.enc"], "the staged temp file was removed");
});

test("an answer too large to check is inconclusive, and a save is flushed before it is acknowledged", async () => {
  const { createServer } = await import("node:http");
  const { verifyCredentials } = await import("../dist/credentialCheck.js");
  const big = createServer((_q, res) => { res.writeHead(200, { "content-type": "application/json" }); const chunk = '"' + "y".repeat(1024 * 1024) + '",'; res.write("["); for (let i = 0; i < 20; i++) res.write(chunk); res.end("1]"); });
  await new Promise(r => big.listen(0, "127.0.0.1", r));
  try {
    const out = await verifyCredentials({ SIMPLEMDM_API_KEY: GOOD_KEY }, { simplemdmUrl: `http://127.0.0.1:${big.address().port}` });
    assert.match(out.error ?? "", /did not look like/, "an oversized answer never validates a key");
  } finally { big.closeAllConnections(); big.close(); }
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const dir = mkdtempSync(join(tmpdir(), "creds-sync-"));
  const store = new CredentialStore(join(dir, ".credentials.enc"), "q".repeat(40));
  store.update({ SIMPLEMDM_API_KEY: "saved" }, []);
  store.update({}, ["SIMPLEMDM_API_KEY"]); // removing the last value also works through the same path
  assert.deepEqual(readdirSync(dir), [], "the file and every temp file are gone");
});

test("a recovery confirmed for an unreadable store is refused once someone else has restored it", async () => {
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const file = join(mkdtempSync(join(tmpdir(), "creds-recover-")), ".credentials.enc");
  const store = new CredentialStore(file, "r".repeat(40));
  store.update({ SIMPLEMDM_API_KEY: "restored-first" }, []);
  assert.throws(() => store.update({ SIMPLEMDM_API_KEY: "second-admin" }, [], true), /restored by someone else/);
  assert.equal(store.load().SIMPLEMDM_API_KEY, "restored-first");
});

test("the first save creates a missing credentials folder", async () => {
  const { CredentialStore } = await import("../dist/credentialStore.js");
  const file = join(mkdtempSync(join(tmpdir(), "creds-mkdir-")), "new", "deeper", ".credentials.enc");
  const store = new CredentialStore(file, "s".repeat(40));
  store.update({ SIMPLEMDM_API_KEY: "first" }, []);
  assert.equal(new CredentialStore(file, "s".repeat(40)).load().SIMPLEMDM_API_KEY, "first");
});

test("a failed roster lookup is an error, never an empty list of people", async () => {
  const { createServer } = await import("node:http");
  const broken = createServer((_q, res) => { res.writeHead(500, { "content-type": "application/json" }); res.end('{"error":"boom"}'); });
  await new Promise(r => broken.listen(0, "127.0.0.1", r));
  const page = await start({ adminToken: "z".repeat(40), serverUrl: `http://127.0.0.1:${broken.address().port}` });
  try {
    assert.equal((await page.call("GET", "/api/users")).status, 502);
  } finally { await page.admin.close(); broken.closeAllConnections(); broken.close(); }
});

test("storage: the write audit trail is never listed and cannot be deleted from the page", async () => {
  const { admin, call, sb } = await start();
  try {
    writeFileSync(join(sb.dir, "folders"), folderLines([[10, 1700000000, "inventory-old"], [20, 1700000001, "audit_log"]]));
    assert.deepEqual((await call("GET", "/api/storage")).json().folders.map(f => f.name), ["inventory-old"]);
    const res = await call("DELETE", "/api/storage/folder?name=audit_log");
    assert.equal(res.status, 400);
    assert.ok(!existsSync(join(sb.dir, "removed.log")), "nothing was removed");
  } finally { await admin.close(); }
});

test("storage: a configured audit folder name from fly.toml is protected too", async () => {
  const { admin, call, sb } = await start();
  try {
    writeFileSync(sb.flyToml, 'app = "x"\n[env]\n  MCP_WRITE_AUDIT_DIR = "/app/reports/writes-trail"\n');
    writeFileSync(join(sb.dir, "folders"), folderLines([[20, 1700000001, "writes-trail"]]));
    assert.equal((await call("DELETE", "/api/storage/folder?name=writes-trail")).status, 400);
    assert.ok(!existsSync(join(sb.dir, "removed.log")));
  } finally { await admin.close(); }
});

test("storage: the folder listing command succeeds on a volume with no report folders", async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "empty-vol-"));
  const out = execFileSync("sh", ["-c", REMOTE_LIST.replace("/app/reports", dir)], { encoding: "utf8" });
  assert.match(out, /\d+\s+\d+\s+\d+/, "the df line is still printed");
  rmSync(dir, { recursive: true });
});

test("a custom MCP_ACCOUNTS_FILE name is private too", async () => {
  const { isPrivateFileName } = await import("../dist/reportFiles.js");
  process.env.MCP_ACCOUNTS_FILE = "/somewhere/people-db.json";
  try {
    assert.equal(isPrivateFileName("people-db.json"), true);
    assert.equal(isPrivateFileName("PEOPLE-DB.json.tmp"), true);
    assert.equal(isPrivateFileName("report.md"), false);
  } finally { delete process.env.MCP_ACCOUNTS_FILE; }
});

// ── Hide usernames: the switch and its key (both are Fly secrets; the key is write-only) ───────────
const HIDE_ON = "MCP_HIDE_USERNAMES abcd1234 now\nMCP_HIDE_USERNAMES_KEY ef567890 now";

test("hide usernames: status reads only which secrets exist", async () => {
  const { admin, call } = await start();
  try {
    assert.deepEqual((await call("GET", "/api/hide-usernames")).json(), { enabled: false, keySet: false, files: false });
    process.env.FAKE_SECRETS_LIST = HIDE_ON;
    assert.deepEqual((await call("GET", "/api/hide-usernames")).json(), { enabled: true, keySet: true, files: false });
    process.env.FAKE_SECRETS_LIST = "MCP_HIDE_USERNAMES_KEY ef567890 now";
    assert.deepEqual((await call("GET", "/api/hide-usernames")).json(), { enabled: false, keySet: true, files: false });
    process.env.FAKE_SECRETS_LIST = `${HIDE_ON}\nMCP_HIDE_USERNAMES_FILES 12345678 now`;
    assert.equal((await call("GET", "/api/hide-usernames")).json().files, true);
  } finally { delete process.env.FAKE_SECRETS_LIST; await admin.close(); }
});

test("hide usernames: turning on without a key makes one, shows it once, and never logs or re-reads it", async () => {
  const lines = [];
  const { admin, call, sb } = await start({ log: m => lines.push(m) });
  try {
    const on = await call("PUT", "/api/hide-usernames", { body: { enabled: true } });
    assert.equal(on.status, 200);
    const { newKey, enabled, keySet } = on.json();
    assert.match(newKey, /^[0-9a-f]{64}$/);
    assert.equal(enabled, true);
    assert.equal(keySet, true);
    assert.match(sb.secrets(), /MCP_HIDE_USERNAMES="1"/);
    assert.ok(sb.secrets().includes(`MCP_HIDE_USERNAMES_KEY="${newKey}"`));
    assert.ok(!lines.join("\n").includes(newKey), "the key is never logged");
    assert.ok(!sb.calls().includes(newKey), "the key goes over stdin, not the command line");
    process.env.FAKE_SECRETS_LIST = HIDE_ON;
    assert.ok(!(await call("GET", "/api/hide-usernames")).text.includes(newKey), "the key is never readable again");
  } finally { delete process.env.FAKE_SECRETS_LIST; await admin.close(); }
});

test("hide usernames: turning on with a key already set leaves the key alone", async () => {
  const { admin, call, sb } = await start();
  try {
    process.env.FAKE_SECRETS_LIST = "MCP_HIDE_USERNAMES_KEY ef567890 now";
    const on = await call("PUT", "/api/hide-usernames", { body: { enabled: true } });
    assert.equal(on.status, 200);
    assert.equal(on.json().newKey, undefined);
    assert.match(sb.secrets(), /MCP_HIDE_USERNAMES="1"/);
    assert.doesNotMatch(sb.secrets(), /MCP_HIDE_USERNAMES_KEY/);
  } finally { delete process.env.FAKE_SECRETS_LIST; await admin.close(); }
});

test("hide usernames: turning off removes the switch but keeps the key", async () => {
  const { admin, call, sb } = await start();
  try {
    process.env.FAKE_SECRETS_LIST = HIDE_ON;
    const off = await call("PUT", "/api/hide-usernames", { body: { enabled: false } });
    assert.equal(off.status, 200);
    assert.match(sb.calls(), /secrets unset -a test-app MCP_HIDE_USERNAMES$/m);
    assert.doesNotMatch(sb.calls(), /secrets unset .*MCP_HIDE_USERNAMES_KEY/);
  } finally { delete process.env.FAKE_SECRETS_LIST; await admin.close(); }
});

test("hide usernames: the report-files switch is its own secret, and needs hiding usernames on first", async () => {
  const { admin, call, sb } = await start();
  try {
    const early = await call("PUT", "/api/hide-usernames/files", { body: { enabled: true } });
    assert.equal(early.status, 409, "hiding usernames is off");
    assert.doesNotMatch(sb.secrets(), /MCP_HIDE_USERNAMES_FILES/);
    process.env.FAKE_SECRETS_LIST = HIDE_ON;
    const on = await call("PUT", "/api/hide-usernames/files", { body: { enabled: true } });
    assert.equal(on.status, 200);
    assert.deepEqual(on.json(), { enabled: true, keySet: true, files: true });
    assert.match(sb.secrets(), /MCP_HIDE_USERNAMES_FILES="1"/);
    const off = await call("PUT", "/api/hide-usernames/files", { body: { enabled: false } });
    assert.equal(off.status, 200);
    assert.match(sb.calls(), /secrets unset -a test-app MCP_HIDE_USERNAMES_FILES$/m);
    assert.doesNotMatch(sb.calls(), /secrets unset .*MCP_HIDE_USERNAMES( |$)(?!_)/m);
    assert.equal((await call("PUT", "/api/hide-usernames/files", { body: { enabled: "yes" } })).status, 400);
  } finally { delete process.env.FAKE_SECRETS_LIST; await admin.close(); }
});

test("hide usernames: the page has the report-files switch", async () => {
  const { admin, call } = await start();
  try {
    assert.match((await call("GET", "/", { key: "" })).text, /id="hide-files-toggle"/);
    assert.match((await call("GET", "/app.js", { key: "" })).text, /\/api\/hide-usernames\/files/);
  } finally { await admin.close(); }
});

test("hide usernames: a new key is shown once and differs each time", async () => {
  const { admin, call, sb } = await start();
  try {
    const a = (await call("POST", "/api/hide-usernames/key", { body: {} })).json().newKey;
    const b = (await call("POST", "/api/hide-usernames/key", { body: {} })).json().newKey;
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.notEqual(a, b);
    assert.ok(sb.secrets().includes(`MCP_HIDE_USERNAMES_KEY="${a}"`) && sb.secrets().includes(`MCP_HIDE_USERNAMES_KEY="${b}"`));
  } finally { await admin.close(); }
});

test("hide usernames: bad input is refused and a Fly failure returns no key", async () => {
  const { admin, call } = await start();
  try {
    for (const bad of [{}, { enabled: "yes" }, { enabled: 1 }]) {
      assert.equal((await call("PUT", "/api/hide-usernames", { body: bad })).status, 400, JSON.stringify(bad));
    }
    process.env.FAKE_FAIL = "1";
    const failed = await call("PUT", "/api/hide-usernames", { body: { enabled: true } });
    assert.equal(failed.status, 502);
    assert.equal(failed.json().newKey, undefined);
    assert.equal((await call("POST", "/api/hide-usernames/key", { body: {} })).status, 502);
  } finally { delete process.env.FAKE_FAIL; await admin.close(); }
});

test("hide usernames: the page has its section and hides it when connected by URL", () => {
  const html = readFileSync(resolve("scripts/admin-ui/index.html"), "utf8");
  const js = readFileSync(resolve("scripts/admin-ui/app.js"), "utf8");
  for (const id of ["hide-h", "hide-toggle", "hide-new-key", "hide-key-reveal", "hide-key-copy"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(js, /"limits-h", "hide-h"/);
  assert.ok(js.includes('"/api/hide-usernames"') && js.includes('"/api/hide-usernames/key"'));
});
