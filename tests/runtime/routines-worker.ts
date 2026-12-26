import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { approveMcpToolDefinition, pinMcpServerBinary, sha256File } from "../../src/governance/mcp-pin.ts";
import { grantSourceRead, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { GitHubMcpBridge } from "../../src/runtime/mcp-bridge.ts";
import { createRoutinePrecheck } from "../../src/runtime/routine-precheck.ts";
import type { RoutineRow } from "../../src/capabilities/timers/routines.ts";
import { startWebServer } from "../../src/web/server.ts";
import { LOCKED_NODE_EXE, startFakeImapServer, startFakeModelServer } from "../fakes/client.ts";
import type { ScriptedResponse } from "../fakes/fake-model-server.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r08f-"));
const workspace = path.join(root, "workspace");
mkdirSync(workspace);
const file = path.join(workspace, "watched.txt");
writeFileSync(file, "initial fixture");
const [model, imap] = await Promise.all([
  startFakeModelServer(path.join(root, "model")), startFakeImapServer(path.join(root, "imap"), { pass: "SYNTHETIC_IMAP_R08F" }),
]);
let signalArrival!: () => void;
let signalDisconnect!: () => void;
const arrived = new Promise<void>((resolve) => { signalArrival = resolve; });
const disconnected = new Promise<void>((resolve) => { signalDisconnect = resolve; });
const slowServer = createServer((_request, response) => {
  signalArrival();
  response.once("close", signalDisconnect);
});
slowServer.listen(0, "127.0.0.1");
await once(slowServer, "listening");
const address = slowServer.address();
assert.ok(address && typeof address === "object");
const slowOrigin = `http://127.0.0.1:${address.port}`;
const owner = "SYNTHETIC_R08F_OWNER";
const other = "SYNTHETIC_R08F_OTHER";
let host: AegisHostRuntime | undefined;
let server: Awaited<ReturnType<typeof startWebServer>> | undefined;
let github: GitHubMcpBridge | undefined;
const streamAbort = new AbortController();
let eventsReader: Promise<void> | undefined;
let now = Date.parse("2026-12-01T12:00:00Z");
const day = 86_400_000;

async function until<T>(read: () => T | undefined | Promise<T | undefined>, label: string): Promise<T> {
  const deadline = performance.now() + 12_000;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    assert.ok(performance.now() < deadline, label);
    await delay(35);
  }
}

