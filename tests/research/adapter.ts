// Isolated SDK component test. A MemoryStorage fixture has no durable trace,
// locking, HTTP console or restart semantics. Never count it as the host gate.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createRegistry, defineExtension, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import { ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { ensureScope, registerConversationScope } from "../../src/governance/approvals.ts";
import { dayAccountIdFor, formatChargeDay, getBudgetAccount, getPersistedBudgetBinding, persistBudgetTaskBinding,
  setBudgetAccountLimit, type BudgetPurpose } from "../../src/governance/budget.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { ensureActiveEpochAndManifest, getPairedManifest } from "../../src/governance/recovery.ts";
import { getResearchTask, researchSteps, type ResearchKey } from "../../src/governance/research.ts";
import type { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { createHostModelsEgress, type ModelSlotConfig } from "../../src/runtime/models.ts";
import { createResearchRuntime } from "../../src/runtime/research-runtime.ts";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { eventually } from "../fakes/cognitive-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const folder = realpathSync(mkdtempSync(join(tmpdir(), "aegis-research-adapter-")));
const vaultRoot = join(folder, "Synthetic"), dataDir = join(folder, "instance");
mkdirSync(vaultRoot);
mkdirSync(dataDir);
ensureVaultStructure(vaultRoot, dataDir);
const page = "wiki/topics/Saffron.md";
const supplement = "wiki/topics/Field-trial.md";
writeFileSync(join(vaultRoot, page), "Saffron 5.2 supports Linux.");
writeFileSync(join(vaultRoot, supplement), "Field-trial Saffron 5.2 supports Linux.");
const { db } = openGovernanceDb(":memory:");
let time = Date.now();
const subject = { principalId: "operator", scopeId: "scope:fixture" };
const runtimeEpoch = ensureActiveEpochAndManifest(db, time).epoch.runtime_epoch;
ensureScope(db, { scopeId: subject.scopeId, allowedPrincipals: [subject.principalId], allowedTools: [], allowedTargets: [] });
const workspace = createVaultWorkspace({ owner: subject, dataDir, legacyRoot: () => undefined,
  preferences: () => ({ trustProfile: "standard", vaultRoot }) });
const owner = { ...subject, vaultBinding: workspace.binding(db, subject).id };
const fake = await startFakeModelServer(join(folder, "model"));
const egressPolicy = { stage: 3 as const };
const vault = new HostCredentialVault();
const target = { provider: "fake-local", slotName: "router" as const, modelId: "decision-fixture" };
const slot: ModelSlotConfig = { ...target, baseUrl: fake.baseUrl, credentialSlotId: "fixture",
  maxTokens: 4096, contextWindow: 32768, outboundAuthorized: true,
  priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
    syntheticFixedActualMu: 100, syntheticFixedUpperMu: 100 } };
vault.registerSlot({ slotId: "fixture", provider: target.provider, allowedBaseUrls: [fake.baseUrl],
  allowedModelIds: [target.modelId], priceVersion: "fixture" }, "SYNTHETIC_M3_COMPONENT", egressPolicy);
const telemetry = new HostPhaseTelemetry();
const attribution = (id: number) => getPersistedBudgetBinding(db,
  { runtimeEpoch, bindingKey: String(id), bindingKind: "PI_TASK" });
