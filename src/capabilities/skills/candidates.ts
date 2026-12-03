import type { DatabaseSync } from "node:sqlite";
import { hasActiveScopeAccess } from "../../governance/access.ts";
import { canonicalJson, mintId, sha256Hex } from "../../governance/canonical.ts";
import { hasProductionConversation } from "../../governance/conversation-authority.ts";
import { withImmediateTx, writeAuditEvent } from "../../governance/db.ts";
import { CREDENTIAL_REDACTION, scanBufferInMemory, type SlotMarkerSpec } from "../../governance/leak-scanner.ts";
import { checkSourceReadAuthorized, verifyAllConversationSourcesReadAuthorized } from "../../governance/policy.ts";
import type { ConversationRunRow } from "../../governance/runs.ts";
import { quarantinedReasons, scanMemoryText } from "../../governance/scanner.ts";
import { insertReviewedSkillVersionInTx, readSkillDisclosure, switchSkillVersionInTx, type SkillRow } from "./store.ts";

interface CandidateActor {
  principalId: string;
  scopeId: string;
  runtimeEpoch: string;
}
interface CandidateRow {
  candidate_id: string;
  principal_id: string;
  scope_id: string;
  skill_id: string;
  source_run_id: string;
  revision: number;
  candidate_sha256: string;
  candidate_json: string;
  matched_shadow_run_id: string | null;
  previous_version: number | null;
  promoted_version: number | null;
  state: "DRAFT" | "SHADOW_VERIFIED" | "PROMOTED" | "REJECTED" | "ROLLED_BACK";
}
const toolClasses = new Map([
  ["workspace_read_file", "workspace_read"], ["workspace_list_files", "workspace_list"],
  ["mail_list_recent", "mail_list"], ["mail_read_latest", "mail_read"], ["send_email", "mail_send"],
  ["github_read_file", "repository_read"], ["github_write_file", "repository_write"],
  ["workspace_write_managed", "workspace_write"], ["worker_run_sandbox_job", "sandbox"],
  ["memory_recall", "memory_read"], ["run_worker", "worker"], ["todo_create", "todo"],
  ["ask_user_decision", "decision"], ["routine_draft_propose", "routine"], ["tool_search", "discovery"],
  ["routine_create", "routine"], ["todo_complete", "todo"], ["skill_read_body", "skill_read"],
  ["skill_run_script", "skill_script"],
]);

type Step = { step: number; toolClass: string; code: "ok" | "failed" | "unknown" };
type Draft = { body: string; steps: Step[] };

export class SkillCandidateError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  constructor(status: SkillCandidateError["status"], code: string) {
    super(code);
    this.status = status;
  }
}

function fail(status: SkillCandidateError["status"], code: string): never {
  throw new SkillCandidateError(status, code);
}

