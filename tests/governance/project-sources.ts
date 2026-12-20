import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { archiveCapture, archivePath, parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { observeVaultFile } from "../../src/capabilities/cognitive/vault-evidence.ts";
import { readWorkspaceFile } from "../../src/capabilities/workspace/reader.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { advanceConversationIndex, purgeConversationSearch } from "../../src/governance/conversation-metadata.ts";
import { withImmediateTx, writeAuditEvent } from "../../src/governance/db.ts";
import { createResearchTask, finishResearchTask, startResearchTask } from "../../src/governance/research.ts";
import { createWatchStore } from "../../src/governance/watch.ts";
import { projectSources } from "../../src/runtime/project-sources.ts";
import { createResearchEvidence } from "../../src/runtime/research-evidence.ts";
import { createWatchEvidence } from "../../src/runtime/watch-evidence.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { openCognitiveFixture, owner } from "../fakes/cognitive-fixture.ts";
import { intent, observe } from "../follow/store-fixture.ts";
import { removeTestScratch } from "../support/scratch.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegis-project-sources-"));
const vault = path.join(root, "vault");
mkdirSync(vault);
const server = await startFakeModelServer(path.join(root, "fake"));
try {
  const fixture = await openCognitiveFixture(path.join(root, "data"), vault, server.baseUrl);
  const { host } = fixture;
  const db = host.govDb;
  try {
    const access = projectSources(host, owner);
    const actor = { ...owner, vaultBinding: access.binding()! };
    const runtimeEpoch = host.runtimeEpoch;
    const now = Date.now();
    const conversationId = String((await host.createManagedConversation()).id);
    const session = { ...owner, conversationId, runtimeEpoch };
    function index(entryId: number, text: string) {
      advanceConversationIndex(db, session, { cursor: entryId, title: "合成对话", rows: [{ entryId, text }], now, reset: false });
    }
    index(1, "先评审");
    const initial = access.search("conversation", "合成对话", 0)[0]!;
    assert.equal(initial.text, "先评审");
    index(2, "继续评审");
    assert.equal(access.resolve("conversation", conversationId)?.text, "继续评审");
    assert.deepEqual(access.resolve("conversation", conversationId, initial.version), initial);
    const child = String((await host.createManagedConversation()).id);
    writeAuditEvent(db,{entityType:"conversation_handoff",entityId:conversationId,eventKey:"fixture",
      eventType:"conversation_handoff_created",occurredAt:now,details:{...session,conversationId:child}});
    assert.equal(access.activities(initial).find(e=>e.label.startsWith("翻页"))?.version,child);
    purgeConversationSearch(db, session);
    assert.equal(access.resolve("conversation", conversationId, initial.version), null);

    const store = createCognitiveStore(db);
    const writer = host.config.vaultWorkspace!.writer(db, owner, "UTC");
    function archive(body: string) {
      const { item } = store.enqueue(actor, { ...parseCaptureBatch(body, "note")[0]!, kind: "text" });
      const id = item.item_id;
      const folder = archivePath(item, sha256Hex(body), "UTC");
      assert.ok(store.updateItem(actor, id, "QUEUED", "FETCHING", { raw_rel_path: folder, fetched_at: now }));
      archiveCapture(vault, writer, store.getItem(actor, id)!, false, "UTC");
      assert.ok(store.updateItem(actor, id, "FETCHING", "TRIAGING", { capture_text: null }));
      assert.ok(store.updateItem(actor, id, "TRIAGING", "LINKING", { verdict: "worth_reading",
        triage_json: JSON.stringify({ takeaways: ["仅要点查找"] }) }));
      assert.ok(store.updateItem(actor, id, "LINKING", "READY", { connections_json: "[]" }));
      return id;
    }
    const material = archive("合成公告 Requires JDK 18.0+.");
    const candidate = withImmediateTx(db, () => access.resolve("material", material));
    assert.equal(candidate?.automatic, true);
    assert.equal(candidate.text, "合成公告 Requires JDK 18.0+.");
    assert.deepEqual(access.search("material", "仅要点查找", 0), [candidate]);
    assert.deepEqual(access.search("material", "仅要点查找", 1), []);
    const secret = archive("---\ntags: [local-only]\n---\n\n合成本地内容");
    const local = access.resolve("material", secret);
    assert.equal(local?.automatic, false);
    const raw = store.getItem(actor, material)!.raw_rel_path + "/source.md";
    observeVaultFile(db, actor, vault, readWorkspaceFile(vault, raw), [local.version]);
    assert.equal(access.resolve("material", material)?.automatic, false);
    db.prepare("UPDATE vault_versions SET current=0 WHERE version_id=?").run(local.version);
    assert.equal(access.resolve("material", material), null);
    assert.deepEqual(access.search("material", "仅要点查找", 0).map(c => c.id), [secret]);
    const wiki = "wiki/topics/Maple.md";
    writeFileSync(path.join(vault, wiki), "Maple 4.2");
    const page = access.resolve("wiki", wiki);
    assert.equal(page?.text, "Maple 4.2");
    writeFileSync(path.join(vault, wiki), "Maple 4.3");
    assert.notEqual(access.resolve("wiki", wiki)?.version, page.version);
    assert.equal(access.resolve("wiki", "../Maple.md"), null);
    assert.deepEqual(access.search("wiki", "", 0), []);
    const claim = "Maple 4.3 supports Linux.";
    const measured = {subject:"Maple",version:"4.3",platform:"Linux",claim,project:"Pine",time:"2025-01-01T10:00:00Z",
      commit:"abc1234",inputSha256:sha256Hex("input"),command:"node verify.ts",environment:"Linux 6.8",exitCode:"0",
      result:claim,resultSha256:sha256Hex(claim)};
    for (const commit of ["","abc1234"]) {
      writeFileSync(path.join(vault,wiki),"# Maple\nproject-test: "+JSON.stringify({...measured,commit})+"\n");
      const evidence = access.activities(access.resolve("wiki",wiki)!);
      assert.equal(evidence.some(e=>e.label.startsWith("已验证")),!!commit);
    }

    const question = "Maple 4.2 在 Windows 下是否实测？";
    const task = createResearchTask(db, { ...actor, now, runtimeEpoch, receipt: "report", intentHash: sha256Hex(question),
      request: { entry: "chat", question, itemIds: [], pages: [], extraPages: [], materials: [], urls: [],
        target: { provider: "fake-local", modelId: "fixture", baseUrl: server.baseUrl, slotName: "router" },
        tools: ["locate"], maxTools: 1, maxModels: 1, maxCostMu: 100, deadlineAt: now + 60_000 } });
    const report = createResearchEvidence(host, actor).report(startResearchTask(db, task, now));
    finishResearchTask(db, task, { status: "partial", reason: "fixture", report: { ...report, question }, now });
    assert.equal(access.search("research", "Maple", 0)[0]?.id, task.taskId);
    assert.equal(access.activities(access.resolve("research",task.taskId)!)[0]?.version,"1");
    const spec = intent(task);
    spec.origin.gapIndex = report.nextChecks.indexOf("待复验：Maple 4.2 Windows");
    const originSnapshot = createWatchEvidence(host, actor, () => {}).resolve(spec.origin);
    const w = createWatchStore(db).create({ ...spec, now, originSnapshot,
      rule: { ...spec.rule, subject: "Maple 4.2", scope: "", metric: "JDK", unit: "版", threshold: "11.0" } });
    assert.equal(access.search("watch", "Maple", 0)[0]?.id, w.watchId);
    const check = (value: string, tick: number) => {
      const quote = "Requires JDK " + value + "+.";
      const text = "公告 " + quote;
      return observe(db, w, "check" + tick, { now: now + tick * 60_000, text, coverage: "extracted",
        assessment: { value, quote, startByte: Buffer.byteLength("公告 "), endByte: Buffer.byteLength(text),
          reason: "reviewed", status: tick === 1 ? "unmet" : "met" } }).check;
    };
    assert.equal(check("8.0", 1).eventId, null);
    const changed = check("18.0", 2);
    const event = withImmediateTx(db, () => access.resolve("watch-event", changed.eventId!));
    assert.equal(event?.version, changed.versionId);
    assert.equal(event?.automatic, true);
    assert.equal(event.text, "公告 Requires JDK 18.0+.");
    assert.equal(access.activities(access.resolve("watch",w.watchId)!)[0]?.version,changed.versionId);
    for (const other of [{ ...owner, principalId: "observer" }, { ...owner, scopeId: "scope:other" }]) {
      const blocked = projectSources(host, other);
      for (const kind of ["watch", "research", "wiki", "material", "conversation"]) assert.deepEqual(blocked.search(kind, "", 0), []);
      assert.equal(blocked.resolve("watch-event", changed.eventId!), null);
    }
    db.prepare("UPDATE research_tasks SET read_revoked=1 WHERE task_id=?").run(task.taskId);
    assert.equal(access.resolve("research", task.taskId), null);
    assert.equal(access.resolve("watch-event", changed.eventId!), null);
    db.exec("UPDATE scopes SET cancelled=1");
    assert.equal(access.resolve("material", material), null);
    assert.equal(access.resolve("conversation", conversationId), null);
    assert.equal((await server.stats()).totalPhysicalRequests, 0);
  } finally { await fixture.close(); }
} finally { await server.stop(); }
removeTestScratch(root, "aegis-project-sources-");
console.log("PASS project sources: 5 kinds, pinned messages, local-only, Watch bytes, revoke, zero requests");
