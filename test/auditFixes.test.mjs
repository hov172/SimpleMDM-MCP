import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("an unreadable people file is never overwritten with the last good list", async () => {
  const { AccountStore } = await import("../dist/accountStore.js");
  const file = join(mkdtempSync(join(tmpdir(), "acct-bad-")), ".accounts.json");
  const store = new AccountStore(file);
  store.create("alice");
  writeFileSync(file, "{ this is not json", { mode: 0o600 });
  const damaged = readFileSync(file);
  store.list(); // notices the damaged file and keeps serving the last good list
  assert.throws(() => store.create("bob"), /could not be read/);
  assert.throws(() => store.revoke("alice"), /could not be read/);
  assert.throws(() => store.rotate("alice"), /could not be read/);
  assert.deepEqual(readFileSync(file), damaged, "the file on disk was not touched");
  writeFileSync(file, "[]", { mode: 0o600 }); // an admin repairs it
  store.create("carol");
  assert.deepEqual(store.list().map(a => a.name), ["carol"]);
});

test("fly-users remove keeps the registry when the rewrite fails, and removes cleanly otherwise", () => {
  const dir = mkdtempSync(join(tmpdir(), "flyusers-"));
  const reg = join(dir, "fly-users.txt");
  const script = resolve("scripts/fly-users.sh");
  const bin = join(dir, "bin"); mkdirSync(bin);
  writeFileSync(join(bin, "fly"), "#!/bin/sh\ncat >/dev/null\n"); chmodSync(join(bin, "fly"), 0o755);
  const once = (path) => spawnSync("bash", [script, "remove", "alice"], { encoding: "utf8", env: { ...process.env, PATH: path, FLY_APP: "x", FLY_USERS_LEGACY: "1", FLY_USERS_FILE: reg, FLY_BIN: join(bin, "fly") } });
  // A script written a moment ago can be "busy" while other tests fork: that says nothing about the code under test.
  const run = (path) => { let r; for (let i = 0; i < 5; i++) { r = once(path); if (!/busy/i.test(r.stderr)) break; } return r; };
  writeFileSync(reg, `alice:${"a".repeat(64)}\nbob:${"b".repeat(64)}\n`, { mode: 0o600 });
  const before = readFileSync(reg);
  // a grep that fails with an I/O-style error (exit 2) on the rewrite
  const broken = join(dir, "broken"); mkdirSync(broken);
  writeFileSync(join(broken, "grep"), '#!/bin/sh\nif [ "$1" = "-v" ]; then exit 2; fi\nexec /usr/bin/grep "$@"\n'); chmodSync(join(broken, "grep"), 0o755);
  const failed = run(`${broken}:${process.env.PATH}`);
  assert.notEqual(failed.status, 0);
  assert.deepEqual(readFileSync(reg), before, "the registry was not replaced");
  assert.ok(!readdirSync(dir).includes("fly-users.txt.tmp"), "no partial file left behind");
  const ok = run(process.env.PATH);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(!readFileSync(reg, "utf8").includes("alice:"));
  assert.ok(readFileSync(reg, "utf8").includes("bob:"));
});

test("custom registries cannot use a report directory through an alias or a missing parent", async () => {
  const { registryLocationProblem } = await import("../scripts/registry-location.mjs");
  const { symlinkSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "registry-guard-"));
  const reports = join(root, "reports");
  mkdirSync(reports);
  symlinkSync(reports, join(root, "alias"), "dir");
  const saved = process.env.MCP_REPORTS_DIR;
  process.env.MCP_REPORTS_DIR = reports;
  try {
    assert.match(registryLocationProblem(join(root, "alias", "missing", "users.txt")), /outside/);
    assert.equal(registryLocationProblem(join(root, "reports-other", "users.txt")), undefined);
  } finally {
    if (saved === undefined) delete process.env.MCP_REPORTS_DIR;
    else process.env.MCP_REPORTS_DIR = saved;
  }
});
