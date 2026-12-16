#!/usr/bin/env node
// Local admin UI for the Fly.io deployment (Option A). Runs on YOUR computer only.
//
//   FLY_APP=<app> node scripts/admin-ui.mjs [--no-open]
//   MCP_SERVER_URL=https://host[:port] MCP_ADMIN_TOKEN=... node scripts/admin-ui.mjs   (any server, e.g. Docker)
//
// Serves a small page on 127.0.0.1 (port 47300, or any free port if that is busy) and prints a one-time link
// and a 6-digit PIN. The link carries a
// single-use code that the page swaps for a per-launch key held only in the page's memory.
// It manages per-person MCP tokens. With MCP_ADMIN_TOKEN set it uses the server's /admin/accounts
// endpoints; otherwise it uses the registry file shared with scripts/fly-users.sh (reports/fly-users.txt)
// and applies it to Fly with `fly secrets import` over stdin.
// On Fly it also edits the tool allow/deny lists (stored in reports/fly-tool-lists.json and applied as
// Fly secrets, which override fly.toml) and can REPLACE the SimpleMDM API key. The key is
// write-only: validated, sent to Fly over stdin, never stored by this page or readable.
// By server address (MCP_SERVER_URL) it manages people, shows the server's settings read-only and, when the
// server runs with MCP_CREDENTIAL_STORE=1, replaces the key: the SERVER saves it encrypted on its volume.
// Exits after 30 minutes idle.
//
// Options: --users-file PATH (where the people list is kept), --no-open.
// Optional: MCP_ADMIN_TOKEN, FLY_BIN, FLY_USERS_FILE, FLY_RETENTION_FILE, FLY_TOOL_LISTS_FILE, FLY_LIMITS_FILE, FLY_ADMIN_SETTINGS_FILE, SIMPLEMDM_API_URL, ADMIN_UI_PORT (default 47300), ADMIN_UI_IDLE_MINUTES.
import { execFile, execFileSync } from "node:child_process";
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { registryLocationProblem } from "./registry-location.mjs";

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/; // no leading "-": a name must never read as a flag
const APP_PATTERN = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const TOOL_PATTERN = /^[a-z0-9_*]{1,80}$/;
const SERVER_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][0-9A-Za-z.-]{1,30})?$/; // what the server calls itself; anything else is not shown
const MAX_TOOL_PATTERNS = 300;
const MAX_STARS = 6;
const MAX_PATH_LENGTH = 500;
const VOLUME_NAME = "reports_data";
const MAX_VOLUME_GB = 10; // a volume can grow but never shrink, so growth is capped here (and billed by Fly)
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const LISTED_FOLDER = /^(\d+)\t(\d+)\t([^\t]+)$/;
const VOLUME_ID = /^vol_[a-z0-9]+$/;
const FILE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const MAX_FILE_DEPTH = 4;
const WAKE_ATTEMPTS = 6;
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024; // the page holds a download in memory, so it is capped
const RETENTION_AGE_VAR = "MCP_REPORTS_MAX_AGE_DAYS";
const RETENTION_KEEP_VAR = "MCP_REPORTS_KEEP_LATEST";
const DEFAULT_KEEP_LATEST = 3;
const MAX_RETENTION_DAYS = 3650;
const MAX_KEEP_LATEST = 100;
// Fixed command, no caller input: free space of the volume, then size, age and name of each report folder.
export const REMOTE_LIST = `sh -c 'cd /app/reports && df -Pk . | tail -n 1 && for d in */; do [ -d "$d" ] && printf "%s\\t%s\\t%s\\n" "$(du -sk "$d" | cut -f1)" "$(stat -c %Y "$d")" "\${d%/}"; done; true'`;
const PICKER_TIMEOUT_MS = 5 * 60 * 1000;
const NO_MATCH = "__none__"; // placeholder that matches no tool, to override a fly.toml default with "empty"
const ALLOW_VAR = "SIMPLEMDM_TOOL_ALLOWLIST";
const DENY_VAR = "SIMPLEMDM_TOOL_DENYLIST";
const RATE_VAR = "MCP_HTTP_RATE_LIMIT";
const AUTH_FAIL_VAR = "MCP_HTTP_AUTH_FAIL_LIMIT";
const HIDE_VAR = "MCP_HIDE_USERNAMES";
const HIDE_KEY_VAR = "MCP_HIDE_USERNAMES_KEY";
const HIDE_FILES_VAR = "MCP_HIDE_USERNAMES_FILES";
const HIDE_KEY_BYTES = 32;
const DEFAULT_RATE = 120;
const DEFAULT_AUTH_FAIL = 10;
const MAX_LIMIT = 10_000;
const REGISTRY_LINE = /^([A-Za-z0-9_-]{1,32}):([0-9a-f]{64})$/;
const MAX_PIN_TRIES = 3;
const DEFAULT_BOOTSTRAP_TTL_MS = 2 * 60 * 1000;
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const KEY_VAR = "SIMPLEMDM_API_KEY";
const DEFAULT_API_URL = "https://a.simplemdm.com/api/v1";
const KEY_CHECK_TIMEOUT_MS = 15_000;
/** Escape for a double-quoted dotenv value (Fly's secrets import). */
const dq = v => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const hasControlChars = v => /[\u0000-\u001f\u007f]/.test(v);
const IMPORT_BODY_BYTES = 512 * 1024; // a full account export (up to 1000 people)
const MAX_BODY_BYTES = 16384; // fits a long tool list once JSON-escaped
const LOG_LINES = 200;
const ANSI_CODES = /\u001b\[[0-9;]*[A-Za-z]/g;
const DEFAULT_PORT = 47300;
const DEFAULT_IDLE_MS = 30 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;
const MIN_IDLE_MINUTES = 1;
const MAX_IDLE_MINUTES = 240;
const STATIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "admin-ui");
const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
};
const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

/** An error that maps to a specific HTTP status and a message that is safe to show. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

function runFly(flyBin, args, input, { maxBuffer = 4 * 1024 * 1024 } = {}) {
  return new Promise(done => {
    const child = execFile(flyBin, args, { maxBuffer, timeout: 120_000 }, (error, stdout, stderr) =>
      done({ ok: !error, out: String(stdout), err: String(stderr) }),
    );
    // fly may exit before it reads stdin (bad login, crash); the write then fails with EPIPE, and an
    // unhandled stream error would take this page down. The exit code already reports the failure.
    child.stdin.on("error", () => {});
    if (input !== undefined) child.stdin.end(input);
  });
}

/** Command-line options. Throws a readable error for a bad value. */
export function parseArgs(argv) {
  const result = { noOpen: false, usersFile: undefined };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--no-open") result.noOpen = true;
    else if (arg.startsWith("--users-file=")) result.usersFile = arg.slice("--users-file=".length);
    else if (arg === "--users-file") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error("--users-file needs a path, for example --users-file /Users/you/private/fly-users.txt");
      result.usersFile = value;
      i++;
    }
  }
  if (result.usersFile === "") throw new Error("--users-file needs a path.");
  return result;
}

function readSettings(file) {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    return {}; // no settings yet, or an unreadable file: start from nothing
  }
}

/** Merge into the settings file, so saving one choice never erases another. */
function writeSettings(file, patch) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...readSettings(file), ...patch }, null, 2) + "\n", { mode: 0o600 });
  chmodSync(file, 0o600); // "mode" above applies only when the file is created
}

const validIdleMinutes = minutes => Number.isInteger(minutes) && minutes >= MIN_IDLE_MINUTES && minutes <= MAX_IDLE_MINUTES;

/** Idle minutes at start: the choice saved from the page, then ADMIN_UI_IDLE_MINUTES, then the default. */
export function resolveIdleMinutes({ settingsFile, env } = {}) {
  const saved = readSettings(settingsFile).idleMinutes;
  if (validIdleMinutes(saved)) return saved;
  const fromEnv = Number(env);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_IDLE_MS / MS_PER_MINUTE;
}

/** Which people file to use: the flag, then FLY_USERS_FILE, then the choice saved from the page, then the default. */
export function resolveUsersFile({ flag, env, settingsFile } = {}) {
  if (flag) return resolve(flag);
  if (env) return resolve(env);
  try {
    const saved = JSON.parse(readFileSync(settingsFile, "utf8")).usersFile;
    if (typeof saved === "string" && isAbsolute(saved)) return saved;
  } catch {
    // no saved choice, or an unreadable settings file: fall through to the default
  }
  return resolve("reports", "fly-users.txt");
}

/**
 * The people file holds live tokens. Refuse a location git would track (inside a repository and not
 * ignored), so tokens cannot be committed by accident. Returns a message, or undefined when fine.
 */
