// Hide usernames from the AI. When MCP_HIDE_USERNAMES is on, every tool result is filtered before it
// reaches the model: user fields become stable codes ("user-7f3a09bc"), and a second pass swaps any
// learned name found anywhere else in the text (device names, logs, report text) for the same code.
// Codes in later tool arguments are turned back into the real name, so lookups and writes still work.
// ponytail: the learned names live in memory only (a restart forgets them until the next result brings
// them back); free-text names that never appeared in a user field (e.g. "Jane's MacBook") are not caught.

import { createHmac, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const MIN_NAME_LENGTH = 3;
const SCAN_INTERVAL_MS = 5000;
const SCAN_MAX_DEPTH = 4;
// Real names saved when report files are coded (MCP_HIDE_USERNAMES_FILES), one per line, so codes can be revealed later.
export const NAMES_FILE = "hidden-names.txt";
const CODE_PATTERN = /\buser-[0-9a-f]{8}\b/g;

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
// A device's own name is not a person: these keys are left readable, and so is `name` on a device record.
const DEVICE_NAME_KEYS = new Set(["devicename", "computername", "hostname", "localhostname"]);
const DEVICE_MARKER_KEYS = new Set(["serialnumber", "serial", "udid", "model", "modelid", "modelname"]);

export const hideUsernamesEnabled = (): boolean => /^(1|true|on|yes)$/i.test(process.env.MCP_HIDE_USERNAMES ?? "");

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
  restore<T>(value: T): T;
  learnFromReports(root: string): void;
  /** Keep these device names readable in text (a list loaded up front). Returns how many were new. */
  learnDeviceNames(names: string[]): number;
  /** Every real name learned so far (first spelling seen). */
  names(): string[];
  /** The stable code for one name, remembered so it can be revealed later. */
  codeName(raw: string): string;
}

