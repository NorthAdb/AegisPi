import { ProjectError, projectEntries, projectContext, projectVersion } from "./project-fields.ts";
import type { DatabaseSync } from "node:sqlite";
import { notifyProjectChange } from "./project-disclosure.ts";
import { bindProjectChoice, bindDirectory } from "./policy.ts";
import { changeChoice, type Choice } from "./continuity.ts";
import { hasActiveScopeAccess } from "./access.ts";
import { canonicalJson, mintId, sha256Hex } from "./canonical.ts";
import { withImmediateTx, writeAuditEvent } from "./db.ts";
import { scanMemoryText } from "./scanner.ts";
import { addLink, detach, readLinks, type SourceAccess } from "./project-links.ts";

export { ProjectError };
export interface ProjectOwner { principalId: string; scopeId: string }
export interface DecisionMatch {
  subject: string;
  aliases: string[];
  type: "locked" | "minimum" | "capability";
  value: string;
  platform: string;
  channel: string;
}
export interface ProjectEntryInput {
  entryId?: string;
  expectedVersion?: number;
  kind: "progress" | "decision" | "constraint" | "pending" | "next";
  status: "proposed" | "confirmed" | "superseded" | "abandoned";
  origin: "external_claim" | "personal_judgment" | "plan" | "implemented";
  body: string;
  reason?: string | null;
  conditions?: string | null;
  match?: DecisionMatch | null;
}
type Metadata = { name: string; goal: string };
export type ProjectCommand = { receipt: string } & (
  | ({ action: "create" } & Metadata)
  | ({ projectId: string; expectedRevision: number } & (
    | ({ action: "edit" } & Metadata)
    | { action: "archive" | "restore" }
    | { action: "entries"; entries: ProjectEntryInput[] }
    | { action: "link"; source: {kind:string; id:string; version:string}; excerpt?:string; fromLinkId?:string }
    | { action: "unlink"; linkId:string }
    | { action: "continuity"; choice: Choice | import("./managed-directory.ts").DirectoryChoice }
    | { action: "alerts"; enabled:boolean }
    | { action: "handle"; impactId:string; disposition:"kept"|"ignored" }
  ))
);
export type ProjectAction = ProjectCommand["action"] | "read" | "list";
type Authorize = (owner: ProjectOwner, action: ProjectAction, projectId: string | null) => boolean;

