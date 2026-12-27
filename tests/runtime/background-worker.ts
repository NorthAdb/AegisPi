import { removeTestScratch } from "../support/scratch.ts";
import { killProcessForce } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createRoutineWithGovernance, recordRoutineTriggerCompletion, RoutinePoller } from "../../src/capabilities/timers/routines.ts";
import { sandboxInstallationId, type SandboxTemplate } from "../../src/capabilities/sandbox/index.ts";
import { docker, dockerIdentity, stageThreeResources } from "../../src/capabilities/sandbox/resources.ts";
import { cleanupTaskVolumeAsync, runTaskInDockerSandboxAsync, stopAndRemoveContainerAsync } from "../../src/capabilities/workspace/docker-sandbox.ts";
import { ManagedWorkspaceImporter } from "../../src/capabilities/workspace/importer.ts";
import { setBudgetAccountLimit, taskAccountIdFor } from "../../src/governance/budget.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { registerOrLookupChatCommand, recordChatCommandAdmitted } from "../../src/governance/chat-commands.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { revokeModelDisclosureGrant, grantModelDisclosure, grantSourceRead, recordConversationSource, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeImapServer, startFakeModelServer } from "../fakes/client.ts";
import type { ScriptedResponse } from "../fakes/fake-model-server.ts";
import { cleanupStage3Installations, fixtureLabel } from "../sandbox/cleanup.ts";

if (process.argv[2] === "--worker-crash-child") {
  await runWorkerCrashChild(process.argv[3]!);
  throw new Error("Crash fixture was expected to be force killed.");
}

const root = mkdtempSync(path.join(tmpdir(), "aegis-test-worker-"));
const workspace = path.join(root, "workspace");
mkdirSync(workspace);
writeFileSync(path.join(workspace, "fixture.txt"), "synthetic workspace bytes");
writeFileSync(path.join(workspace, "private.txt"), "ungranted synthetic bytes");
const model = await startFakeModelServer(path.join(root, "model"));
const imapSecret = "SYNTHETIC_STAGE3_IMAP";
const mail = await startFakeImapServer(path.join(root, "imap"), { pass: imapSecret });
const principalId = "owner";
const scopeId = "scope:default";
const routerId = "background-router";
const workerId = "background-worker";
const token = "SYNTHETIC_STAGE3_OWNER_TOKEN";
const otherToken = "SYNTHETIC_STAGE3_OTHER_TOKEN";
const vault = new HostCredentialVault();
const priceVersion = "background-fixture";
vault.registerSlot({ slotId: "slot:s3-model", provider: "fake-local", allowedBaseUrls: [model.baseUrl],
  allowedModelIds: [routerId, workerId], priceVersion }, "SYNTHETIC_STAGE3_MODEL");
const imapBinding = { host: mail.host, port: mail.imapPort, servername: mail.certCn, username: "owner@local.test", mailbox: "INBOX" };
vault.registerConnectorSlot({ slotId: "slot:s3-imap", kind: "imap", target: `${mail.host}:${mail.imapPort}/INBOX`,
  secretValue: imapSecret, imapBinding: { ...imapBinding, allowedMailboxes: ["INBOX"] } });
const baseImage = "sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee";
const importer = new ManagedWorkspaceImporter(workspace);
const emptyMount = path.join(root, "empty-mount");
mkdirSync(emptyMount);
let beforeDispatch: (() => void) | undefined;
let beforeInstall: (() => void) | undefined;
const config: AegisHostConfig = {
  onBackgroundWorkerCheckpoint(phase) { if (phase === "before_dispatch") beforeDispatch?.(); },
  dataDir: path.join(root, "host"), vault, egressPolicy: { stage: 3 }, workspaceReadRoot: workspace,
  followActiveModelSlots: true,
  managedWorkspaceImporter: importer,
  async workspaceWriteHandler(request) {
    const target = importer.captureHostBaseline(request.relPath);
    assert.ok(target.ok);
    const job = await runTaskInDockerSandboxAsync({
      approvedImageId: baseImage, inputSnapshotDir: emptyMount,
      nodeScript: 'require("node:fs").writeFileSync(' +
        JSON.stringify("/out/" + target.normalizedRelPath) + "," + JSON.stringify(request.content) + ");",
    });
    try {
      assert.ok(job.ok, job.error || job.stderr);
      beforeInstall?.();
      const result = await importer.importFileFromTaskVolume({
        managedWriteAllowed: request.authorityStillValid,
        ...request, govDb: host!.govDb, requireProductionAuthority: true, targetRelPath: target.normalizedRelPath,
        baseSha256: target.baseSha256, approvedImageId: baseImage, volumeName: job.volumeName, containerId: job.containerId,
      });
      return { ...result, artifactSha256: result.artifactSha256 ?? undefined };
    } finally {
      if (job.containerName) await stopAndRemoveContainerAsync(job.containerName);
      if (job.volumeName) await cleanupTaskVolumeAsync(job.volumeName);
    }
  },
  smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "synthetic@local.test" },
  imapEndpoint: { mode: "direct", ...imapBinding, credentialSlotId: "slot:s3-imap", caPem: mail.certPem },
  modelSlots: (["router", "worker"] as const).map((slotName) => ({
    slotName, provider: "fake-local", modelId: slotName === "router" ? routerId : workerId, baseUrl: model.baseUrl,
    credentialSlotId: "slot:s3-model", contextWindow: 128_000, maxTokens: 1024, outboundAuthorized: true,
    priceSchedule: { priceVersion, inputPerMTokMu: 0, outputPerMTokMu: 0, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
  })),
};
const scripts = {
  tool: (name: string, args: Record<string, unknown>, id: string, modelId = routerId): ScriptedResponse =>
    ({ kind: "tool_call", modelId, toolCall: { name, arguments: args, id } }),
  text: (text: string, modelId = routerId): ScriptedResponse => ({ kind: "text", modelId, text }),
  hold: (key: string, text: string, modelId = routerId): ScriptedResponse =>
    ({ kind: "hold_then_text", modelId, holdBarrierKey: key, text }),
};

async function until<T>(read: () => T | undefined | Promise<T | undefined>, label: string, timeoutMs = 12_000): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const value = await read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("Timed out waiting for " + label);
}

