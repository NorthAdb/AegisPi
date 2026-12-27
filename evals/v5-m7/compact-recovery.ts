import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { openCognitiveFixture, router } from "../../tests/fakes/cognitive-fixture.ts";
import { oldInstallation, transfer } from "../v5-m1/cross.ts";

const old = oldInstallation(process.argv[2]!);
const legacy = await old.load("tests/fakes/cognitive-fixture.ts") as typeof import("../../tests/fakes/cognitive-fixture.ts");
const root = mkdtempSync(join(tmpdir(), "m7-cross-"));
const data = join(root, "data");
const vault = join(root, "vault");
mkdirSync(vault);
const fake = await startFakeModelServer(join(root, "fake"));
const goal = "keep-comments-57";
const tail = "test-failed-38";
const summary = "recovered-plan-29";
const lost = "discarded-summary-71";
const bills = (db: DatabaseSync) => db.prepare(`
  SELECT request_id, purpose, state, upper_mu, actual_mu FROM budget_reservations ORDER BY rowid
`).all();
try {
  const reply = (text: string) => ({ kind: "text" as const, modelId: router, text });
  await fake.queue({ watchMarkers: [goal, tail], scripts: [
    reply("plan ".repeat(40)), reply("change ".repeat(40)), reply(tail + " evidence ".repeat(20)),
    { kind: "hold_then_text", modelId: router, holdBarrierKey: "cut", holdUntilRelease: true, text: lost },
    reply(summary),
  ] });
  const previous = await legacy.startCognitiveFixture(data, vault, fake.baseUrl);
  async function request(path: string, body?: object) {
    const response = await fetch(previous.origin + "/api/conversations" + path, {
      headers: { origin: previous.origin, cookie: previous.cookie, "content-type": "application/json" },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    });
    assert.equal(response.status, 200, path);
    return response.json();
  }
  let id: ConversationId;
  try {
    const { conversationId, runtimeEpoch } = await request("", { slotName: "router" });
    id = Number(conversationId) as ConversationId;
    for (const [i, content] of [goal, "change sum.cjs", "check result"].entries()) {
      await request(`/${id}/chat`, { runtimeEpoch, content, chatKey: "cross-" + i });
      const deadline = Date.now() + 30_000;
      for (;;) {
        const snapshot = await request(`/${id}/snapshot?epoch=${encodeURIComponent(runtimeEpoch)}`);
        if (snapshot.foreground?.running === false && snapshot.messages.length >= 2 * (i + 1)) break;
        assert(Date.now() < deadline, "old turn did not finish");
        await delay(100);
      }
    }
    await request(`/${id}/compact`, { instructions: "retain goal and next step" });
    assert((await fake.waitBarrier("cut", 30_000)).arrived);
    const before = await fake.stats();
    assert.equal(before.totalPhysicalRequests, 4);
    assert.ok(before.records[3]?.markerHits?.[goal]);
  } finally {
    await previous.crash();
    await fake.releaseBarrier("cut");
  }
  await transfer(old, root);
  const backup = new DatabaseSync(join(root, "backup", "aegis-gov.sqlite"), { readOnly: true });
  const original = bills(backup);
  backup.close();
  assert.equal(original.length, 4);
  assert.deepEqual(original.map(row => row.state), ["SETTLED", "SETTLED", "SETTLED", "HELD"]);
  assert.equal(original[3]?.purpose, "compaction");
  for (const pass of ["resume", "reopen"]) {
    const app = await openCognitiveFixture(data, vault, fake.baseUrl);
    try {
      const conv = await app.host.harness.conversation(id, ctx);
      assert(conv);
      await conv.waitForIdle(ctx);
      const messages = JSON.stringify((await conv.context(ctx)).messages);
      const rows = bills(app.host.govDb);
      const stats = await fake.stats();
      console.log(pass, stats.totalPhysicalRequests, rows.map(r => [r.purpose, r.state, r.actual_mu]));
      assert.equal(stats.totalPhysicalRequests, 5);
      assert.ok(stats.records[4]?.markerHits?.[goal]);
      assert.deepEqual(rows.slice(0, 4), original);
      assert.equal(rows.length, 5);
      assert.equal(rows[4]?.purpose, "compaction");
      assert.equal(rows[4]?.state, "SETTLED");
      assert.equal(rows[4]?.actual_mu, 60);
      assert.equal(messages.split(summary).length, 2);
      assert.ok(messages.includes(tail) && !messages.includes(lost));
    } finally { await app.close(); }
  }
} finally { await fake.stop(); }
