import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { answerBusinessDecision } from "../../src/governance/decisions.ts";
import { personaSourceId, saveAgentPersona } from "../../src/governance/persona.ts";
import { grantModelDisclosure } from "../../src/governance/policy.ts";
import { startFakeModelServer, startFakeSmtpServer } from "../fakes/client.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(callback: () => T | undefined | false, label: string): Promise<T> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const value = callback();
    if (value) return value;
    await pause(50);
  }
  throw new Error(label);
}

function setupVault(baseUrl: string) {
  const vault = new HostCredentialVault();
  vault.registerSlot({
    slotId: "model:router", provider: "fake-local", allowedBaseUrls: [baseUrl],
    allowedModelIds: ["fake-ux-model"], priceVersion: "ux-audit",
  }, "SYNTHETIC_AUDIT_MODEL_KEY", { stage: 2 });
  return vault;
}

function sample(host: AegisHostRuntime) {
  return host.govDb.prepare(
    `SELECT d.state, d.consumed_count, o.state AS outbox,
            (SELECT COUNT(*) FROM audit_events WHERE event_type='business_decision_resumed') AS resumedAuditRows
       FROM business_decisions d JOIN decision_signal_outbox o ON d.decision_id=o.decision_id`,
  ).get() as { state: string; consumed_count: number; outbox: string; resumedAuditRows: number } | undefined;
}

async function child(mode: string, root: string, baseUrl: string, smtpPort: number) {
  const marker = path.join(root, mode + ".json");
  const host = await AegisHostRuntime.start({
    dataDir: path.join(root, "host"),
    egressPolicy: { stage: 2 },
    vault: setupVault(baseUrl),
    defaultScopeId: "scope:default",
    defaultMemoryDomain: "default",
    pauseOutboxDelivery: mode === "before-signal",
    modelSlots: [{
      slotName: "router", provider: "fake-local", modelId: "fake-ux-model", baseUrl,
      credentialSlotId: "model:router", outboundAuthorized: true, contextWindow: 128_000, maxTokens: 1024,
      priceSchedule: {
        priceVersion: "ux-audit", inputPerMTokMu: 300_000, outputPerMTokMu: 1_200_000,
        cacheReadPerMTokMu: 0, cacheWritePerMTokMu: 0, syntheticFixedUpperMu: 5_000,
      },
    }],
    smtpConfig: { host: "127.0.0.1", port: smtpPort, fromAddress: "agent@example.test", tlsMode: "none" },
    onAfterDecisionSignalBeforeAck: mode === "before-ack" ? async ({ sdkResult }) => {
      writeFileSync(marker, JSON.stringify({ sdkResult, ...sample(host) }));
      process.kill(process.pid, "SIGKILL");
    } : undefined,
  });
  assert.equal(host.health, "READY");
  if (mode === "recover") {
    try {
      await waitFor(() => {
        const row = sample(host);
        return row && row.consumed_count >= 1 && row.outbox === "ACKED" ? row : undefined;
      }, "decision failed to resume");
      const target = host.govDb.prepare("SELECT conversation_id FROM business_decisions").get() as { conversation_id: string };
      const messages = await (async () => {
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline) {
          const history = await host.readConversationMessages(target.conversation_id);
          if (JSON.stringify(history).includes("Synthetic resumed audit result")) return history;
          await pause(100);
        }
        throw new Error("no final result after recovery");
      })();
      writeFileSync(marker, JSON.stringify({ ...sample(host), finalAssistantResult: messages.some((m) => m.role === "assistant" && JSON.stringify(m).includes("Synthetic resumed audit result")) }));
    } finally {
      await host.close();
    }
    return;
  }
  if (mode === "before-tool-commit") {
    saveAgentPersona(host.govDb, { principalId: "owner", contentText: "PERSONA_FIXED_V1", now: Date.now() });
    grantModelDisclosure(host.govDb, {
      principalId: "owner", scopeId: "scope:default", provider: "fake-local", modelId: "fake-ux-model",
      baseUrl, slotName: "router", sourceType: "persona", sourceId: personaSourceId(), now: Date.now(),
    });
    host.onConversationChange((event) => {
      if (event.detail?.reason === "business_decision_resumed") {
        writeFileSync(marker, JSON.stringify(sample(host)));
        process.kill(process.pid, "SIGKILL");
      }
    });
  }
  const conversation = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
  const res = await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch,
    conversationId: String(conversation.id), chatKey: "audit-chat", content: "Ask the synthetic audit question." });
  assert.equal(res.ok, true);
  const decision = await waitFor(() => host.govDb.prepare("SELECT decision_id, version FROM business_decisions WHERE state='PENDING'").get() as { decision_id: string; version: number } | undefined, "no pending choice");
  if (mode === "before-tool-commit") {
    saveAgentPersona(host.govDb, { principalId: "owner", contentText: "PERSONA_NEXT_V2", now: Date.now() });
  }
  const answered = answerBusinessDecision(host.govDb, { decisionId: decision.decision_id, expectedVersion: decision.version,
    actorPrincipalId: "owner", answerText: "Synthetic answer", answerSource: "card", idempotencyKey: "audit-answer", now: Date.now() });
  assert.equal(answered.ok, true);
  if (mode === "before-signal") {
    writeFileSync(marker, JSON.stringify(sample(host)));
    process.kill(process.pid, "SIGKILL");
    return;
  }
  await waitFor(() => existsSync(marker), "no crash seam");
}

