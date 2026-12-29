import type { DatabaseSync } from "node:sqlite";
import { lstatSync, realpathSync } from "node:fs";
import { canonicalJson, mintId, sha256Hex } from "./canonical.ts";
import { hasActiveScopeAccess } from "./access.ts";
import { grantModelDisclosureInTx, grantSourceReadInTx } from "./grant-writes.ts";
import type { VaultDestination } from "./policy.ts";
import { ProjectError } from "./project-fields.ts";
import type { ProjectOwner } from "./project-store.ts";

type Operation = "read" | "write" | "index" | "delegate" | "directory" | "disclose" | "result" | "background";
type Scope = {
  operation: Operation;
  binding?: { id: string; generation: number };
  target?: VaultDestination;
  account?: { machine: string; user: string };
  version: string;
};
export type Choice =
  | { kind:"background"; conversationId:string; runtimeEpoch:string; linkId:string; version:string; target:VaultDestination; includeFuture:boolean; compaction:boolean; days:7|30|null }
  | { kind:"withdraw"; compressionOnly:boolean }
  | { kind: "bind"; root: string }
  | { kind: "detach"; id: string; generation: number }
  | { kind: "revokeDirectory"; grantIds:string[] }
  | { kind: "revoke"; grantId: string }
  | (Scope & { kind: "grant"; includeFuture: boolean; expiresAt?: number });

function requireValid(value: unknown): asserts value {
  if (!value) throw new ProjectError(409,"continuity_changed");
}

function entity(root: string) {
  const info = lstatSync(root,{bigint:true});
  requireValid(info.isDirectory() && realpathSync.native(root) === root && info.ino !== 0n);
  return sha256Hex([info.dev,info.ino,info.birthtimeNs].join("/"));
}

function purpose(scope: Scope) {
  if (!scope.target) return scope.operation === "background" ? "foreground" : "local";
  return scope.target.slotName === "compaction" ? "compaction" : "foreground";
}
function accountKey(account: Scope["account"]) {
  if (!account) return null;
  requireValid(account.machine && account.user);
  return sha256Hex(canonicalJson([account.machine,account.user]));
}

