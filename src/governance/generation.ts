import { createHash } from "node:crypto";
import { renameSync, unlinkSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const generationFile = ".aegis-generation.json";
export const stagedGenerationFile = ".aegis-v25-staged";
const switching = ".aegis-v25-switching";
export const sdkGeneration = "1.12.0";
export const generationLock = "2dfff3a583b2793c17d272e7422564d37d3c476d358baa8d0eab8cd0e7b3a665";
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
    "879ada60985ea1ed1822fcf5fc37baaddf010ef30d81c09ee46e5ce5643b564d");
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

function identity(file: string, directory = false) {
  const info = lstatSync(file, { bigint: true });
  requireMatch(directory ? info.isDirectory() : info.isFile() && info.nlink === 1n);
  return [String(info.dev), String(info.ino), String(info.birthtimeNs)];
}

function binding(root: string) {
  return { sdk: sdkGeneration, lock: generationLock, root: realpathSync.native(root),
    directory: identity(root, true), files: databases.map(name => identity(path.join(root, name))) };
}

// Only called under the installation lock, after both files have been installed.
export function recordGeneration(root: string) {
  writeFileSync(path.join(root, generationFile), JSON.stringify(binding(root)), { flag: "wx", flush: true });
}

export function stageImport(root: string) {
  writeFileSync(path.join(root, stagedGenerationFile), JSON.stringify(binding(root)), { flag: "wx", flush: true });
}

// A crash during the first live SDK open leaves a quarantined pair, never a reusable generation.
export function beginImport(root: string) {
  renameSync(path.join(root, stagedGenerationFile), path.join(root, switching));
  return () => {
    recordGeneration(root);
    unlinkSync(path.join(root, switching));
  };
}

export function checkGeneration(root: string): "empty" | "current" | "staged" {
  checkProgram();
  const present = (name: string) => lstatSync(path.join(root, name), { throwIfNoEntry: false });
  requireMatch(!present(".paired-restore-pending") && !present("paired-backup-manifest.json"));
  requireMatch(!present(switching) && !(present(stagedGenerationFile) && present(generationFile)));
  const file = present(stagedGenerationFile) ? stagedGenerationFile : generationFile;
  const marker = present(file);
  for (const name of databases) {
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      const sidecar = present(name + suffix);
      if (sidecar && !sidecar.isFile()) throw new Error("Unexpected non-regular database file.");
      requireMatch(!sidecar || (marker && sidecar.nlink === 1));
    }
  }
  if (!marker) {
    requireMatch(databases.every(name => !present(name)));
    return "empty";
  }
  requireMatch(marker.isFile() && marker.size < 8192 && databases.every(name => present(name)));
  requireMatch(readFileSync(path.join(root, file), "utf8") === JSON.stringify(binding(root)));
  checkSchema(path.join(root, databases[0]!));
  return file === stagedGenerationFile ? "staged" : "current";
}

export function checkSchema(file: string, expected: 25 | 26 = 26) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { requireMatch(db.prepare("PRAGMA user_version").get()?.user_version === expected); }
  finally { db.close(); }
}
