import { installV25 } from "../support/install-v25.ts";
import { oldInstallation, transfer } from "../../evals/v5-m1/cross.ts";
import { copyFixture } from "../support/copy-fixture.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { listOperatorModelCatalog, resolveOperatorModel } from "../../src/runtime/models.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { removeTestScratch } from "../support/scratch.ts";

const baseline = process.argv[2];
if (!baseline) throw Error("Pass the trusted 1.6.0 source tree with dependencies installed");
for (const [base, expected] of [[baseline, "1.6.0"], [".", "1.12.0"]] as const) {
  const file = path.resolve(base, "node_modules/@earendil-works/pi-durable/package.json");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).version, expected);
}
const legacyModels: typeof import("../../src/runtime/models.ts") =
  await import(pathToFileURL(path.resolve(baseline, "src/runtime/models.ts")).href);
const current = listOperatorModelCatalog();
let removed = 0, changedCost = 0, strict = 0;
assert.equal(new Set(current.map(p => p.id)).size, current.length);
for (const provider of current) {
  assert.equal(new Set(provider.models.map(m => m.id)).size, provider.models.length, provider.id);
}
for (const provider of legacyModels.listOperatorModelCatalog()) {
  const models = current.find(item => item.id === provider.id)?.models ?? [];
  for (const model of provider.models) {
    const next = models.find(item => item.id === model.id);
    if (model.verified) {
      for (const url of model.verifiedEndpoints) {
        const profile = legacyModels.resolveOperatorModel(provider.id, model.id, url, "strict");
        assert.ok(profile);
        assert.deepEqual(resolveOperatorModel(provider.id, model.id, url, "strict"), profile);
        strict++;
      }
    }
    if (!model.apiKeySupported) continue;
    if (!next) {
      assert.equal(resolveOperatorModel(provider.id, model.id, model.defaultBaseUrl ?? "", "standard"), null);
      removed++;
    } else if (JSON.stringify(model.cost) !== JSON.stringify(next.cost)) changedCost++;
  }
}
assert.ok(strict > 0 && removed > 0);
console.log({ removed, changedCost, strict });

const root = mkdtempSync(path.join(tmpdir(), "aegis-sdk-pair-"));
const data = path.join(root, "live"), vault = path.join(root, "vault"), backup = path.join(root, "backup");
mkdirSync(vault);
async function load(base: string, location = data) {
  const moduleAt = (file: string) => import(pathToFileURL(path.resolve(base, file)).href);
  // The v4.0.0 release predates the fixture relocation in the pre-upgrade CI baseline.
  const fixture = "tests/fakes/cognitive-fixture.ts";
  const { openCognitiveFixture } = await moduleAt(base === baseline && !existsSync(path.resolve(base, fixture))
    ? "tests/v3/cognitive-fixture.ts" : fixture);
  const { createPairedBackupSnapshot, verifyPairedBackupManifest, restorePairedBackupSnapshot } = await moduleAt("src/governance/recovery.ts");
  const { inspectPairedBackupTraceIdentity: inspect, checkpointPairedBackupTrace: checkpoint } = await moduleAt("src/runtime/pi-sdk/index.ts");
  return {
    backup: () => createPairedBackupSnapshot(location, backup, inspect, checkpoint),
    verify: () => verifyPairedBackupManifest(backup, inspect),
    restore: (directory = backup) => restorePairedBackupSnapshot(location, directory, inspect),
    open: (url: string): ReturnType<typeof import("../fakes/cognitive-fixture.ts").openCognitiveFixture> =>
      openCognitiveFixture(location, vault, url),
  };
}

async function until(check: () => boolean) {
  const deadline = Date.now() + 30_000;
  while (!check()) {
    assert.ok(Date.now() < deadline, "Synthetic decision did not reach its expected state");
    await setTimeout(50);
  }
}

