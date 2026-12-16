// Opt-in (MCP_HIDE_USERNAMES_FILES, with MCP_HIDE_USERNAMES): once a report is finished, its text files are
// rewritten with codes instead of names, so the folder is safe to pass around. PDF and Word copies cannot be
// coded or revealed, so they are removed. The real names go to a private file (never listed or served) so the
// reveal script can still turn codes back into people.
// ponytail: names only, same limits as the live filter; a name the filter never learned stays in the file.

import { appendFileSync, statSync, chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { toCsv } from "../reports/engine/csv.js";
import { MANIFEST_COLUMNS, sha256 } from "../reports/engine/manifest.js";
import { NAMES_FILE, hideUsernamesEnabled, type UsernameHider } from "./hideUsernames.js";

export { NAMES_FILE };
const TEXT_EXTENSIONS = new Set([".md", ".txt", ".csv", ".tsv", ".json", ".html", ".htm", ".log"]);
const NAMES_MODE = 0o600;
// Documents and bundles cannot be coded or revealed, so they are removed. Other files (images, profiles) are left as they are.
const REMOVED_EXTENSIONS = new Set([".pdf", ".docx", ".doc", ".xlsx", ".pptx", ".zip", ".gz", ".tgz", ".sha256"]);
// A config backup is restore data: rewriting or removing anything in it would break the restore.
const isConfigBackup = (dir: string): boolean => /^config-backup-/.test(basename(dir));

export const hideFilesEnabled = (): boolean =>
  hideUsernamesEnabled() && /^(1|true|on|yes)$/i.test(process.env.MCP_HIDE_USERNAMES_FILES ?? "");

export interface CodedFolder { coded: number; removed: string[] }

function files(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name), base) : [relative(base, join(dir, e.name))]);
}

export function codeReportFolder(dir: string, reportsRoot: string, hider: UsernameHider): CodedFolder {
  if (isConfigBackup(dir)) return { coded: 0, removed: [] };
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
  const removed = all.filter((f) => REMOVED_EXTENSIONS.has(extname(f).toLowerCase()));
  removed.forEach((f) => rmSync(join(dir, f), { force: true }));
  all.filter((f) => f.endsWith("manifest.csv")).forEach((m) => fixManifest(dir, m, new Set(removed)));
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

// Quoted-field CSV reader (commas, quotes and line breaks inside quotes), enough for the report manifest.
function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; continue; }
    if (c === '"') quoted = true;
    else if (c === ",") { rows.at(-1)!.push(cell); cell = ""; }
    else if (c === "\n" || (c === "\r" && text[i + 1] === "\n")) { if (c === "\r") i++; rows.at(-1)!.push(cell); cell = ""; rows.push([]); }
    else cell += c;
  }
  if (cell !== "" || rows.at(-1)!.length > 0) rows.at(-1)!.push(cell);
  return rows.filter((r) => r.length > 0);
}

// After coding, the manifest must not list removed files, and its sizes and hashes must match what is on disk.
// Rows for things that are not files (disclosure notes) are left as they are.
function fixManifest(dir: string, manifest: string, removed: Set<string>): void {
  const file = join(dir, manifest), base = dirname(manifest);
  const [header, ...rows] = parseCsv(readFileSync(file, "utf8"));
  if (!header || header[0] !== "file") return;
  const col = (name: string): number => header.indexOf(name);
  const kept = rows.filter((r) => !removed.has(join(base, r[0] ?? "")));
  const fixed = kept.map((r) => {
    const path = join(dir, base, r[0] ?? "");
    if (!existsSync(path)) return r;
    const body = readFileSync(path);
    return r.map((cell, i) => (i === col("bytes") ? String(statSync(path).size) : i === col("sha256") ? sha256(body) : cell));
  });
  const out = fixed.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
  writeFileSync(file, toCsv(MANIFEST_COLUMNS.filter((c) => header.includes(c.header)), out));
}