export function createUsernameHider(key: string | Buffer = randomBytes(32)): UsernameHider {
  const known = new Map<string, string>(); // lowercased name -> code
  const original = new Map<string, string>(); // code -> first-seen spelling
  let matcher: RegExp | undefined;
  let matcherSize = -1;
  let lastScanStart = 0;
  const deviceNames = new Set<string>(); // lowercased device names, kept readable in text
  let deviceMatcher: RegExp | undefined;
  let deviceMatcherSize = -1;

  const codeFor = (name: string): string =>
    `user-${createHmac("sha256", key).update(name.toLowerCase()).digest("hex").slice(0, 8)}`;

  function learn(raw: string): void {
    const name = raw.trim();
    const lower = name.toLowerCase();
    if (name.length < MIN_NAME_LENGTH || known.has(lower) || /^user-[0-9a-f]{8}$/.test(lower)) return; // a code is never a name
    const code = codeFor(lower);
    known.set(lower, code);
    if (!original.has(code)) original.set(code, name);
    // An email also hides its local part, and a DOMAIN\login its login: both are usually the username.
    const alias = (part: string): void => { if (part.length >= MIN_NAME_LENGTH && !known.has(part)) known.set(part, code); };
    if (lower.includes("@")) alias(lower.split("@")[0]);
    if (lower.includes("\\")) alias(lower.slice(lower.lastIndexOf("\\") + 1));
  }

  // A name part becomes its own code in place, and can be restored, but is not swept for elsewhere.
  function codePart(raw: string): string {
    const name = raw.trim();
    if (name.length === 0) return raw;
    const code = codeFor(name.toLowerCase());
    if (!original.has(code)) original.set(code, name);
    return code;
  }

  const learnDevice = (raw: string): void => { const n = raw.trim().toLowerCase(); if (n.length >= MIN_NAME_LENGTH) deviceNames.add(n); };
  const isDeviceKey = (key: string, hasMarker: boolean): boolean => DEVICE_NAME_KEYS.has(key) || (hasMarker && key === "name");

  const sweepNames = (text: string): string => {
    if (!matcher || matcherSize !== known.size) {
      const names = [...known.keys()].sort((a, b) => b.length - a.length).map(escapeRegex);
      matcher = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.join("|")})(?![\\p{L}\\p{N}])`, "giu");
      matcherSize = known.size;
    }
    return text.replace(matcher, (hit) => known.get(hit.toLowerCase()) ?? hit);
  };

  // Device names are left as they are. A device named exactly like a known person is not protected.
  // ponytail: a device name is matched as a whole string anywhere in the text, so a name that is also a common
  // phrase is left readable there; the catch is a person's name written inside such a phrase.
  function sweep(text: string): string {
    if (known.size === 0 || text === "") return text;
    const protectable = [...deviceNames].filter((n) => !known.has(n));
    if (protectable.length === 0) return sweepNames(text);
    if (!deviceMatcher || deviceMatcherSize !== deviceNames.size + known.size) {
      const alt = protectable.sort((a, b) => b.length - a.length).map(escapeRegex).join("|");
      deviceMatcher = new RegExp(`((?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}]))`, "giu");
      deviceMatcherSize = deviceNames.size + known.size;
    }
    return text.split(deviceMatcher).map((part, i) => (i % 2 === 1 ? part : sweepNames(part))).join("");
  }

  function learnCsv(text: string): void {
    const lines = text.split(/\r?\n/);
    const headers = csvCells(lines[0] ?? "").map(normalizeKey);
    const hasMarker = headers.some((h) => DEVICE_MARKER_KEYS.has(h));
    const columns = headers.flatMap((h, i) => (HIDDEN_KEYS.has(h) ? [i] : []));
    const deviceColumns = headers.flatMap((h, i) => (isDeviceKey(h, hasMarker) ? [i] : []));
    if (columns.length === 0 && deviceColumns.length === 0) return;
    for (const line of lines.slice(1)) {
      const cells = csvCells(line);
      for (const i of columns) if (cells[i]) learn(cells[i]);
      for (const i of deviceColumns) if (cells[i]) learnDevice(cells[i]);
    }
  }

  function learnKeys(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(learnKeys); return; }
    if (value === null || typeof value !== "object") return;
    const entries = Object.entries(value as Record<string, unknown>);
    const hasMarker = entries.some(([k]) => DEVICE_MARKER_KEYS.has(normalizeKey(k)));
    for (const [k, v] of entries) {
      if (typeof v === "string" && HIDDEN_KEYS.has(normalizeKey(k))) learn(v);
      else if (typeof v === "string" && isDeviceKey(normalizeKey(k), hasMarker)) learnDevice(v);
      else learnKeys(v);
    }
  }

  const mapStrings = (value: unknown, fn: (s: string) => string): unknown => {
    if (typeof value === "string") return fn(value);
    if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, mapStrings(v, fn)]));
  };

  // Like mapStrings with sweep, but a name part under its own key becomes a code in place, and a device's own
  // name is left readable (a device record is one with a serial number, UDID or model).
  const redactValue = (value: unknown): unknown => {
    if (typeof value === "string") return sweep(value);
    if (Array.isArray(value)) return value.map(redactValue);
    if (value === null || typeof value !== "object") return value;
    const entries = Object.entries(value as Record<string, unknown>);
    const isDevice = entries.some(([k]) => DEVICE_MARKER_KEYS.has(normalizeKey(k)));
    return Object.fromEntries(entries.map(([k, v]) => {
      const key = normalizeKey(k);
      if (typeof v === "string" && (DEVICE_NAME_KEYS.has(key) || (isDevice && key === "name"))) return [k, v];
      return [k, typeof v === "string" && NAME_PART_KEYS.has(key) ? codePart(v) : redactValue(v)];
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
    // Learn from user fields first so the sweep sees every name in this result, then replace everywhere.
    redact: <T>(value: T): T => { learnKeys(value); return redactValue(value) as T; },
    redactText: (text) => { learnCsv(text); return sweep(text); },
    restore: <T>(value: T): T => mapStrings(value, (s) => s.replace(CODE_PATTERN, (code) => original.get(code) ?? code)) as T,
    names: () => [...original.values()],
    codeName: codePart,
    learnDeviceNames(names) {
      const before = deviceNames.size;
      names.forEach(learnDevice);
      return deviceNames.size - before;
    },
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
