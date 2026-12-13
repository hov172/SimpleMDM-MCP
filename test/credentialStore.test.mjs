import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { CredentialStore, CREDENTIALS_FILE_NAME } = await import("../dist/credentialStore.js");
const { isPrivateFileName } = await import("../dist/reportFiles.js");

const ADMIN = "a".repeat(40);
const KEY = "K".repeat(40); // synthetic
const fresh = () => join(mkdtempSync(join(tmpdir(), "creds-")), CREDENTIALS_FILE_NAME);

test("saved values round-trip, the file is private, and no value appears in it in the clear", () => {
  const file = fresh();
  const store = new CredentialStore(file, ADMIN);
  assert.deepEqual(store.update({ SIMPLEMDM_API_KEY: KEY }, []), ["SIMPLEMDM_API_KEY"]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const raw = readFileSync(file, "utf8");
  assert.ok(!raw.includes(KEY), "encrypted at rest");
  assert.equal(new CredentialStore(file, ADMIN).load().SIMPLEMDM_API_KEY, KEY);
  assert.deepEqual(new CredentialStore(file, ADMIN).names(), ["SIMPLEMDM_API_KEY"]);
});

test("another admin token cannot read the file, and a damaged file is reported, not trusted", () => {
  const file = fresh();
  new CredentialStore(file, ADMIN).update({ SIMPLEMDM_API_KEY: KEY }, []);
  assert.throws(() => new CredentialStore(file, "b".repeat(40)).load());
  assert.deepEqual(new CredentialStore(file, "b".repeat(40)).names(), []);
  assert.throws(() => new CredentialStore(file, "b".repeat(40)).update({ SIMPLEMDM_API_KEY: "t" }, []), /cannot be read/);
});

test("only known names and sane values are accepted, and nothing is written when one is refused", () => {
  const file = fresh();
  const store = new CredentialStore(file, ADMIN);
  assert.throws(() => store.update({ PATH: "/bin" }, []), /not a setting/);
  assert.throws(() => store.update({ SIMPLEMDM_API_KEY: "" }, []), /empty|control/);
  assert.throws(() => store.update({ SIMPLEMDM_API_KEY: "a\nb" }, []), /control/);
  assert.throws(() => store.update({ SIMPLEMDM_API_KEY: "x".repeat(5000) }, []), /too long/);
  assert.throws(() => store.update({}, ["PATH"]), /known setting names/);
  assert.equal(existsSync(file), false);
});

test("removing the last value deletes the file, and a save marks a restart as pending", () => {
  const file = fresh();
  const store = new CredentialStore(file, ADMIN);
  assert.equal(store.pendingRestart, false);
  store.update({ SIMPLEMDM_API_KEY: "tok" }, []);
  assert.equal(store.pendingRestart, true);
  assert.deepEqual(store.update({}, ["SIMPLEMDM_API_KEY"]), []);
  assert.equal(existsSync(file), false);
});

test("the report tools never list, read or archive the credentials file", () => {
  assert.equal(isPrivateFileName(CREDENTIALS_FILE_NAME), true);
  assert.equal(isPrivateFileName(`${CREDENTIALS_FILE_NAME}.tmp`), true);
});
