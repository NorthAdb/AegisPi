import assert from "node:assert/strict";
import { unlinkSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openCognitiveFixture, owner, router, tokens } from "../fakes/cognitive-fixture.ts";
import { listConversationSources, recordConversationSource, recordVaultReference } from "../../src/governance/policy.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { removeTestScratch } from "../support/scratch.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegis-replay-"));
const vault = path.join(root, "vault");
mkdirSync(vault);
const fake = await startFakeModelServer(path.join(root, "fake"));
try {
  const fixture = await openCognitiveFixture(path.join(root, "data"), vault, fake.baseUrl);
  try {
    const { origin, host } = fixture;
    const { runtimeEpoch, govDb } = host;
    let cookie = "";
    const post = async (endpoint: string, body: unknown) => {
      const result = await fetch(origin + "/api/" + endpoint, {
        method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body),
      });
      if (!cookie) cookie = result.headers.get("set-cookie")!.split(";")[0]!;
      assert.equal(result.status, 200, endpoint);
      return result.json();
    };
    await post("auth/login", { token: tokens.owner });
    for (const mode of ["ordinary", "project", "deleted", "changed", "worker", "ancestor"]) {
      const conversation = await host.createManagedConversation();
      const conversationId = String(conversation.id);
      const endpoint = "conversations/" + conversationId + "/";
      const url = origin + "/api/" + endpoint;
      const snapshot = () => fetch(url + "snapshot", { headers: { cookie } }).then(r => r.json());
      const open = (cursor: string) => fetch(url + "events", {
        headers: { cookie, "last-event-id": cursor }, signal: AbortSignal.timeout(5000),
      });
      const file = "wiki/topics/" + mode + ".md";
      const target = path.join(vault, file);
      const { projectId } = await post("projects/save", { action: "create", receipt: "create-" + mode, name: mode, goal: "test" });
      const { sources } = await post("projects/search", { kind: "conversation", exactId: conversationId });
      await post("projects/save", { action: "link", receipt: "link-" + mode, projectId, expectedRevision: 1,
        source: { kind: "conversation", id: conversationId, version: sources[0].version } });
      const identity = { conversationId, runtimeEpoch };
      const { disclosure } = (await post("projects/context", identity)).context;
      if (mode === "project") {
        await post("projects/context", { ...identity, confirm: disclosure.fingerprint });
      }
      const before = await snapshot();
      const marker = "RESTRICTED_" + mode;
      await fake.queue({ scripts: [{ kind: "text", modelId: router, text: marker }] });
      const ordinary = mode === "ordinary" ? await open(before.cursor) : null;
      const started = performance.now();
      await post(endpoint + "chat", { runtimeEpoch, chatKey: mode, content: "test" });
      if (ordinary) {
        const reader = ordinary.body!.pipeThrough(new TextDecoderStream()).getReader();
        let data = "";
        while (!data.includes(marker)) {
          const frame = await reader.read();
          if (frame.done) break;
          data += frame.value;
        }
        assert.ok(data.includes(marker) && !data.includes("event: resync"));
        console.log("PASS ordinary SSE answer ms", Math.round(performance.now() - started));
        await reader.cancel();
      }
      await conversation.waitForIdle(BACKGROUND_CONTEXT);
      if (ordinary) continue;
      if (mode !== "project") {
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, "# Verified");
        const id = mode === "worker" || mode === "ancestor" ? String((await host.createManagedConversation()).id) : conversationId;
        assert.ok(recordVaultReference(govDb, { ...owner, runtimeEpoch, conversationId: id, ...disclosure.destination, now: Date.now() }, file));
        if (mode === "worker") {
          const task = host.getConversationBudgetTaskId(conversationId, runtimeEpoch)!;
          govDb.prepare("INSERT INTO budget_task_bindings VALUES (?, 'PI_TASK', ?, ?, ?, 'worker', ?)")
            .run(runtimeEpoch, "synthetic-task", id, task, Date.now());
        }
        if (mode === "ancestor") {
          const parent = listConversationSources(govDb, runtimeEpoch, id)[0]!;
          recordConversationSource(govDb, { ...identity, principalId: owner.principalId, sourceType: "derived",
            sourceId: "derived", versionRef: "v1", title: "derived", contentDigest: "digest",
            parentSourceIds: [parent.record_id], now: Date.now() });
        }
      }
      const visible = await snapshot();
      assert.ok(JSON.stringify(visible).includes(marker));
      assert.equal(before.streamInstanceId, visible.streamInstanceId);
      assert.ok(visible.seq > before.seq);
      const active = await open(visible.cursor);
      if (mode === "project") {
        await post("projects/save", { action: "archive", receipt: "archive", projectId, expectedRevision: 2 });
      } else if (mode === "changed") writeFileSync(target, "# Different");
      else unlinkSync(target);
      const replay = await open(before.cursor);
      for (const response of [replay, active]) {
        const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
        let data = "";
        while (!data.includes("\n\n")) {
          const frame = await reader.read();
          if (frame.done) break;
          data += frame.value;
        }
        await reader.cancel();
        assert.ok(!data.includes(marker), mode + " leaked");
        assert.match(data, /event: resync/);
      }
      const redacted = await snapshot();
      assert.ok(redacted.revokedSourceCount > 0 && !JSON.stringify(redacted).includes(marker));
      console.log("PASS", mode);
    }
  } finally { await fixture.close(); }
} finally {
  await fake.stop();
  removeTestScratch(root, "aegis-replay-");
}
