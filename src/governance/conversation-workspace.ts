import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { writeAuditEvent } from "./db.ts";

type Owner = { principalId: string; runtimeEpoch: string; conversationId: string };
const key = (owner: Owner) => JSON.stringify([owner.principalId, owner.runtimeEpoch, owner.conversationId]);

// A conversation can only narrow existing source grants. Re-enabling never creates one.
export function workspacePaused(db: DatabaseSync, owner: Owner) {
  const row = db.prepare("SELECT event_type FROM audit_events WHERE entity_type='conversation_workspace' AND entity_id=? ORDER BY seq DESC LIMIT 1")
    .get(key(owner));
  return row?.event_type === "workspace_paused";
}

export function setWorkspacePaused(db: DatabaseSync, owner: Owner, paused: boolean) {
  if (workspacePaused(db, owner) !== paused) writeAuditEvent(db, {
    entityType: "conversation_workspace", entityId: key(owner), eventKey: randomUUID(),
    eventType: paused ? "workspace_paused" : "workspace_resumed", occurredAt: Date.now(),
  });
}