// Only called inside the project receipt/CAS transaction. The console action
// list does not accept this internal command.
export function changeChoice(db: DatabaseSync, owner: ProjectOwner, projectId: string, revision: number,
  choice: Choice, now: number) {
  const {principalId,scopeId} = owner;
  requireValid(db.isTransaction);
  if (choice.kind === "withdraw" || choice.kind === "background") {
    const compressionOnly = choice.kind === "withdraw" && choice.compressionOnly;
    db.prepare(`UPDATE continuity_grants SET revoked_at=? WHERE project_id=? AND principal_id=? AND scope_id=?
      AND operation='background' AND revoked_at IS NULL AND (?=0 OR purpose='compaction')`)
      .run(now,projectId,principalId,scopeId,Number(compressionOnly));
    if (choice.kind === "withdraw") return;
    for (const slotName of choice.compaction ? ["router","compaction"] : ["router"]) {
      changeChoice(db,owner,projectId,revision,{kind:"grant",operation:"background",
        version:choice.version,target:{...choice.target,slotName},includeFuture:choice.includeFuture,
        expiresAt:choice.days ? now+choice.days*86400000 : undefined},now);
    }
    return;
  }
  if (choice.kind === "bind") {
    const key = entity(choice.root);
    if (db.prepare("SELECT 1 FROM directory_bindings WHERE project_id=? AND root=? AND entity=? AND detached_at IS NULL")
      .get(projectId,choice.root,key)) return;
    const update = db.prepare(`UPDATE directory_bindings SET root=?,entity=?,generation=generation+1
      WHERE project_id=? AND detached_at IS NULL`).run(choice.root,key,projectId);
    if (!update.changes) db.prepare("INSERT INTO directory_bindings VALUES(?,?,?,?,?,?,1,NULL)")
      .run(mintId("dir"),principalId,scopeId,projectId,choice.root,key);
    return;
  }
  if (choice.kind === "detach") {
    requireValid(db.prepare(`UPDATE directory_bindings SET detached_at=?,generation=generation+1
      WHERE project_id=? AND binding_id=? AND generation=? AND detached_at IS NULL`)
      .run(now,projectId,choice.id,choice.generation).changes);
    return;
  }
  if (choice.kind==="revokeDirectory") {
    requireValid(choice.grantIds.length && choice.grantIds.length<=6);
    requireValid(db.prepare(`UPDATE continuity_grants SET revoked_at=? WHERE principal_id=? AND scope_id=?
      AND project_id=? AND binding_id IS NOT NULL AND revoked_at IS NULL AND operation NOT IN ('background','index')
      AND grant_id IN (SELECT value FROM json_each(?))`)
      .run(now,principalId,scopeId,projectId,JSON.stringify(choice.grantIds)).changes);
    return;
  }
  if (choice.kind === "revoke") {
    requireValid(db.prepare("UPDATE continuity_grants SET revoked_at=? WHERE project_id=? AND grant_id=? AND revoked_at IS NULL")
      .run(now,projectId,choice.grantId).changes);
    return;
  }
  requireValid(choice.kind === "grant" && typeof choice.includeFuture === "boolean" && /^[a-f0-9]{64}$/.test(choice.version));
  const {binding,operation,target} = choice;
  if (binding) {
    const dir = db.prepare(`SELECT root,entity FROM directory_bindings WHERE binding_id=? AND generation=?
      AND project_id=? AND detached_at IS NULL`).get(binding.id,binding.generation,projectId);
    requireValid(dir && entity(String(dir.root)) === dir.entity);
  }
  const grant = mintId("choice");
  const epoch = db.prepare("SELECT scope_epoch FROM scopes WHERE scope_id=?").get(scopeId)!.scope_epoch!;
  let read = null, disclosure = null;
  if (target) {
    const url = new URL(target.baseUrl);
    requireValid(["http:","https:"].includes(url.protocol) && !url.search && !url.hash && !url.username && !url.password &&
      [target.provider,target.modelId,target.baseUrl].every(s => s && !s.includes("*")) &&
      ["router","compaction"].includes(target.slotName));
    disclosure = grantModelDisclosureInTx(db,{...target,...owner,now,sourceType:"continuity",sourceId:grant}).grant_id;
  } else if (operation !== "delegate") {
    read = grantSourceReadInTx(db,{...owner,now,sourceType:"workspace",resourceId:grant,operations:[operation]}).grant_id;
  }
  db.prepare(`INSERT INTO continuity_grants(grant_id,principal_id,scope_id,scope_epoch,project_id,binding_id,
    generation,operation,purpose,read_id,disclosure_id,account_digest,version_digest,include_future,exclusions,
    revision,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ordinary-v1',?,?,?)`)
    .run(grant,principalId,scopeId,epoch,projectId,binding?.id ?? null,binding?.generation ?? null,operation,
      purpose(choice),read,disclosure,accountKey(choice.account),choice.version,Number(choice.includeFuture),
      revision,now,choice.expiresAt ?? null);
  return grant;
}

