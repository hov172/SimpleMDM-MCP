import { test } from "node:test";
import assert from "node:assert/strict";

test("the archive leaves out a nested audit folder and deeply nested private files", async () => {
  const { mkdirSync: mk, writeFileSync: wf, mkdtempSync: mt } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const { tmpdir: td } = await import("node:os");
  const { join: j } = await import("node:path");
  const root = mt(j(td(), "arch-"));
  const out = j(root, "run"); mk(j(out, "audit-log"), { recursive: true });
  wf(j(out, "report.csv"), "a\n"); for (let i = 0; i < 12; i++) wf(j(out, `f${i}.txt`), "x\n"); wf(j(out, "audit-log", "w.jsonl"), "secret\n");
  const deep = j(out, ...Array(70).fill("d")); mk(deep, { recursive: true }); wf(j(deep, ".accounts.json"), "[]");
  wf(j(out, "Fly-Users.txt.123.tmp"), "private");
  process.env.MCP_REPORTS_DIR = root; process.env.MCP_WRITE_AUDIT_DIR = j(out, "audit-log");
  process.env.MCP_PUBLIC_URL = "https://x.example"; process.env.MCP_ADMIN_TOKEN = "t".repeat(40);
  const { describeOutput } = await import("../dist/reportFiles.js");
  const d = await describeOutput(out, { remote: true });
  const listing = execFileSync("tar", ["-tzf", j(out, d.archive.path.split("/").pop())]).toString();
  assert.match(listing, /report\.csv/);
  assert.doesNotMatch(listing, /w\.jsonl|\.accounts\.json|fly-users\.txt/i);
});
