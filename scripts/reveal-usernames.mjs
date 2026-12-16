#!/usr/bin/env node
// Turn hidden-username codes ("user-7f3a09bc") in a text file back into real names. Run it yourself on your
// own computer: it writes the real names to a file and prints only a count, never a name. Do not run it
// through Claude, or the names would be shown to it.
//
//   MCP_HIDE_USERNAMES_KEY=<key> node scripts/reveal-usernames.mjs --in summary.md
//   node scripts/reveal-usernames.mjs --in summary.md --key-file reports/fly-<app>-admin-token.txt
//
// Names come from hidden-names.txt (saved by the server when report files are coded) and the users.csv files under the reports folder, plus an optional --names file (one name per
// line; lines starting with # are ignored) for people who are not in any report.
// ponytail: names only; a code for a name that is in neither place stays a code (the count says how many).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const TEXT_EXTENSIONS = new Set([".md", ".txt", ".csv", ".tsv", ".json", ".html", ".htm", ".log"]);
const CODE = /\buser-[0-9a-f]{8}\b/g;
const HERE = dirname(fileURLToPath(import.meta.url));

const USAGE = `Usage: node scripts/reveal-usernames.mjs --in <file> [--out <file>] [--reports <folder>] [--names <file>] [--key-file <file>]
The key comes from MCP_HIDE_USERNAMES_KEY, or from --key-file (the 64-character line in it is used).
Text files only (.md .txt .csv .tsv .json .html .htm .log). The output file is new, owner-only, and never overwritten.`;

const fail = (message) => { console.error(`Error: ${message}`); process.exit(2); };
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function readKey(keyFile) {
  const fromEnv = (process.env.MCP_HIDE_USERNAMES_KEY ?? "").trim();
  if (fromEnv) return fromEnv;
  if (!keyFile) return fail("the key is missing. Set MCP_HIDE_USERNAMES_KEY or pass --key-file.");
  if (!existsSync(keyFile)) return fail(`the key file ${keyFile} does not exist.`);
  const text = readFileSync(keyFile, "utf8");
  return text.match(/^[0-9a-f]{64}$/m)?.[0] ?? (text.trim() || fail("the key file is empty."));
}

function defaultOut(input) {
  const ext = extname(input);
  return join(dirname(input), `${basename(input, ext)}.revealed${ext}`);
}

async function loadHider(key) {
  try {
    return (await import(pathToFileURL(resolve(HERE, "..", "dist", "safety", "hideUsernames.js")).href)).createUsernameHider(key);
  } catch {
    return fail("the compiled code is missing. Run `npm run build` first.");
  }
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: {
      in: { type: "string" }, out: { type: "string" }, reports: { type: "string" },
      names: { type: "string" }, "key-file": { type: "string" }, help: { type: "boolean" },
    } }));
  } catch (error) { return fail(`${error.message}\n${USAGE}`); }
  if (values.help) return console.log(USAGE);
  if (!values.in) return fail(`--in is required.\n${USAGE}`);

  const input = resolve(values.in);
  if (!existsSync(input)) return fail(`${input} does not exist.`);
  if (!TEXT_EXTENSIONS.has(extname(input).toLowerCase())) return fail("only plain text files can be revealed (.md .txt .csv .tsv .json .html .htm .log). Reveal the source text, not a PDF or Word file.");
  const output = resolve(values.out ?? defaultOut(input));
  if (existsSync(output)) return fail(`${output} already exists. Choose another --out or delete it first.`);

  const hider = await loadHider(readKey(values["key-file"]));
  hider.learnFromReports(resolve(values.reports ?? process.env.MCP_REPORTS_DIR ?? join(HERE, "..", "reports")));
  if (values.names) {
    if (!existsSync(values.names)) return fail(`the names file ${values.names} does not exist.`);
    for (const line of readFileSync(values.names, "utf8").split(/\r?\n/)) {
      const name = line.trim();
      if (name && !name.startsWith("#")) hider.redact({ username: name });
    }
  }

  const text = readFileSync(input, "utf8");
  const revealed = hider.restore(text);
  const total = (text.match(CODE) ?? []).length;
  const unmatched = (revealed.match(CODE) ?? []).length;
  writeFileSync(output, revealed, { flag: "wx", mode: 0o600 });
  console.log(`${plural(total - unmatched, "code")} replaced, ${plural(unmatched, "code")} not matched.`);
  console.log(`Wrote ${output} (readable only by you).`);
  if (unmatched > 0) console.log("Not matched means the key differs from the server's, or the person is in no users.csv. Pass --names with a list of names to try.");
}

await main();
