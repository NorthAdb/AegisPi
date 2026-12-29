CREATE TABLE runtime_epochs (
  runtime_epoch TEXT PRIMARY KEY NOT NULL,
  trace_identity TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','RETIRED')),
  created_at INTEGER NOT NULL DEFAULT 0,
  retired_at INTEGER,
  retire_reason TEXT
);

CREATE UNIQUE INDEX one_active_epoch
ON runtime_epochs(status) WHERE status='ACTIVE';

CREATE TABLE paired_manifest (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK(singleton_id = 1),
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  trace_identity TEXT NOT NULL,
  anchor_conversation_id TEXT NOT NULL,
  last_trace_watermark INTEGER NOT NULL DEFAULT 0 CHECK(last_trace_watermark >= 0),
  last_change_counter INTEGER NOT NULL DEFAULT 0 CHECK(last_change_counter >= 0),
  known_pi_task_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE scopes (
  scope_id TEXT PRIMARY KEY NOT NULL,
  scope_epoch INTEGER NOT NULL CHECK(scope_epoch > 0),
  policy_version INTEGER NOT NULL CHECK(policy_version > 0),
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0,1)),
  allowed_principals_json TEXT NOT NULL DEFAULT '[]',
  allowed_tools_json TEXT NOT NULL DEFAULT '[]',
  allowed_targets_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE sessions (
  token_digest TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE proposals (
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

CREATE TABLE draft_revisions (
  proposal_id TEXT NOT NULL REFERENCES proposals(proposal_id),
  revision INTEGER NOT NULL CHECK(revision > 0),
  canonical_snapshot TEXT NOT NULL,
  action_hash TEXT NOT NULL,
  scope_epoch INTEGER NOT NULL,
  policy_version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(proposal_id, revision)
);

CREATE TABLE approvals (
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

CREATE UNIQUE INDEX one_pending_approval
ON approvals(proposal_id) WHERE state='PENDING';

CREATE TABLE approval_challenges (
  approval_id TEXT PRIMARY KEY NOT NULL REFERENCES approvals(approval_id),
  nonce_value TEXT NOT NULL
);

CREATE TABLE effects (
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

CREATE TABLE signal_outbox (
  approval_id TEXT PRIMARY KEY NOT NULL REFERENCES approvals(approval_id),
  signal_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK(state IN ('PENDING','ACKED','ISOLATED')),
  sdk_result TEXT,
  reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE budget_accounts (
  account_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('TASK','DAY')),
  limit_mu INTEGER NOT NULL CHECK(limit_mu >= 0),
  held_mu INTEGER NOT NULL CHECK(held_mu >= 0),
  charged_mu INTEGER NOT NULL CHECK(charged_mu >= 0),
  frozen INTEGER NOT NULL DEFAULT 0 CHECK(frozen IN (0,1))
);

CREATE TABLE budget_reservations (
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
  state TEXT NOT NULL CHECK(state IN ('HELD','SETTLED','RELEASED','CHARGED_BOUND')), input_tokens INTEGER CHECK (input_tokens >= 0), output_tokens INTEGER CHECK (output_tokens >= 0), cache_read_tokens INTEGER CHECK (cache_read_tokens >= 0), cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0), principal_id TEXT, scope_id TEXT, root_conversation_id TEXT, usage_kind TEXT CHECK(usage_kind IN ('model','local')), send_evidence TEXT
        CHECK(send_evidence IS NULL OR (send_evidence IN ('response','provider_receipt') AND usage_kind IS 'model')),
  CHECK(task_account <> day_account)
);

CREATE TABLE audit_events (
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

CREATE TABLE conversation_scopes (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  scope_id TEXT NOT NULL REFERENCES scopes(scope_id),
  principal_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(runtime_epoch, conversation_id)
);

CREATE TABLE budget_task_bindings (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  binding_kind TEXT NOT NULL CHECK(binding_kind IN ('PI_TASK','CONVERSATION')),
  binding_key TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  owner_task_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('router','worker','compaction','summary','classify')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(runtime_epoch, binding_kind, binding_key)
);

CREATE TABLE chat_commands (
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

CREATE TABLE model_disclosure_grants (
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

CREATE TABLE conversation_sources (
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

CREATE TABLE mcp_server_pins (
  server_id TEXT PRIMARY KEY NOT NULL,
  executable_path TEXT NOT NULL,
  executable_sha256 TEXT NOT NULL,
  command TEXT NOT NULL DEFAULT '',
  args_json TEXT NOT NULL DEFAULT '[]',
  read_only_mode INTEGER NOT NULL DEFAULT 1 CHECK(read_only_mode IN (0,1)),
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL
);

CREATE TABLE mcp_tool_pins (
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

CREATE TABLE memory_notes (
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
, recall_count INTEGER NOT NULL DEFAULT 0, last_recalled_at INTEGER, archived_at INTEGER, updated_at INTEGER);

CREATE VIRTUAL TABLE memory_notes_fts USING fts5(
  note_id UNINDEXED,
  title,
  body
);

CREATE TABLE memory_refs (
  from_note_id TEXT NOT NULL REFERENCES memory_notes(note_id),
  to_note_id TEXT NOT NULL REFERENCES memory_notes(note_id),
  relation TEXT NOT NULL DEFAULT 'references',
  PRIMARY KEY(from_note_id, to_note_id)
);

CREATE TABLE memory_tombstones (
  note_id TEXT PRIMARY KEY NOT NULL,
  deleted_at INTEGER NOT NULL,
  reason TEXT NOT NULL
);

CREATE TABLE managed_file_imports (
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

CREATE TABLE task_frozen_snapshots (
  snapshot_key TEXT PRIMARY KEY NOT NULL,
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  snapshot_id TEXT NOT NULL,
  snapshot_dir TEXT NOT NULL,
  baselines_json TEXT NOT NULL,
  authorized_paths_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE worker_execution_roots (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  worker_conversation_id TEXT NOT NULL,
  parent_conversation_id TEXT NOT NULL,
  execution_root_task_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (runtime_epoch, worker_conversation_id)
);

CREATE TABLE approval_rules (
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

CREATE TABLE skills (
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

CREATE TABLE skill_versions (
  skill_id TEXT NOT NULL REFERENCES skills(skill_id),
  version INTEGER NOT NULL CHECK(version > 0),
  summary TEXT NOT NULL,
  body TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  reviewed_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(skill_id, version)
);

CREATE TABLE conversation_skill_locks (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  skill_set_hash TEXT NOT NULL,
  locked_skills_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(runtime_epoch, conversation_id)
);

CREATE TABLE routines (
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
, consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0), failure_notified INTEGER NOT NULL DEFAULT 0 CHECK (failure_notified IN (0, 1)), precheck_spec_json TEXT);

CREATE TABLE routine_triggers (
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
  updated_at INTEGER NOT NULL, run_number INTEGER NOT NULL DEFAULT 1, actual_fired_at INTEGER, result_summary TEXT, completed_at INTEGER, precheck_digest TEXT,
  UNIQUE(routine_id, scheduled_instant_utc)
);

CREATE TABLE business_decisions (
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

CREATE INDEX idx_business_decisions_conv
ON business_decisions(runtime_epoch, conversation_id, created_at DESC);

CREATE INDEX idx_business_decisions_state
ON business_decisions(runtime_epoch, state, expires_at ASC);

CREATE TABLE decision_signal_outbox (
  decision_id TEXT PRIMARY KEY NOT NULL REFERENCES business_decisions(decision_id),
  signal_key TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('PENDING','ACKED','ISOLATED')),
  sdk_result TEXT,
  reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE routine_drafts (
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

CREATE INDEX idx_routine_drafts_conv
ON routine_drafts(runtime_epoch, conversation_id, updated_at DESC);

CREATE TABLE personal_todos (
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
, remind_at INTEGER, reminded_at INTEGER);

CREATE INDEX idx_personal_todos_principal
ON personal_todos(principal_id, status, due_at ASC, created_at DESC);

CREATE TABLE conversation_runs (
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

CREATE INDEX idx_conversation_runs_conv
ON conversation_runs(runtime_epoch, conversation_id, started_at DESC);

CREATE TABLE agent_personas (
  persona_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  content_text TEXT NOT NULL DEFAULT '',
  content_sha256 TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE conversation_run_tasks (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  pi_task_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES conversation_runs(run_id),
  PRIMARY KEY (runtime_epoch, pi_task_id)
);

CREATE INDEX idx_conversation_run_tasks_run ON conversation_run_tasks(run_id);

CREATE TABLE conversation_run_workers (
  runtime_epoch TEXT NOT NULL REFERENCES runtime_epochs(runtime_epoch),
  conversation_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES conversation_runs(run_id),
  PRIMARY KEY (runtime_epoch, conversation_id)
);

CREATE TABLE persona_run_bindings (
  run_id TEXT PRIMARY KEY REFERENCES conversation_runs(run_id),
  version INTEGER NOT NULL,
  content_text TEXT NOT NULL,
  content_sha256 TEXT NOT NULL
);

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

CREATE TABLE "source_read_grants" (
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

CREATE INDEX idx_personal_todos_reminder_due ON personal_todos(remind_at)
WHERE status = 'OPEN' AND remind_at IS NOT NULL AND reminded_at IS NULL;

CREATE TABLE memory_dirty_queue (
  note_id TEXT PRIMARY KEY REFERENCES memory_notes(note_id),
  generation INTEGER NOT NULL DEFAULT 1
);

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
  compile_requested INTEGER NOT NULL DEFAULT 0 CHECK(compile_requested IN (0,1)), dismissed_at INTEGER DEFAULT NULL,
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

CREATE TABLE vault_policy (
  principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, binding TEXT,
  revision TEXT NOT NULL DEFAULT (hex(randomblob(16))),
  PRIMARY KEY(principal_id,scope_id)
);

CREATE TABLE vault_recovery (
  id INTEGER PRIMARY KEY CHECK(id=1), blocked INTEGER NOT NULL CHECK(blocked IN (0,1))
);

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

CREATE TABLE wiki_index_docs (
  id INTEGER PRIMARY KEY,
  principal_id TEXT NOT NULL, scope_id TEXT NOT NULL, vault_binding TEXT NOT NULL,
  rel_path TEXT NOT NULL, digest TEXT NOT NULL, version_id TEXT NOT NULL,
  UNIQUE(principal_id,scope_id,vault_binding,rel_path)
);

CREATE TABLE wiki_index_blocks (
  id INTEGER PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES wiki_index_docs(id) ON DELETE CASCADE,
  start_byte INTEGER NOT NULL CHECK(start_byte >= 0),
  end_byte INTEGER NOT NULL CHECK(end_byte > start_byte),
  heading_json TEXT NOT NULL CHECK(json_valid(heading_json) AND json_type(heading_json)='array'),
  UNIQUE(doc_id,start_byte)
);

CREATE VIRTUAL TABLE wiki_index_fts USING fts5(terms,tokenize='unicode61');

CREATE TRIGGER wiki_index_remove_terms AFTER DELETE ON wiki_index_blocks BEGIN
  DELETE FROM wiki_index_fts WHERE rowid=old.id;
END;

CREATE TABLE wiki_frozen_sources (
  principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes(scope_id), vault_binding TEXT NOT NULL,
  source_id TEXT NOT NULL, version_id TEXT NOT NULL REFERENCES vault_versions(version_id),
  basis TEXT NOT NULL CHECK (basis IN ('archived_body','wiki_file')),
  content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
  content BLOB NOT NULL CHECK(typeof(content)='blob'),
  format TEXT NOT NULL CHECK(format='utf-8'),
  kind TEXT NOT NULL, captured_at INTEGER NOT NULL,
  coverage TEXT NOT NULL CHECK(coverage IN ('complete','extracted','truncated','unknown')),
  restriction TEXT NOT NULL CHECK(restriction IN ('normal','private','unknown','local-only')),
  parents_json TEXT NOT NULL CHECK(json_valid(parents_json) AND json_type(parents_json)='array'),
  PRIMARY KEY(principal_id,scope_id,vault_binding,source_id,version_id,basis)
) WITHOUT ROWID;

CREATE TABLE wiki_revisions (
  proposal_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes(scope_id), vault_binding TEXT NOT NULL,
  origin_kind TEXT NOT NULL CHECK(origin_kind='ingest'),
  origin_id TEXT NOT NULL REFERENCES cognitive_items(item_id),
  target_rel_path TEXT NOT NULL, target_key TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),
  base_content_sha256 TEXT CHECK(base_content_sha256 IS NULL OR length(base_content_sha256)=64),
  proposed_content TEXT NOT NULL, candidate_sha256 TEXT NOT NULL CHECK(length(candidate_sha256)=64),
  unified_diff TEXT NOT NULL, wikilinks_json TEXT NOT NULL, index_summary TEXT NOT NULL,
  evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json) AND json_type(evidence_json)='object'),
  evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64),
  policy_revision TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE CHECK(length(fingerprint)=64),
  status TEXT NOT NULL CHECK(status IN ('PENDING','NEEDS_REVIEW','WRITING','UNKNOWN',
    'APPLIED','CONFLICT_SAVED','REJECTED','SUPERSEDED')),
  created_at INTEGER NOT NULL, decided_at INTEGER, conflict_rel_path TEXT,
  UNIQUE(principal_id,scope_id,vault_binding,origin_kind,origin_id,target_key,revision)
);

CREATE UNIQUE INDEX wiki_revision_active ON wiki_revisions(
  principal_id,scope_id,vault_binding,origin_kind,origin_id,target_key
) WHERE status IN ('PENDING','NEEDS_REVIEW','WRITING','UNKNOWN');

CREATE INDEX wiki_revision_queue ON wiki_revisions(principal_id,scope_id,vault_binding,status,created_at DESC);

CREATE TABLE wiki_revision_events (
  proposal_id TEXT NOT NULL REFERENCES wiki_revisions(proposal_id),
  event TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(proposal_id,event)
) WITHOUT ROWID;

CREATE VIEW wiki_all_proposals AS
SELECT proposal_id,principal_id,scope_id,vault_binding,origin_kind,origin_id,target_rel_path,
  base_content_sha256,proposed_content,unified_diff,wikilinks_json,index_summary,status,created_at,decided_at,
  conflict_rel_path FROM wiki_proposals
UNION ALL
SELECT proposal_id,principal_id,scope_id,vault_binding,origin_kind,origin_id,target_rel_path,
  base_content_sha256,proposed_content,unified_diff,wikilinks_json,index_summary,status,created_at,decided_at,
  conflict_rel_path FROM wiki_revisions;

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

CREATE INDEX usage_day ON budget_reservations(principal_id,charge_day,zone);

CREATE INDEX usage_root ON budget_reservations(principal_id,runtime_epoch,root_conversation_id,scope_id);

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
  local_object TEXT, local_before TEXT, local_after TEXT,
  local_kind TEXT, local_generation INTEGER, local_binding TEXT, recheck_of TEXT,
  local_changes INTEGER CHECK(local_changes=1),
  local_hash TEXT, reviewed_at INTEGER, elapsed_ms INTEGER, projection TEXT,
  PRIMARY KEY(principal_id,scope_id,receipt),
  FOREIGN KEY(project_id,principal_id,scope_id) REFERENCES projects(project_id,principal_id,scope_id)
) STRICT;

-- One aggregate per project. Detect even the loss of the last unprojected slot.
CREATE TABLE local_receipt_counts (
  project_id TEXT PRIMARY KEY REFERENCES projects, total INTEGER NOT NULL CHECK(total>0)
) STRICT;
CREATE TRIGGER local_receipt_count AFTER INSERT ON project_receipts
WHEN NEW.receipt GLOB 'local/*'
BEGIN
  INSERT INTO local_receipt_counts VALUES(NEW.project_id,1)
    ON CONFLICT(project_id) DO UPDATE SET total=total+1;
END;

CREATE TRIGGER local_receipt_delete BEFORE DELETE ON project_receipts
WHEN OLD.receipt GLOB 'local/*'
BEGIN SELECT RAISE(ABORT,'local receipt required'); END;

CREATE TRIGGER local_receipt_identity BEFORE UPDATE ON project_receipts
WHEN OLD.receipt GLOB 'local/*' AND (
  NEW.receipt<>OLD.receipt OR NEW.intent_hash<>OLD.intent_hash OR NEW.project_id<>OLD.project_id
  OR NEW.local_object IS NOT OLD.local_object OR NEW.local_before IS NOT OLD.local_before OR NEW.local_after IS NOT OLD.local_after
  OR NEW.local_kind IS NOT OLD.local_kind OR NEW.local_generation IS NOT OLD.local_generation
  OR NEW.local_binding IS NOT OLD.local_binding OR NEW.recheck_of IS NOT OLD.recheck_of
  OR (OLD.action<>'local_unknown' AND NEW.local_changes IS NOT OLD.local_changes)
  OR (OLD.projection IS NOT NULL AND NEW.projection IS NOT OLD.projection)
  OR NEW.scope_id<>OLD.scope_id OR NEW.principal_id<>OLD.principal_id OR NEW.local_hash IS NOT OLD.local_hash
  OR (OLD.action NOT IN ('local_pending','local_unknown') AND NEW.action<>OLD.action)
  OR (OLD.reviewed_at IS NOT NULL AND NEW.reviewed_at IS NOT OLD.reviewed_at))
BEGIN SELECT RAISE(ABORT,'local receipt immutable'); END;

CREATE UNIQUE INDEX local_successor ON project_receipts(recheck_of)
  WHERE recheck_of IS NOT NULL AND action<>'local_denied_not_started';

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

CREATE TABLE project_observations (
  project_id TEXT NOT NULL, event_id TEXT NOT NULL, link_id TEXT NOT NULL,
  impact_id TEXT, start_byte INTEGER, end_byte INTEGER, processed_at INTEGER NOT NULL,
  PRIMARY KEY(project_id,event_id,link_id),
  CHECK(impact_id IS NULL OR (start_byte IS NOT NULL AND end_byte IS NOT NULL AND start_byte>=0 AND end_byte>start_byte)),
  FOREIGN KEY(project_id,link_id) REFERENCES project_sources(project_id,link_id),
  FOREIGN KEY(project_id,impact_id) REFERENCES project_impacts
) STRICT;

CREATE INDEX project_evidence ON project_observations(project_id,impact_id);

CREATE TABLE project_pending (
  seq INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects,
  revision INTEGER NOT NULL, kind TEXT NOT NULL, source_id TEXT NOT NULL,
  expected TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(project_id,kind,source_id,expected)
) STRICT;

CREATE INDEX project_listening ON projects(principal_id,scope_id,vault_binding)
WHERE status='active' AND alerts_enabled=1;

CREATE TRIGGER project_policy_revoked AFTER UPDATE ON vault_policy
  WHEN NEW.binding IS NOT OLD.binding OR NEW.revision<>OLD.revision
BEGIN

UPDATE project_sources SET detached_at=unixepoch()*1000 WHERE detached_at IS NULL
  AND project_id IN (SELECT project_id FROM projects WHERE principal_id=OLD.principal_id AND scope_id=OLD.scope_id AND vault_binding=OLD.binding);
UPDATE project_impacts SET disposition='invalid',handled_at=unixepoch()*1000 WHERE disposition='open'
  AND project_id IN (SELECT project_id FROM projects WHERE principal_id=OLD.principal_id AND scope_id=OLD.scope_id AND vault_binding=OLD.binding);
DELETE FROM project_pending WHERE project_id IN (SELECT project_id FROM projects WHERE principal_id=OLD.principal_id AND scope_id=OLD.scope_id AND vault_binding=OLD.binding);

END;

CREATE TRIGGER project_scope_revoked AFTER UPDATE ON scopes
  WHEN NEW.scope_epoch<>OLD.scope_epoch OR NEW.cancelled<>OLD.cancelled
    OR NEW.allowed_principals_json<>OLD.allowed_principals_json
BEGIN

UPDATE project_sources SET detached_at=unixepoch()*1000 WHERE detached_at IS NULL
  AND project_id IN (SELECT project_id FROM projects WHERE scope_id=OLD.scope_id);
UPDATE project_impacts SET disposition='invalid',handled_at=unixepoch()*1000 WHERE disposition='open'
  AND project_id IN (SELECT project_id FROM projects WHERE scope_id=OLD.scope_id);
DELETE FROM project_pending WHERE project_id IN (SELECT project_id FROM projects WHERE scope_id=OLD.scope_id);

END;

CREATE TRIGGER project_archive_event AFTER UPDATE OF status ON cognitive_items
  WHEN NEW.status='READY' AND OLD.status<>'READY' AND NEW.injection_warnings_json='[]'
    AND NEW.content_sha256 IS NOT NULL
BEGIN
  INSERT INTO project_pending(project_id,revision,kind,source_id,expected,created_at)
    SELECT project_id,state_revision,'material',NEW.item_id,NEW.content_sha256,NEW.updated_at
    FROM projects WHERE principal_id=NEW.principal_id AND scope_id=NEW.scope_id
      AND vault_binding=NEW.vault_binding AND status='active' AND alerts_enabled=1
    ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER project_watch_event AFTER INSERT ON watch_events
  WHEN NEW.kind<>'rule' AND NEW.previous_version_id<>NEW.version_id
BEGIN
  INSERT INTO project_pending(project_id,revision,kind,source_id,expected,created_at)
    SELECT project_id,state_revision,'watch',NEW.event_id,NEW.version_id,NEW.created_at
    FROM watches w JOIN projects p USING(principal_id,scope_id,vault_binding)
    JOIN watch_checks c USING(watch_id)
    WHERE w.watch_id=NEW.watch_id AND c.check_id=NEW.check_id AND c.outcome IN ('met','unmet')
      AND p.status='active' AND p.alerts_enabled=1
    ON CONFLICT DO NOTHING;
END;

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

CREATE TABLE continuity_grants (
  grant_id TEXT PRIMARY KEY, principal_id TEXT NOT NULL, scope_id TEXT NOT NULL REFERENCES scopes,
  scope_epoch INTEGER NOT NULL CHECK(scope_epoch>0), project_id TEXT,
  binding_id TEXT, generation INTEGER CHECK(generation>0),
  operation TEXT NOT NULL CHECK(operation IN ('background','read','write','index','disclose','delegate','result','directory')),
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
  CHECK((operation IN ('background','disclose','result','directory'))=(disclosure_id IS NOT NULL)),
  CHECK((purpose='local')=(disclosure_id IS NULL)),
  CHECK((operation IN ('read','write','index'))=(read_id IS NOT NULL)),
  CHECK((operation='delegate')=(account_digest IS NOT NULL)),
  CHECK(account_digest IS NULL OR length(account_digest)=64),
  CHECK(operation NOT IN ('result','directory') OR purpose='foreground')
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

CREATE TABLE cognitive_capture_history (
  item_id TEXT PRIMARY KEY REFERENCES cognitive_items(item_id) ON DELETE CASCADE,
  url TEXT, digest TEXT, note TEXT
);

INSERT INTO conversation_messages_fts(conversation_messages_fts, rank) VALUES('secure-delete', 1);

INSERT INTO vault_recovery VALUES (1, 0);

PRAGMA application_id = 0x41475035;

PRAGMA user_version = 5000;
