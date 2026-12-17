import { removeTestScratch } from "../support/scratch.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sandboxInstallationId } from "../../src/capabilities/sandbox/index.ts";
import { createRoutineWithGovernance, RoutinePoller } from "../../src/capabilities/timers/routines.ts";
import { docker, stageThreeResources } from "../../src/capabilities/sandbox/resources.ts";
import { upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { reserveBudget, settleBudgetReservation } from "../../src/governance/budget.ts";
import { HostCredentialVault, parseStageProfile, synchronizeConsoleTokenFingerprints } from "../../src/governance/credentials.ts";
import { GOV_SCHEMA_SQL, openGovernanceDb } from "../../src/governance/db.ts";
import { checkRecordedSourceReadStillAuthorized, grantModelDisclosure, grantSourceRead, recordConversationSource, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { createPairedBackupSnapshot, verifyPairedBackupManifest } from "../../src/governance/recovery.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { checkpointPairedBackupTrace, inspectPairedBackupTraceIdentity } from "../../src/runtime/pi-sdk/index.ts";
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

const legacyPath = path.join(directory, "migration10.sqlite");
const legacy = new DatabaseSync(legacyPath);
legacy.exec(GOV_SCHEMA_SQL);
legacy.exec("PRAGMA user_version = 10; CREATE TABLE sandbox_jobs (legacy_fixture INTEGER); INSERT INTO sandbox_jobs VALUES (37)");
legacy.prepare("INSERT INTO audit_events(entity_type, entity_id, event_key, event_type, occurred_at) VALUES (?, ?, ?, ?, ?)")
  .run("fixture", "historical", "migration-10", "fixture_preserved", now);
legacy.close();
assert.throws(() => openGovernanceDb(legacyPath), /sandbox_jobs/);
const afterFailure = new DatabaseSync(legacyPath);
assert.equal(afterFailure.prepare("PRAGMA user_version").get()?.["user_version"], 10);
assert.equal(afterFailure.prepare("SELECT legacy_fixture FROM sandbox_jobs").get()?.["legacy_fixture"], 37);
assert.equal(afterFailure.prepare("SELECT name FROM sqlite_master WHERE name = 'auth_token_fingerprints'").get(), undefined);
afterFailure.exec("DROP TABLE sandbox_jobs");
afterFailure.close();
const first = openGovernanceDb(legacyPath).db;
const second = openGovernanceDb(legacyPath).db;
for (const db of [first, second]) {
  assert.equal(db.prepare("PRAGMA user_version").get()?.["user_version"], 24);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sandbox_jobs").get()?.["n"], 0);
  assert.equal(db.prepare("SELECT event_type FROM audit_events WHERE event_key = 'migration-10'").get()?.["event_type"], "fixture_preserved");
  db.close();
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
  const nextDay = now + 86_400_000;
  const next = reserveBudget(host.govDb, {
    requestId: "budget-next-day", runtimeEpoch, conversationId, ownerTaskId: "prod-next", purpose: "router",
    upperMu: 99, now: nextDay, binding: {}, defaultDayLimitMu: 100,
  }).reservation;
  assert.notEqual(next.day_account, reservations[0]!.day_account);
  for (const r of reservations) {
    assert.throws(() => reserveBudget(host!.govDb, {
      requestId: `denied-${r.owner_task_id}`, runtimeEpoch, conversationId, ownerTaskId: r.owner_task_id,
      purpose: "router", upperMu: 1, now, binding: {},
    }), /Insufficient task budget/);
    const another = r.owner_task_id + "-fresh";
    host.govDb.prepare("INSERT INTO budget_pool_bindings VALUES (?, ?, ?, ?, ?)").run(runtimeEpoch, another, principalId, scopeId, r.owner_task_id);
    assert.throws(() => reserveBudget(host!.govDb, {
      requestId: "denied-day-" + another, runtimeEpoch, conversationId, ownerTaskId: another, purpose: "router",
      upperMu: 1, now, binding: {},
    }), /Insufficient day budget/);
    settleBudgetReservation(host.govDb, { requestId: r.request_id, actualMu: 33, eventKey: "settle", now: nextDay });
    const charged: Record<string, unknown> | undefined = host.govDb.prepare("SELECT charged_mu FROM budget_accounts WHERE account_id = ?").get(r.day_account);
    assert.equal(charged?.["charged_mu"], 33);
    if (r.owner_task_id === "prod") {
      // Both isolated pools are still full. Production can use the capacity freed by its own receipt.
      for (const isolated of reservations.slice(1)) {
        assert.equal(host.govDb.prepare("SELECT held_mu FROM budget_accounts WHERE account_id = ?").get(isolated.day_account)?.["held_mu"], 100);
      }
      reserveBudget(host.govDb, { requestId: "prod-while-isolated-full", runtimeEpoch, conversationId, ownerTaskId: "prod-fresh",
        purpose: "router", upperMu: 67, now, binding: {} });
      settleBudgetReservation(host.govDb, { requestId: "prod-while-isolated-full", actualMu: 0, eventKey: "fixture-release", now });
    }
  }
  const oldShadow = reservations[1]!;
  const nextShadow = reserveBudget(host.govDb, {
    requestId: "shadow-same-task-next-day", runtimeEpoch, conversationId, ownerTaskId: "shadow", purpose: "router",
    upperMu: 67, now: nextDay, binding: {},
  }).reservation;
  assert.equal(nextShadow.task_account, oldShadow.task_account);
  assert.notEqual(nextShadow.day_account, oldShadow.day_account);
  assert.equal(host.govDb.prepare("SELECT charged_mu FROM budget_accounts WHERE account_id = ?").get(oldShadow.day_account)?.["charged_mu"], 33);

  assert.equal(host.govDb.prepare("SELECT held_mu FROM budget_accounts WHERE account_id = ?").get(next.day_account)?.["held_mu"], 99);
  const ready = new Int32Array(new SharedArrayBuffer(4));
  const workers = ["parallel-a", "parallel-b"].map((ownerTaskId) => new Worker(`
    const { workerData, parentPort } = require("node:worker_threads");
    Promise.all([import(workerData.dbModule), import(workerData.budgetModule)]).then(([database, budget]) => {
      const { db } = database.openGovernanceDb(workerData.dbPath);
      const barrier = workerData.ready;
      Atomics.add(barrier, 0, 1);
      Atomics.notify(barrier, 0);
      while (Atomics.load(barrier, 0) < 2) {
        if (Atomics.wait(barrier, 0, 1, 5000) === "timed-out") throw new Error("Budget contention barrier timed out");
      }
      try {
        budget.reserveBudget(db, workerData.params);
        parentPort.postMessage("reserved");
      } catch (error) {
        parentPort.postMessage(error.message);
      } finally { db.close(); }
    });
  `, { eval: true, workerData: {
    ready, dbPath: host!.govPath,
    dbModule: new URL("../../src/governance/db.ts", import.meta.url).href,
    budgetModule: new URL("../../src/governance/budget.ts", import.meta.url).href,
    params: { requestId: ownerTaskId, runtimeEpoch, conversationId, ownerTaskId, purpose: "router",
      upperMu: 1, now: nextDay, binding: {} },
  } }));
  const contention = await Promise.all(workers.map(async (worker) => (await once(worker, "message"))[0] as string));
  assert.equal(contention.filter((value) => value === "reserved").length, 1, contention.join(", "));
  assert.equal(contention.filter((value) => value.startsWith("Insufficient day budget")).length, 1, contention.join(", "));
  assert.equal(host.govDb.prepare("SELECT held_mu FROM budget_accounts WHERE account_id = ?").get(next.day_account)?.["held_mu"], 100);

  const freshLogin = await fetch(web.baseUrl + "/api/auth/login", {
    method: "POST", headers: { origin: web.baseUrl, "content-type": "application/json" },
    body: JSON.stringify({ token: initialToken }),
  });
  assert.equal(freshLogin.status, 200);
  await freshLogin.json();
  const recoveryCookie = freshLogin.headers.get("set-cookie")!.split(";")[0]!;
  const grant = grantSourceRead(host.govDb, { principalId, scopeId, sourceType: "memory", resourceId: "memory:project", operations: ["read"], now });
  const memoryChecks = [];
  for (const reason of ["expired", "quarantined", "tombstoned", "revoked"]) {
    const noteId = "synthetic-foundation-note-" + reason;
    const marker = "SYNTHETIC_MEMORY_MARKER_" + reason;
    const live = await host.createManagedConversation({ principalId, slotName: "router" });
    const id = String(live.id);
    // Measure the fixture's TTL from its insertion, after platform startup and budget contention.
    const noteNow = Date.now();
    const { note } = upsertMemoryNote(host.govDb, {
      conversation: { runtimeEpoch, conversationId: id },
      noteId, principalId, scopeId, domain: "project", tier: "L1", title: marker, body: marker,
      expiresAt: noteNow + 60_000, now: noteNow,
    });
    grantModelDisclosure(host.govDb, { principalId, scopeId, sourceType: "memory", sourceId: "memory:" + noteId,
      provider: "fake-local", modelId: "fixture-router", baseUrl: model.baseUrl, slotName: "router", now });
    const source = recordConversationSource(host.govDb, {
      runtimeEpoch, conversationId: id, principalId, sourceType: "memory", sourceId: "memory:" + noteId,
      versionRef: "v1", title: marker, contentDigest: note.content_digest, metadata: { domain: "project" }, now,
    });
    const sourceCheck = () => checkRecordedSourceReadStillAuthorized(host!.govDb, { principalId, scopeId, source, now: Date.now() });
    assert.equal(sourceCheck().ok, true);
    const snapshotUrl: string = web.baseUrl + "/api/conversations/" + id + "/snapshot";
    const before: Response = await fetch(snapshotUrl, { headers: { cookie: recoveryCookie } });
    assert.equal(before.status, 200);
    assert.ok((await before.text()).includes(marker), reason + " source missing before invalidation");
    if (reason === "expired") host.govDb.prepare("UPDATE memory_notes SET expires_at = ? WHERE note_id = ?").run(noteNow - 1, noteId);
    if (reason === "quarantined") host.govDb.prepare("UPDATE memory_notes SET quarantined = 1 WHERE note_id = ?").run(noteId);
    if (reason === "tombstoned") host.govDb.prepare("INSERT INTO memory_tombstones VALUES (?, ?, 'fixture')").run(noteId, now);
    if (reason === "revoked") revokeSourceReadGrant(host.govDb, { grantId: grant.grant_id, reason: "fixture", now });
    assert.equal(sourceCheck().ok, false, reason);
    await host.submitChatCommand({ runtimeEpoch, conversationId: id, principalId, chatKey: "blocked-" + reason, content: "Synthetic source authorization check" });
    const deadline = performance.now() + 8_000;
    const denied = host.govDb.prepare(`SELECT 1 FROM audit_events WHERE event_type = 'budget_denied'
      AND json_extract(details_json, '$.conversationId') = ? AND details_json LIKE '%source_read_revoked%'`);
    while (!denied.get(id)) {
      assert.ok(performance.now() < deadline, "Expected a physical-send denial for " + reason);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const snapshot = await fetch(snapshotUrl, { headers: { cookie: recoveryCookie } });
    assert.equal(snapshot.status, 200);
    assert.ok(!(await snapshot.text()).includes(marker), reason + " exposed by snapshot");
    const events: Response = await fetch(web.baseUrl + "/api/conversations/" + id + "/events", {
      headers: { cookie: recoveryCookie }, signal: AbortSignal.timeout(6000),
    });
    assert.equal(events.status, 200);
    const stream = events.body!.getReader();
    const message = await stream.read();
    assert.equal(message.done, false);
    assert.ok(!Buffer.from(message.value).toString("utf8").includes(marker), reason + " exposed by SSE");
    await stream.cancel();
    assert.equal((await model.stats()).totalPhysicalRequests, 0, reason);
    memoryChecks.push(reason);
  }
  const physicalRequests = (await model.stats()).totalPhysicalRequests;

  // A poll that was already admitted must finish writing its receipt before shutdown closes SQLite.
  const scheduled = createRoutineWithGovernance(host.govDb, {
    principalId, scopeId, name: "Synthetic shutdown", prompt: "Synthetic no-op",
    timezone: "UTC", scheduleSpec: { kind: "daily", hour: 9, minute: 0 },
    nextRunUtcMs: now, confirmed: true, now: now - 60_000,
  });
  assert.ok(scheduled.ok);
  let admittedPoll!: () => void;
  let releasePoll!: () => void;
  const admission = new Promise<void>((resolve) => { admittedPoll = resolve; });
  const release = new Promise<void>((resolve) => { releasePoll = resolve; });
  const poller = new RoutinePoller({ govDb: host.govDb, now: () => now, admitTrigger: async () => {
    admittedPoll();
    await release;
    return { outcome: "PENDING_RECONCILE", reason: "shutdown_fixture" };
  } });
  const polling = poller.pollOnce();
  await admission;
  let stopped = false;
  const stopping = poller.stop().then(() => { stopped = true; });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(stopped, false);
  releasePoll();
  await stopping;
  assert.equal((await polling).pendingReconcileCount, 1);
  assert.equal((await poller.pollOnce()).dueCount, 0);

  await web.close();
  web = undefined;
  host.govDb.prepare(`
    INSERT INTO background_worker_bindings VALUES (?, 'task-fixture', ?, 'child-fixture', ?, ?,
      'owner-fixture', 'input-fixture', 'report-fixture', 'PREPARED', NULL, NULL)
  `).run(runtimeEpoch, conversationId, principalId, scopeId);
  await host.close();
  host = undefined;
  await assert.rejects(AegisHostRuntime.start({ ...config, egressPolicy: { stage: 2 } }), /Stage three recovery required/);
  host = await AegisHostRuntime.start(config);
  host.govDb.exec("UPDATE background_worker_bindings SET status = 'CANCELLED'");
  await host.close();
  host = undefined;
  const installationId = sandboxInstallationId(dataDir);
  const orphan = stageThreeResources({ installationId, runtimeEpoch, jobId: "orphan-downgrade", phase: "execution", attempt: 1 })
    .find((resource) => resource.role === "output")!;
  const labelArgs = Object.entries(orphan.labels).flatMap(([key, value]) => ["--label", key + "=" + value]);
  await docker(["volume", "create", ...labelArgs, orphan.name]);
  const orphanCount = async () => (await docker(["volume", "ls", "--filter",
    "label=io.aegispi.stage3.installation=" + installationId, "--quiet"])).split(/\r?\n/).filter(Boolean).length;
  try {
    await assert.rejects(AegisHostRuntime.start({ ...config, egressPolicy: { stage: 2 } }), /Stage three recovery required/);
    assert.equal(await orphanCount(), 1);
    host = await AegisHostRuntime.start(config);
    assert.equal(await orphanCount(), 0);
    await host.close();
    host = undefined;
  } finally {
    if (await orphanCount()) await docker(["volume", "rm", orphan.name]);
  }
  const conflict = orphan.name + "-invalid";
  try {
    await docker(["volume", "create", "--label", "io.aegispi.stage3.installation=" + installationId, conflict]);
    await assert.rejects(AegisHostRuntime.start(config), /Docker resources require reconciliation/);
    assert.equal(await orphanCount(), 1);
    const inspect = openGovernanceDb(path.join(dataDir, "aegis-gov.sqlite")).db;
    try {
      assert.equal(inspect.prepare(`SELECT event_type FROM audit_events WHERE entity_type = 'sandbox_inventory'
        AND entity_id = ? ORDER BY seq DESC LIMIT 1`).get(installationId)?.["event_type"], "sandbox_inventory_pending_reconcile");
    } finally { inspect.close(); }
    await docker(["volume", "rm", conflict]);
    await assert.rejects(AegisHostRuntime.start({ ...config, egressPolicy: { stage: 2 } }), /Stage three recovery required/);
    host = await AegisHostRuntime.start(config);
    await host.close();
    host = undefined;
  } finally {
    if (await orphanCount()) await docker(["volume", "rm", conflict]);
  }
  host = await AegisHostRuntime.start({ ...config, egressPolicy: { stage: 2 } });
  await host.close();
  host = undefined;

  const backup = path.join(directory, "backup");
  const maintenance = (...args: string[]) => spawnSync(process.execPath, [
    path.resolve("src/index.ts"), "--stage", "3", "--data-dir", dataDir, ...args,
  ], { encoding: "utf8" });
  const drill = path.join(directory, "restore-drill");
  for (const args of [["--paired-backup", drill], ["--verify-paired-backup", drill]]) {
    const result = maintenance(...args);
    assert.equal(result.status, 0, result.stderr);
  }
  host = await AegisHostRuntime.start(config);
  const upgraded = await host.createManagedConversation({ principalId, slotName: "router" });
  const busy = maintenance("--restore-paired-backup", drill);
  assert.equal(busy.status, 1);
  assert.match(busy.stderr, /already owned/);
  await host.close();
  host = undefined;
  const changed = new DatabaseSync(path.join(dataDir, "aegis-gov.sqlite"));
  const ledgerBefore = changed.prepare("SELECT count(*) AS n FROM budget_reservations").get();
  changed.exec("CREATE TABLE synthetic_upgrade (value INTEGER)");
  changed.close();
  const originals = ["aegis-gov.sqlite", "pi-durable.sqlite"].map((name) => path.join(dataDir, name));
  const originalBytes = originals.map((file) => readFileSync(file));
  const obstructedSidecar = path.join(dataDir, "pi-durable.sqlite-shm");
  mkdirSync(obstructedSidecar);
  try {
    const failed = maintenance("--restore-paired-backup", drill);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /non-regular database file/);
    assert.deepEqual(originals.map((file) => readFileSync(file)), originalBytes);
  } finally { rmdirSync(obstructedSidecar); }
  const restored = maintenance("--restore-paired-backup", drill);
  assert.equal(restored.status, 0, restored.stderr);
  const rollback = new DatabaseSync(path.join(JSON.parse(restored.stdout).rollbackDirectory, "aegis-gov.sqlite"));
  assert.ok(rollback.prepare("SELECT name FROM sqlite_master WHERE name = 'synthetic_upgrade'").get());
  rollback.close();
  host = await AegisHostRuntime.start(config);
  assert.equal(host.runtimeEpoch, runtimeEpoch);
  assert.deepEqual(host.govDb.prepare("SELECT count(*) AS n FROM budget_reservations").get(), ledgerBefore);
  assert.equal(host.govDb.prepare("SELECT name FROM sqlite_master WHERE name = 'synthetic_upgrade'").get(), undefined);
  const restoredConversation = host.govDb.prepare("SELECT 1 FROM conversation_scopes WHERE conversation_id = ? AND runtime_epoch = ?");
  assert.ok(restoredConversation.get(conversationId, runtimeEpoch));
  assert.equal(restoredConversation.get(String(upgraded.id), runtimeEpoch), undefined);
  await host.close();
  host = undefined;
  const manifest = await createPairedBackupSnapshot(dataDir, backup, inspectPairedBackupTraceIdentity, checkpointPairedBackupTrace);
  assert.equal(manifest.runtime_epoch, runtimeEpoch);
  assert.deepEqual(await verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), manifest);
  const govBackup = path.join(backup, "aegis-gov.sqlite");
  const bytes = readFileSync(govBackup);
  bytes[100] = bytes[100]! ^ 1;
  writeFileSync(govBackup, bytes);
  await assert.rejects(verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), /digest mismatch/);
  const corrupt = maintenance("--restore-paired-backup", backup);
  assert.equal(corrupt.status, 1);
  assert.match(corrupt.stderr, /digest mismatch/);
  console.log(JSON.stringify({ status: "PASS", node: process.version, sqlite: process.versions.sqlite,
    migrationRollback: true, budgetPools: reservations.length, oldCookieStatus: 401, oldSseClosed: true,
    downgradeBlocked: true, inventoryConflictPersisted: true, inFlightPollDrained: true, orphanCleanupCount: await orphanCount(), tamperedPairRejected: true,
    crossDayContention: contention, memoryChecks, physicalRequests }));
} finally {
  try { await web?.close(); } finally {
    try { await host?.close(); } finally { await model.stop(); }
  }
}
removeTestScratch(directory, "aegis-stage3-foundation-");