export function usersFileProblem(path) {
  const problem = registryLocationProblem(path);
  if (problem) return problem;
  let dir = dirname(path);
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  const git = args => {
    try {
      return { status: 0, out: execFileSync("git", ["-c", "core.fsmonitor=", "-C", dir, ...args], { stdio: ["ignore", "pipe", "pipe"] }).toString() };
    } catch (error) {
      return { status: error.code === "ENOENT" ? "missing" : error.status, err: String(error.stderr ?? "") };
    }
  };
  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.status === "missing") return undefined; // git is not installed, so there is nothing to track the file
  if (inside.status !== 0) {
    if (/not a git repository/i.test(inside.err)) return undefined; // an ordinary folder
    return "Git could not be asked whether this location is inside a repository, so it could not be checked. Fix the repository or choose another folder.";
  }
  const ignored = git(["check-ignore", "-q", "--", path]);
  if (ignored.status === 0) return undefined;
  if (ignored.status === 1) return "That location is inside a git repository and is not ignored by git, so the tokens could be committed. Choose a folder outside the repository, or add the file to .gitignore first.";
  return "Git could not be asked whether this file is ignored, so it could not be checked. Choose another folder.";
}

function validateUsersPath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_PATH_LENGTH || value.includes("\0")) return "Enter a full path to a .txt file.";
  if (!isAbsolute(value)) return `Use a full path (it starts with ${process.platform === "win32" ? "a drive letter such as C:\\" : "/"}).`;
  if (!value.toLowerCase().endsWith(".txt")) return "The file name must end in .txt.";
  return usersFileProblem(resolve(value));
}

function pickFolderOnMac() {
  const script = ['tell me to activate', 'POSIX path of (choose folder with prompt "Choose where to keep the people list (not inside a git repository)")'];
  return new Promise(done => {
    execFile("osascript", script.flatMap(line => ["-e", line]), { timeout: PICKER_TIMEOUT_MS }, (error, out) => done(error ? undefined : out.trim().replace(/\/$/, "") || undefined));
  });
}

function pickFileOnMac() {
  const script = ['tell me to activate', 'POSIX path of (choose file with prompt "Choose an existing people list (.txt)" of type {"public.plain-text"})'];
  return new Promise(done => {
    execFile("osascript", script.flatMap(line => ["-e", line]), { timeout: PICKER_TIMEOUT_MS }, (error, out) => done(error ? undefined : out.trim() || undefined));
  });
}

/** Parse the output of REMOTE_LIST. Anything that does not look right is dropped, never trusted. */
function parseStorage(out) {
  const lines = out.split("\n").map(line => line.replace(/\r$/, ""));
  const df = lines.map(line => line.trim().split(/\s+/)).find(f => f.length >= 6 && f[5] === "/app/reports" && [1, 2, 3].every(i => /^\d+$/.test(f[i])));
  if (!df) return undefined;
  const folders = [];
  for (const line of lines) {
    const match = LISTED_FOLDER.exec(line);
    if (!match || !FOLDER_NAME.test(match[3])) continue; // also drops lost+found
    folders.push({ name: match[3], bytes: Number(match[1]) * 1024, modified: new Date(Number(match[2]) * 1000).toISOString() });
  }
  folders.sort((a, b) => (a.modified < b.modified ? 1 : -1));
  return { filesystem: { totalBytes: Number(df[1]) * 1024, usedBytes: Number(df[2]) * 1024, freeBytes: Number(df[3]) * 1024 }, folders };
}

function readRegistry(path) {
  if (!existsSync(path)) return [];
  const entries = [];
  readFileSync(path, "utf8").split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === "") return;
    const match = REGISTRY_LINE.exec(line);
    // The line itself is never echoed: it may be a corrupted secret.
    if (!match) throw new HttpError(422, `The users file has an invalid entry on line ${index + 1}. Fix or remove it, then retry.`);
    entries.push({ name: match[1], token: match[2] });
  });
  return entries;
}

function writeRegistry(path, entries) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // Write then rename: this file is the only copy of every token, so a crash mid-write must not truncate it.
  // The temp name is random and opened exclusively ("wx"), so a symlink planted at a guessable ".tmp" is never followed.
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, entries.map(e => `${e.name}:${e.token}\n`).join(""), { mode: 0o600, flag: "wx" });
    renameSync(tmp, path);
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* never created */ }
    throw error;
  }
}

function readTomlDefaults(path) {
  const defaults = { allow: [], deny: [] };
  if (!path || !existsSync(path)) return defaults;
  const text = readFileSync(path, "utf8");
  for (const [key, variable] of [["allow", ALLOW_VAR], ["deny", DENY_VAR]]) {
    const match = new RegExp(`^\\s*${variable}\\s*=\\s*"([^"]*)"`, "m").exec(text);
    if (match) defaults[key] = match[1].split(",").map(x => x.trim()).filter(Boolean);
  }
  return defaults;
}

/** One `NAME = "value"` from fly.toml's [env], or undefined. */
function readTomlEnv(path, name) {
  if (!path || !existsSync(path)) return undefined;
  return new RegExp(`^\\s*${name}\\s*=\\s*"([^"]*)"`, "m").exec(readFileSync(path, "utf8"))?.[1];
}

function readConcurrency(path) {
  if (!path || !existsSync(path)) return null;
  const block = /\[http_service\.concurrency\]([^[]*)/.exec(readFileSync(path, "utf8"));
  if (!block) return null;
  const num = name => Number(new RegExp(`^\\s*${name}\\s*=\\s*(\\d+)`, "m").exec(block[1])?.[1]);
  const type = /^\s*type\s*=\s*"([a-z]+)"/m.exec(block[1])?.[1];
  return { type, soft: num("soft_limit") || null, hard: num("hard_limit") || null };
}

function wholeNumber(value, label) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_LIMIT) {
    throw Object.assign(new Error(`${label} must be a whole number from 0 to ${MAX_LIMIT} (0 turns it off).`), { status: 400 });
  }
  return value;
}

function normalizePatterns(value, label) {
  if (!Array.isArray(value)) throw Object.assign(new Error(`${label} must be a list.`), { status: 400 });
  const cleaned = [...new Set(value.map(v => (typeof v === "string" ? v.trim() : v)))];
  if (cleaned.length > MAX_TOOL_PATTERNS) throw Object.assign(new Error(`${label}: at most ${MAX_TOOL_PATTERNS} entries.`), { status: 400 });
  const bad = cleaned.find(v => typeof v !== "string" || !TOOL_PATTERN.test(v) || v.split("*").length - 1 > MAX_STARS);
  if (bad !== undefined) throw Object.assign(new Error(`${label}: "${String(bad).slice(0, 40)}" is not a valid tool name or pattern (lowercase letters, digits, _ and *, max 80 characters and ${MAX_STARS} wildcards).`), { status: 400 });
  return cleaned;
}

