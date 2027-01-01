import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync, type BigIntStats } from "node:fs";
import path from "node:path";
import { sameWorkspaceFile, validateAndResolveWorkspacePath } from "./path-jail.ts";

const MAX_FILE_BYTES = 256 * 1024;
const MAX_DEPTH = 8;
const MAX_ENTRIES = 256;
const MAX_LIST_BYTES = 4 * 1024 * 1024;
const workspaceIdentities = new WeakMap<object, string>();

// Keep handle identity out of tool results, HTTP responses and audit payloads.
export function workspaceFileIdentity(file: object) {
  const id = workspaceIdentities.get(file);
  if (!id) throw new WorkspaceReadError("workspace_file_changed");
  return id;
}

export class WorkspaceReadError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export function validateWorkspaceReadRoot(root: string): string {
  const absolute = path.resolve(root);
  const stats = lstatSync(absolute, { throwIfNoEntry: false, bigint: true });
  const canonical = stats?.isDirectory() && realpathSync.native(absolute);
  const samePath = process.platform === "win32"
    ? typeof canonical === "string" && canonical.toLowerCase() === absolute.toLowerCase()
    : canonical === absolute;
  if (!samePath || stats?.isSymbolicLink()) {
    throw new WorkspaceReadError("invalid_workspace_root");
  }
  return absolute;
}

function checkOpenFile(root: string, relPath: string, opened: BigIntStats): void {
  // Recheck every parent and compare the still-jailed name to the open handle before accepting bytes.
  const resolved = validateAndResolveWorkspacePath(validateWorkspaceReadRoot(root), relPath);
  if (!resolved.ok) throw new WorkspaceReadError(resolved.code);
  const named = lstatSync(resolved.absolutePath, { throwIfNoEntry: false, bigint: true });
  if (!named?.isFile() || named.nlink !== 1n || !sameWorkspaceFile(named, opened) ||
      path.relative(resolved.absolutePath, realpathSync.native(resolved.absolutePath)) !== "") {
    throw new WorkspaceReadError("workspace_file_changed");
  }
}

function readRegularFile(root: string, relPath: string, maxBytes: number, prefixOnly = false) {
  const resolved = validateAndResolveWorkspacePath(root, relPath);
  if (!resolved.ok) throw new WorkspaceReadError(resolved.code);
  let before: BigIntStats | undefined;
  try {
    before = lstatSync(resolved.absolutePath, { throwIfNoEntry: false, bigint: true });
  } catch (error) {
    // Windows can deny traversal of a newly substituted junction before open.
    // Recheck only to classify the denial. Never retry the read.
    const checked = validateAndResolveWorkspacePath(root, relPath);
    if (!checked.ok) throw new WorkspaceReadError(checked.code);
    throw error;
  }
  if (!before?.isFile()) throw new WorkspaceReadError("workspace_file_missing");
  if (!prefixOnly && before.size > BigInt(maxBytes)) throw new WorkspaceReadError("workspace_file_too_large");
  const flags = process.platform === "win32" ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const fd = openSync(resolved.absolutePath, flags);
  try {
    const actual = fstatSync(fd, { bigint: true });
    if (!actual.isFile() || actual.nlink !== 1n || !sameWorkspaceFile(actual, before) || actual.size !== before.size) {
      throw new WorkspaceReadError("workspace_file_changed");
    }
    checkOpenFile(root, resolved.normalizedRelPath, actual);
    const expected = Number(actual.size < BigInt(maxBytes) ? actual.size : BigInt(maxBytes));
    const buffer = Buffer.alloc(expected + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (!count) break;
      length += count;
    }
    const after = fstatSync(fd, { bigint: true });
    const truncated = actual.size > BigInt(maxBytes);
    if (length !== expected + Number(truncated) || after.size !== actual.size ||
        after.mtimeNs !== actual.mtimeNs || after.ctimeNs !== actual.ctimeNs || !sameWorkspaceFile(after, actual)) {
      throw new WorkspaceReadError("workspace_file_changed");
    }
    checkOpenFile(root, resolved.normalizedRelPath, after);
    const bytes = buffer.subarray(0, expected);
    const result = {
      relPath: resolved.normalizedRelPath, bytes, sizeBytes: Number(actual.size),
      contentDigest: createHash("sha256").update(bytes).digest("hex"),
    };
    workspaceIdentities.set(result, [actual.dev, actual.ino, actual.birthtimeNs].join(":"));
    return result;
  } finally {
    closeSync(fd);
  }
}

export function readReviewBytes(root:string, path:string, limit:number) {
  if (!Number.isSafeInteger(limit) || limit<1 || limit>1024*1024) throw new WorkspaceReadError("workspace_read_limit");
  return readRegularFile(validateWorkspaceReadRoot(root),path,limit);
}

