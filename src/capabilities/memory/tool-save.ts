import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "../../governance/canonical.ts";
import { hasProductionConversation } from "../../governance/conversation-authority.ts";
import { withImmediateTx, writeAuditEvent } from "../../governance/db.ts";
import { verifyAllConversationSourcesReadAuthorized } from "../../governance/policy.ts";
import { insertRememberedRule, matchRememberedRule } from "../../governance/rules.ts";
import { MemoryWriteError, writeMemoryNote, type MemoryEditorInput } from "./store.ts";

type Actor = { principalId: string; scopeId: string; runtimeEpoch: string; now: number };
type Input = Pick<MemoryEditorInput, "title" | "body" | "tier"> & { domain: string };
type Draft = Omit<Actor, "now"> & { conversationId: string; scopeEpoch: number; input: Input; revision: string; expiresAt: number };
const DRAFT_TTL = 24 * 60 * 60_000;

function ruleTarget({ domain, tier }: Input) {
  return `memory:${domain}:${tier}`;
}

function memorySaveScopeEpoch(db: DatabaseSync, scopeId: string): number | undefined {
  const row = db.prepare(`
    SELECT scope_epoch FROM scopes WHERE scope_id = ? AND cancelled = 0
      AND EXISTS (SELECT 1 FROM json_each(allowed_tools_json) WHERE value IN ('memory_save', '*'))
  `).get(scopeId);
  return typeof row?.scope_epoch === "number" ? row.scope_epoch : undefined;
}

function eligible(db: DatabaseSync, draft: Draft, now: number): boolean {
  return memorySaveScopeEpoch(db, draft.scopeId) === draft.scopeEpoch && hasProductionConversation(db, draft) &&
    verifyAllConversationSourcesReadAuthorized(db, { ...draft, conversationIds: [draft.conversationId], now }).ok;
}

function readEvent<T>(db: DatabaseSync, id: string, key: string): T | undefined {
  const row = db.prepare(`
    SELECT details_json FROM audit_events WHERE entity_type = 'memory_save_draft' AND entity_id = ? AND event_key = ?
  `).get(id, key);
  return row ? JSON.parse(String(row.details_json)) as T : undefined;
}

function record(db: DatabaseSync, id: string, key: string, now: number, details: Record<string, unknown>) {
  writeAuditEvent(db, { entityType: "memory_save_draft", entityId: id, eventKey: key, eventType: `memory_save_${key}`,
    occurredAt: now, details });
}

function persist(db: DatabaseSync, id: string, draft: Draft, now: number) {
  const noteId = `saved:${id}`;
  writeMemoryNote(db, { ...draft, ...draft.input, noteId, now, conversation: draft, rejectUnclean: true });
  record(db, id, "approved", now, {
    noteId, principalId: draft.principalId, scopeId: draft.scopeId, revision: draft.revision,
    conversationId: draft.conversationId, runtimeEpoch: draft.runtimeEpoch,
  });
  return noteId;
}

export function requestToolMemorySave(db: DatabaseSync, actor: Actor & {
  conversationId: string; taskId: string; callId: string;
}, input: Input, precondition?: () => boolean) {
  if (input.tier === "L0") throw new MemoryWriteError(403, "memory_l0_read_only");
  const { principalId, scopeId, runtimeEpoch, conversationId, now } = actor;
  const identity = { principalId, scopeId, runtimeEpoch, conversationId };
  const id = sha256Hex(canonicalJson([runtimeEpoch, conversationId, actor.taskId, actor.callId]));
  return withImmediateTx(db, () => {
    if (precondition && !precondition()) throw new MemoryWriteError(403, "disclosure_denied");
    const scopeEpoch = memorySaveScopeEpoch(db, scopeId);
    if (scopeEpoch === undefined) throw new MemoryWriteError(403, "memory_forbidden");
    const revision = sha256Hex(canonicalJson([identity, scopeEpoch, input]));
    const draft: Draft = { ...identity, scopeEpoch, input, revision, expiresAt: now + DRAFT_TTL };
    if (!eligible(db, draft, now)) throw new MemoryWriteError(403, "memory_forbidden");
    const prior = readEvent<{ noteId: string; revision: string }>(db, id, "approved");
    if (prior) {
      if (prior.revision !== revision) throw new MemoryWriteError(409, "memory_version_conflict");
      return { code: "memory_saved", noteId: prior.noteId };
    }
    const pending = readEvent<Draft>(db, id, "pending");
    if (pending && (pending.revision !== revision || pending.expiresAt <= now)) {
      throw new MemoryWriteError(409, "memory_version_conflict");
    }
    const rule = matchRememberedRule(db, { ...actor, toolName: "memory_save", target: ruleTarget(input) });
    if (rule) return { code: "memory_saved", noteId: persist(db, id, draft, now) };
    if (!pending) record(db, id, "pending", now, draft);
    return { code: "tier1_confirmation_required", draftId: id, revision };
  });
}

export function listToolMemoryDrafts(db: DatabaseSync, actor: Actor) {
  return db.prepare(`
    SELECT a.entity_id, a.details_json FROM audit_events a
    WHERE a.entity_type = 'memory_save_draft' AND a.event_key = 'pending'
      AND json_extract(a.details_json, '$.principalId') = ? AND json_extract(a.details_json, '$.scopeId') = ?
      AND json_extract(a.details_json, '$.runtimeEpoch') = ? AND json_extract(a.details_json, '$.expiresAt') > ?
      AND NOT EXISTS (SELECT 1 FROM audit_events b WHERE b.entity_type = a.entity_type AND b.entity_id = a.entity_id AND b.event_key = 'approved')
    ORDER BY a.seq DESC LIMIT 40
  `).all(actor.principalId, actor.scopeId, actor.runtimeEpoch, actor.now).flatMap((row) => {
    const draft = JSON.parse(String(row.details_json)) as Draft;
    return eligible(db, draft, actor.now) ? [{ id: String(row.entity_id), revision: draft.revision, ...draft.input }] : [];
  });
}

export function approveToolMemoryDraft(db: DatabaseSync, actor: Actor, id: string, revision: string, remember: boolean) {
  return withImmediateTx(db, () => {
    const draft = readEvent<Draft>(db, id, "pending");
    if (!draft || draft.principalId !== actor.principalId || draft.scopeId !== actor.scopeId ||
        draft.runtimeEpoch !== actor.runtimeEpoch) throw new MemoryWriteError(403, "memory_forbidden");
    if (draft.revision !== revision || !eligible(db, draft, actor.now)) throw new MemoryWriteError(409, "memory_version_conflict");
    const prior = readEvent<{ noteId: string; remembered: boolean }>(db, id, "confirmation");
    if (prior) {
      if (prior.remembered !== remember) throw new MemoryWriteError(409, "memory_version_conflict");
      return prior.noteId;
    }
    if (draft.expiresAt <= actor.now || readEvent(db, id, "approved")) throw new MemoryWriteError(409, "memory_version_conflict");
    const noteId = persist(db, id, draft, actor.now);
    if (remember) {
      const result = insertRememberedRule(db, { ...actor, toolName: "memory_save", targetPattern: ruleTarget(draft.input),
        actionSummary: "Save new notes at the confirmed memory tier and domain", expiresAt: actor.now + 30 * DRAFT_TTL });
      if (!result.ok) throw new MemoryWriteError(409, result.code);
    }
    record(db, id, "confirmation", actor.now, { noteId, remembered: remember });
    return noteId;
  });
}