const bridge = installV25(root);
const upgraded = path.join(root, "candidate");
const old = await load(baseline), intermediate = await load(bridge);
const candidate = await load(".", path.join(upgraded, "data"));
const server = await startFakeModelServer(path.join(root, "fake"));
try {
  const seed = await old.open(server.baseUrl);
  const epoch = seed.host.runtimeEpoch;
  let conversationId: ConversationId;
  try {
    assert.ok(epoch);
    await server.queue({ scripts: [
      { kind: "tool_call", toolCall: { id: "paired", name: "ask_user_decision", arguments: {
        question: "Select report format", waitKey: "pair", options: [
          { id: "brief", label: "Brief" }, { id: "detail", label: "Detailed" },
        ],
      } } },
    ] });
    const conv = await seed.host.createManagedConversation();
    conversationId = conv.id;
    const submitted = await seed.host.submitChatCommand({ principalId: "owner", conversationId: String(conv.id),
      runtimeEpoch: epoch, content: "Synthetic report", chatKey: "paired-upgrade" });
    assert.ok(submitted.ok);
    await until(() => !!seed.host.govDb.prepare("SELECT 1 FROM business_decisions WHERE state='PENDING'").get());
  } finally { await seed.close(); }

  // Commit the old host's answer with the dispatcher stopped, exactly before signal delivery.
  const legacy = (file: string) => import(pathToFileURL(path.resolve(baseline, "src/governance", file)).href);
  const { openGovernanceDb } = await legacy("db.ts");
  const { answerBusinessDecision } = await legacy("decisions.ts");
  const db = openGovernanceDb(path.join(data, "aegis-gov.sqlite")).db;
  try {
    const row = db.prepare("SELECT decision_id,version FROM business_decisions WHERE state='PENDING'").get();
    assert.ok(row);
    const answer = { decisionId: row.decision_id, expectedVersion: row.version,
      actorPrincipalId: "owner", selectedOption: "brief", answerSource: "card", now: Date.now() };
    assert.equal(answerBusinessDecision(db, { ...answer, actorPrincipalId: "observer" }).code, "forbidden");
    assert.equal(answerBusinessDecision(db, { ...answer, expectedVersion: -1 }).code, "decision_version_conflict");
    assert.ok(answerBusinessDecision(db, answer).ok);
    assert.equal(answerBusinessDecision(db, { ...answer, selectedOption: "detail" }).httpStatus, 409);
    assert.equal(db.prepare("SELECT count(*) AS n FROM decision_signal_outbox").get().n, 1);
    assert.equal(db.prepare("SELECT state FROM decision_signal_outbox").get().state, "PENDING");
  } finally { db.close(); }

  const manifest = await old.backup();
  // Tamper with a disposable copy. Never change the actual rollback pair.
  const damaged = path.join(root, "damaged");
  copyFixture(backup, damaged);
  const manifestPath = path.join(damaged, "paired-backup-manifest.json");
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, trace_sha256: "0".repeat(64) }));
  await assert.rejects(intermediate.restore(damaged), /digest mismatch/);
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, runtime_epoch: "unrelated" }));
  await assert.rejects(intermediate.restore(damaged), /epoch, identity or watermark mismatch/);

  async function resume(runtime: typeof candidate, expectedRequests: number) {
    await server.queue({ clear: true, scripts: [{ kind: "text", text: "Synthetic summary" }] });
    const fixture = await runtime.open(server.baseUrl);
    try {
      assert.equal(fixture.host.runtimeEpoch, epoch);
      // The 1.6 snapshot cannot be passed to the new restore command, even for a lock probe.
      await assert.rejects(runtime === candidate ? runtime.backup() : runtime.restore(), { name: "InstanceLockBusyError" });
      await Promise.all(Array.from({ length: 8 }, () => fixture.host.deliverPendingOutbox()));
      const decision = fixture.host.govDb.prepare(`SELECT d.consumed_count, d.selected_option, o.state FROM business_decisions d
        JOIN decision_signal_outbox o USING(decision_id)`);
      await until(() => decision.get()?.state === "ACKED");
      const conversation = await fixture.host.harness.conversation(conversationId, BACKGROUND_CONTEXT);
      assert.ok(conversation);
      await conversation.waitForIdle(BACKGROUND_CONTEXT);
      assert.equal(decision.all().length, 1);
      assert.equal(decision.get()?.selected_option, "brief");
      assert.equal(decision.get()?.consumed_count, 1);
      assert.equal((await server.stats()).totalPhysicalRequests, expectedRequests);
    } finally { await fixture.close(); }
  }
  assert.deepEqual(await intermediate.verify(), manifest);
  const prior = oldInstallation(bridge);
  const { openGovernanceDb: upgrade } = await prior.load("src/governance/db.ts");
  copyFixture(data, path.join(upgraded, "data"));
  upgrade(path.join(upgraded, "data", "aegis-gov.sqlite")).db.close();
  await transfer(prior, upgraded);
  await resume(candidate, 2);
  await resume(candidate, 2);
  assert.deepEqual(await old.verify(), manifest);
  await old.restore();
  await resume(old, 3);
} finally { await server.stop(); }
removeTestScratch(root, "aegis-sdk-pair-");
console.log("paired upgrade, decision recovery, reopen and rollback PASS");
