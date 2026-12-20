import type { DatabaseSync } from "node:sqlite";
import type { withImmediateTx } from "./db.ts";

// ADR-0024. No inferred owners or delivery evidence for historical holds.
export function migrateProjects(db: DatabaseSync, transaction: typeof withImmediateTx) {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() === 25) return;
  transaction(db, () => {
    if (version() === 25) return;
    if (version() !== 24) throw new Error("Project migration requires schema 24");
    db.exec(`
      ALTER TABLE budget_reservations ADD COLUMN principal_id TEXT;
      ALTER TABLE budget_reservations ADD COLUMN scope_id TEXT;
      ALTER TABLE budget_reservations ADD COLUMN root_conversation_id TEXT;
      ALTER TABLE budget_reservations ADD COLUMN usage_kind TEXT CHECK(usage_kind IN ('model','local'));
      ALTER TABLE budget_reservations ADD COLUMN send_evidence TEXT
        CHECK(send_evidence IS NULL OR (send_evidence IN ('response','provider_receipt') AND usage_kind IS 'model'));
      CREATE INDEX usage_day ON budget_reservations(principal_id,charge_day,zone);
      CREATE INDEX usage_root ON budget_reservations(principal_id,runtime_epoch,root_conversation_id,scope_id);

      -- One excerpt can be reused for more than one failed link, even without a project.
      CREATE TABLE cognitive_supplements (
        failed_item_id TEXT NOT NULL REFERENCES cognitive_items,
        excerpt_id TEXT NOT NULL REFERENCES cognitive_items,
        created_at INTEGER NOT NULL,
        CHECK(failed_item_id<>excerpt_id),
        PRIMARY KEY(failed_item_id,excerpt_id)
      ) STRICT;
      CREATE INDEX supplement_origin ON cognitive_supplements(excerpt_id);

      CREATE TABLE projects (
        project_id TEXT PRIMARY KEY, principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes,
        vault_binding TEXT, name TEXT NOT NULL CHECK(length(trim(name))>0), goal TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
        alerts_enabled INTEGER NOT NULL DEFAULT 1 CHECK(alerts_enabled IN (0,1)),
        state_revision INTEGER NOT NULL DEFAULT 1 CHECK(state_revision>0),
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        UNIQUE(project_id,principal_id,scope_id), UNIQUE(project_id,vault_binding)
      ) STRICT;
      CREATE INDEX projects_owner ON projects(principal_id,scope_id,status,updated_at DESC);
      CREATE TRIGGER project_revision BEFORE UPDATE ON projects
      WHEN NEW.state_revision<>OLD.state_revision+1 OR NEW.project_id<>OLD.project_id
        OR NEW.principal_id<>OLD.principal_id OR NEW.scope_id<>OLD.scope_id
        OR (OLD.vault_binding IS NOT NULL AND NEW.vault_binding IS NOT OLD.vault_binding)
      BEGIN SELECT RAISE(ABORT,'invalid project revision or owner'); END;

      CREATE TABLE project_receipts (
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, receipt TEXT NOT NULL,
        intent_hash TEXT NOT NULL CHECK(length(intent_hash)=64),
        project_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
        action TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY(principal_id,scope_id,receipt),
        FOREIGN KEY(project_id,principal_id,scope_id) REFERENCES projects(project_id,principal_id,scope_id)
      ) STRICT;
      CREATE INDEX project_timeline ON project_receipts(project_id,revision);

      CREATE TABLE project_entries (
        project_id TEXT NOT NULL REFERENCES projects, entry_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK(version>0), previous_version INTEGER,
        revision INTEGER NOT NULL CHECK(revision>0),
        kind TEXT NOT NULL CHECK(kind IN ('progress','decision','constraint','pending','next')),
        status TEXT NOT NULL CHECK(status IN ('proposed','confirmed','superseded','abandoned')),
        origin TEXT NOT NULL CHECK(origin IN ('external_claim','personal_judgment','plan','implemented','project_verified')),
        body TEXT NOT NULL CHECK(length(trim(body))>0), reason TEXT, conditions TEXT,
        match_json TEXT CHECK(match_json IS NULL OR (kind='decision' AND json_valid(match_json) AND json_type(match_json)='object')),
        created_at INTEGER NOT NULL,
        PRIMARY KEY(project_id,entry_id,version),
        CHECK(previous_version IS CASE WHEN version>1 THEN version-1 END),
        FOREIGN KEY(project_id,entry_id,previous_version) REFERENCES project_entries
      ) STRICT;
      CREATE INDEX project_entry_revision ON project_entries(project_id,revision);
      CREATE TRIGGER project_entry_fixed BEFORE UPDATE ON project_entries
        BEGIN SELECT RAISE(ABORT,'append a new entry version'); END;
      CREATE TRIGGER project_entry_history BEFORE DELETE ON project_entries
        BEGIN SELECT RAISE(ABORT,'retain entry history'); END;

      CREATE TABLE project_sources (
        link_id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects,
        entry_id TEXT, entry_version INTEGER, vault_binding TEXT,
        kind TEXT NOT NULL CHECK(kind IN ('conversation','material','wiki','research','watch','manual')),
        source_id TEXT NOT NULL, version_ref TEXT NOT NULL, runtime_epoch TEXT REFERENCES runtime_epochs,
        linked_at INTEGER NOT NULL, detached_at INTEGER,
        CHECK((entry_id IS NULL)=(entry_version IS NULL)),
        CHECK(kind<>'conversation' OR runtime_epoch IS NOT NULL),
        CHECK(kind NOT IN ('material','wiki','watch') OR vault_binding IS NOT NULL),
        FOREIGN KEY(project_id,vault_binding) REFERENCES projects(project_id,vault_binding),
        FOREIGN KEY(project_id,entry_id,entry_version) REFERENCES project_entries,
        UNIQUE(project_id,link_id)
      ) STRICT;
      CREATE UNIQUE INDEX project_session ON project_sources(runtime_epoch,source_id)
        WHERE kind='conversation' AND detached_at IS NULL AND entry_id IS NULL;
      CREATE INDEX project_source_lookup ON project_sources(project_id,entry_id,entry_version,detached_at);
      CREATE INDEX project_source_reverse ON project_sources(kind,source_id,version_ref);

      CREATE TABLE project_impacts (
        project_id TEXT NOT NULL, impact_id TEXT NOT NULL, entry_id TEXT NOT NULL, entry_version INTEGER NOT NULL,
        topic TEXT NOT NULL, occurrence TEXT NOT NULL, level INTEGER NOT NULL CHECK(level IN (1,2)),
        reason TEXT NOT NULL, created_at INTEGER NOT NULL,
        disposition TEXT NOT NULL DEFAULT 'open' CHECK(disposition IN ('open','kept','ignored','replaced','invalid')),
        handled_at INTEGER, CHECK((disposition='open')=(handled_at IS NULL)),
        PRIMARY KEY(project_id,impact_id),
        UNIQUE(project_id,entry_id,entry_version,topic,occurrence),
        FOREIGN KEY(project_id,entry_id,entry_version) REFERENCES project_entries
      ) STRICT;
      CREATE INDEX project_alerts ON project_impacts(project_id,disposition,level DESC,created_at DESC);
      -- A silent observation still advances processing. Multiple observations may support one card.
      CREATE TABLE project_observations (
        project_id TEXT NOT NULL, event_id TEXT NOT NULL, link_id TEXT NOT NULL,
        impact_id TEXT, start_byte INTEGER, end_byte INTEGER, processed_at INTEGER NOT NULL,
        PRIMARY KEY(project_id,event_id,link_id),
        CHECK(impact_id IS NULL OR (start_byte IS NOT NULL AND end_byte IS NOT NULL AND start_byte>=0 AND end_byte>start_byte)),
        FOREIGN KEY(project_id,link_id) REFERENCES project_sources(project_id,link_id),
        FOREIGN KEY(project_id,impact_id) REFERENCES project_impacts
      ) STRICT;
      CREATE INDEX project_evidence ON project_observations(project_id,impact_id);
      PRAGMA user_version=25;
    `);
  });
}
