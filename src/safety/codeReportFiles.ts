// Opt-in (MCP_HIDE_USERNAMES_FILES, with MCP_HIDE_USERNAMES): once a report is finished, its text files are
// rewritten with codes instead of names, so the folder is safe to pass around. PDF and Word copies cannot be
// coded or revealed, so they are removed. The real names go to a private file (never listed or served) so the
// reveal script can still turn codes back into people.
// ponytail: names only, same limits as the live filter; a name the filter never learned stays in the file.

import { appendFileSync, chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { NAMES_FILE, hideUsernamesEnabled, type UsernameHider } from "./hideUsernames.js";

export { NAMES_FILE };
const TEXT_EXTENSIONS = new Set([".md", ".txt", ".csv", ".tsv", ".json", ".html", ".htm", ".log"]);
const NAMES_MODE = 0o600;

export const hideFilesEnabled = (): boolean =>
  hideUsernamesEnabled() && /^(1|true|on|yes)$/i.test(process.env.MCP_HIDE_USERNAMES_FILES ?? "");

export interface CodedFolder { coded: number; removed: string[] }

function files(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name), base) : [relative(base, join(dir, e.name))]);
}

export function codeReportFolder(dir: string, reportsRoot: string, hider: UsernameHider): CodedFolder {
  const all = files(dir);
  const text = all.filter((f) => TEXT_EXTENSIONS.has(extname(f).toLowerCase()));
  // Learn from every file first, so a name in one file is also caught in the others.
  const contents = new Map(text.map((f) => [f, readFileSync(join(dir, f), "utf8")]));
  contents.forEach((c) => hider.redactText(c));
  let coded = 0;
  for (const [f, content] of contents) {
    const out = hider.redactText(content);
    if (out !== content) { writeFileSync(join(dir, f), out); coded++; }
  }
  const removed = all.filter((f) => !TEXT_EXTENSIONS.has(extname(f).toLowerCase()));
  removed.forEach((f) => rmSync(join(dir, f), { force: true }));
  saveNames(reportsRoot, hider.names());
  return { coded, removed };
}

function saveNames(root: string, names: string[]): void {
  const file = join(root, NAMES_FILE);
  const have = new Set(existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/) : []);
  const fresh = names.filter((n) => n && !have.has(n));
  if (fresh.length === 0) return;
  appendFileSync(file, fresh.join("\n") + "\n", { mode: NAMES_MODE });
  chmodSync(file, NAMES_MODE);
}
