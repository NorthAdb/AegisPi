import { projectAtSeam } from "../../evals/v5-m3/seam.ts";
import { compareRecovery, oldInstallation, transfer } from "../../evals/v5-m1/cross.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  defineExtension,
  Harness,
  hook,
  ToolTask,
  type ConversationId,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { createHostModelsEgress, resolveOperatorModel } from "../../src/runtime/models.ts";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";
import { createAegisPolicyExtension } from "../../src/runtime/extensions/aegis-policy.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import {
  chargeBoundExpiredReservations,
  correctChargedBoundReservation,
} from "../../src/governance/budget.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import {
  checkConversationModelDisclosure,
  grantModelDisclosure,
  grantSourceRead,
  recordConversationSource,
  revokeModelDisclosureGrant,
  revokeSourceReadGrant,
  workspaceModelSourceId,
} from "../../src/governance/policy.ts";
import {
  readRequestAuthority,
  readToolRoundAuthority,
  TOOL_ROUND_AUTHORITY_ENTITY_TYPE,
  TOOL_ROUND_EVENT_KEY,
  toolRoundEntityId,
} from "../../src/governance/request-authority.ts";
import { listToolMemoryDrafts } from "../../src/capabilities/memory/tool-save.ts";
import { startWebServer } from "../../src/web/server.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ScriptedResponse = {
  status?: number;
  firstText?: string;
  holdUntil?: () => Promise<void>;
  onFirstChunkSent?: () => void;
  lateText?: string;
  omitUsage?: boolean;
  toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
};

