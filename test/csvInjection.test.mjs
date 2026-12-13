import test from "node:test";
import assert from "node:assert/strict";
import { toCsv } from "../dist/reports/engine/csv.js";
import { mdEsc } from "../dist/reports/engine/markdown.js";

test("csv: text cells starting with a formula character are neutralised, numbers are not", () => {
  const out = toCsv([{ key: "n", header: "n" }], [{ n: '=HYPERLINK("x")' }, { n: "+1 555" }, { n: "-5" }, { n: -5 }, { n: "-" }, { n: "ok" }]);
  const rows = out.split("\r\n").slice(1);
  assert.equal(rows[0], `"'=HYPERLINK(""x"")"`);
  assert.equal(rows[1], "'+1 555");
  assert.deepEqual(rows.slice(2), ["-5", "-5", "-", "ok"]);
});

test("markdown cells cannot carry raw HTML, images or line breaks", () => {
  assert.equal(mdEsc("<img src=x>"), "\\<img src=x>");
  assert.equal(mdEsc("a\nb|c"), "a b\\|c");
  assert.equal(mdEsc("![](/etc/hosts)"), "!\\[\\](/etc/hosts)");
  assert.equal(mdEsc("[click](https://evil.example)"), "\\[click\\](https://evil.example)"); // no live links from device names
});

test("audit redaction reaches nested values and spares look-alike keys", async () => {
  const { redactArgs } = await import("../dist/safety/audit.js");
  const out = redactArgs({ pin: "123456", mapping: "kept", body: { wifi: { password: "pw", ssid: "x" } }, list: [{ token: "t" }] });
  assert.equal(out.pin, "[REDACTED]");
  assert.equal(out.mapping, "kept");
  assert.equal(out.body.wifi.password, "[REDACTED]");
  assert.equal(out.body.wifi.ssid, "x");
  assert.equal(out.list[0].token, "[REDACTED]");
});