const timing: string[] = [];
let afterHold: () => void = () => {};
let attributed = true;
const models = createHostModelsEgress({
  govDb: db, telemetry, getRuntimeEpoch: () => runtimeEpoch, now: () => time, vault, slots: [slot], egressPolicy,
  resolveConversationAuth: id => db.prepare("SELECT 1 FROM conversation_scopes WHERE runtime_epoch=? AND conversation_id=?")
    .get(runtimeEpoch, id) ? subject : null,
  resolveTaskConversation: id => attribution(id)?.conversation_id,
  resolveBudgetOwner(phase) {
    const row = attributed && attribution(phase.taskId);
    if (!row) return null;
    return { conversationId: row.conversation_id, ownerTaskId: row.owner_task_id, purpose: row.purpose as BudgetPurpose };
  },
  onReservationRecorded(info) {
    const row = db.prepare("SELECT b.state,s.kind,s.status FROM budget_reservations b JOIN research_steps s " +
      "ON s.request_id=b.request_id WHERE b.request_id=? AND b.owner_task_id=?").get(info.requestId, info.ownerTaskId);
    assert.deepEqual({ ...row }, { state: "HELD", kind: "model", status: "started" });
    timing.push("held");
    afterHold();
  },
  onHttpFetchAttempt() { timing.push("sent"); },
});
for (const method of ["getProviders", "getProvider", "refresh", "getAuth", "checkAuth", "login", "logout",
  "getAvailable", "getAvailableOfType", "getAllAvailable", "stream", "complete", "streamDeferred",
  "fetchDeferred", "cancelDeferred", "generateImages", "classify"] as const) {
  assert.throws(() => Reflect.apply(models.models[method], models.models, []), /Direct Models access is disabled/);
}
assert.equal("setProvider" in models.models, false);
assert.deepEqual(timing, []);
let host: AegisHostRuntime;
const runtime = createResearchRuntime({ host: () => host, guard: value => assert(!value.includes("RESTRICTED_SYNTHETIC")),
  emit: () => {} });
const registry = createRegistry();
registry.install(defineExtension({ name: "research.fixture", tasks: [runtime.task] }));
const harness = await Harness.open(new MemoryStorage(), { registry, models: models.models, telemetry }, context);
const service = runtime.service;
host = {
  config: { now: () => time, modelSlots: [slot], egressPolicy, vaultWorkspace: workspace, vault },
  isAcceptingCommands: true, runtimeEpoch, govDb: db, harness, modelsController: models,
  async createManagedConversation({ budgetTaskId }: { budgetTaskId: string }) {
    const c = await harness.createConversation({ ownership: { kind: "ownerless" },
      agent: { model: { provider: target.provider, modelId: target.modelId } } }, context);
    registerConversationScope(db, { ...subject, runtimeEpoch, conversationId: String(c.id), now: time });
    persistBudgetTaskBinding(db, { runtimeEpoch, bindingKind: "CONVERSATION", bindingKey: String(c.id),
      conversationId: String(c.id), ownerTaskId: budgetTaskId, purpose: "router", now: time });
    return c;
  },
  bindPiTaskBudgetOwner(id: number, conversation: number, ownerTaskId: string, purpose: BudgetPurpose) {
    persistBudgetTaskBinding(db, { runtimeEpoch, bindingKind: "PI_TASK", bindingKey: String(id), purpose,
      conversationId: String(conversation), ownerTaskId, now: time });
  },
  async syncPairedManifestWatermark() {
    // Test-only memory store has no file watermark; check known-task identities separately.
    assert.equal(getPairedManifest(db)?.runtime_epoch, runtimeEpoch);
  },
} as unknown as AegisHostRuntime;
const call = service(owner);
const key = (task: ResearchKey) => ({ taskId: task.taskId, revision: task.revision });
const input = (changes: object = {}) => ({ ...target, entry: "chat", receipt: randomUUID(), pages: [page],
  question: "What has been verified?", urls: [], itemIds: [], extraPages: [], tools: ["locate", "search"],
  maxModels: 6, maxTools: 5, maxCostMu: 5000, deadlineAt: time + 300_000, ...changes });
const submit = (body: object) => key(call("create", body).task as ResearchKey);
const finish = { tool: "finish" };
const locate = { tool: "locate", index: 0 };
const capture = (suggestions: unknown[]) => fake.queue({ clear: true, scripts: suggestions.map(value =>
  ({ kind: "text", modelId: target.modelId, text: JSON.stringify(value) })) });
