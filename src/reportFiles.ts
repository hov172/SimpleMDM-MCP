// Report files: where the report tools write, how a remote caller reads them back, and the signed
// download links. Everything here is confined to one folder (the reports root).
//
// Three ways to get a file, so every AI client has one that works:
//   - the report tools return the summary and the start of the report inline,
//   - `read_report_file` pages any file through the normal tool channel (text, or base64 for binary),
//   - `download_links` are short-lived signed URLs a person can open in a browser (no bearer token).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, createReadStream, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, statfsSync, unlinkSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { execFile } from "node:child_process";
import { dirname, basename, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCOUNTS_FILE_NAME } from "./accountStore.js";
import { CREDENTIALS_FILE_NAME } from "./credentialStore.js";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_LISTED = 500;
const MAX_SCANNED = 5000; // look at this many files, then keep the newest MAX_LISTED
const MAX_DEPTH = 6;
const DEFAULT_CHUNK = 60_000;
const MAX_CHUNK = 200_000;
const MAX_TRANSFORM_BYTES = 8 * 1024 * 1024; // the largest text file read whole to hide usernames
const DEFAULT_TTL_SECONDS = 900;
const MIN_TTL_SECONDS = 60;
const MAX_TTL_SECONDS = 3600;
const ARCHIVE_THRESHOLD = 10;
const MAX_LINKS = 10;
export const ARCHIVE_NAME = "_all-files.tar.gz";

// Fresh at every start: links live minutes, so a restart simply makes older links stop working.
const LINK_KEY = randomBytes(32);

const TEXT_TYPES: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8", ".json": "application/json", ".html": "text/plain; charset=utf-8",
  ".xml": "text/plain; charset=utf-8", ".mobileconfig": "text/plain; charset=utf-8", ".plist": "text/plain; charset=utf-8",
  ".yaml": "text/plain; charset=utf-8", ".yml": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8",
  ".sh": "text/plain; charset=utf-8", ".py": "text/plain; charset=utf-8", ".js": "text/plain; charset=utf-8",
  ".declaration": "application/json",
};
const BINARY_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".png": "image/png", ".gz": "application/gzip", ".zip": "application/zip",
};

export const reportsRoot = (): string => resolve(process.env.MCP_REPORTS_DIR ?? join(PKG_ROOT, "reports"));

const insideRoot = (full: string, root: string): boolean => full === root || full.startsWith(root + sep);

/**
 * Resolve a caller-supplied path to a real path inside the reports folder, or throw. A leading
 * "reports/" is accepted because the tool descriptions use it. Symlinks are followed before the
 * check, so a link cannot lead out of the folder.
 */
