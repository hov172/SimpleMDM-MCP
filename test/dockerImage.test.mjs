import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");

test("the image carries the reveal script, so Docker users need no Node install to use it", () => {
  assert.match(dockerfile, /COPY[^\n]*scripts\/reveal-usernames\.mjs/);
});

test("the reveal script sits where it can find the compiled code (../dist) and the reports folder", () => {
  // The script loads ../dist/safety/hideUsernames.js and reads ./reports from the folder above it.
  assert.match(dockerfile, /COPY[^\n]*\/app\/dist \.\/dist/);
  assert.match(dockerfile, /COPY[^\n]*scripts\/reveal-usernames\.mjs[^\n]*\.\/scripts\//);
});

test("setup and admin scripts stay out of the image", () => {
  assert.doesNotMatch(dockerfile, /COPY[^\n]*scripts\/admin-ui/);
  assert.doesNotMatch(dockerfile, /COPY[^\n]*fly-setup/);
});
