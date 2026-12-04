import { createHash, randomUUID } from "node:crypto";
import { linkSync, lstatSync, opendirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { validateAndResolveWorkspacePath } from "./path-jail.ts";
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

export function uploadOperatorWorkspaceFile(root: string, relPath: string, bytes: Buffer, confirmation?: string) {
  if (!bytes.length || bytes.length > MAX_WORKSPACE_UPLOAD_BYTES) throw new WorkspaceReadError("workspace_upload_size");
  if (!textUploadExtension.test(relPath) || decodeWorkspaceText(bytes) === null) {
    throw new WorkspaceReadError("workspace_upload_text_required");
  }
  const base = validateWorkspaceReadRoot(root);
  const target = () => {
    const result = validateAndResolveWorkspacePath(validateWorkspaceReadRoot(base), relPath);
    if (!result.ok) throw new WorkspaceReadError(result.code);
    return result;
  };
  const first = target();
  const parent = path.dirname(first.absolutePath);
  const beforeDir = lstatSync(parent, { throwIfNoEntry: false });
  if (!beforeDir?.isDirectory() || beforeDir.isSymbolicLink()) throw new WorkspaceReadError("workspace_upload_parent_missing");
  const inspect = () => {
    const resolved = target();
    const directory = lstatSync(parent, { throwIfNoEntry: false });
    if (!directory?.isDirectory() || directory.dev !== beforeDir.dev || directory.ino !== beforeDir.ino ||
        resolved.absolutePath !== first.absolutePath) throw new WorkspaceReadError("workspace_file_changed");
    const existing = lstatSync(resolved.absolutePath, { throwIfNoEntry: false });
    if (!existing) return null;
    if (!existing.isFile() || existing.nlink !== 1 || existing.isSymbolicLink()) throw new WorkspaceReadError("workspace_file_changed");
    return createHash("sha256").update(JSON.stringify([
      resolved.normalizedRelPath, existing.dev, existing.ino, existing.size, existing.mtimeMs, existing.ctimeMs,
    ])).digest("hex");
  };
  const expected = inspect();
  if (expected && expected !== confirmation) throw new WorkspaceFileConflict(expected);
  if (confirmation && !expected) throw new WorkspaceReadError("workspace_file_changed");
  const temporary = path.join(parent, ".aegispi-upload-" + randomUUID());
  writeFileSync(temporary, bytes, { flag: "wx", flush: true, mode: 0o600 });
  try {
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
    try {
      const directory = lstatSync(parent, { throwIfNoEntry: false });
      if (directory?.dev === beforeDir.dev && directory?.ino === beforeDir.ino && !directory.isSymbolicLink()) unlinkSync(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return { relPath: first.normalizedRelPath, sizeBytes: bytes.length, overwritten: Boolean(expected),
    contentDigest: createHash("sha256").update(bytes).digest("hex") };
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