export function readOperatorWorkspaceFile(root: string, relPath: string, purpose: "preview" | "download") {
  try {
    return readRegularFile(validateWorkspaceReadRoot(root), relPath,
      purpose === "preview" ? 128 * 1024 : 16 * 1024 * 1024, purpose === "preview");
  } catch (error) {
    if (error instanceof WorkspaceReadError) throw error;
    throw new WorkspaceReadError("workspace_read_failed");
  }
}

export function statOperatorWorkspaceFile(root: string, relPath: string) {
  const resolved = validateAndResolveWorkspacePath(validateWorkspaceReadRoot(root), relPath);
  if (!resolved.ok) throw new WorkspaceReadError(resolved.code);
  const info = lstatSync(resolved.absolutePath, { throwIfNoEntry: false, bigint: true });
  if (!info?.isFile() || info.nlink !== 1n || info.isSymbolicLink()) throw new WorkspaceReadError("workspace_file_missing");
  return { relPath: resolved.normalizedRelPath, sizeBytes: Number(info.size), mtimeMs: Number(info.mtimeNs) / 1e6, ctimeMs: Number(info.ctimeNs) / 1e6 };
}

export function isWorkspaceReadablePath(root: string, relativePath: string, protectedDataDir?: string): boolean {
  if (relativePath.split(/[/\\]/).some((segment) => /^\.env|^\.aegispi-upload-/i.test(segment))) return false;
  if (!protectedDataDir) return true;
  const relative = path.relative(protectedDataDir, path.resolve(root, relativePath));
  return relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative);
}

export function readWorkspaceFile(root: string, relPath: string) {
  try {
    const result = readRegularFile(validateWorkspaceReadRoot(root), relPath, MAX_FILE_BYTES);
    const { bytes, ...metadata } = result;
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new WorkspaceReadError("workspace_file_invalid_utf8");
    }
    const file = { ...metadata, content };
    workspaceIdentities.set(file, workspaceFileIdentity(result));
    return file;
  } catch (error) {
    if (error instanceof WorkspaceReadError) throw error;
    throw new WorkspaceReadError("workspace_read_failed");
  }
}

type PathListing = { directory?: string; mayRead?: (relativePath: string) => boolean; mayWalk?: (relativePath: string) => boolean };

export function listWorkspaceFilePaths(root: string, options: PathListing = {}): string[] {
  return enumeratePaths(root, options, MAX_ENTRIES);
}

// Explicit local review only. Model-facing readers retain their original limits.
export function listReviewPaths(root:string,options:PathListing) {
  return enumeratePaths(root,options,4096);
}

// Host index maintenance only. No recursion, file content or model exposure.
// Abort before returning a partial set: reconciliation treats absence as deletion.
export function listWikiTopicPaths(root: string, mayRead: (path: string) => boolean): string[] {
  return enumeratePaths(root, { directory: "wiki/topics", mayWalk: () => false, mayRead }, 2048);
}

function enumeratePaths(root: string, options: PathListing, limit: number): string[] {
  try {
    const base = validateWorkspaceReadRoot(root);
    const directory = options.directory ?? "";
    const selected = directory ? validateAndResolveWorkspacePath(base, directory, "directory") : undefined;
    if (selected?.ok && selected.segments.length > MAX_DEPTH) throw new WorkspaceReadError("workspace_list_too_deep");
    if (selected && !selected.ok) throw new WorkspaceReadError(selected.code);
    const prefix = selected?.normalizedRelPath ?? "";
    const paths: string[] = [];
    let entries = 0;
    function walk(relDir: string, depth: number): void {
      if (depth > MAX_DEPTH) throw new WorkspaceReadError("workspace_list_too_deep");
      const current = relDir ? validateAndResolveWorkspacePath(validateWorkspaceReadRoot(base), relDir, "directory") : undefined;
      if (current && !current.ok) throw new WorkspaceReadError(current.code);
      const dir = opendirSync(current?.absolutePath ?? validateWorkspaceReadRoot(base));
      try {
        for (let item; (item = dir.readSync()) !== null;) {
          if (++entries > limit) throw new WorkspaceReadError("workspace_list_too_many_entries");
          const relPath = relDir ? relDir + "/" + item.name : item.name;
          if (item.isDirectory()) {
            if (options.mayWalk && !options.mayWalk(relPath)) continue;
            const child = validateAndResolveWorkspacePath(base, relPath, "directory");
            if (!child.ok) throw new WorkspaceReadError(child.code);
            walk(relPath, depth + 1);
          } else if (!options.mayRead || options.mayRead(relPath)) {
            paths.push(relPath);
          }
        }
      } finally {
        dir.closeSync();
      }
    }
    walk(prefix, selected?.segments.length ?? 0);
    return paths.sort((a, b) => a.localeCompare(b));
  } catch (error) {
    if (error instanceof WorkspaceReadError) throw error;
    throw new WorkspaceReadError("workspace_list_failed");
  }
}