function check(condition: unknown): asserts condition {
  if (!condition) throw new ProjectError(400, "invalid_project_input");
}
function field(value: string, max: number, empty = false) {
  check(typeof value === "string" && (empty || value.trim()) && !value.includes("\0") &&
    scanMemoryText(value, { capacityChars: max }).clean);
}
function validate(command: ProjectCommand) {
  check(command && typeof command.receipt === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(command.receipt));
  check(["create", "edit", "archive", "restore", "entries","link","unlink","alerts","handle","continuity"].includes(command.action));
  // Reject source-bearing payloads rather than silently losing their dependencies.
  const keys = ["action", "receipt"];
  if (command.action !== "create") keys.push("projectId", "expectedRevision");
  if (command.action === "create" || command.action === "edit") keys.push("name", "goal");
  if (command.action === "entries") keys.push("entries");
  if (command.action === "link") {
    keys.push("source","excerpt");
    const s = command.source;
    check(s && Object.keys(s).length === 3 && ["conversation","material","wiki","watch","research"].includes(s.kind));
    field(s.id, 512);
    field(s.version, 512);
    if (command.fromLinkId !== undefined) {
      keys.push("fromLinkId");
      check(s.kind === "conversation" && command.excerpt === undefined &&
        typeof command.fromLinkId === "string" && /^link_[a-f0-9]{32}$/.test(command.fromLinkId));
    }
    if (command.excerpt !== undefined) {
      check(["conversation","material"].includes(s.kind));
      field(command.excerpt, 1200);
    }
  }
  if (command.action === "unlink") { keys.push("linkId"); field(command.linkId, 128); }
  if (command.action === "continuity") keys.push("choice");
  if (command.action === "alerts") { keys.push("enabled"); check(typeof command.enabled === "boolean"); }
  if (command.action === "handle") {
    keys.push("impactId","disposition");
    field(command.impactId, 128);
    check(["ignored","kept"].includes(command.disposition));
  }
  check(Object.keys(command).every(k => keys.includes(k)));
  if (command.action !== "create") {
    field(command.projectId, 128);
    check(Number.isSafeInteger(command.expectedRevision) && command.expectedRevision > 0);
  }
  if (command.action === "create" || command.action === "edit") {
    field(command.name, 120);
    field(command.goal, 2000, true);
  }
  if (command.action !== "entries") return;
  check(Array.isArray(command.entries) && command.entries.length >= 1 && command.entries.length <= 16);
  const seen = new Set<string>();
  for (const e of command.entries) {
    check(e && ["progress", "decision", "constraint", "pending", "next"].includes(e.kind));
    check(Object.keys(e).every(k => ["entryId", "expectedVersion", "kind", "status", "origin", "body",
      "reason", "conditions", "match"].includes(k)));
    check(["proposed", "confirmed", "superseded", "abandoned"].includes(e.status));
    // A manual entry cannot establish verified project evidence.
    check(["external_claim", "personal_judgment", "plan", "implemented"].includes(e.origin));
    if (e.entryId !== undefined) {
      field(e.entryId, 128);
      check(!seen.has(e.entryId) && Number.isSafeInteger(e.expectedVersion) && Number(e.expectedVersion) > 0);
      seen.add(e.entryId);
    } else check(e.expectedVersion === undefined && ["proposed", "confirmed"].includes(e.status));
    field(e.body, 6000);
    if (e.reason != null) field(e.reason, 2000, true);
    if (e.conditions != null) field(e.conditions, 2000, true);
    const m = e.match;
    if (m != null) {
      check(e.kind === "decision" && ["locked", "minimum", "capability"].includes(m.type));
      check(Object.keys(m).every(k => ["subject", "aliases", "type", "value", "platform", "channel"].includes(k)));
      field(m.subject, 120);
      field(m.value, 120);
      field(m.platform, 120, true);
      field(m.channel, 120, true);
      check(Array.isArray(m.aliases) && m.aliases.length <= 12);
      for (const alias of m.aliases) field(alias, 120);
    }
  }
}

interface Project extends Metadata {
  alertsEnabled: number;
  binding: string | null;
  projectId: string;
  status: "active" | "archived";
  revision: number;
  createdAt: number;
  updatedAt: number;
}
// Even detached dependencies prevent a downgrade to manual text.
const owned = `SELECT project_id projectId,name,goal,status,state_revision revision,alerts_enabled alertsEnabled,
  vault_binding binding,created_at createdAt,updated_at updatedAt FROM projects p WHERE principal_id=? AND scope_id=?`;
const pure = owned + ` AND vault_binding IS NULL AND NOT EXISTS (SELECT 1 FROM project_sources s WHERE s.project_id=p.project_id)`;

