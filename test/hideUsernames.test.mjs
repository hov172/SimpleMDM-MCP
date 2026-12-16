import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { createUsernameHider, hideUsernamesEnabled } = await import("../dist/safety/hideUsernames.js");
const KEY = "k".repeat(32);

test("replaces user fields with the same stable code every time", () => {
  const h = createUsernameHider(KEY);
  const a = h.redact({ data: [{ attributes: { username: "jsmith", full_name: "Jane Smith", email: "jane@corp.com" } }] });
  const b = h.redact({ username: "JSmith" });
  const text = JSON.stringify(a);
  assert.doesNotMatch(text, /jsmith|Jane Smith|jane@corp\.com/i);
  assert.match(a.data[0].attributes.username, /^user-[0-9a-f]{8}$/);
  assert.equal(b.username, a.data[0].attributes.username, "case-insensitive and stable");
});

test("second pass hides learned names inside free text and other fields", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "jsmith", full_name: "Jane Smith" });
  const out = h.redact({ name: "Jane Smith's MacBook", log: "login by jsmith at 9am; jsmithson is someone else" });
  assert.doesNotMatch(JSON.stringify(out), /Jane Smith|by jsmith/);
  assert.match(out.log, /jsmithson/, "a longer word is left alone");
});

test("redacts plain text and learns CSV columns", () => {
  const h = createUsernameHider(KEY);
  h.redactText("serial,device,username,full_name\nC02X,Mac1,bdoe,Bob Doe\n");
  assert.doesNotMatch(h.redactText("Bob Doe uses bdoe"), /Bob|bdoe/);
});

test("restore turns a code in arguments back into the real name", () => {
  const h = createUsernameHider(KEY);
  const code = h.redact({ username: "jsmith" }).username;
  assert.deepEqual(h.restore({ search: code, n: 3 }), { search: "jsmith", n: 3 });
});

test("learns usernames from report users.csv files on disk", () => {
  const root = mkdtempSync(join(tmpdir(), "hide-"));
  mkdirSync(join(root, "run1"));
  writeFileSync(join(root, "run1", "users.csv"), 'serial,device,username,full_name,matched\nC1,M1,"kdoe","Kim, Doe",\n');
  const h = createUsernameHider(KEY);
  h.learnFromReports(root);
  assert.doesNotMatch(h.redactText("kdoe and Kim, Doe"), /kdoe|Kim/);
});

test("short or empty values are not learned, so ordinary words survive", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "al", full_name: "" });
  assert.equal(h.redactText("al is here"), "al is here");
});

test("setting is read from the environment per call", () => {
  delete process.env.MCP_HIDE_USERNAMES;
  assert.equal(hideUsernamesEnabled(), false);
  process.env.MCP_HIDE_USERNAMES = "1";
  assert.equal(hideUsernamesEnabled(), true);
  delete process.env.MCP_HIDE_USERNAMES;
});

// The filter also learns names from any users.csv under the reports folder; an empty one keeps these
// tests off the machine's own reports.
process.env.MCP_REPORTS_DIR = mkdtempSync(join(tmpdir(), "hide-reports-"));
process.env.SIMPLEMDM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "dummy-key";
const { withHiddenUsernames } = await import("../dist/index.js");

const call = (name, args, inner) => withHiddenUsernames(inner)({ params: { name, arguments: args } }, {});
const asText = (r) => r.content[0].text;

test("wrapper hides names in results, errors and plain text, and restores codes in arguments", async () => {
  process.env.MCP_HIDE_USERNAMES = "1";
  try {
    const seen = [];
    const first = await call("get_device_users", { device_id: 1 }, async () => ({
      content: [{ type: "text", text: JSON.stringify([{ attributes: { username: "wanderson", full_name: "Wes Anderson" } }]) }],
    }));
    assert.doesNotMatch(asText(first), /wanderson|Wes Anderson/);
    const code = JSON.parse(asText(first))[0].attributes.username;

    await call("list_devices", { search: code }, async (req) => { seen.push(req.params.arguments.search); return { content: [{ type: "text", text: "{}" }] }; });
    assert.deepEqual(seen, ["wanderson"], "the tool receives the real name");

    const err = await call("get_device", {}, async () => ({ content: [{ type: "text", text: "Error: no device for wanderson" }], isError: true }));
    assert.doesNotMatch(asText(err), /wanderson/);
    assert.equal(err.isError, true);

    const file = await call("read_report_file", {}, async () => ({ content: [{ type: "text", text: JSON.stringify({ encoding: "base64", content: "AAAA" }) }] }));
    assert.match(asText(file), /not plain text/);
  } finally { delete process.env.MCP_HIDE_USERNAMES; }
});

test("wrapper leaves results alone when the setting is off", async () => {
  delete process.env.MCP_HIDE_USERNAMES;
  const r = await call("get_device_users", {}, async () => ({ content: [{ type: "text", text: '{"username":"wanderson"}' }] }));
  assert.match(asText(r), /wanderson/);
});

