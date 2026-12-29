import { ensureScope, registerConversationScope } from "../../src/governance/approvals.ts";
import { summarizeUsage } from "../../src/governance/usage.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { chargeBoundExpiredReservations, correctChargedBoundReservation, settleProviderUsage } from "../../src/governance/budget.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createHostModelsEgress } from "../../src/runtime/models.ts";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";

// Observe the actual pinned HTTP request separately from callbacks and the ledger.
const { db } = openGovernanceDb(":memory:");
const vault = new HostCredentialVault();
const telemetry = new HostPhaseTelemetry();
const full = { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20,
  prompt_tokens_details: { cached_tokens: 3, cache_write_tokens: 2 },
  completion_tokens_details: { reasoning_tokens: 4 } };
let events: string[] = [];
let wire: string | undefined;
let interrupt = false;
const socket = createServer((req, res) => {
  events.push("received");
  req.resume();
  if (interrupt) return req.socket.destroy();
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end("data: " + wire + "\n\ndata: [DONE]\n\n");
});
socket.listen(0, "127.0.0.1");
await once(socket, "listening");
try {
  db.exec("INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('test','fixture','ACTIVE')");
  const actor = { principalId: "fixture", scopeId: "scope" };
  ensureScope(db, { scopeId: actor.scopeId, allowedPrincipals: [actor.principalId], allowedTools: [], allowedTargets: [] });
  registerConversationScope(db, { ...actor, runtimeEpoch: "test", conversationId: "1", now: Date.now() });
  const address = socket.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = "http://127.0.0.1:" + address.port + "/v1";
  const provider = "custom-openai";
  const modelId = "synthetic";
  const egressPolicy = {};
  vault.registerSlot({ slotId: "fixture", provider, allowedBaseUrls: [baseUrl], allowedModelIds: [modelId],
    priceVersion: "fixture" }, "SYNTHETIC_USAGE_FIXTURE", egressPolicy);
  const row = (key: string) => db.prepare("SELECT * FROM budget_reservations WHERE owner_task_id=?").get(key)!;
  const report = () => summarizeUsage(db,"fixture","","",{ runtimeEpoch:"test", scopeId:"scope", conversationId:"1" }).current!;
  const tokens = (key: string) => {
    const r = row(key);
    return [r.input_tokens, r.output_tokens, r.cache_read_tokens, r.cache_write_tokens];
  };
  const unknown = [null, null, null, null];
  const known = [7, 8, 3, 2];
  for (const [key, raw, expected] of [
    ["complete", full, known], ["missing", undefined, unknown],
    ["partial", { prompt_tokens: 6 }, [6, 0, 0, 0]],
    ["zero", { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }, unknown],
    ["interrupted", undefined, unknown], ["compaction", full, known], ["retry", full, known],
    ["unsent", undefined, unknown], ["release-failed", undefined, unknown],
  ] as const) {
    events = [];
    interrupt = key === "interrupted";
    wire = JSON.stringify({ id: "fixture", model: modelId, usage: raw,
      choices: [{ index: 0, delta: { content: "synthetic" }, finish_reason: "stop" }] });
    assert.deepEqual(JSON.parse(wire).usage, raw);
    const cancel = key === "unsent" || key === "release-failed";
    if (key === "release-failed") db.exec(`CREATE TEMP TRIGGER fail_release BEFORE UPDATE OF state
      ON budget_reservations WHEN NEW.state='RELEASED' BEGIN SELECT RAISE(ABORT,'fixture'); END`);
    const controller = new AbortController();
    const purpose = key === "compaction" ? "compaction" : "router";
    const { models } = createHostModelsEgress({
      govDb: db, telemetry, getRuntimeEpoch: () => "test", vault, egressPolicy,
      resolveTaskConversation: taskId => taskId === 1 ? "1" : undefined,
      resolveConversationAuth: () => actor,
      resolveBudgetOwner: () => ({ ownerTaskId: key, conversationId: "1", purpose }),
      onTransportDispatch() { events.push("dispatch"); },
      onHttpFetchAttempt() {
        events.push("attempt");
        if (cancel) controller.abort();
      },
      onStreamFinished() { events.push("finished:" + row(key).state); },
      slots: [{ provider, modelId, baseUrl, standardCatalog: true, allowLoopback: true,
        slotName: purpose, outboundAuthorized: true, credentialSlotId: "fixture",
        maxTokens: 256, contextWindow: 4096, priceSchedule: { provider, modelId, priceVersion: "fixture",
          inputPerMTokMu: 300000, outputPerMTokMu: 1200000, allowTokenBoundEstimation: true } }],
    });
    await telemetry.startSpan({ name: "pi.durable.phase", attributes: { "task.id": 1, "task.name": "fixture", phase: "request" } },
      async span => {
        const stream = models.streamSimple(models.getModel(provider, modelId)!, { messages: [] },
          { telemetry: span, signal: controller.signal });
        const result = await stream.result();
        console.log(key, events, result.stopReason, result.usage.totalTokens, row(key)?.state);
        if (!cancel && !interrupt) {
          assert.equal(result.stopReason, "stop", result.errorMessage);
          assert.equal(result.usage.totalTokens, expected.reduce<number>((a, b) => a + (b ?? 0), 0));
        } else assert.ok(["aborted", "error"].includes(result.stopReason));
      });
    assert.deepEqual(events, ["dispatch", "attempt", ...cancel ? [] : ["received"],
      ...purpose === "compaction" ? [] : ["finished:" + (key === "unsent" ? "RELEASED" : "HELD")]]);
    assert.equal(row(key).state, key === "unsent" ? "RELEASED" : expected === unknown ? "HELD" : "SETTLED");
    assert.deepEqual(tokens(key), expected);
  }
  assert.deepEqual([report().known,report().total,report().pending,report().sentUnknown],[4,66,4,0]);
  const now = Date.now() + 600_000;
  assert.equal(chargeBoundExpiredReservations(db, { now }).length, 4);
  const late = (key: string, actualMu: number, output = 8) => settleProviderUsage(db, {
    requestId: String(row(key).request_id), eventKey: "receipt:" + key, evidenceRef: "fixture", now,
    actualMu, usage: { input: 7, output, cacheRead: 3, cacheWrite: 2 },
  });
  late("missing", 12);
  late("missing", 13, 9);
  assert.deepEqual(tokens("missing"), known);
  assert.equal(row("missing").actual_mu, 12);
  late("zero", Number(row("zero").upper_mu) + 1);
  assert.deepEqual(tokens("zero"), unknown);
  correctChargedBoundReservation(db, { requestId: String(row("interrupted").request_id), actualMu: 4,
    billEventKey: "bill", evidenceRef: "fixture", actorId: "fixture", now });
  late("interrupted", 12);
  assert.equal(row("interrupted").actual_mu, 4);
  assert.deepEqual(tokens("interrupted"), unknown);
  assert.equal(row("release-failed").state, "CHARGED_BOUND");
  assert.deepEqual([report().known,report().total,report().pending,report().sentUnknown],[5,86,3,0]);
  console.log("V41 B: late, duplicate, over-bound, prior correction and unsent timeout PASS");
} finally {
  socket.close();
  db.close();
}
