import type { DatabaseSync } from "node:sqlite";
import type { withImmediateTx } from "./db.ts";

// All C6 facts belong to the host. A source version is not an observation,
// a change in one Watch is not a notification, and neither is a new capture.
export function migrateWatches(db: DatabaseSync, transaction: typeof withImmediateTx) {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() >= 24) return;
  transaction(db, () => {
    if (version() >= 24) return;
    if (version() !== 23) throw new Error("Watch migration requires schema 23");
    db.exec(`
      CREATE TABLE watches (
        watch_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes(scope_id), vault_binding TEXT NOT NULL,
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch), scope_epoch INTEGER NOT NULL,
        policy_revision TEXT NOT NULL, read_revoked INTEGER NOT NULL DEFAULT 0 CHECK(read_revoked IN (0,1)),
        receipt TEXT NOT NULL, intent_hash TEXT NOT NULL CHECK(length(intent_hash)=64),
        source_id TEXT NOT NULL, spec_json TEXT NOT NULL CHECK(json_valid(spec_json) AND json_type(spec_json)='object'),
        spec_hash TEXT NOT NULL CHECK(length(spec_hash)=64),
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), rule_version INTEGER NOT NULL CHECK(rule_version>0),
        baseline_version_id TEXT REFERENCES watch_versions(version_id),
        last_check_id TEXT, last_checked_at INTEGER, next_due_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        UNIQUE(principal_id,scope_id,vault_binding,receipt),
        UNIQUE(principal_id,scope_id,vault_binding,watch_id),
        FOREIGN KEY(watch_id,rule_version) REFERENCES watch_rules(watch_id,rule_version) DEFERRABLE INITIALLY DEFERRED,
        FOREIGN KEY(watch_id,last_check_id) REFERENCES watch_checks(watch_id,check_id)
      );
      CREATE INDEX watch_history ON watches(principal_id,scope_id,vault_binding,created_at DESC,watch_id);
      CREATE INDEX watch_schedule ON watches(principal_id,scope_id,vault_binding,next_due_at)
        WHERE active=1 AND read_revoked=0;

      CREATE TABLE watch_rules (
        watch_id TEXT NOT NULL REFERENCES watches(watch_id), rule_version INTEGER NOT NULL CHECK(rule_version>0),
        rule_json TEXT NOT NULL CHECK(json_valid(rule_json) AND json_type(rule_json)='object'),
        rule_hash TEXT NOT NULL CHECK(length(rule_hash)=64),
        interval_minutes INTEGER NOT NULL CHECK(interval_minutes BETWEEN 1 AND 1440), review_at INTEGER,
        created_at INTEGER NOT NULL, PRIMARY KEY(watch_id,rule_version)
      ) WITHOUT ROWID;

      CREATE TABLE watch_checks (
        watch_id TEXT NOT NULL, check_id TEXT NOT NULL, seq INTEGER NOT NULL CHECK(seq>0),
        rule_version INTEGER NOT NULL, trigger_kind TEXT NOT NULL CHECK(trigger_kind IN ('manual','scheduled')),
        input_hash TEXT NOT NULL CHECK(length(input_hash)=64),
        status TEXT NOT NULL CHECK(status IN ('running','finished','interrupted')),
        owner_task_id TEXT UNIQUE, started_at INTEGER NOT NULL, finished_at INTEGER,
        previous_version_id TEXT REFERENCES watch_versions(version_id), version_id TEXT REFERENCES watch_versions(version_id),
        outcome TEXT CHECK(outcome IN ('baseline','unchanged','met','unmet','unknown','interrupted')),
        reason TEXT, assessment_json TEXT CHECK(assessment_json IS NULL OR
          (json_valid(assessment_json) AND json_type(assessment_json)='object')),
        result_hash TEXT CHECK(result_hash IS NULL OR length(result_hash)=64),
        PRIMARY KEY(watch_id,check_id), UNIQUE(watch_id,seq),
        FOREIGN KEY(watch_id,rule_version) REFERENCES watch_rules(watch_id,rule_version),
        CHECK((status='running')=(finished_at IS NULL)),
        CHECK((status='running')=(outcome IS NULL)),
        CHECK((status='finished')=(assessment_json IS NOT NULL)),
        CHECK((status='finished')=(result_hash IS NOT NULL)),
        CHECK(status='running' OR (status='interrupted')=(outcome='interrupted')),
        CHECK(version_id IS NOT NULL OR outcome IS NULL OR outcome IN ('unknown','interrupted'))
      ) WITHOUT ROWID;
      CREATE UNIQUE INDEX watch_one_inflight ON watch_checks(watch_id) WHERE status='running';
      CREATE INDEX watch_observations ON watch_checks(watch_id,version_id,seq);
      CREATE INDEX watch_last_known ON watch_checks(watch_id,seq DESC)
        WHERE status='finished' AND outcome<>'unknown';

      -- Only bytes can be reused across an A -> B -> A round trip. Version
      -- numbers increase along one source and checks have their own sequence.
      CREATE TABLE watch_bodies (
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes(scope_id), vault_binding TEXT NOT NULL,
        source_id TEXT NOT NULL, content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
        content BLOB NOT NULL CHECK(typeof(content)='blob' AND length(content)>0),
        PRIMARY KEY(principal_id,scope_id,vault_binding,source_id,content_sha256)
      ) WITHOUT ROWID;
      CREATE TABLE watch_versions (
        version_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, vault_binding TEXT NOT NULL, source_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK(version>0), parent_version_id TEXT REFERENCES watch_versions(version_id),
        watch_id TEXT NOT NULL, check_id TEXT NOT NULL, captured_at INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind='web'), format TEXT NOT NULL CHECK(format='utf-8'),
        coverage TEXT NOT NULL CHECK(coverage IN ('extracted','truncated')), content_sha256 TEXT NOT NULL,
        UNIQUE(principal_id,scope_id,vault_binding,source_id,version),
        UNIQUE(watch_id,check_id),
        FOREIGN KEY(watch_id,check_id) REFERENCES watch_checks(watch_id,check_id),
        FOREIGN KEY(principal_id,scope_id,vault_binding,watch_id)
          REFERENCES watches(principal_id,scope_id,vault_binding,watch_id),
        FOREIGN KEY(principal_id,scope_id,vault_binding,source_id,content_sha256)
          REFERENCES watch_bodies(principal_id,scope_id,vault_binding,source_id,content_sha256),
        CHECK((version=1)=(parent_version_id IS NULL))
      );

      CREATE TABLE watch_events (
        event_id TEXT PRIMARY KEY NOT NULL, watch_id TEXT NOT NULL, check_id TEXT NOT NULL,
        rule_version INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('content','rule','both','confirmed')),
        previous_version_id TEXT NOT NULL REFERENCES watch_versions(version_id),
        version_id TEXT NOT NULL REFERENCES watch_versions(version_id), created_at INTEGER NOT NULL,
        UNIQUE(watch_id,check_id), UNIQUE(watch_id,rule_version,event_id),
        FOREIGN KEY(watch_id,check_id) REFERENCES watch_checks(watch_id,check_id),
        FOREIGN KEY(watch_id,rule_version) REFERENCES watch_rules(watch_id,rule_version)
      );
      CREATE TABLE watch_reminders (
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, vault_binding TEXT NOT NULL, watch_id TEXT NOT NULL,
        rule_version INTEGER NOT NULL, event_id TEXT NOT NULL UNIQUE,
        todo_id TEXT NOT NULL UNIQUE REFERENCES personal_todos(todo_id), created_at INTEGER NOT NULL,
        PRIMARY KEY(principal_id,scope_id,vault_binding,watch_id,rule_version,event_id),
        FOREIGN KEY(principal_id,scope_id,vault_binding,watch_id)
          REFERENCES watches(principal_id,scope_id,vault_binding,watch_id),
        FOREIGN KEY(watch_id,rule_version,event_id) REFERENCES watch_events(watch_id,rule_version,event_id)
      ) WITHOUT ROWID;

      -- Revoking disclosure alone preserves local access. Losing a read grant
      -- or returning to the same Vault does not revive old references.
      CREATE TRIGGER watch_binding_changed AFTER UPDATE OF binding ON vault_policy
      WHEN old.binding IS NOT new.binding
      BEGIN
        UPDATE watches SET read_revoked=1
        WHERE principal_id=old.principal_id AND scope_id=old.scope_id AND vault_binding=old.binding;
      END;
      CREATE TRIGGER watch_scope_changed AFTER UPDATE OF scope_epoch,cancelled,allowed_principals_json ON scopes
      BEGIN
        UPDATE watches SET read_revoked=1 WHERE scope_id=new.scope_id AND (
          new.cancelled<>0 OR new.scope_epoch<>watches.scope_epoch OR NOT EXISTS (
            SELECT 1 FROM json_each(CASE WHEN json_valid(new.allowed_principals_json)
              THEN new.allowed_principals_json ELSE '[]' END)
            WHERE value=watches.principal_id
          )
        );
      END;
      PRAGMA user_version = 24;
    `);
  });
}
