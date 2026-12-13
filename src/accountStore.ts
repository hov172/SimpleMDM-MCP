import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

export const ACCOUNTS_FILE_NAME = ".accounts.json";
const NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
/** "default" is the session owner name of the shared MCP_HTTP_TOKEN; a person with that name would share its sessions. */
const RESERVED_NAME = "default";
const ROUTE_NAMES = new Set(["export", "import"]); // would collide with /admin/accounts/export and /import
const TOKEN_BYTES = 32;
const MAX_ACCOUNTS = 1000;
const EXPORT_VERSION = 1;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

export interface Account {
  readonly name: string;
  /** SHA-256 of the token, hex. Tokens are 256-bit random, so a plain hash is enough (no salt or stretching needed). */
  readonly hash: string;
  readonly created: string;
}

export interface AccountSummary {
  readonly name: string;
  readonly created: string;
}

/** A portable copy of the list. The MAC ties it to the admin token that exported it. */
export interface AccountBundle {
  readonly version: number;
  readonly exported: string;
  readonly accounts: readonly Account[];
  readonly mac: string;
}

export interface ImportResult {
  readonly added: string[];
  readonly skipped: string[];
}

/** Fixed field order, so the same list always gives the same bytes to sign. */
const canonical = (accounts: readonly Account[]): string =>
  JSON.stringify({ version: EXPORT_VERSION, accounts: accounts.map(a => [a.name, a.hash, a.created]) });

/**
 * The signing key is derived from the admin token with scrypt, so a leaked export cannot be used to
 * guess the token quickly offline. (The admin token should still be long and random.)
 */
const macOf = (accounts: readonly Account[], adminToken: string): Buffer =>
  createHmac("sha256", scryptSync(adminToken, "simplemdm-accounts-export-v1", 32)).update(canonical(accounts)).digest();

/** An ISO-8601 UTC time as written by this server, or empty for an entry that never had one. */
const isStoredDate = (value: string): boolean => value === "" || (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value) && !Number.isNaN(Date.parse(value)));

const sha256 = (value: string): Buffer => createHash("sha256").update(value).digest();

/**
 * The server's own list of people, kept on the volume as hashes. Every admin machine talks to this
 * one list through the admin endpoints, so there is nothing to copy between computers.
 * ponytail: one JSON file rewritten whole, fine for dozens of people; swap for SQLite if it grows.
 */
export class AccountStore {
  private accounts: readonly Account[] = [];
  private mtimeMs = -1;
  private unreadable = false; // the file changed on disk and cannot be read: writing now would replace it with a stale list
  private loadedOnce = false; // a deleted file resets mtimeMs, so "have we ever loaded" needs its own flag

  constructor(readonly file: string) {
    this.reload();
  }

  /** Re-read the file when it changed on disk (e.g. restored from a backup). */
  private reload(): void {
    if (!existsSync(this.file)) {
      this.accounts = [];
      this.mtimeMs = -1;
      this.loadedOnce = true; // a missing file is a valid empty state
      this.unreadable = false;
      return;
    }
    const mtime = statSync(this.file).mtimeMs;
    if (mtime === this.mtimeMs) return;
    try {
      this.load(mtime);
    } catch (err) {
      // A broken file while running must not take every request down: keep the last good list.
      if (!this.loadedOnce) throw err; // nothing good to fall back on (startup): fail loudly
      console.error(`[accounts] ${this.file} could not be read; keeping the last good list: ${err instanceof Error ? err.message : String(err)}`);
      this.mtimeMs = mtime; // do not log the same failure on every request
      this.unreadable = true;
    }
  }

