// Run from the pinned pre-upgrade checkout. Keep outputs outside the repository.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, openCognitiveFixture, owner, router } from "../../tests/fakes/cognitive-fixture.ts";
import { copyFixture } from "../../tests/support/copy-fixture.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { addLink } from "../../src/governance/project-links.ts";
import { hasProjectConfirmations, rememberProjectConfirmation } from "../../src/governance/project-disclosure.ts";
import { grantModelDisclosure, memoryModelSourceId, recordConversationSource } from "../../src/governance/policy.ts";
import { upsertMemoryNote, deleteMemoryNoteWithTombstone } from "../../src/capabilities/memory/store.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { createVaultWriter } from "../../src/capabilities/cognitive/vault-writer.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { proposeOrGetApproval, decideApproval } from "../../src/governance/approvals.ts";
import { claimEffectForSubmission, recoverSubmittingEffectsToUnknown } from "../../src/governance/effects.ts";
import { reserveBudget } from "../../src/governance/budget.ts";
import { answerBusinessDecision } from "../../src/governance/decisions.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createPairedBackupSnapshot, verifyPairedBackupManifest, restorePairedBackupSnapshot } from "../../src/governance/recovery.ts";
import { checkpointPairedBackupTrace, inspectPairedBackupTraceIdentity as inspect } from "../../src/runtime/pi-sdk/index.ts";

