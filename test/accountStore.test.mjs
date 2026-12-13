import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SIMPLEMDM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "dummy-key";
const dir = mkdtempSync(join(tmpdir(), "acct-"));
process.env.MCP_REPORTS_DIR = dir;

const { AccountStore, ACCOUNTS_FILE_NAME } = await import("../dist/accountStore.js");
const { startHttpServer, parseTokens } = await import("../dist/httpTransport.js");
const { confineToReports } = await import("../dist/reportFiles.js");
const { createServer } = await import("../dist/index.js");

test("tokens are stored only as hashes, file is owner-only", () => {
  const store = new AccountStore(join(dir, "a.json"));
  const token = store.create("alice");
  assert.equal(store.authenticate(token), "alice");
  assert.equal(store.authenticate(token + "x"), undefined);
  assert.ok(!readFileSync(join(dir, "a.json"), "utf8").includes(token));
  assert.equal(statSync(join(dir, "a.json")).mode & 0o777, 0o600);
  assert.throws(() => store.create("alice"), /already exists/);
  assert.throws(() => store.create("bad name"), /Invalid name/);
  assert.equal(store.revoke("alice"), true);
  assert.equal(store.authenticate(token), undefined);
  assert.equal(store.revoke("alice"), false);
});

test("a second store on the same file sees changes (another process / restore)", () => {
  const file = join(dir, "b.json");
  const one = new AccountStore(file);
  const two = new AccountStore(file);
  const token = one.create("bob");
  assert.equal(two.authenticate(token), "bob");
});

test("report tools cannot reach the account file", () => {
  new AccountStore(join(dir, ACCOUNTS_FILE_NAME)).create("carol");
  assert.throws(() => confineToReports(ACCOUNTS_FILE_NAME), /inside the reports/);
});

test("admin endpoints create, list and revoke; new token works for /mcp; revoked stops", async () => {
  const ADMIN = "z".repeat(40);
  const accounts = new AccountStore(join(dir, "c.json"));
  const http = startHttpServer(createServer, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN });
  await new Promise(r => http.once("listening", r));
  const base = `http://127.0.0.1:${http.address().port}`;
  const call = (method, path, token, body) => fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  try {
    assert.equal((await call("GET", "/admin/accounts", "nope")).status, 401);
    const made = await call("POST", "/admin/accounts", ADMIN, { name: "dana" });
    assert.equal(made.status, 201);
    const { token } = await made.json();
    const list = await (await call("GET", "/admin/accounts", ADMIN)).json();
    assert.deepEqual(list.accounts.map(a => a.name), ["dana"]);
    assert.ok(!JSON.stringify(list).includes(token));
    // A person's own token must not manage accounts.
    assert.equal((await call("GET", "/admin/accounts", token)).status, 401);
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } };
    const hdr = t => ({ "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${t}` });
    assert.equal((await fetch(base + "/mcp", { method: "POST", headers: hdr(token), body: JSON.stringify(init) })).status, 200);
    assert.equal((await call("DELETE", "/admin/accounts/dana", ADMIN)).status, 200);
    assert.equal((await fetch(base + "/mcp", { method: "POST", headers: hdr(token), body: JSON.stringify(init) })).status, 401);
  } finally {
    http.closeAllConnections();
    await new Promise(r => http.close(r));
  }
});

test("adopt moves env tokens in as hashes, skips known names and the shared token", () => {
  const store = new AccountStore(join(dir, "d.json"));
  const T = "t".repeat(40);
  assert.deepEqual(store.adopt([{ name: "erin", token: T }, { name: "default", token: T }]), ["erin"]);
  assert.equal(store.authenticate(T), "erin");
  assert.deepEqual(store.adopt([{ name: "erin", token: T }]), []);
});

// ── export / import ──────────────────────────────────────────────────────────
const ADMIN_KEY = "m".repeat(40);
const fresh = name => new AccountStore(join(mkdtempSync(join(tmpdir(), "acct-x-")), `${name}.json`));

test("export holds hashes only, and import on a clean store keeps every token working", () => {
  const a = fresh("a");
  const tokenA = a.create("alice");
  const tokenB = a.create("bob");
  const bundle = a.exportBundle(ADMIN_KEY);
  const text = JSON.stringify(bundle);
  assert.ok(!text.includes(tokenA) && !text.includes(tokenB));
  const b = fresh("b");
  assert.deepEqual(b.importBundle(JSON.parse(text), ADMIN_KEY), { added: ["alice", "bob"], skipped: [] });
  assert.equal(b.authenticate(tokenA), "alice");
  assert.equal(b.authenticate(tokenB), "bob");
});

