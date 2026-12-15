// docs/tool-names.md must list exactly the registered tools, and the examples in docs/tools.md must work as written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.SIMPLEMDM_TEST_MODE = "true";
process.env.SIMPLEMDM_API_KEY = "dummy-key";

const { TOOLS, filterTools } = await import("../dist/index.js");
const { WRITE_TIERS } = await import("../dist/safety/tiers.js");
const isWrite = name => name in WRITE_TIERS;
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("docs/tool-names.md lists every registered tool exactly once", () => {
  const listed = [...read("docs/tool-names.md").matchAll(/^\| `([^`]+)` \|/gm)].map(m => m[1]);
  assert.deepEqual([...listed].sort(), TOOLS.map(t => t.name).sort());
});

// Each fenced block in "Choosing which tools to expose" that sets SIMPLEMDM_TOOL_* is run through the real filter.
const section = read("docs/tools.md").split("## Choosing which tools to expose")[1].split(/\n## /)[0];
const examples = [...section.matchAll(/(?:^|\n)([^\n]*)\n\n?```\n([\s\S]*?)```/g)].map(m => {
  const lines = m[2].trim().split("\n");
  const env = Object.fromEntries(lines.filter(l => /^SIMPLEMDM_TOOL_(ALLOW|DENY)LIST=/.test(l)).map(l => l.split(/=(.*)/s).slice(0, 2)));
  const text = lines.find(l => l.startsWith("#")) ?? m[1];
  const count = Number(text.match(/(\d+) of \d+|(\d+) tools/)?.slice(1).find(Boolean));
  return { env, count, text };
}).filter(e => Object.keys(e.env).length > 0);

test("the docs have examples to check", () => assert.ok(examples.length >= 6));

for (const { env, count, text } of examples) {
  test(`example works as documented: ${Object.values(env)[0].slice(0, 50)}`, () => {
    const r = filterTools(TOOLS, env.SIMPLEMDM_TOOL_ALLOWLIST, env.SIMPLEMDM_TOOL_DENYLIST);
    assert.deepEqual(r.unmatched, [], "a pattern matches nothing");
    assert.equal(r.tools.length, count, `the docs say ${count} (${text.trim()})`);
  });
}

test("starter sets are read-only", () => {
  const starters = section.split("### Starter sets")[1];
  const values = [...starters.matchAll(/^SIMPLEMDM_TOOL_ALLOWLIST=(.*)$/gm)].map(m => m[1]);
  assert.equal(values.length, 3);
  for (const v of values) {
    const { tools } = filterTools(TOOLS, v);
    assert.deepEqual(tools.filter(t => isWrite(t.name)).map(t => t.name), [], "a starter set exposes a write tool");
  }
});
