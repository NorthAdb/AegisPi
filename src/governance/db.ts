import { migrateContinuity } from "./continuity-schema.ts";
import { migrateProjects } from "./project-schema.ts";
import { migrateWatches } from "./watch-schema.ts";
import { migrateResearch } from "./research-schema.ts";
import { migrateWikiRevisions } from "./wiki-revision-schema.ts";
import { migrateWikiIndex } from "./wiki-index-schema.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

export interface GovDbPragmas {
  journalMode: string;
  synchronous: number;
  foreignKeys: number;
  busyTimeout: number;
  sqliteVersion: string;
}

export const GOV_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS runtime_epochs (
  runtime_epoch TEXT PRIMARY KEY NOT NULL,
  trace_identity TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','RETIRED')),
  created_at INTEGER NOT NULL DEFAULT 0,
  retired_at INTEGER,
  retire_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_epoch
  ON runtime_epochs(status) WHERE status='ACTIVE';

CREATE TABLE IF NOT EXISTS paired_manifest (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK(singleton_id = 1),
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  trace_identity TEXT NOT NULL,
  anchor_conversation_id TEXT NOT NULL,
  last_trace_watermark INTEGER NOT NULL DEFAULT 0 CHECK(last_trace_watermark >= 0),
  last_change_counter INTEGER NOT NULL DEFAULT 0 CHECK(last_change_counter >= 0),
  known_pi_task_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scopes (
  scope_id TEXT PRIMARY KEY NOT NULL,
  scope_epoch INTEGER NOT NULL CHECK(scope_epoch > 0),
  policy_version INTEGER NOT NULL CHECK(policy_version > 0),
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0,1)),
  allowed_principals_json TEXT NOT NULL DEFAULT '[]',
  allowed_tools_json TEXT NOT NULL DEFAULT '[]',
  allowed_targets_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS sessions (
  token_digest TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS proposals (
  proposal_id TEXT PRIMARY KEY NOT NULL,
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  tool_task_id TEXT NOT NULL,
  call_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  tool_name TEXT NOT NULL,
  target TEXT NOT NULL,
  head_rev INTEGER NOT NULL CHECK(head_rev > 0),
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0,1)),
  created_at INTEGER NOT NULL,
  UNIQUE(runtime_epoch, conversation_id, tool_task_id, call_id)
);

CREATE TABLE IF NOT EXISTS draft_revisions (
  proposal_id TEXT NOT NULL REFERENCES proposals(proposal_id),
  revision INTEGER NOT NULL CHECK(revision > 0),
  canonical_snapshot TEXT NOT NULL,
  action_hash TEXT NOT NULL,
  scope_epoch INTEGER NOT NULL,
  policy_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(proposal_id, revision)
);

CREATE TABLE IF NOT EXISTS approvals (
  approval_id TEXT PRIMARY KEY NOT NULL,
  proposal_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  nonce_digest TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('PENDING','APPROVED','REJECTED','EXPIRED','SUPERSEDED')),
  principal_id TEXT,
  decision_key TEXT,
  decision_digest TEXT,
  receipt TEXT,
  decided_at INTEGER,
  UNIQUE(proposal_id, revision),
  UNIQUE(principal_id, decision_key),
  FOREIGN KEY(proposal_id, revision) REFERENCES draft_revisions(proposal_id, revision)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_approval
  ON approvals(proposal_id) WHERE state='PENDING';

CREATE TABLE IF NOT EXISTS approval_challenges (
  approval_id TEXT PRIMARY KEY NOT NULL REFERENCES approvals(approval_id),
  nonce_value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS effects (
  effect_id TEXT PRIMARY KEY NOT NULL,
  approval_id TEXT NOT NULL UNIQUE REFERENCES approvals(approval_id),
  state TEXT NOT NULL CHECK(state IN ('READY','SUBMITTING','SUCCEEDED','FAILED','UNKNOWN','QUARANTINED')),
  claimed_at INTEGER,
  receipt_ref TEXT,
  reason TEXT,
  reconciled_by TEXT,
  reconciled_at INTEGER,
  reconcile_evidence TEXT
);

CREATE TABLE IF NOT EXISTS signal_outbox (
  approval_id TEXT PRIMARY KEY NOT NULL REFERENCES approvals(approval_id),
  signal_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK(state IN ('PENDING','ACKED','ISOLATED')),
  sdk_result TEXT,
  reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS budget_accounts (
  account_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('TASK','DAY')),
  limit_mu INTEGER NOT NULL CHECK(limit_mu >= 0),
  held_mu INTEGER NOT NULL CHECK(held_mu >= 0),
  charged_mu INTEGER NOT NULL CHECK(charged_mu >= 0),
  frozen INTEGER NOT NULL DEFAULT 0 CHECK(frozen IN (0,1))
);

CREATE TABLE IF NOT EXISTS budget_reservations (
  request_id TEXT PRIMARY KEY NOT NULL,
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  owner_task_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  task_account TEXT NOT NULL REFERENCES budget_accounts(account_id),
  day_account TEXT NOT NULL REFERENCES budget_accounts(account_id),
  charge_day TEXT NOT NULL,
  zone TEXT NOT NULL,
  binding_json TEXT NOT NULL,
  upper_mu INTEGER NOT NULL CHECK(upper_mu >= 0),
  actual_mu INTEGER CHECK(actual_mu >= 0),
  reserved_at INTEGER NOT NULL,
  settle_due_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('HELD','SETTLED','RELEASED','CHARGED_BOUND')),
  CHECK(task_account <> day_account)
);

CREATE TABLE IF NOT EXISTS audit_events (
  seq INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  event_key TEXT NOT NULL,
  event_type TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  evidence_ref TEXT,
  delta_mu INTEGER,
  details_json TEXT,
  UNIQUE(entity_type, entity_id, event_key)
);

CREATE TABLE IF NOT EXISTS conversation_scopes (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  principal_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(runtime_epoch, conversation_id)
);

CREATE TABLE IF NOT EXISTS budget_task_bindings (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  binding_kind TEXT NOT NULL CHECK(binding_kind IN ('PI_TASK','CONVERSATION')),
  binding_key TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  owner_task_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('router','worker','compaction','summary','classify')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(runtime_epoch, binding_kind, binding_key)
);

CREATE TABLE IF NOT EXISTS chat_commands (
  command_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  content_digest TEXT NOT NULL,
  content_preview TEXT NOT NULL,
  pi_request_id TEXT NOT NULL UNIQUE,
  submission_id INTEGER,
  status TEXT NOT NULL CHECK(status IN ('REGISTERED','ADMITTED','PENDING_RECONCILE','FAILED')),
  reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(principal_id, runtime_epoch, conversation_id, chat_key)
);