export function confineToReports(input: string): string {
  const root = realpathSync(reportsRoot());
  const raw = String(input ?? "");
  const fail = (): never => { throw new Error("Path must be a file or folder inside the reports/ folder."); };
  if (raw === "" || raw.includes("\0")) return fail();
  const absolute = raw.startsWith("/") ? raw : resolve(root, raw === "reports" ? "." : raw.replace(/^reports\//, ""));
  let real = resolve(absolute);
  // Follow symlinks on the part that exists; a not-yet-created output folder is checked by its parent.
  let tail = "";
  while (true) {
    try {
      real = join(realpathSync(real), tail);
      break;
    } catch {
      // A dangling symlink is not "a folder to create": following it would leave the reports folder.
      let isLink = false;
      try { isLink = lstatSync(real).isSymbolicLink(); } catch { /* nothing there at all */ }
      if (isLink) return fail();
      const parent = dirname(real);
      if (parent === real) return fail();
      tail = join(basename(real), tail);
      real = parent;
    }
  }
  // The account list lives on the same volume; report tools must never read, replace or delete it.
  if (isPrivateFileName(basename(real)) || isAuditPath(real)) return fail();
  return insideRoot(real, root) ? real : fail();
}

/**
 * The write audit folder when it sits inside reports/ (the Fly config puts it on the volume, which is
 * the reports folder). The audit log is read only through get_write_audit_log, which the operator can turn
 * off, so the file tools must not hand out the same records.
 */
function auditFolderInReports(): string | undefined {
  const raw = process.env.MCP_WRITE_AUDIT_DIR;
  if (!raw) return undefined;
  const root = resolve(reportsRoot());
  const full = resolve(raw.startsWith("/") ? raw : raw === "reports" || raw.startsWith("reports/") ? join(root, raw.slice("reports/".length)) : join(PKG_ROOT, raw));
  if (full === root || !insideRoot(full, root)) return undefined;
  let realRoot: string;
  try { realRoot = realpathSync(root); } catch { return undefined; }
  return join(realRoot, full.slice(root.length + 1));
}
const isAuditPath = (real: string): boolean => {
  const audit = auditFolderInReports();
  return audit !== undefined && insideRoot(real, audit);
};

/**
 * Files that can sit in reports/ but hold credentials: the server's people list and the tokens the
 * setup scripts and admin page save (fly-<app>-token.txt, fly-<app>-admin-token.txt, fly-users.txt).
 * In a local Docker run that mounts reports/, the report tools would otherwise hand them to the model.
 */
/** The saved-credentials file, its temp file and its "unreadable" copies, under the default name or MCP_CREDENTIALS_FILE's. */
const isCredentialsFileName = (name: string): boolean =>
  // Compared case-insensitively: on a case-insensitive volume another spelling opens the same file.
  [CREDENTIALS_FILE_NAME, ...(process.env.MCP_CREDENTIALS_FILE ? [basename(process.env.MCP_CREDENTIALS_FILE)] : [])].some(base => { const lower = name.toLowerCase(), want = base.toLowerCase(); return lower === want || lower.startsWith(`${want}.`); });

/** The accounts file and its temp file, under the default name or MCP_ACCOUNTS_FILE's. */
const isAccountsFileName = (name: string): boolean =>
  [ACCOUNTS_FILE_NAME, ...(process.env.MCP_ACCOUNTS_FILE ? [basename(process.env.MCP_ACCOUNTS_FILE)] : [])].some(base => { const lower = name.toLowerCase(), want = base.toLowerCase(); return lower === want || lower === `${want}.tmp`; });

export const isPrivateFileName = (name: string): boolean =>
  isAccountsFileName(name) || isCredentialsFileName(name) || /^fly-users\.txt(?:\..*)?$/i.test(name) || name === "hidden-names.txt" || /^fly-.+token\.txt$/.test(name);

/** Like confineToReports, but not the reports folder itself: a run needs its own subfolder. */
export function confineToSubfolder(input: string): string {
  const full = confineToReports(input);
  if (full === realpathSync(reportsRoot())) throw new Error("Choose a subfolder inside the reports/ folder, not reports/ itself.");
  return full;
}

/** Refuse to start a run when the volume is nearly full, so one caller cannot wedge every report tool. */
export function assertFreeSpace(): void {
  const floorMb = mbFromEnv("MCP_REPORTS_MIN_FREE_MB", 100);
  let freeBytes: number;
  try { const fs = statfsSync(realpathSync(reportsRoot())); freeBytes = Number(fs.bavail) * Number(fs.bsize); } catch { return; }
  if (freeBytes < floorMb * 1024 * 1024) {
    throw new Error(`Not enough free space in the reports/ folder (${Math.floor(freeBytes / 1048576)} MB free, ${floorMb} MB needed). Remove old report folders, then try again.`);
  }
}

// Report folders by the tool that creates them. When that tool is turned off, its old files are not
// readable through the file tools either.
const FOLDER_OWNERS: Array<[string, string]> = [
  ["config-backup-", "run_config_backup"], ["audit-", "run_fleet_audit"], ["logs-audit-", "run_device_logs_audit"],
  ["inventory-", "run_inventory_report"], ["dynamic-", "generate_report"],
];
export const hiddenReportPrefixes = (isExposed: (tool: string) => boolean): string[] =>
  FOLDER_OWNERS.filter(([, tool]) => !isExposed(tool)).map(([prefix]) => prefix);
const isHidden = (rel: string, hidden: readonly string[]): boolean => hidden.some(prefix => rel.startsWith(prefix));
const notAvailable = (): never => { throw new Error("That report folder is not available: the tool that creates it is turned off on this server."); };

const relativeName = (full: string): string => full.slice(realpathSync(reportsRoot()).length + 1).split(sep).join("/");

export interface ReportFile { path: string; bytes: number; modified: string }

function walk(dir: string, depth: number, out: ReportFile[]): void {
  if (depth > MAX_DEPTH || out.length >= MAX_SCANNED) return;
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // a folder the app cannot read (a new volume's root-only lost+found): skip it
  }
  for (const entry of entries) {
    if (out.length >= MAX_SCANNED) return;
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (isPrivateFileName(entry.name) || isAuditPath(full)) continue; // the people list, saved tokens and the audit trail are never reports
    if (entry.isDirectory()) walk(full, depth + 1, out);
    else if (entry.isFile()) {
      try {
        const st = statSync(full);
        out.push({ path: relativeName(full), bytes: st.size, modified: st.mtime.toISOString() });
      } catch { /* removed while we were listing */ }
    }
  }
}

export function listReportFiles(subdir?: string, hidden: readonly string[] = []): { files: ReportFile[]; truncated: boolean; free_bytes?: number } {
  const base = subdir ? confineToReports(subdir) : realpathSync(reportsRoot());
  if (subdir && isHidden(relativeName(base), hidden)) notAvailable();
  const files: ReportFile[] = [];
  walk(base, 0, files);
  for (let i = files.length - 1; i >= 0; i--) if (isHidden(files[i].path, hidden)) files.splice(i, 1);
  files.sort((a, b) => (a.modified < b.modified ? 1 : -1));
  const truncated = files.length > MAX_LISTED;
  if (truncated) files.length = MAX_LISTED;
  let free: number | undefined;
  try { const fs = statfsSync(base); free = Number(fs.bavail) * Number(fs.bsize); } catch { /* not supported here */ }
  return { files, truncated, ...(free === undefined ? {} : { free_bytes: free }) };
}

export interface Chunk { path: string; encoding: "utf8" | "base64"; offset: number; total_bytes: number; next_offset: number | null; content: string }

/** One page of a file. Text is returned as text (never cut inside a character); anything else as base64. */
export function readReportChunk(rel: string, offset = 0, length = DEFAULT_CHUNK, hidden: readonly string[] = [], transform?: (text: string, extension: string) => string): Chunk {
  if (!Number.isInteger(offset) || offset < 0) throw new Error("offset must be a whole number of bytes, 0 or more.");
  if (!Number.isInteger(length) || length < 1) throw new Error("length must be a whole number of bytes, 1 or more.");
  const full = confineToReports(rel);
  if (isHidden(relativeName(full), hidden)) notAvailable();
  let fileSize: number;
  try {
    if (!statSync(full).isFile()) throw new Error("not a file");
    fileSize = statSync(full).size;
  } catch {
    throw new Error("That path is not a file in the reports/ folder.");
  }
  const extension = extname(full).toLowerCase();
  const isText = extension in TEXT_TYPES;
  // A transform (hiding usernames) must see the whole file, so a name or a CSV header is never cut by a page.
  // The pages and offsets then count the transformed text.
  let whole: Buffer | undefined;
  if (isText && transform) {
    if (fileSize > MAX_TRANSFORM_BYTES) throw new Error(`That file is too large to read with usernames hidden (${fileSize} bytes; the limit is ${MAX_TRANSFORM_BYTES}). Open it from the reports folder or the download link instead.`);
    whole = Buffer.from(transform(readFileSync(full, "utf8"), extension), "utf8");
  }
  const total = whole ? whole.length : fileSize;
  // Base64 expands by a third, so keep the encoded page near the same size. A text page is at least
  // 8 bytes so a multi-byte character always fits and the offset always moves forward.
  const wanted = isText ? Math.min(Math.max(length, 8), MAX_CHUNK) : Math.min(length, Math.floor(MAX_CHUNK * 0.75));
  let buffer: Buffer;
  if (whole) buffer = whole.subarray(Math.min(offset, whole.length), Math.min(offset + wanted, whole.length));
  else {
    buffer = Buffer.alloc(Math.max(0, Math.min(wanted, total - offset)));
    const fd = openSync(full, "r");
    try { readSync(fd, buffer, 0, buffer.length, offset); } finally { closeSync(fd); }
  }
  let used = buffer.length;
  if (isText && offset + used < total) used = completeUtf8Prefix(buffer);
  const page = buffer.subarray(0, used);
  const end = offset + used;
  return {
    path: relativeName(full), encoding: isText ? "utf8" : "base64", offset, total_bytes: total,
    next_offset: end >= total ? null : end, content: isText ? page.toString("utf8") : page.toString("base64"),
  };
}

/** How many leading bytes end on a character boundary: drops a UTF-8 sequence cut in half at the end. */
function completeUtf8Prefix(buffer: Buffer): number {
  const n = buffer.length;
  for (let back = 1; back <= 3 && back <= n; back++) {
    const byte = buffer[n - back];
    if ((byte & 0xc0) === 0x80) continue;           // continuation byte: keep looking for the lead byte
    const needed = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return needed > back ? n - back : n;            // lead byte without all its continuation bytes
  }
  return n;
}

// ── automatic retention ──────────────────────────────────────────────────────

const MAX_AGE_DAYS_LIMIT = 3650;
const KEEP_LATEST_LIMIT = 100;
export const DEFAULT_KEEP_LATEST = 3;

/** Retention settings from the environment. Off (0 days) by default; always keeps at least one run. */
export function retentionFromEnv(env: NodeJS.ProcessEnv = process.env): { maxAgeDays: number; keepLatest: number } {
  const whole = (value: string | undefined, fallback: number, min: number, max: number): number => {
    const n = Number(value);
    return value !== undefined && value !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
  };
  return { maxAgeDays: whole(env.MCP_REPORTS_MAX_AGE_DAYS, 0, 0, MAX_AGE_DAYS_LIMIT), keepLatest: whole(env.MCP_REPORTS_KEEP_LATEST, DEFAULT_KEEP_LATEST, 1, KEEP_LATEST_LIMIT) };
}

// A run folder is "<known kind>-<date>", e.g. audit-2026-12-09 or inventory-20261209-054726 (the shapes the tools generate). Anything else
// (folders you made yourself, loose files, symlinks) is never touched.
const RUN_FOLDER = /^(config-backup|audit|logs-audit|inventory|dynamic)-(?:\d{4}-\d{2}-\d{2}|\d{8})/;

/**
 * Remove run folders older than maxAgeDays, except the newest keepLatest of each kind, so the diff
 * tool always has earlier runs to compare. Returns the folder names removed. 0 days = do nothing.
 */
export function pruneReports({ maxAgeDays, keepLatest, nowSeconds = Math.floor(Date.now() / 1000) }: { maxAgeDays: number; keepLatest: number; nowSeconds?: number }): string[] {
  if (!(maxAgeDays > 0)) return [];
  const root = realpathSync(reportsRoot());
  const byKind = new Map<string, Array<{ name: string; mtime: number }>>();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const kind = RUN_FOLDER.exec(entry.name)?.[1];
    if (!kind) continue;
    const list = byKind.get(kind) ?? [];
    try { list.push({ name: entry.name, mtime: Math.floor(statSync(join(root, entry.name)).mtimeMs / 1000) }); } catch { continue; }
    byKind.set(kind, list);
  }
  const removed: string[] = [];
  const cutoff = nowSeconds - maxAgeDays * 86400;
  for (const runs of byKind.values()) {
    runs.sort((a, b) => b.mtime - a.mtime);
    for (const run of runs.slice(Math.max(1, keepLatest))) {
      if (run.mtime >= cutoff) continue;
      try {
        rmSync(join(root, run.name), { recursive: true, force: true });
        removed.push(run.name);
      } catch { /* leave it for the next pass */ }
    }
  }
  return removed;
}

