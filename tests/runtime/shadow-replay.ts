import { removeTestScratch } from "../support/scratch.ts";
import { killProcessForce } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels, createProvider, type Model } from "@earendil-works/pi-ai";
import { stream, streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { createRegistry, defineExtension, defineTool, Harness, MemoryStorage, wrapTool,
  type Conversation, type ConversationId } from "@earendil-works/pi-durable";
import { upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { ensureScope } from "../../src/governance/approvals.ts";
import { hasProductionConversation } from "../../src/governance/conversation-authority.ts";
import { summarizeUsage } from "../../src/governance/usage.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createHash } from "node:crypto";
import { grantModelDisclosure, grantSourceRead, recordConversationSource, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { pinMcpServerBinary } from "../../src/governance/mcp-pin.ts";
import { ensureActiveEpochAndManifest } from "../../src/governance/recovery.ts";
import { GitHubMcpBridge } from "../../src/runtime/mcp-bridge.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { ShadowMetaDoc, ShadowReplay, type ShadowCheckpoint } from "../../src/runtime/shadow-replay.ts";
import { startFakeModelServer, startFakeSmtpServer } from "../fakes/client.ts";

type Fixture = { dir: string; baseUrl: string; smtpPort: number; phase?: Parameters<ShadowCheckpoint>[0] };
const modelId = "shadow-fixture";
const scopeId = "scope:default";
const principalId = "owner";
const request = { path: "synthetic.txt" };
const target = (parentConversationId: string, forkEntryId: number) => ({
  principalId, scopeId, parentConversationId, forkEntryId, candidateSha256: "a".repeat(64),
  instructions: "Replay the synthetic file observation.",
  recording: { steps: [{ tool: "workspace_read_file", request, result: "available" }] } as const,
});

function config(fixture: Fixture): AegisHostConfig {
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "slot:fixture", provider: "fake-local", allowedBaseUrls: [fixture.baseUrl],
    allowedModelIds: [modelId], priceVersion: "shadow-fixture" }, "SYNTHETIC_SHADOW_MODEL");
  return {
    dataDir: fixture.dir, vault, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: fixture.smtpPort, fromAddress: "synthetic@local.test" },
    modelSlots: (["prod", "shadow"] as const).map((pool) => ({
      pool, slotName: "router", provider: "fake-local", modelId, baseUrl: fixture.baseUrl,
      credentialSlotId: "slot:fixture", contextWindow: 128_000, maxTokens: 1024, outboundAuthorized: true,
      priceSchedule: { priceVersion: "shadow-fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    })),
    async onShadowCheckpoint(phase, runId) {
      if (phase !== fixture.phase) return;
      writeFileSync(path.join(fixture.dir, "barrier"), runId);
      await new Promise<void>((resolve) => setTimeout(resolve, 60_000));
    },
  };
}
async function init(host: AegisHostRuntime) {
  const parent = await host.createManagedConversation();
  const entry = await parent.commit((tx) => tx.appendEntry(parent.id, { kind: "synthetic.parent" }), context);
  return { parent, entry: entry.id };
}

async function checkNestedCalls(fixture: Fixture, model: Awaited<ReturnType<typeof startFakeModelServer>>) {
  const { db } = openGovernanceDb(":memory:");
  const registry = createRegistry();
  const { epoch } = ensureActiveEpochAndManifest(db, Date.now());
  ensureScope(db, { scopeId, allowedPrincipals: [principalId], allowedTools: [], allowedTargets: [] });
  const replay = new ShadowReplay(db, () => epoch.runtime_epoch, Date.now, config(fixture).modelSlots);
  registry.install(replay.extension);
  const modelDef: Model<"openai-completions"> = {
    id: modelId, name: modelId, api: "openai-completions", provider: "fake-local", baseUrl: model.baseUrl,
    input: ["text"], reasoning: false, contextWindow: 128_000, maxTokens: 1024,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const models = createModels();
  models.setProvider(createProvider({ id: "fake-local", name: "Nested call fixture", baseUrl: model.baseUrl,
    auth: { apiKey: { name: "Fixture key", resolve: async () => ({ auth: { apiKey: "SYNTHETIC_NESTED_KEY" }, source: "host-memory" }) } },
    models: [modelDef], api: { stream, streamSimple } }));
  const harness = await Harness.open(new MemoryStorage(), { registry, models }, context);
  try {
    const parent = await harness.root(context);
    db.prepare("INSERT INTO conversation_scopes(runtime_epoch,conversation_id,scope_id,principal_id,created_at) VALUES (?,?,?,?,?)")
      .run(epoch.runtime_epoch, String(parent.id), scopeId, principalId, Date.now());
    const entry = await parent.commit((tx) => tx.appendEntry(parent.id, { kind: "synthetic.nested-parent" }), context);
    const [caller] = replay.extension.tools ?? [];
    assert.ok(caller && caller.name === "workspace_read_file");
    const outcomes: string[] = [];
    let nestedExecutions = 0;
    const sentinel = defineTool({ name: "workspace_list_files", description: "Synthetic nested target",
      parameters: { type: "object" }, callers: ["tools"],
      execute: async () => { nestedExecutions++; return { output: [] }; },
    });
    const probe = defineExtension({ name: "aegis-shadow-nested-test-only", tools: [sentinel], wraps: [
      wrapTool(caller, (tool) => ({ ...tool, execute: async (args, api, ctx) => {
        for (const name of ["send_email", sentinel.name]) {
          const result = await api.executeTool(name, {}, ctx);
          assert.equal(result.isError, true);
          outcomes.push(...result.diagnostics.map((diagnostic) => diagnostic.code ?? "missing_code"));
        }
        return tool.execute(args, api, ctx);
      } })),
    ] });
    registry.install(probe);
    await model.queue({ clear: true, scripts: [
      { kind: "tool_call", modelId, toolCall: { name: caller.name, arguments: request, id: "nested-caller" } },
      { kind: "text", modelId, text: "Synthetic nested probe complete." },
    ] });
    const result = await replay.start(harness, target(String(parent.id), entry.id), async (phase, id) => {
      if (phase !== "after_bind") return;
      const row = db.prepare("SELECT shadow_conversation_id FROM shadow_runs WHERE shadow_run_id = ?").get(id);
      const shadow = await harness.conversation(Number(row?.shadow_conversation_id) as ConversationId, context);
      assert.ok(shadow);
      assert.deepEqual((await shadow.agent(context)).callable, []);
      // Make a formerly unavailable name callable only in this test to exercise the independent hook.
      await shadow.configure({ extensions: [replay.extension, probe], tools: [caller, sentinel] }, context);
      assert.deepEqual((await shadow.agent(context)).callable.map(({ name }) => name), [sentinel.name]);
    });
    assert.equal(result.passed, true, JSON.stringify(result));
    assert.deepEqual(outcomes, ["tool_unavailable", "blocked"]);
    assert.equal(nestedExecutions, 0);
    return outcomes;
  } finally {
    await harness.close(context);
    db.close();
  }
}

if (process.argv[2] === "--crash-child") {
  const fixture = JSON.parse(readFileSync(process.argv[3]!, "utf8")) as Fixture;
  const host = await AegisHostRuntime.start(config(fixture));
  try {
    const { parent, entry } = await init(host);
    await host.replayShadow(target(String(parent.id), entry));
    throw new Error("expected force kill");
  } finally { await host.close(); }
} else {
  const root = mkdtempSync(path.join(tmpdir(), "aegis-shadow-"));
  const model = await startFakeModelServer(path.join(root, "model"));
  const smtp = await startFakeSmtpServer(path.join(root, "smtp"));
  const fixture = { dir: path.join(root, "normal"), baseUrl: model.baseUrl, smtpPort: smtp.smtpPort };
  const workspace = path.join(root, "workspace");
  mkdirSync(workspace);
  writeFileSync(path.join(workspace, "synthetic.txt"), "original workspace fixture");
  const workspaceSnapshot = () => readdirSync(workspace).sort().map((name) =>
    [name, createHash("sha256").update(readFileSync(path.join(workspace, name))).digest("hex")]);
  const dockerLog = path.join(root, "docker-requests.jsonl");
  const dockerLogFd = openSync(dockerLog, "a");
  const docker = createServer((req, res) => {
    appendFileSync(dockerLogFd, JSON.stringify({ method: req.method, path: req.url }) + "\n");
    fsyncSync(dockerLogFd);
    res.setHeader("Api-Version", "1.43");
    const route = new URL(req.url ?? "/", "http://localhost").pathname.replace(/^\/v[\d.]+/, "");
    if (route === "/_ping") res.end("OK");
    else if (route === "/info") res.end(JSON.stringify({ ID: "SYNTHETIC-DOCKER-ENGINE" }));
    else if (route === "/volumes") res.end(JSON.stringify({ Volumes: [] }));
    else if (route === "/containers/json" || route === "/networks") res.end("[]");
    else res.writeHead(404).end();
  });
  docker.listen(0, "127.0.0.1");
  await once(docker, "listening");
  const address = docker.address();
  assert.ok(address && typeof address !== "string");
  const dockerEndpoint = "tcp://127.0.0.1:" + address.port;
  const previousDockerHost = process.env.DOCKER_HOST;
  const previousDockerContext = process.env.DOCKER_CONTEXT;
  const previousDockerTls = process.env.DOCKER_TLS_VERIFY;
  process.env.DOCKER_HOST = dockerEndpoint;
  delete process.env.DOCKER_CONTEXT;
  delete process.env.DOCKER_TLS_VERIFY;
  const dockerRequests = () => readFileSync(dockerLog, "utf8").split("\n").filter(Boolean).length;
  const replayScripts = [
    { kind: "tool_call", modelId, toolCall: { name: "workspace_read_file", arguments: request, id: "shadow-read" } },
    { kind: "text", modelId, text: "Synthetic replay complete." },
  ] as const;
  const tables = ["effects", "approvals", "managed_file_imports", "memory_notes", "routines", "personal_todos",
    "sandbox_jobs", "background_worker_bindings", "business_decisions"];
  const counts = (host: AegisHostRuntime) => Object.fromEntries(tables.map((name) => [
    name, host.govDb.prepare("SELECT count(*) AS n FROM " + name).get()?.n,
  ]));
  let host: AegisHostRuntime | undefined;
  let github: GitHubMcpBridge | undefined;
  const githubLog = path.join(root, "github", "calls.jsonl");
  const githubCalls = () => existsSync(githubLog)
    ? readFileSync(githubLog, "utf8").split("\n").filter(Boolean).length : 0;
  try {
    const cli = spawn("docker", ["--host", dockerEndpoint, "info", "--format", "{{.ID}}"], {
      stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
    });
    let probe = "";
    cli.stdout.on("data", (chunk: Buffer) => { probe += chunk.toString(); });
    assert.equal((await once(cli, "close"))[0], 0);
    assert.equal(probe.trim(), "SYNTHETIC-DOCKER-ENGINE");
    const dockerBefore = dockerRequests();
    assert.ok(dockerBefore > 0);
    const workspaceBefore = workspaceSnapshot();
    const smtpBefore = (await smtp.stats()).totalReceived;
    const mainConfig = config(fixture);
    mainConfig.workspaceReadRoot = workspace;
    mainConfig.githubMcpBridge = () => github ?? null;
    mainConfig.githubWriteMcpBridge = () => github ?? null;
    mainConfig.beforeResume = async (active) => {
      const serverId = "shadow-fixture-github";
      const artifact = path.resolve("tests/fakes/fake-github-mcp-server.ts");
      const args = [artifact, "--log-path", githubLog, "--allow-write", "true"];
      const executableSha256 = createHash("sha256").update(readFileSync(artifact)).digest("hex");
      mainConfig.vault.registerConnectorSlot({
        slotId: "slot:shadow-github", kind: "github_mcp", target: serverId, secretValue: "SYNTHETIC_SHADOW_PAT",
        githubMcpBinding: { serverId, command: process.execPath, args, executablePath: artifact,
          executableSha256, readOnlyRequired: false },
      });
      pinMcpServerBinary(active.govDb, {
        serverId, executablePath: artifact, executableSha256, command: process.execPath,
        args, readOnlyMode: false, approvedBy: principalId, now: Date.now(),
      });
      github = new GitHubMcpBridge({
        serverId, command: process.execPath, args, pinnedArtifactPath: artifact, credentialSlotId: "slot:shadow-github",
        stage: 3, govDb: active.govDb, vault: mainConfig.vault,
      });
      const connection = await github.connect();
      assert.ok(connection.ok, JSON.stringify(connection));
    };
    host = await AegisHostRuntime.start(mainConfig);
    const githubBefore = githubCalls();
    const beforeActiveReplayDocker = dockerRequests();
    const { parent, entry } = await init(host);
    const before = counts(host);
    const note = { noteId: "shadow-test-note", principalId, scopeId, domain: "synthetic", tier: "L1" as const,
      title: "Synthetic note", body: "Synthetic body", now: Date.now(),
    };
    assert.throws(() => upsertMemoryNote(host!.govDb, note), /production_authority_required/);
    assert.throws(() => upsertMemoryNote(host!.govDb, { ...note, conversation: {
      runtimeEpoch: host!.runtimeEpoch, conversationId: "99999999",
    } }), /production_authority_required/);
    const parentBefore = (await parent.entries({}, 100, undefined, context)).items;
    const bareForkMs: number[] = [];
    const orchestratedMs: number[] = [];
    for (let attempt = 0; attempt < 5; attempt++) {
      const bareStart = performance.now();
      await parent.fork(entry, { ownership: { kind: "ownerless" } }, context);
      bareForkMs.push(performance.now() - bareStart);
      let beforeDispatch = 0;
      const active = host;
      active.config.onShadowCheckpoint = (phase) => { if (phase === "after_bind") beforeDispatch = performance.now(); };
      await model.queue({ clear: true, scripts: [...replayScripts] });
      const started = performance.now();
      const result: Awaited<ReturnType<AegisHostRuntime["replayShadow"]>> = await host.replayShadow(target(String(parent.id), entry));
      orchestratedMs.push(beforeDispatch - started);
      assert.equal(result.passed, true, JSON.stringify(result));
      const shadow: Conversation | undefined = await host.harness.conversation(Number(result.conversationId) as ConversationId, context);
      assert.ok(shadow);
      const agent: Awaited<ReturnType<Conversation["agent"]>> = await shadow.agent(context);
      assert.deepEqual(agent.extensions.map((ext) => ext.name), ["aegis-shadow-replay"]);
      assert.deepEqual(agent.tools.map((tool) => tool.name), ["workspace_read_file", "workspace_list_files", "mail_list_recent"]);
      assert.equal(agent.callable.length, 0);
      assert.equal(agent.compaction?.enabled, false);
      assert.equal((await host.triggerCompaction({ conversationId: result.conversationId })).ok, false);
      assert.equal((await host.submitChatInput({ conversationId: result.conversationId, content: "denied" })).ok, false);
      assert.equal(hasProductionConversation(host.govDb, {
        runtimeEpoch: host.runtimeEpoch, conversationId: result.conversationId,
      }), false);
      assert.throws(() => upsertMemoryNote(active.govDb, { ...note, conversation: {
        runtimeEpoch: active.runtimeEpoch, conversationId: result.conversationId,
      } }), /production_authority_required/);
    }
    // G02: transport success must not count as a correct answer. Hold the
    // recorded input and output constant across a fix and its neighbour.
    const outcomes: string[] = [];
    for (const [question, answer, reference] of [
      ["main", "absent", "available"], ["adjacent", "available", "available"],
      ["main", "available", "available"], ["adjacent", "absent", "available"],
      ["unlabelled", "available", null],
    ] as const) {
      await model.queue({ clear: true, scripts: [replayScripts[0], { kind: "text", modelId, text: answer }] });
      const result: Awaited<ReturnType<AegisHostRuntime["replayShadow"]>> =
        await host.replayShadow({ ...target(String(parent.id), entry), instructions: "Check " + question });
      assert.equal(result.passed, true);
      const run: Conversation | undefined = await host.harness.conversation(Number(result.conversationId) as ConversationId, context);
      assert.ok(run);
      const messages: NonNullable<Awaited<ReturnType<Conversation["entries"]>>["items"][number]["model"]>[number][] = (await run.entries({ order: "ascending" }, 100, undefined, context)).items
        .flatMap(row => row.model ?? []);
      const parts = messages.flatMap(m => m.role === "assistant" ? m.content : []);
      assert.deepEqual(parts.flatMap(p => p.type === "toolCall" ? [[p.name, p.arguments]] : []),
        [["workspace_read_file", { path: "synthetic.txt" }]]);
      assert.deepEqual(messages.flatMap(m => m.role === "toolResult" ?
        m.content.flatMap(p => p.type === "text" ? [p.text] : []) : []), ["synthetic_fixture_available"]);
      const observed = parts.flatMap(p => p.type === "text" ? [p.text] : []).at(-1);
      assert.equal(observed, answer);
      outcomes.push(reference === null ? "UNEVALUATED" : observed === reference ? "PASS" : "FAIL");
    }
    assert.deepEqual(outcomes, ["FAIL", "PASS", "PASS", "FAIL", "UNEVALUATED"]);
    const deniedTools = ["tool_search", "worker_run_sandbox_job", "run_worker", "send_email", "github_write_file",
      "memory_save", "memory_recall", "routine_create", "todo_create", "ask_user_decision", "workspace_write_managed"];
    await model.queue({ clear: true, scripts: deniedTools.map((name, i) => ({
      kind: "tool_call" as const, modelId, toolCall: { name, arguments: {}, id: "denied-" + i },
    })) });
    assert.equal((await host.replayShadow(target(String(parent.id), entry))).passed, false);
    await model.queue({ clear: true, scripts: [
      { kind: "tool_call", modelId, toolCall: { name: "workspace_read_file", arguments: { path: "missing.txt" }, id: "missing" } },
      replayScripts[1],
    ] });
    assert.equal((await host.replayShadow(target(String(parent.id), entry))).passed, false);
    assert.equal(dockerRequests(), beforeActiveReplayDocker);
    const githubDelta = githubCalls() - githubBefore;
    assert.equal(githubDelta, 0);
    await github?.close();
    github = undefined;
    assert.deepEqual(counts(host), before);
    assert.deepEqual((await parent.entries({}, 100, undefined, context)).items, parentBefore);
    const productionBudget = Number(host.govDb.prepare("SELECT count(*) AS n FROM budget_accounts WHERE account_id NOT LIKE 'acct:pool:shadow:%'").get()?.n ?? 0);
    assert.equal(productionBudget, 0);
    const ledger = host.govDb.prepare(`SELECT charge_day,zone,count(*) n,
      sum(input_tokens+output_tokens+cache_read_tokens+cache_write_tokens) tokens
      FROM budget_reservations WHERE state!='RELEASED' GROUP BY charge_day,zone`).all();
    assert.ok(ledger.length);
    for (const day of ledger) {
      const usage = summarizeUsage(host.govDb,principalId,String(day.charge_day),String(day.zone),
        { runtimeEpoch:host.runtimeEpoch, conversationId:String(parent.id), scopeId });
      assert.equal(usage.current?.known,0);
      assert.equal(usage.today.independent,day.n);
      assert.equal(usage.today.pools.shadow,day.tokens);
      assert.equal(usage.lifetime.independent,ledger.reduce((sum,r)=>sum+Number(r.n),0));
      assert.equal(usage.lifetime.total,usage.lifetime.pools.shadow);
      assert.ok(usage.lifetime.total>0);
      console.log("Shadow attribution",usage.lifetime.independent,usage.lifetime.total);
    }
    assert.equal(host.govDb.prepare("SELECT count(*) n FROM budget_reservations WHERE root_conversation_id IS NOT NULL").get()?.n,0);
    // Simulate both older v25 attribution and pre-v25 receipts without changing replay state.
    host.govDb.exec("SAVEPOINT old_usage");
    try {
      host.govDb.exec("UPDATE budget_reservations SET root_conversation_id=conversation_id");
      const day = ledger[0]!;
      const read = () => summarizeUsage(host!.govDb,principalId,String(day.charge_day),String(day.zone));
      const saved = read();
      assert.equal(saved.lifetime.independent,ledger.reduce((sum,r)=>sum+Number(r.n),0));
      host.govDb.exec("UPDATE budget_reservations SET usage_kind=NULL,root_conversation_id=NULL,principal_id=NULL,scope_id=NULL");
      assert.deepEqual(read(),saved);
    } finally { host.govDb.exec("ROLLBACK TO old_usage; RELEASE old_usage"); }
    const governanceOnly = await parent.fork(entry, { ownership: { kind: "ownerless" } }, context);
    host.govDb.prepare(`
      INSERT INTO shadow_runs(shadow_run_id,runtime_epoch,shadow_conversation_id,parent_conversation_id,fork_entry_id,
        principal_id,scope_id,candidate_sha256,source_snapshot_ref,fixture_sha256,budget_owner_task_id,input_request_id,state)
      VALUES ('governance-only',?,?,?,?,?,?,?,'missing','missing','missing','governance-only','BOUND')
    `).run(host.runtimeEpoch, String(governanceOnly.id), String(parent.id), entry, principalId, scopeId, "a".repeat(64));
    const mismatched = await parent.fork(entry, {
      ownership: { kind: "ownerless" },
      init: async (tx, id) => { (await tx.doc(ShadowMetaDoc, id)).identity = "unmatched synthetic marker"; },
    }, context);
    host.govDb.prepare("INSERT INTO conversation_scopes(runtime_epoch,conversation_id,scope_id,principal_id,created_at) VALUES (?,?,?,?,?)")
      .run(host.runtimeEpoch, String(mismatched.id), scopeId, principalId, Date.now());
    await host.close();
    host = await AegisHostRuntime.start(config(fixture));
    assert.equal(hasProductionConversation(host.govDb, { runtimeEpoch: host.runtimeEpoch, conversationId: String(mismatched.id) }), false);
    assert.equal(hasProductionConversation(host.govDb, { runtimeEpoch: host.runtimeEpoch, conversationId: "99999999" }), false);
    assert.equal(host.govDb.prepare("SELECT state FROM shadow_runs WHERE shadow_run_id = 'governance-only'").get()?.state,
      "QUARANTINED");
    const beforeUnauthorized = (await model.stats()).totalPhysicalRequests;
    const source = recordConversationSource(host.govDb, {
      runtimeEpoch: host.runtimeEpoch, conversationId: String(parent.id), principalId, sourceType: "workspace_read",
      sourceId: "workspace:synthetic.txt", versionRef: "synthetic-v1", title: "synthetic.txt", contentDigest: "b".repeat(64),
      now: Date.now(),
    });
    const grant = grantSourceRead(host.govDb, {
      principalId, scopeId, sourceType: "workspace", resourceId: "workspace", operations: ["read"], now: Date.now(),
    });
    grantModelDisclosure(host.govDb, {
      principalId, scopeId, sourceType: source.source_type, sourceId: source.source_id, provider: "fake-local",
      modelId, baseUrl: model.baseUrl, slotName: "router", now: Date.now(),
    });
    host.config.onShadowCheckpoint = (phase) => {
      if (phase === "after_bind") revokeSourceReadGrant(host!.govDb, { grantId: grant.grant_id, reason: "synthetic revocation", now: Date.now() });
    };
    await assert.rejects(host.replayShadow(target(String(parent.id), entry)), /shadow_dispatch_denied/);
    assert.equal((await model.stats()).totalPhysicalRequests, beforeUnauthorized);
    grantSourceRead(host.govDb, {
      principalId, scopeId, sourceType: "workspace", resourceId: "workspace", operations: ["read"], now: Date.now(),
    });
    host.config.onShadowCheckpoint = (phase) => {
      if (phase === "after_bind") host!.govDb.prepare("UPDATE scopes SET scope_epoch = scope_epoch + 1 WHERE scope_id = ?").run(scopeId);
    };
    await assert.rejects(host.replayShadow(target(String(parent.id), entry)), /shadow_dispatch_denied/);
    assert.equal((await model.stats()).totalPhysicalRequests, beforeUnauthorized);
    const older = host.runtimeEpoch;
    await host.rotateEpochAfterMismatch("synthetic test rotation");
    assert.equal(hasProductionConversation(host.govDb, { runtimeEpoch: older, conversationId: String(parent.id) }), false);
    assert.throws(() => upsertMemoryNote(host!.govDb, { ...note, conversation: {
      runtimeEpoch: older, conversationId: String(parent.id),
    } }), /production_authority_required/);
    await assert.rejects(host.replayShadow(target(String(parent.id), entry)), /shadow_forbidden/);
    await host.close();
    host = undefined;

    const nestedDiagnostics = await checkNestedCalls(fixture, model);

    const kills: Record<string, number> = {};
    for (const phase of ["after_fork", "after_bind", "before_receipt"] as const) {
      const interruption = { ...fixture, dir: path.join(root, phase), phase };
      const argsFile = path.join(root, phase + ".json");
      writeFileSync(argsFile, JSON.stringify(interruption));
      await model.queue({ clear: true, scripts: [...replayScripts] });
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--crash-child", argsFile], { stdio: "inherit" });
      const exit = once(child, "exit");
      const barrier = path.join(interruption.dir, "barrier");
      try {
        // The deadline covers host startup and replay setup before the exact kill point.
        const deadline = performance.now() + 45_000;
        while (!existsSync(barrier)) {
          assert.ok(performance.now() < deadline && child.exitCode === null, "missing crash barrier " + phase);
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.ok(child.pid);
        const kill = killProcessForce(child.pid);
        assert.equal(kill.status, 0, kill.stderr.toString());
        kills[phase] = kill.status;
        await exit;
      } finally { if (child.exitCode === null && child.signalCode === null) child.kill(); }
      const requests = (await model.stats()).totalPhysicalRequests;
      host = await AegisHostRuntime.start(config({ ...interruption, phase: undefined }));
      const runId = readFileSync(barrier, "utf8");
      assert.equal(host.govDb.prepare("SELECT state FROM shadow_runs WHERE shadow_run_id = ?").get(runId)?.state, "QUARANTINED");
      assert.ok(Object.values(counts(host)).every((count) => count === 0));
      assert.equal((await model.stats()).totalPhysicalRequests, requests);
      await host.close();
      host = undefined;
    }
    const smtpDelta = (await smtp.stats()).totalReceived - smtpBefore;
    assert.equal(smtpDelta, 0);
    const inventoryPaths = new Set(["/containers/json", "/volumes", "/networks"]);
    const dockerDelta = readFileSync(dockerLog, "utf8").trim().split("\n").slice(dockerBefore).filter((line) => {
      const request = JSON.parse(line) as { method: string; path: string };
      const url = new URL(request.path, "http://localhost");
      const route = url.pathname.replace(/^\/v[\d.]+/, "");
      if (route === "/_ping" || route === "/info") return !["GET", "HEAD"].includes(request.method);
      return request.method !== "GET" || !inventoryPaths.has(route) ||
        !url.searchParams.get("filters")?.includes("io.aegispi.stage3.installation=");
    }).length;
    assert.equal(dockerDelta, 0);
    assert.deepEqual(workspaceSnapshot(), workspaceBefore);
    console.log(JSON.stringify({
      status: "PASS", node: process.version, sqlite: process.versions.sqlite, kills, nestedDiagnostics,
      productionDelta: { ...Object.fromEntries(tables.map((name) => [name, 0])), parent: 0, smtp: smtpDelta, github: githubDelta, docker: dockerDelta, workspace: 0, budget: 0 },
      modelPhysicalRequests: (await model.stats()).totalPhysicalRequests, bareForkMs, orchestratedMs, outcomes,
    }));
  } finally {
    await github?.close();
    await host?.close();
    await Promise.all([model.stop(), smtp.stop()]);
    await new Promise<void>((resolve) => docker.close(() => resolve()));
    closeSync(dockerLogFd);
    for (const [key, value] of [["DOCKER_HOST", previousDockerHost], ["DOCKER_CONTEXT", previousDockerContext],
      ["DOCKER_TLS_VERIFY", previousDockerTls]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  removeTestScratch(root, "aegis-shadow-");
}
