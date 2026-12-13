// The image tags pinned in the README and the example client configs must match this release, so a copied
// example never builds an older version than the one the docs describe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const NAME = "simplemdm-mcp";
const files = ["README.md", ...readdirSync(new URL("../examples/", import.meta.url)).map(f => `examples/${f}`)];

test("pinned image tags in the README and examples match package.json", () => {
  const stale = [];
  for (const file of files) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    for (const m of text.matchAll(new RegExp(`${NAME}:(\\d+\\.\\d+\\.\\d+)`, "g"))) if (m[1] !== version) stale.push(`${file}: ${m[0]}`);
  }
  assert.deepEqual(stale, [], `expected ${NAME}:${version}`);
});
