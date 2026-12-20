import type { DatabaseSync } from "node:sqlite";
import { hasActiveScopeAccess } from "./access.ts";
import { canonicalJson, mintId, sha256Hex } from "./canonical.ts";
import { withImmediateTx } from "./db.ts";
import { scanMemoryText } from "./scanner.ts";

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
  ))
);
export type ProjectAction = ProjectCommand["action"] | "read" | "list";
type Authorize = (owner: ProjectOwner, action: ProjectAction, projectId: string | null) => boolean;

export class ProjectError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  constructor(status: ProjectError["status"], code: string) {
    super(code);
    this.status = status;
  }
}
function check(condition: unknown): asserts condition {
  if (!condition) throw new ProjectError(400, "invalid_project_input");
}
function field(value: string, max: number, empty = false) {
  check(typeof value === "string" && (empty || value.trim()) && !value.includes("\0") &&
    scanMemoryText(value, { capacityChars: max }).clean);
}
function validate(command: ProjectCommand) {
  check(command && typeof command.receipt === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(command.receipt));
  check(["create", "edit", "archive", "restore", "entries"].includes(command.action));
  // Reject source-bearing payloads rather than silently losing their dependencies.
  const keys = ["action", "receipt"];
  if (command.action !== "create") keys.push("projectId", "expectedRevision");
  if (command.action === "create" || command.action === "edit") keys.push("name", "goal");
  if (command.action === "entries") keys.push("entries");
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
  projectId: string;
  status: "active" | "archived";
  revision: number;
  createdAt: number;
  updatedAt: number;
}
type Entry = Omit<ProjectEntryInput, "expectedVersion" | "match"> & {
  entryId: string; version: number; revision: number; createdAt: number; matchJson: string | null;
};
// Even detached dependencies prevent a downgrade to manual text.
const pure = `SELECT project_id projectId,name,goal,status,state_revision revision,
  created_at createdAt,updated_at updatedAt FROM projects p WHERE principal_id=? AND scope_id=?
  AND vault_binding IS NULL AND NOT EXISTS (SELECT 1 FROM project_sources s WHERE s.project_id=p.project_id)`;

export function createProjectStore(db: DatabaseSync, authorize: Authorize) {
  function requireAccess(owner: ProjectOwner, action: ProjectAction, id: string | null) {
    if (!hasActiveScopeAccess(db, owner.scopeId, owner.principalId) || authorize(owner, action, id) !== true)
      throw new ProjectError(403, "project_forbidden");
  }
  function find(owner: ProjectOwner, id: string) {
    const row = db.prepare(pure + " AND project_id=?").get(owner.principalId, owner.scopeId, id) as Project | undefined;
    if (!row) throw new ProjectError(404, "project_unavailable");
    return row;
  }
  function append(id: string, revision: number, e: ProjectEntryInput, now: number) {
    const entryId = e.entryId ?? mintId("entry");
    if (e.entryId) {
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
  }
  return {
    list(owner: ProjectOwner) {
      return withImmediateTx(db, () => {
        requireAccess(owner, "list", null);
        const rows = db.prepare(pure + " ORDER BY updated_at DESC,project_id")
          .all(owner.principalId, owner.scopeId) as unknown as Project[];
        return rows.filter(p => authorize(owner, "read", p.projectId) === true);
      });
    },
    get(owner: ProjectOwner, projectId: string) {
      return withImmediateTx(db, () => {
        requireAccess(owner, "read", projectId);
        const project = find(owner, projectId);
        const rows = db.prepare(`SELECT entry_id entryId,version,revision,kind,status,origin,body,reason,
          conditions,match_json matchJson,created_at createdAt FROM project_entries
          WHERE project_id=? ORDER BY revision DESC,rowid`).all(projectId) as unknown as Entry[];
        const history = rows.map(({ matchJson, ...e }) => ({ ...e,
          match: matchJson ? JSON.parse(matchJson) as DecisionMatch : null }));
        const seen = new Set<string>();
        const entries = history.filter(e => !seen.has(e.entryId) && seen.add(e.entryId));
        return { ...project, entries, history };
      });
    },
    save(owner: ProjectOwner, command: ProjectCommand) {
      validate(command);
      const digest = sha256Hex(canonicalJson(command));
      return withImmediateTx(db, () => {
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
        const now = Date.now();
        const projectId = action === "create" ? mintId("project") : command.projectId;
        const revision = action === "create" ? 1 : command.expectedRevision + 1;
        if (action === "create") {
          db.prepare(`INSERT INTO projects(project_id,principal_id,scope_id,name,goal,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?)`).run(projectId, principalId, scopeId, command.name, command.goal, now, now);
        } else {
          const old = find(owner, projectId);
          if (old.revision !== command.expectedRevision || (action === "restore") !== (old.status === "archived"))
            throw new ProjectError(409, "project_changed");
          const meta = action === "edit" ? command : old;
          const result = db.prepare(`UPDATE projects SET name=?,goal=?,status=?,updated_at=?,state_revision=?
            WHERE project_id=? AND state_revision=?`).run(meta.name, meta.goal, action === "archive" ? "archived" : "active",
              now, revision, projectId, old.revision);
          if (result.changes !== 1) throw new ProjectError(409, "project_changed");
          if (action === "entries") for (const e of command.entries) append(projectId, revision, e, now);
          if (action === "archive") db.prepare(`UPDATE project_impacts SET disposition='invalid',handled_at=?
            WHERE project_id=? AND disposition='open'`).run(now, projectId);
        }
        db.prepare(`INSERT INTO project_receipts(principal_id,scope_id,receipt,intent_hash,project_id,revision,action,created_at)
          VALUES(?,?,?,?,?,?,?,?)`).run(principalId, scopeId, receipt, digest, projectId, revision, action, now);
        return { projectId, revision };
      });
    },
  };
}
