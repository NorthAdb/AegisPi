import type { DatabaseSync } from "node:sqlite";
import type { withImmediateTx } from "./db.ts";

// ADR-0030. No INSERT ... SELECT from historical permissions, sources or audits.
export function migrateContinuity(db: DatabaseSync, tx: typeof withImmediateTx) {
  const version = () => db.prepare("PRAGMA user_version").get()?.user_version;
  if (version() === 26) return;
  tx(db, () => {
    if (version() === 26) return;
    if (version() !== 25) throw new Error("Continuity requires schema 25");
    db.exec(`
      CREATE TABLE directory_bindings (
        binding_id TEXT PRIMARY KEY, principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes,
        project_id TEXT, root TEXT NOT NULL CHECK(length(root)>0), entity TEXT NOT NULL CHECK(length(entity)>0),
        generation INTEGER NOT NULL CHECK(generation>0), detached_at INTEGER,
        FOREIGN KEY(project_id,principal_id,scope_id) REFERENCES projects(project_id,principal_id,scope_id),
        UNIQUE(binding_id,principal_id,scope_id)
      ) STRICT;
      CREATE UNIQUE INDEX active_project_root ON directory_bindings(project_id)
        WHERE project_id IS NOT NULL AND detached_at IS NULL;
      CREATE TRIGGER directory_revision BEFORE UPDATE ON directory_bindings
      WHEN NEW.generation<>OLD.generation+1 OR NEW.binding_id<>OLD.binding_id OR NEW.project_id IS NOT OLD.project_id
        OR NEW.principal_id<>OLD.principal_id OR NEW.scope_id<>OLD.scope_id
      BEGIN SELECT RAISE(ABORT,'invalid directory revision'); END;

      -- Each decision is independently revocable. A replacement always gets a new ID.
      CREATE TABLE continuity_grants (
        grant_id TEXT PRIMARY KEY, principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes,
        scope_epoch INTEGER NOT NULL CHECK(scope_epoch>0), project_id TEXT,
        binding_id TEXT, generation INTEGER CHECK(generation>0),
        operation TEXT NOT NULL CHECK(operation IN ('background','read','write','index','disclose','delegate','result')),
        purpose TEXT NOT NULL CHECK(purpose IN ('local','foreground','compaction')),
        read_id TEXT UNIQUE REFERENCES source_read_grants,
        disclosure_id TEXT UNIQUE REFERENCES model_disclosure_grants,
        account_digest TEXT, version_digest TEXT NOT NULL CHECK(length(version_digest)=64),
        include_future INTEGER NOT NULL CHECK(include_future IN (0,1)),
        exclusions TEXT NOT NULL CHECK(exclusions='ordinary-v1'),
        revision INTEGER NOT NULL CHECK(revision>0), created_at INTEGER NOT NULL,
        expires_at INTEGER CHECK(expires_at>created_at), revoked_at INTEGER,
        FOREIGN KEY(project_id,principal_id,scope_id) REFERENCES projects(project_id,principal_id,scope_id),
        FOREIGN KEY(binding_id,principal_id,scope_id) REFERENCES directory_bindings(binding_id,principal_id,scope_id),
        CHECK((binding_id IS NULL)=(generation IS NULL)),
        CHECK((operation='background')=(binding_id IS NULL)),
        CHECK(operation NOT IN ('background','delegate','result') OR project_id IS NOT NULL),
        CHECK((operation IN ('background','disclose','result'))=(disclosure_id IS NOT NULL)),
        CHECK((purpose='local')=(disclosure_id IS NULL)),
        CHECK((operation IN ('read','write','index'))=(read_id IS NOT NULL)),
        CHECK((operation='delegate')=(account_digest IS NOT NULL)),
        CHECK(account_digest IS NULL OR length(account_digest)=64),
        CHECK(operation<>'result' OR purpose='foreground')
      ) STRICT;
      CREATE INDEX continuity_project ON continuity_grants(project_id,operation) WHERE revoked_at IS NULL;
      CREATE INDEX continuity_directory ON continuity_grants(binding_id) WHERE revoked_at IS NULL;
      CREATE TRIGGER continuity_binding BEFORE INSERT ON continuity_grants
      WHEN NEW.binding_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM directory_bindings WHERE binding_id=NEW.binding_id AND project_id IS NEW.project_id
          AND generation=NEW.generation AND detached_at IS NULL
      ) BEGIN SELECT RAISE(ABORT,'invalid directory binding'); END;
      CREATE TRIGGER continuity_fixed BEFORE UPDATE OF grant_id,principal_id,scope_id,scope_epoch,
        project_id,binding_id,generation,operation,purpose,read_id,disclosure_id,account_digest,
        version_digest,include_future,exclusions,revision,created_at,expires_at ON continuity_grants
      BEGIN SELECT RAISE(ABORT,'replace grant instead'); END;
      CREATE TRIGGER continuity_revoked BEFORE UPDATE OF revoked_at ON continuity_grants
      WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
      BEGIN SELECT RAISE(ABORT,'grant already revoked'); END;
      CREATE TRIGGER directory_changed AFTER UPDATE ON directory_bindings BEGIN
        UPDATE continuity_grants SET revoked_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
          WHERE binding_id=OLD.binding_id AND revoked_at IS NULL;
      END;
      CREATE TRIGGER project_closed AFTER UPDATE OF status ON projects WHEN NEW.status='archived' BEGIN
        UPDATE continuity_grants SET revoked_at=NEW.updated_at WHERE project_id=OLD.project_id AND revoked_at IS NULL;
      END;
      CREATE TRIGGER scope_changed AFTER UPDATE ON scopes WHEN NEW.scope_epoch<>OLD.scope_epoch
        OR NEW.cancelled=1 OR NEW.allowed_principals_json<>OLD.allowed_principals_json BEGIN
        UPDATE continuity_grants SET revoked_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
          WHERE scope_id=OLD.scope_id AND revoked_at IS NULL;
      END;
      PRAGMA user_version=26;
    `);
  });
}