test("directory-attribute login columns are hidden", () => {
  const h = createUsernameHider(KEY);
  const out = h.redact({ rows: [{ sAMAccountName: "bdoe", "User Principal Name": "bdoe@corp.com", LastLoggedOnUser: "ADMIN\\cwong", domain: "ADMIN" }] });
  assert.doesNotMatch(JSON.stringify(out), /bdoe|cwong/i);
  assert.equal(out.rows[0].domain, "ADMIN", "the domain itself is not a person");
});

test("a DOMAIN\\login also hides the bare login elsewhere", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "ADMIN\\jdoe" });
  const out = h.redactText("jdoe signed in; the domain is ADMIN");
  assert.doesNotMatch(out, /jdoe/);
  assert.match(out, /ADMIN/);
});

test("first and last names become codes in place but ordinary words survive", () => {
  const h = createUsernameHider(KEY);
  const out = h.redact({ userFirstName: "Will", userLastName: "May", note: "We will meet in May" });
  assert.match(out.userFirstName, /^user-[0-9a-f]{8}$/);
  assert.match(out.userLastName, /^user-[0-9a-f]{8}$/);
  assert.equal(out.note, "We will meet in May");
  assert.deepEqual(h.restore({ a: out.userFirstName }), { a: "Will" });
});

test("device names stay readable even when they hold a learned person's name", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "bdoe", full_name: "Bob Doe" });
  const out = h.redact({
    data: [{ attributes: { name: "Bob Doe's iMac", serial_number: "C02X", model: "iMac20,1", username: "bdoe" } }],
    rows: [{ ComputerName: "bdoe-laptop", user: "bdoe" }, { device_name: "Bob Doe Lab", hostname: "bdoe-mac" }],
    group: { name: "Bob Doe" }, log: "Bob Doe logged in",
  });
  const d = out.data[0].attributes;
  assert.equal(d.name, "Bob Doe's iMac");
  assert.match(d.username, /^user-[0-9a-f]{8}$/, "the username on a device is still coded");
  assert.equal(out.rows[0].ComputerName, "bdoe-laptop");
  assert.match(out.rows[0].user, /^user-[0-9a-f]{8}$/);
  assert.deepEqual([out.rows[1].device_name, out.rows[1].hostname], ["Bob Doe Lab", "bdoe-mac"]);
  assert.doesNotMatch(JSON.stringify([out.group, out.log]), /Bob Doe/, "a name outside a device record is still coded");
});

test("device names stay readable inside report text, and the person's own name elsewhere is still coded", () => {
  const h = createUsernameHider(KEY);
  const root = mkdtempSync(join(tmpdir(), "devtext-"));
  mkdirSync(join(root, "inventory-1"));
  writeFileSync(join(root, "inventory-1", "users.csv"), "username,full_name\nbdoe,Bob Doe\n");
  writeFileSync(join(root, "inventory-1", "devices.csv"), "serial_number,name,username\nC02X,Bob Doe's iMac,bdoe\nC02Y,bdoe,bdoe\n");
  h.learnFromReports(root);
  const md = "| device | owner |\n| --- | --- |\n| Bob Doe's iMac (C02X) | bdoe |\n\nBob Doe logged in to Bob Doe's iMac.";
  const out = h.redact({ report: md }).report;
  assert.match(out, /\| Bob Doe's iMac \(C02X\) \| user-[0-9a-f]{8} \|/, "device name kept, owner coded");
  assert.match(out, /^.*\n\nuser-[0-9a-f]{8} logged in to Bob Doe's iMac\.$/s, "the person is coded, the device name is not");
  const live = createUsernameHider(KEY);
  live.redact({ username: "bdoe", full_name: "Bob Doe" });
  live.redact({ data: [{ attributes: { name: "Lab Bob Doe Mac", serial_number: "C02Z" } }] });
  assert.match(live.redact({ note: "Lab Bob Doe Mac was reset by Bob Doe" }).note, /^Lab Bob Doe Mac was reset by user-[0-9a-f]{8}$/);
  assert.doesNotMatch(h.redact({ x: "bdoe" }).x, /bdoe/, "a device named like a username is still coded");
});

test("learnDeviceNames keeps those device names readable in text, and a username-like one is still coded", () => {
  const h = createUsernameHider(KEY);
  h.redact({ username: "bdoe", full_name: "Bob Doe" });
  assert.equal(h.learnDeviceNames(["Bob Doe - C02X-5001", "bdoe", "  ", "ab", "Bob Doe - C02X-5001"]), 2, "blank, short and repeated names are not new");
  const out = h.redactText("| Bob Doe - C02X-5001 (C02X) | bdoe | Bob Doe |");
  assert.match(out, /^\| Bob Doe - C02X-5001 \(C02X\) \| user-[0-9a-f]{8} \| user-[0-9a-f]{8} \|$/);
});