assert.equal(JSON.parse(readFileSync("node_modules/@earendil-works/pi-durable/package.json","utf8")).version,"1.10.0");
const root = mkdtempSync(join(tmpdir(), "aegis-v5-pair-"));
console.log(root);
const data = (name: string) => join(root, name, "data");
const vault = (name: string) => join(root, name, "vault");
const dbPath = (name: string) => join(data(name), "aegis-gov.sqlite");
const settings = "operator-settings.json";
const config = JSON.stringify({ trustProfile: "standard", routerMaxTokens: 2048 });
const page = "wiki/topics/sample.md";
const raw = "raw/2026-12/sample";
const body = "# MySQL\n锁已完成";
const fake = await startFakeModelServer(join(root, "fake"));
const open = (name: string) => openCognitiveFixture(data(name), vault(name), fake.baseUrl);
function setFileModes(dir: string, mode: number) {
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) chmodSync(join(file.parentPath, file.name), mode);
  }
}
// The old SDK runs migrations even for identity checks. Never inspect the sealed pair in place.
function workingCopy(pair: string, name: string) {
  const dir = join(root, "copies", name);
  copyFixture(join(root, pair), dir);
  setFileModes(dir, 0o600);
  return dir;
}
const save = async (name: string, pair: string) => {
  const dir = join(root, pair);
  const manifest = await createPairedBackupSnapshot(data(name), dir, inspect, checkpointPairedBackupTrace);
  setFileModes(dir, 0o444);
  assert.deepEqual(await verifyPairedBackupManifest(workingCopy(pair, "verify-" + pair), inspect), manifest);
  return manifest;
};
async function restore(pair: string, name: string) {
  await restorePairedBackupSnapshot(data(name), workingCopy(pair, name), inspect);
  copyFixture(vault("original"), vault(name));
  copyFixture(join(data("original"), settings), join(data(name), settings));
  setFileModes(vault(name), 0o600);
  chmodSync(join(data(name), settings), 0o600);
}
function seed(db: DatabaseSync, runtimeEpoch: string, conversationId: string, approvalChat: string) {
  const now = Date.now();
  const identity = { ...owner, runtimeEpoch, conversationId };
  const store = createProjectStore(db, actor => actor.principalId === "owner");
  const { projectId } = store.save(owner, { action: "create", name: "MySQL", goal: "继续学习", receipt: "create-project" });
  const payload = "下一步慢 SQL";
  store.save(owner, { action: "entries", projectId, expectedRevision: 1, receipt: "save-decision",
    entries: [{ kind: "decision", status: "confirmed", origin: "personal_judgment", body: payload }] });
  const linkId = addLink(db, projectId, { kind: "conversation", id: conversationId, title: "学习",
    version: "v1", epoch: runtimeEpoch, binding: null, automatic: false, text: "" }, now);
  const destination = { provider: "fake-local", modelId: router, baseUrl: fake.baseUrl, slotName: "router" };
  const source = recordConversationSource(db, { ...identity, sourceType: "project_context", sourceId: projectId,
    versionRef: "temporary", title: "MySQL", contentDigest: sha256Hex(payload), now });
  rememberProjectConfirmation(db, { ...identity, recordId: source.record_id, nonce: "temporary", projectId,
    linkId, scopeEpoch: 1, destination, payload, current: () => true });
  assert.ok(hasProjectConfirmations(db));
  const noteId = "old-note";
  upsertMemoryNote(db, { ...owner, operator: true, noteId, domain: "projects", tier: "L2", title: "旧记录", body, version: 1, now });
  grantModelDisclosure(db, { ...owner, ...destination, sourceType: "memory", sourceId: memoryModelSourceId(noteId, 1), slotName: "*", now });
  deleteMemoryNoteWithTombstone(db, { noteId, reason: "deleted", now });
  const binding = db.prepare("SELECT binding FROM vault_policy WHERE principal_id='owner'").get()?.binding;
  assert.ok(typeof binding === "string");
  const wiki = createCognitiveStore(db);
  const actor = { ...owner, vaultBinding: binding };
  const writer = createVaultWriter({ activeRoot: () => vault("original"), dataDir: data("original"),
    auditDenial: code => assert.fail(code) });
  assert.equal(writer.write({ relPath: raw + "/source.md", content: body, createOnly: true }).outcome, "WRITTEN");
  const { item } = wiki.enqueue(actor, { kind: "text", title: "MySQL", text: body, url: null, hash: sha256Hex(body) });
  assert.ok(wiki.updateItem(actor, item.item_id, "QUEUED", "FETCHING"));
  assert.ok(wiki.updateItem(actor, item.item_id, "FETCHING", "TRIAGING", { raw_rel_path: raw, fetched_at: now }));
  assert.ok(wiki.updateItem(actor, item.item_id, "TRIAGING", "LINKING"));
  assert.ok(wiki.updateItem(actor, item.item_id, "LINKING", "READY"));
  assert.ok(wiki.putProposal(actor, { origin_kind: "ingest", origin_id: item.item_id,
    target_rel_path: page, base_content_sha256: sha256Hex(body), proposed_content: body + "\n下一步",
    unified_diff: "+下一步", wikilinks_json: "[]", index_summary: "学习" }));
  const request = { ...identity, conversationId: approvalChat, toolTaskId: "88000", callId: "uncertain", toolName: "send_email",
    target: "smtp:test@local.test", payload: { to: ["test@local.test"], subject: "fixture", body: "sample" },
    expiresAt: now + 86400000, now };
  const p = proposeOrGetApproval(db, request);
  const decision = decideApproval(db, { ...identity, conversationId: approvalChat, approvalId: p.approval.approval_id, decision: "APPROVE",
    expectedRevision: 1, expectedActionHash: p.revision.action_hash, nonce: p.nonce!, decisionKey: "fixture-approve", now });
  assert.ok(decision.ok && decision.effectId);
  assert.ok(claimEffectForSubmission(db, { ...request, effectId: decision.effectId,
    finalTarget: request.target, finalPayload: request.payload }).claimed);
  // Stop at claim. No connector is ever called.
  assert.deepEqual(recoverSubmittingEffectsToUnknown(db, now), [decision.effectId]);
  proposeOrGetApproval(db, { ...request, toolTaskId: "88001", callId: "pending" });
  reserveBudget(db, { ...identity, requestId: "held", ownerTaskId: "fixture", purpose: "router", upperMu: 10, binding: {}, now });
  return projectId;
}

function check(db: DatabaseSync, projectId: string) {
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 25);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
  const authorize = (a: typeof owner) => a.principalId === "owner";
  assert.throws(() => createProjectStore(db, authorize).get(owner, projectId), /project_unavailable/);
  const store = createProjectStore(db, authorize, { binding: () => null, resolve: () => null });
  assert.equal(store.get(owner, projectId).entries[0]?.body, "下一步慢 SQL");
  for (const condition of ["projects WHERE state_revision=2", "conversation_sources WHERE source_type='project_context'",
    "memory_tombstones WHERE note_id='old-note'", "model_disclosure_grants WHERE slot_name='*'",
    "wiki_proposals p JOIN cognitive_items i ON p.origin_id=i.item_id WHERE p.status='PENDING' AND i.status='READY'",
    "approvals WHERE state='PENDING'", "effects WHERE state='UNKNOWN'",
    "budget_reservations WHERE request_id='held' AND state='HELD' AND upper_mu=10", "business_decisions WHERE state='PENDING'"]) {
    assert.equal(db.prepare("SELECT count(*) n FROM " + condition).get()?.n, 1, condition);
  }
}

