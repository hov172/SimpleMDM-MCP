// Regression tests for the second audit round.
process.env.SIMPLEMDM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "test-dummy-key";

import { test } from "node:test";
import assert from "node:assert/strict";

const { isPrivateFileName } = await import("../dist/reportFiles.js");
const { buildSafariBookmarksPayload } = await import("../dist/safariBookmarks.js");
const { buildWifiProfilePayload } = await import("../dist/appleSchemas.js");
const { parseTerm } = await import("../dist/reports/domain/query.js");

test("saved tokens and the people list are never report files", () => {
  for (const n of [".accounts.json", ".accounts.json.tmp", "fly-users.txt", "fly-myapp-token.txt", "fly-myapp-admin-token.txt"]) assert.equal(isPrivateFileName(n), true, n);
  for (const n of ["summary.txt", "fly-notes.txt", "audit.csv"]) assert.equal(isPrivateFileName(n), false, n);
});

test("Safari bookmarks accept only http(s) links and trim them", () => {
  const ok = buildSafariBookmarksPayload({ group_title: "G", bookmarks: [{ title: "a", url: "  https://example.com/x " }] });
  assert.match(JSON.stringify(ok), /"URL":"https:\/\/example\.com\/x"/);
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "example.com"]) {
    assert.throws(() => buildSafariBookmarksPayload({ group_title: "G", bookmarks: [{ title: "a", url }] }), /http/);
  }
});

test("a hidden Wi-Fi network uses Apple's HIDDEN_NETWORK key", () => {
  const { payload } = buildWifiProfilePayload({ ssid: "x", hidden_network: true });
  assert.equal(payload.HIDDEN_NETWORK, true);
  assert.ok(!("HiddenNetwork" in payload));
});

test("seen:<=DAY includes the whole day, and bare days are UTC", () => {
  const le = parseTerm("seen:<=2025-01-01").alts[0];
  assert.equal(le.t, Date.parse("2025-01-01T23:59:59.999Z"));
  const ge = parseTerm("seen:>=2025-01-01").alts[0];
  assert.equal(ge.t, Date.parse("2025-01-01T00:00:00Z"));
});

test("macOS eligibility: Apple silicon reaches 27, Intel stops at 26 or earlier", async () => {
  const { maxMacOSMajorFor } = await import("../dist/index.js");
  for (const m of ["Mac17,2", "Mac16,1", "Mac14,2", "Macmini9,1", "MacBookAir10,1", "MacBookPro18,3", "iMac21,1"]) assert.equal(maxMacOSMajorFor(m), 27, m);
  assert.equal(maxMacOSMajorFor("MacPro7,1"), 26);
  assert.equal(maxMacOSMajorFor("MacBookPro13,1"), 12, "2016 MacBook Pro: Ventura needs 2017 or later");
  assert.equal(maxMacOSMajorFor("MacBookAir8,1"), 14);
  assert.equal(maxMacOSMajorFor("MacBookPro12,1"), 12);
  assert.equal(maxMacOSMajorFor("MacBookPro11,1"), 11);
});