export function createProjectStore(db: DatabaseSync, authorize: Authorize, access?: SourceAccess, clock:()=>number = Date.now) {
  const select = access ? owned : pure;
  function requireAccess(owner: ProjectOwner, action: ProjectAction, id: string | null) {
    if (!hasActiveScopeAccess(db, owner.scopeId, owner.principalId) || authorize(owner, action, id) !== true)
      throw new ProjectError(403, "project_forbidden");
  }
  function find(owner: ProjectOwner, id: string) {
    const row = db.prepare(select + " AND project_id=?").get(owner.principalId, owner.scopeId, id) as Project | undefined;
    if (!row) throw new ProjectError(404, "project_unavailable");
    return row;
  }
  function append(id: string, revision: number, e: ProjectEntryInput, now: number) {
    const entryId = e.entryId ?? mintId("entry");
    if (e.entryId) {
      if (db.prepare("SELECT 1 FROM project_sources WHERE project_id=? AND entry_id=?").get(id,entryId))
        throw new ProjectError(409,"linked_entry");
      const old = db.prepare(`SELECT version,kind FROM project_entries WHERE project_id=? AND entry_id=?
        ORDER BY version DESC LIMIT 1`).get(id, entryId);
      if (!old || old.version !== e.expectedVersion || old.kind !== e.kind)
        throw new ProjectError(409, "entry_changed");
      db.prepare(`UPDATE project_impacts SET disposition='invalid',handled_at=?
        WHERE project_id=? AND entry_id=? AND disposition='open'`).run(now, id, entryId);
    }
    db.prepare(`INSERT INTO project_entries(project_id,entry_id,version,previous_version,revision,kind,status,
      origin,body,reason,conditions,match_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, entryId, (e.expectedVersion ?? 0) + 1, e.expectedVersion ?? null, revision, e.kind, e.status,
        e.origin, e.body, e.reason ?? null, e.conditions ?? null, e.match ? canonicalJson(e.match) : null, now);
    return entryId;
  }
  return {
    list(owner: ProjectOwner) {
      return withImmediateTx(db, () => {
        requireAccess(owner, "list", null);
        const rows = db.prepare(select + " ORDER BY updated_at DESC,project_id")
          .all(owner.principalId, owner.scopeId) as unknown as Project[];
        const visible = rows.filter(p => authorize(owner, "read", p.projectId) === true);
        const active = visible.some(p => p.binding) ? access?.binding() : null;
        return visible.map(({binding,...p}) => ({ ...p, vaultUnavailable: !!binding && binding !== active }));
      });
    },
    get(owner: ProjectOwner, projectId: string) {
      return withImmediateTx(db, () => {
        requireAccess(owner, "read", projectId);
        const {binding,...project} = find(owner, projectId);
        const vaultUnavailable = !!binding && binding !== access?.binding();
        const links = access ? readLinks(db, projectId, access) : null;
        const { history, entries } = projectEntries(db, projectId, links?.visibleEntries);
        return { ...project, vaultUnavailable, entries, history, sources: links?.sources ?? [], impacts: links?.impacts ?? [] };
      });
    },
    save(owner: ProjectOwner, command: ProjectCommand) {
      validate(command);
      const digest = sha256Hex(canonicalJson(command));
      const saved = withImmediateTx(db, () => {
        const { principalId, scopeId } = owner;
        const { action, receipt } = command;
        requireAccess(owner, action, action === "create" ? null : command.projectId);
        const prior = db.prepare(`SELECT project_id,intent_hash,revision FROM project_receipts
          WHERE principal_id=? AND scope_id=? AND receipt=?`).get(principalId, scopeId, receipt);
        if (prior) {
          if (prior.intent_hash !== digest) throw new ProjectError(409, "receipt_reused");
          const projectId = String(prior.project_id);
          requireAccess(owner, "read", projectId);
          find(owner, projectId);
          return { projectId, revision: Number(prior.revision) };
        }
        const now = clock();
        const projectId = action === "create" ? mintId("project") : command.projectId;
        const revision = action === "create" ? 1 : command.expectedRevision + (action === "handle" ? 0 : 1);
        if (action === "create") {
          db.prepare(`INSERT INTO projects(project_id,principal_id,scope_id,name,goal,created_at,updated_at,alerts_enabled)
            VALUES(?,?,?,?,?,?,?,0)`).run(projectId, principalId, scopeId, command.name, command.goal, now, now);
        } else {
          const old = find(owner, projectId);
          if (old.revision !== command.expectedRevision || (action === "restore") !== (old.status === "archived"))
            throw new ProjectError(409, "project_changed");
          if (action === "handle") {
            if (!access || !readLinks(db,projectId,access).impacts.some(i => i.impactId === command.impactId))
              throw new ProjectError(409,"impact_changed");
            db.prepare("UPDATE project_impacts SET disposition=?,handled_at=? WHERE project_id=? AND impact_id=? AND disposition='open'")
              .run(command.disposition, now, projectId, command.impactId);
          } else {
          const meta = action === "edit" ? command : old;
          const source = action === "link" ? access?.resolve(command.source.kind,command.source.id,command.source.version) : null;
          if (action === "link" && (!source || source.version !== command.source.version ||
            (command.excerpt && !source.text.includes(command.excerpt)))) throw new ProjectError(409,"source_changed");
          const binding = action === "alerts" && command.enabled ? access?.binding() : source?.binding;
          if (binding && old.binding && binding !== old.binding) throw new ProjectError(403,"project_vault_mismatch");
          if (action === "alerts" && command.enabled && !binding)
            throw new ProjectError(403,"project_forbidden");
          const result = db.prepare(`UPDATE projects SET name=?,goal=?,status=?,updated_at=?,state_revision=?,
            vault_binding=coalesce(vault_binding,?),alerts_enabled=?
            WHERE project_id=? AND state_revision=?`).run(meta.name, meta.goal, action === "archive" ? "archived" : "active",
              now, revision, binding ?? null, action === "alerts" ? Number(command.enabled) : old.alertsEnabled, projectId, old.revision);
          if (result.changes !== 1) throw new ProjectError(409, "project_changed");
          if (action === "continuity") {
            const {choice} = command;
            if (choice.kind==="background" || (choice.kind==="grant" && choice.operation==="background")) {
              const data = projectContext({...old,entries:projectEntries(db,projectId).entries});
              if (old.binding || choice.version!==projectVersion(db,projectId,data))
                throw new ProjectError(409,"project_changed");
            }
            if (choice.kind==="directory") {
              if (old.binding) throw new ProjectError(409,"project_changed");
              bindDirectory(db, owner, projectId, revision, choice, now);
            } else changeChoice(db, owner, projectId, revision, choice, now);
            if (choice.kind==="background" && !bindProjectChoice(db,{
              ...owner,conversationId:choice.conversationId,runtimeEpoch:choice.runtimeEpoch,
            },choice.target,now,{projectId,linkId:choice.linkId})) throw new ProjectError(409,"project_changed");
          }
          if (action === "entries") for (const e of command.entries) append(projectId, revision, e, now);
          if (action === "link" && source) {
            if (source.kind === "conversation" && db.prepare(`SELECT 1 FROM project_sources WHERE kind='conversation'
              AND runtime_epoch=? AND source_id=? AND detached_at IS NULL AND project_id<>?`)
              .get(source.epoch,source.id,projectId)) throw new ProjectError(409,"already_linked");
            if (!command.excerpt && db.prepare(`SELECT 1 FROM project_sources WHERE kind=? AND source_id=?
              AND detached_at IS NULL AND entry_id IS NULL AND substr(link_id,1,5)='link_'
              AND (project_id=? OR (kind='conversation' AND runtime_epoch=?))`)
              .get(source.kind,source.id,projectId,source.epoch)) throw new ProjectError(409,"already_linked");
            const entry = command.excerpt ? append(projectId,revision,{ kind:"progress", status:"proposed",
              origin:"external_claim",body:command.excerpt },now) : null;
            const child = addLink(db,projectId,source,now,entry);
            if (command.fromLinkId) {
              const parent = db.prepare(`SELECT source_id,version_ref FROM project_sources WHERE project_id=?
                AND link_id=? AND kind='conversation' AND entry_id IS NULL AND runtime_epoch=? AND detached_at IS NULL`)
                .get(projectId, command.fromLinkId, source.epoch);
              if (!parent || parent.source_id === source.id || source.version !== "empty" ||
                  access?.resolve("conversation",source.id)?.version !== "empty" ||
                  !access?.resolve("conversation",String(parent.source_id),String(parent.version_ref)))
                throw new ProjectError(409,"source_changed");
              // Reference links only. Never copy history, consent or a model destination.
              writeAuditEvent(db,{entityType:"project_page",entityId:projectId,eventKey:child,
                eventType:"project_page_linked",occurredAt:now,details:{from:command.fromLinkId}});
            }
          }
          if (action === "unlink" && (!command.linkId.startsWith("link_") || !detach(db,projectId,command.linkId,now)))
            throw new ProjectError(409,"source_changed");
          if (action === "archive" || (action === "alerts" && !command.enabled))
            db.prepare(`UPDATE project_impacts SET disposition='invalid',handled_at=?
            WHERE project_id=? AND disposition='open'`).run(now, projectId);
          }
        }
        db.prepare(`INSERT INTO project_receipts(principal_id,scope_id,receipt,intent_hash,project_id,revision,action,created_at)
          VALUES(?,?,?,?,?,?,?,?)`).run(principalId, scopeId, receipt, digest, projectId, revision, action, now);
        return { projectId, revision };
      });
      if (["edit","entries","unlink","archive","continuity"].includes(command.action)) notifyProjectChange(db);
      return saved;
    },
  };
}
