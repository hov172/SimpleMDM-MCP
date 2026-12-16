// Hide usernames from the AI. When MCP_HIDE_USERNAMES is on, every tool result is filtered before it
// reaches the model: the value of a username, login, email or full-name field becomes a stable code
// ("user-7f3a09bc"), in JSON keys and in CSV, Markdown and HTML table columns. Nothing else is touched:
// device names, app and group names and free text are left as they are.
// Codes in later tool arguments are turned back into the real name, so lookups and writes still work.
// ponytail: a username written in free text, or in a column with an unusual name, is not caught. The learned
// names live in memory only (they feed restore and the reveal script).

import { createHmac, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { codeFields, csvRecords, csvValue } from "./codeFields.js";

const MIN_NAME_LENGTH = 3;
const SCAN_INTERVAL_MS = 5000;
const SCAN_MAX_DEPTH = 4;
// Real names saved when report files are coded (MCP_HIDE_USERNAMES_FILES), one per line, so codes can be revealed later.
export const NAMES_FILE = "hidden-names.txt";
const CODE_PATTERN = /\buser-[0-9a-f]{8}\b/g;
// A learned name shorter than this is not swept out of free text, so short common words are left alone.
const MIN_SWEEP_LENGTH = 4;
const TABLE_EXTENSIONS = new Set([".csv", ".md", ".html", ".htm"]);
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[_\-\s]/g, "");

// Keys whose string value is a person. Compared after lowercasing and dropping "_", "-" and spaces.
const HIDDEN_KEYS = new Set([
  "username", "fullname", "displayname", "email", "useremail", "login",
  "loggedinuser", "lastuser", "primaryuser", "assignedto", "owner",
  // Login names under other labels: the usual directory attributes.
  "userfullname", "userdisplayname", "userlogin", "loginname", "logonname", "accountname",
  "samaccountname", "userprincipalname", "upn", "lastloggedonuser", "lastlogonuser", "consoleuser", "currentuser",
]);
// Parts of a name. Their value becomes a code where it stands, but is not searched for elsewhere, so a
// first name such as "Will" or "May" does not turn ordinary words into codes.
const NAME_PART_KEYS = new Set(["firstname", "lastname", "givenname", "surname", "userfirstname", "userlastname"]);

export const hideUsernamesEnabled = (): boolean => /^(1|true|on|yes)$/i.test(process.env.MCP_HIDE_USERNAMES ?? "");

/** True for a column or key that holds a person (a username, full name, email, or a part of a name). */
export const isUserColumn = (header: string): boolean => {
  const key = normalizeKey(header);
  return HIDDEN_KEYS.has(key) || NAME_PART_KEYS.has(key);
};

/** Split one CSV line into cells, honouring double quotes. */
export function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { cells.push(cell); cell = ""; } else cell += c;
  }
  cells.push(cell);
  return cells;
}

export interface UsernameHider {
  redact<T>(value: T): T;
  redactText(text: string): string;
  /** A whole file's text, coded by its type (a JSON file by key, other text by table column). Call it on the whole file, not a page. */
  redactFile(text: string, extension: string): string;
  /** Codes every learned name found in a text, wherever it stands. Used where there is no table or key to go by. */
  sweep(text: string): string;
  restore<T>(value: T): T;
  /** The first username code in the value that this server never issued, or undefined. */
  unresolved(value: unknown): string | undefined;
  learnFromReports(root: string): void;
  /** Every real name learned so far (first spelling seen). */
  names(): string[];
  /** The stable code for one name, remembered so it can be revealed later. */
  codeName(raw: string): string;
}