  private load(mtime: number): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      throw new Error(`${this.file} is not valid JSON.`); // never echo file content: it holds token hashes
    }
    if (!Array.isArray(parsed)) throw new Error(`${this.file} must hold a JSON array of accounts.`);
    this.accounts = parsed.map((a): Account => {
      if (!a || typeof a.name !== "string" || !NAME_PATTERN.test(a.name) || typeof a.hash !== "string" || !/^[0-9a-f]{64}$/.test(a.hash)) {
        throw new Error(`${this.file} has an invalid account entry.`);
      }
      return { name: a.name, hash: a.hash, created: String(a.created ?? "") };
    });
    this.mtimeMs = mtime;
    this.loadedOnce = true;
    this.unreadable = false;
  }

  /** Reads go on with the last good list, but nothing is written over a file that could not be read. */
  private assertWritable(): void {
    if (this.unreadable) throw new Error(`${this.file} could not be read. Repair or restore it before changing accounts.`);
  }

  private save(next: readonly Account[]): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = join(dirname(this.file), `${ACCOUNTS_FILE_NAME}.tmp`);
    const fd = openSync(tmp, "w", 0o600);
    try {
      writeSync(fd, JSON.stringify(next, null, 2));
      fsyncSync(fd); // on disk before the rename, so a crash cannot leave an empty list
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
    this.accounts = next;
    this.mtimeMs = statSync(this.file).mtimeMs;
  }

  list(): AccountSummary[] {
    this.reload();
    return this.accounts.map(({ name, created }) => ({ name, created }));
  }

  /** Name of the account whose token matches, in constant time per entry. */
  authenticate(token: string): string | undefined {
    this.reload();
    const given = sha256(token);
    let found: string | undefined;
    for (const { name, hash } of this.accounts) {
      if (timingSafeEqual(given, Buffer.from(hash, "hex"))) found = name;
    }
    return found;
  }

  /** Create an account and return its token. This is the only time the token exists in plain text. */
  create(name: string): string {
    this.reload();
    this.assertWritable();
    if (!NAME_PATTERN.test(name)) throw new Error("Invalid name (use letters, digits, - and _; max 32).");
    if (name === RESERVED_NAME || ROUTE_NAMES.has(name)) throw new Error(`"${name}" is reserved; pick another name.`);
    if (this.accounts.some(a => a.name === name)) throw new Error(`"${name}" already exists.`);
    if (this.accounts.length >= MAX_ACCOUNTS) throw new Error(`The server keeps at most ${MAX_ACCOUNTS} accounts.`); // an export of more could not be imported
    const token = randomBytes(TOKEN_BYTES).toString("hex");
    this.save([...this.accounts, { name, hash: sha256(token).toString("hex"), created: new Date().toISOString() }]);
    return token;
  }

  /**
   * Give an existing account a new token in one saved update: there is no moment when the person has
   * no account, and a lost reply can be retried. Returns undefined when there is no such account.
   * The date is refreshed, as it was when a reset was a delete plus a create, so a recent date on an
   * old name still marks a replaced token.
   */
  rotate(name: string): string | undefined {
    this.reload();
    this.assertWritable();
    const current = this.accounts.find(a => a.name === name);
    if (!current) return undefined;
    const token = randomBytes(TOKEN_BYTES).toString("hex");
    this.save(this.accounts.map(a => (a === current ? { name, hash: sha256(token).toString("hex"), created: new Date().toISOString() } : a)));
    return token;
  }

  /**
   * Move accounts from MCP_HTTP_TOKENS into the store as hashes. Existing names are left alone.
   * Callers run this once, on first start (no store file yet): running it every start would bring
   * back anyone revoked while the old secret is still set. Returns the names added.
   */
  adopt(entries: readonly { name: string; token: string }[]): string[] {
    this.reload();
    this.assertWritable();
    const known = new Set(this.accounts.map(a => a.name));
    const fresh = entries.filter(e => e.name !== RESERVED_NAME && !known.has(e.name));
    if (fresh.length === 0) return [];
    // Checked before anything is saved: a name the store could keep but never export and import again would
    // make every backup of it unrestorable.
    const unusable = fresh.filter(e => !NAME_PATTERN.test(e.name) || ROUTE_NAMES.has(e.name)).map(e => e.name);
    if (unusable.length) throw new Error(`MCP_HTTP_TOKENS has names the account store cannot keep: ${unusable.join(", ")}. Use letters, digits, - and _ (max 32); "export" and "import" are reserved. Rename them in MCP_HTTP_TOKENS and start again.`);
    if (this.accounts.length + fresh.length > MAX_ACCOUNTS) throw new Error(`MCP_HTTP_TOKENS would take the account store past its limit of ${MAX_ACCOUNTS}.`);
    const created = new Date().toISOString();
    this.save([...this.accounts, ...fresh.map(e => ({ name: e.name, hash: sha256(e.token).toString("hex"), created }))]);
    return fresh.map(e => e.name);
  }

  /** Hashes only (a token cannot be recovered from one), signed so a changed file is refused on import. */
  exportBundle(adminToken: string): AccountBundle {
    this.reload();
    // An older server allowed more than the limit. Such a list still works (sign-in, rotate, revoke) but cannot be
    // exported, because the import would refuse it: revoke down to the limit first.
    if (this.accounts.length > MAX_ACCOUNTS) throw new Error(`The server holds ${this.accounts.length} accounts and an export is limited to ${MAX_ACCOUNTS}. Revoke ${this.accounts.length - MAX_ACCOUNTS} first.`);
    return { version: EXPORT_VERSION, exported: new Date().toISOString(), accounts: this.accounts, mac: macOf(this.accounts, adminToken).toString("hex") };
  }

  /**
   * Add accounts from an export. Checked in full before anything is saved. Names already here are
   * skipped, never overwritten, so an import cannot swap a person's token for another.
   */
  importBundle(input: unknown, adminToken: string): ImportResult {
    const bundle = input as { version?: unknown; accounts?: unknown; mac?: unknown } | null;
    if (!bundle || typeof bundle !== "object" || bundle.version !== EXPORT_VERSION || !Array.isArray(bundle.accounts) || typeof bundle.mac !== "string") {
      throw new Error("This is not an account export.");
    }
    if (bundle.accounts.length > MAX_ACCOUNTS) throw new Error(`An export holds at most ${MAX_ACCOUNTS} accounts.`);
    const seen = new Set<string>();
    const incoming = bundle.accounts.map((a: unknown): Account => {
      const e = a as { name?: unknown; hash?: unknown; created?: unknown };
      if (typeof e?.name !== "string" || !NAME_PATTERN.test(e.name) || e.name === RESERVED_NAME || ROUTE_NAMES.has(e.name)) throw new Error("The export has an invalid name.");
      if (typeof e.hash !== "string" || !HASH_PATTERN.test(e.hash)) throw new Error(`The export has an invalid entry for "${e.name}".`);
      if (typeof e.created !== "string" || !isStoredDate(e.created)) throw new Error(`The export has an invalid date for "${e.name}".`);
      if (seen.has(e.name)) throw new Error(`The export lists "${e.name}" twice.`);
      seen.add(e.name);
      return { name: e.name, hash: e.hash, created: e.created };
    });
    // Signature first: a file that was edited, or made by another admin token, adds nothing.
    const given = Buffer.from(bundle.mac, "hex");
    const want = macOf(incoming, adminToken);
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      throw new Error("The export's signature does not match. It was changed, or it came from a server with a different admin token.");
    }
    this.reload();
    this.assertWritable();
    const known = new Set(this.accounts.map(a => a.name));
    const fresh = incoming.filter(a => !known.has(a.name));
    if (this.accounts.length + fresh.length > MAX_ACCOUNTS) throw new Error(`That would pass the limit of ${MAX_ACCOUNTS} accounts.`);
    if (fresh.length > 0) this.save([...this.accounts, ...fresh]);
    return { added: fresh.map(a => a.name), skipped: incoming.filter(a => known.has(a.name)).map(a => a.name) };
  }

  /** Returns false when there was no such account. */
  revoke(name: string): boolean {
    this.reload();
    this.assertWritable();
    if (!this.accounts.some(a => a.name === name)) return false;
    this.save(this.accounts.filter(a => a.name !== name));
    return true;
  }
}