try {
  for (const dir of ["original", "clean"]) {
    mkdirSync(data(dir), { recursive: true });
    mkdirSync(vault(dir));
    writeFileSync(join(data(dir), settings), config);
  }
  const clean = await open("clean");
  try { assert.equal(clean.host.govDb.prepare("SELECT count(*) n FROM projects").get()?.n, 0); }
  finally { await clean.close(); }
  await save("clean", "empty");
  const fixture = await open("original");
  const { host } = fixture;
  const runtimeEpoch = host.runtimeEpoch;
  let projectId: string;
  let taskId: import("@earendil-works/pi-durable").ConversationId;
  try {
    writeFileSync(join(vault("original"), page), body);
    await fake.queue({ scripts: [{ kind: "tool_call", toolCall: { id: "paired", name: "ask_user_decision",
      arguments: { question: "Select format", waitKey: "pair", options: [
        { id: "brief", label: "Brief" }, { id: "detail", label: "Detailed" }] } } }] });
    const task = await host.createManagedConversation();
    taskId = task.id;
    assert.ok((await host.submitChatCommand({ principalId: "owner", conversationId: String(task.id),
      runtimeEpoch, content: "Synthetic report", chatKey: "paired-upgrade" })).ok);
    await eventually(async () => host.govDb.prepare("SELECT 1 FROM business_decisions WHERE state='PENDING'").get());
    projectId = seed(host.govDb, runtimeEpoch, String((await host.createManagedConversation()).id),
      String((await host.createManagedConversation()).id));
    check(host.govDb, projectId);
  } finally { await fixture.close(); }
  const manifest = await save("original", "waiting");
  setFileModes(join(root, "original"), 0o444);
  copyFixture(join(root, "waiting"), join(root, "wrong"), join(root, "waiting", "aegis-gov.sqlite"));
  copyFixture(join(root, "empty", "aegis-gov.sqlite"), join(root, "wrong", "aegis-gov.sqlite"));
  await assert.rejects(restore("wrong", "rejected"), /digest mismatch/);
  await restore("waiting", "cold");
  const cold = await open("cold");
  try {
    assert.equal(cold.host.runtimeEpoch, runtimeEpoch);
    assert.ok(cold.host.startupReport.pairedCheck.ok);
    assert.equal(hasProjectConfirmations(cold.host.govDb), false);
    check(cold.host.govDb, projectId);
    assert.equal(readFileSync(join(vault("cold"), page), "utf8"), body);
    assert.equal(readFileSync(join(vault("cold"), raw, "source.md"), "utf8"), body);
    assert.equal(readFileSync(join(data("cold"), settings), "utf8"), config);
  } finally { await cold.close(); }
  assert.equal((await fake.stats()).totalPhysicalRequests, 1);
  await restore("waiting", "branch");
  const { db } = openGovernanceDb(dbPath("branch"));
  try {
    check(db, projectId);
    const row = db.prepare("SELECT decision_id,version FROM business_decisions").get()!;
    assert.ok(answerBusinessDecision(db, { decisionId: String(row.decision_id), expectedVersion: Number(row.version),
      actorPrincipalId: "owner", selectedOption: "brief", answerSource: "card", now: Date.now() }).ok);
    assert.equal(db.prepare("SELECT state FROM decision_signal_outbox").get()?.state, "PENDING");
  } finally { db.close(); }
  await save("branch", "answered");
  for (const name of ["first", "second"]) {
    await restore("answered", name);
    await fake.queue({ clear: true, scripts: [{ kind: "text", text: "Synthetic summary" }] });
    const before = (await fake.stats()).totalPhysicalRequests;
    for (let i = 0; i < 2; i++) {
      const f = await open(name);
      try {
        const db = f.host.govDb;
        await f.host.deliverPendingOutbox();
        await eventually(async () => db.prepare("SELECT 1 FROM decision_signal_outbox WHERE state='ACKED'").get());
        const conv = await f.host.harness.conversation(taskId, BACKGROUND_CONTEXT);
        assert.ok(conv);
        await conv.waitForIdle(BACKGROUND_CONTEXT);
        assert.equal(db.prepare("SELECT consumed_count FROM business_decisions").get()?.consumed_count, 1);
        assert.equal(db.prepare("SELECT state FROM effects").get()?.state, "UNKNOWN");
        assert.equal((await fake.stats()).totalPhysicalRequests, before + 1);
      } finally { await f.close(); }
    }
  }
  assert.deepEqual(await verifyPairedBackupManifest(workingCopy("waiting", "recheck"), inspect), manifest);
  console.log("PASS v25 wrong pair rejected, waiting cold start, answered resume twice with no duplicate", manifest);
} finally { await fake.stop(); }