try {
  const vault = new HostCredentialVault();
  const router = "r08f-router";
  const worker = "r08f-worker";
  vault.registerSlot({ slotId: "model", provider: "fake-local", allowedBaseUrls: [model.baseUrl],
    allowedModelIds: [router, worker], priceVersion: "fixture" }, "SYNTHETIC_MODEL_R08F");
  const imapBinding = { host: imap.host, port: imap.imapPort, servername: imap.certCn, username: "owner@local.test", mailbox: "INBOX" };
  vault.registerConnectorSlot({ slotId: "imap", kind: "imap", target: `${imap.host}:${imap.imapPort}/INBOX`,
    secretValue: "SYNTHETIC_IMAP_R08F", imapBinding: { ...imapBinding, allowedMailboxes: ["INBOX"] } });
  const endpoint = { ...imapBinding, mode: "direct" as const, credentialSlotId: "imap", caPem: imap.certPem };
  const mcpScript = path.resolve("tests/fakes/fake-github-mcp-server.ts");
  const mcpLog = path.join(root, "github.jsonl");
  const serverId = "github-readonly";
  const mcpPin = { serverId, executablePath: mcpScript, executableSha256: sha256File(mcpScript), command: LOCKED_NODE_EXE,
    args: [mcpScript, "--log-path", mcpLog] };
  vault.registerConnectorSlot({ slotId: "github", kind: "github_mcp", target: serverId,
    secretValue: "SYNTHETIC_GITHUB_R08F", githubMcpBinding: { ...mcpPin, readOnlyRequired: true } });
  const active = host = await AegisHostRuntime.start({
    dataDir: path.join(root, "host"), vault, now: () => now, egressPolicy: { stage: 3 },
    routinesEnabled: true, routinePollIntervalMs: 3600_000, zone: "UTC", workspaceReadRoot: workspace, imapEndpoint: endpoint,
    githubMcpBridge: () => github ?? null,
    webFetchFixture: { loopbackOrigins: [slowOrigin] },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: (["router", "worker"] as const).map((slotName) => ({
      slotName, provider: "fake-local", modelId: slotName === "router" ? router : worker, baseUrl: model.baseUrl,
      contextWindow: 128_000, maxTokens: 1024, credentialSlotId: "model", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    })),
  });
  const web = server = await startWebServer({ host: active, port: 0, uiMode: "stage2", now: () => now,
    consoleTokens: { owner, other } });
  const origin = web.baseUrl;
  const call = (route: string, cookie?: string, body?: Record<string, unknown>) => fetch(origin + route, {
    method: body ? "POST" : "GET", headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const login = async (token: string) => {
    const response = await call("/api/auth/login", undefined, { token });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie")!.split(";")[0]!;
  };
  const cookie = await login(owner);
  const otherCookie = await login(other);
  const events = await fetch(origin + "/api/events", { headers: { cookie }, signal: streamAbort.signal });
  assert.equal(events.status, 200);
  let sse = "";
  eventsReader = (async () => {
    const reader = events.body!.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      sse += decoder.decode(item.value, { stream: true });
    }
  })().catch((error) => { if (!streamAbort.signal.aborted) throw error; });
  const notificationCount = () => Array.from(sse.matchAll(/event: routine_failure/g)).length;
  const params = { name: "Workspace fixture", prompt: "Review the synthetic workspace state", timezone: "UTC",
    scheduleSpec: { kind: "daily", hour: 12, minute: 0 }, nextRunUtcMs: now, confirmed: true };
  assert.equal((await call("/api/routines", cookie, { ...params, precheck: { kind: "shell", command: "test" } })).status, 400);
  const created = await call("/api/routines", cookie, { ...params, precheck: { kind: "workspace_mtime_delta", path: "watched.txt" } });
  assert.equal(created.status, 200);
  const { routineId } = await created.json();
  const poller = active.routinePoller!;
  const row = () => active.govDb.prepare("SELECT * FROM routines WHERE routine_id = ?").get(routineId) as unknown as RoutineRow;
  for (let index = 0; index < 3; index++) {
    assert.equal((await poller.pollOnce()).admittedCount, 0);
    now += day;
  }
  assert.equal(row().consecutive_failures, 3);
  assert.equal(row().failure_notified, 1);
  assert.equal((await model.stats()).totalPhysicalRequests, 0);
  assert.equal(active.govDb.prepare("SELECT count(*) AS n FROM budget_reservations").get()?.n, 0);
  await until(() => notificationCount() === 1 || undefined, "first routine failure notice");
  const actor = { principalId: "owner", scopeId: "scope:default" };
  const grant = grantSourceRead(active.govDb, { ...actor, sourceType: "workspace", resourceId: "workspace", operations: ["read"],
    constraints: { allowedPaths: ["watched.txt"] }, now });
  const checkRun = async () => {
    await model.queue({ scripts: [{ kind: "text", modelId: router, text: "Synthetic routine review complete." }] });
    assert.equal((await poller.pollOnce()).admittedCount, 1);
    await until(() => row().last_status === "SUCCEEDED" || undefined, "routine settlement");
    now += day;
  };
  await checkRun();
  assert.equal(row().consecutive_failures, 0);
  assert.equal(row().failure_notified, 0);
  assert.equal((await poller.pollOnce()).skippedCount, 1);
  assert.equal((await model.stats()).totalPhysicalRequests, 1);
  assert.equal(active.govDb.prepare("SELECT reason FROM routine_triggers WHERE state = 'SKIPPED'").get()?.reason, "precheck_no_change");
  now += day;
  writeFileSync(file, "changed synthetic workspace");
  await checkRun();
  assert.equal((await model.stats()).totalPhysicalRequests, 2);
  revokeSourceReadGrant(active.govDb, { grantId: grant.grant_id, reason: "fixture revocation", now });
  assert.equal((await poller.pollOnce()).admittedCount, 0);
  await until(() => notificationCount() === 2 || undefined, "failure notice after recovery");
  assert.equal((await model.stats()).totalPhysicalRequests, 2);

  grantSourceRead(active.govDb, { ...actor, sourceType: "imap", resourceId: "imap:INBOX", operations: ["read"], now });
  const precheck = createRoutinePrecheck({ db: active.govDb, vault, now: () => now, imap: () => endpoint, github: () => github ?? null });
  const fixtureMessage = { uid: 122, from: "fixture@local.test", to: "owner@local.test", subject: "Fixture",
    date: "Tue, 01 Dec 2026 10:00:00 GMT", messageId: "fixture@local.test", body: "Synthetic body", flags: [] };
  await imap.setMessages([fixtureMessage, { ...fixtureMessage, uid: 123, flags: ["\\Seen"] }]);
  const cursor = await precheck({ kind: "imap_unread_delta" }, row(), AbortSignal.timeout(5000));
  assert.match(cursor, /^imap:[a-f0-9]{64}:122$/);
  const imapStats = await imap.stats();
  assert.deepEqual([imapStats.totalExamine, imapStats.totalSelect, imapStats.totalBodyPeekFetch, imapStats.totalNonPeekFetch],
    [1, 0, 0, 0]);

  pinMcpServerBinary(active.govDb, { ...mcpPin, readOnlyMode: true, approvedBy: "owner", now });
  approveMcpToolDefinition(active.govDb, { serverId, now, def: {
    name: "get_file_contents", description: "Read a file from an approved read-only GitHub repository.",
    inputSchema: { type: "object", properties: { repo: { type: "string" }, ref: { type: "string" }, path: { type: "string" } },
      required: ["repo", "ref", "path"] },
  } });
  const bridge = github = new GitHubMcpBridge({ serverId, command: mcpPin.command, args: mcpPin.args,
    pinnedArtifactPath: mcpScript, credentialSlotId: "github", govDb: active.govDb, vault });
  assert.equal((await bridge.connect()).ok, true);
  const githubSpec = { kind: "github_readonly_delta" as const, repoId: "NorthAdb/project-helios",
    ref: "refs/heads/main", path: "README.md" };
  grantSourceRead(active.govDb, { ...actor, sourceType: "github_mcp", resourceId: `github:${githubSpec.repoId}`,
    operations: ["read_file"], constraints: { allowedRefs: [githubSpec.ref], allowedPaths: [githubSpec.path] }, now });
  const digest = await precheck(githubSpec, row(), AbortSignal.timeout(5000));
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(await precheck(githubSpec, row(), AbortSignal.timeout(5000)), digest);
  await assert.rejects(precheck({ ...githubSpec, path: "unauthorized.md" }, row(), AbortSignal.timeout(5000)), /precheck_denied/);
  const mcpEvents = readFileSync(mcpLog, "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const mcpCalls = mcpEvents.filter((entry) => entry.kind === "tool_call");
  assert.equal(mcpCalls.length, 2);

  const parent = await active.createManagedConversation();
  const id = String(parent.id);
  const runtimeEpoch = active.runtimeEpoch;
  const tool = (modelId: string, name: string, args: Record<string, unknown>, id: string): ScriptedResponse =>
    ({ kind: "tool_call", modelId, toolCall: { name, arguments: args, id } });
  await model.queue({ watchMarkers: ["R08F_WORKER_CONTEXT", "was aborted"], scripts: [
    tool(router, "run_worker", { prompt: "R08F_WORKER_CONTEXT" }, "launch"),
    { kind: "text", modelId: router, text: "Worker active." },
    tool(worker, "tool_search", { query: "web_fetch" }, "discover"),
    tool(worker, "web_fetch", { url: slowOrigin + "/slow" }, "slow"),
    { kind: "text", modelId: worker, text: "Worker resumed after interrupted tool." },
    { kind: "text", modelId: router, text: "Worker result received." },
  ] });
  const launch = await call(`/api/conversations/${id}/chat`, cookie, { runtimeEpoch, chatKey: "launch", content: "Start fixture worker." });
  assert.equal(launch.status, 200);
  await Promise.race([arrived, delay(8000, undefined, { ref: false }).then(() => { throw new Error("slow tool was never entered"); })]);
  const liveWorker = await until(async () => {
    const response = await call(`/api/conversations/${id}/snapshot`, cookie);
    const data = await response.json();
    return data.backgroundWorkers.find((item: { activity?: { tool?: { name: string } } }) =>
      item.activity?.tool?.name === "web_fetch");
  }, "running Worker tool");
  const interrupt = `/api/workers/${liveWorker.taskId}/interrupt`;
  const request = { runtimeEpoch, toolTaskId: liveWorker.activity.tool.taskId };
  assert.equal((await call(interrupt, otherCookie, request)).status, 403);
  assert.equal((await call(interrupt, cookie, { ...request, runtimeEpoch: "stale-runtime" })).status, 403);
  const interrupted = await call(interrupt, cookie, request);
  assert.equal(interrupted.status, 200, await interrupted.clone().text());
  await Promise.race([disconnected, delay(5000, undefined, { ref: false }).then(() => { throw new Error("slow HTTP socket still connected"); })]);
  await until(() => active.listBackgroundWorkers(runtimeEpoch, id).find((item) => item.status === "COMPLETED"), "worker completion");
  await parent.waitForIdle(context);
  const workerStats = await model.stats();
  assert.ok(workerStats.records.some((record) => record.model === worker &&
    record.markerHits?.["R08F_WORKER_CONTEXT"] && record.markerHits?.["was aborted"]));
  const probe = await active.createManagedConversation();
  const mailHint = "Only for tasks that explicitly require mailbox access";
  await model.queue({ watchMarkers: ["No sandbox templates configured", "sandbox_not_configured", mailHint], scripts: [
    tool(router, "tool_search", { query: "worker_run_sandbox_job" }, "find-job"),
    tool(router, "worker_run_sandbox_job", { templateId: "missing" }, "try-job"),
    { kind: "text", modelId: router, text: "No execution." },
  ] });
  await (await probe.submit({ type: "input", content: "Check offline execution." }, context)).wait(context);
  const probeStats = await model.stats();
  assert.ok(probeStats.records.some(record => (record.markerHits?.[mailHint] ?? 0) >= 2));
  assert.ok(!probeStats.records.some(record => record.markerHits?.["No sandbox templates configured"]));
  assert.ok(!probeStats.records.some(record => record.markerHits?.["sandbox_not_configured"]));
  assert.equal(active.govDb.prepare("SELECT count(*) AS n FROM sandbox_jobs").get()?.n, 0);
  assert.equal(active.govDb.prepare("SELECT count(*) AS n FROM audit_events WHERE event_type = 'worker_tool_interrupted'").get()?.n, 1);
  assert.equal(notificationCount(), 2);
  console.log(JSON.stringify({ failuresBeforeReset: 3, notices: notificationCount(), noChangePhysicalRequests: 0,
    workspacePhysicalRequests: 2, imapReadOnlyExamine: 1, imapBodyFetches: 0, githubReadCalls: mcpCalls.length,
    workerStatus: "COMPLETED", crossPrincipal: 403, physicalModelRequests: probeStats.totalPhysicalRequests, node: process.version }));
} finally {
  streamAbort.abort();
  await eventsReader;
  await server?.close();
  await github?.close();
  await host?.close();
  slowServer.closeAllConnections();
  await new Promise<void>((resolve) => slowServer.close(() => resolve()));
  await Promise.all([model.stop(), imap.stop()]);
  rmSync(root, { recursive: true, force: true });
}