const terminal = (k: ResearchKey) => eventually(async () => {
  const t = getResearchTask(db, k)!;
  if (t.status === "queued" || t.status === "running") return false;
  return t;
});
async function scenario(changes: object, sequence: unknown[], reason: string, sends: number) {
  const before = (await fake.stats()).totalPhysicalRequests;
  await capture(sequence);
  const result = await terminal(submit(input(changes)));
  assert.equal(result.reason, reason, JSON.stringify({ expected: reason, got: result.reason, status: result.status,
    steps: researchSteps(db, result).map(s => [s.action, s.status, Boolean(s.requestId)]) }));
  // Classify independently of the product status, including failure with no
  // trusted attribution. A failed decision must not look like a partial report.
  const expected = reason === "scope_complete" ? "completed" : reason === "model_unavailable" ? "failed" : "partial";
  assert.equal(result.status, expected);
  assert.equal(result.report !== null, expected !== "failed");
  assert.equal((await fake.stats()).totalPhysicalRequests - before, sends);
  assert.equal(JSON.parse(getPairedManifest(db)!.known_pi_task_ids_json).includes(result.piTaskId), true);
  return result;
}
try {
  // A09. Intentional timestamp ties; a stable cursor must not lose the
  // 101st readable row, count an unavailable one or expose an aggregate.
  const retired = "wiki/topics/Retired-page.md";
  writeFileSync(join(vaultRoot, retired), "Pilot 2.0 supports Linux.");
  const hidden = await terminal(submit(input({ pages: [retired], maxCostMu: 1 })));
  assert.equal(hidden.reason, "cost_limit");
  writeFileSync(join(vaultRoot, retired), "Pilot 2.1 supports Linux.");
  const history: string[] = [];
  while (history.length < 101) {
    const batch = Array.from({ length: Math.min(10, 101 - history.length) }, () => submit(input({ pages: [] })));
    const completed = await Promise.all(batch.map(terminal));
    assert.ok(completed.every(t => t.status === "partial" && t.reason === "missing_source"));
    history.push(...completed.map(t => t.taskId));
  }
  const list = (body: object) => call("list", body) as { tasks: ResearchKey[]; next: ResearchKey | null };
  const firstPage = list({});
  assert.equal(firstPage.tasks.length, 100);
  assert.deepEqual(firstPage.next, key(firstPage.tasks.at(-1)!));
  const secondPage = list({ after: firstPage.next });
  assert.equal(secondPage.next, null);
  const complete = [...firstPage.tasks, ...secondPage.tasks].map(t => t.taskId);
  assert.deepEqual(complete, [...history].sort());
  assert.equal(complete.includes(hidden.taskId), false);
  assert.throws(() => list({ after: key(hidden) }), /research_not_found/);
  assert.throws(() => list({ limit: 101 }), /research_invalid/);
  assert.throws(() => list({ limit: -1 }), /research_invalid/);
  assert.deepEqual(list({ limit: 7 }).tasks, firstPage.tasks.slice(0, 7));
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  const exact = await scenario({ maxCostMu: 200, extraPages: [supplement] },
    [{ tool: "locate", index: 1 }, finish], "scope_complete", 2);
  assert.deepEqual(researchSteps(db, exact).map(s => s.action), ["decide", "locate", "decide"]);
  assert.deepEqual(timing, ["held", "sent", "held", "sent"]);
  assert.equal((call("detail", key(exact)).task as { usage: { settledMu: number } }).usage.settledMu, 200);
  await scenario({ maxCostMu: 199 }, [locate, finish], "cost_limit", 1);
  await scenario({ maxCostMu: 99 }, [finish], "cost_limit", 0);
  await scenario({ maxModels: 2 }, [{ unexpected: true }, locate, finish], "model_limit", 2);
  await scenario({}, [{ unexpected: true }, finish], "scope_complete", 2);
  await scenario({ maxTools: 0 }, [locate], "tool_limit", 1);
  await scenario({}, [locate, locate, locate, locate], "watchdog", 4);
  await scenario({}, [{ tool: "search", query: "absent-A" }, { tool: "search", query: "absent-B" }], "no_progress", 2);
  const denied = input({ tools: ["compute"] });
  assert.throws(() => call("create", denied), /research_invalid/);
  assert.throws(() => call("create", input({ deadlineAt: time })), /research_invalid/);
  attributed = false;
  const failed = await scenario({}, [finish], "model_unavailable", 0);
  assert.deepEqual(researchSteps(db, failed).map(s => [s.status, s.requestId]), [["failed", null]]);
  assert.throws(() => call("resume", key(failed)), /research_stale/);
  runtime.kick();
  runtime.kick();
  assert.equal(getResearchTask(db, failed)?.status, "failed");
  attributed = true;
  const known = slot.priceSchedule;
  slot.priceSchedule = null;
  assert.throws(() => call("create", input()), /research_stale/);
  slot.priceSchedule = known;
  const deadlineAt = time + 100_000;
  afterHold = () => { time = deadlineAt - 1; };
  await scenario({ deadlineAt }, [finish], "scope_complete", 1);
  const nextDeadline = time + 100_000;
  afterHold = () => { time = nextDeadline; };
  const expired = await scenario({ deadlineAt: nextDeadline }, [finish], "deadline", 0);
  assert.equal(expired.status, "partial");
  afterHold = () => { models.swapModelSlots([{ ...slot, outboundAuthorized: false }]); };
  const changed = await scenario({}, [finish], "model_unavailable", 0);
  const cancelledId = researchSteps(db, changed)[0]!.requestId;
  assert.ok(cancelledId);
  assert.deepEqual({ ...db.prepare("SELECT state,actual_mu FROM budget_reservations WHERE request_id=?").get(cancelledId) },
    { state: "RELEASED", actual_mu: 0 });
  afterHold = () => {};
  models.swapModelSlots([slot]);
  // A11. A transient read failure is not a version change. Do not mutate
  // on a denied user lookup. Trusted reconciliation handles a retired source.
  const priorSends = (await fake.stats()).totalPhysicalRequests;
  await fake.queue({ clear: true, scripts: [{ kind: "hold_then_text", holdBarrierKey: "suspend",
    modelId: target.modelId, text: JSON.stringify(locate) }] });
  const pausedKey = submit(input({ pages: [supplement] }));
  assert.ok((await fake.waitBarrier("suspend", 30_000)).arrived);
  call("pause", pausedKey);
  await fake.releaseBarrier("suspend");
  const pauseState = await terminal(pausedKey);
  assert.equal(pauseState.status, "paused");
  const source = join(vaultRoot, supplement);
  renameSync(source, source + ".off");
  runtime.kick();
  assert.equal(getResearchTask(db, pausedKey)?.status, "paused");
  assert.throws(() => call("resume", pausedKey), /research_not_found/);
  assert.equal(getResearchTask(db, pausedKey)?.status, "paused");
  renameSync(source + ".off", source);
  assert.equal((call("detail", pausedKey).task as { status: string }).status, "paused");
  writeFileSync(source, "Field-trial Saffron 5.3 supports Linux.");
  runtime.kick();
  runtime.kick();
  const stopped = getResearchTask(db, pausedKey)!;
  assert.equal(stopped.status, "blocked");
  assert.equal(stopped.reason, "input_changed");
  assert.equal(stopped.report, null);
  assert.throws(() => call("detail", pausedKey), /research_not_found/);
  assert.equal((await fake.stats()).totalPhysicalRequests - priorSends, 1);
  const dayId = dayAccountIdFor(formatChargeDay(time));
  const prior = getBudgetAccount(db, dayId)!;
  setBudgetAccountLimit(db, { accountId: dayId, kind: "DAY", limitMu: prior.charged_mu + prior.held_mu + 100, now: time });
  await capture([finish, finish]);
  const before = (await fake.stats()).totalPhysicalRequests;
  const [a, b] = await Promise.all([terminal(submit(input())), terminal(submit(input()))]);
  assert.deepEqual([a.reason, b.reason].sort(), ["cost_limit", "scope_complete"]);
  assert.equal((await fake.stats()).totalPhysicalRequests - before, 1);
  const day = getBudgetAccount(db, dayId)!;
  assert.equal(day.charged_mu + day.held_mu, day.limit_mu);
  const physical = (await fake.stats()).totalPhysicalRequests;
  assert.equal(timing.filter(t => t === "sent").length, physical);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM budget_reservations WHERE state='SETTLED'").get()!.n, physical);
  console.log(JSON.stringify({ status: "PASS", fixture: "SDK MemoryStorage + loopback, not a durable host",
    visibleHistory: complete.length, physical, exactPrice: [200, 199], physicalByCost: [2, 1], raced: 1, watchdog: 1,
    noProgress: 1, afterDeadline: 0, wrongDestination: 0, unknownAttribution: 0, unknownPrice: 0 }));
} finally {
  runtime.stop();
  await harness.close(context);
  db.close();
  await fake.stop();
  rmDirWithRetry(folder);
}
