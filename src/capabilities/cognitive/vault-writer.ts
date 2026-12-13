import { formatLocalIsoTimestamp } from "../../governance/local-time.ts";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync,
  unlinkSync, writeFileSync, type BigIntStats } from "node:fs";
import path from "node:path";
import { scanMemoryText } from "../../governance/scanner.ts";
import { pathWithin, sameWorkspaceFile, validateAndResolveWorkspacePath, validateVaultRoot } from "../workspace/path-jail.ts";
import { readOperatorWorkspaceFile } from "../workspace/reader.ts";

type AuditDenial = (code: string, reasons?: readonly string[]) => void;
type WriteResult = { outcome: "WRITTEN"; relPath: string; contentSha256: string } |
  { outcome: "CONFLICT_SAVED"; conflictRelPath: string; diskSha256: string | null };

function jailed(root: string, relative: string, target: "file" | "directory" = "file") {
  const result = validateAndResolveWorkspacePath(root, relative, target);
  if (!result.ok) throw new Error(result.code);
  if (result.absolutePath === root || !pathWithin(root, result.absolutePath)) throw new Error("root_escape");
  return result;
}

function directoryIdentity(directory: string): BigIntStats {
  const info = lstatSync(directory, { bigint: true });
  if (!info.isDirectory() || path.relative(directory, realpathSync.native(directory))) throw new Error("vault_directory_changed");
  return info;
}