// ── signed download links ────────────────────────────────────────────────────

export const linkTtlSeconds = (): number => {
  const n = Number(process.env.MCP_DOWNLOAD_TTL_SECONDS);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, Math.floor(n))) : DEFAULT_TTL_SECONDS;
};

const mac = (rel: string, expires: number): string => createHmac("sha256", LINK_KEY).update(`${rel}\n${expires}`).digest("base64url");

export function signDownload(rel: string, ttl = linkTtlSeconds(), nowSeconds = Math.floor(Date.now() / 1000)): { expires: number; sig: string } {
  const expires = nowSeconds + ttl;
  return { expires, sig: mac(rel, expires) };
}

export function verifyDownload(rel: string, expires: number, sig: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!Number.isInteger(expires) || expires < nowSeconds || typeof sig !== "string" || sig === "") return false;
  const expected = Buffer.from(mac(rel, expires));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const publicBase = (): string => process.env.MCP_PUBLIC_URL ?? (process.env.FLY_APP_NAME ? `https://${process.env.FLY_APP_NAME}.fly.dev` : "");

export function downloadUrl(rel: string): string {
  const { expires, sig } = signDownload(rel);
  return `${publicBase()}/dl/${rel.split("/").map(encodeURIComponent).join("/")}?exp=${expires}&sig=${sig}`;
}

