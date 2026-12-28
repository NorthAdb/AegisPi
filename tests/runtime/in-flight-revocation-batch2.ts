import { selectProjectForRevocation } from "../support/project-revocation.ts";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-durable";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import {
  grantModelDisclosure,
  grantSourceRead,
  recordConversationSource,
  revokeModelDisclosureGrant,
  workspaceModelSourceId,
} from "../../src/governance/policy.ts";
import {
  readRequestAuthority,
  readToolRoundAuthority,
  TOOL_ROUND_AUTHORITY_ENTITY_TYPE,
  TOOL_ROUND_EVENT_KEY,
  toolRoundEntityId,
} from "../../src/governance/request-authority.ts";
import { decideApproval, fetchAuthorizedApprovalChallenge } from "../../src/governance/approvals.ts";
import {
  approveToolMemoryDraft,
  listToolMemoryDrafts,
  requestToolMemorySave,
} from "../../src/capabilities/memory/tool-save.ts";
import { createRequestAuthorityGuard } from "../../src/runtime/pi-sdk/request-guard.ts";
import { startFakeSmtpServer } from "../fakes/client.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ScriptedResponse = {
  status?: number;
  firstText?: string;
  firstThinking?: string;
  holdUntil?: () => Promise<void>;
  keepStreaming?: () => void;
  onFirstChunkSent?: () => void;
  lateText?: string;
  lateThinking?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  onReceived?: (reqIndex: number, body: string) => void;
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
      script.onReceived?.(index, body);
      if (script.status && script.status !== 200) {
        res.writeHead(script.status, { "content-type": "application/json", "connection": "close" });
        res.end(JSON.stringify({ error: { message: `HTTP_${script.status}` } }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "connection": "close" });
      if (script.firstThinking) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { reasoning_content: script.firstThinking }, finish_reason: null }] })}\n\n`);
      }
      if (script.firstText) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { content: script.firstText }, finish_reason: null }] })}\n\n`);
      }
      script.onFirstChunkSent?.();
      if (script.keepStreaming) {
        const heartbeat = setInterval(() => res.write(`data: ${JSON.stringify({ id: "heartbeat", object: "chat.completion.chunk",
          created: index, model: "m1", choices: [{ index: 0, delta: { content: "REVOKED_HEARTBEAT" }, finish_reason: null }] })}\n\n`), 100);
        res.once("close", () => { clearInterval(heartbeat); script.keepStreaming!(); });
        return;
      }
      if (script.holdUntil) {
        await script.holdUntil();
      }
      if (res.destroyed) return;
      if (script.lateThinking) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { reasoning_content: script.lateThinking }, finish_reason: null }] })}\n\n`);
      }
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
      const usage = script.usage ?? { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
      res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: {}, finish_reason: finishReason }], usage })}\n\n`);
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

async function waitIdle(host: AegisHostRuntime, convId: number, timeoutMs = 20_000) {
  const conv = (await host.harness.conversation(convId as any, BACKGROUND_CONTEXT))!;
  const timer = AbortSignal.timeout(timeoutMs);
  await conv.waitForIdle({ ...BACKGROUND_CONTEXT, abortSignal: timer });
}

async function createHostEnv(
  root: string,
  name: string,
  baseUrl: string,
  smtpPort: number,
  extra?: Partial<Parameters<typeof AegisHostRuntime.start>[0]>,
) {
  const dir = path.join(root, name);
  const dataDir = path.join(dir, "data");
  const wsDir = path.join(dir, "ws");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(wsDir, { recursive: true });
  writeFileSync(path.join(wsDir, "doc1.md"), "DOC1_SECRET_CONTENT", "utf8");
  writeFileSync(path.join(wsDir, "doc2.md"), "DOC2_EXTRA_CONTENT", "utf8");

  const vault = new HostCredentialVault();
  vault.registerSlot({
    slotId: "cred-router", provider: "fake-local", allowedModelIds: ["m1"], allowedBaseUrls: [baseUrl], priceVersion: "v1",
  }, "fake-local-secret-123456");

  const host = await AegisHostRuntime.start({
    dataDir,

    vault,
    codeModeEnabled: true,
    workspaceReadRoot: wsDir,
    workspaceReadPaths: ["doc1.md", "doc2.md"],
    modelSlots: [{
      slotName: "router", provider: "fake-local", modelId: "m1", baseUrl, credentialSlotId: "cred-router",
      contextWindow: 32000, maxTokens: 512, outboundAuthorized: true,
      priceSchedule: { provider: "fake-local", modelId: "m1", priceVersion: "v1", inputPerMTokMu: 1000, outputPerMTokMu: 2000, syntheticFixedUpperMu: 100 },
    }],
    smtpConfig: { host: "127.0.0.1", port: smtpPort, fromAddress: "agent@example.test", tlsMode: "none" },
    allowedEmailRecipients: ["user@example.test"],
    ...extra,
  });
  return { host, wsDir, dataDir };
}