function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        if (size - chunk.length <= maxBytes) reject(Object.assign(new Error("body too large"), { status: 413 }));
        return; // discard the rest; the 413 response closes the connection
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const value = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
        if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
        resolveBody(value);
      } catch {
        reject(Object.assign(new Error("Body must be a JSON object."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

/**
 * MCP_SERVER_URL must be the server's own address: https, or plain http only for this computer (a Docker
 * port on localhost), because MCP_ADMIN_TOKEN travels in the Authorization header. No path, query or login part.
 */
export function serverUrlProblem(raw) {
  let u;
  try { u = new URL(raw); } catch { return { error: "MCP_SERVER_URL is not a valid URL (example: https://mcp.example.edu or http://127.0.0.1:8080)." }; }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) return { error: "MCP_SERVER_URL must start with https:// (plain http is only allowed for localhost), so the admin token is not sent in the clear." };
  if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return { error: "MCP_SERVER_URL must be just the address (scheme, host and port), with no path, query or login." };
  return { url: u.origin };
}

export function createAdminServer({ app, flyBin = "fly", legacyPeople = process.env.FLY_USERS_LEGACY === "1", registry, toolLists = join("reports", "fly-tool-lists.json"), limitsFile = join("reports", "fly-limits.json"), settingsFile = join("reports", "fly-admin-settings.json"), wake = null, wakeDelayMs = 3000, retentionFile = join("reports", "fly-retention.json"), pickFolder = process.platform === "darwin" ? pickFolderOnMac : null, pickFile = process.platform === "darwin" ? pickFileOnMac : null, flyToml = "fly.toml", apiUrl = DEFAULT_API_URL, adminToken, serverUrl = `https://${app}.fly.dev`, key, bootstrapCode, bootstrapPin, bootstrapTtlMs = DEFAULT_BOOTSTRAP_TTL_MS, log = console.log, idleMs = DEFAULT_IDLE_MS, onIdle = () => {} }) {
  // The saved copies of the tool lists, limits and retention are only read when there is no server
  // admin token. With one, the server's own live values are the truth, so every computer agrees.
  const localRead = file => (!adminToken && existsSync(file) ? readFileSync(file, "utf8") : undefined);
  const localWrite = (file, text) => {
    if (adminToken) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, { mode: 0o600 });
  };
  const localRemove = file => {
    if (!adminToken && existsSync(file)) unlinkSync(file);
  };
  const audit = message => log(`[admin] ${new Date().toISOString()} ${message}`);
  let codeDeadline = Infinity;
  let registryPath = registry; // can be changed from the page
  let codeUsed = false;
  let pinTries = 0;
  let queue = Promise.resolve();
  const serialized = task => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };
  // Starts from the saved choice or ADMIN_UI_IDLE_MINUTES (see resolveIdleMinutes); the page saves changes to the settings file.
  let currentIdleMs = idleMs;
  let idleTimer;
  const touch = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => onIdle(), currentIdleMs);
    idleTimer.unref();
  };
  const idleSettings = () => ({ minutes: currentIdleMs / MS_PER_MINUTE, min: MIN_IDLE_MINUTES, max: MAX_IDLE_MINUTES });
  const saveIdle = async req => {
    const minutes = (await readBody(req))?.minutes;
    if (!validIdleMinutes(minutes)) {
      return { status: 400, body: { error: `Idle time must be a whole number of minutes from ${MIN_IDLE_MINUTES} to ${MAX_IDLE_MINUTES}.` } };
    }
    try {
      writeSettings(settingsFile, { idleMinutes: minutes });
    } catch (error) {
      return { status: 500, body: { error: `Could not save the idle time (${error.code ?? "write failed"}). It was not changed.` } };
    }
    currentIdleMs = minutes * MS_PER_MINUTE;
    touch(); // restart the countdown with the new length
    audit(`idle time set to ${minutes} minutes`);
    return { status: 200, body: idleSettings() };
  };

  const connect = entry => {
    const url = `${serverUrl}/mcp`;
    return { name: entry.name, token: entry.token, url, command: `claude mcp add --scope user --transport http ${app ? "simplemdm-fly" : "simplemdm"} ${url} --header "Authorization: Bearer ${entry.token}"` };
  };

  const apply = async entries => {
    const result = entries.length
      ? await runFly(flyBin, ["secrets", "import", "-a", app], `MCP_HTTP_TOKENS="${entries.map(e => `${e.name}:${e.token}`).join(",")}"\n`)
      : await runFly(flyBin, ["secrets", "unset", "-a", app, "MCP_HTTP_TOKENS"]);
    return result.ok;
  };

  // ── report storage on the Fly volume ───────────────────────────────────────
  // `fly ssh` does not wake a stopped machine. Ask the app's public health URL (the app starts on a
  // request), then retry a few times. Only a "no started VMs" answer triggers this.
  const wakeApp = wake ?? (async () => {
    try { await fetch(`https://${app}.fly.dev/healthz`, { signal: AbortSignal.timeout(30_000) }); } catch { /* the retries below decide */ }
  });
  const sshRun = async (command, extra) => {
    const args = ["ssh", "console", "-a", app, "-C", command];
    let result = await runFly(flyBin, args, undefined, extra);
    for (let attempt = 0; !result.ok && /no started VMs/i.test(result.err) && attempt < WAKE_ATTEMPTS; attempt++) {
      if (attempt === 0) await wakeApp();
      await new Promise(done => setTimeout(done, wakeDelayMs));
      result = await runFly(flyBin, args, undefined, extra);
    }
    return result;
  };
  const loadVolume = async () => {
    const result = await runFly(flyBin, ["volumes", "list", "-a", app, "--json"]);
    if (!result.ok) throw new HttpError(502, "Could not ask Fly about the volume. Check that you are logged in (fly auth login).");
    let list;
    try { list = JSON.parse(result.out); } catch { throw new HttpError(502, "Fly answered with something unreadable."); }
    const found = Array.isArray(list) ? list.find(v => v && v.name === VOLUME_NAME && VOLUME_ID.test(String(v.id))) : undefined;
    return found ? { id: String(found.id), sizeGb: Number(found.size_gb), region: String(found.region ?? "") } : null;
  };
  // The write audit trail lives on the volume (fly.toml's MCP_WRITE_AUDIT_DIR, default audit_log): never list or delete it here.
  const protectedFolders = () => new Set(["audit_log", basename(readTomlEnv(flyToml, "MCP_WRITE_AUDIT_DIR") ?? "audit_log")]);
  const storageSnapshot = async () => {
    const volume = await loadVolume();
    if (!volume) return { volume: null, maxGb: MAX_VOLUME_GB };
    const listed = await sshRun(REMOTE_LIST);
    const parsed = listed.ok ? parseStorage(listed.out) : undefined;
    return parsed ? { volume, ...parsed, folders: parsed.folders.filter(f => !protectedFolders().has(f.name)), machine: "reachable", maxGb: MAX_VOLUME_GB } : { volume, machine: "unreachable", maxGb: MAX_VOLUME_GB };
  };
  const deleteReportFolder = name =>
    serialized(async () => {
      if (typeof name !== "string" || !FOLDER_NAME.test(name)) return { status: 400, body: { error: "That is not a report folder name." } };
      if (protectedFolders().has(name)) return { status: 400, body: { error: "That folder holds the write audit trail and cannot be deleted here." } };
      const before = await storageSnapshot();
      if (before.machine !== "reachable") return { status: 502, body: { error: "Could not reach the app's machine to delete. It may still be starting; try again in a few seconds." } };
      if (!before.folders.some(folder => folder.name === name)) return { status: 404, body: { error: "No such report folder." } };
      const removed = await sshRun(`rm -rf -- /app/reports/${name}`);
      if (!removed.ok) return { status: 502, body: { error: "Fly could not delete the folder. Nothing was changed on this page." } };
      audit(`deleted report folder ${name}`);
      return { status: 200, body: await storageSnapshot() };
    });
  // Files inside one report folder. Folder and file names are checked against strict patterns and
  // against what the machine itself listed, so nothing the caller types is ever placed in a command.
  const listFolderFiles = async folder => {
    const listed = await sshRun(`sh -c 'cd /app/reports/${folder} && find . -type f -exec stat -c "%s %Y %n" {} + | head -n 500'`);
    if (!listed.ok) return undefined;
    const files = [];
    for (const line of listed.out.split("\n")) {
      const match = /^(\d+) (\d+) \.\/(.+)$/.exec(line.replace(/\r$/, ""));
      if (!match) continue;
      const parts = match[3].split("/");
      if (parts.length > MAX_FILE_DEPTH || !parts.every(part => FILE_SEGMENT.test(part))) continue;
      files.push({ path: match[3], bytes: Number(match[1]), modified: new Date(Number(match[2]) * 1000).toISOString() });
    }
    return files.sort((a, b) => (a.path < b.path ? -1 : 1));
  };
  const folderFiles = async url => {
    const folder = url.searchParams.get("folder") ?? "";
    if (!FOLDER_NAME.test(folder)) return { status: 400, body: { error: "That is not a report folder name." } };
    const files = await listFolderFiles(folder);
    return files ? { status: 200, body: { folder, files } } : { status: 502, body: { error: "Could not list that folder. It may not exist, or the machine is still starting." } };
  };
  const downloadFile = async url => {
    const folder = url.searchParams.get("folder") ?? "";
    const path = url.searchParams.get("path") ?? "";
    if (!FOLDER_NAME.test(folder) || !path.split("/").every(part => FILE_SEGMENT.test(part))) return { status: 400, body: { error: "That is not a report file." } };
    const files = await listFolderFiles(folder);
    const entry = files?.find(file => file.path === path);
    if (!entry) return { status: 404, body: { error: "No such file in that folder." } };
    if (entry.bytes > MAX_DOWNLOAD_BYTES) return { status: 413, body: { error: `That file is ${Math.round(entry.bytes / 1048576)} MB. The page only downloads files up to ${MAX_DOWNLOAD_BYTES / 1048576} MB; use an AI client's download link for larger ones.` } };
    const fetched = await sshRun(`sh -c 'echo BEGIN; base64 -w 0 /app/reports/${folder}/${path}; echo; echo END'`, { maxBuffer: 48 * 1024 * 1024 });
    const encoded = fetched.ok ? /BEGIN\r?\n([A-Za-z0-9+/=]*)\r?\nEND/.exec(fetched.out)?.[1] : undefined;
    const content = encoded === undefined ? undefined : Buffer.from(encoded, "base64");
    if (!content || content.length !== entry.bytes) return { status: 502, body: { error: "The file did not arrive intact. Nothing was saved; try again." } };
    audit(`downloaded report file ${folder}/${path} (${content.length} bytes)`);
    return { status: 200, raw: content, filename: path.split("/").pop() };
  };

  // ── automatic deletion of old report folders (applied by the app itself) ────
  const localRetention = () => {
    const base = { defaults: { maxAgeDays: 0, keepLatest: DEFAULT_KEEP_LATEST }, max: { maxAgeDays: MAX_RETENTION_DAYS, keepLatest: MAX_KEEP_LATEST } };
    if (!existsSync(retentionFile)) return { maxAgeDays: 0, keepLatest: DEFAULT_KEEP_LATEST, source: "defaults", ...base };
    const saved = JSON.parse(readFileSync(retentionFile, "utf8"));
    return { maxAgeDays: saved.maxAgeDays, keepLatest: saved.keepLatest, source: "saved", ...base };
  };
  const restoreRetention = previous => {
    if (previous === undefined) localRemove(retentionFile);
    else localWrite(retentionFile, previous);
  };
  const rangedWhole = (value, label, min, max) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      throw Object.assign(new Error(`${label} must be a whole number from ${min} to ${max}.`), { status: 400 });
    }
    return value;
  };
  const saveRetention = body =>
    serialized(async () => {
      const settings = { maxAgeDays: rangedWhole(body.maxAgeDays, "Days to keep", 0, MAX_RETENTION_DAYS), keepLatest: rangedWhole(body.keepLatest, "Newest to always keep", 1, MAX_KEEP_LATEST) };
      const previous = localRead(retentionFile);
      localWrite(retentionFile, JSON.stringify(settings, null, 2) + "\n");
      const imported = await runFly(flyBin, ["secrets", "import", "-a", app], `${RETENTION_AGE_VAR}="${settings.maxAgeDays}"\n${RETENTION_KEEP_VAR}="${settings.keepLatest}"\n`);
      if (!imported.ok) {
        restoreRetention(previous);
        return { status: 502, body: { error: "Fly rejected the update; the saved setting was not changed." } };
      }
      audit(`saved report retention (delete after ${settings.maxAgeDays} days, always keep newest ${settings.keepLatest} of each kind)`);
      return { status: 200, body: await currentRetention() };
    });
  const resetRetention = () =>
    serialized(async () => {
      const previous = localRead(retentionFile);
      restoreRetention(undefined);
      if (!(await runFly(flyBin, ["secrets", "unset", "-a", app, RETENTION_AGE_VAR, RETENTION_KEEP_VAR])).ok) {
        restoreRetention(previous);
        return { status: 502, body: { error: "Fly rejected the update; nothing was changed." } };
      }
      audit("turned off automatic report deletion");
      return { status: 200, body: await currentRetention() };
    });

  const growVolume = body =>
    serialized(async () => {
      const size = body?.sizeGb;
      if (!Number.isInteger(size) || size < 2 || size > MAX_VOLUME_GB) return { status: 400, body: { error: `Choose a whole number of GB from 2 to ${MAX_VOLUME_GB}.` } };
      const volume = await loadVolume();
      if (!volume) return { status: 404, body: { error: "There is no report volume yet. Deploy first." } };
      if (size <= volume.sizeGb) return { status: 400, body: { error: `The volume is already ${volume.sizeGb} GB. A volume can only grow.` } };
      const grown = await runFly(flyBin, ["volumes", "extend", volume.id, "-s", String(size), "-a", app, "--yes"]);
      if (!grown.ok) return { status: 502, body: { error: "Fly could not grow the volume (a payment method may be needed)." } };
      audit(`grew report volume from ${volume.sizeGb} GB to ${size} GB`);
      return { status: 200, body: await storageSnapshot() };
    });

  // Move to a different people file. An existing valid file is adopted as is (never overwritten, so
  // two computers can point at one shared file); a new path gets a copy of the current list. The old
  // file is left in place. The choice is remembered for the next launch.
  const switchUsersFile = body =>
    serialized(async () => {
      const problem = validateUsersPath(body.path);
      if (problem) return { status: 400, body: { error: problem } };
      const target = resolve(body.path);
      let isLink = false;
      try {
        isLink = lstatSync(target).isSymbolicLink();
      } catch {
        // nothing there yet
      }
      if (isLink) return { status: 400, body: { error: "That path is a symbolic link. Choose the real file path instead." } };
      const existed = existsSync(target);
      if (existed) {
        if (!statSync(target).isFile()) return { status: 400, body: { error: "That path is a folder, not a file." } };
        try {
          readRegistry(target);
        } catch (error) {
          return { status: 422, body: { error: `${error.message} The file was not changed.` } };
        }
      } else if (target !== registryPath) {
        writeRegistry(target, readRegistry(registryPath));
      }
      writeSettings(settingsFile, { usersFile: target });
      registryPath = target;
      audit(`people list file changed to ${target} (${existed ? "existing file used" : "list copied"})`);
      return { status: 200, body: { usersFile: target, adopted: existed, users: readRegistry(target).map(e => e.name) } };
    });

  // The people list lives only on the computer that manages it. If this computer's list is empty but
  // Fly already has people, saving would replace Fly's whole token set with just the new person and
  // cut everyone else off. Refuse instead. Only checked when the local list is empty, so normal use
  // makes no extra Fly call. Returns an error result, or undefined when it is safe to continue.
  const OUT_OF_STEP = "Fly already has people, but this computer's list is empty. Copy the people file (reports/fly-users.txt by default) from the computer that manages them, or choose its path in the People list file card. Nothing was changed.";
  const checkListMatchesFly = async current => {
    if (current.length > 0) return undefined;
    const listed = await runFly(flyBin, ["secrets", "list", "-a", app]);
    if (!listed.ok) return { status: 502, body: { error: "Could not check Fly for existing people, so nothing was changed. Try again." } };
    const flyHasPeople = listed.out.replace(ANSI_CODES, "").split("\n").some(line => line.trim().split(/\s+/)[0] === "MCP_HTTP_TOKENS");
    return flyHasPeople ? { status: 409, body: { error: OUT_OF_STEP } } : undefined;
  };

  // ── server-side accounts (MCP_ADMIN_TOKEN set) ─────────────────────────────
  // The server keeps the people list as hashes, so every admin computer sees the same list and no
  // restart is needed. A token exists in plain text only in the answer to the create call.
  const remote = Boolean(adminToken);
  const callAdmin = async (method, path, body, tolerate404 = false) => {
    let res;
    try {
      res = await fetch(`${serverUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${adminToken}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error", // a credential in the body must never follow a redirect to another host
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new HttpError(502, "Could not reach the server (or it redirected, which is refused: MCP_SERVER_URL must point straight at it). It may be stopped; open its health URL to wake it, then try again.");
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new HttpError(502, "The server refused MCP_ADMIN_TOKEN. Check it matches the secret set on Fly.");
    if (res.status === 404 && !data.error && !tolerate404) throw new HttpError(502, "The server has no account endpoints. Deploy a version that supports them and set MCP_ADMIN_TOKEN.");
    return { status: res.status, data };
  };
  const callServer = (method, path, body) => callAdmin(method, `/admin/accounts${path}`, body);
  // What the running server uses right now, plus which of those a Fly secret sets (names only).
  const SETTING_NAMES = [ALLOW_VAR, DENY_VAR, RATE_VAR, AUTH_FAIL_VAR, RETENTION_AGE_VAR, RETENTION_KEEP_VAR];
  const remoteState = async () => {
    const [{ status, data }, listed] = await Promise.all([callAdmin("GET", "/admin/settings"), runFly(flyBin, ["secrets", "list", "-a", app])]);
    if (status !== 200 || !data.settings) throw new HttpError(502, "The server did not report its settings. Deploy a version that supports this and try again.");
    if (!listed.ok) throw new HttpError(502, "Could not read the secret names from Fly.");
    const names = new Set(listed.out.replace(ANSI_CODES, "").split("\n").map(line => line.trim().split(/\s+/)[0]));
    return { settings: data.settings, overridden: name => names.has(name) };
  };
  const toPatterns = value => String(value ?? "").split(",").map(v => v.trim()).filter(v => v && v !== "*" && v !== NO_MATCH);
  const wholeOr = (value, fallback) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : fallback);
  const remoteTools = async () => {
    const { settings, overridden } = await remoteState();
    return { allow: toPatterns(settings[ALLOW_VAR]), deny: toPatterns(settings[DENY_VAR]), source: overridden(ALLOW_VAR) || overridden(DENY_VAR) ? "saved" : "fly.toml", defaults: readTomlDefaults(flyToml) };
  };
  const remoteLimits = async () => {
    const { settings, overridden } = await remoteState();
    return { rate: wholeOr(settings[RATE_VAR], DEFAULT_RATE), authFail: wholeOr(settings[AUTH_FAIL_VAR], DEFAULT_AUTH_FAIL), source: overridden(RATE_VAR) || overridden(AUTH_FAIL_VAR) ? "saved" : "defaults", concurrency: readConcurrency(flyToml), defaults: { rate: DEFAULT_RATE, authFail: DEFAULT_AUTH_FAIL } };
  };
  const remoteRetention = async () => {
    const { settings, overridden } = await remoteState();
    return { maxAgeDays: wholeOr(settings[RETENTION_AGE_VAR], 0), keepLatest: wholeOr(settings[RETENTION_KEEP_VAR], DEFAULT_KEEP_LATEST), source: overridden(RETENTION_AGE_VAR) || overridden(RETENTION_KEEP_VAR) ? "saved" : "defaults", defaults: { maxAgeDays: 0, keepLatest: DEFAULT_KEEP_LATEST }, max: { maxAgeDays: MAX_RETENTION_DAYS, keepLatest: MAX_KEEP_LATEST } };
  };
  const currentTools = async () => (remote ? remoteTools() : localTools());
  const currentLimits = async () => (remote ? remoteLimits() : localLimits());
  const currentRetention = async () => (remote ? remoteRetention() : localRetention());
  const remoteNames = async () => {
    const { status, data } = await callServer("GET", "");
    // An outage must never look like an empty list of people.
    if (status !== 200 || !Array.isArray(data.accounts)) throw new HttpError(502, "The server could not list its people. Try again in a moment.");
    return data.accounts.map(a => a.name);
  };
  // The server's own version, from the same settings answer the "Server" card uses. It is only a label, so
  // a missing, odd or unreachable answer just leaves it out: it must never stop the page from loading.
  const remoteVersion = async () => {
    try {
      const { status, data } = await callAdmin("GET", "/admin/settings");
      const version = data?.effective?.version;
      return status === 200 && typeof version === "string" && SERVER_VERSION.test(version) ? version : undefined;
    } catch {
      return undefined;
    }
  };
  const remoteAdd = async name => {
    if (typeof name !== "string" || !NAME_PATTERN.test(name)) return { status: 400, body: { error: "Name must be letters, digits, - or _ (max 32)." } };
    const { status, data } = await callServer("POST", "", { name });
    if (status !== 201) return { status: status === 400 ? 409 : 502, body: { error: data.error ?? "The server refused the new account." } };
    audit(`created token for "${name}"`);
    return { status: 201, body: connect({ name, token: data.token }) };
  };
  const remoteRemove = async name => {
    if (!NAME_PATTERN.test(name)) return { status: 400, body: { error: "Invalid name." } };
    const { status, data } = await callServer("DELETE", `/${encodeURIComponent(name)}`);
    if (status === 404) return { status: 404, body: { error: `No such user "${name}".` } };
    if (status !== 200) return { status: 502, body: { error: data.error ?? "The server refused the revoke." } };
    audit(`revoked token for "${name}"`);
    return { status: 200, body: { removed: name } };
  };
  // A lost token cannot be shown again, so the server swaps in a new one in a single saved update (and
  // ends the old sessions). A delete followed by a create could leave the person with no account if the
  // server stopped between the two calls.
  const remoteReset = name =>
    serialized(async () => {
      if (!NAME_PATTERN.test(name)) return { status: 400, body: { error: "Invalid name." } };
      const { status, data } = await callServer("POST", `/${encodeURIComponent(name)}/reset`);
      if (status === 404) return { status: 404, body: { error: `No such user "${name}".` } };
      if (status !== 200) return { status: 502, body: { error: data.error ?? "The server refused the reset." } };
      audit(`reset token for "${name}"`);
      return { status: 201, body: connect({ name, token: data.token }) };
    });

  // Without MCP_ADMIN_TOKEN this page can only edit the MCP_HTTP_TOKENS secret. A server that has started
  // once keeps its people in its own list and ignores that secret, so a removal would be reported as done
  // while the person could still connect. Refuse, unless the operator says the server has never started.
  const LEGACY_REFUSED = { status: 409, body: { error: "Without MCP_ADMIN_TOKEN this page edits only MCP_HTTP_TOKENS, which a server that has started once ignores, so a removed person could keep access. Set MCP_ADMIN_TOKEN and manage people on the server. Only before the server's first start can you set FLY_USERS_LEGACY=1." } };

  const addUser = name =>
    serialized(async () => {
      if (remote) return remoteAdd(name);
      if (!legacyPeople) return LEGACY_REFUSED;
      if (typeof name !== "string" || !NAME_PATTERN.test(name)) return { status: 400, body: { error: "Name must be letters, digits, - or _ (max 32)." } };
      const before = readRegistry(registryPath);
      const unsafe = await checkListMatchesFly(before);
      if (unsafe) return unsafe;
      if (before.some(e => e.name === name)) return { status: 409, body: { error: `"${name}" already exists.` } };
      const entry = { name, token: randomBytes(32).toString("hex") };
      const after = [...before, entry];
      writeRegistry(registryPath, after);
      if (!(await apply(after))) {
        writeRegistry(registryPath, before);
        return { status: 502, body: { error: "Fly rejected the update; nothing was changed." } };
      }
      audit(`created token for "${name}"`);
      return { status: 201, body: connect(entry) };
    });

  const removeUser = name =>
    serialized(async () => {
      if (remote) return remoteRemove(name);
      if (!legacyPeople) return LEGACY_REFUSED;
      if (!NAME_PATTERN.test(name)) return { status: 400, body: { error: "Invalid name." } };
      const before = readRegistry(registryPath);
      const unsafe = await checkListMatchesFly(before);
      if (unsafe) return unsafe;
      if (!before.some(e => e.name === name)) return { status: 404, body: { error: `No such user "${name}".` } };
      const after = before.filter(e => e.name !== name);
      writeRegistry(registryPath, after);
      if (!(await apply(after))) {
        writeRegistry(registryPath, before);
        return { status: 502, body: { error: "Fly rejected the update; nothing was changed." } };
      }
      audit(`revoked token for "${name}"`);
      return { status: 200, body: { removed: name } };
    });

  const localTools = () => {
    const defaults = readTomlDefaults(flyToml);
    if (!existsSync(toolLists)) return { allow: defaults.allow, deny: defaults.deny, source: "fly.toml", defaults };
    const saved = JSON.parse(readFileSync(toolLists, "utf8"));
    return { allow: saved.allow ?? [], deny: saved.deny ?? [], source: "saved", defaults };
  };

  const restoreTools = previous => {
    if (previous === undefined) localRemove(toolLists);
    else localWrite(toolLists, previous);
  };

  // Secrets override fly.toml [env] (documented by Fly), so saved lists are applied as secrets.
  const applyTools = async lists => {
    const defaults = readTomlDefaults(flyToml);
    const imports = [];
    const unsets = [];
    if (lists.allow.length) imports.push(`${ALLOW_VAR}="${lists.allow.join(",")}"`);
    else if (defaults.allow.length) imports.push(`${ALLOW_VAR}="*"`); // an empty allow list means "everything", but unsetting would bring the fly.toml default back
    else unsets.push(ALLOW_VAR);
    if (lists.deny.length) imports.push(`${DENY_VAR}="${lists.deny.join(",")}"`);
    else if (defaults.deny.length) imports.push(`${DENY_VAR}="${NO_MATCH}"`);
    else unsets.push(DENY_VAR);
    if (imports.length && !(await runFly(flyBin, ["secrets", "import", "-a", app], `${imports.join("\n")}\n`)).ok) return false;
    if (unsets.length && !(await runFly(flyBin, ["secrets", "unset", "-a", app, ...unsets])).ok) return false;
    return true;
  };

  const saveTools = body =>
    serialized(async () => {
      const lists = { allow: normalizePatterns(body.allow, "Allow list"), deny: normalizePatterns(body.deny, "Deny list") };
      const previous = localRead(toolLists);
      localWrite(toolLists, JSON.stringify(lists, null, 2) + "\n");
      if (!(await applyTools(lists))) {
        restoreTools(previous);
        return { status: 502, body: { error: "Fly rejected the update; the saved lists were not changed. Fly may be partly updated: save again to retry." } };
      }
      audit(`saved tool lists (allow ${lists.allow.length}, deny ${lists.deny.length})`);
      return { status: 200, body: await currentTools() };
    });

  const resetTools = () =>
    serialized(async () => {
      const previous = localRead(toolLists);
      restoreTools(undefined);
      if (!(await runFly(flyBin, ["secrets", "unset", "-a", app, ALLOW_VAR, DENY_VAR])).ok) {
        restoreTools(previous);
        return { status: 502, body: { error: "Fly rejected the update; nothing was changed." } };
      }
      audit("reset tool lists to the fly.toml defaults");
      return { status: 200, body: await currentTools() };
    });

  const localLimits = () => {
    const concurrency = readConcurrency(flyToml);
    const base = { concurrency, defaults: { rate: DEFAULT_RATE, authFail: DEFAULT_AUTH_FAIL } };
    if (!existsSync(limitsFile)) return { rate: DEFAULT_RATE, authFail: DEFAULT_AUTH_FAIL, source: "defaults", ...base };
    const saved = JSON.parse(readFileSync(limitsFile, "utf8"));
    return { rate: saved.rate, authFail: saved.authFail, source: "saved", ...base };
  };

  const restoreLimits = previous => {
    if (previous === undefined) localRemove(limitsFile);
    else localWrite(limitsFile, previous);
  };

  const saveLimits = body =>
    serialized(async () => {
      const limits = { rate: wholeNumber(body.rate, "Requests per minute"), authFail: wholeNumber(body.authFail, "Failed sign-ins per minute") };
      const previous = localRead(limitsFile);
      localWrite(limitsFile, JSON.stringify(limits, null, 2) + "\n");
      const imported = await runFly(flyBin, ["secrets", "import", "-a", app], `${RATE_VAR}="${limits.rate}"\n${AUTH_FAIL_VAR}="${limits.authFail}"\n`);
      if (!imported.ok) {
        restoreLimits(previous);
        return { status: 502, body: { error: "Fly rejected the update; the saved limits were not changed." } };
      }
      audit(`saved limits (rate ${limits.rate}/min, failed sign-ins ${limits.authFail}/min)`);
      return { status: 200, body: await currentLimits() };
    });

  const resetLimits = () =>
    serialized(async () => {
      const previous = localRead(limitsFile);
      restoreLimits(undefined);
      if (!(await runFly(flyBin, ["secrets", "unset", "-a", app, RATE_VAR, AUTH_FAIL_VAR])).ok) {
        restoreLimits(previous);
        return { status: 502, body: { error: "Fly rejected the update; nothing was changed." } };
      }
      audit("reset limits to the defaults");
      return { status: 200, body: await currentLimits() };
    });

  // Hide usernames from the AI: a switch and a key, both Fly secrets. Only which secrets exist is ever read back.
  // The key is generated here, sent to Fly over stdin, and returned once for the person to copy; it is never
  // stored, logged, or readable again. Changing it changes every code the server has handed out.
  const hideStatus = async () => {
    const listed = await runFly(flyBin, ["secrets", "list", "-a", app]);
    if (!listed.ok) return undefined;
    const names = new Set(listed.out.replace(ANSI_CODES, "").split("\n").map(line => line.trim().split(/\s+/)[0]));
    return { enabled: names.has(HIDE_VAR), keySet: names.has(HIDE_KEY_VAR), files: names.has(HIDE_FILES_VAR) };
  };

  const hideFailed = { status: 502, body: { error: "Fly rejected the update; nothing was changed." } };

  const saveHide = body =>
    serialized(async () => {
      if (typeof body.enabled !== "boolean") return { status: 400, body: { error: "Say whether to turn it on or off." } };
      if (!body.enabled) {
        if (!(await runFly(flyBin, ["secrets", "unset", "-a", app, HIDE_VAR])).ok) return hideFailed;
        audit("turned off hiding usernames");
        return { status: 200, body: { enabled: false, keySet: (await hideStatus())?.keySet ?? false } };
      }
      const current = await hideStatus();
      if (!current) return { status: 502, body: { error: "Could not check Fly, so nothing was changed. Try again." } };
      const newKey = current.keySet ? undefined : randomBytes(HIDE_KEY_BYTES).toString("hex");
      const lines = `${HIDE_VAR}="1"\n${newKey ? `${HIDE_KEY_VAR}="${newKey}"\n` : ""}`;
      if (!(await runFly(flyBin, ["secrets", "import", "-a", app], lines)).ok) return hideFailed;
      audit(newKey ? "turned on hiding usernames and made its key" : "turned on hiding usernames");
      return { status: 200, body: { enabled: true, keySet: true, ...(newKey ? { newKey } : {}) } };
    });

  // Whether the server also writes codes (not names) into report files. It only takes effect while hiding usernames is on.
  const saveHideFiles = body =>
    serialized(async () => {
      if (typeof body.enabled !== "boolean") return { status: 400, body: { error: "Say whether to turn it on or off." } };
      const current = await hideStatus();
      if (!current) return { status: 502, body: { error: "Could not check Fly, so nothing was changed. Try again." } };
      if (body.enabled && !current.enabled) return { status: 409, body: { error: "Turn on hiding usernames first." } };
      const done = body.enabled
        ? await runFly(flyBin, ["secrets", "import", "-a", app], `${HIDE_FILES_VAR}="1"\n`)
        : await runFly(flyBin, ["secrets", "unset", "-a", app, HIDE_FILES_VAR]);
      if (!done.ok) return hideFailed;
      audit(body.enabled ? "turned on coded report files" : "turned off coded report files");
      return { status: 200, body: { ...current, files: body.enabled } };
    });

  const newHideKey = () =>
    serialized(async () => {
      const newKey = randomBytes(HIDE_KEY_BYTES).toString("hex");
      if (!(await runFly(flyBin, ["secrets", "import", "-a", app], `${HIDE_KEY_VAR}="${newKey}"\n`)).ok) return hideFailed;
      audit("made a new key for hiding usernames");
      return { status: 200, body: { ...(await hideStatus() ?? { enabled: false, keySet: true }), keySet: true, newKey } };
    });

  // Write-only: the key is checked, sent to Fly over stdin, and forgotten. It is never stored,
  // logged, echoed, or readable through any endpoint.
  // Without a Fly app the server keeps the key itself (encrypted, write-only), applied at its next restart.
  // A login saved on the server overrides Fly's secrets, so a Fly change would silently not take effect. Instead of
  // clearing it (which could lose the only working key if the Fly step then fails), a Fly change refuses while one
  // exists: { ok: false } means it could not be determined, { saved } says whether one is there.
  const savedOnServer = async names => {
    if (!remote) {
      // Without the admin token here the server cannot be asked; if the server has one, it may hold a saved login.
      const listed = await runFly(flyBin, ["secrets", "list", "-a", app]);
      if (!listed.ok) return { ok: false };
      const hasAdminToken = listed.out.replace(ANSI_CODES, "").split("\n").some(line => line.trim().split(/\s+/)[0] === "MCP_ADMIN_TOKEN");
      return hasAdminToken ? { ok: false } : { ok: true, saved: false };
    }
    let got;
    try { got = await callAdmin("GET", "/admin/credentials", undefined, true); } catch { return { ok: false }; }
    if (got.status === 404) {
      // A server without saved credentials (older, or none configured). Confirm it really is our server first.
      let info;
      try { info = await callAdmin("GET", "/admin/settings"); } catch { return { ok: false }; }
      if (info.status !== 200 || typeof info.data.settings !== "object" || info.data.settings === null) return { ok: false }; // not our server
      // A proxy may hide the credentials route yet pass settings through: believe what the settings say is saved.
      const creds = info.data.effective?.credentials;
      if (creds && typeof creds === "object") return { ok: true, saved: Boolean(creds.unreadable) || (Array.isArray(creds.saved) && names.some(n => creds.saved.includes(n))) };
      return { ok: true, saved: false };
    }
    // Anything but a well-formed status answer is indeterminate, never "nothing saved".
    if (got.status !== 200 || !Array.isArray(got.data.set) || typeof got.data.unreadable !== "boolean") return { ok: false };
    return { ok: true, saved: got.data.unreadable || names.some(n => got.data.set.includes(n)) };
  };
  // Returns an error response when a Fly change must not go ahead, otherwise undefined.
  const flyBlockedBySaved = async names => {
    const found = await savedOnServer(names);
    if (!found.ok) return { status: 502, body: { error: "Could not confirm that nothing is saved on the server, which would override Fly. Start this page with MCP_ADMIN_TOKEN set and try again. Nothing was changed." } };
    if (found.saved) return { status: 409, body: { error: "A login is saved on the server and would override the one in Fly. Change it with this page started with MCP_SERVER_URL instead. Nothing was changed." } };
    return undefined;
  };
  // A success must be a real acknowledgment, not just HTTP 200 (a proxy can answer 200 with an HTML page).
  const acked = res => res.status === 200 && res.data.pendingRestart === true && Array.isArray(res.data.set);
  // Replacing an unreadable store needs an explicit recover=true (the server keeps the old file aside).
  const saveCredentials = (set, unset, recover = false) => callAdmin("PUT", "/admin/credentials", { set, unset, replaceUnreadable: recover && Object.keys(set).length > 0 });
  const replaceKey = (candidate, recover = false) =>
    serialized(async () => {
      if (typeof candidate !== "string" || !KEY_PATTERN.test(candidate)) return { status: 400, body: { error: "That does not look like a SimpleMDM API key." } };
      if (!app) {
        // By URL the SERVER checks the key against the address it uses, so it is sent nowhere else.
        const saved = await saveCredentials({ [KEY_VAR]: candidate }, [], recover);
        if (saved.status === 409 && saved.data.unreadable) return { status: 409, body: { error: saved.data.error, unreadable: true } };
        if (!acked(saved)) return { status: saved.status === 400 ? 400 : 502, body: { error: saved.status === 404 ? "This server does not keep saved credentials. Start it with MCP_CREDENTIAL_STORE=1 (and MCP_ADMIN_TOKEN), or change the value where its environment is set. Nothing was changed." : saved.data.error ?? "The server refused the update; the old key is still in place." } };
        audit("saved a new SimpleMDM API key on the server (applies at its next restart)");
        return { status: 200, body: { replaced: true, restartRequired: true, at: new Date().toISOString() } };
      }
      let status;
      try {
        const basic = Buffer.from(`${candidate}:`).toString("base64");
        status = (await fetch(`${apiUrl}/account`, { headers: { authorization: `Basic ${basic}` }, signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS) })).status;
      } catch {
        return { status: 502, body: { error: "Could not reach SimpleMDM to check the key. Nothing was changed." } };
      }
      if (status === 401) return { status: 400, body: { error: "SimpleMDM rejected this key. Nothing was changed." } };
      if (status !== 200) return { status: 502, body: { error: `SimpleMDM answered HTTP ${status}. Nothing was changed.` } };
      const blocked = await flyBlockedBySaved([KEY_VAR]);
      if (blocked) return blocked;
      if (!(await runFly(flyBin, ["secrets", "import", "-a", app], `${KEY_VAR}="${candidate}"\n`)).ok) return { status: 502, body: { error: "Fly rejected the update. The old key is still in place." } };
      audit("replaced the SimpleMDM API key");
      return { status: 200, body: { replaced: true, at: new Date().toISOString() } };
    });

  // Without a Fly app (a server reached by URL, such as a Docker container) only the people list can be managed:
  // everything else here runs the fly command.
  const FLY_ONLY = /^\/api\/(storage|retention|limits|hide-usernames|tools|logs|users-file)(\/|$)/;
  async function api(req, url) {
    const path = url.pathname;
    if (path === "/api/idle") {
      if (req.method === "GET") return { status: 200, body: idleSettings() };
      if (req.method === "PUT") return saveIdle(req);
    }
    // A server reached by URL: show what it is running. Read-only; nothing here is a secret (the server reports no keys).
    if (!app && req.method === "GET" && path === "/api/server-settings") {
      const { status, data } = await callAdmin("GET", "/admin/settings");
      if (status !== 200 || !data.settings) throw new HttpError(502, "The server did not report its settings. Update it to a version that does and try again.");
      return { status: 200, body: { settings: data.settings, effective: data.effective ?? null } };
    }
    if (!app && FLY_ONLY.test(path)) return { status: 404, body: { error: "That needs a Fly app. This page is connected to a server by URL, so it can only manage people." } };
    if (remote && req.method === "GET" && path === "/api/status") {
      const serverVersion = await remoteVersion();
      return { status: 200, body: { app: app || new URL(serverUrl).host, fly: Boolean(app), users: await remoteNames(), serverAccounts: true, canBrowse: false, canLoad: false, ...(serverVersion ? { serverVersion } : {}) } };
    }
    if (remote && req.method === "GET" && path === "/api/users") return { status: 200, body: { users: await remoteNames() } };
    if (remote && path === "/api/accounts/export" && req.method === "GET") {
      const { status, data } = await callServer("GET", "/export");
      if (status !== 200) return { status: 502, body: { error: data.error ?? "The server refused the export." } };
      audit("exported the people list (hashes only)");
      return { status: 200, body: data };
    }
    if (remote && path === "/api/accounts/import" && req.method === "POST") {
      const { status, data } = await callServer("POST", "/import", await readBody(req, IMPORT_BODY_BYTES));
      if (status !== 200) return { status: 400, body: { error: data.error ?? "The server refused the import." } };
      audit(`imported people: ${data.added.length} added, ${data.skipped.length} already present`);
      return { status: 200, body: data };
    }
    if (remote && path.startsWith("/api/users-file")) return { status: 404, body: { error: "The server keeps the people list; there is no local file." } };
    const resetMatch = /^\/api\/users\/([^/]+)\/reset$/.exec(path);
    if (resetMatch && req.method === "POST") {
      if (!remote) return { status: 404, body: { error: "Not found." } };
      let name;
      try { name = decodeURIComponent(resetMatch[1]); } catch { return { status: 400, body: { error: "Invalid name." } }; }
      return remoteReset(name);
    }
    if (req.method === "GET" && path === "/api/status") {
      const entries = readRegistry(registryPath);
      const unsafe = await checkListMatchesFly(entries);
      const warning = unsafe?.status === 409 ? OUT_OF_STEP : undefined;
      return { status: 200, body: { app, users: entries.map(e => e.name), usersFile: registryPath, canBrowse: Boolean(pickFolder), canLoad: Boolean(pickFile), ...(warning ? { warning } : {}) } };
    }
    if (req.method === "GET" && path === "/api/users") return { status: 200, body: { users: readRegistry(registryPath).map(e => e.name) } };
    if (req.method === "GET" && path === "/api/logs") {
      const result = await runFly(flyBin, ["logs", "-a", app, "--no-tail"]);
      if (!result.ok) return { status: 502, body: { error: "Could not read logs from Fly." } };
      return { status: 200, body: { lines: result.out.replace(ANSI_CODES, "").split("\n").filter(Boolean).slice(-LOG_LINES) } };
    }
    if (path === "/api/key" && req.method === "PUT") { const body = await readBody(req); return replaceKey(body.key, body.recover === true); }
    if (path === "/api/users-file" && req.method === "PUT") return switchUsersFile(await readBody(req));
    if (path === "/api/users-file/browse" && req.method === "POST") {
      const { mode } = await readBody(req);
      if (mode === "file") {
        if (!pickFile) return { status: 404, body: { error: "Not found." } };
        const file = await pickFile();
        return { status: 200, body: file ? { path: file } : { cancelled: true } };
      }
      if (!pickFolder) return { status: 404, body: { error: "Not found." } };
      const folder = await pickFolder();
      return { status: 200, body: folder ? { path: join(folder, "fly-users.txt") } : { cancelled: true } };
    }
    if (path === "/api/storage" && req.method === "GET") return { status: 200, body: await storageSnapshot() };
    if (path === "/api/storage/folder" && req.method === "DELETE") return deleteReportFolder(url.searchParams.get("name"));
    if (path === "/api/storage/files" && req.method === "GET") return folderFiles(url);
    if (path === "/api/storage/file" && req.method === "GET") return downloadFile(url);
    if (path === "/api/retention") {
      if (req.method === "GET") return { status: 200, body: await currentRetention() };
      if (req.method === "PUT") return saveRetention(await readBody(req));
      if (req.method === "DELETE") return resetRetention();
    }
    if (path === "/api/storage/grow" && req.method === "POST") return growVolume(await readBody(req));
    if (path === "/api/limits") {
      if (req.method === "GET") return { status: 200, body: await currentLimits() };
      if (req.method === "PUT") return saveLimits(await readBody(req));
      if (req.method === "DELETE") return resetLimits();
    }
    if (path === "/api/hide-usernames") {
      if (req.method === "GET") {
        const status = await hideStatus();
        return status ? { status: 200, body: status } : { status: 502, body: { error: "Could not read Fly's secrets. Try again." } };
      }
      if (req.method === "PUT") return saveHide(await readBody(req));
    }
    if (path === "/api/hide-usernames/key" && req.method === "POST") return newHideKey();
    if (path === "/api/hide-usernames/files" && req.method === "PUT") return saveHideFiles(await readBody(req));
    if (path === "/api/tools") {
      if (req.method === "GET") return { status: 200, body: await currentTools() };
      if (req.method === "PUT") return saveTools(await readBody(req));
      if (req.method === "DELETE") return resetTools();
    }
    if (req.method === "POST" && path === "/api/users") return addUser((await readBody(req)).name);
    const match = /^\/api\/users\/([^/]+)$/.exec(path);
    if (match) {
      let name;
      try {
        name = decodeURIComponent(match[1]);
      } catch {
        return { status: 400, body: { error: "Invalid name." } };
      }
      if (remote && req.method === "GET") return { status: 410, body: { error: "A token is shown only once, when it is created. Use Reset token to give this person a new one." } };
      if (req.method === "GET") {
        const entry = NAME_PATTERN.test(name) ? readRegistry(registryPath).find(e => e.name === name) : undefined;
        if (!entry) return { status: 404, body: { error: `No such user "${name}".` } };
        audit(`revealed token for "${name}"`);
        return { status: 200, body: connect(entry) };
      }
      if (req.method === "DELETE") return removeUser(name);
    }
    return { status: 404, body: { error: "Not found." } };
  }

  // One-time code -> key. The code (not the key) is what gets put on the browser's command line,
  // so another local user reading the process list cannot learn the key. Single use, short-lived.
  async function exchange(req) {
    const body = await readBody(req);
    const given = typeof body.code === "string" ? body.code : "";
    const valid = !codeUsed && Date.now() <= codeDeadline && safeEqual(given, bootstrapCode);
    const expired = { status: 401, body: { error: "This link was already used or has expired. Start the admin UI again for a new one." } };
    if (!valid) return expired;
    if (bootstrapPin !== undefined) {
      const pin = typeof body.pin === "string" ? body.pin : "";
      if (!safeEqual(pin, bootstrapPin)) {
        pinTries++;
        audit(`wrong PIN entered (${pinTries} of ${MAX_PIN_TRIES})`); // the PIN itself is never logged
        if (pinTries >= MAX_PIN_TRIES) {
          codeUsed = true;
          return expired;
        }
        return { status: 401, body: { error: "Wrong PIN.", attemptsLeft: MAX_PIN_TRIES - pinTries } };
      }
    }
    codeUsed = true;
    audit("admin page opened (one-time code used)");
    touch();
    return { status: 200, body: { key } };
  }

  const server = createServer(async (req, res) => {
    const send = (status, body, type = "application/json; charset=utf-8") => {
      res.writeHead(status, { ...SECURITY_HEADERS, "content-type": type, ...(status === 413 ? { connection: "close" } : {}) });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    try {
      const port = server.address().port;
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!hosts.includes(req.headers.host ?? "")) return send(403, { error: "Forbidden host." });
      const url = new URL(req.url ?? "/", `http://${hosts[0]}`);

      if (req.method === "GET" && STATIC_FILES[url.pathname]) {
        const [file, type] = STATIC_FILES[url.pathname];
        return send(200, readFileSync(join(STATIC_DIR, file), "utf8"), type);
      }
      if (!url.pathname.startsWith("/api/")) return send(404, { error: "Not found." });
      const isExchange = url.pathname === "/api/exchange";
      if (isExchange && (bootstrapCode === undefined || req.method !== "POST")) return send(404, { error: "Not found." });
      if (!isExchange && !safeEqual(req.headers["x-admin-key"] ?? "", key)) return send(401, { error: "Missing or wrong admin key. Open the link printed in the terminal." });
      if (req.method !== "GET") {
        const origin = req.headers.origin;
        if (origin && !hosts.some(h => origin === `http://${h}`)) return send(403, { error: "Cross-origin request refused." });
        if ((req.method === "POST" || req.method === "PUT") && String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase() !== "application/json") return send(415, { error: "Content-Type must be application/json." });
      }
      if (isExchange) {
        const exchanged = await exchange(req);
        return send(exchanged.status, exchanged.body);
      }
      // Only authenticated requests count as activity. The page's background poll of the people list
      // does not, or an open tab would keep the page alive forever.
      if (!(req.method === "GET" && url.pathname === "/api/users")) touch();
      const result = await api(req, url);
      if (result.raw) {
        res.writeHead(result.status, { ...SECURITY_HEADERS, "content-type": "application/octet-stream", "content-length": result.raw.length, "content-disposition": `attachment; filename="${result.filename}"` });
        return res.end(result.raw);
      }
      return send(result.status, result.body);
    } catch (error) {
      const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 500;
      return send(status, { error: status === 500 ? "Internal error." : error.message });
    }
  });

  return {
    server,
    listen: port =>
      new Promise((ok, fail) => {
        server.once("error", fail);
        server.listen(port, "127.0.0.1", () => {
          codeDeadline = Date.now() + bootstrapTtlMs;
          touch();
          ok({ port: server.address().port });
        });
      }),
    close: () =>
      new Promise(done => {
        clearTimeout(idleTimer);
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const serverUrl = process.env.MCP_SERVER_URL ? serverUrlProblem(process.env.MCP_SERVER_URL) : undefined;
  if (serverUrl?.error) {
    console.error(serverUrl.error);
    process.exit(1);
  }
  const app = serverUrl ? "" : process.env.FLY_APP ?? "";
  if (!serverUrl && !APP_PATTERN.test(app)) {
    console.error("Set FLY_APP to your Fly app name (3-30 chars: lowercase letters, digits, dashes), or MCP_SERVER_URL for any other server.");
    process.exit(1);
  }
  if (serverUrl && !process.env.MCP_ADMIN_TOKEN) {
    console.error("MCP_SERVER_URL needs MCP_ADMIN_TOKEN (paste it with: read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN).");
    process.exit(1);
  }
  const flyBin = process.env.FLY_BIN ?? "fly";
  if (!serverUrl && !(await runFly(flyBin, ["auth", "whoami"])).ok) {
    console.error("Not logged in to Fly. Run: fly auth login");
    process.exit(1);
  }
  const settingsFile = resolve(process.env.FLY_ADMIN_SETTINGS_FILE ?? join("reports", "fly-admin-settings.json"));
  const adminToken = process.env.MCP_ADMIN_TOKEN || undefined;
  const usersFile = adminToken ? "" : resolveUsersFile({ flag: args.usersFile, env: process.env.FLY_USERS_FILE, settingsFile });
  const unsafeLocation = adminToken ? undefined : usersFileProblem(usersFile);
  if (unsafeLocation) {
    console.error(`${usersFile}: ${unsafeLocation}`);
    process.exit(1);
  }
  const key = randomBytes(24).toString("hex");
  const bootstrapCode = randomBytes(24).toString("hex");
  const bootstrapPin = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const idleMs = resolveIdleMinutes({ settingsFile, env: process.env.ADMIN_UI_IDLE_MINUTES }) * MS_PER_MINUTE;
  const admin = createAdminServer({
    app,
    ...(serverUrl ? { serverUrl: serverUrl.url } : {}),
    flyBin,
    registry: usersFile,
    adminToken,
    settingsFile,
    toolLists: resolve(process.env.FLY_TOOL_LISTS_FILE ?? join("reports", "fly-tool-lists.json")),
    limitsFile: resolve(process.env.FLY_LIMITS_FILE ?? join("reports", "fly-limits.json")),
    retentionFile: resolve(process.env.FLY_RETENTION_FILE ?? join("reports", "fly-retention.json")),
    flyToml: resolve("fly.toml"),
    apiUrl: process.env.SIMPLEMDM_API_URL ?? DEFAULT_API_URL,
    key,
    bootstrapCode,
    bootstrapPin,
    idleMs,
    onIdle: async () => {
      console.log("Idle timeout reached; admin UI stopped.");
      await admin.close();
      process.exit(0);
    },
  });
  // A fixed default keeps the address familiar. If it is taken (for example by a copy still running),
  // fall back to any free port rather than failing. An explicit ADMIN_UI_PORT never falls back.
  const explicitPort = process.env.ADMIN_UI_PORT;
  let port;
  try {
    ({ port } = await admin.listen(Number(explicitPort ?? DEFAULT_PORT)));
  } catch (error) {
    if (explicitPort !== undefined || error.code !== "EADDRINUSE") throw error;
    console.log(`Port ${DEFAULT_PORT} is busy (is another admin UI running?); using a free port instead.`);
    ({ port } = await admin.listen(0));
  }
  const url = `http://127.0.0.1:${port}/#c=${bootstrapCode}`;
  console.log(`Admin UI for ${app || serverUrl.url}: ${url}`);
  console.log(adminToken ? `People list: kept on the server (${serverUrl?.url ?? `https://${app}.fly.dev`}/admin/accounts)` : `People list file: ${usersFile}`);
  console.log(`PIN: ${bootstrapPin}   (the page asks for it; three wrong tries burn the link)`);
  console.log("Local only. The link works once and for two minutes; open it in your browser. Ctrl-C to stop.");
  // On Windows, rundll32 hands the URL straight to the default browser; `explorer <url>` can flash a File Explorer window first.
  if (!args.noOpen) {
    if (process.platform === "win32") execFile("rundll32", ["url.dll,FileProtocolHandler", url], () => {});
    else execFile(process.platform === "darwin" ? "open" : "xdg-open", [url], () => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
