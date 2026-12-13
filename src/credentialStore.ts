import { dirname } from "node:path";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, mkdirSync, fsyncSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";

const LOCK_WAIT_MS = 150; // a save is rare and quick; never hold up the server's other requests for longer
const LOCK_STALE_MS = 5 * 60_000; // a lock this old belongs to a crashed writer; long, so a merely paused one is rarely reclaimed

/** True unless the file is definitely absent. Any other error (e.g. no permission on the folder) counts as present, so it fails closed. */
export function credentialsPresent(file: string): boolean {
  try { statSync(file); return true; } catch (err) { return (err as NodeJS.ErrnoException).code !== "ENOENT"; }
}

/** The saved file exists but cannot be decrypted (the admin token changed) or parsed. */
export class UnreadableStoreError extends Error {
  readonly code = "unreadable";
  constructor() {
    super("The saved credentials cannot be read (they were saved under another admin token, or the file is damaged).");
  }
}

/**
 * Credentials the admin page may set on a server that is not on Fly (a Docker container). They are kept
 * encrypted on the volume with a key derived from MCP_ADMIN_TOKEN, so the file alone is useless, and they
 * are write-only: nothing ever returns a value, only which names are set. A saved value replaces the
 * environment value at the next start.
 */
export const CREDENTIALS_FILE_NAME = ".credentials.enc";
export const CREDENTIAL_NAMES = ["SIMPLEMDM_API_KEY"] as const;
export type CredentialName = (typeof CREDENTIAL_NAMES)[number];

const MAX_VALUE_LENGTH = 4096;
const SALT = "simplemdm-credentials-v1";
const FORMAT = 1;

const isName = (name: string): name is CredentialName => (CREDENTIAL_NAMES as readonly string[]).includes(name);
const hasControlChars = (value: string): boolean => /[\u0000-\u001f\u007f]/.test(value);

/** A fingerprint of the saved file's bytes: "none" when absent, "unreadable" when it cannot be read at all. */
export function fileRevision(file: string): string {
  try { return createHash("sha256").update(readFileSync(file)).digest("hex"); } catch (err) { return (err as NodeJS.ErrnoException).code === "ENOENT" ? "none" : "unreadable"; }
}

interface Envelope { v: number; nonce: string; tag: string; data: string }

export class CredentialStore {
  private readonly key: Buffer;
  private readonly startRevision: string;

  /** appliedRevision: the fingerprint of the exact file the preload applied, so "restart to apply" compares with what is in use. */
  constructor(private readonly file: string, adminToken: string, appliedRevision?: string) {
    this.key = scryptSync(adminToken, SALT, 32);
    this.startRevision = appliedRevision ?? this.revision();
  }

  /** Decrypt the saved values. Throws when the file is damaged or was written under another admin token. */
  load(): Partial<Record<CredentialName, string>> { return this.loadWithRevision().values; }

  /** The saved values and the fingerprint of the very bytes they came from. */
  loadWithRevision(): { values: Partial<Record<CredentialName, string>>; revision: string } {
    let bytes: Buffer;
    try {
      bytes = readFileSync(this.file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { values: {}, revision: "none" }; // only a missing file is an empty store; anything else is unreadable
      throw err;
    }
    const revision = createHash("sha256").update(bytes).digest("hex");
    const envelope = JSON.parse(bytes.toString("utf8")) as Envelope;
    if (envelope.v !== FORMAT) throw new Error("unknown credentials file format");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(envelope.nonce, "base64"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const text = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const values: Partial<Record<CredentialName, string>> = {};
    for (const [name, value] of Object.entries(parsed)) if (isName(name) && typeof value === "string") values[name] = value;
    return { values, revision };
  }

  /** Names that are saved (never values). */
  names(): CredentialName[] {
    try { return Object.keys(this.load()).filter(isName); } catch { return []; }
  }

  /** The file is there but cannot be read. Until an admin replaces it, nothing from it is in use. */
  get unreadable(): boolean {
    try { this.load(); return false; } catch { return true; }
  }

  /** True once something was saved since this process started: the running app still uses the old values. */
  /** What is saved now differs from what this process started with (another replica sharing the file counts too). */
  get pendingRestart(): boolean { return this.revision() !== this.startRevision; }

  private revision(): string { return fileRevision(this.file); }

  /** Validate and save in one write. Returns the names now saved. Throws a message safe to show the caller. */
  /** Load, change and write as one step across processes: two servers sharing a volume never undo each other's change. */
  update(set: unknown, unset: unknown, replaceUnreadable = false): CredentialName[] {
    return this.withLock(() => this.updateLocked(set, unset, replaceUnreadable));
  }

  private withLock<T>(fn: () => T): T {
    const lock = `${this.file}.lock`;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 }); // a first save may precede the folder
    const token = randomBytes(16).toString("hex");
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        const fd = openSync(lock, "wx", 0o600);
        writeSync(fd, token);
        closeSync(fd);
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        try {
          // A crashed writer. Re-check that it is still the same file right before removing it, so a lock another
          // process just took is not deleted. ponytail: a sliver of race remains; a true OS lock needs a native module.
          const seen = statSync(lock);
          if (Date.now() - seen.mtimeMs > LOCK_STALE_MS) {
            const again = statSync(lock);
            if (again.ino === seen.ino && again.mtimeMs === seen.mtimeMs) { unlinkSync(lock); continue; }
          }
        } catch { /* it was just released */ }
        if (Date.now() > deadline) throw new Error("Another save is in progress. Try again in a moment.");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
    try {
      return fn();
    } finally {
      // Remove the lock only if it is still ours (it may have been reclaimed after a long pause).
      try { if (readFileSync(lock, "utf8") === token) unlinkSync(lock); } catch { /* already gone */ }
    }
  }