async function startScriptedServer() {
  const queue: ScriptedResponse[] = [];
  const received: Array<{ index: number; body: string }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const index = received.length + 1;
      received.push({ index, body });
      const script = queue.shift() ?? { firstText: `DEFAULT_${index}` };
      if (script.status && script.status !== 200) {
        res.writeHead(script.status, { "content-type": "application/json", "connection": "close" });
        res.end(JSON.stringify({ error: { message: `HTTP_${script.status}` } }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "connection": "close" });
      if (script.firstText) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { content: script.firstText }, finish_reason: null }] })}\n\n`);
      }
      script.onFirstChunkSent?.();
      if (script.holdUntil) {
        await script.holdUntil();
      }
      if (res.destroyed) return;
      if (script.lateText) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { content: script.lateText }, finish_reason: null }] })}\n\n`);
      }
      if (script.toolCalls?.length) {
        for (let i = 0; i < script.toolCalls.length; i++) {
          const tc = script.toolCalls[i]!;
          res.write(`data: ${JSON.stringify({
            id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1",
            choices: [{ index: 0, delta: { tool_calls: [{ index: i, id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } }] }, finish_reason: null }],
          })}\n\n`);
        }
      }
      const finishReason = script.toolCalls?.length ? "tool_calls" : "stop";
      const finalChunk: Record<string, unknown> = {
        id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1",
        choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
      };
      if (!script.omitUsage) {
        finalChunk.usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
      }
      res.write(`data: ${JSON.stringify(finalChunk)}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    enqueue: (...items: ScriptedResponse[]) => queue.push(...items),
    clear: () => { queue.length = 0; },
    received,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

class SeamVault extends HostCredentialVault {
  onMarkerScan?: () => void;
  override registeredSlotMarkersForAudit() {
    this.onMarkerScan?.();
    return super.registeredSlotMarkersForAudit();
  }
}

function makeVault(baseUrl: string, onMarkerScan?: () => void): SeamVault {
  const vault = new SeamVault();
  vault.onMarkerScan = onMarkerScan;
  vault.registerSlot({
    slotId: "cred-router", provider: "fake-local", allowedModelIds: ["m1"], allowedBaseUrls: [baseUrl], priceVersion: "v1",
  }, "fake-local-secret-123456");
  return vault;
}

function slotConfig(baseUrl: string) {
  return [{
    slotName: "router" as const, provider: "fake-local", modelId: "m1", baseUrl, credentialSlotId: "cred-router",
    contextWindow: 32000, maxTokens: 512, outboundAuthorized: true,
    priceSchedule: { provider: "fake-local", modelId: "m1", priceVersion: "v1", inputPerMTokMu: 1000, outputPerMTokMu: 2000, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 40 },
  }];
}

function seedWorkspaceSource(host: AegisHostRuntime, convId: string, wsDir: string, baseUrl: string) {
  const content = "DOC1_SECRET_CONTENT";
  const digest = sha256Hex(content);
  const sourceId = workspaceModelSourceId("workspace:doc1.md", digest, wsDir);
  const readGrant = grantSourceRead(host.govDb, {
    principalId: "owner", scopeId: "scope:default", sourceType: "workspace", resourceId: "workspace",
    operations: ["read"], constraints: { allowedRelPaths: ["doc1.md"], operatorWorkspaceRoot: wsDir }, now: Date.now(),
  });
  recordConversationSource(host.govDb, {
    runtimeEpoch: host.runtimeEpoch, conversationId: convId, principalId: "owner", sourceType: "workspace_read",
    sourceId: "workspace:doc1.md", versionRef: digest, title: "doc1.md", contentDigest: digest,
    metadata: { operatorWorkspaceRoot: wsDir }, now: Date.now(),
  });
  const discGrant = grantModelDisclosure(host.govDb, {
    principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
    sourceId, provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: Date.now(),
  });
  return { digest, sourceId, readGrant, discGrant };
}

async function waitIdle(host: AegisHostRuntime, convId: number, timeoutMs = 20_000) {
  const conv = (await host.harness.conversation(convId as ConversationId, BACKGROUND_CONTEXT))!;
  await conv.waitForIdle({ ...BACKGROUND_CONTEXT, abortSignal: AbortSignal.timeout(timeoutMs) });
}

// ---------------- Child process entrypoints for genuine multi-process crash recovery ----------------
async function runChild(mode: string, caseDir: string, baseUrl: string) {
  const dataDir = path.join(caseDir, "data");
  const wsDir = path.join(caseDir, "ws");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(wsDir, { recursive: true });
  if (!existsSync(path.join(wsDir, "doc1.md"))) {
    writeFileSync(path.join(wsDir, "doc1.md"), "DOC1_SECRET_CONTENT", "utf8");
  }

  if (mode === "cut-tool" || mode === "cut-round" || mode === "cut-retry" || mode === "cut-tamper-round") {
    let beforeToolSeen = false;
    let savedStatePath = path.join(caseDir, "cut.json");
    let convIdStr = "";
    let meta: Record<string, unknown> = {};
    const vault = makeVault(baseUrl, () => {
      // Fires inside memory_save.execute() strictly AFTER Pi committed ToolTask intent (phase="execute")
      // and strictly BEFORE requestToolMemorySave writes to govDb!
      if (mode === "cut-tool" && beforeToolSeen) {
        writeFileSync(savedStatePath, JSON.stringify({ ...meta, phase: "after_commit_intent_before_write" }));
        process.exit(86);
      }
    });

    const host = await AegisHostRuntime.start({
      dataDir,
      egressPolicy: { stage: 3 },
      vault,
      workspaceReadRoot: wsDir,
      workspaceReadPaths: ["doc1.md"],
      modelSlots: slotConfig(baseUrl),
      durableRetryEnabled: mode === "cut-retry",
      durableMaxRetries: mode === "cut-retry" ? 1 : 0,
      durableBaseDelayMs: 500,
      smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "agent@example.test", tlsMode: "none" },
      durableExtensions: [
        defineExtension({
          name: "crash-seam-observer",
          hooks: [
            hook(ToolTask, {
              beforeTool: (call) => {
                if (call.name === "memory_save") beforeToolSeen = true;
                return undefined;
              },
            }),
          ],
        }),
      ],
    });
    const conv = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
    convIdStr = String(conv.id);
    const { digest, sourceId, readGrant, discGrant } = seedWorkspaceSource(host, convIdStr, wsDir, baseUrl);
    if (path.basename(caseDir)==="project") projectAtSeam(host,convIdStr,baseUrl);
    meta = {
      conversationId: convIdStr,
      runtimeEpoch: host.runtimeEpoch,
      digest,
      sourceId,
      readGrantId: readGrant.grant_id,
      discGrantId: discGrant.grant_id,
    };

    if (mode === "cut-round" || mode === "cut-tamper-round") {
      host.onConversationChange((ev) => {
        if (ev.detail?.reason === "tier1_confirmation_required") {
          const drafts = listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() });
          writeFileSync(savedStatePath, JSON.stringify({ ...meta, draftsBeforeCrash: drafts.length, phase: "after_tool_write_before_round2" }));
          process.exit(86);
        }
      });
    }
    if (mode === "cut-retry") {
      host.onConversationChange((ev) => {
        if (ev.kind === "pi_view" && ev.detail?.streaming === false) {
          writeFileSync(savedStatePath, JSON.stringify({ ...meta, phase: "after_503_before_retry_attempt2" }));
          process.exit(86);
        }
      });
    }

    await host.submitChatCommand({
      principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: convIdStr,
      chatKey: `crash-${mode}`, content: "Save recovery fixture",
    });
    // Wait until seam exits the process (max 15s)
    await pause(15_000);
    await host.close();
    process.exit(2);
  }

  if (mode === "cut-legacy-c6") {
    // Construct a genuine pre-v4.1.1 (v4.1.0-equivalent) in-flight ToolTask:
    // First bootstrap a valid paired dataDir via AegisHostRuntime, close it, then reopen with
    // public Harness.open WITHOUT requestGuard.extension (so NO aegis.req.v1 memo) and WITHOUT
    // resolveConversationAuth (so NO internal_request_authority rows), while conversation_sources
    // HAS a controlled workspace_read source and valid grants!
    const initHost = await AegisHostRuntime.start({
      dataDir,
      egressPolicy: { stage: 3 },
      vault: makeVault(baseUrl),
      workspaceReadRoot: wsDir,
      workspaceReadPaths: ["doc1.md"],
      modelSlots: slotConfig(baseUrl),
      smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "agent@example.test", tlsMode: "none" },
    });
    const runtimeEpoch = initHost.runtimeEpoch;
    const initConv = await initHost.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
    const convIdStr = String(initConv.id);
    const digest = sha256Hex("DOC1_SECRET_CONTENT");
    const sourceId = workspaceModelSourceId("workspace:doc1.md", digest, wsDir);
    const readGrant = grantSourceRead(initHost.govDb, {
      principalId: "owner", scopeId: "scope:default", sourceType: "workspace", resourceId: "workspace",
      operations: ["read"], constraints: { allowedRelPaths: ["doc1.md"], operatorWorkspaceRoot: wsDir }, now: Date.now(),
    });
    const discGrant = grantModelDisclosure(initHost.govDb, {
      principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
      sourceId, provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: Date.now(),
    });
    await initHost.close();

    const govPath = path.join(dataDir, "aegis-gov.sqlite");
    const tracePath = path.join(dataDir, "pi-durable.sqlite");
    const { db: govDb } = openGovernanceDb(govPath);
    const meta = {
      conversationId: convIdStr,
      runtimeEpoch,
      digest,
      sourceId,
      readGrantId: readGrant.grant_id,
      discGrantId: discGrant.grant_id,
    };

    let beforeToolSeen = false;
    const vault = makeVault(baseUrl, () => {
      if (beforeToolSeen) {
        // Record the pre-v4.1.1 controlled workspace source right before crash so the restarted
        // v4.1.1 host sees a genuine pre-v4.1.1 protected conversation with 0 authority bindings & 0 memo!
        recordConversationSource(govDb, {
          runtimeEpoch, conversationId: convIdStr, principalId: "owner", sourceType: "workspace_read",
          sourceId: "workspace:doc1.md", versionRef: digest, title: "doc1.md", contentDigest: digest,
          metadata: { operatorWorkspaceRoot: wsDir }, now: Date.now(),
        });
        writeFileSync(path.join(caseDir, "cut.json"), JSON.stringify({ ...meta, phase: "legacy_after_commit_intent" }));
        process.exit(86);
      }
    });
    const telemetry = new HostPhaseTelemetry();
    const modelsCtrl = createHostModelsEgress({
      govDb,
      getRuntimeEpoch: () => runtimeEpoch,
      vault,
      telemetry,
      egressPolicy: { stage: 2 },
      slots: slotConfig(baseUrl),
      resolveBudgetOwner: () => ({ conversationId: convIdStr, ownerTaskId: `host-task:${runtimeEpoch}:conv:${convIdStr}`, purpose: "router" }),
      // Omit resolveConversationAuth so v4.1.0-style request emits NO internal_request_authority binding!
    });
    const policyExt = createAegisPolicyExtension({
      govDb,
      getRuntimeEpoch: () => runtimeEpoch,
      vault,
      egressPolicy: { stage: 3 },
      workspaceReadRoot: wsDir,
      workspaceReadPaths: ["doc1.md"],
      resolveScopeId: () => "scope:default",
      resolveConversationAuth: () => ({ principalId: "owner", scopeId: "scope:default" }),
      smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "agent@example.test", tlsMode: "none" },
    });
    const seamExt = defineExtension({
      name: "legacy-seam",
      hooks: [
        hook(ToolTask, {
          beforeTool: (call) => {
            if (call.name === "memory_save") beforeToolSeen = true;
            return undefined;
          },
        }),
      ],
    });
    const registry = createRegistry();
    registry.install(policyExt);
    registry.install(seamExt);
    const storage = await openNodeSqliteStorage(tracePath);
    const harness = await Harness.open(
      storage,
      {
        models: modelsCtrl.models,
        registry,
        telemetry,
        settings: {
          stream: { maxRetries: 0 },
          retry: { enabled: false, maxRetries: 0, baseDelayMs: 15 },
        },
      },
      BACKGROUND_CONTEXT,
    );
    const conv = (await harness.conversation(Number(convIdStr) as ConversationId, BACKGROUND_CONTEXT))!;
    await conv.submit({ type: "input", content: "Legacy C6 save", requestId: "legacy-c6-1" }, BACKGROUND_CONTEXT);
    await pause(15_000);
    await harness.close(BACKGROUND_CONTEXT);
    govDb.close();
    process.exit(2);
  }

  if (mode.startsWith("resume-")) {
    const scenario = mode.slice("resume-".length); // c1, c2, c3, c4, c5, c6, retry, c1-second, tamper-round
    const cut = JSON.parse(readFileSync(path.join(caseDir, "cut.json"), "utf8")) as {
      conversationId: string; runtimeEpoch: string; digest: string; sourceId: string; readGrantId: string; discGrantId: string;
    };
    let beforeToolCount = 0;
    let afterToolResults: Array<{ name: string; isError: boolean; text: string }> = [];
    let executeMarkerScans = 0;
    const vault = makeVault(baseUrl, () => { executeMarkerScans++; });

    const host = await AegisHostRuntime.start({
      dataDir,
      egressPolicy: { stage: 3 },
      vault,
      workspaceReadRoot: wsDir,
      workspaceReadPaths: ["doc1.md"],
      modelSlots: slotConfig(baseUrl),
      durableRetryEnabled: scenario.startsWith("retry"),
      durableMaxRetries: scenario.startsWith("retry") ? 1 : 0,
      durableBaseDelayMs: 20,
      smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "agent@example.test", tlsMode: "none" },
      durableExtensions: [
        defineExtension({
          name: "resume-observer",
          hooks: [
            hook(ToolTask, {
              beforeTool: (call) => {
                if (call.name === "memory_save") beforeToolCount++;
                return undefined;
              },
              afterTool: (call, result) => {
                if (call.name === "memory_save") {
                  const text = (result.output ?? []).map((b) => (b.type === "text" ? b.text : "")).join("");
                  afterToolResults.push({ name: call.name, isError: Boolean(result.isError), text });
                }
                return result;
              },
            }),
          ],
        }),
      ],
      beforeResume: (h) => {
        const now = Date.now();
        if (scenario === "project") projectAtSeam(h,cut.conversationId,baseUrl,true)();
        if (scenario === "retry-legacy") {
          // Preserve the Pi retry checkpoint but remove all host v4.1.1 proofs.
          h.govDb.prepare("DELETE FROM audit_events WHERE entity_type = 'internal_request_authority'").run();
        }
        if (scenario === "c2" || scenario === "c5" || scenario.startsWith("retry")) {
          revokeModelDisclosureGrant(h.govDb, { grantId: cut.discGrantId, reason: `resume_${scenario}_revoke`, now });
          grantModelDisclosure(h.govDb, {
            principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
            sourceId: cut.sourceId, provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: now + 1,
          });
        } else if (scenario === "c3") {
          revokeModelDisclosureGrant(h.govDb, { grantId: cut.discGrantId, reason: "resume_c3_revoke", now });
        } else if (scenario === "c4") {
          revokeSourceReadGrant(h.govDb, { grantId: cut.readGrantId, reason: "resume_c4_revoke", now });
        } else if (scenario === "tamper-round") {
          // Corrupt assistantEntryId in any existing ToolRoundAuthorityRecord (or pre-insert wrong record for this gen task!)
          const rows = h.govDb.prepare(
            "SELECT json_extract(binding_json, '$.piTaskId') AS tid FROM budget_reservations WHERE runtime_epoch = ? AND conversation_id = ?",
          ).all(h.runtimeEpoch, cut.conversationId) as Array<{ tid: number }>;
          for (const r of rows) {
            const entId = toolRoundEntityId(h.runtimeEpoch, cut.conversationId, String(r.tid));
            h.govDb.prepare(
              `INSERT OR REPLACE INTO audit_events(entity_type, entity_id, event_key, event_type, occurred_at, details_json)
               VALUES (?, ?, ?, 'internal_tool_round_completed', ?, ?)`,
            ).run(
              TOOL_ROUND_AUTHORITY_ENTITY_TYPE,
              entId,
              TOOL_ROUND_EVENT_KEY,
              now,
              JSON.stringify({
                v: 1, runtimeEpoch: h.runtimeEpoch, conversationId: cut.conversationId,
                generationTaskId: String(r.tid), assistantEntryId: 999999, requestId: "mreq_tampered", toolTaskIds: ["1"],
              }),
            );
          }
        }
      },
    });
    try {
      await waitIdle(host, Number(cut.conversationId), 20_000);
      await pause(120);
      const drafts = listToolMemoryDrafts(host.govDb, {
        principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now(),
      });
      const currentDiscOk = checkConversationModelDisclosure(host.govDb, {
        runtimeEpoch: host.runtimeEpoch, conversationId: cut.conversationId, principalId: "owner", scopeId: "scope:default",
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: Date.now(),
      }).ok;
      const denials = host.govDb.prepare(
        "SELECT json_extract(details_json, '$.code') AS code FROM audit_events WHERE entity_type = 'budget_denial' AND json_extract(details_json, '$.conversationId') = ?",
      ).all(cut.conversationId) as Array<{ code: string }>;
      const reservations = host.govDb.prepare(
        "SELECT request_id, state, json_extract(binding_json, '$.piTaskId') AS piTaskId FROM budget_reservations WHERE runtime_epoch = ? AND conversation_id = ? ORDER BY reserved_at ASC",
      ).all(host.runtimeEpoch, cut.conversationId) as Array<{ request_id: string; state: string; piTaskId: number }>;
      const roundRec = reservations[0]
        ? readToolRoundAuthority(host.govDb, host.runtimeEpoch, cut.conversationId, String(reservations[0].piTaskId))
        : null;
      const req2Auth = reservations[1] ? readRequestAuthority(host.govDb, reservations[1].request_id) : null;
      const messages = await host.readConversationMessages(cut.conversationId);

      writeFileSync(
        path.join(caseDir, `resume-${scenario}.json`),
        JSON.stringify({
          scenario,
          health: host.health,
          draftCount: drafts.length,
          beforeToolCount,
          afterToolResults,
          executeMarkerScans,
          currentDiscOk,
          denialCodes: denials.map((d) => d.code),
          reservationCount: reservations.length,
          roundRecPresent: Boolean(roundRec),
          req2InheritedReq1: Boolean(req2Auth && reservations[0] && req2Auth.inheritedRequestIds.includes(reservations[0].request_id)),
          messagesCount: messages.length,
        }, null, 2),
      );
    } finally {
      await host.close();
    }
    return;
  }
}

const old = process.argv[2] === "--from-v25" ? oldInstallation(process.argv[3]!) : undefined;
async function spawnChild(mode: string, caseDir: string, baseUrl: string): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  if (old && mode.startsWith("resume-") && mode !== "resume-c1-second") await transfer(old, caseDir);
  const entry = old && mode.startsWith("cut-") ? old.child : fileURLToPath(import.meta.url);
  const child = spawn(process.execPath, [entry, "--child", mode, caseDir, baseUrl], {
    stdio: "inherit",
    windowsHide: true,
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
  try {
    const [code, signal] = await once(child, "exit");
    if (old && mode.startsWith("resume-") && code === 0) compareRecovery(caseDir, mode);
    return { code: code as number | null, signal: signal as NodeJS.Signals | null };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- Controller ----------------
async function runController() {
  const workDir = mkdtempSync(path.join(tmpdir(), "aegis-v411-b3-"));
  const srv = await startScriptedServer();
  try {
    // ---- C1..C4: Real multi-process crash after Pi commits tool intent, BEFORE memory_save writes ----
    for (const [scenario, expectedDrafts, expectedReqsAfterResume] of [
      ["c1", 1, 1],
      ["c2", 0, 0],
      ["c3", 0, 0],
      ["c4", 0, 0],
      ["project", 0, 0],
    ] as const) {
      if (old && scenario === "project") continue; // No v26 choice in a v25 cut.
      const caseDir = path.join(workDir, scenario);
      mkdirSync(caseDir, { recursive: true });
      srv.clear();
      const beforeCut = srv.received.length;
      srv.enqueue(
        { firstText: `Round 1 ${scenario}`, toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: `RECOVERY_${scenario.toUpperCase()}`, body: "Recovered body", tier: "L1" } }] },
        { firstText: `Round 2 ${scenario}` },
      );
      const cutExit = await spawnChild("cut-tool", caseDir, srv.baseUrl);
      assert.equal(cutExit.code, 86, `${scenario} child 1 must exit cleanly at seam (86)`);
      assert.equal(srv.received.length - beforeCut, 1, `${scenario} must send exactly 1 physical request before crash`);

      const beforeResume = srv.received.length;
      const resumeExit = await spawnChild(`resume-${scenario}`, caseDir, srv.baseUrl);
      assert.equal(resumeExit.code, 0, `${scenario} resume process must exit 0`);
      const res = JSON.parse(readFileSync(path.join(caseDir, `resume-${scenario}.json`), "utf8"));
      assert.equal(res.beforeToolCount, 0, `${scenario} MUST prove direct execute re-entry skipping beforeTool`);
      assert.equal(res.afterToolResults.length, 1, `${scenario} must observe tool execute result after direct re-entry`);
      assert.equal(res.draftCount, expectedDrafts, `${scenario} draft count mismatch`);
      assert.equal(srv.received.length - beforeResume, expectedReqsAfterResume, `${scenario} post-restart physical request count mismatch`);
      if (scenario === "c1") {
        assert.equal(res.roundRecPresent, true);
        assert.equal(res.req2InheritedReq1, true, "C1 round 2 must inherit round 1 requestId");
        // Duplicate wake / second restart after C1 already finished MUST NOT duplicate draft or send!
        const beforeSecond = srv.received.length;
        const secondExit = await spawnChild("resume-c1-second", caseDir, srv.baseUrl);
        assert.equal(secondExit.code, 0);
        const res2 = JSON.parse(readFileSync(path.join(caseDir, "resume-c1-second.json"), "utf8"));
        assert.equal(res2.draftCount, 1, "Duplicate wake must keep draft count at 1");
        assert.equal(srv.received.length - beforeSecond, 0, "Duplicate wake must send 0 new requests");
      } else {
        assert.equal(res.afterToolResults[0].isError, true);
        assert.equal(res.afterToolResults[0].text, "disclosure_denied");
        if (scenario === "c2" || scenario === "project") {
          assert.equal(res.currentDiscOk, true, "C2 current disclosure check IS allowed after re-grant, yet old task MUST stay blocked!");
        }
      }
      console.log(`PASS ${scenario.toUpperCase()}`, { drafts: res.draftCount, newReqs: srv.received.length - beforeResume, beforeToolCount: res.beforeToolCount });
    }

    // ---- C5: Tool already wrote 1 draft, crash at round end, revoke + re-grant before resume -> 0 new drafts, 0 new reqs, 1 preserved ----
    {
      const caseDir = path.join(workDir, "c5");
      mkdirSync(caseDir, { recursive: true });
      srv.clear();
      const beforeCut = srv.received.length;
      srv.enqueue(
        { firstText: "Round 1 C5", toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "RECOVERY_C5", body: "Committed before crash", tier: "L1" } }] },
        { firstText: "SHOULD_NEVER_SEND_C5_ROUND_2" },
      );
      const cutExit = await spawnChild("cut-round", caseDir, srv.baseUrl);
      assert.equal(cutExit.code, 86, "C5 child 1 must exit at round-end seam");
      assert.equal(srv.received.length - beforeCut, 1);

      const beforeResume = srv.received.length;
      const resumeExit = await spawnChild("resume-c5", caseDir, srv.baseUrl);
      assert.equal(resumeExit.code, 0);
      const res = JSON.parse(readFileSync(path.join(caseDir, "resume-c5.json"), "utf8"));
      assert.equal(res.draftCount, 1, "C5 must preserve the 1 already-committed draft and create 0 new drafts");
      assert.equal(srv.received.length - beforeResume, 0, "C5 must send 0 new model requests after revoke+regrant");
      assert.equal(res.currentDiscOk, true);
      console.log("PASS C5", { drafts: res.draftCount, newReqs: srv.received.length - beforeResume });
    }

    // ---- C6: Genuine legacy pre-v4.1.1 in-flight ToolTask (0 internal_request_authority, 0 memo, controlled source) -> 0 drafts, 0 reqs, explicit stop ----
    {
      const caseDir = path.join(workDir, "c6");
      mkdirSync(caseDir, { recursive: true });
      srv.clear();
      const beforeCut = srv.received.length;
      srv.enqueue(
        { firstText: "Legacy Round 1 C6", toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "LEGACY_C6_FORBIDDEN", body: "Should never write", tier: "L1" } }] },
        { firstText: "SHOULD_NEVER_SEND_C6_ROUND_2" },
      );
      const cutExit = await spawnChild("cut-legacy-c6", caseDir, srv.baseUrl);
      assert.equal(cutExit.code, 86, "C6 legacy child must exit after Pi commitIntent");
      assert.equal(srv.received.length - beforeCut, 1);

      const beforeResume = srv.received.length;
      const resumeExit = await spawnChild("resume-c6", caseDir, srv.baseUrl);
      assert.equal(resumeExit.code, 0);
      const res = JSON.parse(readFileSync(path.join(caseDir, "resume-c6.json"), "utf8"));
      assert.equal(res.beforeToolCount, 0, "C6 must prove direct execute re-entry without beforeTool");
      assert.equal(res.draftCount, 0, "C6 legacy task without proof must create 0 drafts");
      assert.equal(srv.received.length - beforeResume, 0, "C6 legacy task must send 0 new model requests");
      assert.equal(res.afterToolResults[0]?.text, "disclosure_denied");
      assert.ok(res.denialCodes.includes("disclosure_denied"), "C6 must record explicit disclosure_denied stop reason");
      console.log("PASS C6", { drafts: res.draftCount, newReqs: srv.received.length - beforeResume, denials: res.denialCodes });
    }

    // ---- Extra A11: Crash BEFORE retry attempt 2 + revoke & re-grant -> 0 new requests! ----
    for (const scenario of ["retry", "retry-legacy"]) {
      const caseDir = path.join(workDir, scenario + "-crash");
      mkdirSync(caseDir, { recursive: true });
      srv.clear();
      const beforeCut = srv.received.length;
      srv.enqueue({ status: 503 }, { firstText: "SHOULD_NEVER_RETRY_AFTER_CRASH_REVOKE" });
      const cutExit = await spawnChild("cut-retry", caseDir, srv.baseUrl);
      assert.equal(cutExit.code, 86);
      assert.equal(srv.received.length - beforeCut, 1);

      const beforeResume = srv.received.length;
      const resumeExit = await spawnChild("resume-" + scenario, caseDir, srv.baseUrl);
      assert.equal(resumeExit.code, 0);
      assert.equal(srv.received.length - beforeResume, 0, "crash before retry + revoke+regrant must send 0 new requests");
      const evidence = JSON.parse(readFileSync(path.join(caseDir, "resume-" + scenario + ".json"), "utf8"));
      assert.ok(evidence.currentDiscOk && evidence.denialCodes.includes("disclosure_denied"));
      console.log("PASS A11-RETRY-CRASH", scenario);
    }

    // ---- Extra A11: Corrupted ToolRoundAuthorityRecord conflict on restart -> 0 new requests! ----
    {
      const caseDir = path.join(workDir, "tamper-round");
      mkdirSync(caseDir, { recursive: true });
      srv.clear();
      srv.enqueue(
        { firstText: "Round 1 tamper", toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "TAMPER_DRAFT", body: "Body", tier: "L1" } }] },
        { firstText: "SHOULD_NOT_SEND_ON_CONFLICT" },
      );
      const cutExit = await spawnChild("cut-tamper-round", caseDir, srv.baseUrl);
      assert.equal(cutExit.code, 86);
      const beforeResume = srv.received.length;
      const resumeExit = await spawnChild("resume-tamper-round", caseDir, srv.baseUrl);
      assert.equal(resumeExit.code, 0);
      assert.equal(srv.received.length - beforeResume, 0, "corrupted ToolRoundAuthorityRecord conflict must block round 2");
      console.log("PASS A11-ROUND-CONFLICT");
    }

    // ---- A12 & A13: Budget RELEASED/HELD/CHARGED_BOUND/late trusted usage + Visibility Leak Audit + Standard/Strict check ----
    {
      // Standard vs Strict contract check
      assert.ok(resolveOperatorModel("deepseek", "deepseek-flash", "https://api.deepseek.com", "strict"));
      assert.ok(resolveOperatorModel("custom-openai", "local-m1", srv.baseUrl, "standard", { apiMode: "custom-openai", allowLoopback: true }));
      assert.equal(resolveOperatorModel("custom-openai", "local-m1", srv.baseUrl, "strict", { apiMode: "custom-openai", allowLoopback: true }), null);

      const dir = path.join(workDir, "a12-a13");
      const dataDir = path.join(dir, "data");
      const wsDir = path.join(dir, "ws");
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(wsDir, { recursive: true });
      writeFileSync(path.join(wsDir, "doc1.md"), "DOC1_SECRET_CONTENT", "utf8");

      const host = await AegisHostRuntime.start({
        dataDir,
        egressPolicy: { stage: 3 },
        vault: makeVault(srv.baseUrl),
        workspaceReadRoot: wsDir,
        workspaceReadPaths: ["doc1.md"],
        modelSlots: slotConfig(srv.baseUrl),
        settleTimeoutMs: 500,
        smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "agent@example.test", tlsMode: "none" },
      });
      const token = "a13-visibility-audit-token-001";
      const web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: token });
      try {
        const conv = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
        const convId = String(conv.id);
        const { discGrant, readGrant } = seedWorkspaceSource(host, convId, wsDir, srv.baseUrl);

        // 1. Dispatched stream without usage + mid-stream revocation -> HELD -> CHARGED_BOUND -> late trusted usage!
        let firstSent!: () => void;
        const waitFirst = new Promise<void>((r) => { firstSent = r; });
        let release!: () => void;
        const hold = new Promise<void>((r) => { release = r; });
        srv.clear();
        srv.enqueue({ firstText: "FIRST_CHUNK", onFirstChunkSent: firstSent, holdUntil: () => hold, lateText: "FORBIDDEN_LATE", omitUsage: true });
        await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: convId, chatKey: "a12-1", content: "Run A12" });
        await waitFirst;
        await pause(40);
        revokeModelDisclosureGrant(host.govDb, { grantId: discGrant.grant_id, reason: "a12_mid_revoke", now: Date.now() });
        release();
        await waitIdle(host, conv.id);

        const resRow = host.govDb.prepare(
          "SELECT request_id, state, upper_mu, binding_json FROM budget_reservations WHERE runtime_epoch = ? AND conversation_id = ?",
        ).get(host.runtimeEpoch, convId) as { request_id: string; state: string; upper_mu: number; binding_json: string };
        assert.equal(resRow.state, "HELD", "dispatched mid-stream revoked request without usage MUST stay HELD (never RELEASED)");
        // Verify binding_json keeps original schema only (no grant IDs or internal authority payloads)
        assert.equal(resRow.binding_json.includes(discGrant.grant_id), false);
        assert.equal(resRow.binding_json.includes(readGrant.grant_id), false);
        assert.equal(resRow.binding_json.includes("internal_request_authority"), false);

        // Expire HELD -> CHARGED_BOUND
        const expired = chargeBoundExpiredReservations(host.govDb, { now: Date.now() + 5_000 });
        assert.equal(expired.length, 1);
        assert.equal(
          host.govDb.prepare("SELECT state FROM budget_reservations WHERE request_id = ?").get(resRow.request_id)?.state,
          "CHARGED_BOUND",
        );

        // Late trusted usage corrects CHARGED_BOUND once, duplicate call delta = 0!
        const corr1 = correctChargedBoundReservation(host.govDb, {
          requestId: resRow.request_id, actualMu: 35, billEventKey: `late:${resRow.request_id}`, evidenceRef: "late:trusted:35", actorId: "owner", now: Date.now() + 6_000,
        });
        assert.equal(corr1.duplicate, false);
        assert.equal(corr1.deltaMu, 35 - resRow.upper_mu);
        const corr2 = correctChargedBoundReservation(host.govDb, {
          requestId: resRow.request_id, actualMu: 35, billEventKey: `late:${resRow.request_id}`, evidenceRef: "late:trusted:35", actorId: "owner", now: Date.now() + 6_001,
        });
        assert.equal(corr2.duplicate, true);
        assert.equal(corr2.deltaMu, 0);

        // 2. A13 Visibility Leak Audit via real HTTP endpoints (audit-log, audit-log?includeAll=1, snapshot)
        const login = await fetch(web.baseUrl + "/api/auth/login", {
          method: "POST", headers: { origin: web.baseUrl, "content-type": "application/json" }, body: JSON.stringify({ token }),
        });
        assert.equal(login.status, 200);
        const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
        for (const url of [
          "/api/audit-log",
          "/api/audit-log?includeAll=1",
          `/api/conversations/${convId}/snapshot`,
        ]) {
          const text = await fetch(web.baseUrl + url, { headers: { cookie } }).then((r) => r.text());
          assert.equal(text.includes("internal_request_authority"), false, `${url} must NEVER expose internal_request_authority`);
          assert.equal(text.includes("internal_tool_round_authority"), false, `${url} must NEVER expose internal_tool_round_authority`);
          assert.equal(text.includes("internal_task_first_request"), false, `${url} must NEVER expose internal_task_first_request`);
          assert.equal(text.includes("internal_run_first_request"), false, `${url} must NEVER expose internal_run_first_request`);
          assert.equal(text.includes("DOC1_SECRET_CONTENT"), false, `${url} must NEVER expose source content`);
          assert.equal(text.includes("FORBIDDEN_LATE"), false, `${url} must NEVER expose post-revocation text`);
          if (url.startsWith("/api/audit-log")) {
            const parsed = JSON.parse(text) as { items: Array<{ entityType?: string; eventType?: string; category?: string }> };
            for (const item of parsed.items) {
              assert.equal(String(item.entityType ?? "").startsWith("internal_"), false, `${url} leaked internal entityType`);
              assert.equal(String(item.eventType ?? "").startsWith("internal_"), false, `${url} leaked internal eventType`);
              if (item.category !== "permission") {
                const rawItem = JSON.stringify(item);
                assert.equal(rawItem.includes(discGrant.grant_id), false, `${url} non-permission event leaked disclosure grant ID`);
                assert.equal(rawItem.includes(readGrant.grant_id), false, `${url} non-permission event leaked read grant ID`);
              }
            }
          } else {
            assert.equal(text.includes(discGrant.grant_id), false, `${url} must NEVER expose disclosure grant ID`);
            assert.equal(text.includes(readGrant.grant_id), false, `${url} must NEVER expose read grant ID`);
          }
        }
        const snap = await fetch(web.baseUrl + `/api/conversations/${convId}/snapshot`, { headers: { cookie } }).then((r) => r.json());
        assert.equal(snap.streamMetrics?.errorCode, "disclosure_denied", "snapshot must report disclosure_denied stop reason");
        console.log("PASS A12 A13-VISIBILITY");
      } finally {
        await web.close();
        await host.close();
      }
    }

    console.log(JSON.stringify({ suite: "in-flight-revocation-batch3", status: "PASS", cases: ["C1", "C2", "C3", "C4", "C5", "C6", "RETRY_CRASH", "ROUND_CONFLICT", "A12", "A13"] }));
  } finally {
    await srv.close();
    if (old) console.log("ARCHIVE", workDir);
    else await rmDirWithRetry(workDir);
  }
}

if (process.argv[2] === "--child") {
  await runChild(process.argv[3]!, process.argv[4]!, process.argv[5]!);
} else {
  await runController();
}