let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let cookie = "";
const startWeb = (active: AegisHostRuntime) => startWebServer({ host: active, port: 0, consoleTokens: { owner: token, other: otherToken } });

async function post(route: string, body: object, loginCookie = cookie): Promise<Response> {
  return fetch(web!.baseUrl + route, { method: "POST", headers: {
    "content-type": "application/json", origin: web!.baseUrl, ...(loginCookie ? { cookie: loginCookie } : {}),
  }, body: JSON.stringify(body) });
}

async function login(password: string): Promise<string> {
  const result = await post("/api/auth/login", { token: password }, "");
  assert.equal(result.status, 200);
  await result.json();
  return result.headers.get("set-cookie")!.split(";")[0]!;
}

try {
  const active = await AegisHostRuntime.start(config);
  host = active;
  web = await startWeb(active);
  cookie = await login(token);
  const otherCookie = await login(otherToken);
  const runtimeEpoch = host.runtimeEpoch;
  const chat = async (id: string, key: string, content: string, whenBusy?: "steer" | "followUp") => {
    const result = await post(`/api/conversations/${id}/chat`, { runtimeEpoch, chatKey: key, content, whenBusy });
    assert.equal(result.status, 200, await result.clone().text());
  };
  const readUi = async (id: string) => {
    const response = await fetch(web!.baseUrl + `/api/conversations/${id}/snapshot`, { headers: { cookie } });
    assert.equal(response.status, 200);
    return await response.json() as { foreground?: { running: boolean; canContinue: boolean };
      livePartial: { text: string } | null; backgroundWorkers?: Array<{ taskId: string; status: string }> };
  };
  const conversation = await host.createManagedConversation({ principalId });
  const id = String(conversation.id);
  await model.queue({ clear: true, scripts: [
    scripts.tool("run_worker", { prompt: "Summarize the synthetic worker fixture." }, "worker-one"),
    scripts.hold("worker-one", "SYNTHETIC_WORKER_REPLY", workerId),
    { kind: "text", modelId: routerId, chunks: ["foreground ", "progress"], chunkDelayMs: 450 },
  ] });
  await chat(id, "launch-worker", "Delegate and continue.");
  await until(async () => (await readUi(id)).livePartial?.text ? true : undefined, "foreground token");
  const workerBeforeAbort = await until(() => active.listBackgroundWorkers(runtimeEpoch, id).find((worker) =>
    worker.status === "RUNNING"), "durable worker binding");
  assert.equal((await model.waitBarrier("worker-one")).arrived, true);
  assert.equal((await post(`/api/conversations/${id}/abort`, { runtimeEpoch })).status, 200);
  assert.notEqual(active.listBackgroundWorkers(runtimeEpoch, id)[0]?.status, "CANCELLED");
  assert.equal((await post(`/api/workers/${workerBeforeAbort.taskId}/cancel`, { runtimeEpoch }, otherCookie)).status, 403);
  const hotRouterId = "background-hot-router";
  const hotVersion = "background-hot-fixture";
  vault.registerSlot({ slotId: "slot:s3-hot", provider: "fake-local", allowedBaseUrls: [model.baseUrl],
    allowedModelIds: [hotRouterId], priceVersion: hotVersion }, "SYNTHETIC_STAGE3_HOT_MODEL");
  const previousSlots = active.config.modelSlots;
  const hotSlot = { ...previousSlots[0]!, modelId: hotRouterId, credentialSlotId: "slot:s3-hot",
    priceSchedule: { ...previousSlots[0]!.priceSchedule!, priceVersion: hotVersion, syntheticFixedActualMu: 75 } };
  const hotSlots = [hotSlot, ...previousSlots];
  active.modelsController.swapModelSlots(hotSlots);
  active.config.modelSlots = hotSlots;
  const hotConversation = await active.createManagedConversation({ principalId });
  await model.queue({ scripts: [scripts.text("SYNTHETIC_HOT_ROUTER_REPLY", hotRouterId)] });
  await chat(String(hotConversation.id), "hot-router", "Request while the worker is held.");
  const paid = await until(() => active.govDb.prepare(`
    SELECT actual_mu FROM budget_reservations WHERE conversation_id = ? AND state = 'SETTLED'
    AND json_extract(binding_json, '$.priceVersion') = ?
  `).get(String(hotConversation.id), hotVersion), "hot router settlement");
  assert.equal(paid.actual_mu, 75);
  assert.equal(active.listBackgroundWorkers(runtimeEpoch, id)[0]?.status, "RUNNING");
  active.modelsController.swapModelSlots(previousSlots);
  active.config.modelSlots = previousSlots;
  await web.close();
  web = undefined;
  await model.releaseBarrier("worker-one");
  const completed = await until(() => active.listBackgroundWorkers(runtimeEpoch, id).find((worker) =>
    worker.status === "COMPLETED"), "worker report while Web closed");
  assert.equal(completed.taskId, workerBeforeAbort.taskId);
  const workerLedger = active.govDb.prepare(`
    SELECT r.actual_mu, json_extract(r.binding_json, '$.priceVersion') AS version
    FROM budget_reservations r JOIN background_worker_bindings w ON r.conversation_id = w.child_conversation_id
    WHERE w.runtime_epoch = ? AND w.task_id = ? AND r.state = 'SETTLED'
  `).get(runtimeEpoch, completed.taskId);
  assert.equal(workerLedger?.actual_mu, 60);
  assert.equal(workerLedger?.version, priceVersion);
  const stored = active.govDb.prepare("SELECT report_request_id, receipt_json FROM background_worker_bindings WHERE task_id = ?")
    .get(completed.taskId)!;
  assert.equal(JSON.parse(String(stored["receipt_json"])).reported, true);
  const report = await conversation.commit((tx) => tx.submissionByRequest(conversation.id, String(stored["report_request_id"])), context);
  assert.ok(report);

  web = await startWeb(active);
  const steering = await active.createManagedConversation({ principalId });
  const steerId = String(steering.id);
  await model.queue({ clear: true, scripts: [
    scripts.hold("steer-running", "initial response"), scripts.text("SYNTHETIC_STEER_REPLY"),
  ] });
  await chat(steerId, "steer-start", "Begin a synthetic response.");
  assert.equal((await model.waitBarrier("steer-running")).arrived, true);
  assert.equal((await readUi(steerId)).foreground?.running, true);
  await chat(steerId, "steer-input", "SYNTHETIC_STEER_INPUT", "steer");
  assert.equal((await post(`/api/conversations/${steerId}/chat`, {
    runtimeEpoch, chatKey: "steer-input", content: "SYNTHETIC_STEER_INPUT", whenBusy: "followUp",
  })).status, 409);
  await model.releaseBarrier("steer-running");
  await until(async () => (await active.readConversationMessages(steerId)).some((entry) =>
    JSON.stringify(entry.content).includes("SYNTHETIC_STEER_REPLY")) ? true : undefined, "steered model answer");

  const failure = await active.createManagedConversation({ principalId });
  const failedId = String(failure.id);
  await model.queue({ clear: true, scripts: [
    { kind: "http_error", modelId: routerId, httpStatus: 503 }, scripts.text("SYNTHETIC_CONTINUED"),
  ] });
  await chat(failedId, "fail", "Recover a synthetic failure.");
  await until(async () => (await readUi(failedId)).foreground?.canContinue ? true : undefined, "continue action");
  assert.equal((await post(`/api/conversations/${failedId}/continue`, { runtimeEpoch, requestKey: "continue-fixture" })).status, 200);
  assert.equal((await post(`/api/conversations/${failedId}/continue`, { runtimeEpoch, requestKey: "continue-fixture" })).status, 200);
  await until(async () => (await active.readConversationMessages(failedId)).some((entry) =>
    JSON.stringify(entry.content).includes("SYNTHETIC_CONTINUED")) ? true : undefined, "continued model answer");

  const discover = await active.createManagedConversation({ principalId });
  const discoverId = String(discover.id);
  const beforeTools = (await discover.agent(context)).tools.map((tool) => tool.name);
  assert.ok(beforeTools.includes("tool_search"));
  assert.ok(!beforeTools.includes("worker_run_sandbox_job"));
  await model.queue({ clear: true, scripts: [
    scripts.tool("tool_search", { query: "sandbox job execute offline" }, "search"),
    scripts.tool("worker_run_sandbox_job", { templateId: "fixture" }, "direct-sandbox"),
    scripts.text("SYNTHETIC_DISCOVERY_DONE"),
  ] });
  await chat(discoverId, "discover", "Discover the offline sandbox tool.");
  await until(async () => (await active.readConversationMessages(discoverId)).some((entry) =>
    JSON.stringify(entry.content).includes("SYNTHETIC_DISCOVERY_DONE")) ? true : undefined, "tool discovery answer");
  const afterTools = (await discover.agent(context)).tools.map((tool) => tool.name);
  assert.ok(!afterTools.includes("worker_run_sandbox_job"));
  assert.deepEqual((await discover.agent(context)).callable.map(t => t.name), []);
  assert.ok(beforeTools.every((tool) => afterTools.includes(tool)));
  assert.equal(active.govDb.prepare("SELECT count(*) AS n FROM sandbox_jobs").get()?.["n"], 0);
  await model.queue({ clear: true, scripts: [scripts.text("Synthetic compacted history.")] });
  const compacted = await active.triggerCompaction({ conversationId: discoverId, instructions: "Summarize the synthetic history." });
  assert.ok(compacted.ok);
  const compaction = await until(async () => {
    const task = await active.harness.getTask(
      compacted.compactionTaskId as Parameters<typeof active.harness.getTask>[0], context,
    );
    return task?.state.status === "terminal" ? task.state.outcome : undefined;
  }, "compaction with deferred tools");
  assert.equal(compaction.status, "completed");
  assert.deepEqual((await discover.agent(context)).tools.map((tool) => tool.name), afterTools);
  const oldTools = active.govDb.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id = ?").get(scopeId)!;
  const toolIds = JSON.parse(String(oldTools["allowed_tools_json"])) as string[];
  active.govDb.prepare("UPDATE scopes SET allowed_tools_json = ? WHERE scope_id = ?")
    .run(JSON.stringify(toolIds.filter((name) => name !== "worker_run_sandbox_job")), scopeId);
  try {
    await model.queue({ clear: true, scripts: [
      scripts.tool("worker_run_sandbox_job", { templateId: "fixture" }, "after-revocation"),
      scripts.text("SYNTHETIC_REVOKED_TOOL_DONE"),
    ] });
    await chat(discoverId, "deny-loaded", "Check the loaded tool after its permission changed.");
    await until(async () => (await active.readConversationMessages(discoverId)).some((entry) =>
      JSON.stringify(entry.content).includes("SYNTHETIC_REVOKED_TOOL_DONE")) ? true : undefined, "blocked loaded tool");
    assert.ok(!(await discover.agent(context)).tools.some((tool) => tool.name === "worker_run_sandbox_job"));
    assert.equal(active.govDb.prepare("SELECT count(*) AS n FROM sandbox_jobs").get()?.["n"], 0);
  } finally {
    active.govDb.prepare("UPDATE scopes SET allowed_tools_json = ? WHERE scope_id = ?")
      .run(String(oldTools["allowed_tools_json"]), scopeId);
  }

  const now = Date.now();
  grantSourceRead(active.govDb, { principalId, scopeId, sourceType: "workspace_write", resourceId: "workspace",
    operations: ["write"], constraints: { allowedRelPaths: ["managed.txt"] }, now });
  const managedConversation = await active.createManagedConversation({ principalId });
  const managedId = String(managedConversation.id);
  const managedText = "SYNTHETIC_STAGE3_MANAGED_WRITE";
  await model.queue({ clear: true, scripts: [
    scripts.tool("workspace_write_managed", { relPath: "managed.txt", content: managedText }, "managed-write"),
    scripts.text("SYNTHETIC_MANAGED_WRITE_DONE"),
  ] });
  await chat(managedId, "managed", "Write the authorized synthetic file.");
  const install = await until(() => active.govDb.prepare(
    "SELECT state, install_count FROM managed_file_imports WHERE target_rel_path = ? AND state = 'INSTALLED'",
  ).get("managed.txt"), "managed write from model", 40_000);
  await until(async () => (await readUi(managedId)).foreground?.running === false ? true : undefined, "managed write settlement");
  assert.equal(readFileSync(path.join(workspace, "managed.txt"), "utf8"), managedText);
  assert.equal(install?.["state"], "INSTALLED");
  assert.equal(install?.["install_count"], 1);
  grantSourceRead(active.govDb, { principalId, scopeId, sourceType: "workspace", resourceId: "workspace", operations: ["read"],
    constraints: { allowedRelPaths: ["fixture.txt"] }, now });
  // Keep local read/write and worker destination grants. Revoke only the
  // initiating router grant, then replace it before the final effect boundary.
  for (const worker of [false, true]) {
    const target = await active.createManagedConversation({ principalId });
    const conversationId = String(target.id);
    const sourceId = "workspace:fixture.txt";
    recordConversationSource(active.govDb, { runtimeEpoch, conversationId, principalId, sourceType: "workspace_read",
      sourceId, versionRef: "fixture-v1", contentDigest: sha256Hex("synthetic workspace bytes"),
      title: "fixture.txt", metadata: { relPath: "fixture.txt" }, now });
    const allow = (modelId: string, slotName: string) => grantModelDisclosure(active.govDb, { principalId, scopeId,
      sourceType: "workspace_read", sourceId, provider: "fake-local", modelId, baseUrl: model.baseUrl, slotName, now: Date.now() });
    const original = allow(routerId, "router");
    if (worker) allow(workerId, "worker");
    let reached = false;
    const revoke = () => {
      revokeModelDisclosureGrant(active.govDb, { grantId: original.grant_id, reason: "fixture", now: Date.now() });
      allow(routerId, "router");
      reached = true;
    };
    if (worker) beforeDispatch = revoke;
    else beforeInstall = revoke;
    const marker = "AUD04_FORBIDDEN_CHILD";
    await model.queue({ clear: true, scripts: [
      worker ? scripts.tool("run_worker", { prompt: marker }, "revoked-worker")
        : scripts.tool("workspace_write_managed", { relPath: "managed.txt", content: "DENIED_WRITE" }, "revoked-write"),
      scripts.text("foreground"), scripts.text("forbidden", workerId),
    ] });
    await chat(conversationId, "revoked", "Check original authorization");
    await until(() => reached || undefined, "authority checkpoint", 40_000);
    await until(async () => (await readUi(conversationId)).foreground?.running === false || undefined, "revoked settlement");
    if (worker) await until(() => active.listBackgroundWorkers(runtimeEpoch, conversationId)
      .find(item => item.status === "CANCELLED"), "cancelled worker");
    beforeDispatch = beforeInstall = undefined;
    assert.equal(readFileSync(path.join(workspace, "managed.txt"), "utf8"), managedText);
    assert.ok(!(await model.stats()).records.some(entry => entry.lastUserPreview.includes(marker)));
    revokeModelDisclosureGrant(active.govDb, { principalId, sourceType: "workspace_read", sourceId, reason: "fixture cleanup", now: Date.now() });
    console.log("PASS", worker ? "AUD-04" : "AUD-03");
  }
  const mailGrant = grantSourceRead(active.govDb, { principalId, scopeId, sourceType: "imap", resourceId: "imap:INBOX",
    operations: ["read"], now });
  for (const [sourceType, sourceId] of [["workspace_read", "workspace:fixture.txt"], ["imap", "*"]] as const) {
    grantModelDisclosure(active.govDb, { principalId, scopeId, sourceType, sourceId, provider: "fake-local",
      modelId: routerId, baseUrl: model.baseUrl, slotName: "router", now });
  }
  await mail.setMessages([1, 2].map((uid) => ({
    uid, from: "sender@local.test", to: "owner@local.test", subject: "Synthetic header #" + uid,
    date: "Sun, 29 Nov 2026 10:00:00 +0800", messageId: `<synthetic-${uid}@local.test>`,
    body: "SYNTHETIC_BODY_MUST_NOT_BE_FETCHED", flags: uid === 1 ? ["\\Seen"] : [],
  })));
  const readConversation = await active.createManagedConversation({ principalId });
  const readId = String(readConversation.id);
  await model.queue({ clear: true, scripts: [
    scripts.tool("workspace_list_files", {}, "list-workspace"),
    scripts.tool("workspace_read_file", { path: "fixture.txt" }, "read-workspace"),
    scripts.tool("mail_list_recent", { limit: 2 }, "list-recent"),
    scripts.text("SYNTHETIC_READ_DONE"),
  ] });
  const flagsBefore = (await mail.stats()).messages.map(({ uid, flags }) => ({ uid, flags }));
  await chat(readId, "read", "Read synthetic authorized workspace and mail headers.");
  await until(() => active.govDb.prepare("SELECT 1 FROM conversation_sources WHERE conversation_id = ? AND source_type = 'imap'").get(readId),
    "IMAP header taint");
  const stats = await mail.stats();
  assert.deepEqual(stats.messages.map(({ uid, flags }) => ({ uid, flags })), flagsBefore);
  assert.equal(stats.totalExamine, 1);
  assert.equal(stats.totalBodyPeekFetch, 2);
  assert.equal(stats.totalNonPeekFetch, 0);
  assert.deepEqual(stats.bodyTextFetchedUids, []);
  assert.equal(active.govDb.prepare("SELECT count(*) AS n FROM conversation_sources WHERE source_type = 'workspace_read' AND conversation_id = ?")
    .get(readId)?.["n"], 1);

  revokeSourceReadGrant(active.govDb, { grantId: mailGrant.grant_id, reason: "fixture revoke", now: Date.now() });
  const denied = await active.createManagedConversation({ principalId });
  await model.queue({ clear: true, scripts: [scripts.tool("mail_list_recent", { limit: 2 }, "denied-mail"), scripts.text("SYNTHETIC_DENIED_DONE")] });
  await chat(String(denied.id), "deny", "Attempt synthetic read after revocation.");
  await until(async () => (await active.readConversationMessages(String(denied.id))).some((entry) =>
    JSON.stringify(entry.content).includes("SYNTHETIC_DENIED_DONE")) ? true : undefined, "revoked read result");
  assert.equal((await mail.stats()).totalLogins, stats.totalLogins);

  const routine = createRoutineWithGovernance(active.govDb, {
    principalId, scopeId, name: "Synthetic startup reconciliation", prompt: "Read a synthetic result.",
    timezone: "Asia/Hong_Kong", scheduleSpec: { kind: "daily", hour: 9, minute: 0 },
    nextRunUtcMs: now + 86400000, confirmed: true, now,
  });
  assert.ok(routine.ok);
  const insertTrigger = active.govDb.prepare(`
    INSERT INTO routine_triggers(trigger_id, routine_id, scheduled_instant_utc, correlation_key, conversation_id,
      state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const routineId = routine.routine.routine_id;
  insertTrigger.run("old-recovery", routineId, now - 60000, "older", readId, "REGISTERED", now, now);
  insertTrigger.run("new-result", routineId, now, "newer", steerId, "ADMITTED", now, now);
  recordRoutineTriggerCompletion(active.govDb, {
    triggerId: "new-result", routineId, conversationId: steerId, summary: "SYNTHETIC_NEWEST_RESULT", status: "SUCCEEDED", now,
  });
  const admitted = registerOrLookupChatCommand(active.govDb, { runtimeEpoch, conversationId: readId,
    principalId, chatKey: "older", content: "Earlier routine", now });
  recordChatCommandAdmitted(active.govDb, { commandId: admitted.command.command_id, submissionId: 123, now });
  const poller = new RoutinePoller({ govDb: active.govDb, admitTrigger: async () => { throw new Error("Unexpected dispatch"); } });
  assert.equal(poller.reconcileTriggersWithChatCommands(runtimeEpoch), 1);
  const latest = active.govDb.prepare("SELECT last_result_trigger_id, last_result_summary FROM routines WHERE routine_id = ?").get(routineId);
  assert.equal(latest?.["last_result_trigger_id"], "new-result");
  assert.match(String(latest?.["last_result_summary"]), /SYNTHETIC_NEWEST_RESULT/);
  const projectionSource = grantSourceRead(active.govDb, {
    principalId, scopeId, sourceType: "workspace", resourceId: "workspace", operations: ["read"],
    constraints: { allowedRelPaths: ["routine.txt"] }, now,
  });
  recordConversationSource(active.govDb, {
    runtimeEpoch, conversationId: steerId, principalId, sourceType: "workspace_read", sourceId: "workspace:routine.txt", versionRef: "fixture-v1",
    contentDigest: sha256Hex("synthetic routine source"), title: "Synthetic routine source", metadata: { relPath: "routine.txt" }, now,
  });
  const getRoutine = async () => {
    const response = await fetch(web!.baseUrl + "/api/routines", { headers: { cookie } });
    assert.equal(response.status, 200);
    const projected = await response.json() as { routines: Array<Record<string, unknown>> };
    return projected.routines.find((entry) => entry["routineId"] === routineId)!;
  };
  assert.match(String((await getRoutine())["lastResultSummary"]), /SYNTHETIC_NEWEST_RESULT/);
  revokeSourceReadGrant(active.govDb, { grantId: projectionSource.grant_id, reason: "fixture", now });
  const redacted = await getRoutine();
  assert.equal(redacted["resultRedacted"], true);
  assert.equal(redacted["lastResultSummary"], "[redacted_after_source_revocation]");
  insertTrigger.run("unknown-recovery", routineId, now + 60000, "uncertain", readId, "REGISTERED", now, now);
  assert.equal(poller.reconcileTriggersWithChatCommands(runtimeEpoch), 1);
  const unknown = active.govDb.prepare("SELECT last_result_trigger_id, last_status FROM routines WHERE routine_id = ?").get(routineId);
  assert.equal(unknown?.["last_result_trigger_id"], "unknown-recovery");
  assert.equal(unknown?.["last_status"], "PENDING_RECONCILE");

  const receiptOnly = await active.createManagedConversation({ principalId });
  const receiptOnlyId = String(receiptOnly.id);
  await model.queue({ clear: true, scripts: [
    scripts.tool("run_worker", { prompt: "Complete before reporting." }, "receipt-only"),
    scripts.hold("receipt-only", "SYNTHETIC_BUDGET_BLOCKED_WORKER_OUTPUT", workerId),
    scripts.text("Synthetic foreground accepted."),
  ] });
  await chat(receiptOnlyId, "receipt-only", "Test the Worker return budget.");
  assert.equal((await model.waitBarrier("receipt-only")).arrived, true);
  await until(async () => (await active.readConversationMessages(receiptOnlyId)).some((entry) =>
    JSON.stringify(entry.content).includes("Synthetic foreground accepted.")) ? true : undefined, "budget test foreground acknowledgement");
  setBudgetAccountLimit(active.govDb, {
    accountId: taskAccountIdFor(active.getConversationBudgetTaskId(receiptOnlyId)!), kind: "TASK", limitMu: 0, now: Date.now(),
  });
  await model.releaseBarrier("receipt-only");
  const receiptOnlyWorker = await until(() => active.listBackgroundWorkers(runtimeEpoch, receiptOnlyId).find((row) => row.status === "COMPLETED"),
    "Worker receipt without a report budget");
  const ledger = active.govDb.prepare("SELECT receipt_json, report_request_id FROM background_worker_bindings WHERE task_id = ?")
    .get(receiptOnlyWorker.taskId)!;
  assert.equal(JSON.parse(String(ledger["receipt_json"])).reported, false);
  assert.equal(await receiptOnly.commit((tx) => tx.submissionByRequest(receiptOnly.id, String(ledger["report_request_id"])), context), undefined);
  assert.equal((await model.stats()).records.filter((record) => record.lastUserPreview.includes("SYNTHETIC_BUDGET_BLOCKED_WORKER_OUTPUT")).length, 0);

  const pendingConversation = await active.createManagedConversation({ principalId });
  const pendingId = String(pendingConversation.id);
  const pendingText = "SYNTHETIC_WITHHOLD_PENDING_SANDBOX";
  await model.queue({ clear: true, scripts: [
    scripts.tool("run_worker", { prompt: "Check the uncertain job without admitting its report." }, "pending-worker"),
    scripts.hold("pending-worker", pendingText, workerId), scripts.text("Synthetic parent acknowledged."),
  ] });
  await chat(pendingId, "pending", "Exercise the sandbox reconciliation fence.");
  assert.equal((await model.waitBarrier("pending-worker")).arrived, true);
  const pendingWorker = await until(() => active.listBackgroundWorkers(runtimeEpoch, pendingId).find((row) =>
    row.status === "RUNNING"), "sandbox report candidate");
  const installationId = sandboxInstallationId(config.dataDir);
  const jobId = "job_uncertain_fixture";
  const planned = stageThreeResources({ installationId, runtimeEpoch, jobId, phase: "execution", attempt: 1 });
  const digest = sha256Hex("synthetic sandbox uncertainty");
  active.govDb.prepare(`
    INSERT INTO sandbox_jobs(job_id, phase, attempt, logical_key, runtime_epoch, worker_task_id, call_id,
      principal_id, scope_id, installation_id, engine_identity, plan_sha256, oracle_sha256, oracle_json, image_id,
      input_sha256, resources_json, state, cleanup_state, deadline_at, updated_at)
    VALUES (?, 'execution', 1, ?, ?, ?, 'uncertain', ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, 'PENDING_RECONCILE', 'CONFLICT', ?, ?)
  `).run(jobId, jobId, runtimeEpoch, pendingWorker.taskId, principalId, scopeId, installationId, await dockerIdentity(),
    digest, digest, baseImage, digest, JSON.stringify(planned), now, now);
  await model.releaseBarrier("pending-worker");
  await until(() => active.listBackgroundWorkers(runtimeEpoch, pendingId).find((row) =>
    row.status === "FAILED"), "withheld sandbox report");
  const pendingReceipt = active.govDb.prepare("SELECT receipt_json, report_request_id FROM background_worker_bindings WHERE task_id = ?")
    .get(pendingWorker.taskId)!;
  assert.equal(JSON.parse(String(pendingReceipt["receipt_json"])).reported, false);
  assert.equal(await pendingConversation.commit(
    (tx) => tx.submissionByRequest(pendingConversation.id, String(pendingReceipt["report_request_id"])), context), undefined);
  assert.equal((await model.stats()).records.filter((record) => record.lastUserPreview.includes(pendingText)).length, 0);

  const cancelled = await active.createManagedConversation({ principalId });
  const cancelId = String(cancelled.id);
  await model.queue({ clear: true, scripts: [
    scripts.tool("run_worker", { prompt: "Wait for cancellation." }, "cancel-worker"),
    scripts.hold("cancel-worker", "No result should return.", workerId), scripts.text("worker queued"),
  ] });
  await chat(cancelId, "cancel", "Launch and cancel a synthetic Worker.");
  assert.equal((await model.waitBarrier("cancel-worker")).arrived, true);
  const target = await until(() => active.listBackgroundWorkers(runtimeEpoch, cancelId).find((item) =>
    item.status === "RUNNING"), "cancelable worker");
  for (let retry = 0; retry < 2; retry++) {
    assert.equal((await post(`/api/workers/${target.taskId}/cancel`, { runtimeEpoch })).status, 200);
  }
  await until(() => active.listBackgroundWorkers(runtimeEpoch, cancelId).find((item) =>
    item.status === "CANCELLED"), "worker cancellation");
  await model.releaseBarrier("cancel-worker");
  insertTrigger.run("restart-unknown", routineId, now + 120_000, "restart-unknown", readId, "REGISTERED", now, now);
  await web.close();
  web = undefined;
  await active.close();
  host = undefined;
  host = await AegisHostRuntime.start({ ...config, routinesEnabled: true });
  assert.equal(host.govDb.prepare("SELECT last_result_trigger_id FROM routines WHERE routine_id = ?").get(routineId)
    ?.["last_result_trigger_id"], "restart-unknown");
  await host.close();
  host = undefined;
  const crashReports = await probeNativeWorkerCrashRecovery();
  const sandbox = await runDockerWorker(config, runtimeEpoch);
  console.log(JSON.stringify({ status: "PASS", node: process.version, sqlite: process.versions.sqlite,
    foregroundBeforeWorker: true, workerSurvivedAbortAndWebClose: true, reportSubmissions: 1,
    hotSwapWhileWorkerInFlight: { routerActualMu: paid.actual_mu, workerActualMu: workerLedger?.actual_mu },
    steerAndContinue: true, toolSearchMonotonic: true, crossPrincipalCancelStatus: 403, idempotentCancel: true,
    modelRequests: (await model.stats()).totalPhysicalRequests, imapLogins: stats.totalLogins, imapBodyFetches: 0,
    imapFlagsChanged: false, routineRecovery: true, routineRevocationRedacted: true, budgetWithheldReport: true,
    pendingSandboxWithheldReport: true, managedInstallCount: 1, crashReports, sandbox }));
} finally {
  try { await web?.close(); } finally {
    try { await host?.close(); } finally { await Promise.all([model.stop(), mail.stop()]); }
  }
}
removeTestScratch(root, "aegis-test-worker-");

async function runDockerWorker(config: AegisHostConfig, previousEpoch: string) {
  const network = "aegispi-test-recovery-http-" + randomUUID().slice(0, 8);
  const server = network + "-server";
  const [acquisitionImageId, executionImageId] = await Promise.all([
    docker(["image", "inspect", process.env["AEGISPI_S3_TEST_ACQUISITION_IMAGE"] ?? "aegispi-test-fetch:local", "--format", "{{.Id}}"]),
    docker(["image", "inspect", process.env["AEGISPI_S3_TEST_EXECUTION_IMAGE"] ?? "aegispi-test-offline:local", "--format", "{{.Id}}"]),
  ]);
  const fixtureHost = "worker-fixture.aegis.example.com";
  const content = "synthetic docker worker";
  const stdout = content.toUpperCase();
  const log = path.join(root, "docker-fixture.log");
  writeFileSync(log, "");
  const origin = "http://" + fixtureHost;
  const sandbox: SandboxTemplate = {
    id: "worker-fixture", principalId, scopeId, allowedOrigins: [origin],
    entries: [{ url: origin + "/object", destRelPath: "input.txt", sha256: sha256Hex(content), maxSizeBytes: 1024, mode: "file" }],
    acquisitionImageId, executionImageId, exporterImageId: baseImage,
    execution: { deadlineMs: 5000, args: ["-e",
      'process.stdout.write(require("node:fs").readFileSync("/job/input/input.txt", "utf8").toUpperCase())'] },
    oracle: { schemaVersion: 1, oracleId: "worker-fixture", proposition: "Compute exact fixture output",
      assertions: [{ id: "stdout", description: "Exit and stdout hash", expectedExitCode: 0, requiredOutputHash: "sha256:" + sha256Hex(stdout) }] },
  };
  const owner = fixtureLabel(root);
  const longRunning: SandboxTemplate = {
    ...sandbox, id: "worker-cancel", execution: { deadlineMs: 45_000, args: ["-e", "setInterval(() => {}, 1000);"] },
  };
  const elapsed = performance.now();
  try {
    await docker(["network", "create", "--label", owner, "--internal", "--subnet", "11.254.250.0/28", network]);
    await docker(["run", "-d", "--label", owner, "--pull", "never", "--name", server, "--network", network, "--network-alias", fixtureHost,
      "--mount", `type=bind,source=${root},target=/fixture`, baseImage, "node", "-e", `
        require("node:http").createServer((_req, res) => {
          require("node:fs").appendFileSync("/fixture/docker-fixture.log", "GET\\n", { flush: true });
          res.end(${JSON.stringify(content)});
        }).listen(80);
      `]);
    host = await AegisHostRuntime.start({ ...config,
      stageThreeSandbox: { managedAcquisition: true, templates: [sandbox, longRunning] },
      stageThreeSandboxFixture: { network },
    });
    assert.equal(host.runtimeEpoch, previousEpoch);
    web = await startWeb(host);
    const launch = async (suffix: string, templateId = sandbox.id) => {
      const conv = await host!.createManagedConversation({ principalId });
      const id = String(conv.id);
      await model.queue({ clear: true, scripts: [
        scripts.tool("run_worker", { prompt: "Run the synthetic sandbox job." }, "launch-" + suffix),
        scripts.text("Sandbox Worker accepted."),
        scripts.tool("tool_search", { query: "sandbox job execute offline" }, "discover-" + suffix, workerId),
        scripts.tool("worker_run_sandbox_job", { templateId }, "sandbox-" + suffix, workerId),
        scripts.text("Synthetic sandbox result.", workerId),
      ] });
      assert.equal((await post(`/api/conversations/${id}/chat`, {
        content: "Launch a synthetic sandbox job.", chatKey: "docker-" + suffix, runtimeEpoch: previousEpoch,
      })).status, 200);
      return id;
    };
    const success = await launch("success");
    const worker = await until(() => host!.listBackgroundWorkers(previousEpoch, success).find((row) => row.status === "COMPLETED"),
      "Worker sandbox terminal receipt", 140000);
    const phases = host.govDb.prepare("SELECT phase, state, cleanup_state FROM sandbox_jobs WHERE worker_task_id = ?").all(worker.taskId);
    assert.equal(phases.length, 2, JSON.stringify(phases));
    assert.ok(phases.every((row) => row["state"] === "COMPLETED" && row["cleanup_state"] === "CLEANED"), JSON.stringify(phases));
    assert.equal(readFileSync(log, "utf8"), "GET\n");
    const successMs = performance.now() - elapsed;

    const cancel = await launch("cancel", longRunning.id);
    const target = await until(() => host!.listBackgroundWorkers(previousEpoch, cancel).find((row) => row.status === "RUNNING"),
      "sandbox Worker accepted");
    await until(async () => {
      const row = host!.govDb.prepare("SELECT docker_ids_json FROM sandbox_jobs WHERE worker_task_id = ? AND phase = 'execution'")
        .get(target.taskId);
      const id = row && JSON.parse(String(row["docker_ids_json"]))["worker"] as string | undefined;
      return id && await docker(["container", "inspect", id, "--format", "{{.State.Running}}"]) === "true" ? true : undefined;
    }, "execution container running", 120000);
    assert.equal((await post(`/api/workers/${target.taskId}/cancel`, { runtimeEpoch: previousEpoch })).status, 200);
    await until(() => host!.govDb.prepare(`
      SELECT 1 FROM sandbox_jobs WHERE worker_task_id = ? AND phase = 'execution' AND state = 'CANCELLED' AND cleanup_state = 'CLEANED'
    `).get(target.taskId), "cancelled Docker resources cleaned", 120000);
    const cleanup = Object.fromEntries(await Promise.all((["container", "network", "volume"] as const).map(async (kind) => {
      const listed = await docker([kind, "ls", ...(kind === "container" ? ["--all"] : []),
        "--filter", "label=io.aegispi.stage3.installation=" + sandboxInstallationId(config.dataDir), "--quiet"]);
      return [kind, listed.split(/\r?\n/).filter(Boolean).length];
    })));
    assert.deepEqual(cleanup, { container: 0, volume: 0, network: 0 });
    assert.equal(readFileSync(log, "utf8"), "GET\nGET\n");
    return { fixtureRequests: 2, cancelledWhileRunning: true, successMs, cleanup, durablePhases: phases.length };
  } finally {
    try {
      await web?.close();
      web = undefined;
      await host?.close();
      host = undefined;
    } finally {
      await cleanupStage3Installations([sandboxInstallationId(config.dataDir)], owner);
    }
  }
}

interface CrashFixture {
  baseUrl: string;
  dataDir: string;
  readyFile: string;
  barrierFile: string;
  routerId: string;
  workerId: string;
  phase: "before_dispatch" | "before_report" | "after_report_commit";
}

function makeCrashHostConfig(fixture: CrashFixture): AegisHostConfig {
  const vault = new HostCredentialVault();
  vault.registerSlot({
    slotId: "slot:crash-model", provider: "fake-local", allowedBaseUrls: [fixture.baseUrl],
    allowedModelIds: [fixture.routerId, fixture.workerId], priceVersion: "worker-crash-fixture",
  }, "SYNTHETIC_STAGE3_CRASH_MODEL");
  return {
    dataDir: fixture.dataDir, vault, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "synthetic@local.test" },
    modelSlots: (["router", "worker"] as const).map((slotName) => ({
      slotName, modelId: slotName === "router" ? fixture.routerId : fixture.workerId, provider: "fake-local", baseUrl: fixture.baseUrl,
      credentialSlotId: "slot:crash-model", contextWindow: 128_000, maxTokens: 1024, outboundAuthorized: true,
      priceSchedule: { priceVersion: "worker-crash-fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    })),
  };
}

async function runWorkerCrashChild(filename: string): Promise<void> {
  const fixture = JSON.parse(readFileSync(filename, "utf8")) as CrashFixture;
  const fixedNow = Date.now();
  const active = await AegisHostRuntime.start({
    ...makeCrashHostConfig(fixture),
    // Keep the maintenance sweep from acknowledging the report while its writing phase is paused.
    now: () => fixedNow,
    async onBackgroundWorkerCheckpoint(phase, taskId) {
      if (phase !== fixture.phase) return;
      writeFileSync(fixture.barrierFile, taskId);
      await new Promise<void>((resolve) => setTimeout(resolve, 60_000));
    },
  });
  try {
    const conv = await active.createManagedConversation({ principalId: "owner" });
    writeFileSync(fixture.readyFile, JSON.stringify({ id: Number(conv.id), epoch: active.runtimeEpoch }));
    const submitted = await active.submitChatCommand({
      runtimeEpoch: active.runtimeEpoch, conversationId: String(conv.id), principalId: "owner",
      chatKey: "crash-worker", content: "Launch the synthetic recovery Worker.",
    });
    assert.ok(submitted.ok);
    await new Promise<void>((resolve) => setTimeout(resolve, 65_000));
  } finally { await active.close(); }
}

async function probeNativeWorkerCrashRecovery() {
  const results = [];
  for (const phase of ["before_dispatch", "before_report", "after_report_commit"] as const) {
    const fixture = {
      phase, baseUrl: model.baseUrl, routerId, workerId, dataDir: path.join(root, "crash-" + phase),
      readyFile: path.join(root, phase + ".ready"), barrierFile: path.join(root, phase + ".barrier"),
    };
    const configFile = path.join(root, "fixture-" + phase + ".json");
    const marker = "SYNTHETIC_WORKER_RECOVERY_" + phase;
    const start = (await model.stats()).totalPhysicalRequests;
    writeFileSync(configFile, JSON.stringify(fixture));
    await model.queue({ clear: true, scripts: [
      scripts.tool("run_worker", { prompt: "Complete the isolated fixture." }, "crash-work-" + phase),
      scripts.text("Foreground acknowledgement."), scripts.text(marker, workerId),
    ] });
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--worker-crash-child", configFile],
      { windowsHide: true, stdio: ["ignore", "inherit", "inherit"] });
    const exited = once(child, "exit");
    let taskId: string;
    try {
      taskId = await until(() => child.exitCode !== null ? (() => { throw new Error("Crash host exited early"); })() :
        existsSync(fixture.barrierFile) ? readFileSync(fixture.barrierFile, "utf8") : undefined, phase, 20_000);
      if (phase === "after_report_commit") {
        await until(async () => (await model.stats()).records.find((record) => record.lastUserPreview.includes(marker)),
          "physical report arrival before the post-commit kill");
      }
      assert.ok(child.pid);
      const stop = killProcessForce(child.pid!);
      assert.equal(stop.status, 0, stop.stderr);
      await exited;
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
    const dispatched = (await model.stats()).records.slice(start).filter(r=>r.model===workerId).length;
    assert.equal(dispatched, phase === "before_dispatch" ? 0 : 1);
    if (phase === "after_report_commit") {
      const gov = new DatabaseSync(path.join(fixture.dataDir, "aegis-gov.sqlite"), { readOnly: true });
      try {
        assert.equal(gov.prepare("SELECT status FROM background_worker_bindings WHERE task_id = ?").get(taskId)?.["status"],
          "REPORT_READY");
      } finally { gov.close(); }
    }
    const ready = JSON.parse(readFileSync(fixture.readyFile, "utf8")) as { id: number; epoch: string };
    const reopened = await AegisHostRuntime.start(makeCrashHostConfig(fixture));
    try {
      assert.equal(reopened.runtimeEpoch, ready.epoch);
      await until(() => reopened.listBackgroundWorkers(ready.epoch, String(ready.id)).find((worker) =>
        worker.taskId === taskId && worker.status === "COMPLETED"), "recovered Worker result", 20_000);
      const row = reopened.govDb.prepare("SELECT report_request_id, receipt_json FROM background_worker_bindings WHERE task_id = ?")
        .get(taskId)!;
      const receipt = JSON.parse(String(row["receipt_json"])) as { reported: boolean; recovered?: boolean };
      assert.equal(receipt.reported, true);
      if (phase === "after_report_commit") assert.equal(receipt.recovered, true);
      const conv = await reopened.harness.conversation(ready.id as Parameters<typeof reopened.harness.conversation>[0], context);
      assert.ok(conv);
      const admitted = await conv.commit((tx) => tx.submissionByRequest(conv.id, String(row["report_request_id"])), context);
      assert.ok(admitted);
      await until(async () => (await model.stats()).records.find((record) => record.lastUserPreview.includes(marker)),
        "physical report arrival", 20_000);
      await conv.waitForIdle(context);
      const entries = await conv.entries({ order: "ascending" }, 100, undefined, context);
      const reportCount = entries.items.filter((entry) => entry.model?.some((message) =>
        message.role === "user" && JSON.stringify(message.content).includes(marker))).length;
      assert.equal(reportCount, 1);
      const physical = (await model.stats()).records.slice(start);
      const arrivals = physical.filter((record) => record.lastUserPreview.includes(marker)).length;
      const workers = physical.filter(r=>r.model===workerId);
      console.log(JSON.stringify({phase, dispatched, reportCount, arrivals, workerRequests:workers.length}));
      assert.equal(workers.length,1);
      const charges = reopened.govDb.prepare(`
        SELECT b.task_id FROM background_worker_bindings b JOIN budget_reservations r
          ON r.runtime_epoch=b.runtime_epoch AND r.conversation_id=b.child_conversation_id
        WHERE b.runtime_epoch=? AND b.task_id=? AND r.purpose='worker'
      `).all(ready.epoch,taskId);
      assert.equal(charges.length,1);
      assert.equal(arrivals, 1);
      results.push({ phase, dispatched, reportCount, arrivals, workerRequests: workers.length });
    } finally { await reopened.close(); }
  }
  return results;
}
