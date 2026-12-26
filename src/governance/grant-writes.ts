import type { DatabaseSync } from "node:sqlite";
import type { SourceReadGrantRow, ModelDisclosureGrantRow, SourceType } from "./policy.ts";
import { mintId } from "./canonical.ts";
import { withImmediateTx, writeAuditEvent } from "./db.ts";

export function grantSourceRead(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    sourceType: SourceType;
    resourceId: string;
    operations: string[];
    constraints?: Record<string, unknown>;
    now: number;
  },
): SourceReadGrantRow {
  return withImmediateTx(db, () => grantSourceReadInTx(db, params));
}

export function grantSourceReadInTx(db: DatabaseSync, params: Parameters<typeof grantSourceRead>[1]): SourceReadGrantRow {
  if (!db.isTransaction) throw Error("Grant requires a transaction");
  const grantId = mintId("srg");
  db.prepare(
    `INSERT INTO source_read_grants(
       grant_id, principal_id, scope_id, source_type, resource_id,
       operations_json, constraints_json, created_at, revoked_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    grantId,
    params.principalId,
    params.scopeId,
    params.sourceType,
    params.resourceId,
    JSON.stringify(params.operations),
    JSON.stringify(params.constraints ?? {}),
    params.now,
  );
  writeAuditEvent(db, {
    entityType: "source_read_grant",
    entityId: grantId,
    eventKey: `grant:${grantId}`,
    eventType: "source_read_granted",
    occurredAt: params.now,
    details: {
      principalId: params.principalId,
      scopeId: params.scopeId,
      sourceType: params.sourceType,
      resourceId: params.resourceId,
      operations: params.operations,
      constraints: params.constraints ?? {},
    },
  });
  return db
    .prepare("SELECT * FROM source_read_grants WHERE grant_id = ?")
    .get(grantId) as unknown as SourceReadGrantRow;
}

export function grantModelDisclosure(
  db: DatabaseSync,
  params: {
    principalId: string;
    scopeId: string;
    sourceType: string;
    sourceId: string;
    provider: string;
    modelId: string;
    baseUrl: string;
    slotName: string;
    now: number;
  },
): ModelDisclosureGrantRow {
  return withImmediateTx(db, () => grantModelDisclosureInTx(db, params));
}

export function grantModelDisclosureInTx(db: DatabaseSync, params: Parameters<typeof grantModelDisclosure>[1]): ModelDisclosureGrantRow {
  if (!db.isTransaction) throw Error("Grant requires a transaction");
  const normalizedUrl = params.baseUrl.replace(/\/+$/, "");
  const grantId = mintId("mdg");
  db.prepare(
    `INSERT INTO model_disclosure_grants(
       grant_id, principal_id, scope_id, source_type, source_id,
       provider, model_id, base_url, slot_name, created_at, revoked_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    grantId,
    params.principalId,
    params.scopeId,
    params.sourceType,
    params.sourceId,
    params.provider,
    params.modelId,
    normalizedUrl,
    params.slotName,
    params.now,
  );
  writeAuditEvent(db, {
    entityType: "model_disclosure_grant",
    entityId: grantId,
    eventKey: `grant:${grantId}`,
    eventType: "model_disclosure_granted",
    occurredAt: params.now,
    details: {
      principalId: params.principalId,
      scopeId: params.scopeId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      provider: params.provider,
      modelId: params.modelId,
      baseUrl: normalizedUrl,
      slotName: params.slotName,
    },
  });
  return db
    .prepare("SELECT * FROM model_disclosure_grants WHERE grant_id = ?")
    .get(grantId) as unknown as ModelDisclosureGrantRow;
}
