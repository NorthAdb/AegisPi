import { ensureScope, registerConversationScope } from "../../src/governance/approvals.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createHostModelsEgress } from "../../src/runtime/models.ts";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";

const { db } = openGovernanceDb(":memory:");
const vault = new HostCredentialVault();
const telemetry = new HostPhaseTelemetry();
let received = 0;
const socket = createServer((_req, res) => {
  received++;
  res.writeHead(503).end();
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
    priceVersion: "fixture" }, "SYNTHETIC_PIN_FIXTURE", egressPolicy);
  for (const cancel of [true, false]) {
    const controller = new AbortController();
    const ownerTaskId = cancel ? "cancel" : "sent";
    let attempts = 0;
    const { models } = createHostModelsEgress({
      govDb: db, telemetry, getRuntimeEpoch: () => "test", vault, egressPolicy,
      resolveTaskConversation: taskId => taskId === 1 ? "1" : undefined,
      resolveConversationAuth: () => actor,
      resolveBudgetOwner: () => ({ ownerTaskId, conversationId: "1", purpose: "router" }),
      onHttpFetchAttempt() {
        attempts++;
        if (cancel) controller.abort();
      },
      slots: [{ provider, modelId, baseUrl, standardCatalog: true, allowLoopback: true,
        slotName: "router", outboundAuthorized: true, credentialSlotId: "fixture",
        maxTokens: 256, contextWindow: 4096, priceSchedule: { provider, modelId, priceVersion: "fixture",
          inputPerMTokMu: 300000, outputPerMTokMu: 1200000, allowTokenBoundEstimation: true } }],
    });
    await telemetry.startSpan({ name: "pi.durable.phase", attributes: { "task.id": 1, "task.name": "fixture", phase: "request" } },
      async span => {
        const stream = models.streamSimple(models.getModel(provider, modelId)!, { messages: [] },
          { telemetry: span, signal: controller.signal });
        assert.equal((await stream.result()).errorMessage, cancel ? "model_request_aborted" : "model_provider_http_503");
      });
    assert.equal(attempts, 1);
    const row = db.prepare("SELECT state FROM budget_reservations WHERE owner_task_id=?").get(ownerTaskId);
    assert.equal(row?.state, cancel ? "RELEASED" : "HELD");
    assert.equal(received, cancel ? 0 : 1);
  }
  console.log("Pinned endpoint cancellation before dispatch and failed physical request PASS");
} finally {
  socket.close();
  db.close();
}