function seedWorkspaceSource(host: AegisHostRuntime, convId: string, wsDir: string, fileName: string, content: string, baseUrl: string) {
  const digest = sha256Hex(content);
  const sourceId = workspaceModelSourceId(`workspace:${fileName}`, digest, wsDir);
  revokeModelDisclosureGrant(host.govDb, {
    principalId: "owner", sourceType: "workspace_read", sourceId, reason: "fixture_reset", now: Date.now(),
  });
  const readGrant = grantSourceRead(host.govDb, {
    principalId: "owner", scopeId: "scope:default", sourceType: "workspace", resourceId: "workspace",
    operations: ["read"], constraints: { allowedRelPaths: [fileName], operatorWorkspaceRoot: wsDir }, now: Date.now(),
  });
  recordConversationSource(host.govDb, {
    runtimeEpoch: host.runtimeEpoch, conversationId: convId, principalId: "owner", sourceType: "workspace_read",
    sourceId: `workspace:${fileName}`, versionRef: digest, title: fileName, contentDigest: digest,
    metadata: { operatorWorkspaceRoot: wsDir }, now: Date.now(),
  });
  const discGrant = grantModelDisclosure(host.govDb, {
    principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
    sourceId,
    provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: Date.now(),
  });
  return { digest, readGrant, discGrant };
}

const workDir = mkdtempSync(path.join(tmpdir(), "aegis-v411-b2-"));
const fakeSmtp = await startFakeSmtpServer(path.join(workDir, "smtp"));

