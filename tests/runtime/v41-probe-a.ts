import assert from "node:assert/strict";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { checkConversationModelDisclosure, grantModelDisclosure, registerWorkspaceAuthority, recordConversationSource } from "../../src/governance/policy.ts";
import { createHostModelsEgress, resolveOperatorModel } from "../../src/runtime/models.ts";
import { installStreamPipeline } from "../../src/runtime/pi-sdk/stream-pipeline.ts";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";
import { projectPublication } from "../../src/runtime/pi-sdk/project-publication.ts";

// Check real project denials separately from the transport controls. Only
// synthetic non-project records may use the wildcard in the latter.
const groups = [
  ["normal","dispatch","stream","retry","guarded"],
  ["complete","queued"],
  ["consumer","result","accepted","midstream"],
];
for (const modes of groups) for (const profile of ["strict", "standard"] as const) {
  const { db } = openGovernanceDb(":memory:");
  const runtimeEpoch = "fixture";
  const auth = { runtimeEpoch, principalId: "one", scopeId: "scope-a", now: Date.now() };
  db.exec(`INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('fixture','fixture','ACTIVE');
    INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json)
    VALUES('scope-a',1,1,'["one"]'),('scope-b',1,1,'["two"]')`);
  const provider = "deepseek";
  const modelId = "deepseek-flash";
  const baseUrl = "https://api.deepseek.com";
  const target = { provider, modelId, baseUrl };
  const verified = resolveOperatorModel(provider, modelId, baseUrl, profile)!;
  const vault = new HostCredentialVault();
  const egressPolicy = { stage: 3 as const, allowedRemoteModelHosts: [new URL(baseUrl).hostname] };
  const priceVersion = "fixture";
  vault.registerSlot({ slotId: priceVersion, provider, allowedBaseUrls: [baseUrl],
    allowedModelIds: [modelId], priceVersion }, "SYNTHETIC_PROBE_A", egressPolicy);
  let live = true;
  registerWorkspaceAuthority(db, {
    canReadLegacy: () => false, recordVaultReference: () => false,
    vaultAuthorityGrants: (_, owner, destination) => owner.principalId === auth.principalId && owner.scopeId === auth.scopeId &&
      (!destination || (live && destination.modelId === modelId && destination.baseUrl === baseUrl)) ? [] : null,
  });
  const add = (conversationId: string, sourceType: string, parentSourceIds: string[] = []) =>
    recordConversationSource(db, { ...auth, conversationId, sourceType, sourceId: sourceType === "vault_read" ? "vault:sample.md" : "item",
      versionRef: "v1", title: "Sample", contentDigest: "a".repeat(64), parentSourceIds,
      ...(sourceType === "vault_read" ? { metadata: { vaultBinding: "fixture-vault", grantIds: [] } } : {}) });
  const parent = add("other", "vault_read");
  const pure = add("project", "project_context");
  add("project-parent", "project_context", [parent.record_id]);
  add("inherited", "fixture", [pure.record_id]);
  add("project-mixed", "vault_read");
  add("project-mixed", "project_context", [parent.record_id]);
  add("parent", "fixture", [parent.record_id]);
  add("pure", "fixture");
  add("direct", "vault_read");
  add("mixed", "vault_read");
  add("mixed", "fixture", [parent.record_id]);
  for (const slotName of ["worker", "router", "compaction"]) {
    grantModelDisclosure(db, { ...auth, ...target, slotName, sourceType: "*", sourceId: "*" });
  }
  const check = (conversationId: string, overrides = {}) =>
    checkConversationModelDisclosure(db, { ...auth, ...target, conversationId, slotName: "router", ...overrides }).ok;
  for (const id of ["project","project-parent","inherited","project-mixed"]) {
    for (const slotName of ["worker","router","compaction"]) assert.equal(check(id,{slotName}),false);
    db.prepare("INSERT INTO conversation_scopes VALUES(?,?,?,?,?)").run(runtimeEpoch,id,auth.scopeId,auth.principalId,auth.now);
  }
  for (const id of ["pure", "direct", "parent", "mixed"]) {
    assert.ok(check(id));
    assert.equal(check(id, { principalId: "two" }), false);
    assert.equal(check(id, { scopeId: "scope-b" }), false);
    assert.equal(check(id, { modelId: "alternate" }), false);
    db.prepare("INSERT INTO conversation_scopes VALUES(?,?,?,?,?)").run(runtimeEpoch, id, auth.scopeId, auth.principalId, auth.now);
  }
  live = false;
  assert.equal(check("parent"), false, "parent must recheck the actual destination");
  assert.equal(check("direct"), false);
  assert.equal(check("mixed"), false);
  live = true;
  const telemetry = new HostPhaseTelemetry();
  let conversationId = "pure";
  let purpose: "router" | "worker" | "compaction" = "router";
  let phase = "normal";
  let calls = 0;
  const revoke = () => {
    live = false;
    db.exec("UPDATE model_disclosure_grants SET revoked_at=1");
  };
  const { models } = createHostModelsEgress({
    telemetry, govDb: db, vault, egressPolicy, getRuntimeEpoch: () => runtimeEpoch,
    resolveBudgetOwner: () => ({ ownerTaskId: [conversationId, purpose, phase].join("-"), conversationId, purpose }),
    resolveTaskConversation: () => conversationId, resolveConversationAuth: () => auth,
    slots: (["router", "worker"] as const).map(slotName => ({ ...target, slotName, credentialSlotId: priceVersion,
      outboundAuthorized: true, maxTokens: 64, contextWindow: 1_000_000, thinkingLevel: "off",
      priceSchedule: { ...verified.priceSchedule!, priceVersion } })),
    onTransportDispatch() { if (phase === "dispatch") revoke(); },
    fetchImpl: async (_, init) => {
      calls++;
      assert.match(String(init?.body), /probe_input/);
      const frame = (delta: object, finish_reason: string | null = null) => "data: " + JSON.stringify({
        ...(finish_reason ? { usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } } : {}),
        id: "synthetic", model: modelId, choices: [{ index: 0, delta, finish_reason }],
      }) + "\n\n";
      return new Response(new ReadableStream({
        start(controller) {
          const send = (s: string) => controller.enqueue(new TextEncoder().encode(s));
          send(frame({ content: "prefix" }));
          setTimeout(() => {
            if (["stream","guarded","complete","midstream","result"].includes(phase)) revoke();
            send(frame({ content: "probe_text" }) + frame({ reasoning_content: "probe_reason" }) +
              frame({ tool_calls: [{ index: 0, id: "call_probe", type: "function",
                function: { name: "probe_tool", arguments: "{}" } }] }) + frame({}, "tool_calls") + "data: [DONE]\n\n");
            controller.close();
          }, 20);
        },
      }), { headers: { "content-type": "text/event-stream" } });
    },
  });
  const request = async () => {
    let events = "";
    const result = await telemetry.startSpan({ name: "pi.durable.phase", attributes: { "task.id": 1, "task.name": "fixture", phase: "request" } },
      async span => {
        const gate = projectPublication(() => check(conversationId,{slotName:purpose}));
        if (phase === "complete" || phase === "result") {
          const pending = models.completeSimple(models.getModel(provider, modelId)!, {
            messages: [{ role: "user", timestamp: auth.now, content: "probe_input" }],
          }, { telemetry: span });
          return phase==="result" ? gate.result(pending) : pending;
        }
        const stream = models.streamSimple(models.getModel(provider, modelId)!, {
          messages: [{ role: "user", timestamp: auth.now, content: "probe_input" }],
        }, { telemetry: span });
        // Probe only: add a second publication gate, leaving the original guarded stream intact.
        if (["guarded","queued","consumer"].includes(phase)) installStreamPipeline(stream, [], {
          mayPublish: () => check(conversationId, { slotName: purpose }), onEvent() {}, onResult() {},
        });
        // Publication and consumption are separate. Let Pi enqueue everything,
        // then revoke before the first iterator read and the second result().
        if (["consumer","accepted","midstream"].includes(phase)) gate.stream(stream);
        if (phase === "queued" || phase === "consumer") {
          await stream.result();
          revoke();
        }
        for await (const event of stream) events += JSON.stringify(event);
        return stream.result();
      });
    return { result, events };
  };
  for (const id of ["project","project-parent","inherited","project-mixed"]) {
    conversationId = id;
    for (const slot of ["router","worker","compaction"] as const) {
      purpose = slot;
      for (const mode of ["normal","complete"]) {
        phase = mode;
        const {result,events} = await request();
        assert.equal(calls,0);
        assert.equal(result.content.length,0);
        assert.doesNotMatch(events,/probe_text|probe_reason|probe_tool/);
      }
    }
  }
  let attempts = 0;
  for (const id of ["pure", "parent", "direct", "mixed"]) {
    conversationId = id;
    for (const slot of ["router", "worker", "compaction"] as const) {
      purpose = slot;
      for (const mode of modes) {
        if (mode === "guarded" && (id === "mixed" || id === "direct")) continue;
        phase = mode;
        attempts++;
        if (mode !== "retry") {
          live = true;
          db.exec("UPDATE model_disclosure_grants SET revoked_at=NULL");
        }
        const previous = calls;
        const { result, events } = await request();
        const sent = !["dispatch","retry"].includes(mode);
        const visible = mode === "normal" || mode === "queued" || mode === "accepted" ||
          (["stream","complete"].includes(mode) && (id === "pure" || id === "parent"));
        const label = [profile, id, slot, mode, result.errorMessage].join("/");
        assert.equal(calls - previous, Number(sent), label);
        for (const token of ["probe_text", "probe_reason", "probe_tool"]) {
          assert.equal(events.includes(token), mode !== "complete" && visible, label + token);
          assert.equal(JSON.stringify(result.content).includes(token), visible, label + token);
        }
        if (sent && !visible) assert.equal(result.stopReason, "aborted");
      }
    }
  }
  console.log(profile, "24 project denials, transport controls", attempts, calls, "mock dispatches");
  db.close();
}
