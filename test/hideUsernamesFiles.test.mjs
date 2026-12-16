import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const { createUsernameHider } = await import("../dist/safety/hideUsernames.js");
const { codeReportFolder, hideFilesEnabled, NAMES_FILE } = await import("../dist/safety/codeReportFiles.js");
const { listReportFiles } = await import("../dist/reportFiles.js");
const KEY = "k".repeat(32);

function sample() {
  const root = mkdtempSync(join(tmpdir(), "code-files-"));
  const dir = join(root, "inventory-1");
  mkdirSync(join(dir, "sub"), { recursive: true });
  writeFileSync(join(dir, "users.csv"), "serial,username,full_name\nC02X,bdoe,Bob Doe\n");
  writeFileSync(join(dir, "sub", "report.md"), "# Report\n\n| serial | username | note |\n| --- | --- | --- |\n| C02X | bdoe | ok |\n\nBob Doe's iMac has 3 apps.\n");
  writeFileSync(join(dir, "devices.csv"), 'serial,name,username\nC02X,Bob Doe\'s iMac,bdoe\n');
  writeFileSync(join(dir, "report.html"), "<table><thead><tr><th>serial</th><th>username</th></tr></thead><tbody><tr><td>C02X</td><td>bdoe</td></tr></tbody></table><p>Bob Doe's iMac</p>");
  writeFileSync(join(dir, "data.json"), JSON.stringify({ device: "Bob Doe's iMac", owner: { username: "bdoe", full_name: "Bob Doe" } }));
  writeFileSync(join(dir, "report.pdf"), "%PDF Bob Doe");
  writeFileSync(join(dir, "report.docx"), "PK Bob Doe");
  return { root, dir };
}

test("the setting needs hide usernames on as well", () => {
  const was = { ...process.env };
  try {
    process.env.MCP_HIDE_USERNAMES = "1"; delete process.env.MCP_HIDE_USERNAMES_FILES;
    assert.equal(hideFilesEnabled(), false, "files setting off");
    process.env.MCP_HIDE_USERNAMES_FILES = "1";
    assert.equal(hideFilesEnabled(), true);
    delete process.env.MCP_HIDE_USERNAMES;
    assert.equal(hideFilesEnabled(), false, "hide usernames off");
  } finally { process.env = was; }
});

