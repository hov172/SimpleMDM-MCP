import { join } from "node:path";
import { CREDENTIALS_FILE_NAME, CredentialStore, credentialsPresent, fileRevision } from "./credentialStore.js";
import { reportsRoot } from "./reportFiles.js";

/**
 * Imported first by index.ts, so it runs before the SimpleMDM client reads their environment.
 * Values saved from the admin page (see credentialStore.ts) replace the environment ones. Without
 * MCP_ADMIN_TOKEN there is nothing to decrypt with, and the file is left alone.
 */
export const credentialsFile = (): string => process.env.MCP_CREDENTIALS_FILE ?? join(reportsRoot(), CREDENTIALS_FILE_NAME);

/**
 * True when a saved file exists but cannot be read. Then NO SimpleMDM key is used, not even the environment one:
 * silently falling back would bring back an old key that was meant to be replaced. The server still starts so an
 * admin can replace the key from the admin page.
 */
export let credentialsUnreadable = false;
/** Fingerprint of the saved file exactly as applied here (undefined when the store is off). */
export let appliedRevision: string | undefined;

/**
 * Saved credentials are an explicit opt-in (MCP_CREDENTIAL_STORE=1) and belong to the HTTP server only. That keeps one
 * credential source per deployment: on Fly the secrets are the source and no store exists, and a stdio client that shares
 * the reports folder keeps its own key.
 */
export const credentialStoreEnabled = (): boolean => process.env.MCP_CREDENTIAL_STORE === "1" && process.env.MCP_TRANSPORT === "http";

const adminToken = process.env.MCP_ADMIN_TOKEN;
if (!credentialStoreEnabled()) {
  // nothing to load
} else if (!adminToken || adminToken.length < 32) {
  // A saved file with no admin token to read it must not silently bring back an older environment value.
  if (credentialsPresent(credentialsFile())) failClosed("MCP_ADMIN_TOKEN is not set (or is too short) so it cannot be decrypted");
} else {
  try {
    const { values: saved, revision } = new CredentialStore(credentialsFile(), adminToken).loadWithRevision();
    appliedRevision = revision;
    for (const [name, value] of Object.entries(saved)) process.env[name] = value;
    const names = Object.keys(saved);
    if (names.length) console.error(`[admin] using ${names.length} credential(s) saved from the admin page: ${names.join(", ")}`);
  } catch {
    failClosed("it cannot be decrypted (saved under another admin token, or damaged)");
  }
}

function failClosed(why: string): void {
  credentialsUnreadable = true;
  appliedRevision = fileRevision(credentialsFile());
  process.env.MCP_CREDENTIALS_LOCKED = "1"; // report code must not fall back to a key in .env either
  delete process.env.SIMPLEMDM_API_KEY;
  console.error(`[admin] ${credentialsFile()} exists but ${why}. SimpleMDM is OFF until an admin replaces the credentials from the admin page; the old file is kept aside when they are.`);
}