export interface LegacyAdoption {
  readonly adopted: string[];
  /** The account file already existed while MCP_HTTP_TOKENS still names people: they are ignored, and the secret should go. */
  readonly secretStillSet: boolean;
}

/**
 * Startup rule for moving MCP_HTTP_TOKENS into the store. A missing account file looks the same on a first
 * start and on a replaced or empty volume, and a replaced one would bring back anyone revoked since, so the
 * move only happens when the operator says so (MCP_ADOPT_TOKENS=1). Otherwise a missing file with named
 * tokens still in the environment stops the start with instructions. With nothing named, a missing file is
 * simply an empty list.
 */
export function adoptLegacyTokens(store: AccountStore, fileExisted: boolean, legacy: readonly { name: string; token: string }[], explicit: boolean): LegacyAdoption {
  const people = legacy.filter(e => e.name !== RESERVED_NAME);
  if (people.length === 0) return { adopted: [], secretStillSet: false };
  if (fileExisted) return { adopted: [], secretStillSet: true };
  if (!explicit) {
    throw new Error(
      `The account file ${store.file} is missing, but MCP_HTTP_TOKENS names ${people.length} ${people.length === 1 ? "person" : "people"}. ` +
      "A first start and a replaced or empty volume look the same, and a replaced one would bring back anyone revoked since, so the server will not guess. " +
      "First start with accounts: set MCP_ADOPT_TOKENS=1 once, then unset it and MCP_HTTP_TOKENS. " +
      "Volume replaced: restore it or import an export, and unset MCP_HTTP_TOKENS.",
    );
  }
  return { adopted: store.adopt(people), secretStillSet: false };
}
