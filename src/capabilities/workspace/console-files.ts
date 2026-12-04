import { createHash, randomUUID } from "node:crypto";
import { type BigIntStats, closeSync, fsyncSync, fstatSync, linkSync, lstatSync, openSync, opendirSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { sameWorkspaceFile, validateAndResolveWorkspacePath } from "./path-jail.ts";
import { validateWorkspaceReadRoot, WorkspaceReadError } from "./reader.ts";

export const MAX_WORKSPACE_UPLOAD_BYTES = 4 * 1024 * 1024;
const textUploadExtension = /\.(?:txt|md|csv|ts|tsx|js|jsx|py|json|yml|yaml|xml|html|css|log|sql|ini|toml)$/i;
const controlCharacters = /[\x00-\x08\x0b\x0c\x0e-\x1f]/;

export function isWorkspaceConsolePath(relativePath: string) {
  return relativePath.length <= 512 && !relativePath.split(/[\\/]/).some((name) => name.startsWith("."));
}

export function decodeWorkspaceText(bytes: Buffer, truncated = false) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: truncated });
    return controlCharacters.test(text) ? null : text;
  } catch { return null; }
}

export class WorkspaceFileConflict extends Error {
  constructor(readonlyConfirmation: string) {
    super("workspace_file_exists");
    this.confirmation = readonlyConfirmation;
  }
  readonly confirmation: string;
}