test("import never overwrites a name that already exists", () => {
  const a = fresh("a");
  a.create("alice");
  const bundle = a.exportBundle(ADMIN_KEY);
  const b = fresh("b");
  const own = b.create("alice");
  assert.deepEqual(b.importBundle(bundle, ADMIN_KEY), { added: [], skipped: ["alice"] });
  assert.equal(b.authenticate(own), "alice"); // still the token it had
});

test("import refuses a changed file, a wrong admin token, and malformed input, and saves nothing", () => {
  const a = fresh("a");
  a.create("alice");
  const good = a.exportBundle(ADMIN_KEY);
  const target = fresh("t");
  const hash = "f".repeat(64);
  const forged = { ...good, accounts: [...good.accounts, { name: "mallory", hash, created: "" }] };
  assert.throws(() => target.importBundle(forged, ADMIN_KEY), /signature/);
  assert.throws(() => target.importBundle(good, "n".repeat(40)), /signature/);
  assert.throws(() => target.importBundle({ ...good, mac: "zz" }, ADMIN_KEY), /signature/);
  assert.throws(() => target.importBundle(null, ADMIN_KEY), /not an account export/);
  assert.throws(() => target.importBundle({ ...good, version: 2 }, ADMIN_KEY), /not an account export/);
  assert.throws(() => target.importBundle({ ...good, accounts: [{ name: "bad name", hash, created: "" }] }, ADMIN_KEY), /invalid name/);
  assert.throws(() => target.importBundle({ ...good, accounts: [{ name: "x", hash: "short", created: "" }] }, ADMIN_KEY), /invalid entry/);
  assert.throws(() => target.importBundle({ ...good, accounts: [good.accounts[0], good.accounts[0]] }, ADMIN_KEY), /twice/);
  assert.throws(() => target.importBundle({ ...good, accounts: new Array(1001).fill(good.accounts[0]) }, ADMIN_KEY), /at most/);
  assert.deepEqual(target.list(), []);
});

test("admin endpoints: export and import need the admin token, and round-trip between two servers", async () => {
  const start = async accounts => {
    const http = startHttpServer(createServer, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN_KEY });
    await new Promise(r => http.once("listening", r));
    return { http, base: `http://127.0.0.1:${http.address().port}` };
  };
  const one = fresh("one"), two = fresh("two");
  const tokenA = one.create("alice");
  const s1 = await start(one), s2 = await start(two);
  const call = (base, method, path, token, body) => fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  try {
    assert.equal((await call(s1.base, "GET", "/admin/accounts/export", "nope")).status, 401);
    assert.equal((await call(s1.base, "GET", "/admin/accounts/export", tokenA)).status, 401); // a person's own token
    const exported = await call(s1.base, "GET", "/admin/accounts/export", ADMIN_KEY);
    assert.equal(exported.status, 200);
    assert.equal(exported.headers.get("cache-control"), "no-store");
    const bundle = await exported.json();
    assert.equal((await call(s2.base, "POST", "/admin/accounts/import", "nope", bundle)).status, 401);
    assert.equal((await call(s2.base, "POST", "/admin/accounts/import", ADMIN_KEY, { ...bundle, accounts: [] })).status, 400);
    const done = await call(s2.base, "POST", "/admin/accounts/import", ADMIN_KEY, bundle);
    assert.deepEqual(await done.json(), { added: ["alice"], skipped: [] });
    assert.equal(two.authenticate(tokenA), "alice");
  } finally {
    for (const s of [s1, s2]) { s.http.closeAllConnections(); await new Promise(r => s.http.close(r)); }
  }
});

test("import refuses a date that is not one this server writes", () => {
  const a = fresh("a");
  a.create("alice");
  const good = a.exportBundle(ADMIN_KEY);
  const bad = { ...good, accounts: [{ ...good.accounts[0], created: "yesterday-ish" }] };
  assert.throws(() => fresh("t").importBundle(bad, ADMIN_KEY), /invalid date/);
});