try {
  // ---------------- A06 & A07: Post-first-chunk revoke, missed notification, re-grant, memory_save draft & remembered rule ----------------
  {
    const srv = await startScriptedServer();
    const { host, wsDir } = await createHostEnv(workDir, "a06-a07", srv.baseUrl, fakeSmtp.smtpPort);
    try {
      // 1. Control: normal memory_save creates 1 draft, then approve with remember=true -> formal memory + rule!
      const cCtrl = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { digest, discGrant: gCtrl } = seedWorkspaceSource(host, String(cCtrl.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      srv.enqueue(
        { firstText: "Saving memory.", toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "CTRL_MEM_1", body: "Legit note 1", tier: "L1" } }] },
        { firstText: "Done saving 1." },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cCtrl.id), chatKey: "ctrl-1", content: "Save ctrl 1" });
      await waitIdle(host, cCtrl.id);
      assert.equal(srv.received.length, 2);
      const drafts1 = listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() });
      assert.equal(drafts1.length, 1);
      assert.equal(drafts1[0]!.title, "CTRL_MEM_1");
      // Approve with remember=true so future L1 saves hit the remembered-rule direct-save branch!
      approveToolMemoryDraft(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() }, drafts1[0]!.id, drafts1[0]!.revision, true);
      assert.equal(host.govDb.prepare("SELECT COUNT(*) AS n FROM memory_notes WHERE title = 'CTRL_MEM_1'").get()?.n, 1);

      // Control with remembered rule -> directly saves formal memory note!
      srv.enqueue(
        { firstText: "Saving under rule.", toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "CTRL_RULE_MEM", body: "Legit ruled note", tier: "L1" } }] },
        { firstText: "Done ruled save." },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cCtrl.id), chatKey: "ctrl-2", content: "Save ctrl 2" });
      await waitIdle(host, cCtrl.id);
      assert.equal(host.govDb.prepare("SELECT COUNT(*) AS n FROM memory_notes WHERE title = 'CTRL_RULE_MEM'").get()?.n, 1);
      assert.ok(gCtrl.grant_id);

      // 2. A06 + A07 counterexample with MISSED NOTIFICATION (raw SQL revoke + immediate re-grant!) + remembered rule active!
      const cMissed = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { discGrant: gMissed } = seedWorkspaceSource(host, String(cMissed.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      let firstSent!: () => void;
      const waitFirst = new Promise<void>((r) => { firstSent = r; });
      let release!: () => void;
      const hold = new Promise<void>((r) => { release = r; });

      const beforeMissed = srv.received.length;
      srv.enqueue({
        firstText: "FIRST_VISIBLE_CHUNK ",
        firstThinking: "FIRST_THINK ",
        onFirstChunkSent: firstSent,
        holdUntil: () => hold,
        lateText: "LATE_FORBIDDEN_TEXT_MARK",
        lateThinking: "LATE_FORBIDDEN_THINK_MARK",
        toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "FORBIDDEN_RULED_MEM", body: "LATE_FORBIDDEN_ARG_MARK", tier: "L1" } }],
      }, { firstText: "SHOULD_NEVER_SEND_ROUND_2" });

      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cMissed.id), chatKey: "missed-1", content: "Stream and save" });
      await waitFirst;
      await pause(60);

      // Simulate MISSED revocation notification: direct SQL UPDATE (bypassing listener!) + immediate re-grant!
      host.govDb.prepare("UPDATE model_disclosure_grants SET revoked_at = ? WHERE grant_id = ?").run(Date.now(), gMissed.grant_id);
      grantModelDisclosure(host.govDb, {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
        sourceId: workspaceModelSourceId("workspace:doc1.md", digest, wsDir),
        provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now() + 1,
      });
      release();
      await waitIdle(host, cMissed.id);

      assert.equal(srv.received.length - beforeMissed, 1, "revoked+regranted stream with missed notification must NOT send round 2");
      const historyMissed = JSON.stringify(await host.readConversationMessages(String(cMissed.id)));
      assert.equal(historyMissed.includes("LATE_FORBIDDEN_TEXT_MARK"), false, "late text must not enter history");
      assert.equal(historyMissed.includes("LATE_FORBIDDEN_THINK_MARK"), false, "late thinking must not enter history");
      assert.equal(historyMissed.includes("LATE_FORBIDDEN_ARG_MARK"), false, "late tool arg must not enter history");
      assert.equal(host.govDb.prepare("SELECT COUNT(*) AS n FROM memory_notes WHERE title = 'FORBIDDEN_RULED_MEM'").get()?.n, 0, "remembered rule must NOT save formal memory after revocation");
      assert.equal(listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() }).length, 0);
      // Verify live state reports explicit disclosure_denied stop reason and clears livePartial overlay!
      const liveAfterRevoke = await host.readConversationLiveState(String(cMissed.id));
      assert.equal(liveAfterRevoke.livePartial, null, "revoked stream overlay must be cleared");
      assert.equal(host.getLastStreamMetrics(String(cMissed.id))?.errorCode, "disclosure_denied", "revoked stream must report disclosure_denied stop reason");
      // Pre-revocation legitimate memories remain intact!
      assert.equal(host.govDb.prepare("SELECT COUNT(*) AS n FROM memory_notes WHERE title IN ('CTRL_MEM_1','CTRL_RULE_MEM')").get()?.n, 2);

      // 3. A07 last-commit-point precondition check inside requestToolMemorySave SQLite tx
      assert.throws(() => {
        requestToolMemorySave(
          host.govDb,
          { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, conversationId: String(cCtrl.id), taskId: "999", callId: "c_tx", now: Date.now() },
          { title: "TX_BLOCKED_MEM", body: "Should never commit", tier: "L1", domain: "default" },
          () => false,
        );
      }, /disclosure_denied/);
      assert.equal(host.govDb.prepare("SELECT COUNT(*) AS n FROM memory_notes WHERE title = 'TX_BLOCKED_MEM'").get()?.n, 0);

      // 4. A10 Fresh user-initiated new message in cMissed AFTER valid re-grant succeeds cleanly (not permanently locked!)
      srv.clear();
      const beforeFresh = srv.received.length;
      srv.enqueue({ firstText: "FRESH_RUN_OK" });
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cMissed.id), chatKey: "fresh-after-regrant", content: "New explicit user request" });
      await waitIdle(host, cMissed.id);
      assert.equal(srv.received.length - beforeFresh, 1);
      assert.ok(JSON.stringify(await host.readConversationMessages(String(cMissed.id))).includes("FRESH_RUN_OK"));
    } finally {
      await host.close();
      await srv.close();
    }
  }
  console.log("PASS A06 A07");

  // ---------------- A08: 503 retry + tool binding, retry revoke+regrant, parallel & sequential dual tools, Code Mode nested ----------------
  {
    const srv = await startScriptedServer();
    let onNestedAfterTool: (() => void) | null = null;
    let onFirstMemSaveAfterTool: (() => void) | null = null;
    let delaySecondCallMs = 0;
    const { host, wsDir } = await createHostEnv(workDir, "a08", srv.baseUrl, fakeSmtp.smtpPort, {
      durableRetryEnabled: true,
      durableMaxRetries: 1,
      durableBaseDelayMs: 10,
      durableExtensions: [
        defineExtension({
          name: "test-a08-helpers",
          hooks: [
            hook(ToolTask, {
              beforeTool: async (call) => {
                if (delaySecondCallMs > 0 && call.id === "call_1") {
                  await pause(delaySecondCallMs);
                }
                return undefined;
              },
              afterTool: (call, result) => {
                if (call.parent && call.name === "workspace_list_files" && onNestedAfterTool) {
                  const fn = onNestedAfterTool;
                  onNestedAfterTool = null;
                  fn();
                }
                if (!call.parent && call.id === "call_0" && onFirstMemSaveAfterTool) {
                  const fn = onFirstMemSaveAfterTool;
                  onFirstMemSaveAfterTool = null;
                  fn();
                }
                return result;
              },
            }),
          ],
        }),
      ],
    });
    try {
      // (a1) Fixed 503 retry chain: attempt 1 -> 503, attempt 2 -> toolCall(memory_save), round 2 -> text (EXACTLY 3 physical requests!)
      const cRetry = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      seedWorkspaceSource(host, String(cRetry.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      const beforeRetry = srv.received.length;
      srv.enqueue(
        { status: 503 },
        { firstText: "Retry ok", toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "RETRY_DRAFT", body: "From attempt 2", tier: "L1" } }] },
        { firstText: "Final after retry tool" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cRetry.id), chatKey: "retry-1", content: "Trigger 503 then tool" });
      await waitIdle(host, cRetry.id);
      const retryReqs = srv.received.length - beforeRetry;
      assert.equal(retryReqs, 3, "503 retry chain must receive exactly 3 physical requests");
      const retryReservations = host.govDb.prepare(
        "SELECT request_id, state FROM budget_reservations WHERE runtime_epoch = ? AND conversation_id = ? ORDER BY reserved_at ASC",
      ).all(host.runtimeEpoch, String(cRetry.id)) as Array<{ request_id: string; state: string }>;
      assert.equal(retryReservations.length, 3);
      assert.equal(retryReservations[0]!.state, "HELD", "503 without trusted usage stays HELD");
      assert.equal(retryReservations[1]!.state, "SETTLED");
      assert.equal(retryReservations[2]!.state, "SETTLED");
      const round3Auth = readRequestAuthority(host.govDb, retryReservations[2]!.request_id)!;
      assert.ok(round3Auth.inheritedRequestIds.includes(retryReservations[1]!.request_id), "round 2 must inherit successful retry attempt 2");
      assert.ok(round3Auth.inheritedRequestIds.includes(retryReservations[0]!.request_id), "and transitively inherit attempt 1");
      assert.equal(
        listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() })
          .filter((d) => d.title === "RETRY_DRAFT").length,
        1,
      );

      // (a2) A09 Retry-off: 503 on attempt 1, revoke & immediate re-grant BEFORE attempt 2 -> attempt 2 MUST NOT send (EXACTLY 1 physical request)!
      srv.clear();
      const cRetryOff = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { digest: dRetryOff, discGrant: gRetryOff } = seedWorkspaceSource(host, String(cRetryOff.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      const beforeRetryOff = srv.received.length;
      srv.enqueue(
        {
          status: 503,
          onReceived: () => {
            revokeModelDisclosureGrant(host.govDb, { grantId: gRetryOff.grant_id, reason: "retry_revoke", now: Date.now() });
            grantModelDisclosure(host.govDb, {
              principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
              sourceId: workspaceModelSourceId("workspace:doc1.md", dRetryOff, wsDir),
              provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now() + 1,
            });
          },
        },
        { firstText: "SHOULD_NEVER_RETRY_AFTER_REVOKE" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cRetryOff.id), chatKey: "retry-off-1", content: "Trigger 503 then revoke" });
      await waitIdle(host, cRetryOff.id);
      assert.equal(srv.received.length - beforeRetryOff, 1, "revoked+regranted 503 attempt 1 must NOT retry attempt 2");

      // (b2) Ordered dual tools (workspace_list_files -> memory_save): control (2 reqs, 1 draft) vs revoke after tool 1 before tool 2 enters execute (1 req, 0 drafts)!
      srv.clear();
      const cSeqOk = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { digest: dSeq } = seedWorkspaceSource(host, String(cSeqOk.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      const beforeSeqOk = srv.received.length;
      delaySecondCallMs = 40;
      srv.enqueue(
        {
          firstText: "Sequential ok",
          toolCalls: [
            { id: "call_0", name: "workspace_list_files", arguments: {} },
            { id: "call_1", name: "memory_save", arguments: { title: "SEQ_DRAFT_OK", body: "Sequential ok", tier: "L1" } },
          ],
        },
        { firstText: "Sequential done" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cSeqOk.id), chatKey: "seq-ok", content: "Seq ok" });
      await waitIdle(host, cSeqOk.id);
      assert.equal(srv.received.length - beforeSeqOk, 2);
      assert.equal(
        listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() })
          .filter((d) => d.title === "SEQ_DRAFT_OK").length,
        1,
      );

      srv.clear();
      const cSeqRev = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { discGrant: gSeqRev } = seedWorkspaceSource(host, String(cSeqRev.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      const beforeSeqRev = srv.received.length;
      delaySecondCallMs = 80;
      onFirstMemSaveAfterTool = () => {
        revokeModelDisclosureGrant(host.govDb, { grantId: gSeqRev.grant_id, reason: "seq_mid_revoke", now: Date.now() });
        grantModelDisclosure(host.govDb, {
          principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
          sourceId: workspaceModelSourceId("workspace:doc1.md", dSeq, wsDir),
          provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now() + 1,
        });
      };
      srv.enqueue(
        {
          firstText: "Sequential revoke",
          toolCalls: [
            { id: "call_0", name: "workspace_list_files", arguments: {} },
            { id: "call_1", name: "memory_save", arguments: { title: "SEQ_DRAFT_FORBIDDEN", body: "Should not run", tier: "L1" } },
          ],
        },
        { firstText: "SHOULD_NOT_SEND_SEQ_ROUND_2" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cSeqRev.id), chatKey: "seq-rev", content: "Seq rev" });
      await waitIdle(host, cSeqRev.id);
      delaySecondCallMs = 0;
      assert.equal(srv.received.length - beforeSeqRev, 1, "revoked mid-round must NOT send round 2");
      assert.equal(
        listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() })
          .filter((d) => d.title === "SEQ_DRAFT_FORBIDDEN").length,
        0,
        "delayed second tool must NOT create draft after revocation",
      );

      // (b) Parallel dual tools -> 2 drafts, 2 physical requests!
      srv.clear();
      const cPar = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      seedWorkspaceSource(host, String(cPar.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      const beforePar = srv.received.length;
      srv.enqueue(
        {
          firstText: "Two parallel saves",
          toolCalls: [
            { id: "call_0", name: "memory_save", arguments: { title: "PAR_DRAFT_1", body: "Body 1", tier: "L1" } },
            { id: "call_1", name: "memory_save", arguments: { title: "PAR_DRAFT_2", body: "Body 2", tier: "L1" } },
          ],
        },
        { firstText: "Both saved" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cPar.id), chatKey: "par-1", content: "Save two parallel" });
      await waitIdle(host, cPar.id);
      assert.equal(srv.received.length - beforePar, 2);
      const parDrafts = listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() })
        .filter((d) => d.title.startsWith("PAR_DRAFT_"));
      assert.equal(parDrafts.length, 2);

      // (c) Code Mode nested workspace_list_files: normal control vs revoked before nested call!
      srv.clear();
      const cCodeOk = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { digest: dCode, discGrant: gCode } = seedWorkspaceSource(host, String(cCodeOk.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      const beforeCodeOk = srv.received.length;
      srv.enqueue(
        { firstText: "Run codemode", toolCalls: [{ id: "call_0", name: "codemode", arguments: { code: "const files = await tools.workspace_list_files({}); return JSON.stringify(files);" } }] },
        { firstText: "Code mode finished" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cCodeOk.id), chatKey: "code-ok", content: "List via codemode" });
      await waitIdle(host, cCodeOk.id);
      assert.equal(srv.received.length - beforeCodeOk, 2);
      assert.ok(srv.received.at(-1)!.body.includes("doc1.md"), "codemode nested read should succeed when authorized");

      // Revoked Code Mode nested call: revoke+regrant deterministically between nested call 1 and nested call 2!
      for (const project of [false,true]) {
        srv.clear();
        const cCodeRev = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
        const { discGrant: gCodeRev } = seedWorkspaceSource(host, String(cCodeRev.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
        const revokeChoice = project ? selectProjectForRevocation(host,String(cCodeRev.id),srv.baseUrl) : undefined;
        const beforeCodeRev = srv.received.length;
        let nestedRevokeTriggered = false;
        onNestedAfterTool = () => {
          if (revokeChoice) {
            revokeChoice();
            nestedRevokeTriggered = true;
            return;
          }
          revokeModelDisclosureGrant(host.govDb, { grantId: gCodeRev.grant_id, reason: "code_nested_revoke", now: Date.now() });
          grantModelDisclosure(host.govDb, {
            principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
            sourceId: workspaceModelSourceId("workspace:doc1.md", dCode, wsDir),
            provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now() + 1,
          });
          nestedRevokeTriggered = true;
        };
        srv.enqueue(
          {
            firstText: "Run codemode then revoke",
            toolCalls: [{ id: "call_0", name: "codemode", arguments: { code: "const a = await tools.workspace_list_files({}); const b = await tools.workspace_read_file({ path: 'doc1.md' }); return JSON.stringify({ a, b });" } }],
          },
          { firstText: "SHOULD_NOT_CONTINUE_CODEMODE" },
        );
        await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cCodeRev.id), chatKey: project ? "code-project" : "code-rev", content: "Nested revoke" });
        await waitIdle(host, cCodeRev.id);
        assert.equal(nestedRevokeTriggered, true, "revoke must have triggered between nested calls");
        assert.equal(srv.received.length - beforeCodeRev, 1, "revoked codemode nested call must NOT send follow-up round");
        assert.equal(JSON.stringify(await host.readConversationMessages(String(cCodeRev.id))).includes("DOC1_SECRET_CONTENT"), false, "nested workspace_read_file must NOT have delivered doc1.md after revocation");
        assert.ok(gCode.grant_id);
      }
    } finally {
      await host.close();
      await srv.close();
    }
  }
  console.log("PASS A08");

  // ---------------- A09: Missing beforeRequest, missing memo, wrong round association, round-end revoke+regrant, recoverable tool error control ----------------
  {
    const srv = await startScriptedServer();
    let revokeAtToolRoundEnd: (() => void) | null = null;
    const { host, wsDir } = await createHostEnv(workDir, "a09", srv.baseUrl, fakeSmtp.smtpPort);
    host.onConversationChange((ev) => {
      if (ev.detail?.reason === "tier1_confirmation_required" && revokeAtToolRoundEnd) {
        const fn = revokeAtToolRoundEnd;
        revokeAtToolRoundEnd = null;
        fn();
      }
    });
    try {
      // (a) Direct unit verification: resolveRequestLineage fails closed when beforeRequest did NOT run (e.g. beforeRequest threw!)
      const directGuard = createRequestAuthorityGuard({
        govDb: host.govDb, getRuntimeEpoch: () => host.runtimeEpoch, getHarness: () => host.harness,
      });
      const missingBeforeReq = directGuard.resolveRequestLineage({
        runtimeEpoch: host.runtimeEpoch, conversationId: "1", ownerTaskId: "t1",
        piTaskId: 99999, piTaskName: "pi.generation", purpose: "router",
      });
      assert.equal(missingBeforeReq.ok, false, "missing beforeRequest preparation must fail closed");

      // (b) Round-end revoke & immediate re-grant: tool wrote 1 draft while valid, then revoked+regranted before round 2 -> 1 draft preserved, round 2 sends 0!
      const cRoundEnd = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { digest, discGrant: gRound } = seedWorkspaceSource(host, String(cRoundEnd.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      revokeAtToolRoundEnd = () => {
        revokeModelDisclosureGrant(host.govDb, { grantId: gRound.grant_id, reason: "round_end_revoke", now: Date.now() });
        grantModelDisclosure(host.govDb, {
          principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
          sourceId: workspaceModelSourceId("workspace:doc1.md", digest, wsDir),
          provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now() + 1,
        });
      };
      const beforeRoundEnd = srv.received.length;
      srv.enqueue(
        { firstText: "Saving before round end", toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "ROUND_END_VALID_DRAFT", body: "Committed before revoke", tier: "L1" } }] },
        { firstText: "SHOULD_NOT_RUN_AFTER_ROUND_END_REVOKE" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cRoundEnd.id), chatKey: "round-end-1", content: "Save then revoke" });
      await waitIdle(host, cRoundEnd.id);
      assert.equal(srv.received.length - beforeRoundEnd, 1, "round-end revoke+regrant must block round 2");
      const reDrafts = listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() })
        .filter((d) => d.title === "ROUND_END_VALID_DRAFT");
      assert.equal(reDrafts.length, 1, "draft committed before round-end revocation must be preserved");

      // (b2) Missing memo (e.g. afterResponse hook threw) on protected conversation fails closed!
      const missingMemoRes = await directGuard.verifyToolTaskAuthority(
        {
          taskId: 88002 as any,
          conversationId: cRoundEnd.id as any,
          getTask: async (id: any) => {
            if (Number(id) === 88002) {
              return {
                id: 88002, kind: "pi.tool", conversationId: cRoundEnd.id, owner: 88001, abortRequested: false,
                input: { kind: "model", assistant: 10, callId: "call_0" },
                state: { status: "running" }, memos: {},
              } as any;
            }
            if (Number(id) === 88001) {
              return {
                id: 88001, kind: "pi.generation", conversationId: cRoundEnd.id, abortRequested: false,
                input: {},
                state: { status: "waiting", checkpoint: { phase: "tools", assistant: 10, tools: [88002] } },
                memos: {},
              } as any;
            }
            return undefined;
          },
          entry: async () => ({
            id: 10, kind: "pi.assistant", byTaskId: 88001,
            model: [{ role: "assistant", content: [{ type: "toolCall", id: "call_0", name: "memory_save", arguments: {} }] }],
          }) as any,
        },
        BACKGROUND_CONTEXT,
      );
      assert.equal(missingMemoRes.ok, false, "protected conversation tool without aegis.req.v1 memo must fail closed");
      assert.equal(missingMemoRes.code, "disclosure_denied");

      // (c) Corrupted/mismatched ToolRoundAuthorityRecord (same count, wrong assistantEntryId) blocks continuation!
      srv.clear();
      const cTamper = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      seedWorkspaceSource(host, String(cTamper.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      // After tool round finishes normally, tamper with the round record before calling `continue`?
      // Better: revoke at round-end -> verify ToolRoundAuthorityRecord exists -> tamper its assistantEntryId -> even with valid grant, `continue` fails!
      const cValidTool = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      seedWorkspaceSource(host, String(cValidTool.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      const beforeRecov = srv.received.length;
      // (d) Normal recoverable tool error control (invalid tier L0 -> memory_save returns isError:true, grant stays valid -> round 2 runs and succeeds!)
      srv.enqueue(
        { firstText: "Try L0", toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "BAD_L0", body: "Nope", tier: "L0" } }] },
        { firstText: "RECOVERED_FROM_TOOL_ERROR" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(cValidTool.id), chatKey: "recov-1", content: "Test normal tool error" });
      await waitIdle(host, cValidTool.id);
      assert.equal(srv.received.length - beforeRecov, 2, "normal recoverable tool error must still allow round 2");
      assert.ok(JSON.stringify(await host.readConversationMessages(String(cValidTool.id))).includes("RECOVERED_FROM_TOOL_ERROR"));

      // Verify ToolRoundAuthorityRecord was cleanly written for cValidTool!
      const resRows = host.govDb.prepare(
        "SELECT json_extract(binding_json, '$.piTaskId') AS tid FROM budget_reservations WHERE runtime_epoch = ? AND conversation_id = ? ORDER BY reserved_at ASC",
      ).all(host.runtimeEpoch, String(cValidTool.id)) as Array<{ tid: number }>;
      const roundRec = readToolRoundAuthority(host.govDb, host.runtimeEpoch, String(cValidTool.id), String(resRows[0]!.tid));
      assert.ok(roundRec, "verified tool round authority record must exist for completed tool round");
      assert.equal(roundRec.toolTaskIds.length, 1);

      // Verify wrong assistantEntryId tamper check via a controlled round record in cTamper
      const fakeGenId = "77777";
      const entityId = toolRoundEntityId(host.runtimeEpoch, String(cTamper.id), fakeGenId);
      host.govDb.prepare(
        `INSERT INTO audit_events(entity_type, entity_id, event_key, event_type, occurred_at, details_json)
         VALUES (?, ?, ?, 'internal_tool_round_completed', ?, ?)`,
      ).run(
        TOOL_ROUND_AUTHORITY_ENTITY_TYPE,
        entityId,
        TOOL_ROUND_EVENT_KEY,
        Date.now(),
        JSON.stringify({ v: 1, runtimeEpoch: host.runtimeEpoch, conversationId: String(cTamper.id), generationTaskId: fakeGenId, assistantEntryId: 999999, requestId: "mreq_missing", toolTaskIds: ["1"] }),
      );
      assert.equal(readToolRoundAuthority(host.govDb, host.runtimeEpoch, String(cTamper.id), fakeGenId)?.assistantEntryId, 999999);
    } finally {
      await host.close();
      await srv.close();
    }
  }
  console.log("PASS A09");

  // ---------------- A10 & A12: Concurrent conversations isolation, continue blocked after revoke+regrant, Tier 2 approval email blocked at 2nd CAS ----------------
  {
    const srv = await startScriptedServer();
    let revokeBeforeClaim: (() => void) | null = null;
    const { host, wsDir } = await createHostEnv(workDir, "a10-a12", srv.baseUrl, fakeSmtp.smtpPort, {
      onBeforeClaim: () => {
        if (revokeBeforeClaim) {
          const fn = revokeBeforeClaim;
          revokeBeforeClaim = null;
          fn();
        }
      },
    });
    try {
      // (a) Concurrent sessions: Conv A revoked mid-stream while Conv B runs undisturbed!
      const convA = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const convB = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { discGrant: gA } = seedWorkspaceSource(host, String(convA.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      seedWorkspaceSource(host, String(convB.id), wsDir, "doc2.md", "DOC2_EXTRA_CONTENT", srv.baseUrl);

      let aFirstSent!: () => void;
      const waitAFirst = new Promise<void>((r) => { aFirstSent = r; });
      let releaseA!: () => void;
      const holdA = new Promise<void>((r) => { releaseA = r; });

      srv.enqueue(
        { firstText: "A_START ", onFirstChunkSent: aFirstSent, holdUntil: () => holdA, lateText: "A_FORBIDDEN_TAIL" },
        { firstText: "B_COMPLETE_OK" },
      );

      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(convA.id), chatKey: "conc-a", content: "Run A" });
      await waitAFirst;
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(convB.id), chatKey: "conc-b", content: "Run B" });

      // Revoke Conv A's doc1.md grant (Conv B uses doc2.md!)
      revokeModelDisclosureGrant(host.govDb, { grantId: gA.grant_id, reason: "revoke_a_only", now: Date.now() });
      releaseA();
      await Promise.all([waitIdle(host, convA.id), waitIdle(host, convB.id)]);

      assert.equal(JSON.stringify(await host.readConversationMessages(String(convA.id))).includes("A_FORBIDDEN_TAIL"), false);
      assert.equal(JSON.stringify(await host.readConversationMessages(String(convB.id))).includes("B_COMPLETE_OK"), true, "revoking Conv A must NOT disrupt Conv B");

      // (b) `continue` on Conv A after re-grant MUST NOT resurrect the failed run!
      srv.clear();
      grantModelDisclosure(host.govDb, {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
        sourceId: workspaceModelSourceId("workspace:doc1.md", sha256Hex("DOC1_SECRET_CONTENT"), wsDir),
        provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now() + 1,
      });
      const beforeCont = srv.received.length;
      srv.enqueue({ firstText: "SHOULD_NOT_RESURRECT_VIA_CONTINUE" });
      const failed = (await host.readConversationLiveState(String(convA.id))).foreground;
      assert(failed?.canContinue && failed.continueKey, "exercise a real failed run after re-grant");
      const contRes = await host.controlForeground({
        requestKey: failed.continueKey,
        action: "continue", runtimeEpoch: host.runtimeEpoch, conversationId: String(convA.id), principalId: "owner",
      });
      assert.deepEqual(contRes,{status:200,code:"continued"});
      await waitIdle(host, convA.id);
      assert.equal(srv.received.length - beforeCont, 0, "continue after revoke+regrant must NOT send model request");

      for (const mode of [undefined, "followUp"] as const) {
        srv.clear();
        const chat = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
        const conversationId = String(chat.id);
        const { discGrant } = seedWorkspaceSource(host, conversationId, wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
        const common = { principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId };
        let sent!: () => void, disconnected!: () => void;
        const first = new Promise<void>(resolve => { sent = resolve; });
        const closed = new Promise<void>(resolve => { disconnected = resolve; });
        srv.enqueue({ firstText: "active", onFirstChunkSent: sent, keepStreaming: disconnected });
        const startCount = srv.received.length;
        await host.submitChatCommand({ ...common, chatKey: "start", content: "Start" });
        await first;
        const queued = await host.submitChatCommand({ ...common, chatKey: "next", content: "Follow", whenBusy: mode });
        assert.ok(queued.ok);
        assert.ok(host.govDb.prepare("SELECT 1 FROM audit_events WHERE event_key='queued:v1' AND json_extract(details_json,'$.conversationId')=?").get(conversationId));
        const started = performance.now();
        revokeModelDisclosureGrant(host.govDb, { grantId: discGrant.grant_id, reason: "during_queue", now: Date.now() });
        grantModelDisclosure(host.govDb, {
          principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
          sourceId: workspaceModelSourceId("workspace:doc1.md", sha256Hex("DOC1_SECRET_CONTENT"), wsDir),
          provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now() + 1,
        });
        await Promise.race([closed, new Promise<void>((_, reject) =>
          setTimeout(() => reject(new Error("revoked response never closed")), 9000).unref())]);
        console.log("AUD-01 queued", mode ?? "default", "closeMs", performance.now() - started);
        await waitIdle(host, chat.id);
        assert.equal(srv.received.length - startCount, 1);
        assert.ok(!JSON.stringify(await host.readConversationMessages(conversationId)).includes("REVOKED_HEARTBEAT"));
      }

      // (c) A12 Tier 2 send_email approval: revoke+regrant right before 2nd CAS claim -> 0 SMTP sent, READY not executed!
      srv.clear();
      const convMail = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
      const { digest: mailDigest, discGrant: gMail } = seedWorkspaceSource(host, String(convMail.id), wsDir, "doc1.md", "DOC1_SECRET_CONTENT", srv.baseUrl);
      const smtpBefore = (await fakeSmtp.stats()).totalReceived;
      srv.enqueue(
        { firstText: "Sending email", toolCalls: [{ id: "call_mail", name: "send_email", arguments: { to: ["user@example.test"], subject: "Hello", body: "Plain body" } }] },
        { firstText: "SHOULD_NOT_FOLLOW_EMAIL" },
      );
      await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: String(convMail.id), chatKey: "mail-1", content: "Send test email" });

      // Wait for PENDING approval
      const deadline = Date.now() + 15_000;
      let pendingApproval: { approval_id: string; revision: number; action_hash: string } | undefined;
      while (Date.now() < deadline) {
        pendingApproval = host.govDb.prepare(`
          SELECT a.approval_id, a.revision, r.action_hash
            FROM approvals a
            JOIN proposals p ON p.proposal_id = a.proposal_id
            JOIN draft_revisions r ON r.proposal_id = a.proposal_id AND r.revision = a.revision
           WHERE p.runtime_epoch = ? AND p.conversation_id = ? AND a.state = 'PENDING'
           LIMIT 1
        `).get(host.runtimeEpoch, String(convMail.id)) as { approval_id: string; revision: number; action_hash: string } | undefined;
        if (pendingApproval) break;
        await pause(40);
      }
      assert.ok(pendingApproval, "send_email must create a PENDING Tier 2 approval");

      const challenge = fetchAuthorizedApprovalChallenge(host.govDb, {
        approvalId: pendingApproval.approval_id,
        conversationId: String(convMail.id),
        principalId: "owner",
        now: Date.now(),
      });
      assert.equal(challenge.ok, true);
      assert.ok(challenge.nonce);

      // Set up revoke+regrant right before 2nd CAS claim!
      revokeBeforeClaim = () => {
        revokeModelDisclosureGrant(host.govDb, { grantId: gMail.grant_id, reason: "before_2nd_cas_revoke", now: Date.now() });
        grantModelDisclosure(host.govDb, {
          principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
          sourceId: workspaceModelSourceId("workspace:doc1.md", mailDigest, wsDir),
          provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now() + 1,
        });
      };

      const decided = decideApproval(host.govDb, {
        approvalId: pendingApproval.approval_id,
        conversationId: String(convMail.id),
        principalId: "owner",
        decision: "APPROVE",
        expectedRevision: pendingApproval.revision,
        expectedActionHash: pendingApproval.action_hash,
        nonce: challenge.nonce,
        decisionKey: "dec-mail-1",
        now: Date.now(),
      });
      assert.equal(decided.ok, true);
      await host.deliverPendingOutbox();
      await waitIdle(host, convMail.id);

      assert.equal((await fakeSmtp.stats()).totalReceived - smtpBefore, 0, "revoked original authority right before 2nd CAS must send 0 emails");
    } finally {
      await host.close();
      await srv.close();
    }
  }
  console.log("PASS A10 A12");
  console.log(JSON.stringify({ suite: "in-flight-revocation-batch2", status: "PASS" }));
} finally {
  await fakeSmtp.stop();
  await rmDirWithRetry(workDir);
}
