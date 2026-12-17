// Run once per trusted, independently installed source tree. No production data paths.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { startFakeModelServer } from "../fakes/client.ts";
import { removeTestScratch } from "../support/scratch.ts";

const source = path.resolve(process.argv[2] ?? ".");
const fixture: typeof import("../fakes/cognitive-fixture.ts") =
  await import(pathToFileURL(path.join(source, "tests/fakes/cognitive-fixture.ts")).href);
const root = mkdtempSync(path.join(tmpdir(), "aegis-pi-perf-"));
const vault = path.join(root, "vault");
mkdirSync(vault);
const server = await startFakeModelServer(path.join(root, "fake"));
try {
  await server.queue({ defaultScript: { kind: "text", text: "Synthetic reply" } });
  const started = performance.now();
  const { host, close } = await fixture.openCognitiveFixture(path.join(root, "data"), vault, server.baseUrl);
  try {
    const openMs = performance.now() - started;
    const samples: number[] = [];
    const phases: number[][] = [];
    const runtimeEpoch = host.runtimeEpoch;
    assert.ok(runtimeEpoch);
    for (let i = -3; i < 30; i++) {
      const start = performance.now();
      const conv = await host.createManagedConversation();
      const created = performance.now();
      const conversationId = String(conv.id);
      const result = await host.submitChatCommand({ principalId: "owner", runtimeEpoch, conversationId,
        content: "Synthetic prompt", chatKey: "perf-" + i });
      const submitted = performance.now();
      assert.ok(result.ok);
      await conv.waitForIdle(BACKGROUND_CONTEXT);
      const idle = performance.now();
      const reply = (await host.readConversationMessages(conversationId)).find(m => m.role === "assistant");
      assert.ok(Array.isArray(reply?.content) && reply.content.some(part => part.type === "text" && part.text === "Synthetic reply"));
      if (i >= 0) {
        samples.push(idle - start);
        phases.push([created - start, submitted - created, idle - submitted]);
      }
    }
    const requests = (await server.stats()).totalPhysicalRequests;
    assert.equal(requests, 33);
    const sorted = samples.toSorted((a, b) => a - b);
    console.log(JSON.stringify({ openMs, requests, samples, phases, p50: sorted[14], p95: sorted[28] }));
  } finally { await close(); }
} finally { await server.stop(); }
removeTestScratch(root, "aegis-pi-perf-");
