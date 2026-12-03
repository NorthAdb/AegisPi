import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { ProviderDoc } from "@earendil-works/pi-durable";
import { normalizeContext } from "@earendil-works/pi-ai";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { HostCredentialVault, getVerifiedModelBoundContract } from "../../src/governance/credentials.ts";
import { createStreamingSecretScanner } from "../../src/governance/leak-scanner.ts";
import { grantSourceRead } from "../../src/governance/policy.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { selectCacheRetention, validateOutgoingWireRequestForContract } from "../../src/runtime/models.ts";
import { exportAuthorizedMemoryMarkdown, freezeDomainL0Snapshot, recallMemory, upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";

const secret = "SYNTHETIC_R08E_MODEL_ONLY";
const markers = [{ slotId: "fixture", marker: secret }];
const redacted = "[credential_redacted]";
let splitCount = 0;
for (let first = 1; first < secret.length; first++) {
  for (let second = first; second < secret.length; second++) {
    const scanner = createStreamingSecretScanner(markers);
    assert.equal(scanner.write("prefix " + secret.slice(0, first)), "prefix ");
    assert.equal(scanner.write(secret.slice(first, second)), "");
    assert.equal(scanner.write(secret.slice(second) + " suffix") + scanner.flush(), redacted + " suffix");
    splitCount++;
  }
}
const sample = "x".repeat(50 * 1024) + secret;
const sampleMs: number[] = [];
for (let trial = 0; trial < 21; trial++) {
  const scanner = createStreamingSecretScanner(markers);
  const start = performance.now();
  let output = "";
  for (let index = 0; index < sample.length; index += 512) output += scanner.write(sample.slice(index, index + 512));
  output += scanner.flush();
  sampleMs.push(performance.now() - start);
  assert.ok(output.endsWith(redacted));
}
const medianMs = sampleMs.sort((a, b) => a - b)[10]!;
assert.ok(medianMs < 5, `50 KiB streaming median ${medianMs} ms`);

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r08e-"));
const fake = await startFakeModelServer(path.join(root, "model"));
let runtime: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
try {
  const modelId = "cache-fixture";
  const deepseek = {
    ...builtinProviders().find((provider) => provider.id === "deepseek")!.getModels().find((model) => model.id === "deepseek-flash")!,
    baseUrl: fake.baseUrl,
    api: "openai-completions" as const,
  };
  const contract = getVerifiedModelBoundContract("deepseek", "deepseek-flash")!;
  const verifiedLong = { ...contract, promptCacheWire: "openai-24h" as const };
  const catalog = { ...deepseek, promptCache: { long: 24 * 3600 } };
  const slot = { cacheRetention: "long" as const };
  assert.equal(selectCacheRetention(slot, catalog, "router", "prod", verifiedLong), "long");
  assert.equal(selectCacheRetention(slot, catalog, "router", "prod", contract), "short");
  assert.equal(selectCacheRetention(slot, catalog, "router", "shadow", verifiedLong), "short");
  assert.equal(selectCacheRetention(slot, catalog, "summary", "summary", verifiedLong), "short");
  for (const purpose of ["worker", "compaction", "classify"] as const) {
    assert.equal(selectCacheRetention(slot, catalog, purpose, "prod", verifiedLong), "short");
  }
  const wire: Record<string, unknown>[] = [];
  for (const retention of ["short", "long"] as const) {
    const sessionId = "synthetic-cache-session";
    const result = await streamSimple(catalog, normalizeContext({ messages: [{ role: "user", content: "Probe", timestamp: 1 }] }), {
      apiKey: "SYNTHETIC_WIRE_ONLY", cacheRetention: retention, sessionId, maxTokens: 64, maxRetries: 0,
      fetch: async (input, init) => {
        wire.push(JSON.parse(String(init?.body)));
        return fetch(input, init);
      },
    }).result();
    assert.equal(result.stopReason, "stop");
  }
  assert.equal(wire[0]?.prompt_cache_retention, undefined);
  assert.equal(wire[0]?.prompt_cache_key, undefined);
  assert.equal(wire[1]?.prompt_cache_retention, "24h");
  assert.equal(wire[1]?.prompt_cache_key, "synthetic-cache-session");
  assert.deepEqual(validateOutgoingWireRequestForContract(JSON.stringify(wire[0]), deepseek.id, 64, contract), { ok: true });
  assert.equal(validateOutgoingWireRequestForContract(JSON.stringify(wire[1]), deepseek.id, 64, contract).ok, false);

  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [fake.baseUrl],
    allowedModelIds: [modelId], priceVersion: "fixture" }, secret);
  const now = Date.parse("2026-12-03T12:00:00Z");
  const dataDir = path.join(root, "data");
  runtime = await AegisHostRuntime.start({
    dataDir, vault, now: () => now, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId, baseUrl: fake.baseUrl, contextWindow: 8192,
      maxTokens: 256, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } }],
  });
  const host = runtime;
  const actor = { principalId: "owner", scopeId: "scope:default", domain: "default", now };
  grantSourceRead(host.govDb, { ...actor, sourceType: "memory", resourceId: "memory:default", operations: ["read"] });
  const before = now - 3 * 86_400_000;
  await fake.queue({ watchMarkers: [secret, redacted], scripts: [
    { modelId, kind: "text", chunks: ["Before " + secret.slice(0, 7), secret.slice(7, 15), secret.slice(15) + " after."],
      chunkDelayMs: 70, usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 75 } },
    { modelId, kind: "text", text: "Second fixture response." },
    { modelId, kind: "text", text: "Branched fixture response." },
  ] });
  const parent = await host.createManagedConversation();
  for (const [index, content] of ["Cache probe one", "Cache probe two"].entries()) {
    const sent = await host.submitChatCommand({ principalId: "owner", runtimeEpoch: host.runtimeEpoch,
      conversationId: String(parent.id), content, chatKey: "cache-turn-" + index });
    assert.equal(sent.httpStatus, 200, sent.code);
    await parent.waitForIdle(context);
  }
  const snapshot = await parent.context(context);
  const assistant = JSON.stringify(snapshot.messages.filter((message) => message.role === "assistant"));
  assert.ok(/Before \[credential_redacted\] after\./.test(assistant), "assistant redaction absent");
  assert.ok(!assistant.includes(secret));
  const row = host.govDb.prepare(`SELECT input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, actual_mu
    FROM budget_reservations WHERE state = 'SETTLED' AND cache_read_tokens = 75`).get()!;
  assert.deepEqual({ ...row }, { input_tokens: 25, output_tokens: 20, cache_read_tokens: 75, cache_write_tokens: 0, actual_mu: 60 });
  const entries = await parent.entries({ order: "descending" }, 30, undefined, context);
  const entryId = entries.items.find((entry) => entry.kind === "pi.user")?.id;
  assert.ok(entryId);
  const result = await host.branchRetry({ principalId: "owner", runtimeEpoch: host.runtimeEpoch,
    conversationId: String(parent.id), entryId, requestKey: "cache-fixture-branch" });
  assert.equal(result.status, 200, result.code);
  const fork = (await host.harness.conversation(Number(result.conversationId) as typeof parent.id, context))!;
  await fork.waitForIdle(context);
  assert.equal((await host.harness.snapshot(ProviderDoc, fork.id, context))?.sessionId,
    (await host.harness.snapshot(ProviderDoc, parent.id, context))?.sessionId);
  const stats = await fake.stats();
  assert.equal(stats.totalPhysicalRequests, 5);
  assert.ok(stats.records.every((record) => !record.markerHits?.[secret]));
  assert.ok(!readFileSync(path.join(dataDir, "pi-durable.sqlite-wal")).includes(Buffer.from(secret)));
  upsertMemoryNote(host.govDb, { ...actor, noteId: "freshness-probe", tier: "L0", title: "Synthetic freshness",
    body: "Fixture schedule", now: before, operator: true });
  upsertMemoryNote(host.govDb, { ...actor, noteId: "expiry-probe", tier: "L0", title: "Synthetic expired",
    body: "Archived fixture schedule", now: before, expiresAt: before + 1, operator: true });
  assert.equal(recallMemory(host.govDb, { ...actor, query: "freshness" }).items[0]?.ageDays, 3);
  assert.match(freezeDomainL0Snapshot(host.govDb, actor).budgetStatus, /1\/12.*已过期 1 条/);
  assert.match(exportAuthorizedMemoryMarkdown(host.govDb, actor).markdown, /L0 预算：1\/12/);
  const token = "SYNTHETIC_R08E_CONSOLE_ONLY";
  web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: token, now: () => now });
  const origin = web.baseUrl;
  const login = await fetch(origin + "/api/auth/login", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const get = (route: string) => fetch(origin + route, { headers: { cookie, origin } }).then(async (response) => {
    assert.equal(response.status, 200, route);
    return response.json();
  });
  const [budget, receipt, memory] = await Promise.all([
    get("/api/budget/summary"), get(`/api/conversations/${parent.id}/snapshot`), get("/api/memory"),
  ]);
  assert.deepEqual(budget.promptCache, { inputTokens: 300, cacheReadTokens: 75, lowHitRequests: 2, cachedPercent: 25 });
  assert.ok(receipt.runs.some((run: { cost: { promptCache: { cachedPercent: number } } }) => run.cost.promptCache.cachedPercent === 75));
  assert.match(memory.l0Snapshot.budgetStatus, /1\/12.*已过期 1 条/);
  console.log(JSON.stringify({ splitCount, medianMs, physicalRequests: stats.totalPhysicalRequests,
    wire: ["short: no cache fields", "long: OpenAI 24h fields, denied by DeepSeek contract"],
    ledger: row, promptCache: budget.promptCache, forkSessionReused: true,
    externalPhysicalRequests: 0, node: process.version, sqlite: process.versions.sqlite }));
} finally {
  await web?.close();
  await runtime?.close();
  await fake.stop();
  rmSync(root, { recursive: true, force: true });
}
