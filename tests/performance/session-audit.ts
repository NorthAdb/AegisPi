import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { openCognitiveFixture } from "../fakes/cognitive-fixture.ts";
import { removeTestScratch } from "../support/scratch.ts";

const root = mkdtempSync(join(tmpdir(), "aegis-session-audit-"));
const vault = join(root, "vault");
mkdirSync(vault);
const server = await startFakeModelServer(join(root, "model"));
try {
  await server.queue({ defaultScript: { kind: "text", text: "Synthetic reply" } });
  const { host, close } = await openCognitiveFixture(join(root, "data"), vault, server.baseUrl);
  try {
    const runtimeEpoch = host.runtimeEpoch;
    assert.ok(runtimeEpoch);
    const conv = await host.createManagedConversation();
    const conversationId = String(conv.id);
    for (let turn = 1; turn <= 60; turn++) {
      const result = await host.submitChatCommand({ principalId: "owner", runtimeEpoch, conversationId,
        content: "Synthetic turn " + turn, chatKey: "audit-" + turn });
      assert.ok(result.ok);
      await conv.waitForIdle(BACKGROUND_CONTEXT);
      if (turn % 15 === 0) {
        const replies = (await host.readConversationMessages(conversationId)).filter(m => m.role === "assistant");
        const requests = (await server.stats()).totalPhysicalRequests;
        console.log({ turn, requests, replies: replies.length, rssMiB: Math.round(process.memoryUsage().rss / 1048576),
          resources: process.getActiveResourcesInfo().length });
        assert.equal(requests, turn);
        assert.equal(replies.length, turn);
      }
    }
  } finally { await close(); }
} finally {
  await server.stop();
  removeTestScratch(root, "aegis-session-audit-");
}