function checkDraft(body: string, markers: SlotMarkerSpec[]): void {
  if (!body.trim() || Buffer.byteLength(body) > 12_000 || /^\s*(?:```|~~~)/m.test(body) ||
      quarantinedReasons(scanMemoryText(body, { label: "skill_candidate_body" })).length ||
      body.includes(CREDENTIAL_REDACTION) || scanBufferInMemory(body, markers).totalForbiddenHits) fail(400, "candidate_body_rejected");
}

function source(db: DatabaseSync, actor: CandidateActor, runId: string): ConversationRunRow {
  const run = db.prepare("SELECT * FROM conversation_runs WHERE run_id = ?").get(runId) as unknown as ConversationRunRow | undefined;
  if (!run || run.runtime_epoch !== actor.runtimeEpoch || run.principal_id !== actor.principalId ||
      run.scope_id !== actor.scopeId || !hasProductionConversation(db, { ...actor, conversationId: run.conversation_id }) ||
      !verifyAllConversationSourcesReadAuthorized(db, { ...actor, conversationIds: [run.conversation_id] }).ok) {
    fail(403, "candidate_source_forbidden");
  }
  return run;
}

function skillAuthorized(db: DatabaseSync, actor: CandidateActor, skillId: string): boolean {
  return hasActiveScopeAccess(db, actor.scopeId, actor.principalId) && checkSourceReadAuthorized(db, {
    ...actor, sourceType: "skill", resourceId: "skill:" + skillId, operation: "read_body",
  }).ok;
}

function load(db: DatabaseSync, actor: CandidateActor, candidateId: string) {
  const row = db.prepare("SELECT * FROM skill_candidates WHERE candidate_id = ?").get(candidateId) as unknown as CandidateRow | undefined;
  if (!row || row.principal_id !== actor.principalId || row.scope_id !== actor.scopeId ||
      !skillAuthorized(db, actor, row.skill_id)) fail(403, "candidate_forbidden");
  const run = source(db, actor, row.source_run_id);
  if (sha256Hex(canonicalJson([candidateId, row.revision, row.candidate_json])) !== row.candidate_sha256) {
    fail(409, "candidate_digest_mismatch");
  }
  const draft = JSON.parse(row.candidate_json) as Draft;
  const skill = db.prepare("SELECT * FROM skills WHERE skill_id = ?").get(row.skill_id) as unknown as SkillRow | undefined;
  if (!skill) fail(404, "skill_not_found");
  return { row, run, draft, skill };
}

export function candidateView(db: DatabaseSync, actor: CandidateActor, candidateId: string) {
  const { row, draft, run, skill } = load(db, actor, candidateId);
  return {
    candidateId, skillId: row.skill_id, sourceRunId: row.source_run_id, sourceConversationId: run.conversation_id,
    digest: row.candidate_sha256,
    revision: row.revision, state: row.state, body: draft.body, steps: draft.steps, originalToolCalls: run.tool_calls_count,
    matchedShadowRunId: row.matched_shadow_run_id, activeVersion: skill.active_version,
    previousVersion: row.previous_version, promotedVersion: row.promoted_version, revoked: skill.revoked_at !== null,
  };
}

export function listSkillCandidates(db: DatabaseSync, actor: CandidateActor) {
  if (!hasActiveScopeAccess(db, actor.scopeId, actor.principalId)) fail(403, "candidate_scope_forbidden");
  const candidates = db.prepare(`
    SELECT candidate_id FROM skill_candidates WHERE principal_id = ? AND scope_id = ? ORDER BY rowid DESC
  `).all(actor.principalId, actor.scopeId).flatMap(({ candidate_id }) => {
    try { return [candidateView(db, actor, String(candidate_id))]; }
    catch (error) { if (error instanceof SkillCandidateError && error.status === 403) return []; throw error; }
  });
  const runs = db.prepare(`
    SELECT run_id, status FROM conversation_runs WHERE runtime_epoch = ? AND principal_id = ? AND scope_id = ?
      AND status IN ('DONE','FAILED') AND first_entry_id IS NOT NULL ORDER BY updated_at DESC LIMIT 50
  `).all(actor.runtimeEpoch, actor.principalId, actor.scopeId).flatMap(({ run_id, status }) => {
    try { source(db, actor, String(run_id)); return [{ runId: String(run_id), status: String(status) }]; }
    catch (error) { if (error instanceof SkillCandidateError && error.status === 403) return []; throw error; }
  });
  return { candidates, runs };
}

export function createSkillCandidate(db: DatabaseSync, actor: CandidateActor, skillId: string, runId: string, markers: SlotMarkerSpec[]) {
  return withImmediateTx(db, () => {
    const run = source(db, actor, runId);
    if (!skillAuthorized(db, actor, skillId)) fail(403, "candidate_skill_forbidden");
    if (!run.first_entry_id || !["DONE", "FAILED"].includes(run.status)) fail(409, "candidate_source_not_finished");
    const existing = db.prepare("SELECT candidate_id FROM skill_candidates WHERE source_run_id = ? AND extraction_version = 1").get(runId);
    if (existing) return candidateView(db, actor, String(existing.candidate_id));
    const summary = JSON.parse(run.summary_json) as { steps?: unknown };
    const steps: Step[] = [];
    for (const value of (Array.isArray(summary.steps) ? summary.steps : []).slice(0, 100)) {
      const step = value as { name?: unknown; status?: unknown } | null;
      const toolClass = typeof step?.name === "string" ? toolClasses.get(step.name) : undefined;
      if (!toolClass) continue;
      const code = step?.status === "DONE" ? "ok" : step?.status === "FAILED" ? "failed" : "unknown";
      steps.push({ step: steps.length + 1, toolClass, code });
    }
    const frequencies = new Map<string, number>();
    for (const { toolClass } of steps) frequencies.set(toolClass, (frequencies.get(toolClass) ?? 0) + 1);
    const body = ["# 技能修订草稿", ...steps.map((step) => `${step.step}. ${step.toolClass} (${step.code})`),
      ...[...frequencies].map(([toolClass, frequency]) => `- ${toolClass} × ${frequency}`)].join("\n");
    checkDraft(body, markers);
    const candidateId = mintId("candidate");
    const content = canonicalJson({ body, steps });
    const digest = sha256Hex(canonicalJson([candidateId, 1, content]));
    db.prepare(`
      INSERT INTO skill_candidates(candidate_id,principal_id,scope_id,skill_id,source_run_id,extraction_version,
        revision,candidate_sha256,candidate_json,state) VALUES (?,?,?,?,?,1,1,?,?,'DRAFT')
    `).run(candidateId, actor.principalId, actor.scopeId, skillId, runId, digest, content);
    return candidateView(db, actor, candidateId);
  });
}

export function editSkillCandidate(db: DatabaseSync, actor: CandidateActor, candidateId: string, expectedDigest: string,
  body: string, markers: SlotMarkerSpec[]) {
  return withImmediateTx(db, () => {
    const { row, draft } = load(db, actor, candidateId);
    if (row.candidate_sha256 !== expectedDigest || !["DRAFT", "SHADOW_VERIFIED"].includes(row.state)) {
      fail(409, "candidate_revision_conflict");
    }
    checkDraft(body, markers);
    const content = canonicalJson({ body, steps: draft.steps });
    const revision = row.revision + 1;
    const digest = sha256Hex(canonicalJson([candidateId, revision, content]));
    db.prepare(`
      UPDATE skill_candidates SET candidate_json = ?, candidate_sha256 = ?, revision = ?,
        matched_shadow_run_id = NULL, state = 'DRAFT' WHERE candidate_id = ?
    `).run(content, digest, revision, candidateId);
    return candidateView(db, actor, candidateId);
  });
}

export function candidateReplayInput(db: DatabaseSync, actor: CandidateActor, candidateId: string, digest: string,
  markers: SlotMarkerSpec[]) {
  const { row, run, draft } = load(db, actor, candidateId);
  if (!["DRAFT", "SHADOW_VERIFIED"].includes(row.state) || row.candidate_sha256 !== digest || !run.first_entry_id) {
    fail(409, "candidate_revision_conflict");
  }
  checkDraft(draft.body, markers);
  return { parentConversationId: run.conversation_id, forkEntryId: run.first_entry_id, instructions: draft.body,
    steps: draft.steps, originalToolCalls: run.tool_calls_count };
}

function activeCandidateSkill(db: DatabaseSync, actor: CandidateActor, skill: SkillRow, markers: SlotMarkerSpec[]) {
  const active = readSkillDisclosure(db, { ...actor, skillId: skill.skill_id, requestedVersion: skill.active_version });
  if (!active.ok || skill.state !== "ACTIVE") fail(403, "candidate_skill_forbidden");
  if (Buffer.byteLength(active.body) > 12_000 || !scanMemoryText(active.body).clean ||
      scanBufferInMemory(active.body, markers).totalForbiddenHits) fail(400, "candidate_skill_scan_blocked");
  return active;
}

export function candidateDraftRequest(db: DatabaseSync, actor: CandidateActor, candidateId: string, digest: string,
  hint: string, markers: SlotMarkerSpec[]) {
  const { row, run, draft, skill } = load(db, actor, candidateId);
  if (row.candidate_sha256 !== digest || !["DRAFT", "SHADOW_VERIFIED"].includes(row.state)) fail(409, "candidate_revision_conflict");
  if (!hint.trim() || hint.length > 300 || /[\r\n]/.test(hint) || !scanMemoryText(hint).clean ||
      scanBufferInMemory(hint, markers).totalForbiddenHits) fail(400, "candidate_hint_rejected");
  const active = activeCandidateSkill(db, actor, skill, markers);
  const watchdog = db.prepare(`SELECT event_type FROM audit_events WHERE entity_type = 'watchdog'
    AND event_type IN ('watchdog_loop','watchdog_errors','watchdog_budget')
    AND json_extract(details_json, '$.runtimeEpoch') = ? AND (
      json_extract(details_json, '$.conversationId') = ? OR json_extract(details_json, '$.workerTaskId') IN
        (SELECT task_id FROM background_worker_bindings WHERE runtime_epoch = ? AND parent_conversation_id = ?))
    AND occurred_at BETWEEN ? AND ? ORDER BY seq DESC LIMIT 1`)
    .get(actor.runtimeEpoch, run.conversation_id, actor.runtimeEpoch, run.conversation_id, run.started_at, run.updated_at);
  const steps = draft.steps.slice(0, 100).flatMap(({ toolClass, code }, index) => {
    if (![...toolClasses.values()].includes(toolClass) || !["ok", "failed", "unknown"].includes(code)) return [];
    return [{ step: index + 1, toolClass, status: code, ...(code === "failed" ? { reducedHostErrorCode: "tool_failed" } : {}) }];
  });
  return { conversationId: run.conversation_id, activeVersion: active.version, payload: {
    skill: active.body, steps, watchdog: watchdog?.event_type ?? null, hint: hint.trim(),
  } };
}

export function candidateBatchInput(db: DatabaseSync, actor: CandidateActor, candidateId: string, digest: string,
  runIds: string[], markers: SlotMarkerSpec[]) {
  const { row, draft, skill } = load(db, actor, candidateId);
  if (!["DRAFT", "SHADOW_VERIFIED"].includes(row.state) || row.candidate_sha256 !== digest) fail(409, "candidate_revision_conflict");
  if (runIds.length < 3 || runIds.length > 5 || new Set(runIds).size !== runIds.length) fail(400, "shadow_batch_size");
  checkDraft(draft.body, markers);
  const active = activeCandidateSkill(db, actor, skill, markers);
  const runs = runIds.map((id) => {
    const run = source(db, actor, id);
    if (!run.first_entry_id || !run.last_entry_id || !["DONE", "FAILED"].includes(run.status)) fail(409, "candidate_source_not_finished");
    return { runId: id, conversationId: run.conversation_id, first: run.first_entry_id, last: run.last_entry_id };
  });
  if (new Set(runs.map(({ conversationId }) => conversationId)).size !== runs.length) fail(400, "shadow_batch_duplicate_conversation");
  return { ...actor, runs, candidateSha256: digest, control: active.body, treatment: draft.body,
    controlVersion: active.version, sourceRunId: row.source_run_id };
}

function matchingShadow(db: DatabaseSync, actor: CandidateActor, row: CandidateRow, run: ConversationRunRow, runId: string): boolean {
  return Boolean(db.prepare(`
    SELECT 1 FROM shadow_runs s WHERE s.shadow_run_id = ? AND s.runtime_epoch = ? AND s.parent_conversation_id = ?
      AND s.fork_entry_id = ? AND s.principal_id = ? AND s.scope_id = ? AND s.candidate_sha256 = ? AND s.state = 'COMPLETED'
      AND NOT EXISTS (
        SELECT 1 FROM shadow_batch_branches br JOIN shadow_recordings r USING(recording_id) JOIN shadow_batch_runs b USING(batch_id)
        JOIN skills k ON k.skill_id = ? WHERE br.shadow_run_id = s.shadow_run_id AND
          (br.variant <> 'treatment' OR b.state <> 'COMPLETED' OR b.control_version <> k.active_version)
      )
  `).get(runId, actor.runtimeEpoch, run.conversation_id, run.first_entry_id, actor.principalId, actor.scopeId, row.candidate_sha256, row.skill_id));
}

export function recordCandidateReplay(db: DatabaseSync, actor: CandidateActor, candidateId: string, digest: string, runId: string) {
  return withImmediateTx(db, () => {
    const { row, run } = load(db, actor, candidateId);
    if (row.candidate_sha256 !== digest || !["DRAFT", "SHADOW_VERIFIED"].includes(row.state)) fail(409, "candidate_revision_conflict");
    if (matchingShadow(db, actor, row, run, runId)) db.prepare(`
      UPDATE skill_candidates SET matched_shadow_run_id = ?, state = 'SHADOW_VERIFIED' WHERE candidate_id = ?
    `).run(runId, candidateId);
    return candidateView(db, actor, candidateId);
  });
}

export function changeCandidateVersion(db: DatabaseSync, actor: CandidateActor, input: {
  candidateId: string; action: "promote" | "rollback"; expectedDigest: string; expectedVersion: number;
  operationKey: string; now: number; canManageSkills: boolean; markers: SlotMarkerSpec[];
  shadowPassed: (id: string) => boolean;
}) {
  if (!input.operationKey || input.operationKey.length > 128 ||
      !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) fail(400, "invalid_candidate_operation");
  return withImmediateTx(db, () => {
    if (!input.canManageSkills) fail(403, "candidate_management_forbidden");
    const { row, run, skill, draft } = load(db, actor, input.candidateId);
    const payload = sha256Hex(canonicalJson([actor.runtimeEpoch, actor.scopeId, input.candidateId,
      input.action, input.expectedDigest, input.expectedVersion]));
    const receiptKey = sha256Hex(canonicalJson([actor.principalId, input.action, input.operationKey]));
    const previous = db.prepare(`
      SELECT payload_sha256 FROM skill_candidate_operations WHERE principal_id = ? AND action = ? AND operation_key = ?
    `).get(actor.principalId, input.action, input.operationKey);
    if (previous) {
      if (previous.payload_sha256 !== payload) fail(409, "candidate_operation_key_conflict");
      const saved = db.prepare(`
        SELECT details_json FROM audit_events WHERE entity_type = 'skill_candidate' AND entity_id = ? AND event_key = ?
      `).get(input.candidateId, receiptKey);
      if (typeof saved?.details_json !== "string") fail(409, "candidate_receipt_missing");
      return JSON.parse(saved.details_json) as { skillId: string; version: number; state: "PROMOTED" | "ROLLED_BACK" };
    }
    if (row.candidate_sha256 !== input.expectedDigest || skill.active_version !== input.expectedVersion) fail(409, "candidate_version_conflict");
    let version: number;
    let state: "PROMOTED" | "ROLLED_BACK";
    if (input.action === "promote") {
      if (skill.state !== "ACTIVE" || skill.revoked_at !== null || row.state !== "SHADOW_VERIFIED" ||
          !row.matched_shadow_run_id || !matchingShadow(db, actor, row, run, row.matched_shadow_run_id) ||
          !input.shadowPassed(row.matched_shadow_run_id)) fail(409, "candidate_shadow_unverified");
      checkDraft(draft.body, input.markers);
      version = insertReviewedSkillVersionInTx(db, {
        skillId: skill.skill_id, summary: skill.summary, body: draft.body, actorId: actor.principalId, now: input.now,
      });
      state = "PROMOTED";
      db.prepare("UPDATE skill_candidates SET state = ?, promoted_version = ?, previous_version = ? WHERE candidate_id = ?")
        .run(state, version, input.expectedVersion, input.candidateId);
    } else {
      if (row.state !== "PROMOTED" || row.promoted_version !== input.expectedVersion || !row.previous_version) fail(409, "candidate_rollback_conflict");
      version = row.previous_version;
      state = "ROLLED_BACK";
      db.prepare("UPDATE skill_candidates SET state = ? WHERE candidate_id = ?").run(state, input.candidateId);
    }
    if (!switchSkillVersionInTx(db, {
      skillId: skill.skill_id, expectedVersion: input.expectedVersion, version, now: input.now,
    })) fail(409, "skill_version_conflict");
    const receipt = { skillId: skill.skill_id, version, state };
    db.prepare(`
      INSERT INTO skill_candidate_operations(principal_id,action,operation_key,payload_sha256,candidate_id) VALUES (?,?,?,?,?)
    `).run(actor.principalId, input.action, input.operationKey, payload, input.candidateId);
    writeAuditEvent(db, {
      entityType: "skill_candidate", entityId: input.candidateId, eventKey: receiptKey,
      eventType: input.action === "promote" ? "skill_candidate_promoted" : "skill_candidate_rolled_back",
      occurredAt: input.now, details: receipt,
    });
    return receipt;
  });
}
