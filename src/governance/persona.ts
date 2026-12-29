import type { DatabaseSync } from "node:sqlite";
import { sha256Hex } from "./canonical.ts";
import { withImmediateTx, writeAuditEvent } from "./db.ts";
import { listDestinationDisclosureGrants, matchesPersonaDisclosureGrant } from "./policy.ts";

export const DEFAULT_PERSONA_ID = "default";
export const DEFAULT_REPLY_LANGUAGE = "默认使用与用户提问一致的语言。用户使用中文时，全程使用中文回复，避免先输出英文开场再切换到中文。";
export const DEFAULT_SOUL_TEMPLATE = "# SOUL.md\n\n" + DEFAULT_REPLY_LANGUAGE;

export interface AgentPersonaRow {
  persona_id: string;
  principal_id: string;
  version: number;
  content_text: string;
  content_sha256: string;
  updated_by: string;
  updated_at: number;
}

export interface AgentPersonaView {
  personaId: string;
  principalId: string;
  version: number;
  contentText: string;
  contentSha256: string;
  updatedBy: string;
  updatedAt: number;
}

export function personaSourceId(personaId = DEFAULT_PERSONA_ID): string {
  return `persona:${personaId}`;
}

export function getAgentPersona(db: DatabaseSync, principalId: string): AgentPersonaView | null {
  const row = db
    .prepare("SELECT * FROM agent_personas WHERE persona_id = ? AND principal_id = ?")
    .get(DEFAULT_PERSONA_ID, principalId) as unknown as AgentPersonaRow | undefined;
  if (!row) return null;
  return {
    personaId: row.persona_id,
    principalId: row.principal_id,
    version: row.version,
    contentText: row.content_text,
    contentSha256: row.content_sha256,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export function bindPersonaToRun(db: DatabaseSync, runId: string, principalId: string): {
  version: number; content_text: string; content_sha256: string;
} {
  db.prepare(
    `INSERT OR IGNORE INTO persona_run_bindings(run_id, version, content_text, content_sha256)
     SELECT ?, COALESCE(p.version, 0), COALESCE(p.content_text, ''), COALESCE(p.content_sha256, '')
       FROM (SELECT 1) LEFT JOIN agent_personas p ON p.persona_id = ? AND p.principal_id = ?`,
  ).run(runId, DEFAULT_PERSONA_ID, principalId);
  return db.prepare("SELECT version, content_text, content_sha256 FROM persona_run_bindings WHERE run_id = ?")
    .get(runId) as { version: number; content_text: string; content_sha256: string };
}

export function saveAgentPersona(
  db: DatabaseSync,
  params: {
    principalId: string;
    contentText: string;
    expectedVersion?: number;
    learning?: {commandId:string;undo:boolean};
    now: number;
  },
): AgentPersonaView {
  const normalized = params.contentText.replace(/\r\n/g, "\n").trim();
  const digest = sha256Hex(normalized);
  return withImmediateTx(db, () => {
    const existing = db
      .prepare("SELECT * FROM agent_personas WHERE persona_id = ?")
      .get(DEFAULT_PERSONA_ID) as unknown as AgentPersonaRow | undefined;

    if (params.expectedVersion!==undefined && params.expectedVersion!==(existing?.version ?? 0))
      throw new Error("persona_version_changed");
    if (!existing) {
      db.prepare(
        `INSERT INTO agent_personas(
           persona_id, principal_id, version, content_text, content_sha256, updated_by, updated_at
         ) VALUES (?, ?, 1, ?, ?, ?, ?)`,
      ).run(DEFAULT_PERSONA_ID, params.principalId, normalized, digest, params.principalId, params.now);
      writeAuditEvent(db, {
        entityType: "agent_persona",
        entityId: DEFAULT_PERSONA_ID,
        eventKey: `persona:v1:${params.now}`,
        eventType: "persona_updated",
        occurredAt: params.now,
        details: { principalId: params.principalId, version: 1, contentSha256: digest, learning:params.learning },
      });
    } else {
      const nextVersion = existing.version + 1;
      db.prepare(
        `UPDATE agent_personas
            SET principal_id = ?, version = ?, content_text = ?, content_sha256 = ?, updated_by = ?, updated_at = ?
          WHERE persona_id = ?`,
      ).run(params.principalId, nextVersion, normalized, digest, params.principalId, params.now, DEFAULT_PERSONA_ID);
      writeAuditEvent(db, {
        entityType: "agent_persona",
        entityId: DEFAULT_PERSONA_ID,
        eventKey: `persona:v${nextVersion}:${params.now}`,
        eventType: "persona_updated",
        occurredAt: params.now,
        details: { principalId: params.principalId, version: nextVersion, contentSha256: digest, learning:params.learning },
      });
    }

    return getAgentPersona(db, params.principalId)!;
  });
}

export function isPersonaAuthorizedForDestination(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    provider: string;
    modelId: string;
    baseUrl: string;
    slotName: string;
  },
): boolean {
  const grants = listDestinationDisclosureGrants(db, params);
  const srcId = personaSourceId(DEFAULT_PERSONA_ID);
  return grants.some((grant) => matchesPersonaDisclosureGrant(grant, srcId, params));
}