function ensureDirectory(root: string, relative: string): void {
  const { segments } = jailed(root, relative, "directory");
  const rootIdentity = directoryIdentity(root);
  for (let depth = 1; depth <= segments.length; depth++) {
    const fragment = segments.slice(0, depth).join("/");
    const target = jailed(root, fragment, "directory").absolutePath;
    if (!sameWorkspaceFile(rootIdentity, directoryIdentity(root))) throw new Error("vault_directory_changed");
    try { mkdirSync(target, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    directoryIdentity(jailed(root, fragment, "directory").absolutePath);
  }
}

// A new file is published exclusively. Unlike a rename onto an absent name,
// link fails if an editor creates the target while the content is being staged.
function publish(root: string, relative: string, content: string, check: () => "create" | "replace" | "cancel"): boolean {
  const target = jailed(root, relative).absolutePath;
  const parent = path.dirname(target);
  const rootBefore = directoryIdentity(root);
  const parentBefore = directoryIdentity(parent);
  const temporaryRel = relative.slice(0, relative.lastIndexOf("/") + 1) + `.aegispi-vault-${randomUUID()}.tmp`;
  const temporary = jailed(root, temporaryRel).absolutePath;
  const unchanged = () => sameWorkspaceFile(rootBefore, directoryIdentity(root)) && sameWorkspaceFile(parentBefore, directoryIdentity(parent));
  if (!unchanged()) throw new Error("vault_directory_changed");
  let staged: BigIntStats | undefined;
  try {
    const fd = openSync(temporary, "wx", 0o600);
    try {
      staged = fstatSync(fd, { bigint: true });
      writeFileSync(fd, content, "utf8");
      fsyncSync(fd);
      staged = fstatSync(fd, { bigint: true });
    } finally { closeSync(fd); }
    const named = lstatSync(jailed(root, temporaryRel).absolutePath, { bigint: true });
    if (!unchanged() || !sameWorkspaceFile(named, staged) || named.nlink !== 1n ||
        named.mtimeNs !== staged.mtimeNs || named.ctimeNs !== staged.ctimeNs) throw new Error("vault_staging_changed");
    const mode = check();
    if (mode === "cancel") return false;
    if (!unchanged()) throw new Error("vault_directory_changed");
    if (mode === "replace") renameSync(temporary, target);
    else linkSync(temporary, target);
    return true;
  } finally {
    if (staged && unchanged()) {
      const named = lstatSync(temporary, { bigint: true, throwIfNoEntry: false });
      if (named && sameWorkspaceFile(staged, named)) unlinkSync(temporary);
    }
  }
}

export function ensureVaultStructure(vaultRoot: string, dataDir: string): void {
  const root = validateVaultRoot(vaultRoot, dataDir);
  for (const directory of ["raw", "wiki", "wiki/topics", "briefings", "_conflicts"]) ensureDirectory(root, directory);
  for (const [relative, content] of [["wiki/index.md", "# Wiki index\n"], ["wiki/log.md", "# Wiki log\n"]] as const) {
    if (lstatSync(jailed(root, relative).absolutePath, { throwIfNoEntry: false })) continue;
    try { publish(root, relative, content, () => "create"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      jailed(root, relative);
    }
  }
}

function digestAt(root: string, relative: string): string | null {
  const { absolutePath } = jailed(root, relative);
  return lstatSync(absolutePath, { throwIfNoEntry: false }) ? readOperatorWorkspaceFile(root, relative, "download").contentDigest : null;
}

export function createVaultWriter(options: { activeRoot: () => string | null | undefined; dataDir: string; auditDenial: AuditDenial; zone?: string }) {
  const deny = (code: string, reasons?: readonly string[]): never => {
    options.auditDenial(code, reasons);
    throw new Error(code);
  };
  const currentRoot = () => validateVaultRoot(options.activeRoot(), options.dataDir);

  return {
    deleteFile(relative: string): never {
      if (/^raw(?:[/\\]|$)/i.test(relative)) return deny("RAW_IMMUTABLE_VIOLATION");
      return deny("VAULT_DELETE_UNSUPPORTED");
    },
    write(input: { relPath: string; content: string; createOnly?: boolean; expectedBaseSha256?: string | null; beforePublish?: () => void }): WriteResult {
      const root = currentRoot();
      const raw = /^raw(?:[/\\]|$)/i.test(input.relPath);
      if (raw && (input.createOnly !== true || input.expectedBaseSha256 !== undefined)) return deny("RAW_IMMUTABLE_VIOLATION");
      const result = jailed(root, input.relPath);
      const relative = result.normalizedRelPath;
      const folder = result.segments[0];
      if (result.segments.length < 2 || !["raw", "wiki", "briefings"].includes(folder!) ||
          (!/\.md$/i.test(relative) && !(raw && /^raw\/\d{4}-\d{2}\/[a-z0-9-]+\/(?:meta|critique)\.json$/.test(relative))) ||
          result.segments.some((segment) => segment.startsWith("."))) return deny("VAULT_PATH_FORBIDDEN");
      if (input.expectedBaseSha256 !== undefined &&
          ((input.expectedBaseSha256 !== null && !/^[a-f0-9]{64}$/.test(input.expectedBaseSha256)) || input.createOnly)) {
        return deny("VAULT_BASE_INVALID");
      }
      if (folder === "wiki") {
        const scan = scanMemoryText(input.content, { capacityChars: 256 * 1024, label: "wiki_markdown" });
        if (!scan.clean) return deny("VAULT_CONTENT_SCAN_BLOCKED", [...new Set(scan.hits.map((hit) => hit.class))]);
      }
      const contentSha256 = createHash("sha256").update(input.content).digest("hex");
      ensureDirectory(root, relative.slice(0, relative.lastIndexOf("/")));
      const inspectTarget = () => {
        if (!raw) return digestAt(root, relative);
        if (lstatSync(jailed(root, relative).absolutePath, { throwIfNoEntry: false })) return deny("RAW_IMMUTABLE_VIOLATION");
        return null;
      };
      let diskSha256 = inspectTarget();
      if (diskSha256 !== null && input.expectedBaseSha256 === undefined) return deny("VAULT_BASE_REQUIRED");

      const checkActive = () => {
        input.beforePublish?.();
        if (currentRoot() !== root) throw new Error("vault_binding_changed");
      };
      if (diskSha256 === (input.expectedBaseSha256 ?? null)) {
        try {
          const written = publish(root, relative, input.content, () => {
            checkActive();
            diskSha256 = inspectTarget();
            if (diskSha256 !== (input.expectedBaseSha256 ?? null)) return "cancel";
            return diskSha256 === null ? "create" : "replace";
          });
          if (written) return { outcome: "WRITTEN", relPath: relative, contentSha256 };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          if (raw) return deny("RAW_IMMUTABLE_VIOLATION");
          diskSha256 = digestAt(root, relative);
        }
      }

      const timestamp = formatLocalIsoTimestamp(new Date(), options.zone);
      const date = timestamp.slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
      const slug = path.posix.basename(relative, ".md").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48) || "note";
      const metadata = { targetRelPath: relative, expectedBaseSha256: input.expectedBaseSha256 ?? null, diskSha256, savedAt: timestamp };
      const snapshot = `---\n${Object.entries(metadata).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n${input.content}`;
      ensureDirectory(root, "_conflicts");
      let shortHash = contentSha256.slice(0, 12);
      for (;;) {
        const conflictRelPath = `_conflicts/${date}-${slug}-${shortHash}.md`;
        try {
          publish(root, conflictRelPath, snapshot, () => { checkActive(); return "create"; });
          return { outcome: "CONFLICT_SAVED", conflictRelPath, diskSha256 };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          shortHash = createHash("sha256").update(contentSha256).update(randomUUID()).digest("hex").slice(0, 12);
        }
      }
    },
  };
}