export async function uploadOperatorWorkspaceFile(
  root: string, relPath: string, body: ReadableStream<Uint8Array>, confirmation?: string, verifyAccess?: () => void,
) {
  if (!textUploadExtension.test(relPath)) throw new WorkspaceReadError("workspace_upload_text_required");
  const base = validateWorkspaceReadRoot(root);
  const target = () => {
    const result = validateAndResolveWorkspacePath(validateWorkspaceReadRoot(base), relPath);
    if (!result.ok) throw new WorkspaceReadError(result.code);
    return result;
  };
  const first = target();
  const rootBefore = lstatSync(base, { bigint: true });
  const parent = path.dirname(first.absolutePath);
  const beforeDir = lstatSync(parent, { throwIfNoEntry: false, bigint: true });
  if (!beforeDir?.isDirectory() || beforeDir.isSymbolicLink()) throw new WorkspaceReadError("workspace_upload_parent_missing");
  const identity = (directory: string, previous: typeof rootBefore) => {
    const named = lstatSync(directory, { throwIfNoEntry: false, bigint: true });
    return named?.isDirectory() && !named.isSymbolicLink() && sameWorkspaceFile(named, previous) &&
      path.relative(directory, realpathSync.native(directory)) === "";
  };
  const inspect = () => {
    const resolved = target();
    if (!identity(base, rootBefore) || !identity(parent, beforeDir) || resolved.absolutePath !== first.absolutePath) {
      throw new WorkspaceReadError("workspace_file_changed");
    }
    const existing = lstatSync(resolved.absolutePath, { throwIfNoEntry: false, bigint: true });
    if (!existing) return null;
    if (!existing.isFile() || existing.nlink !== 1n || existing.isSymbolicLink()) throw new WorkspaceReadError("workspace_file_changed");
    return createHash("sha256").update(JSON.stringify([
      resolved.normalizedRelPath, ...[existing.dev, existing.ino, existing.birthtimeNs, existing.size, existing.mtimeNs, existing.ctimeNs].map(String),
    ])).digest("hex");
  };
  const expected = inspect();
  if (expected && expected !== confirmation) throw new WorkspaceFileConflict(expected);
  if (confirmation && !expected) throw new WorkspaceReadError("workspace_file_changed");
  // Stage at the verified root so replacing a child directory during the upload cannot strand a partial file there.
  const temporary = path.join(base, ".aegispi-upload-" + randomUUID() + ".part");
  const reader = body.getReader();
  let fd: number | undefined;
  let opened: BigIntStats | undefined;
  let sizeBytes = 0;
  const digest = createHash("sha256");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const requireText = (bytes?: Uint8Array) => {
    try {
      if (!controlCharacters.test(decoder.decode(bytes, { stream: bytes !== undefined }))) return;
    } catch { /* Invalid UTF-8 is reported as an unsupported file. */ }
    throw new WorkspaceReadError("workspace_upload_text_required");
  };
  try {
    fd = openSync(temporary, "wx", 0o600);
    opened = fstatSync(fd, { bigint: true });
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      sizeBytes += value.length;
      if (sizeBytes > MAX_WORKSPACE_UPLOAD_BYTES) throw new WorkspaceReadError("workspace_upload_size");
      requireText(value);
      digest.update(value);
      let offset = 0;
      while (offset < value.length) offset += writeSync(fd, value, offset, value.length - offset);
    }
    requireText();
    if (!sizeBytes) throw new WorkspaceReadError("workspace_upload_size");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    const named = lstatSync(temporary, { throwIfNoEntry: false, bigint: true });
    if (!named?.isFile() || named.nlink !== 1n || !sameWorkspaceFile(named, opened) ||
        path.relative(temporary, realpathSync.native(temporary)) !== "") throw new WorkspaceReadError("workspace_file_changed");
    verifyAccess?.();
    const current = inspect();
    if (current !== expected) {
      if (current) throw new WorkspaceFileConflict(current);
      throw new WorkspaceReadError("workspace_file_changed");
    }
    if (expected) renameSync(temporary, first.absolutePath);
    else {
      try { linkSync(temporary, first.absolutePath); }
      catch (error) {
        const conflict = (error as NodeJS.ErrnoException).code === "EEXIST" && inspect();
        if (conflict) throw new WorkspaceFileConflict(conflict);
        throw error;
      }
    }
  } finally {
    if (fd !== undefined) closeSync(fd);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
    try {
      const staged = identity(base, rootBefore) && lstatSync(temporary, { throwIfNoEntry: false, bigint: true });
      if (opened && staged && sameWorkspaceFile(staged, opened)) unlinkSync(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return { relPath: first.normalizedRelPath, sizeBytes, overwritten: Boolean(expected), contentDigest: digest.digest("hex") };
}

function within(directory: string, target: string) {
  const relative = path.relative(directory, target);
  return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
}

export function browseWorkspaceDirectories(rawPath: string | undefined, protectedDataDir: string) {
  const profile = homedir();
  const protectedDirs = [path.resolve(protectedDataDir), path.join(profile, "AppData", "Local", "AegisPi")];
  const directory = (input: string) => {
    if (!path.isAbsolute(input) || input.length > 1024 || input.split(/[\\/]/).some((part) => part === ".." || part === ".")) {
      throw new WorkspaceReadError("directory_unavailable");
    }
    const full = path.resolve(input);
    const { root } = path.parse(full);
    if ((process.platform === "win32" && !/^[A-Za-z]:\\$/.test(root)) ||
        protectedDirs.some((excluded) => within(excluded, full))) throw new WorkspaceReadError("directory_unavailable");
    const fromRoot = path.relative(root, full);
    if (fromRoot) {
      const resolved = validateAndResolveWorkspacePath(root, fromRoot, "directory");
      if (!resolved.ok) throw new WorkspaceReadError("directory_unavailable");
    }
    return validateWorkspaceReadRoot(full);
  };
  const entries: Array<{ label: string; path: string }> = [];
  const addDirectory = (candidate: string, label: string) => {
    try { entries.push({ label, path: directory(candidate) }); } catch { /* inaccessible or linked */ }
  };
  if (rawPath === undefined || rawPath === "") {
    const roots = process.platform === "win32" ? Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => letter + ":\\") : ["/"];
    addDirectory(profile, "用户目录");
    for (const name of ["Desktop", "Documents"]) addDirectory(path.join(profile, name), name);
    for (const root of roots) addDirectory(root, root);
    return { path: null, parent: null, entries, truncated: false };
  }
  try {
    const current = directory(rawPath);
    const children = opendirSync(current);
    let scanned = 0;
    let truncated = false;
    try {
      for (let entry; (entry = children.readSync());) {
        if (++scanned > 4096 || entries.length >= 200) { truncated = true; break; }
        if (entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith(".") && entry.name.toUpperCase() !== "$RECYCLE.BIN") {
          addDirectory(path.join(current, entry.name), entry.name);
        }
      }
    } finally { children.closeSync(); }
    entries.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
    const parent = path.dirname(current);
    return { path: current, parent: parent === current ? null : parent, entries, truncated };
  } catch {
    throw new WorkspaceReadError("directory_unavailable");
  }
}