  private updateLocked(set: unknown, unset: unknown, replaceUnreadable: boolean): CredentialName[] {
    const setEntries = Object.entries(set && typeof set === "object" ? set as Record<string, unknown> : {});
    const unsetNames = Array.isArray(unset) ? unset : [];
    for (const [name, value] of setEntries) {
      if (!isName(name)) throw new Error(`"${name}" is not a setting this server can store.`);
      if (typeof value !== "string" || !value || value.length > MAX_VALUE_LENGTH || hasControlChars(value)) throw new Error(`The value for ${name} is empty, too long or has control characters.`);
    }
    for (const name of unsetNames) if (typeof name !== "string" || !isName(name)) throw new Error("Only known setting names can be removed.");
    let current: Partial<Record<CredentialName, string>> = {};
    let loadedRevision: string;
    let aside: string | undefined;
    let readable = true;
    try {
      ({ values: current, revision: loadedRevision } = this.loadWithRevision());
    } catch {
      readable = false;
      loadedRevision = this.revision();
      // Recovery needs something to restore: an empty or remove-only request would delete the file and let old
      // environment values come back, so it is refused before anything moves.
      if (!replaceUnreadable || setEntries.length === 0) throw new UnreadableStoreError();
      // Keep a copy of the unreadable file, never delete it: it may still be readable under the old admin token.
      // The original stays at its live path until the replacement is renamed over it, so an interruption leaves
      // the store unreadable (fail closed), never missing (which would revive an older environment value).
      aside = `${this.file}.unreadable-${new Date().toISOString().replace(/[:.]/g, "-")}`;
      copyFileSync(this.file, aside);
      chmodSync(aside, 0o600);
    }
    // A recovery confirmation was given for an unreadable store. If another admin has restored it since, this is not
    // that situation any more: refuse rather than overwrite what they just saved.
    if (replaceUnreadable && readable) throw new Error("Another save is in progress (the credentials were restored by someone else). Reload and try again.");
    const next: Partial<Record<CredentialName, string>> = { ...current };
    for (const name of unsetNames as CredentialName[]) delete next[name];
    for (const [name, value] of setEntries) next[name as CredentialName] = value as string;
    this.commit(this.stage(next), loadedRevision);
    return Object.keys(next).filter(isName);
  }

  /**
   * Writes the new store to a temp file of its own first (exclusive, so two processes never share one), then
   * `commit` checks the revision and renames, keeping the window between the check and the rename tiny.
   * ponytail: that window cannot be zero without an OS file lock, which plain Node does not offer.
   */
  private stage(values: Partial<Record<CredentialName, string>>): string | undefined {
    if (Object.keys(values).length === 0) return undefined; // an empty store means no file
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    const data = Buffer.concat([cipher.update(JSON.stringify(values), "utf8"), cipher.final()]);
    const envelope: Envelope = { v: FORMAT, nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
    const temp = `${this.file}.${process.pid}-${randomBytes(6).toString("hex")}.tmp`;
    try {
      const fd = openSync(temp, "wx", 0o600);
      try { writeFileSync(fd, JSON.stringify(envelope)); fsyncSync(fd); } finally { closeSync(fd); } // writeFileSync writes every byte or throws // on disk before it can replace the store
      chmodSync(temp, 0o600);
    } catch (error) {
      try { unlinkSync(temp); } catch { /* already gone */ }
      throw error;
    }
    return temp;
  }

  /** Flush the folder entry too, so an acknowledged save survives a power cut (best effort: not every platform allows it). */
  private syncFolder(): void {
    try {
      const fd = openSync(dirname(this.file), "r");
      try { fsyncSync(fd); } finally { closeSync(fd); }
    } catch { /* unsupported here */ }
  }

  private commit(staged: string | undefined, loadedRevision: string): void {
    try {
      // Commit only if nothing changed since the load: a writer that paused past the lock's expiry cannot overwrite a later save.
      if (this.revision() !== loadedRevision) throw new Error("Another save is in progress (the saved credentials changed while saving). Try again in a moment.");
      if (staged === undefined) {
        try { unlinkSync(this.file); } catch (err) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err; }
        this.syncFolder();
        return;
      }
      renameSync(staged, this.file); // a failed write never leaves a half-written file
      this.syncFolder();
    } catch (error) {
      if (staged) { try { unlinkSync(staged); } catch { /* already gone */ } }
      throw error;
    }
  }

}