export type ChoiceUse = Scope & ProjectOwner & {projectId:string; ordinary:boolean; now:number};
export function selectChoice(db: DatabaseSync, use: ChoiceUse, pinned?: {grantId:string;version:string}) {
  if (pinned && (!pinned.grantId || pinned.version !== use.version)) return;
  if (use.target && !use.target.provider) return;
  if ((["disclose","result","directory"].includes(use.operation) && !use.target) ||
    use.ordinary !== true || !/^[a-f0-9]{64}$/.test(use.version) ||
    !hasActiveScopeAccess(db,use.scopeId,use.principalId)) return;
  const {target,binding} = use;
  // The same query serves admission and exact rechecks. There is no fallback
  // when a pinned decision, its backing grant or the directory has changed.
  const row = db.prepare(`SELECT g.grant_id,g.revision,g.include_future,g.expires_at,g.disclosure_id,g.read_id,d.root,d.entity,
      m.provider,m.model_id,m.base_url,m.slot_name
    FROM continuity_grants g JOIN scopes s USING(scope_id,scope_epoch)
    JOIN projects p USING(project_id,principal_id,scope_id)
    LEFT JOIN directory_bindings d ON d.binding_id=g.binding_id AND d.project_id=g.project_id
      AND d.generation=g.generation AND d.detached_at IS NULL
    LEFT JOIN model_disclosure_grants m ON m.grant_id=g.disclosure_id AND m.source_type='continuity'
      AND m.source_id=g.grant_id AND m.principal_id=g.principal_id AND m.scope_id=g.scope_id AND m.revoked_at IS NULL
    LEFT JOIN source_read_grants r ON r.grant_id=g.read_id AND r.source_type='workspace' AND r.resource_id=g.grant_id
      AND r.principal_id=g.principal_id AND r.scope_id=g.scope_id AND r.revoked_at IS NULL
      AND r.operations_json=json_array(g.operation) AND r.constraints_json='{}'
    WHERE g.project_id=? AND g.principal_id=? AND g.scope_id=? AND p.status='active'
      AND g.operation=? AND g.purpose=? AND g.binding_id IS ? AND g.generation IS ?
      AND d.binding_id IS g.binding_id AND g.account_digest IS ? AND g.exclusions='ordinary-v1'
      AND ((g.include_future=1 AND g.operation NOT IN ('delegate','result','directory')) OR g.version_digest=?) AND g.revoked_at IS NULL
      AND g.created_at<=? AND (g.expires_at IS NULL OR g.expires_at>?)
      AND r.grant_id IS g.read_id AND m.grant_id IS g.disclosure_id
      AND (? IS NULL OR g.grant_id=?) AND (? IS NULL OR
        (m.provider=? AND m.model_id=? AND m.base_url=? AND m.slot_name=?))
    ORDER BY g.revision LIMIT 1`).get(use.projectId,use.principalId,use.scopeId,use.operation,purpose(use),
      binding?.id ?? null,binding?.generation ?? null,accountKey(use.account),use.version,use.now,use.now,
      pinned?.grantId ?? null,pinned?.grantId ?? null,target?.provider ?? null,target?.provider ?? null,target?.modelId ?? null,
      target?.baseUrl.replace(/\/+$/,"") ?? null,target?.slotName ?? null);
  if (!row) return;
  if (binding) {
    let same = false;
    try { same = entity(String(row.root)) === row.entity; } catch { /* no reliable entity */ }
    if (!same) {
      // A later swap back cannot reactivate a generation observed to be stale.
      db.prepare(`UPDATE directory_bindings SET detached_at=?,generation=generation+1
        WHERE binding_id=? AND generation=? AND detached_at IS NULL`).run(use.now,binding.id,binding.generation);
      return;
    }
  }
  return { grantId:String(row.grant_id), includeFuture:!!row.include_future, expiresAt:row.expires_at as number|null, revision:Number(row.revision), version:use.version,
    destination:row.disclosure_id ? {provider:String(row.provider), modelId:String(row.model_id),
      baseUrl:String(row.base_url), slotName:String(row.slot_name)} : undefined,
    disclosureId:row.disclosure_id as string|null, readId:row.read_id as string|null };
}

export function retireOtherDestinations(db: DatabaseSync, router: Omit<VaultDestination,"slotName"> | undefined, now: number) {
  db.prepare(`UPDATE continuity_grants SET revoked_at=? WHERE revoked_at IS NULL AND disclosure_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM model_disclosure_grants m WHERE m.grant_id=continuity_grants.disclosure_id
      AND m.provider=? AND m.model_id=? AND m.base_url=? AND m.revoked_at IS NULL)`)
    .run(now,router?.provider ?? null,router?.modelId ?? null,router?.baseUrl.replace(/\/+$/,"") ?? null);
}