test("text files get codes, PDF and Word copies are removed, and the names are kept in a private file", () => {
  const { root, dir } = sample();
  const result = codeReportFolder(dir, root, createUsernameHider(KEY));
  assert.deepEqual({ coded: result.coded, removed: result.removed.sort() }, { coded: 5, removed: ["report.docx", "report.pdf"] });
  const read = f => readFileSync(join(dir, f), "utf8");
  for (const f of ["users.csv", "devices.csv", "sub/report.md", "report.html", "data.json"]) {
    assert.doesNotMatch(read(f).replace(/Bob Doe's iMac/g, ""), /bdoe|Bob Doe/i, `${f} has no username or full name`);
    assert.match(read(f), /user-[0-9a-f]{8}/, `${f} has a code`);
  }
  for (const f of ["devices.csv", "sub/report.md", "report.html", "data.json"]) assert.match(read(f), /Bob Doe's iMac/, `${f} keeps the device name`);
  assert.equal(existsSync(join(dir, "report.pdf")), false);
  const names = readFileSync(join(root, NAMES_FILE), "utf8");
  assert.match(names, /Bob Doe/); assert.match(names, /bdoe/);
  assert.equal(statSync(join(root, NAMES_FILE)).mode & 0o777, 0o600);
});

test("a second report adds to the names file instead of replacing it, and coding twice changes nothing", () => {
  const { root, dir } = sample();
  const hider = createUsernameHider(KEY);
  codeReportFolder(dir, root, hider);
  const again = codeReportFolder(dir, root, hider);
  assert.equal(again.coded, 0, "already coded");
  const dir2 = join(root, "inventory-2"); mkdirSync(dir2);
  writeFileSync(join(dir2, "users.csv"), "serial,username,full_name\nC03Y,asmith,Ann Smith\n");
  codeReportFolder(dir2, root, hider);
  const names = readFileSync(join(root, NAMES_FILE), "utf8");
  assert.match(names, /Bob Doe/); assert.match(names, /Ann Smith/);
});

test("the names file is never listed, and a fresh hider learns from it", () => {
  const { root, dir } = sample();
  codeReportFolder(dir, root, createUsernameHider(KEY));
  process.env.MCP_REPORTS_DIR = root;
  assert.equal(listReportFiles().files.some(f => f.path.includes("hidden-names")), false);
  const fresh = createUsernameHider(KEY);
  fresh.learnFromReports(root);
  const code = createUsernameHider(KEY).redact({ username: "bdoe" }).username;
  assert.equal(fresh.restore({ a: code }).a, "bdoe");
});

test("the reveal script turns codes back into names using the names file", () => {
  const { root, dir } = sample();
  const hider = createUsernameHider(KEY);
  codeReportFolder(dir, root, hider);
  const input = join(root, "coded.txt"), out = join(root, "revealed.txt");
  writeFileSync(input, `seen: ${hider.redactText("bdoe")}\n`);
  const run = spawnSync(process.execPath, ["scripts/reveal-usernames.mjs", "--in", input, "--out", out, "--reports", root],
    { encoding: "utf8", env: { PATH: process.env.PATH, MCP_HIDE_USERNAMES_KEY: KEY } });
  assert.equal(run.status, 0, run.stderr);
  assert.match(readFileSync(out, "utf8"), /seen: bdoe/);
});

test("the manifest drops removed files and matches the coded files on disk", () => {
  const { root, dir } = sample();
  const sha = f => createHash("sha256").update(readFileSync(join(dir, f))).digest("hex");
  const row = f => `${f},"a, file",all,,${readFileSync(join(dir, f)).length},${sha(f)},2026-12-16`;
  writeFileSync(join(dir, "manifest.csv"), ["file,description,record_scope,data_row_count,bytes,sha256,generated_at",
    row("users.csv"), row("sub/report.md"), row("report.pdf"), row("report.docx"), 'note,"Disclosure, with comma",all,,,,2026-12-16'].join("\r\n"));
  codeReportFolder(dir, root, createUsernameHider(KEY));
  const lines = readFileSync(join(dir, "manifest.csv"), "utf8").split("\r\n");
  const files = lines.slice(1).map(l => l.split(",")[0]);
  assert.deepEqual(files, ["users.csv", "sub/report.md", "note"], "removed files are gone, notes stay");
  for (const f of ["users.csv", "sub/report.md"]) {
    const cells = lines.find(l => l.startsWith(f + ",")).split(",");
    const size = readFileSync(join(dir, f)).length;
    assert.equal(cells.at(-3), String(size), `${f} bytes`);
    assert.equal(cells.at(-2), sha(f), `${f} sha256`);
  }
});

test("a config backup is restore data: it is never rewritten or emptied", () => {
  const { root } = sample();
  const dir = join(root, "config-backup-2026-12-16-01-00-00");
  mkdirSync(dir);
  const profile = '<?xml version="1.0"?><plist><string>bdoe</string></plist>';
  writeFileSync(join(dir, "wifi.mobileconfig"), profile);
  writeFileSync(join(dir, "manifest.json"), '{"owner":"bdoe"}');
  const hider = createUsernameHider(KEY);
  hider.redactText("serial,username\nC02X,bdoe\n"); // bdoe is a known name
  const result = codeReportFolder(dir, root, hider);
  assert.deepEqual(result, { coded: 0, removed: [] });
  assert.equal(readFileSync(join(dir, "wifi.mobileconfig"), "utf8"), profile);
  assert.equal(readFileSync(join(dir, "manifest.json"), "utf8"), '{"owner":"bdoe"}');
});

test("only document and bundle files are removed; other files are left alone", () => {
  const { root, dir } = sample();
  for (const f of ["chart.png", "slides.pptx", "sheet.xlsx", "bundle.zip", "manifest.sha256"]) writeFileSync(join(dir, f), "x");
  const result = codeReportFolder(dir, root, createUsernameHider(KEY));
  assert.deepEqual(result.removed.sort(), ["bundle.zip", "manifest.sha256", "report.docx", "report.pdf", "sheet.xlsx", "slides.pptx"]);
  assert.equal(existsSync(join(dir, "chart.png")), true);
});

test("only username and full-name columns are coded: device names and ordinary words stay readable", () => {
  const { root } = sample();
  const dir = join(root, "inventory-3"); mkdirSync(dir);
  writeFileSync(join(dir, "users.csv"), "serial,username,full_name\nC02X,user,Local User\n");
  writeFileSync(join(dir, "apps.csv"), "serial,app_name,assignment_group\nC02X,user guide,user accounts\n");
  codeReportFolder(dir, root, createUsernameHider(KEY));
  assert.equal(readFileSync(join(dir, "apps.csv"), "utf8"), "serial,app_name,assignment_group\nC02X,user guide,user accounts\n");
  assert.doesNotMatch(readFileSync(join(dir, "users.csv"), "utf8").split("\n")[1], /Local User|,user,/);
});

test("quoted cells, commas and line endings survive coding", () => {
  const { root } = sample();
  const dir = join(root, "inventory-4"); mkdirSync(dir);
  writeFileSync(join(dir, "users.csv"), 'serial,device,username,full_name\r\nC02X,"Lab, 2",bdoe,"Doe, Bob"\r\n');
  codeReportFolder(dir, root, createUsernameHider(KEY));
  const out = readFileSync(join(dir, "users.csv"), "utf8");
  assert.match(out, /^serial,device,username,full_name\r\nC02X,"Lab, 2",user-[0-9a-f]{8},user-[0-9a-f]{8}\r\n$/);
});

test("a quoted multiline cell does not shift the coded column, and other cells are written back unchanged", () => {
  const { root } = sample();
  const dir = join(root, "inventory-5"); mkdirSync(dir);
  const original = 'Device,Username,Note\r\n"Lab\nMac, ""2""",bdoe,"x\ny"\r\nC02Y,jsmith,plain\r\n';
  writeFileSync(join(dir, "users.csv"), original);
  codeReportFolder(dir, root, createUsernameHider(KEY));
  const out = readFileSync(join(dir, "users.csv"), "utf8");
  assert.doesNotMatch(out, /bdoe|jsmith/);
  const code = /user-[0-9a-f]{8}/g;
  assert.equal(out.replace(code, "U"), 'Device,Username,Note\r\n"Lab\nMac, ""2""",U,"x\ny"\r\nC02Y,U,plain\r\n', "device and note cells are exactly as written, row count unchanged");
});

test("the first column can be the user column and the next cell can span lines", () => {
  const { root } = sample();
  const dir = join(root, "inventory-6"); mkdirSync(dir);
  writeFileSync(join(dir, "users.csv"), 'username,device\nbdoe,"A\nB"\n');
  codeReportFolder(dir, root, createUsernameHider(KEY));
  assert.match(readFileSync(join(dir, "users.csv"), "utf8"), /^username,device\nuser-[0-9a-f]{8},"A\nB"\n$/);
});
