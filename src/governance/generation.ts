import { createHash } from "node:crypto";
import { renameSync, unlinkSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const generationFile = ".aegis-generation.json";
const staged = ".aegis-v25-staged";
const switching = ".aegis-v25-switching";
export const sdkGeneration = "1.10.0";
export const generationLock = "f3a4f7e06b22afe1c53c9cfdb31c7574d8f032468106eb60d5c415aeb2a86006";
const program = path.resolve(import.meta.dirname, "../..");
const databases = ["aegis-gov.sqlite", "pi-durable.sqlite"];

function requireMatch(condition: unknown): asserts condition {
  if (!condition) throw new Error("Database generation mismatch or incomplete pair. Use a verified paired backup in a separate directory.");
}

export function checkProgram() {
  const bytes = (name: string) => readFileSync(path.join(program, name));
  requireMatch(createHash("sha256").update(bytes("package-lock.json")).digest("hex") === generationLock);
  const manifest = JSON.parse(bytes("package.json").toString());
  requireMatch(createHash("sha256").update(bytes("package.json")).digest("hex") ===
    "4394d6af11b64747f613aa9a4e88a81e3558a155e83c7b3b13ad857a925b197a");
  const lock = JSON.parse(bytes("package-lock.json").toString());
  for (const name of ["chord", "pi-ai", "pi-codemode", "pi-durable", "pi-mcp", "pi-telemetry"]) {
    const pkg = "@earendil-works/" + name;
    const module = "node_modules/" + pkg;
    const installed = JSON.parse(bytes(module + "/package.json").toString());
    requireMatch(manifest.dependencies[pkg] === sdkGeneration && lock.packages[module].version === sdkGeneration &&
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
  writeFileSync(path.join(root, staged), JSON.stringify(binding(root)), { flag: "wx", flush: true });
}

// A crash during the first live SDK open leaves a quarantined pair, never a reusable generation.
export function beginImport(root: string) {
  renameSync(path.join(root, staged), path.join(root, switching));
  return () => {
    recordGeneration(root);
    unlinkSync(path.join(root, switching));
  };
}

export function checkGeneration(root: string): "empty" | "current" | "staged" {
  checkProgram();
  const present = (name: string) => lstatSync(path.join(root, name), { throwIfNoEntry: false });
  requireMatch(!present(".paired-restore-pending") && !present("paired-backup-manifest.json"));
  requireMatch(!present(switching) && !(present(staged) && present(generationFile)));
  const file = present(staged) ? staged : generationFile;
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
  return file === staged ? "staged" : "current";
}

export function checkSchema(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { requireMatch(db.prepare("PRAGMA user_version").get()?.user_version === 25); }
  finally { db.close(); }
}