async function controller() {
  const root = mkdtempSync(path.join(os.tmpdir(), "aegispi-ux-crash-"));
  const model = await startFakeModelServer(path.join(root, "model"));
  const smtp = await startFakeSmtpServer(path.join(root, "smtp"));
  const evidence: Array<Record<string, unknown>> = [];
  const run = async (mode: string, dir: string) => {
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), mode, dir, model.baseUrl, String(smtp.smtpPort)], { stdio: "inherit", windowsHide: true });
    const timer = setTimeout(() => c.kill("SIGKILL"), 75_000);
    try {
      const [code, signal] = await once(c, "exit");
      return { code, signal };
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    for (const seam of ["before-signal", "before-ack", "before-tool-commit"]) {
      const dir = path.join(root, seam);
      mkdirSync(dir, { recursive: true });
      await model.queue({ clear: true, watchMarkers: ["PERSONA_FIXED_V1", "PERSONA_NEXT_V2"], scripts: [
        { kind: "tool_call", toolCall: { id: "synthetic-choice", name: "ask_user_decision", arguments: { question: "Proceed?", allowFreeText: true } } },
        { kind: "text", text: "Synthetic resumed audit result" },
      ] });
      const before = (await model.stats()).totalPhysicalRequests;
      const killed = await run(seam, dir);
      const checkpoint = JSON.parse(readFileSync(path.join(dir, seam + ".json"), "utf8"));
      const replay = await run("recover", dir);
      const recovered = replay.code === 0 ? JSON.parse(readFileSync(path.join(dir, "recover.json"), "utf8")) : null;
      const stats = await model.stats();
      const point = { seam, killed, checkpoint, replay, recovered, modelPhysicalDelta: stats.totalPhysicalRequests - before,
        smtpPhysical: (await smtp.stats()).totalReceived };
      evidence.push(point);
      process.stdout.write(JSON.stringify(point) + "\n");
      assert.ok(killed.signal || killed.code !== 0, "child must terminate abruptly");
      assert.equal(replay.code, 0);
      assert.equal(recovered.consumed_count, 1);
      assert.equal(recovered.outbox, "ACKED");
      assert.equal(recovered.finalAssistantResult, true);
      assert.equal(point.modelPhysicalDelta, 2);
      assert.equal(point.smtpPhysical, 0);
      if (seam === "before-tool-commit") {
        const resumedRequest = stats.records.at(-1);
        assert.ok(resumedRequest?.markerHits?.PERSONA_FIXED_V1, "Recovery must retain the original persona revision");
        assert.equal(resumedRequest.markerHits?.PERSONA_NEXT_V2 ?? 0, 0);
      }
    }
  } finally {
    const evidenceFlag = process.argv.indexOf("--evidence-dir");
    const evidenceDir = evidenceFlag >= 0 ? path.resolve(process.argv[evidenceFlag + 1]!) : root;
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(path.join(evidenceDir, "stream-recovery-evidence.json"), JSON.stringify(evidence, null, 2));
    await Promise.allSettled([model.stop(), smtp.stop()]);
  }
}

const [mode, root, baseUrl, smtpPort] = process.argv.slice(2);
if (mode && ["before-signal", "before-ack", "before-tool-commit", "recover"].includes(mode)) {
  await child(mode, root!, baseUrl!, Number(smtpPort));
} else {
  await controller();
}