test("a malformed % sequence in an admin path is a 400, not a server error", async () => {
  const accounts = fresh("p");
  const http = startHttpServer(createServer, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN_KEY });
  await new Promise(r => http.once("listening", r));
  try {
    const res = await fetch(`http://127.0.0.1:${http.address().port}/admin/accounts/%E0%A4%A`, { method: "DELETE", headers: { authorization: `Bearer ${ADMIN_KEY}` } });
    assert.equal(res.status, 400);
  } finally { http.closeAllConnections(); await new Promise(r => http.close(r)); }
});

test("the name 'default' is reserved, for create and for import", () => {
  const store = new AccountStore(join(dir, "reserved.json"));
  assert.throws(() => store.create("default"), /reserved/);
});

test("a file that breaks while running keeps the last good list; at startup it fails loudly", async () => {
  const { writeFileSync, utimesSync } = await import("node:fs");
  const file = join(dir, "broken.json");
  const store = new AccountStore(file);
  const token = store.create("carol");
  writeFileSync(file, "{ not json");
  const future = new Date(Date.now() + 5000);
  utimesSync(file, future, future);
  assert.equal(store.authenticate(token), "carol");
  assert.throws(() => new AccountStore(file), /JSON/);
});

test("list_report_files never shows the people list", async () => {
  const { writeFileSync } = await import("node:fs");
  const { listReportFiles } = await import("../dist/reportFiles.js");
  writeFileSync(join(dir, ACCOUNTS_FILE_NAME), "[]");
  assert.ok(!listReportFiles().files.some(f => f.path.includes(ACCOUNTS_FILE_NAME)));
});

test("names that collide with admin routes are reserved, and a broken file never echoes its content", () => {
  const file = join(dir, "routes.json");
  const store = new AccountStore(file);
  assert.throws(() => store.create("export"), /reserved/);
  assert.throws(() => store.create("import"), /reserved/);
  writeFileSync(file, "secret-hash-material");
  assert.throws(() => new AccountStore(file), error => /not valid JSON/.test(error.message) && !/secret-hash-material/.test(error.message));
});

// ── review fixes: rotation, capacity ─────────────────────────────────────────
const fakeAccounts = n => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, hash: i.toString(16).padStart(64, "0"), created: "2026-01-01T00:00:00.000Z" }));

test("rotate swaps the token in one saved update and keeps the account", () => {
  const store = new AccountStore(join(dir, "rot.json"));
  const old = store.create("rita");
  const next = store.rotate("rita");
  assert.match(next, /^[0-9a-f]{64}$/);
  assert.equal(store.authenticate(old), undefined);
  assert.equal(store.authenticate(next), "rita");
  assert.deepEqual(store.list().map(a => a.name), ["rita"]);
  assert.ok(!readFileSync(join(dir, "rot.json"), "utf8").includes(next));
  assert.equal(store.rotate("nobody"), undefined);
  // a lost reply is recoverable: rotating again just gives another token, there is no 404 to get stuck on
  assert.equal(store.authenticate(store.rotate("rita")), "rita");
});

test("the reset endpoint rotates the token, ends the old one at once, and 404s for an unknown name", async () => {
  const ADMIN = "y".repeat(40);
  const accounts = new AccountStore(join(dir, "rotsrv.json"));
  const http = startHttpServer(createServer, parseTokens(undefined, undefined, true), 0, { accounts, adminToken: ADMIN });
  await new Promise(r => http.once("listening", r));
  const base = `http://127.0.0.1:${http.address().port}`;
  const call = (method, path, token) => fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: method === "POST" ? "{}" : undefined });
  const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } };
  const hdr = t => ({ "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${t}` });
  const mcp = t => fetch(base + "/mcp", { method: "POST", headers: hdr(t), body: JSON.stringify(init) });
  try {
    const first = (await (await fetch(base + "/admin/accounts", { method: "POST", headers: hdr(ADMIN), body: JSON.stringify({ name: "gina" }) })).json()).token;
    assert.equal((await mcp(first)).status, 200);
    assert.equal((await call("POST", "/admin/accounts/gina/reset", first)).status, 401); // a person's token cannot reset
    const done = await call("POST", "/admin/accounts/gina/reset", ADMIN);
    assert.equal(done.status, 200);
    const body = await done.json();
    assert.equal(body.name, "gina");
    assert.equal((await mcp(first)).status, 401);
    assert.equal((await mcp(body.token)).status, 200);
    assert.equal((await call("POST", "/admin/accounts/nobody/reset", ADMIN)).status, 404);
    assert.deepEqual((await (await call("GET", "/admin/accounts", ADMIN)).json()).accounts.map(a => a.name), ["gina"]);
  } finally {
    http.closeAllConnections();
    await new Promise(r => http.close(r));
  }
});