/** Enumerate regular report files explicitly so tar never descends into private directories. */
function archiveMembers(dir: string, prefix = "."): string[] {
  const members: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (isPrivateFileName(entry.name) || isAuditPath(full) || entry.name === ARCHIVE_NAME || entry.name === `${ARCHIVE_NAME}.tmp`) continue;
    const member = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      for (const child of archiveMembers(full, member)) members.push(child);
    } else if (entry.isFile()) members.push(member);
  }
  return members;
}

// Written under a temporary name and renamed, so a failed or interrupted run never leaves a broken archive.
const tarGz = (dir: string, target: string): Promise<void> =>
  new Promise((done, fail) => {
    const temp = `${target}.tmp`;
    const members = archiveMembers(dir);
    execFile("tar", ["-czf", temp, "-C", dir, "--no-recursion", "--exclude", ARCHIVE_NAME, "--exclude", `${ARCHIVE_NAME}.tmp`, "--exclude", `${ACCOUNTS_FILE_NAME}*`, "--exclude", `${CREDENTIALS_FILE_NAME}*`, ...(process.env.MCP_CREDENTIALS_FILE ? ["--exclude", `${basename(process.env.MCP_CREDENTIALS_FILE)}*`] : []), "--exclude", "fly-*token.txt", "--exclude", "fly-users.txt", ...members], error => {
      try {
        if (error) throw error;
        renameSync(temp, target);
        done();
      } catch (failure) {
        try { unlinkSync(temp); } catch { /* nothing to clean */ }
        fail(failure);
      }
    });
  });

