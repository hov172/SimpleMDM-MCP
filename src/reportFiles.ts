// Report files: where the report tools write, how a remote caller reads them back, and the signed
// download links. Everything here is confined to one folder (the reports root).
//
// Three ways to get a file, so every AI client has one that works:
//   - the report tools return the summary and the start of the report inline,
//   - `read_report_file` pages any file through the normal tool channel (text, or base64 for binary),
//   - `download_links` are short-lived signed URLs a person can open in a browser (no bearer token).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, createReadStream, lstatSync, openSync, readSync, readdirSync, realpathSync, statSync, statfsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { execFile } from "node:child_process";
import { dirname, basename, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { StringDecoder } from "node:string_decoder";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_LISTED = 500;
const MAX_DEPTH = 6;
const DEFAULT_CHUNK = 60_000;
const MAX_CHUNK = 200_000;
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
  const absolute = raw.startsWith("/") ? raw : resolve(root, raw.replace(/^reports\//, ""));
  let real = resolve(absolute);
  // Follow symlinks on the part that exists; a not-yet-created output folder is checked by its parent.
  let tail = "";
  while (true) {
    try {
      real = join(realpathSync(real), tail);
      break;
    } catch {
      const parent = dirname(real);
      if (parent === real) return fail();
      tail = join(basename(real), tail);
      real = parent;
    }
  }
  return insideRoot(real, root) ? real : fail();
}

const relativeName = (full: string): string => full.slice(realpathSync(reportsRoot()).length + 1).split(sep).join("/");

export interface ReportFile { path: string; bytes: number; modified: string }

function walk(dir: string, depth: number, out: ReportFile[]): void {
  if (depth > MAX_DEPTH || out.length >= MAX_LISTED) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (out.length >= MAX_LISTED) return;
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walk(full, depth + 1, out);
    else if (entry.isFile()) {
      const st = statSync(full);
      out.push({ path: relativeName(full), bytes: st.size, modified: st.mtime.toISOString() });
    }
  }
}

export function listReportFiles(subdir?: string): { files: ReportFile[]; truncated: boolean; free_bytes?: number } {
  const base = subdir ? confineToReports(subdir) : realpathSync(reportsRoot());
  const files: ReportFile[] = [];
  walk(base, 0, files);
  files.sort((a, b) => (a.modified < b.modified ? 1 : -1));
  let free: number | undefined;
  try { const fs = statfsSync(base); free = Number(fs.bavail) * Number(fs.bsize); } catch { /* not supported here */ }
  return { files, truncated: files.length >= MAX_LISTED, ...(free === undefined ? {} : { free_bytes: free }) };
}

export interface Chunk { path: string; encoding: "utf8" | "base64"; offset: number; total_bytes: number; next_offset: number | null; content: string }

/** One page of a file. Text is returned as text (never cut inside a character); anything else as base64. */
export function readReportChunk(rel: string, offset = 0, length = DEFAULT_CHUNK): Chunk {
  if (!Number.isInteger(offset) || offset < 0) throw new Error("offset must be a whole number of bytes, 0 or more.");
  if (!Number.isInteger(length) || length < 1) throw new Error("length must be a whole number of bytes, 1 or more.");
  const full = confineToReports(rel);
  if (lstatSync(full).isSymbolicLink() || !statSync(full).isFile()) throw new Error("That path is not a file in the reports/ folder.");
  const total = statSync(full).size;
  const isText = extname(full).toLowerCase() in TEXT_TYPES;
  // Base64 expands by a third, so keep the encoded page near the same size.
  const wanted = Math.min(length, MAX_CHUNK, isText ? MAX_CHUNK : Math.floor(MAX_CHUNK * 0.75));
  const buffer = Buffer.alloc(Math.max(0, Math.min(wanted, total - offset)));
  const fd = openSync(full, "r");
  try { readSync(fd, buffer, 0, buffer.length, offset); } finally { closeSync(fd); }
  let content: string;
  let used = buffer.length;
  if (isText) {
    content = new StringDecoder("utf8").write(buffer); // holds back a character cut in half
    used = Buffer.byteLength(content);
  } else {
    content = buffer.toString("base64");
  }
  const end = offset + used;
  return { path: relativeName(full), encoding: isText ? "utf8" : "base64", offset, total_bytes: total, next_offset: end >= total ? null : end, content };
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

const tarGz = (dir: string, target: string): Promise<void> =>
  new Promise((done, fail) => {
    execFile("tar", ["-czf", target, "-C", dir, "--exclude", ARCHIVE_NAME, "."], error => (error ? fail(error) : done()));
  });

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
export async function describeOutput(outDir: string, { remote }: { remote: boolean }): Promise<OutputDescription> {
  const dir = confineToReports(outDir);
  const files: ReportFile[] = [];
  walk(dir, 0, files);
  const out: OutputDescription = { output_dir: relativeName(dir), output_files: files.slice(0, 200) };
  if (files.length > 200) out.output_files_truncated = true;
  if (!remote) return out;
  const real = files.filter(f => !f.path.endsWith(ARCHIVE_NAME));
  if (real.length > ARCHIVE_THRESHOLD) {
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
