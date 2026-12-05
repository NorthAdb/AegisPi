import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openOperatorCredentials } from "../../src/governance/operator-credentials.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegis-vault-test-"));
const prior = { key: process.env.AEGISPI_MASTER_KEY, xdg: process.env.XDG_CONFIG_HOME };
const windows = process.platform === "win32";
const syntheticKey = Buffer.alloc(32, 0x71).toString("hex");
const secret = "synthetic-operator-secret-for-credential-test";
const directory = path.join(root, "operator-credentials");
const config = path.join(root, "config");
const masterFile = path.join(config, "aegis-pi", "master.key");
try {
  process.env.XDG_CONFIG_HOME = config;
  process.env.AEGISPI_MASTER_KEY = syntheticKey;
  const vault = openOperatorCredentials(root);
  assert.equal(vault.available(), true);
  const ref = vault.save(secret);
  const file = path.join(directory, ref + (windows ? ".dpapi" : ".enc"));
  const ciphertext = readFileSync(file);
  assert.equal(ciphertext.includes(Buffer.from(secret)), false);
  assert.equal(openOperatorCredentials(root).resolve(ref), secret);
  if (!windows) {
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    assert.equal(existsSync(masterFile), false);
    process.env.AEGISPI_MASTER_KEY = Buffer.alloc(32, 0x71).toString("base64");
    assert.equal(vault.resolve(ref), secret);
    process.env.AEGISPI_MASTER_KEY = Buffer.alloc(32, 0x72).toString("hex");
    assert.throws(() => vault.resolve(ref));
    process.env.AEGISPI_MASTER_KEY = syntheticKey;
    const tampered = Buffer.from(ciphertext);
    tampered[tampered.length - 1] = tampered.at(-1)! ^ 1;
    writeFileSync(file, tampered);
    assert.throws(() => vault.resolve(ref));
    writeFileSync(file, ciphertext);
  }
  vault.discard(ref);
  assert.equal(existsSync(file), false);
  assert.throws(() => vault.resolve(ref));
  console.log(windows ? "DPAPI CurrentUser round trip PASS" : "AES-256-GCM round trip and authentication PASS");

  if (!windows) {
    delete process.env.AEGISPI_MASTER_KEY;
    const persistedRef = vault.save(secret);
    assert.equal(statSync(masterFile).mode & 0o777, 0o600);
    assert.equal(statSync(path.dirname(masterFile)).mode & 0o777, 0o700);
    assert.equal(openOperatorCredentials(root).resolve(persistedRef), secret);
    chmodSync(masterFile, 0o644);
    assert.equal(vault.available(), false);
    assert.throws(() => vault.resolve(persistedRef), /unsafe_credential_file/);
    assert.throws(() => vault.save(secret), /unsafe_credential_file/);
    vault.discard(persistedRef);

    const envFile = path.join(root, ".env");
    writeFileSync(envFile, "AEGISPI_MASTER_KEY=" + syntheticKey + "\n", { mode: 0o600 });
    const envData = path.join(root, "env-data");
    mkdirSync(envData);
    const child = spawnSync(process.execPath, ["--env-file=" + envFile, "--input-type=module", "-e", [
      'import assert from "node:assert/strict";',
      'import { openOperatorCredentials } from "./src/governance/operator-credentials.ts";',
      'const vault = openOperatorCredentials(process.argv[1]);',
      'const ref = vault.save("synthetic dotenv fixture");',
      'assert.equal(vault.resolve(ref), "synthetic dotenv fixture");',
      'vault.discard(ref);',
    ].join("\n"), envData], { encoding: "utf8", timeout: 20_000 });
    assert.ifError(child.error);
    assert.equal(child.status, 0, "Native dotenv credential injection failed");
    console.log("Private master key permissions and native dotenv injection PASS");
  }
} finally {
  if (prior.key === undefined) delete process.env.AEGISPI_MASTER_KEY;
  else process.env.AEGISPI_MASTER_KEY = prior.key;
  if (prior.xdg === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = prior.xdg;
  rmSync(root, { recursive: true, force: true });
}
