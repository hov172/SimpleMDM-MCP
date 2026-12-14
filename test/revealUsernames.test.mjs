import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const { createUsernameHider } = await import("../dist/safety/hideUsernames.js");
const SCRIPT = resolve("scripts/reveal-usernames.mjs");
const KEY = "a1".repeat(32);

/** A reports folder with one users.csv, and the codes the server would have handed out for it. */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "reveal-"));
  const reports = join(dir, "reports");
  mkdirSync(join(reports, "run1"), { recursive: true });
  writeFileSync(join(reports, "run1", "users.csv"), 'serial,device,username,full_name,matched\nC1,M1,kdoe,"Kim Doe",\nC2,M2,lroe,"Lee Roe",\n');
  const hider = createUsernameHider(KEY);
  const codes = hider.redact({ a: { username: "kdoe", full_name: "Kim Doe" }, b: { username: "lroe" } });
  return { dir, reports, kdoe: codes.a.username, kim: codes.a.full_name, lroe: codes.b.username };
}

const run = (args, env = {}) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, MCP_HIDE_USERNAMES_KEY: KEY, ...env } });

test("turns codes back into names, writes only to a file, and never prints a name", () => {
  const s = setup();
  const input = join(s.dir, "summary.md");
  writeFileSync(input, `${s.kdoe} (${s.kim}) has two Macs; ${s.lroe} has one. ${s.kdoe} again.\n`);
  const r = run(["--in", input, "--reports", s.reports]);
  assert.equal(r.status, 0, r.stderr);
  const out = readFileSync(join(s.dir, "summary.revealed.md"), "utf8");
  assert.equal(out, "kdoe (Kim Doe) has two Macs; lroe has one. kdoe again.\n");
  assert.doesNotMatch(r.stdout + r.stderr, /kdoe|Kim|lroe/, "no names on the terminal");
  assert.match(r.stdout, /4 codes replaced/);
  assert.equal(statSync(join(s.dir, "summary.revealed.md")).mode & 0o777, 0o600, "owner-only file");
});

test("a wrong key matches nothing and says so", () => {
  const s = setup();
  const input = join(s.dir, "n.txt");
  writeFileSync(input, `${s.kdoe}\n`);
  const r = run(["--in", input, "--reports", s.reports], { MCP_HIDE_USERNAMES_KEY: "b2".repeat(32) });
  assert.equal(r.status, 0);
  assert.equal(readFileSync(join(s.dir, "n.revealed.txt"), "utf8"), `${s.kdoe}\n`);
  assert.match(r.stdout, /1 code not matched/);
});

test("names that are not in any users.csv can come from a plain list", () => {
  const s = setup();
  const code = createUsernameHider(KEY).redact({ username: "zhang" }).username;
  const input = join(s.dir, "n.txt");
  const names = join(s.dir, "names.txt");
  writeFileSync(input, `owner ${code}\n`);
  writeFileSync(names, "zhang\n# a comment\n\n");
  const r = run(["--in", input, "--reports", s.reports, "--names", names]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(s.dir, "n.revealed.txt"), "utf8"), "owner zhang\n");
});

test("reads the key from a file, picking the token line out of a labelled file", () => {
  const s = setup();
  const keyFile = join(s.dir, "key.txt");
  writeFileSync(keyFile, `The Hide User key\n\n${KEY}\n`);
  const input = join(s.dir, "n.txt");
  writeFileSync(input, `${s.kdoe}\n`);
  const r = run(["--in", input, "--reports", s.reports, "--key-file", keyFile], { MCP_HIDE_USERNAMES_KEY: "" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(s.dir, "n.revealed.txt"), "utf8"), "kdoe\n");
});

test("refuses to overwrite, to read non-text files, or to run without a key", () => {
  const s = setup();
  const input = join(s.dir, "n.txt");
  writeFileSync(input, `${s.kdoe}\n`);
  assert.equal(run(["--in", input, "--reports", s.reports]).status, 0);
  const again = run(["--in", input, "--reports", s.reports]);
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /already exists/i);

  const pdf = join(s.dir, "r.pdf");
  writeFileSync(pdf, "%PDF-1.4");
  const refusedPdf = run(["--in", pdf, "--reports", s.reports]);
  assert.notEqual(refusedPdf.status, 0);
  assert.match(refusedPdf.stderr, /plain text/i);
  assert.ok(!existsSync(join(s.dir, "r.revealed.pdf")));

  const input2 = join(s.dir, "m.txt");
  writeFileSync(input2, "x\n");
  const noKey = run(["--in", input2, "--reports", s.reports], { MCP_HIDE_USERNAMES_KEY: "" });
  assert.notEqual(noKey.status, 0);
  assert.match(noKey.stderr, /key/i);
});

test("an explicit --out path is used", () => {
  const s = setup();
  const input = join(s.dir, "n.txt");
  const out = join(s.dir, "chosen.txt");
  writeFileSync(input, `${s.lroe}\n`);
  assert.equal(run(["--in", input, "--reports", s.reports, "--out", out]).status, 0);
  assert.equal(readFileSync(out, "utf8"), "lroe\n");
});
