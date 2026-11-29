import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { reserveBudget, settleBudgetReservation } from "../../src/governance/budget.ts";
import { HostCredentialVault, parseStageProfile, synchronizeConsoleTokenFingerprints } from "../../src/governance/credentials.ts";
import { GOV_SCHEMA_SQL, migrateStageThreeSchema } from "../../src/governance/db.ts";
import { checkRecordedSourceReadStillAuthorized, grantSourceRead, recordConversationSource } from "../../src/governance/policy.ts";
import { createPairedBackupSnapshot, verifyPairedBackupManifest } from "../../src/governance/recovery.ts";
import { AegisHostRuntime, inspectPairedBackupTraceIdentity, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";

const directory = mkdtempSync(path.join(tmpdir(), "aegis-stage3-foundation-"));
const dataDir = path.join(directory, "host");
const scopeId = "scope:default";
const principalId = "owner";
const now = Date.now();

assert.deepEqual(["1", "2", "3"].map(parseStageProfile), [1, 2, 3]);
for (const input of ["", "0", "4", "03", "true"]) assert.throws(() => parseStageProfile(input));
const invalidStage = spawnSync(process.execPath, [path.resolve("src/index.ts"), "--stage", "4"], { encoding: "utf8" });
assert.equal(invalidStage.status, 1);
assert.match(invalidStage.stderr, /Invalid stage/);

const interrupted = new DatabaseSync(path.join(directory, "migration10.sqlite"));
try {
  interrupted.exec(GOV_SCHEMA_SQL);
  interrupted.exec("PRAGMA user_version = 10; CREATE TABLE sandbox_jobs (legacy_fixture INTEGER)");
  assert.throws(() => migrateStageThreeSchema(interrupted), /sandbox_jobs/);
  assert.equal(interrupted.prepare("PRAGMA user_version").get()?.["user_version"], 10);
  assert.equal(interrupted.prepare("SELECT name FROM sqlite_master WHERE name = 'auth_token_fingerprints'").get(), undefined);
  interrupted.exec("DROP TABLE sandbox_jobs");
  migrateStageThreeSchema(interrupted);
  migrateStageThreeSchema(interrupted);
  assert.equal(interrupted.prepare("PRAGMA user_version").get()?.["user_version"], 11);
} finally {
  interrupted.close();
}

const model = await startFakeModelServer(path.join(directory, "fake-model"));
const vault = new HostCredentialVault();
vault.registerSlot({
  slotId: "slot:s3", provider: "fake-local", allowedBaseUrls: [model.baseUrl],
  allowedModelIds: ["fixture-router", "fixture-worker"], priceVersion: "s3-fixture",
}, "SYNTHETIC_STAGE_THREE_MODEL_KEY");
const config: AegisHostConfig = {
  dataDir, vault, egressPolicy: { stage: 3 },
  smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "synthetic@local.test" },
  modelSlots: (["router", "worker"] as const).map((slotName) => ({
    slotName, provider: "fake-local", modelId: `fixture-${slotName}`,
    baseUrl: model.baseUrl, credentialSlotId: "slot:s3", contextWindow: 128_000,
    maxTokens: 1024, outboundAuthorized: true,
    priceSchedule: { priceVersion: "s3-fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
      syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
  })),
};
const initialToken = "SYNTHETIC_CONSOLE_STAGE3_INITIAL";
const rotatedToken = "SYNTHETIC_CONSOLE_STAGE3_ROTATED";
let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;

try {
  host = await AegisHostRuntime.start({ ...config, consoleCredentials: new Map([[principalId, initialToken]]) });
  web = await startWebServer({ host, port: 0, consoleToken: initialToken });
  const login = await fetch(`${web.baseUrl}/api/auth/login`, {
    method: "POST", headers: { origin: web.baseUrl, "content-type": "application/json" },
    body: JSON.stringify({ token: initialToken }),
  });
  assert.equal(login.status, 200);
  await login.json();
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const conversation = await host.createManagedConversation({ principalId, slotName: "router" });
  const conversationId = String(conversation.id);
  const runtimeEpoch = host.runtimeEpoch;
  const snapshot = await fetch(`${web.baseUrl}/api/conversations/${conversationId}/snapshot`, { headers: { cookie } });
  assert.equal(snapshot.status, 200);
  const projection = await snapshot.json() as { streamCursor?: string };
  assert.ok(projection);
  const stream = await fetch(`${web.baseUrl}/api/conversations/${conversationId}/events`, {
    headers: { cookie }, signal: AbortSignal.timeout(6_000),
  });
  assert.equal(stream.status, 200);
  assert.ok(stream.body);
  const reader = stream.body.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);
  assert.doesNotMatch(Buffer.from(first.value).toString("utf8"), /event: resync/);
  synchronizeConsoleTokenFingerprints(host.govDb, new Map([[principalId, rotatedToken]]), now);
  let message = await reader.read();
  while (!message.done) message = await reader.read();
  assert.equal((await fetch(`${web.baseUrl}/api/conversations`, { headers: { cookie } })).status, 401);
  const audit = host.govDb.prepare("SELECT count(*) AS n FROM audit_events WHERE event_type = 'console_token_rotated_sessions_revoked'").get();
  assert.equal(audit?.["n"], 1);

  const poolOwners = ["prod", "shadow", "summary"] as const;
  for (const pool of poolOwners) {
    host.govDb.prepare("INSERT INTO budget_pool_bindings VALUES (?, ?, ?, ?, ?)").run(runtimeEpoch, pool, principalId, scopeId, pool);
  }
  const reservations = poolOwners.map((ownerTaskId) => reserveBudget(host!.govDb, {
    requestId: `budget-${ownerTaskId}`, runtimeEpoch, conversationId, ownerTaskId, purpose: "router",
    upperMu: 100, now, binding: {}, defaultTaskLimitMu: 100, defaultDayLimitMu: 100,
  }).reservation);
  assert.equal(new Set(reservations.map((r) => r.day_account)).size, poolOwners.length);
  for (const r of reservations) {
    assert.throws(() => reserveBudget(host!.govDb, {
      requestId: `denied-${r.owner_task_id}`, runtimeEpoch, conversationId, ownerTaskId: r.owner_task_id,
      purpose: "router", upperMu: 1, now, binding: {},
    }), /Insufficient task budget/);
    settleBudgetReservation(host.govDb, { requestId: r.request_id, actualMu: 33, eventKey: "settle", now: now + 86_400_000 });
    const charged: Record<string, unknown> | undefined = host.govDb.prepare("SELECT charged_mu FROM budget_accounts WHERE account_id = ?").get(r.day_account);
    assert.equal(charged?.["charged_mu"], 33);
  }

  const noteId = "synthetic-foundation-note";
  const title = "Synthetic project note";
  const { note } = upsertMemoryNote(host.govDb, {
    noteId, principalId, scopeId, domain: "project", tier: "L1", title, body: "Synthetic meeting notes",
    expiresAt: now + 60_000, now,
  });
  grantSourceRead(host.govDb, { principalId, scopeId, sourceType: "memory", resourceId: "memory:project", operations: ["read"], now });
  const source = recordConversationSource(host.govDb, {
    runtimeEpoch, conversationId, principalId, sourceType: "memory", sourceId: `memory:${noteId}`,
    versionRef: "v1", title, contentDigest: note.content_digest, metadata: { domain: "project" }, now,
  });
  const sourceCheck = (at: number) => checkRecordedSourceReadStillAuthorized(host!.govDb, { principalId, scopeId, source, now: at });
  assert.equal(sourceCheck(now).ok, true);
  assert.equal(sourceCheck(now + 60_000).ok, false);
  host.govDb.prepare("UPDATE memory_notes SET quarantined = 1 WHERE note_id = ?").run(noteId);
  assert.equal(sourceCheck(now).ok, false);
  host.govDb.prepare("UPDATE memory_notes SET quarantined = 0 WHERE note_id = ?").run(noteId);
  host.govDb.prepare("INSERT INTO memory_tombstones VALUES (?, ?, 'fixture')").run(noteId, now);
  assert.equal(sourceCheck(now).ok, false);
  await host.submitChatCommand({ runtimeEpoch, conversationId, principalId, chatKey: "blocked", content: "Synthetic request" });
  const deadline = Date.now() + 6_000;
  while (host.govDb.prepare("SELECT 1 FROM audit_events WHERE event_type = 'budget_denied' AND details_json LIKE '%source_read_revoked%'").get() === undefined) {
    assert.ok(Date.now() < deadline, "Expected a physical-send denial.");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const physicalRequests = (await model.stats()).totalPhysicalRequests;
  assert.equal(physicalRequests, 0);

  host.govDb.prepare(`
    INSERT INTO background_worker_bindings VALUES (?, 'task-fixture', ?, 'child-fixture', ?, ?,
      'owner-fixture', 'input-fixture', 'report-fixture', 'PREPARED', NULL, NULL)
  `).run(runtimeEpoch, conversationId, principalId, scopeId);
  await web.close();
  web = undefined;
  await host.close();
  host = undefined;
  await assert.rejects(AegisHostRuntime.start({ ...config, egressPolicy: { stage: 2 } }), /Stage three recovery required/);
  host = await AegisHostRuntime.start(config);
  host.govDb.exec("UPDATE background_worker_bindings SET status = 'CANCELLED'");
  await host.close();
  host = await AegisHostRuntime.start({ ...config, egressPolicy: { stage: 2 } });
  await host.close();
  host = undefined;

  const backup = path.join(directory, "backup");
  const manifest = await createPairedBackupSnapshot(dataDir, backup, inspectPairedBackupTraceIdentity);
  assert.equal(manifest.runtime_epoch, runtimeEpoch);
  assert.deepEqual(await verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), manifest);
  const govBackup = path.join(backup, "aegis-gov.sqlite");
  const bytes = readFileSync(govBackup);
  bytes[100] = bytes[100]! ^ 1;
  writeFileSync(govBackup, bytes);
  await assert.rejects(verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), /digest mismatch/);
  console.log(JSON.stringify({ status: "PASS", node: process.version, sqlite: process.versions.sqlite,
    migrationRollback: true, budgetPools: reservations.length, oldCookieStatus: 401, oldSseClosed: true,
    downgradeBlocked: true, tamperedPairRejected: true, physicalRequests }));
} finally {
  try { await web?.close(); } finally {
    try { await host?.close(); } finally { await model.stop(); }
  }
}