CREATE TABLE IF NOT EXISTS source_read_grants (
  grant_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  source_type TEXT NOT NULL CHECK(source_type IN ('memory','imap','github_mcp','workspace_write','skill')),
  resource_id TEXT NOT NULL,
  operations_json TEXT NOT NULL DEFAULT '[]',
  constraints_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS model_disclosure_grants (
  grant_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  base_url TEXT NOT NULL,
  slot_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS conversation_sources (
  record_id TEXT PRIMARY KEY NOT NULL,
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  version_ref TEXT NOT NULL,
  title TEXT NOT NULL,
  content_digest TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  parent_source_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_server_pins (
  server_id TEXT PRIMARY KEY NOT NULL,
  executable_path TEXT NOT NULL,
  executable_sha256 TEXT NOT NULL,
  command TEXT NOT NULL DEFAULT '',
  args_json TEXT NOT NULL DEFAULT '[]',
  read_only_mode INTEGER NOT NULL DEFAULT 1 CHECK(read_only_mode IN (0,1)),
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_tool_pins (
  server_id TEXT NOT NULL REFERENCES mcp_server_pins(server_id),
  tool_name TEXT NOT NULL,
  schema_sha256 TEXT NOT NULL,
  observed_schema_sha256 TEXT,
  canonical_def_json TEXT NOT NULL,
  present_in_last_list INTEGER NOT NULL DEFAULT 1 CHECK(present_in_last_list IN (0,1)),
  state TEXT NOT NULL CHECK(state IN ('APPROVED','QUARANTINED','REVOKED')),
  reason TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(server_id, tool_name)
);

CREATE TABLE IF NOT EXISTS memory_notes (
  note_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  domain TEXT NOT NULL,
  tier TEXT NOT NULL CHECK(tier IN ('L0','L1','L2')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  content_digest TEXT NOT NULL,
  expires_at INTEGER,
  deleted_at INTEGER,
  quarantined INTEGER NOT NULL DEFAULT 0 CHECK(quarantined IN (0,1)),
  quarantine_reasons_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS memory_notes_fts USING fts5(
  note_id UNINDEXED,
  title,
  body
);

CREATE TABLE IF NOT EXISTS memory_refs (
  from_note_id TEXT NOT NULL REFERENCES memory_notes(note_id),
  to_note_id TEXT NOT NULL REFERENCES memory_notes(note_id),
  relation TEXT NOT NULL DEFAULT 'references',
  PRIMARY KEY(from_note_id, to_note_id)
);

CREATE TABLE IF NOT EXISTS memory_tombstones (
  note_id TEXT PRIMARY KEY NOT NULL,
  deleted_at INTEGER NOT NULL,
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS managed_file_imports (
  import_id TEXT PRIMARY KEY NOT NULL,
  logical_key TEXT NOT NULL UNIQUE,
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  target_rel_path TEXT NOT NULL,
  base_sha256 TEXT,
  artifact_sha256 TEXT NOT NULL,
  artifact_bytes INTEGER NOT NULL,
  volume_name TEXT NOT NULL,
  container_id TEXT,
  state TEXT NOT NULL CHECK(state IN ('PREPARED','INSTALLED','CONFLICT_SAVED','REJECTED','PENDING_RECONCILE')),
  conflict_rel_path TEXT,
  install_count INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  parent_source_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_frozen_snapshots (
  snapshot_key TEXT PRIMARY KEY NOT NULL,
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  snapshot_id TEXT NOT NULL,
  snapshot_dir TEXT NOT NULL,
  baselines_json TEXT NOT NULL,
  authorized_paths_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS worker_execution_roots (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  worker_conversation_id TEXT NOT NULL,
  parent_conversation_id TEXT NOT NULL,
  execution_root_task_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (runtime_epoch, worker_conversation_id)
);

CREATE TABLE IF NOT EXISTS approval_rules (
  rule_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  tool_name TEXT NOT NULL,
  tier INTEGER NOT NULL CHECK(tier IN (1)),
  target_pattern TEXT NOT NULL,
  action_summary TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoke_reason TEXT
);

CREATE TABLE IF NOT EXISTS skills (
  skill_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  summary TEXT NOT NULL,
  active_version INTEGER NOT NULL CHECK(active_version > 0),
  state TEXT NOT NULL CHECK(state IN ('ACTIVE','REVOKED')),
  revoked_at INTEGER,
  revoke_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS skill_versions (
  skill_id TEXT NOT NULL REFERENCES skills(skill_id),
  version INTEGER NOT NULL CHECK(version > 0),
  summary TEXT NOT NULL,
  body TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  scripts_json TEXT NOT NULL DEFAULT '[]',
  reviewed_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(skill_id, version)
);

CREATE TABLE IF NOT EXISTS conversation_skill_locks (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  skill_set_hash TEXT NOT NULL,
  locked_skills_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(runtime_epoch, conversation_id)
);

CREATE TABLE IF NOT EXISTS routines (
  routine_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  timezone TEXT NOT NULL,
  schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('once','daily','weekly')),
  schedule_json TEXT NOT NULL,
  skip_condition_json TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  next_run_utc_ms INTEGER,
  last_run_utc_ms INTEGER,
  last_status TEXT,
  last_result_summary TEXT,
  last_result_trigger_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS routine_triggers (
  trigger_id TEXT PRIMARY KEY NOT NULL,
  routine_id TEXT NOT NULL REFERENCES routines(routine_id),
  scheduled_instant_utc INTEGER NOT NULL,
  correlation_key TEXT NOT NULL UNIQUE,
  conversation_id TEXT,
  pi_request_id TEXT,
  submission_id INTEGER,
  state TEXT NOT NULL CHECK(state IN ('REGISTERED','ADMITTED','SUCCEEDED','FAILED','SKIPPED','PENDING_RECONCILE')),
  reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(routine_id, scheduled_instant_utc)
);
`;

export function openGovernanceDb(dbPath: string): { db: DatabaseSync; pragmas: GovDbPragmas } {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (Number(db.prepare("PRAGMA user_version").get()?.user_version) > 26) {
    db.close();
    throw new Error("Unsupported governance schema");
  }
  const isMemory = dbPath === ":memory:";

  if (!isMemory) {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA synchronous = FULL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  const journalRow = db.prepare("PRAGMA journal_mode;").get() as { journal_mode: string };
  const syncRow = db.prepare("PRAGMA synchronous;").get() as { synchronous: number };
  const fkRow = db.prepare("PRAGMA foreign_keys;").get() as { foreign_keys: number };
  const busyRow = db.prepare("PRAGMA busy_timeout;").get() as { timeout: number };
  const verRow = db.prepare("SELECT sqlite_version() AS v;").get() as { v: string };

  if (!isMemory && journalRow.journal_mode.toLowerCase() !== "wal") {
    db.close();
    throw new Error(`Governance DB failed WAL check: got ${journalRow.journal_mode}`);
  }
  if (syncRow.synchronous !== 2) {
    db.close();
    throw new Error(`Governance DB failed synchronous=FULL check: got ${syncRow.synchronous}`);
  }
  if (fkRow.foreign_keys !== 1) {
    db.close();
    throw new Error(`Governance DB failed foreign_keys=ON check: got ${fkRow.foreign_keys}`);
  }

  try {
    db.exec(GOV_SCHEMA_SQL);
    migrateGovernanceSchema(db);
    migrateStageThreeSchema(db);
    migrateTodoReminderSchema(db);
    migrateDreamingEnhancement(db);
    migrateShadowBatches(db);
    migrateConversationManagement(db);
    migrateAttachmentsAndCustomMcp(db);
    migrateBudgetTokenUsage(db);
    migrateRoutinePrechecks(db);
    migrateCognitiveSchema(db);
    migrateVaultAuthority(db);
    migrateWikiIndex(db, withImmediateTx);
    migrateWikiRevisions(db, withImmediateTx);
    migrateResearch(db, withImmediateTx);
    migrateWatches(db, withImmediateTx);
    migrateProjects(db, withImmediateTx);
    migrateContinuity(db, withImmediateTx);
    withImmediateTx(db, () => {
      const dismissed = db.prepare("PRAGMA table_info(cognitive_items)").all().some((column) => column.name === "dismissed_at");
      if (!dismissed) db.exec("ALTER TABLE cognitive_items ADD COLUMN dismissed_at INTEGER DEFAULT NULL");
    });
  } catch (error) {
    db.close();
    throw error;
  }

  return {
    db,
    pragmas: {
      journalMode: journalRow.journal_mode,
      synchronous: syncRow.synchronous,
      foreignKeys: fkRow.foreign_keys,
      busyTimeout: busyRow.timeout,
      sqliteVersion: verRow.v,
    },
  };
}

function migrateGovernanceSchema(db: DatabaseSync): void {
  // Migration 1: Upgrade legacy conversation_scopes(conversation_id PK) -> PRIMARY KEY(runtime_epoch, conversation_id)
  const scopeCols = db.prepare("PRAGMA table_info(conversation_scopes);").all() as Array<{
    name: string;
    pk: number;
  }>;
  const pkCols = scopeCols
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name);
  const hasCompositeEpochPk =
    pkCols.length === 2 && pkCols[0] === "runtime_epoch" && pkCols[1] === "conversation_id";

  if (!hasCompositeEpochPk) {
    withImmediateTx(db, () => {
      // Re-check inside IMMEDIATE tx for concurrency safety
      const recheckCols = db.prepare("PRAGMA table_info(conversation_scopes);").all() as Array<{
        name: string;
        pk: number;
      }>;
      const recheckPk = recheckCols
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name);
      if (recheckPk.length === 2 && recheckPk[0] === "runtime_epoch" && recheckPk[1] === "conversation_id") {
        return;
      }

      db.exec(`
        CREATE TABLE conversation_scopes__migrated (
          runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
          conversation_id TEXT NOT NULL,
          scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
          principal_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY(runtime_epoch, conversation_id)
        );
        INSERT INTO conversation_scopes__migrated (
          runtime_epoch, conversation_id, scope_id, principal_id, created_at
        )
        SELECT runtime_epoch, conversation_id, scope_id, principal_id, created_at
          FROM conversation_scopes;
        DROP TABLE conversation_scopes;
        ALTER TABLE conversation_scopes__migrated RENAME TO conversation_scopes;
      `);

      const migratedRows = (
        db.prepare("SELECT count(*) AS n FROM conversation_scopes").get() as { n: number }
      ).n;

      writeAuditEvent(db, {
        entityType: "schema_migration",
        entityId: "conversation_scopes",
        eventKey: "migrate:conversation_scopes_epoch_pk:v2",
        eventType: "schema_migrated",
        occurredAt: Date.now(),
        details: {
          previousPk: recheckPk,
          newPk: ["runtime_epoch", "conversation_id"],
          migratedRows,
        },
      });
    });
  }

  // Migration 2: Provably backfill missing runtimeEpoch on legacy budget_denial audit rows.
  // Any row whose epoch cannot be uniquely proven is left untouched in audit_events (internal audit)
  // and strictly excluded from epoch-scoped snapshots and SSE streams.
  const denialRows = db
    .prepare(
      `SELECT seq, occurred_at, details_json
         FROM audit_events
        WHERE entity_type = 'budget_denial' AND event_type = 'budget_denied'
        ORDER BY seq ASC`,
    )
    .all() as Array<{ seq: number; occurred_at: number; details_json: string | null }>;

  const legacyDenials: Array<{ seq: number; occurredAt: number; parsed: Record<string, unknown> }> = [];
  for (const row of denialRows) {
    if (!row.details_json) continue;
    try {
      const parsed = JSON.parse(row.details_json) as Record<string, unknown>;
      if (typeof parsed["runtimeEpoch"] !== "string" || parsed["runtimeEpoch"].length === 0) {
        legacyDenials.push({ seq: row.seq, occurredAt: row.occurred_at, parsed });
      }
    } catch {
      // ignore malformed JSON
    }
  }

  if (legacyDenials.length > 0) {
    withImmediateTx(db, () => {
      const epochs = db
        .prepare("SELECT runtime_epoch, created_at, retired_at, status FROM runtime_epochs")
        .all() as Array<{
        runtime_epoch: string;
        created_at: number;
        retired_at: number | null;
        status: string;
      }>;

      const backfilledSeqs: number[] = [];
      let skippedUnprovableCount = 0;

      for (const item of legacyDenials) {
        const convId =
          typeof item.parsed["conversationId"] === "string" && item.parsed["conversationId"].length > 0
            ? item.parsed["conversationId"]
            : null;
        if (!convId) {
          skippedUnprovableCount++;
          continue;
        }

        // 1. Conversation must map to a unique runtime_epoch in conversation_scopes
        const scopeEpochRows = db
          .prepare("SELECT DISTINCT runtime_epoch FROM conversation_scopes WHERE conversation_id = ?")
          .all(convId) as Array<{ runtime_epoch: string }>;
        if (scopeEpochRows.length !== 1) {
          skippedUnprovableCount++;
          continue;
        }
        const candidateEpoch = scopeEpochRows[0]!.runtime_epoch;

        // 2. Active epoch time window at occurred_at must uniquely match candidateEpoch
        const coveringEpochs = epochs.filter(
          (ep) =>
            ep.created_at <= item.occurredAt &&
            (ep.retired_at === null || item.occurredAt <= ep.retired_at),
        );
        if (coveringEpochs.length !== 1 || coveringEpochs[0]!.runtime_epoch !== candidateEpoch) {
          skippedUnprovableCount++;
          continue;
        }

        // 3. Existing budget_task_bindings / budget_reservations for (convId, ownerTaskId) must not contradict candidateEpoch
        const ownerTaskId =
          typeof item.parsed["ownerTaskId"] === "string" && item.parsed["ownerTaskId"].length > 0
            ? item.parsed["ownerTaskId"]
            : null;
        if (ownerTaskId) {
          const bindingEpochs = db
            .prepare(
              "SELECT DISTINCT runtime_epoch FROM budget_task_bindings WHERE conversation_id = ? AND owner_task_id = ?",
            )
            .all(convId, ownerTaskId) as Array<{ runtime_epoch: string }>;
          if (bindingEpochs.some((b) => b.runtime_epoch !== candidateEpoch)) {
            skippedUnprovableCount++;
            continue;
          }
          const reservationEpochs = db
            .prepare(
              "SELECT DISTINCT runtime_epoch FROM budget_reservations WHERE conversation_id = ? AND owner_task_id = ?",
            )
            .all(convId, ownerTaskId) as Array<{ runtime_epoch: string }>;
          if (reservationEpochs.some((r) => r.runtime_epoch !== candidateEpoch)) {
            skippedUnprovableCount++;
            continue;
          }
        }

        const updatedDetails: Record<string, unknown> = {
          ...item.parsed,
          runtimeEpoch: candidateEpoch,
          runtimeEpochBackfilled: true,
        };
        db.prepare("UPDATE audit_events SET details_json = ? WHERE seq = ?").run(
          JSON.stringify(updatedDetails),
          item.seq,
        );
        backfilledSeqs.push(item.seq);
      }

      if (backfilledSeqs.length > 0) {
        writeAuditEvent(db, {
          entityType: "schema_migration",
          entityId: "budget_denial_runtime_epoch",
          eventKey: `backfill:budget_denial_runtime_epoch:${backfilledSeqs.join(",")}`,
          eventType: "audit_backfilled",
          occurredAt: Date.now(),
          details: {
            backfilledCount: backfilledSeqs.length,
            backfilledSeqs,
            skippedUnprovableCount,
          },
        });
      }
    });
  }

  // Migration 3 (W2-R2-M1): Unconditionally & idempotently add pinned launch command/args columns
  // to older mcp_server_pins tables regardless of whether Migration 2 had rows to backfill!
  const mcpCols = db.prepare("PRAGMA table_info(mcp_server_pins);").all() as Array<{ name: string }>;
  const mcpColNames = new Set(mcpCols.map((c) => c.name));
  if (!mcpColNames.has("command")) {
    db.exec("ALTER TABLE mcp_server_pins ADD COLUMN command TEXT NOT NULL DEFAULT '';");
  }
  if (!mcpColNames.has("args_json")) {
    db.exec("ALTER TABLE mcp_server_pins ADD COLUMN args_json TEXT NOT NULL DEFAULT '[]';");
  }

  // Migration 4 (W2-S3): Ensure durable run-level frozen snapshot index exists on all legacy DBs
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_frozen_snapshots (
      snapshot_key TEXT PRIMARY KEY NOT NULL,
      runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
      snapshot_id TEXT NOT NULL,
      snapshot_dir TEXT NOT NULL,
      baselines_json TEXT NOT NULL,
      authorized_paths_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
  `);

  // Migration 5 (W2-S3): Persist delegated Worker -> parent execution_root_task_id binding across restarts
  db.exec(`
    CREATE TABLE IF NOT EXISTS worker_execution_roots (
      runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
      worker_conversation_id TEXT NOT NULL,
      parent_conversation_id TEXT NOT NULL,
      execution_root_task_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (runtime_epoch, worker_conversation_id)
    );
  `);

  // Migration 6 (Stage 2): Forward-only tables for Tier 1 remembered rules, 3-level Skills, and idempotent Routines
  db.exec(`
    CREATE TABLE IF NOT EXISTS approval_rules (
      rule_id TEXT PRIMARY KEY NOT NULL,
      principal_id TEXT NOT NULL,
      scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
      tool_name TEXT NOT NULL,
      tier INTEGER NOT NULL CHECK(tier IN (1)),
      target_pattern TEXT NOT NULL,
      action_summary TEXT NOT NULL DEFAULT '',
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER,
      revoke_reason TEXT
    );
    CREATE TABLE IF NOT EXISTS skills (
      skill_id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      summary TEXT NOT NULL,
      active_version INTEGER NOT NULL CHECK(active_version > 0),
      state TEXT NOT NULL CHECK(state IN ('ACTIVE','REVOKED')),
      revoked_at INTEGER,
      revoke_reason TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS skill_versions (
      skill_id TEXT NOT NULL REFERENCES skills(skill_id),
      version INTEGER NOT NULL CHECK(version > 0),
      summary TEXT NOT NULL,
      body TEXT NOT NULL,
      body_sha256 TEXT NOT NULL,
      scripts_json TEXT NOT NULL DEFAULT '[]',
      reviewed_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(skill_id, version)
    );
    CREATE TABLE IF NOT EXISTS conversation_skill_locks (
      runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
      conversation_id TEXT NOT NULL,
      skill_set_hash TEXT NOT NULL,
      locked_skills_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(runtime_epoch, conversation_id)
    );
    CREATE TABLE IF NOT EXISTS routines (
      routine_id TEXT PRIMARY KEY NOT NULL,
      principal_id TEXT NOT NULL,
      scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      timezone TEXT NOT NULL,
      schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('once','daily','weekly')),
      schedule_json TEXT NOT NULL,
      skip_condition_json TEXT,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      next_run_utc_ms INTEGER,
      last_run_utc_ms INTEGER,
      last_status TEXT,
      last_result_summary TEXT,
      last_result_trigger_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS routine_triggers (
      trigger_id TEXT PRIMARY KEY NOT NULL,
      routine_id TEXT NOT NULL REFERENCES routines(routine_id),
      scheduled_instant_utc INTEGER NOT NULL,
      correlation_key TEXT NOT NULL UNIQUE,
      conversation_id TEXT,
      pi_request_id TEXT,
      submission_id INTEGER,
      state TEXT NOT NULL CHECK(state IN ('REGISTERED','ADMITTED','SUCCEEDED','FAILED','SKIPPED','PENDING_RECONCILE')),
      reason TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(routine_id, scheduled_instant_utc)
    );
  `);

  // Migration 7 (Stage 2): Forward-only extension of source_read_grants.source_type CHECK constraint to include 'skill'
  const srgDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'source_read_grants'")
    .get() as { sql?: string } | undefined;
  if (srgDef?.sql && !srgDef.sql.includes("'skill'")) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE source_read_grants_v7 (
        grant_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        source_type TEXT NOT NULL CHECK(source_type IN ('memory','imap','github_mcp','workspace_write','skill')),
        resource_id TEXT NOT NULL,
        operations_json TEXT NOT NULL DEFAULT '[]',
        constraints_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        revoked_at INTEGER
      );
      INSERT INTO source_read_grants_v7 SELECT * FROM source_read_grants;
      DROP TABLE source_read_grants;
      ALTER TABLE source_read_grants_v7 RENAME TO source_read_grants;
      COMMIT;
    `);
  }

  // Migration 8 (Stage 2 S2-P0-3): Track latest observed_schema_sha256 & live presence on mcp_tool_pins
  const mcpToolCols = (
    db.prepare("PRAGMA table_info(mcp_tool_pins)").all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (mcpToolCols.length > 0 && !mcpToolCols.includes("observed_schema_sha256")) {
    db.exec(`ALTER TABLE mcp_tool_pins ADD COLUMN observed_schema_sha256 TEXT;`);
    if (mcpToolCols.includes("schema_sha256")) {
      db.exec(`UPDATE mcp_tool_pins SET observed_schema_sha256 = schema_sha256 WHERE observed_schema_sha256 IS NULL;`);
    } else if (mcpToolCols.includes("definition_sha256")) {
      db.exec(`UPDATE mcp_tool_pins SET observed_schema_sha256 = definition_sha256 WHERE observed_schema_sha256 IS NULL;`);
    }
  }
  if (mcpToolCols.length > 0 && !mcpToolCols.includes("present_in_last_list")) {
    db.exec(
      `ALTER TABLE mcp_tool_pins ADD COLUMN present_in_last_list INTEGER NOT NULL DEFAULT 1 CHECK(present_in_last_list IN (0,1));`,
    );
  }

  // Migration 9 (Stage 2 S2-P0-5): Bind routines.last_result_summary to its exact producing trigger_id
  const routineCols = (
    db.prepare("PRAGMA table_info(routines)").all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (routineCols.length > 0 && !routineCols.includes("last_result_trigger_id")) {
    db.exec(`ALTER TABLE routines ADD COLUMN last_result_trigger_id TEXT;`);
  }

  // Migration 10 (UX-Next): Forward-only tables for business decision cards, routine drafts,
  // independent trigger metadata, personal to-dos, run summaries, and single-agent persona.
  db.exec(`
    CREATE TABLE IF NOT EXISTS business_decisions (
      decision_id TEXT PRIMARY KEY NOT NULL,
      runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
      conversation_id TEXT NOT NULL,
      scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
      principal_id TEXT NOT NULL,
      tool_task_id TEXT NOT NULL,
      call_id TEXT NOT NULL,
      signal_key TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      allow_free_text INTEGER NOT NULL DEFAULT 1 CHECK(allow_free_text IN (0,1)),
      source_kind TEXT NOT NULL DEFAULT 'chat' CHECK(source_kind IN ('chat','routine')),
      source_label TEXT,
      routine_id TEXT,
      trigger_id TEXT,
      state TEXT NOT NULL CHECK(state IN ('PENDING','ANSWERED','EXPIRED','CANCELLED')),
      expires_at INTEGER NOT NULL,
      selected_option TEXT,
      answer_text TEXT,
      answered_by TEXT,
      answered_at INTEGER,
      answer_source TEXT,
      answer_idempotency_key TEXT,
      consumed_at INTEGER,
      consumed_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(runtime_epoch, tool_task_id, signal_key)
    );
    CREATE INDEX IF NOT EXISTS idx_business_decisions_conv
      ON business_decisions(runtime_epoch, conversation_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_business_decisions_state
      ON business_decisions(runtime_epoch, state, expires_at ASC);

    CREATE TABLE IF NOT EXISTS decision_signal_outbox (
      decision_id TEXT PRIMARY KEY NOT NULL REFERENCES business_decisions(decision_id),
      signal_key TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('PENDING','ACKED','ISOLATED')),
      sdk_result TEXT,
      reason TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS routine_drafts (
      draft_id TEXT PRIMARY KEY NOT NULL,
      runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
      conversation_id TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
      version INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL CHECK(state IN ('DRAFT','CONFIRMED','CANCELLED')),
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      timezone TEXT NOT NULL,
      schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('once','daily','weekly')),
      schedule_json TEXT NOT NULL,
      skip_condition_json TEXT,
      next_run_utc_ms INTEGER NOT NULL,
      missing_fields_json TEXT NOT NULL DEFAULT '[]',
      parser_defaults_json TEXT NOT NULL DEFAULT '[]',
      source_kind TEXT NOT NULL DEFAULT 'chat' CHECK(source_kind IN ('chat','workspace','todo')),
      source_todo_id TEXT,
      preview_hash TEXT NOT NULL,
      confirmed_routine_id TEXT,
      confirm_idempotency_key TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_routine_drafts_conv
      ON routine_drafts(runtime_epoch, conversation_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS personal_todos (
      todo_id TEXT PRIMARY KEY NOT NULL,
      principal_id TEXT NOT NULL,
      scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      due_at INTEGER,
      status TEXT NOT NULL CHECK(status IN ('OPEN','DONE')),
      source_conversation_id TEXT,
      source_runtime_epoch TEXT,
      source_label TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      completed_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_personal_todos_principal
      ON personal_todos(principal_id, status, due_at ASC, created_at DESC);

    CREATE TABLE IF NOT EXISTS conversation_runs (
      run_id TEXT PRIMARY KEY NOT NULL,
      runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
      conversation_id TEXT NOT NULL,
      principal_id TEXT NOT NULL,
      scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
      pi_generation_task_id TEXT,
      first_entry_id INTEGER,
      last_entry_id INTEGER,
      answer_entry_id INTEGER,
      status TEXT NOT NULL CHECK(status IN ('RUNNING','WAITING','DONE','FAILED','ABORTED','NEEDS_REVIEW')),
      failure_reason TEXT,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      wait_ms INTEGER NOT NULL DEFAULT 0,
      tool_calls_count INTEGER NOT NULL DEFAULT 0,
      model_requests_count INTEGER NOT NULL DEFAULT 0,
      routine_id TEXT,
      trigger_id TEXT,
      summary_json TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conversation_runs_conv
      ON conversation_runs(runtime_epoch, conversation_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS agent_personas (
      persona_id TEXT PRIMARY KEY NOT NULL,
      principal_id TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      content_text TEXT NOT NULL DEFAULT '',
      content_sha256 TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  // Migration 10b: Idempotently add per-trigger tracking columns to routine_triggers
  const rtCols = (
    db.prepare("PRAGMA table_info(routine_triggers)").all() as Array<{ name: string }>
  ).map((c) => c.name);
  if (rtCols.length > 0 && !rtCols.includes("run_number")) {
    db.exec(`ALTER TABLE routine_triggers ADD COLUMN run_number INTEGER NOT NULL DEFAULT 1;`);
  }
  if (rtCols.length > 0 && !rtCols.includes("actual_fired_at")) {
    db.exec(`ALTER TABLE routine_triggers ADD COLUMN actual_fired_at INTEGER;`);
  }
  if (rtCols.length > 0 && !rtCols.includes("result_summary")) {
    db.exec(`ALTER TABLE routine_triggers ADD COLUMN result_summary TEXT;`);
  }
  if (rtCols.length > 0 && !rtCols.includes("completed_at")) {
    db.exec(`ALTER TABLE routine_triggers ADD COLUMN completed_at INTEGER;`);
  }

  // Normalize historical trigger ordinals in schedules migrated with the old default.
  // The complete ordered set is available in the host DB, so this is repeatable after interruption.
  db.exec(`
    WITH ordered AS (
      SELECT trigger_id, row_number() OVER (PARTITION BY routine_id ORDER BY scheduled_instant_utc) AS ordinal
        FROM routine_triggers
    )
    UPDATE routine_triggers
       SET run_number = (SELECT ordinal FROM ordered WHERE ordered.trigger_id = routine_triggers.trigger_id)
     WHERE run_number <> (SELECT ordinal FROM ordered WHERE ordered.trigger_id = routine_triggers.trigger_id);

    CREATE TABLE IF NOT EXISTS conversation_run_tasks (
      runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
      pi_task_id TEXT NOT NULL,
      run_id TEXT NOT NULL REFERENCES conversation_runs(run_id),
      PRIMARY KEY (runtime_epoch, pi_task_id)
    );
    CREATE INDEX IF NOT EXISTS idx_conversation_run_tasks_run ON conversation_run_tasks(run_id);

    CREATE TABLE IF NOT EXISTS conversation_run_workers (
      runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
      conversation_id TEXT NOT NULL,
      run_id TEXT NOT NULL REFERENCES conversation_runs(run_id),
      PRIMARY KEY (runtime_epoch, conversation_id)
    );

    CREATE TABLE IF NOT EXISTS persona_run_bindings (
      run_id TEXT PRIMARY KEY REFERENCES conversation_runs(run_id),
      version INTEGER NOT NULL,
      content_text TEXT NOT NULL,
      content_sha256 TEXT NOT NULL
    );
  `);
}

/** Migration 11 groups all stage-three DDL into one recoverable transaction. */
export function migrateStageThreeSchema(db: DatabaseSync): void {
  const version = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (version.user_version >= 11) return;
  withImmediateTx(db, () => {
    const lockedVersion = db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (lockedVersion.user_version >= 11) return;
    db.exec(`
      CREATE TABLE auth_token_fingerprints (
        principal_id TEXT PRIMARY KEY NOT NULL,
        token_fingerprint_sha256 TEXT NOT NULL CHECK(length(token_fingerprint_sha256) = 64),
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE budget_pool_bindings (
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
        owner_task_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        pool TEXT NOT NULL CHECK(pool IN ('prod','shadow','summary')),
        PRIMARY KEY(runtime_epoch, owner_task_id)
      );
      CREATE TABLE background_worker_bindings (
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
        task_id TEXT NOT NULL,
        parent_conversation_id TEXT NOT NULL,
        child_conversation_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        owner_task_id TEXT NOT NULL,
        input_request_id TEXT NOT NULL,
        report_request_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('PREPARED','RUNNING','REPORT_READY','COMPLETED','FAILED','CANCELLED')),
        cancelled_at INTEGER,
        receipt_json TEXT CHECK(length(CAST(receipt_json AS BLOB)) <= 65536),
        PRIMARY KEY(runtime_epoch, task_id),
        UNIQUE(runtime_epoch, child_conversation_id),
        UNIQUE(runtime_epoch, input_request_id),
        UNIQUE(runtime_epoch, report_request_id)
      );
      CREATE TABLE sandbox_jobs (
        job_id TEXT NOT NULL,
        phase TEXT NOT NULL CHECK(phase IN ('acquisition','execution')),
        attempt INTEGER NOT NULL CHECK(attempt > 0),
        logical_key TEXT NOT NULL UNIQUE,
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
        worker_task_id TEXT NOT NULL,
        call_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        installation_id TEXT NOT NULL,
        engine_identity TEXT NOT NULL,
        plan_sha256 TEXT NOT NULL,
        oracle_sha256 TEXT NOT NULL,
        oracle_json TEXT NOT NULL CHECK(length(CAST(oracle_json AS BLOB)) <= 32768),
        image_id TEXT NOT NULL,
        input_sha256 TEXT NOT NULL,
        previous_receipt_sha256 TEXT,
        resources_json TEXT NOT NULL CHECK(length(CAST(resources_json AS BLOB)) <= 8192),
        docker_ids_json TEXT NOT NULL DEFAULT '{}' CHECK(length(CAST(docker_ids_json AS BLOB)) <= 8192),
        evidence_json TEXT CHECK(length(CAST(evidence_json AS BLOB)) <= 65536),
        state TEXT NOT NULL CHECK(state IN ('PREPARED','RUNNING','COMPLETED','FAILED','TIMED_OUT','CANCELLED','PENDING_RECONCILE')),
        cleanup_state TEXT NOT NULL CHECK(cleanup_state IN ('PENDING','CLEANED','CONFLICT')),
        deadline_at INTEGER NOT NULL,
        cancelled_at INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(job_id, phase, attempt)
      );
      CREATE TABLE shadow_runs (
        shadow_run_id TEXT PRIMARY KEY NOT NULL,
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
        shadow_conversation_id TEXT,
        parent_conversation_id TEXT NOT NULL,
        fork_entry_id INTEGER NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        candidate_sha256 TEXT NOT NULL,
        source_snapshot_ref TEXT NOT NULL,
        fixture_sha256 TEXT NOT NULL,
        budget_owner_task_id TEXT NOT NULL,
        input_request_id TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('PREPARED','BOUND','RUNNING','COMPLETED','FAILED','ABORTED','QUARANTINED')),
        UNIQUE(runtime_epoch, shadow_conversation_id),
        UNIQUE(runtime_epoch, input_request_id)
      );
      CREATE TABLE skill_candidates (
        candidate_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        skill_id TEXT NOT NULL,
        source_run_id TEXT NOT NULL,
        extraction_version INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        candidate_sha256 TEXT NOT NULL,
        candidate_json TEXT NOT NULL CHECK(length(CAST(candidate_json AS BLOB)) <= 65536),
        matched_shadow_run_id TEXT REFERENCES shadow_runs(shadow_run_id),
        promoted_version INTEGER,
        previous_version INTEGER,
        state TEXT NOT NULL CHECK(state IN ('DRAFT','SHADOW_VERIFIED','PROMOTED','REJECTED','ROLLED_BACK')),
        UNIQUE(source_run_id, extraction_version)
      );
      CREATE TABLE skill_candidate_operations (
        principal_id TEXT NOT NULL,
        action TEXT NOT NULL,
        operation_key TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL,
        candidate_id TEXT NOT NULL REFERENCES skill_candidates(candidate_id),
        PRIMARY KEY(principal_id, action, operation_key)
      );
      CREATE TABLE dreaming_runs (
        dreaming_run_id TEXT PRIMARY KEY NOT NULL,
        window_key TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        domain TEXT NOT NULL,
        start_utc INTEGER NOT NULL,
        end_utc INTEGER NOT NULL CHECK(end_utc > start_utc),
        timezone TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 0,
        claimed_at INTEGER,
        reservation_id TEXT REFERENCES budget_reservations(request_id),
        state TEXT NOT NULL CHECK(state IN ('PENDING','CLAIMED','BUDGET_DEFERRED','COMPLETED','PENDING_RECONCILE','EXPIRED')),
        UNIQUE(window_key, principal_id, scope_id, domain)
      );
      CREATE TABLE memory_dreaming_suggestions (
        suggestion_id TEXT PRIMARY KEY NOT NULL,
        dreaming_run_id TEXT NOT NULL REFERENCES dreaming_runs(dreaming_run_id),
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        domain TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('DUPLICATE_MERGE','CONFLICT_ALERT')),
        version INTEGER NOT NULL,
        content_sha256 TEXT NOT NULL,
        sources_json TEXT NOT NULL CHECK(length(CAST(sources_json AS BLOB)) <= 32768),
        dedupe_key TEXT NOT NULL UNIQUE,
        state TEXT NOT NULL CHECK(state IN ('PENDING','ACCEPTED','DISMISSED','INVALIDATED'))
      );
      CREATE TABLE source_read_grants_v11 (
        grant_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        source_type TEXT NOT NULL CHECK(source_type IN ('memory','imap','github_mcp','workspace_write','workspace','skill')),
        resource_id TEXT NOT NULL,
        operations_json TEXT NOT NULL DEFAULT '[]',
        constraints_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        revoked_at INTEGER
      );
      INSERT INTO source_read_grants_v11 SELECT * FROM source_read_grants;
      DROP TABLE source_read_grants;
      ALTER TABLE source_read_grants_v11 RENAME TO source_read_grants;
      PRAGMA user_version = 11;
    `);
  });
}

function migrateRoutinePrechecks(db: DatabaseSync): void {
  withImmediateTx(db, () => {
    if (Number(db.prepare("PRAGMA user_version").get()?.user_version) >= 18) return;
    db.exec(`
      ALTER TABLE routines ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0);
      ALTER TABLE routines ADD COLUMN failure_notified INTEGER NOT NULL DEFAULT 0 CHECK (failure_notified IN (0, 1));
      ALTER TABLE routines ADD COLUMN precheck_spec_json TEXT;
      ALTER TABLE routine_triggers ADD COLUMN precheck_digest TEXT;
      PRAGMA user_version = 18;
    `);
  });
}

function migrateBudgetTokenUsage(db: DatabaseSync): void {
  withImmediateTx(db, () => {
    if (Number(db.prepare("PRAGMA user_version").get()?.user_version) >= 17) return;
    db.exec(`
      ALTER TABLE budget_reservations ADD COLUMN input_tokens INTEGER CHECK (input_tokens >= 0);
      ALTER TABLE budget_reservations ADD COLUMN output_tokens INTEGER CHECK (output_tokens >= 0);
      ALTER TABLE budget_reservations ADD COLUMN cache_read_tokens INTEGER CHECK (cache_read_tokens >= 0);
      ALTER TABLE budget_reservations ADD COLUMN cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0);
      ALTER TABLE memory_notes ADD COLUMN updated_at INTEGER;
      PRAGMA user_version = 17;
    `);
  });
}

function migrateAttachmentsAndCustomMcp(db: DatabaseSync): void {
  withImmediateTx(db, () => {
    if (Number(db.prepare("PRAGMA user_version").get()?.user_version) >= 16) return;
    db.exec(`
      CREATE TABLE conversation_attachments (
        attachment_id TEXT PRIMARY KEY,
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
        conversation_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        kind TEXT NOT NULL CHECK(kind IN ('image','text_document')),
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
        width INTEGER,
        height INTEGER,
        sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
        storage_rel_path TEXT NOT NULL UNIQUE,
        extracted_text_preview TEXT,
        warnings_json TEXT NOT NULL,
        model_destination TEXT,
        chat_key_digest TEXT,
        created_at INTEGER NOT NULL,
        deleted_at INTEGER,
        purged_at INTEGER
      );
      CREATE INDEX conversation_attachment_owner ON conversation_attachments(runtime_epoch, conversation_id, principal_id);
      CREATE INDEX conversation_attachment_scope ON conversation_attachments(scope_id, principal_id) WHERE deleted_at IS NULL;
      CREATE INDEX conversation_attachment_purge ON conversation_attachments(deleted_at) WHERE purged_at IS NULL;
      CREATE TRIGGER conversation_attachments_deleted AFTER UPDATE OF deleted_at ON conversation_metadata
      WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
      BEGIN
        UPDATE conversation_attachments SET deleted_at = NEW.deleted_at, extracted_text_preview = NULL
        WHERE runtime_epoch = NEW.runtime_epoch AND conversation_id = NEW.conversation_id AND deleted_at IS NULL;
      END;
      CREATE TRIGGER conversation_attachments_scope_revoked AFTER UPDATE OF scope_epoch ON scopes
      WHEN NEW.scope_epoch <> OLD.scope_epoch
      BEGIN
        UPDATE conversation_attachments SET deleted_at = unixepoch() * 1000, extracted_text_preview = NULL
        WHERE scope_id = NEW.scope_id AND deleted_at IS NULL;
      END;
      CREATE TRIGGER conversation_attachments_epoch_retired AFTER UPDATE OF status ON runtime_epochs
      WHEN OLD.status = 'ACTIVE' AND NEW.status = 'RETIRED'
      BEGIN
        UPDATE conversation_attachments SET deleted_at = NEW.retired_at, extracted_text_preview = NULL
        WHERE runtime_epoch = NEW.runtime_epoch AND deleted_at IS NULL;
      END;
      CREATE TABLE custom_mcp_servers (
        server_id TEXT PRIMARY KEY CHECK(server_id GLOB 'custom-*'),
        display_name TEXT NOT NULL,
        command TEXT NOT NULL,
        command_sha256 TEXT NOT NULL CHECK(length(command_sha256) = 64),
        args_json TEXT NOT NULL,
        pinned_artifact_path TEXT NOT NULL,
        env_keys_json TEXT NOT NULL,
        credential_refs_json TEXT NOT NULL,
        risk_mode TEXT NOT NULL DEFAULT 'read_only' CHECK(risk_mode IN ('read_only','approved_write')),
        enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      PRAGMA user_version = 16;
    `);
  });
}

function migrateConversationManagement(db: DatabaseSync): void {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() >= 15) return;
  withImmediateTx(db, () => {
    if (version() >= 15) return;
    db.exec(`
      CREATE TABLE conversation_metadata (
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
        conversation_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        title TEXT,
        title_source TEXT CHECK(title_source IN ('auto','manual')),
        archived_at INTEGER,
        deleted_at INTEGER,
        updated_at INTEGER NOT NULL,
        indexed_through_id INTEGER,
        PRIMARY KEY (runtime_epoch, conversation_id),
        CHECK ((title IS NULL) = (title_source IS NULL))
      );
      CREATE INDEX conversation_metadata_principal ON conversation_metadata(principal_id, runtime_epoch, updated_at);
      CREATE INDEX conversation_metadata_scope ON conversation_metadata(scope_id, principal_id);
      CREATE VIRTUAL TABLE conversation_messages_fts USING fts5(
        normalized, message UNINDEXED, runtime_epoch UNINDEXED, conversation_id UNINDEXED,
        principal_id UNINDEXED, entry_id UNINDEXED, tokenize='trigram'
      );
      INSERT INTO conversation_messages_fts(conversation_messages_fts, rank) VALUES('secure-delete', 1);

      CREATE TRIGGER conversation_search_source_revoked AFTER UPDATE OF revoked_at ON source_read_grants
      WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
      BEGIN
        DELETE FROM conversation_messages_fts
          WHERE principal_id = NEW.principal_id AND (runtime_epoch, conversation_id) IN (
            SELECT runtime_epoch, conversation_id FROM conversation_metadata
             WHERE principal_id = NEW.principal_id AND scope_id = NEW.scope_id
          );
        UPDATE conversation_metadata SET indexed_through_id = NULL
          WHERE principal_id = NEW.principal_id AND scope_id = NEW.scope_id;
      END;
      CREATE TRIGGER conversation_search_scope_revoked AFTER UPDATE OF scope_epoch ON scopes
      WHEN NEW.scope_epoch <> OLD.scope_epoch
      BEGIN
        DELETE FROM conversation_messages_fts WHERE (runtime_epoch, conversation_id) IN (
          SELECT runtime_epoch, conversation_id FROM conversation_metadata WHERE scope_id = NEW.scope_id
        );
        UPDATE conversation_metadata SET indexed_through_id = NULL WHERE scope_id = NEW.scope_id;
      END;
      CREATE TRIGGER conversation_search_deleted AFTER UPDATE OF deleted_at ON conversation_metadata
      WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
      BEGIN
        DELETE FROM conversation_messages_fts WHERE runtime_epoch = NEW.runtime_epoch AND conversation_id = NEW.conversation_id;
      END;
      CREATE TRIGGER conversation_search_epoch_retired AFTER UPDATE OF status ON runtime_epochs
      WHEN OLD.status = 'ACTIVE' AND NEW.status = 'RETIRED'
      BEGIN
        DELETE FROM conversation_messages_fts WHERE runtime_epoch = NEW.runtime_epoch;
      END;
      PRAGMA user_version = 15;
    `);
  });
}

function migrateShadowBatches(db: DatabaseSync): void {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() >= 14) return;
  withImmediateTx(db, () => {
    if (version() >= 14) return;
    db.exec(`
      CREATE TABLE shadow_batch_runs (
        batch_id TEXT PRIMARY KEY,
        runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        candidate_sha256 TEXT NOT NULL,
        control_version INTEGER NOT NULL,
        slot_json TEXT NOT NULL,
        upper_mu INTEGER NOT NULL CHECK(upper_mu >= 0),
        state TEXT NOT NULL CHECK(state IN ('RUNNING','COMPLETED','QUARANTINED')),
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_shadow_batch_actor ON shadow_batch_runs(runtime_epoch, principal_id, scope_id, candidate_sha256);
      CREATE TABLE shadow_recordings (
        recording_id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL REFERENCES shadow_batch_runs(batch_id),
        source_run_id TEXT NOT NULL REFERENCES conversation_runs(run_id),
        recording_sha256 TEXT NOT NULL,
        recording_json TEXT NOT NULL CHECK(length(CAST(recording_json AS BLOB)) <= 512000),
        UNIQUE(batch_id, source_run_id)
      );
      CREATE TABLE shadow_batch_branches (
        shadow_run_id TEXT PRIMARY KEY REFERENCES shadow_runs(shadow_run_id),
        recording_id TEXT NOT NULL REFERENCES shadow_recordings(recording_id),
        variant TEXT NOT NULL CHECK(variant IN ('control','treatment')),
        UNIQUE(recording_id, variant)
      );
      PRAGMA user_version = 14;
    `);
  });
}

function migrateDreamingEnhancement(db: DatabaseSync): void {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() >= 13) return;
  withImmediateTx(db, () => {
    if (version() >= 13) return;
    db.exec(`
      ALTER TABLE memory_notes ADD COLUMN recall_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE memory_notes ADD COLUMN last_recalled_at INTEGER;
      ALTER TABLE memory_notes ADD COLUMN archived_at INTEGER;
      CREATE TABLE memory_dirty_queue (
        note_id TEXT PRIMARY KEY REFERENCES memory_notes(note_id),
        generation INTEGER NOT NULL DEFAULT 1
      );
      INSERT INTO memory_dirty_queue(note_id) SELECT note_id FROM memory_notes WHERE deleted_at IS NULL;
      CREATE TRIGGER memory_dirty_insert AFTER INSERT ON memory_notes BEGIN
        INSERT INTO memory_dirty_queue(note_id) VALUES (NEW.note_id);
      END;
      CREATE TRIGGER memory_dirty_update AFTER UPDATE OF version, tier, archived_at, deleted_at, body, title ON memory_notes BEGIN
        INSERT INTO memory_dirty_queue(note_id) VALUES (NEW.note_id)
          ON CONFLICT(note_id) DO UPDATE SET generation = generation + 1;
      END;
      CREATE TABLE dreaming_proposals (
        suggestion_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('DUPLICATE','CONFLICT','STALE_ARCHIVE','PROMOTE_TO_L0','DEMOTE_TO_L2')),
        proposed_title TEXT,
        proposed_body TEXT,
        evidence_refs_json TEXT NOT NULL,
        proposal_sha256 TEXT NOT NULL
      );
      PRAGMA user_version = 13;
    `);
  });
}

function migrateTodoReminderSchema(db: DatabaseSync): void {
  const version = () => (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (version() >= 12) return;
  withImmediateTx(db, () => {
    if (version() >= 12) return;
    db.exec(`
      ALTER TABLE personal_todos ADD COLUMN remind_at INTEGER;
      ALTER TABLE personal_todos ADD COLUMN reminded_at INTEGER;
      CREATE INDEX idx_personal_todos_reminder_due ON personal_todos(remind_at)
        WHERE status = 'OPEN' AND remind_at IS NOT NULL AND reminded_at IS NULL;
      PRAGMA user_version = 12;
    `);
  });
}

function migrateCognitiveSchema(db: DatabaseSync): void {
  if (Number(db.prepare("PRAGMA user_version").get()?.user_version) >= 19) return;
  withImmediateTx(db, () => {
    if (Number(db.prepare("PRAGMA user_version").get()?.user_version) >= 19) return;
    db.exec(`
      CREATE TABLE cognitive_items (
        item_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        source_kind TEXT NOT NULL CHECK(source_kind IN ('batch_paste','url','text','radar','sentinel','grok_briefing')),
        canonical_url TEXT,
        content_sha256 TEXT,
        title TEXT NOT NULL,
        raw_rel_path TEXT,
        status TEXT NOT NULL CHECK(status IN ('QUEUED','FETCHING','TRIAGING','LINKING','READY','FAILED')),
        verdict TEXT CHECK(verdict IN ('must_read','worth_reading','skim','summary_only','skip')),
        triage_json TEXT,
        critique_json TEXT,
        connections_json TEXT,
        injection_warnings_json TEXT NOT NULL DEFAULT '[]',
        pi_conversation_id TEXT,
        pi_task_id TEXT,
        error_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        vault_binding TEXT NOT NULL,
        capture_text TEXT,
        fetched_at INTEGER,
        compile_requested INTEGER NOT NULL DEFAULT 0 CHECK(compile_requested IN (0,1)),
        UNIQUE(principal_id, scope_id, content_sha256),
        UNIQUE(principal_id, scope_id, canonical_url)
      );
      CREATE INDEX cognitive_items_recovery ON cognitive_items(status, created_at);
      CREATE INDEX cognitive_items_owner ON cognitive_items(principal_id, scope_id, created_at DESC, item_id);
      CREATE TABLE wiki_proposals (
        proposal_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        origin_kind TEXT NOT NULL CHECK(origin_kind IN ('ingest','lint')),
        origin_id TEXT NOT NULL,
        target_rel_path TEXT NOT NULL,
        base_content_sha256 TEXT,
        proposed_content TEXT NOT NULL,
        unified_diff TEXT NOT NULL,
        wikilinks_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('PENDING','APPLIED','CONFLICT_SAVED','REJECTED','SUPERSEDED')),
        created_at INTEGER NOT NULL,
        decided_at INTEGER,
        vault_binding TEXT NOT NULL,
        index_summary TEXT NOT NULL,
        conflict_rel_path TEXT,
        UNIQUE(principal_id, scope_id, origin_kind, origin_id, target_rel_path)
      );
      CREATE INDEX wiki_proposals_owner ON wiki_proposals(principal_id, scope_id, status, created_at DESC);
      CREATE TABLE radar_sources (
        source_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        kind TEXT NOT NULL CHECK(kind IN ('rss','web_sentinel','search_query','grok_imap')),
        name TEXT NOT NULL,
        url_or_query TEXT NOT NULL,
        watch_rule TEXT,
        interval_minutes INTEGER NOT NULL CHECK(interval_minutes > 0),
        last_content_hash TEXT,
        last_checked_at INTEGER,
        last_triggered_at INTEGER,
        consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK(consecutive_failures >= 0),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
      );
      CREATE TABLE cognitive_briefings (
        briefing_id TEXT PRIMARY KEY NOT NULL,
        principal_id TEXT NOT NULL,
        scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
        date_key TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        matched_topics_json TEXT NOT NULL,
        sentinel_hits_json TEXT NOT NULL,
        cost_mu INTEGER NOT NULL CHECK(cost_mu >= 0),
        created_at INTEGER NOT NULL,
        UNIQUE(principal_id, scope_id, date_key)
      );
      CREATE VIRTUAL TABLE wiki_pages_fts USING fts5(
        principal_id UNINDEXED, scope_id UNINDEXED, vault_binding UNINDEXED, rel_path UNINDEXED,
        title, summary, tokenize='trigram'
      );
      PRAGMA user_version = 19;
    `);
  });
}

function migrateVaultAuthority(db: DatabaseSync): void {
  const version = () => Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version() >= 20) return;
  withImmediateTx(db, () => {
    if (version() >= 20) return;
    if (version() !== 19) throw new Error("Vault migration requires schema 19");
    db.exec(`
      CREATE TABLE vault_policy (
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, binding TEXT,
        revision TEXT NOT NULL DEFAULT (hex(randomblob(16))),
        PRIMARY KEY(principal_id,scope_id)
      );
      CREATE TABLE vault_recovery (
        id INTEGER PRIMARY KEY CHECK(id=1), blocked INTEGER NOT NULL CHECK(blocked IN (0,1))
      );
      INSERT INTO vault_recovery VALUES (1,0);
      CREATE TABLE vault_versions (
        version_id TEXT PRIMARY KEY NOT NULL, source_id TEXT NOT NULL,
        principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, vault_binding TEXT NOT NULL,
        kind TEXT NOT NULL, path TEXT NOT NULL, path_key TEXT NOT NULL, file_id TEXT, digest TEXT NOT NULL,
        restriction TEXT NOT NULL CHECK(restriction IN ('normal','private','unknown','local-only')),
        parents_json TEXT NOT NULL CHECK(json_valid(parents_json)), observed_at INTEGER NOT NULL,
        current INTEGER NOT NULL CHECK(current IN (0,1))
      );
      CREATE UNIQUE INDEX vault_active_path ON vault_versions(principal_id,scope_id,vault_binding,kind,path_key) WHERE current=1;
      CREATE INDEX vault_history_path ON vault_versions(principal_id,scope_id,vault_binding,kind,path_key);
      CREATE INDEX vault_history_file ON vault_versions(principal_id,scope_id,vault_binding,kind,file_id);
      CREATE TABLE vault_revocations (
        grant_id TEXT PRIMARY KEY NOT NULL, principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, revoked_at INTEGER NOT NULL
      );
      INSERT INTO vault_revocations SELECT grant_id,principal_id,scope_id,revoked_at FROM model_disclosure_grants
        WHERE source_type='vault_read' AND revoked_at IS NOT NULL;
      CREATE TRIGGER vault_grant_created AFTER INSERT ON model_disclosure_grants WHEN new.source_type='vault_read'
      BEGIN
        INSERT INTO vault_policy(principal_id,scope_id) VALUES(new.principal_id,new.scope_id)
          ON CONFLICT DO UPDATE SET revision=hex(randomblob(16));
      END;
      CREATE TRIGGER vault_grant_revoked AFTER UPDATE OF revoked_at ON model_disclosure_grants
        WHEN new.source_type='vault_read' AND new.revoked_at IS NOT NULL
      BEGIN
        INSERT OR IGNORE INTO vault_revocations VALUES(new.grant_id,new.principal_id,new.scope_id,new.revoked_at);
        INSERT INTO vault_policy(principal_id,scope_id) VALUES(new.principal_id,new.scope_id)
          ON CONFLICT DO UPDATE SET revision=hex(randomblob(16));
      END;
      CREATE TRIGGER vault_scope_changed AFTER UPDATE ON scopes WHEN
        old.scope_epoch <> new.scope_epoch OR old.cancelled <> new.cancelled OR
        old.allowed_principals_json <> new.allowed_principals_json OR old.policy_version <> new.policy_version
      BEGIN
        UPDATE vault_policy SET revision=hex(randomblob(16)) WHERE scope_id=new.scope_id;
        UPDATE model_disclosure_grants SET revoked_at=unixepoch('subsec')*1000
          WHERE scope_id=new.scope_id AND source_type='vault_read' AND revoked_at IS NULL;
      END;
    `);
    const revoked = db.prepare("UPDATE model_disclosure_grants SET revoked_at=? WHERE source_type='vault_read' AND revoked_at IS NULL")
      .run(Date.now());
    writeAuditEvent(db, { entityType: "schema", entityId: "20", eventKey: "migrate:vault-authority:20",
      eventType: "schema_migrated", occurredAt: Date.now(), details: { adr: "0011", revoked: Number(revoked.changes) } });
    db.exec("PRAGMA user_version = 20");
  });
}

export function withImmediateTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore secondary rollback failure
    }
    throw err;
  }
}

export function writeAuditEvent(
  db: DatabaseSync,
  params: {
    entityType: string;
    entityId: string;
    eventKey: string;
    eventType: string;
    occurredAt: number;
    evidenceRef?: string | null;
    deltaMu?: number | null;
    details?: Record<string, unknown> | null;
  },
): boolean {
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO audit_events(
         entity_type, entity_id, event_key, event_type, occurred_at, evidence_ref, delta_mu, details_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.entityType,
      params.entityId,
      params.eventKey,
      params.eventType,
      params.occurredAt,
      params.evidenceRef ?? null,
      params.deltaMu ?? null,
      params.details ? JSON.stringify(params.details) : null,
    );
  return Number(res.changes) === 1;
}
