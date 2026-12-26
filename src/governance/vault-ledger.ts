import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "./canonical.ts";
import { withImmediateTx } from "./db.ts";
import type { VaultPrivacy } from "./vault-privacy.ts";

export type VaultRestriction = VaultPrivacy;
export type VaultOwner = { principalId: string; scopeId: string; vaultBinding: string };
type Observation = {
  path: string;
  kind?: string;
  digest: string;
  fileId?: string;
  restriction: VaultRestriction;
  parents?: string[];
};
type Version = {
  path: string;
  kind: string;
  digest: string;
  fileId: string | null;
  sourceId: string;
  versionId: string;
  parents: string[];
  restriction: VaultRestriction;
  current: boolean;
};

function atomic<T>(db: DatabaseSync, fn: () => T) {
  return db.isTransaction ? fn() : withImmediateTx(db, fn);
}

function scope(owner: VaultOwner) {
  return [owner.principalId, owner.scopeId, owner.vaultBinding];
}

export function vaultPolicyRevision(db: DatabaseSync, owner: VaultOwner): string {
  const keys = [owner.principalId, owner.scopeId];
  const read = db.prepare("SELECT revision FROM vault_policy WHERE principal_id=? AND scope_id=?");
  let row = read.get(...keys);
  if (!row) {
    db.prepare("INSERT OR IGNORE INTO vault_policy(principal_id,scope_id) VALUES(?,?)").run(...keys);
    row = read.get(...keys);
  }
  return sha256Hex(JSON.stringify([...scope(owner), row!.revision]));
}

const vaultRevocationListeners = new WeakMap<DatabaseSync, Set<(owner: VaultOwner) => void>>();

export function onVaultPolicyRevoked(db: DatabaseSync, listener: (owner: VaultOwner) => void): () => void {
  let set = vaultRevocationListeners.get(db);
  if (!set) {
    set = new Set();
    vaultRevocationListeners.set(db, set);
  }
  set.add(listener);
  return () => { set?.delete(listener); };
}

export function revokeVaultPolicy(db: DatabaseSync, owner: VaultOwner): void {
  atomic(db, () => {
    const keys = [owner.principalId, owner.scopeId];
    db.prepare(`UPDATE model_disclosure_grants SET revoked_at=? WHERE principal_id=? AND scope_id=?
      AND source_type='vault_read' AND revoked_at IS NULL`).run(Date.now(), ...keys);
    db.prepare(`INSERT INTO vault_policy(principal_id,scope_id) VALUES(?,?)
      ON CONFLICT DO UPDATE SET revision=hex(randomblob(16))`).run(...keys);
  });
  for (const listener of vaultRevocationListeners.get(db) ?? []) {
    try { listener(owner); } catch { /* ignore notification error */ }
  }
}

export function rotateVaultBinding(db: DatabaseSync, principalId: string, scopeId: string, binding: string | null): void {
  const read = db.prepare("SELECT binding FROM vault_policy WHERE principal_id=? AND scope_id=?");
  if (read.get(principalId, scopeId)?.binding === binding) return;
  atomic(db, () => {
    const existing = read.get(principalId, scopeId);
    if (existing?.binding === binding) return;
    if (existing) revokeVaultPolicy(db, { principalId, scopeId, vaultBinding: String(existing.binding) });
    db.prepare(`INSERT INTO vault_policy(principal_id,scope_id,binding) VALUES(?,?,?)
      ON CONFLICT DO UPDATE SET binding=excluded.binding`).run(principalId, scopeId, binding);
  });
}

const partition = "principal_id=? AND scope_id=? AND vault_binding=?";
const columns = "version_id,source_id,path,kind,file_id,digest,restriction,parents_json,current";

// An NTFS spelling variant must inherit a replaced file's historical restrictions.
// Preserve the original spelling separately for display and re-reading.
function pathKey(path: string, kind: string) {
  return process.platform === "win32" && kind === "file" ? path.toUpperCase() : path;
}

