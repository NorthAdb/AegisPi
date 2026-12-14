import type { DatabaseSync } from "node:sqlite";
import type { withImmediateTx } from "./db.ts";

// Host business facts only. The execution engine owns checkpoints, not
// material, reports or budgets. Never rewrite a signed-off Wiki table.
export function migrateResearch(db: DatabaseSync, transaction: typeof withImmediateTx) {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() >= 23) return;
  transaction(db, () => {
    if (version() >= 23) return;
    if (version() !== 22) throw new Error("Research migration requires schema 22");
    db.exec(`
      CREATE TABLE research_tasks (
        task_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes(scope_id), vault_binding TEXT NOT NULL,
        scope_epoch INTEGER NOT NULL, policy_revision TEXT NOT NULL, read_revoked INTEGER NOT NULL DEFAULT 0 CHECK(read_revoked IN (0,1)),
        pause_requested INTEGER NOT NULL DEFAULT 0 CHECK(pause_requested IN (0,1)),
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
        owner_task_id TEXT NOT NULL UNIQUE, conversation_id TEXT, pi_task_id INTEGER,
        receipt TEXT NOT NULL, intent_hash TEXT NOT NULL CHECK(length(intent_hash)=64),
        request_json TEXT NOT NULL CHECK(json_valid(request_json) AND json_type(request_json)='object'),
        request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
        status TEXT NOT NULL CHECK(status IN ('queued','running','paused','completed','partial','blocked','cancelled','failed')),
        reason TEXT, report_json TEXT CHECK(report_json IS NULL OR json_valid(report_json)),
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY(task_id,revision),
        UNIQUE(principal_id,scope_id,vault_binding,receipt),
        UNIQUE(runtime_epoch,pi_task_id),
        CHECK(pi_task_id IS NULL OR conversation_id IS NOT NULL),
        CHECK(status<>'completed' OR report_json IS NOT NULL)
      ) WITHOUT ROWID;
      CREATE INDEX research_queue ON research_tasks(runtime_epoch,status,created_at);
      CREATE INDEX research_history ON research_tasks(principal_id,scope_id,vault_binding,created_at DESC);
      CREATE UNIQUE INDEX research_one_active ON research_tasks(task_id)
        WHERE status IN ('queued','running','paused');

      CREATE TABLE research_steps (
        task_id TEXT NOT NULL, revision INTEGER NOT NULL, step INTEGER NOT NULL CHECK(step>0),
        kind TEXT NOT NULL CHECK(kind IN ('model','tool','local')), action TEXT NOT NULL,
        input_hash TEXT NOT NULL CHECK(length(input_hash)=64),
        status TEXT NOT NULL CHECK(status IN ('started','succeeded','failed','unknown')),
        result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
        request_id TEXT UNIQUE REFERENCES budget_reservations(request_id),
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY(task_id,revision,step),
        FOREIGN KEY(task_id,revision) REFERENCES research_tasks(task_id,revision),
        CHECK(request_id IS NULL OR kind='model'),
        CHECK(kind<>'model' OR status<>'succeeded' OR request_id IS NOT NULL)
      ) WITHOUT ROWID;
      CREATE UNIQUE INDEX research_one_step ON research_steps(task_id,revision) WHERE status='started';

      CREATE TABLE research_snapshots (
        task_id TEXT NOT NULL, revision INTEGER NOT NULL, version_id TEXT NOT NULL, source_id TEXT NOT NULL,
        content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
        content BLOB NOT NULL CHECK(typeof(content)='blob'), format TEXT NOT NULL CHECK(format='utf-8'),
        metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json) AND json_type(metadata_json)='object'),
        PRIMARY KEY(task_id,revision,version_id),
        FOREIGN KEY(task_id,revision) REFERENCES research_tasks(task_id,revision)
      ) WITHOUT ROWID;

      -- A -> B -> A is not continuous read authority. Merely revoking
      -- disclosure changes vault_policy.revision, NOT local read authority.
      CREATE TRIGGER research_binding_changed AFTER UPDATE OF binding ON vault_policy
      WHEN old.binding IS NOT new.binding
      BEGIN
        UPDATE research_tasks SET read_revoked=1
        WHERE principal_id=old.principal_id AND scope_id=old.scope_id AND vault_binding=old.binding;
      END;
      CREATE TRIGGER research_scope_changed AFTER UPDATE OF scope_epoch,cancelled,allowed_principals_json ON scopes
      BEGIN
        UPDATE research_tasks SET read_revoked=1 WHERE scope_id=new.scope_id AND (
          new.cancelled<>0 OR new.scope_epoch<>scope_epoch OR NOT EXISTS(
            SELECT 1 FROM json_each(CASE WHEN json_valid(new.allowed_principals_json)
              THEN new.allowed_principals_json ELSE '[]' END)
            WHERE value=research_tasks.principal_id
          )
        );
      END;
      PRAGMA user_version = 23;
    `);
  });
}