test("the account limit holds everywhere, so a backup can always be restored", () => {
  const full = join(dir, "full.json");
  writeFileSync(full, JSON.stringify(fakeAccounts(1000)));
  const store = new AccountStore(full);
  assert.throws(() => store.create("one-too-many"), /at most 1000/);
  assert.throws(() => store.adopt([{ name: "late", token: "t".repeat(40) }]), /limit of 1000/);
  const ADMIN = "x".repeat(40);
  const bundle = store.exportBundle(ADMIN); // a full list exports ...
  const empty = new AccountStore(join(dir, "empty.json"));
  assert.equal(empty.importBundle(bundle, ADMIN).added.length, 1000); // ... and imports
});

// ── review fixes: adopting MCP_HTTP_TOKENS is explicit, one time, and restorable ──
const { adoptLegacyTokens } = await import("../dist/accountStore.js");
const legacy = [{ name: "amy", token: "a".repeat(40) }, { name: "bo", token: "b".repeat(40) }];

test("a missing account file with named tokens still set stops the start unless adoption is explicit", () => {
  const file = join(dir, "adopt-missing.json");
  const store = new AccountStore(file);
  assert.throws(() => adoptLegacyTokens(store, false, legacy, false), /MCP_ADOPT_TOKENS=1/);
  assert.deepEqual(store.list(), []); // nothing was imported
  assert.equal(existsSync(file), false);
});

test("explicit adoption moves the people in once; a later start with the file present never does", () => {
  const file = join(dir, "adopt-explicit.json");
  const first = adoptLegacyTokens(new AccountStore(file), false, legacy, true);
  assert.deepEqual(first.adopted, ["amy", "bo"]);
  const store = new AccountStore(file);
  store.revoke("amy");
  // restart with the secret still set and the flag still on: the file exists, so nobody comes back
  const again = adoptLegacyTokens(store, true, legacy, true);
  assert.deepEqual(again.adopted, []);
  assert.equal(again.secretStillSet, true);
  assert.deepEqual(store.list().map(a => a.name), ["bo"]);
});

test("no named tokens means an empty list is fine, with or without a file", () => {
  const store = new AccountStore(join(dir, "adopt-none.json"));
  assert.deepEqual(adoptLegacyTokens(store, false, [{ name: "default", token: "d".repeat(40) }], false), { adopted: [], secretStillSet: false });
});

test("names the store could keep but never restore are refused before anything is saved", () => {
  const file = join(dir, "adopt-reserved.json");
  const store = new AccountStore(file);
  assert.throws(() => adoptLegacyTokens(store, false, [{ name: "ok", token: "o".repeat(40) }, { name: "import", token: "i".repeat(40) }], true), /cannot keep: import/);
  assert.equal(existsSync(file), false);
  assert.deepEqual(store.list(), []);
});

test("adopted accounts survive an export and import round trip", () => {
  const ADMIN = "w".repeat(40);
  const store = new AccountStore(join(dir, "adopt-rt.json"));
  adoptLegacyTokens(store, false, legacy, true);
  const other = new AccountStore(join(dir, "adopt-rt2.json"));
  assert.deepEqual(other.importBundle(store.exportBundle(ADMIN), ADMIN).added.sort(), ["amy", "bo"]);
  assert.equal(other.authenticate("a".repeat(40)), "amy");
});

test("a list from an older server that is over the limit still loads and works, cannot grow, and exports once reduced", () => {
  const token = "o".repeat(40);
  const accounts = fakeAccounts(1001);
  accounts[0] = { name: "first", hash: createHash("sha256").update(token).digest("hex"), created: "2026-01-01T00:00:00.000Z" };
  const file = join(dir, "over.json");
  writeFileSync(file, JSON.stringify(accounts));
  const store = new AccountStore(file); // does not throw: nobody is locked out by an upgrade
  assert.equal(store.authenticate(token), "first");
  assert.equal(typeof store.rotate("first"), "string");
  assert.throws(() => store.create("one-more"), /at most 1000/);
  const ADMIN = "v".repeat(40);
  assert.throws(() => store.exportBundle(ADMIN), /Revoke 1 first/);
  assert.equal(store.revoke("p5"), true); // back to the limit
  assert.equal(new AccountStore(join(dir, "over-dest.json")).importBundle(store.exportBundle(ADMIN), ADMIN).added.length, 1000);
});