// A bad value must not become NaN (NaN would silently disable the archive limit).
function mbFromEnv(name: string, fallback: number): number { const n = Number(process.env[name]); return Number.isFinite(n) && n >= 0 ? n : fallback; }
const archiveLimitBytes = (): number => mbFromEnv("MCP_ARCHIVE_MAX_MB", 100) * 1024 * 1024;

export interface OutputDescription {
  output_dir: string;
  output_files: ReportFile[];
  output_files_truncated?: boolean;
  download_links?: Array<{ path: string; url: string }>;
  archive?: { path: string; url: string };
  link_expires_in_seconds?: number;
  how_to_get_files?: string;
}

/** What a report tool returns about the folder it wrote: names, sizes and (for remote callers) links. */
export async function describeOutput(outDir: string, { remote, links = true }: { remote: boolean; links?: boolean }): Promise<OutputDescription> {
  const dir = confineToReports(outDir);
  const files: ReportFile[] = [];
  walk(dir, 0, files);
  const out: OutputDescription = { output_dir: relativeName(dir), output_files: files.slice(0, 200) };
  if (files.length > 200) out.output_files_truncated = true;
  if (!remote || !links) return out; // names and sizes only: no signed links and no archive
  const real = files.filter(f => !f.path.endsWith(ARCHIVE_NAME));
  const totalBytes = real.reduce((sum, f) => sum + f.bytes, 0);
  if (real.length > ARCHIVE_THRESHOLD && totalBytes <= archiveLimitBytes()) {
    try {
      await tarGz(dir, join(dir, ARCHIVE_NAME));
      out.archive = { path: `${out.output_dir}/${ARCHIVE_NAME}`, url: downloadUrl(`${out.output_dir}/${ARCHIVE_NAME}`) };
    } catch { /* no tar available: individual links below still work */ }
  }
  // The main report and the summary come first, so the link cap never drops them.
  const isMain = (f: ReportFile): boolean => /(^|\/)(report|full-audit)\.(md|docx|pdf|html)$|(^|\/)summary\.txt$/.test(f.path);
  const ordered = [...real.filter(isMain), ...real.filter(f => !isMain(f))];
  out.download_links = ordered.slice(0, MAX_LINKS).map(f => ({ path: f.path, url: downloadUrl(f.path) }));
  out.link_expires_in_seconds = linkTtlSeconds();
  out.how_to_get_files = "Open a link in a browser to download the file, or call read_report_file with the path to read it in pages.";
  return out;
}

// ── the /dl/ route ───────────────────────────────────────────────────────────

/** Verify a /dl/ request. Returns the file to send, or why not. Never reveals which check failed. */
export function resolveDownload(req: IncomingMessage): { status: 200; file: string } | { status: 403 | 404 } {
  let rel: string;
  let expires: number;
  let sig: string;
  try {
    const url = new URL(req.url ?? "", "http://x");
    rel = url.pathname.slice("/dl/".length).split("/").map(decodeURIComponent).join("/");
    expires = Number(url.searchParams.get("exp"));
    sig = url.searchParams.get("sig") ?? "";
  } catch {
    return { status: 403 };
  }
  if (!verifyDownload(rel, expires, sig)) return { status: 403 };
  try {
    const file = confineToReports(rel);
    if (lstatSync(join(reportsRoot(), rel)).isSymbolicLink() || !statSync(file).isFile()) return { status: 404 };
    return { status: 200, file };
  } catch {
    return { status: 404 };
  }
}

export function sendDownload(req: IncomingMessage, res: ServerResponse, file: string): void {
  const ext = extname(file).toLowerCase();
  const name = basename(file).replace(/[^A-Za-z0-9._-]/g, "_");
  res.writeHead(200, {
    "content-type": TEXT_TYPES[ext] ?? BINARY_TYPES[ext] ?? "application/octet-stream",
    "content-length": String(statSync(file).size),
    "content-disposition": `attachment; filename="${name}"`,
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "content-security-policy": "sandbox; default-src 'none'",
  });
  if (req.method === "HEAD") return void res.end();
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
}
