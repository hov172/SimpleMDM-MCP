// Hide usernames must fail closed: a file type or failure it cannot handle must not leave real names readable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SIMPLEMDM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "dummy-key";
const { createUsernameHider } = await import("../dist/safety/hideUsernames.js");
const { codeReportFolder, linksAllowed, NAMES_FILE } = await import("../dist/safety/codeReportFiles.js");
const { describeOutput } = await import("../dist/reportFiles.js");
const { withHiddenUsernames, handleTool } = await import("../dist/index.js");
const KEY = "k".repeat(32);
const NAMES = /bdoe|Bob Doe|cjones/;

function folder(files) {
  const root = mkdtempSync(join(tmpdir(), "failclosed-"));
  const dir = join(root, "inventory-1");
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return { root, dir };
}
const USERS = "serial,username,full_name\nC02X,bdoe,Bob Doe\n";
const read = (dir, name) => readFileSync(join(dir, name), "utf8");
const withEnv = async (env, fn) => {
  const was = { ...process.env };
  Object.assign(process.env, env);
  try { return await fn(); } finally { process.env = was; }
};

test("a TSV file has its user columns coded", () => {
  const { root, dir } = folder({ "users.tsv": "serial\tusername\tfull_name\nC02X\tbdoe\tBob Doe\n" });
  codeReportFolder(dir, root, createUsernameHider(KEY));
  const out = read(dir, "users.tsv");
  assert.doesNotMatch(out, NAMES);
  assert.match(out, /C02X\tuser-[0-9a-f]{8}\tuser-[0-9a-f]{8}/);
});

test("text, log and plist files have the names the run learned swept out", () => {
  const { root, dir } = folder({
    "users.csv": USERS,
    "notes.txt": "Bob Doe signed in as bdoe on C02X.\n",
    "trace.log": "2026-01-01 login bdoe ok\n",
    "profile.plist": "<plist><string>bdoe</string></plist>",
  });
  codeReportFolder(dir, root, createUsernameHider(KEY));
  for (const f of ["notes.txt", "trace.log", "profile.plist"]) assert.doesNotMatch(read(dir, f), NAMES, f);
  assert.match(read(dir, "notes.txt"), /C02X/, "the rest of the text is kept");
});

test("a JSON file that does not parse (one object per line) is still cleaned, and user lists are coded", () => {
  const { root, dir } = folder({
    "users.csv": USERS,
    "events.json": '{"username":"bdoe","n":1}\n{"username":"bdoe","n":2}\n',
    "owners.json": JSON.stringify({ username: ["bdoe", "cjones"] }),
  });
  codeReportFolder(dir, root, createUsernameHider(KEY));
  assert.doesNotMatch(read(dir, "events.json"), NAMES);
  assert.doesNotMatch(read(dir, "owners.json"), NAMES);
});

test("pages read through read_report_file are cleaned for TSV and plain text too", () => {
  const hider = createUsernameHider(KEY);
  hider.redact({ username: "bdoe", full_name: "Bob Doe" });
  assert.doesNotMatch(hider.redactFile("serial\tusername\nC1\tbdoe\n", ".tsv"), NAMES);
  for (const ext of [".txt", ".log", ".yaml", ".plist", ".xml"]) assert.doesNotMatch(hider.redactFile("Bob Doe is bdoe", ext), NAMES, ext);
});

test("the names are saved before any file is rewritten, so a failed save loses nothing", () => {
  const { root, dir } = folder({ "users.csv": USERS });
  mkdirSync(join(root, NAMES_FILE)); // makes the names file impossible to write
  assert.throws(() => codeReportFolder(dir, root, createUsernameHider(KEY)));
  assert.equal(read(dir, "users.csv"), USERS, "the file is left as it was");
});

test("a code the server never issued is reported, a known one is not", () => {
  const hider = createUsernameHider(KEY);
  assert.equal(hider.unresolved({ a: { b: "x user-deadbeef y" } }), "user-deadbeef");
  assert.equal(hider.unresolved({ u: hider.codeName("bdoe"), n: 1 }), undefined);
});

test("a write tool with an unknown username code is refused, a read tool is not", async () => {
  await withEnv({ MCP_HIDE_USERNAMES: "1" }, async () => {
    let called = 0;
    const inner = async () => { called++; return { content: [{ type: "text", text: "{}" }] }; };
    const wrapped = withHiddenUsernames(inner);
    const refused = await wrapped({ params: { name: "wipe_device", arguments: { device_id: 1, user: "user-deadbeef" } } }, {});
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /user-deadbeef/);
    assert.equal(called, 0, "the write never ran");
    await wrapped({ params: { name: "get_device", arguments: { device_id: 1, user: "user-deadbeef" } } }, {});
    assert.equal(called, 1);
  });
});

test("an error message does not carry a learned name", async () => {
  await withEnv({ MCP_HIDE_USERNAMES: "1" }, async () => {
    const wrapped = withHiddenUsernames(async (req) => req.params.name === "x_list"
      ? { content: [{ type: "text", text: JSON.stringify([{ username: "wanderson2", full_name: "Wes Anderson2" }]) }] }
      : { content: [{ type: "text", text: "Error: no device for wanderson2 (Wes Anderson2)" }], isError: true });
    await wrapped({ params: { name: "x_list", arguments: {} } }, {});
    const err = await wrapped({ params: { name: "get_device", arguments: {} } }, {});
    assert.doesNotMatch(err.content[0].text, /wanderson2|Wes Anderson2/);
    assert.match(err.content[0].text, /^Error: no device for/);
  });
});

test("signed links and the archive are not given out when names would be readable through them", async () => {
  await withEnv({ MCP_HIDE_USERNAMES: "1", MCP_HIDE_USERNAMES_FILES: "" }, () => assert.equal(linksAllowed(), false));
  await withEnv({ MCP_HIDE_USERNAMES: "1", MCP_HIDE_USERNAMES_FILES: "1" }, () => assert.equal(linksAllowed(), true));
  await withEnv({ MCP_HIDE_USERNAMES: "", MCP_HIDE_USERNAMES_FILES: "" }, () => assert.equal(linksAllowed(), true));
  const { root, dir } = folder({ "users.csv": USERS });
  await withEnv({ MCP_REPORTS_DIR: root, MCP_PUBLIC_URL: "https://x.example.com" }, async () => {
    const withLinks = await describeOutput(dir, { remote: true });
    assert.ok(withLinks.download_links, "links by default for a remote caller");
    const without = await describeOutput(dir, { remote: true, links: false });
    assert.equal(without.download_links, undefined);
    assert.equal(without.archive, undefined);
    assert.ok(without.output_files.length > 0, "names and sizes are still listed");
  });
});

test("a report run that fails still has its folder coded", async () => {
  const { root, dir } = folder({ "users.csv": USERS });
  await withEnv({ MCP_REPORTS_DIR: root, MCP_HIDE_USERNAMES: "1", MCP_HIDE_USERNAMES_FILES: "1", SIMPLEMDM_API_KEY: "" }, async () => {
    const result = await handleTool("run_fleet_audit", { out_dir: dir });
    assert.equal(result.success, false, "the run fails without a SimpleMDM key");
    assert.doesNotMatch(read(dir, "users.csv"), NAMES);
  });
});