export function createUsernameHider(key: string | Buffer = randomBytes(32)): UsernameHider {
  const known = new Map<string, string>(); // lowercased name -> code
  const original = new Map<string, string>(); // code -> first-seen spelling
  const sweepable = new Map<string, string>(); // lowercased name -> code, for names that may be swept out of free text
  let sweepRe: RegExp | undefined;
  let sweepSize = -1;
  let lastScanStart = 0;

  const codeFor = (name: string): string =>
    `user-${createHmac("sha256", key).update(name.toLowerCase()).digest("hex").slice(0, 8)}`;

  function learn(raw: string): void {
    const name = raw.trim();
    const lower = name.toLowerCase();
    if (name.length < MIN_NAME_LENGTH || known.has(lower) || /^user-[0-9a-f]{8}$/.test(lower)) return; // a code is never a name
    const code = codeFor(lower);
    known.set(lower, code);
    sweepable.set(lower, code);
    if (!original.has(code)) original.set(code, name);
    // An email also hides its local part, and a DOMAIN\login its login: both are usually the username.
    const alias = (part: string): void => { if (part.length >= MIN_NAME_LENGTH && !known.has(part)) { known.set(part, code); sweepable.set(part, code); } };
    if (lower.includes("@")) alias(lower.split("@")[0]);
    if (lower.includes("\\")) alias(lower.slice(lower.lastIndexOf("\\") + 1));
  }

  // A name part becomes its own code in place, and can be restored, but is not swept for elsewhere.
  function codePart(raw: string, sweepOut = true): string {
    const name = raw.trim();
    if (name.length === 0) return raw;
    const code = codeFor(name.toLowerCase());
    if (!original.has(code)) original.set(code, name);
    if (sweepOut) sweepable.set(name.toLowerCase(), code);
    return code;
  }

  const sweep = (text: string): string => {
    if (sweepable.size !== sweepSize) {
      const names = [...sweepable.keys()].filter((n) => n.length >= MIN_SWEEP_LENGTH).sort((a, b) => b.length - a.length).map(escapeRegExp);
      sweepRe = names.length > 0 ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names.join("|")})(?![\\p{L}\\p{N}_])`, "giu") : undefined;
      sweepSize = sweepable.size;
    }
    return sweepRe ? text.replace(sweepRe, (m) => sweepable.get(m.toLowerCase()) ?? m) : text;
  };

  function unresolved(value: unknown): string | undefined {
    if (typeof value === "string") return [...value.matchAll(new RegExp(CODE_PATTERN.source, "g"))].map((m) => m[0]).find((c) => !original.has(c));
    if (Array.isArray(value)) { for (const v of value) { const found = unresolved(v); if (found) return found; } return undefined; }
    if (value === null || typeof value !== "object") return undefined;
    for (const v of Object.values(value as Record<string, unknown>)) { const found = unresolved(v); if (found) return found; }
    return undefined;
  }

  function learnCsv(text: string): void {
    const records = csvRecords(text);
    const columns = (records[0]?.cells ?? []).flatMap((h, i) => (HIDDEN_KEYS.has(normalizeKey(csvValue(h))) ? [i] : []));
    for (const { cells } of records.slice(1)) for (const i of columns) if (cells[i]) learn(csvValue(cells[i]));
  }

  const mapStrings = (value: unknown, fn: (s: string) => string): unknown => {
    if (typeof value === "string") return fn(value);
    if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, mapStrings(v, fn)]));
  };

  // Code a user field's value; a value shorter than the minimum name length is left alone.
  const codeField = (raw: string): string => (raw.trim().length < MIN_NAME_LENGTH ? raw : codePart(raw));

  // A first or last name is coded where it stands but never swept out of other text.
  const codeNamePart = (raw: string): string => (raw.trim().length < MIN_NAME_LENGTH ? raw : codePart(raw, false));

  // Tables inside a string (a Markdown report, CSV or HTML text): only the user columns are coded.
  const codeTables = (text: string): string => {
    let out = text;
    if (out.includes("|")) out = codeFields(out, ".md", codeField);
    if (/<table/i.test(out)) out = codeFields(out, ".html", codeField);
    if (out.includes(",") && out.includes("\n")) out = codeFields(out, ".csv", codeField);
    return out;
  };

  // A value is coded only under a user key (see HIDDEN_KEYS and NAME_PART_KEYS).
  const redactValue = (value: unknown): unknown => {
    if (typeof value === "string") return codeTables(value);
    if (Array.isArray(value)) return value.map(redactValue);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => {
      const isUser = isUserColumn(k);
      const coder = NAME_PART_KEYS.has(normalizeKey(k)) ? codeNamePart : codeField;
      if (isUser && typeof v === "string") return [k, coder(v)];
      if (isUser && Array.isArray(v)) return [k, v.map((x) => (typeof x === "string" ? coder(x) : redactValue(x)))];
      return [k, redactValue(v)];
    }));
  };

  function scan(dir: string, depth: number): void {
    if (depth > SCAN_MAX_DEPTH) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isDirectory()) { scan(path, depth + 1); continue; }
      const isNames = e.name === NAMES_FILE;
      if (!isNames && e.name !== "users.csv" && e.name !== "devices.csv") continue;
      try {
        if (statSync(path).mtimeMs <= lastScanStart) continue;
        const text = readFileSync(path, "utf8");
        if (isNames) text.split(/\r?\n/).forEach(learn); else learnCsv(text);
      } catch { /* unreadable file: skip */ }
    }
  }

  return {
    redact: <T>(value: T): T => redactValue(value) as T,
    redactText: (text) => codeTables(text),
    redactFile(text, extension) {
      const ext = extension.toLowerCase();
      if (ext === ".json" || ext === ".tsv") return codeFields(text, ext, codeField, sweep);
      if (TABLE_EXTENSIONS.has(ext)) return codeTables(text);
      return sweep(codeTables(text)); // any other text: tables as before, then the learned names
    },
    sweep,
    unresolved,
    restore: <T>(value: T): T => mapStrings(value, (s) => s.replace(CODE_PATTERN, (code) => original.get(code) ?? code)) as T,
    names: () => [...original.values()],
    codeName: codePart,
    learnFromReports(root) {
      const now = Date.now();
      if (now - lastScanStart < SCAN_INTERVAL_MS) return;
      const previous = lastScanStart;
      lastScanStart = now;
      const before = lastScanStart;
      lastScanStart = previous; // files newer than the previous scan are read this time
      scan(root, 0);
      lastScanStart = before;
    },
  };
}

// One hider per process. MCP_HIDE_USERNAMES_KEY keeps codes the same across restarts.
let shared: UsernameHider | undefined;
export const sharedHider = (): UsernameHider =>
  (shared ??= createUsernameHider(process.env.MCP_HIDE_USERNAMES_KEY || undefined));