function version(row: Record<string, unknown> | undefined): Version | null {
  if (!row) return null;
  return {
    versionId: String(row.version_id), sourceId: String(row.source_id), path: String(row.path), kind: String(row.kind),
    digest: String(row.digest), fileId: row.file_id as string | null, current: row.current === 1,
    restriction: row.restriction as VaultRestriction, parents: JSON.parse(String(row.parents_json)) as string[],
  };
}

export function vaultVersion(db: DatabaseSync, owner: VaultOwner, versionId: string) {
  return version(db.prepare(`SELECT ${columns} FROM vault_versions WHERE ${partition} AND version_id=?`)
    .get(...scope(owner), versionId));
}

export function vaultSourceAt(db: DatabaseSync, owner: VaultOwner, path: string, kind = "file") {
  return version(db.prepare(`SELECT ${columns} FROM vault_versions WHERE ${partition} AND kind=? AND path_key=? AND current=1`)
    .get(...scope(owner), kind, pathKey(path, kind)));
}

const levels: VaultRestriction[] = ["normal", "private", "unknown", "local-only"];

// The ledger contains no text. A version is a particular observation, not a
// digest: returning to old bytes or switching back to a prior name creates one anew.
export function observeVaultSource(db: DatabaseSync, owner: VaultOwner, input: Observation): Version {
  const { path, kind = "file", digest, fileId } = input;
  const key = pathKey(path, kind);
  function resolve() {
    const keys = [...scope(owner), kind];
    const rows = db.prepare(`SELECT ${columns} FROM vault_versions WHERE ${partition} AND kind=? AND path_key=?
      UNION SELECT ${columns} FROM vault_versions WHERE ${partition} AND kind=? AND file_id=?`)
      .all(...keys, key, ...keys, fileId ?? null).map(row => version(row)!);
    const previous = rows.find(row => row.current && pathKey(row.path, kind) === key);
    const moved = fileId && rows.find(row => row.current && row.fileId === fileId);
    const identity = moved || previous;
    const sourceId = identity?.sourceId ?? randomUUID();
    const parents = [...new Set(input.parents ?? identity?.parents ?? [])].sort();
    let rank = levels.indexOf(input.restriction);
    if (db.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked !== 0) rank = Math.max(2, rank);
    for (const row of rows) {
      rank = Math.max(rank, levels.indexOf(row.restriction));
      if (!identity && input.parents === undefined && row.parents.length) rank = Math.max(2, rank);
    }
    for (const id of parents) {
      const parent = vaultVersion(db, owner, id);
      rank = Math.max(rank, parent?.current ? levels.indexOf(parent.restriction) : 2);
    }
    const restriction = levels[rank]!;
    const file = fileId ?? previous?.fileId ?? null;
    const same = previous && previous.digest === digest && previous.fileId === file && previous.sourceId === sourceId &&
      previous.restriction === restriction && JSON.stringify(previous.parents) === JSON.stringify(parents);
    return { same: same ? previous : null, sourceId, restriction, parents, file, keys };
  }
  const existing = resolve().same;
  if (existing) return existing;
  return atomic(db, () => {
    const { same, sourceId, restriction, parents, file, keys } = resolve();
    if (same) return same;
    const versionId = randomUUID();
    db.prepare(`UPDATE vault_versions SET current=0 WHERE ${partition} AND kind=? AND current=1 AND (path_key=? OR file_id=?)`)
      .run(...keys, key, file);
    db.prepare(`INSERT INTO vault_versions(version_id,source_id,principal_id,scope_id,vault_binding,kind,path,
      path_key,file_id,digest,restriction,parents_json,observed_at,current) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)`)
      .run(versionId, sourceId, ...keys, path, key, file, digest, restriction, JSON.stringify(parents), Date.now());
    return { versionId, sourceId, path, kind, fileId: file, digest, restriction, parents, current: true };
  });
}
