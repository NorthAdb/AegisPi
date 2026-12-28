import { createHash } from "node:crypto";
import { readdirSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { checkSchema } from "./db.ts";

export const generationFile = ".aegis-generation.json";
export const sdkGeneration = "1.12.0";
export const generationLock = "24206c117618f860aea8a3e881dff8d1ccbdd6ef2763703853c0464390b8d9ca";
const program = path.resolve(import.meta.dirname, "../..");
const databases = ["aegis-gov.sqlite", "pi-durable.sqlite"];

function requireMatch(condition: unknown): asserts condition {
  if (!condition) throw new Error("Database generation mismatch or incomplete pair. Use a verified paired backup in a separate directory.");
}

export function checkProgram() {
  const bytes = (name: string) => readFileSync(path.join(program, name));
  const lockBytes = bytes("package-lock.json");
  requireMatch(createHash("sha256").update(lockBytes).digest("hex") === generationLock);
  const manifestBytes = bytes("package.json");
  requireMatch(createHash("sha256").update(manifestBytes).digest("hex") ===
    "fc20ead8bcbfa8a13db0d5952e2b5f606a57c4c0e220c996290b01fd7ee2db0f");
  const manifest = JSON.parse(manifestBytes.toString());
  const lock = JSON.parse(lockBytes.toString());
  for (const name of ["chord", "pi-ai", "pi-codemode", "pi-durable", "pi-mcp", "pi-telemetry", "pi-schema"]) {
    const pkg = "@earendil-works/" + name;
    const module = "node_modules/" + pkg;
    const installed = JSON.parse(bytes(module + "/package.json").toString());
    requireMatch(manifest.dependencies[pkg] === (name === "pi-schema" ? undefined : sdkGeneration));
    requireMatch(lock.packages[module].version === sdkGeneration &&
      installed.name === pkg && installed.version === sdkGeneration &&
      realpathSync.native(path.join(program, module)) === path.join(program, module));
  }
}

// A checkout is the executable distribution. Ignore checkout line endings, never source changes.
export function buildIdentity() {
  const hash = createHash("sha256").update("AegisPi/v5/fresh/5000\0");
  function include(relative: string) {
    const file = path.join(program, relative);
    const info = lstatSync(file);
    if (info.isDirectory()) {
      for (const name of readdirSync(file).sort()) include(relative + "/" + name);
    } else {
      requireMatch(info.isFile());
      const digest = createHash("sha256").update(readFileSync(file, "utf8").replaceAll("\r\n", "\n")).digest();
      hash.update(relative).update("\0").update(digest);
    }
  }
  for (const name of ["src", "web/src", "web/package.json", "web/package-lock.json", "package.json", "package-lock.json"]) include(name);
  return hash.digest("hex");
}

function identity(file: string, directory = false) {
  const info = lstatSync(file, { bigint: true });
  requireMatch(directory ? info.isDirectory() : info.isFile() && info.nlink === 1n);
  return [String(info.dev), String(info.ino), String(info.birthtimeNs)];
}

function binding(root: string) {
  return { build: buildIdentity(), sdk: sdkGeneration, lock: generationLock, root: realpathSync.native(root),
    directory: identity(root, true), files: databases.map(name => identity(path.join(root, name))) };
}

// Only called under the installation lock, after both files have been installed.
export function recordGeneration(root: string) {
  writeFileSync(path.join(root, generationFile), JSON.stringify(binding(root)), { flag: "wx", flush: true });
}

export function checkGeneration(root: string): "empty" | "current" {
  checkProgram();
  const dir = lstatSync(root, { throwIfNoEntry: false });
  if (!dir) return "empty";
  requireMatch(dir.isDirectory());
  const names = readdirSync(root);
  if (names.length === 0) return "empty";
  const present = (name: string) => lstatSync(path.join(root, name), { throwIfNoEntry: false });
  for (const name of [".paired-restore-pending", "paired-backup-manifest.json", ".aegis-v25-staged", ".aegis-v25-switching"]) {
    requireMatch(!present(name));
  }
  const marker = present(generationFile);
  requireMatch(marker?.isFile() && marker.nlink === 1 && marker.size < 8192);
  for (const name of databases) {
    requireMatch(present(name)?.isFile());
    requireMatch(!present(name + "-journal"));
    for (const suffix of ["-wal", "-shm"]) {
      const sidecar = present(name + suffix);
      requireMatch(!sidecar || (sidecar.isFile() && sidecar.nlink === 1));
    }
  }
  requireMatch(readFileSync(path.join(root, generationFile), "utf8") === JSON.stringify(binding(root)));
  checkSchema(path.join(root, databases[0]!));
  return "current";
}
