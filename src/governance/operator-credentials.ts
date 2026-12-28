import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export function runWindowsPowerShell(script: string, input: Buffer, maxBuffer = 32_768): Buffer {
  if (process.platform !== "win32") throw new Error("windows_protection_unavailable");
  const root = process.env["SystemRoot"] ?? "C:\\Windows";
  // Avoid automatic module discovery consuming the helper's 25 s deadline.
  const utility = 'Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1" -ErrorAction Stop\n';
  const result = spawnSync(
    path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(utility + script, "utf16le").toString("base64")],
    { input, windowsHide: true, timeout: 25_000, maxBuffer, env: { SystemRoot: root } },
  );
  if (result.status !== 0 || !result.stdout.length) throw new Error("windows_helper_failed");
  return result.stdout;
}

function protect(input: Buffer, operation: "Protect" | "Unprotect"): Buffer {
  return runWindowsPowerShell(`
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $inputBytes = New-Object IO.MemoryStream
    [Console]::OpenStandardInput().CopyTo($inputBytes)
    $result = [Security.Cryptography.ProtectedData]::${operation}(
      $inputBytes.ToArray(), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::OpenStandardOutput().Write($result, 0, $result.Length)
  `, input);
}

export interface CredentialVaultBackend {
  save(secret: string): string;
  resolve(ref: string): string;
  discard(ref: string): void;
  available(): boolean;
}

function requirePrivateDirectory(directory: string) {
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || (stat.mode & 0o7777) !== 0o700 || stat.uid !== process.getuid?.()) {
    throw new Error("unsafe_credential_directory");
  }
}

function readPrivateFile(file: string, expectedSize?: number): Buffer {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o7777) !== 0o600 || stat.uid !== process.getuid?.() ||
        (expectedSize !== undefined && stat.size !== expectedSize)) {
      throw new Error("unsafe_credential_file");
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

function loadMasterKey(create: boolean): Buffer {
  const value = process.env["AEGISPI_MASTER_KEY"];
  if (value !== undefined) {
    if (/^[a-fA-F0-9]{64}$/.test(value)) return Buffer.from(value, "hex");
    if (/^[A-Za-z0-9+/]{43}=?$/.test(value)) {
      const decoded = Buffer.from(value, "base64");
      if (decoded.toString("base64").replace(/=$/, "") === value.replace(/=$/, "")) return decoded;
      decoded.fill(0);
    }
    throw new Error("invalid_master_key");
  }

  const directory = path.join(process.env["XDG_CONFIG_HOME"] || path.join(homedir(), ".config"), "aegis-pi");
  const file = path.join(directory, "master.key");
  try {
    requirePrivateDirectory(directory);
    return readPrivateFile(file, 32);
  } catch (error) {
    if (!create || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  requirePrivateDirectory(directory);
  const key = randomBytes(32);
  const temporary = path.join(directory, `.master-${randomUUID()}.tmp`);
  try {
    atomicOperatorWrite(temporary, key);
    // Publish once. Concurrent first writers must all use the winning key.
    try { linkSync(temporary, file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return readPrivateFile(file, 32);
  } finally {
    key.fill(0);
    rmSync(temporary, { force: true });
  }
}

function encrypt(plaintext: Buffer, ref: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(ref));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decrypt(ciphertext: Buffer, ref: string, key: Buffer): string {
  if (ciphertext.length < 28) throw new Error("invalid_credential_ciphertext");
  const decipher = createDecipheriv("aes-256-gcm", key, ciphertext.subarray(0, 12));
  decipher.setAAD(Buffer.from(ref));
  decipher.setAuthTag(ciphertext.subarray(12, 28));
  const plaintext = decipher.update(ciphertext.subarray(28));
  try {
    decipher.final();
    return plaintext.toString("utf8");
  } finally {
    plaintext.fill(0);
  }
}

export function openOperatorCredentials(dataDir: string): CredentialVaultBackend {
  const directory = path.join(dataDir, "operator-credentials");
  const windows = process.platform === "win32";
  function file(ref: string) {
    if (!/^[a-f0-9-]{36}$/.test(ref)) throw new Error("invalid_credential_reference");
    return path.join(directory, `${ref}.${windows ? "dpapi" : "enc"}`);
  }
  return {
    available() {
      if (windows) return true;
      try {
        loadMasterKey(false).fill(0);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ENOENT";
      }
    },
    save(secret: string) {
      const ref = randomUUID();
      const plaintext = Buffer.from(secret, "utf8");
      let key: Buffer | undefined;
      try {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        if (!windows) {
          requirePrivateDirectory(directory);
          key = loadMasterKey(true);
        }
        atomicOperatorWrite(file(ref), key ? encrypt(plaintext, ref, key) : protect(plaintext, "Protect"));
      } finally {
        plaintext.fill(0);
        key?.fill(0);
      }
      return ref;
    },
    resolve(ref: string) {
      if (!windows) {
        requirePrivateDirectory(directory);
        const ciphertext = readPrivateFile(file(ref));
        const key = loadMasterKey(false);
        try {
          return decrypt(ciphertext, ref, key);
        } finally {
          key.fill(0);
        }
      }
      const plaintext = protect(readFileSync(file(ref)), "Unprotect");
      try {
        return plaintext.toString("utf8");
      } finally {
        plaintext.fill(0);
      }
    },
    discard(ref: string) {
      const credentialPath = file(ref);
      if (!windows) {
        try { requirePrivateDirectory(directory); } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
          throw error;
        }
      }
      rmSync(credentialPath, { force: true });
    },
  };
}

export function atomicOperatorWrite(file: string, value: string | Buffer) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, value, { flag: "wx", mode: 0o600, flush: true });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}