export function listWorkspaceFiles(
  root: string,
  options: { directory?: string; mayRead?: (relativePath: string) => boolean; mayWalk?: (relativePath: string) => boolean; skipUnavailable?: boolean } = {},
): Array<{ relPath: string; sizeBytes: number; contentDigest: string }> {
  try {
    const base = validateWorkspaceReadRoot(root);
    const directory = options.directory ?? "";
    const selected = directory ? validateAndResolveWorkspacePath(base, directory, "directory") : undefined;
    if (selected?.ok && selected.segments.length > MAX_DEPTH) throw new WorkspaceReadError("workspace_list_too_deep");
    if (selected && !selected.ok) throw new WorkspaceReadError(selected.code);
    const prefix = selected?.normalizedRelPath ?? "";
    const files: Array<{ relPath: string; sizeBytes: number; contentDigest: string }> = [];
    let entries = 0;
    let remaining = MAX_LIST_BYTES;
    function walk(relDir: string, depth: number): void {
      if (depth > MAX_DEPTH) throw new WorkspaceReadError("workspace_list_too_deep");
      const selected = relDir ? validateAndResolveWorkspacePath(validateWorkspaceReadRoot(base), relDir, "directory") : undefined;
      if (selected && !selected.ok) throw new WorkspaceReadError(selected.code);
      const dir = opendirSync(selected?.absolutePath ?? validateWorkspaceReadRoot(base));
      try {
        for (let item; (item = dir.readSync()) !== null;) {
          if (++entries > MAX_ENTRIES) throw new WorkspaceReadError("workspace_list_too_many_entries");
          const relPath = relDir ? relDir + "/" + item.name : item.name;
          if (item.isDirectory()) {
            if (options.mayWalk && !options.mayWalk(relPath)) continue;
            const child = validateAndResolveWorkspacePath(base, relPath, "directory");
            if (!child.ok) throw new WorkspaceReadError(child.code);
            walk(relPath, depth + 1);
          } else if (!options.mayRead || options.mayRead(relPath)) {
            try {
              const { bytes, ...metadata } = readRegularFile(base, relPath, Math.min(MAX_FILE_BYTES, remaining));
              remaining -= bytes.length;
              files.push(metadata);
            } catch (error) {
              if (!options.skipUnavailable) throw error;
            }
          }
        }
      } finally {
        dir.closeSync();
      }
    }
    walk(prefix, selected?.segments.length ?? 0);
    return files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  } catch (error) {
    if (error instanceof WorkspaceReadError) throw error;
    throw new WorkspaceReadError("workspace_list_failed");
  }
}

// Short-lived, bounded pool. Only this module restores handle identity from
// its own readers. No policy decisions, database or host secrets in workers.
type FileRead = { file: ReturnType<typeof readWorkspaceFile>; identity: string };
export function workspaceReaders(root: string, count: number) {
  const workers: Worker[] = [];
  let failed = false;
  function run(worker: Worker, paths: string[]) {
    return new Promise<(FileRead | null)[]>((resolve, reject) => {
      function cleanup() {
        worker.off("message", done);
        worker.off("error", fail);
        worker.off("exit", fail);
      }
      function fail() { cleanup(); reject(new WorkspaceReadError("workspace_read_failed")); }
      function done(rows: (FileRead | null)[]) { cleanup(); resolve(rows); }
      worker.once("message", done).once("exit", fail).once("error", fail);
      worker.postMessage(paths);
    });
  }
  return {
    async read(paths: string[]) {
      if (failed) throw new WorkspaceReadError("workspace_read_failed");
      while (workers.length < count) {
        const worker = new Worker(new URL("./read-worker.ts", import.meta.url), {
          workerData: root, env: {}, execArgv: [],
        });
        worker.on("error", () => { failed = true; }).on("exit", () => { failed = true; });
        workers.push(worker);
      }
      const groups = await Promise.all(workers.map((worker, i) =>
        run(worker, paths.filter((_, j) => j % count === i))));
      return paths.map((name, i) => {
        const row = groups[i % count]![Math.floor(i / count)];
        if (!row || row.file.relPath !== name) return null;
        workspaceIdentities.set(row.file, row.identity);
        return row.file;
      });
    },
    async close() { await Promise.all(workers.map(worker => worker.terminate())); },
  };
}
