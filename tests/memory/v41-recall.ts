import assert from "node:assert/strict";
import { memoryQuery } from "../../src/capabilities/memory/tokenizer.ts";
import { addMemoryReference, recallMemory, upsertMemoryNote, type RecalledMemoryItem } from "../../src/capabilities/memory/store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { grantModelDisclosure, grantSourceRead, listConversationSources, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { createDelegatedTools } from "../../src/runtime/extensions/delegated-tools.ts";

const samples = [
  ["数据库回滚", "MySQL迁移前保留快照", "上次数据库回滚怎么做的？"],
  ["Harbor", "镜像清理须经确认", "Harbor的镜像清理有什么限制？"],
  ["审阅规则", "知识库正式概念页需人工审阅", "为什么知识库的概念页需要审阅？"],
  ["Cedar", "部署凭据只存系统钥匙串", "请告诉我Cedar部署凭据放在哪儿"],
];
// Fixed held-out names and phrasing use the same scorer and success criterion.
const heldOut = [
  ["Quartz", "离线构建依赖本地缓存", "Quartz项目离线构建需要什么？"],
  ["断电恢复", "归档目录使用双份备份", "之前的断电恢复方案是怎样的？"],
  ["Boreal", "迁移窗口为周三晚上", "咱们给Boreal定的迁移窗口是什么时候"],
  ["仓库权限", "提交前凭据检查不可跳过", "仓库权限相关的检查有哪些？"],
];
const { db } = openGovernanceDb(":memory:");
const owner = { principalId: "one", scopeId: "scope", now: Date.now() };
const destination = { provider: "fake-local", modelId: "local", slotName: "router", baseUrl: "http://127.0.0.1:9" };
try {
  db.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json)
    VALUES('scope',1,1,'["one","two"]');
    INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('fixture','trace','ACTIVE')`);
  const grant = (domain: string) => grantSourceRead(db, { ...owner, sourceType: "memory",
    resourceId: "memory:" + domain, operations: ["read"] });
  grant("default");
  const revoked = grant("private");
  function seed(id: string, title: string, body: string, domain = "default", principalId = "one") {
    assert.equal(upsertMemoryNote(db, { ...owner, principalId, noteId: id, title, body, domain, tier: "L2",
      operator: true }).quarantined, false);
  }
  for (const [title, body] of [...samples, ...heldOut]) seed(title!, title!, body!);
  seed("noise", "项目资料", "之前项目需要什么限制，请帮我核对一下。");
  seed("other", "Quartz", "other principal", "default", "two");
  seed("hidden", "Quartz", "private marker", "private");
  revokeSourceReadGrant(db, { grantId: revoked.grant_id, now: owner.now, reason: "fixture" });
  const find = (query: string) => recallMemory(db, { ...owner, query }).items.map(i => i.noteId);
  for (const group of [samples, heldOut]) {
    for (const [target, , query] of group) assert.equal(find(query!)[0], target, query);
  }
  for (const q of ["请帮我看看这个项目有哪些？", "明天的天气怎么样？", "!!!", "无关的火星勘测","项目","需要"]) assert.deepEqual(find(q), [], q);
  assert.deepEqual(find("Quartz"), ["Quartz"]);
  const go = memoryQuery("Go");
  for (const title of ["Cargo", "gold", "Go2", "2go", "govern"]) assert.equal(go.score(title, title, false), 0, title);
  for (const title of ["学习Ｇｏ语言", "Cargo / Go", "go-kit", "go.mod", "go_test"]) assert.equal(go.score(title, "", false), 5000, title);
  assert.equal(memoryQuery("go kit").score("cargo kitten", "", false), 0);
  assert.equal(memoryQuery("go kit").score("go kit2", "", false), 15);
  seed("cargo", "Cargo", "构建工具");
  assert.deepEqual(find("Go"), []);
  seed("golang", "开发语言", "采用Go开发");
  assert.deepEqual(find("Go 语言"), ["golang"]);
  assert.equal(db.prepare("SELECT recall_count FROM memory_notes WHERE note_id='cargo'").get()?.recall_count, 0);
  const allow = (id: string) => grantModelDisclosure(db, { ...owner, ...destination, sourceType: "memory", sourceId: "memory:" + id });
  const ref = (fromNoteId: string, toNoteId: string) => addMemoryReference(db, { fromNoteId, toNoteId });
  grant("work");
  seed("anchor", "Polaris", "入口");
  seed("peer", "同域", "同域内容");
  seed("remote", "异域", "其他内容", "work");
  ref("anchor", "peer");
  ref("anchor", "remote");
  ref("anchor", "hidden");
  const scoped = (domain?: string) => recallMemory(db, { ...owner, domain, query: "Polaris" })
    .items.map(i => i.noteId).sort();
  assert.deepEqual(scoped(), ["anchor", "peer", "remote"]);
  assert.deepEqual(scoped("work"), []);
  assert.deepEqual(scoped("default"), ["anchor", "peer"]);
  seed("short", "运维", "先查库再核对");
  assert.deepEqual(find("查库"), ["short"]);
  assert.deepEqual(find("查表"), []);
  seed("root", "Albatross", "入口");
  allow("root");
  // The router defaults to "default" even if the destination can receive a linked work note.
  allow("remote");
  ref("root", "remote");
  ref("root", "hidden");
  ref("root", "other");
  seed("denied", "Albatross", "not disclosed");
  ref("root", "denied");
  allow("hidden");
  for (let i = 0; i < 24; i++) {
    const id = "neighbor" + i;
    seed(id, "邻居".repeat(70), "独立内容".repeat(i === 0 ? 200 : 30));
    allow(id);
    ref("root", id);
    ref(id, "root");
  }
  const { memoryRecallTool } = createDelegatedTools({ govDb: db, getRuntimeEpoch: () => "fixture",
    resolveScopeId: () => owner.scopeId, egressPolicy: { stage: 3 }, resolveWorkspaceDestination: () => ({
      ...destination, outboundAuthorized: true }), smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "test@local.test" } },
    () => owner, () => owner.now);
  const response = await memoryRecallTool.execute({ query: "Albatross" }, { conversationId: 1 } as never, {} as never);
  const block = response.output?.[0];
  assert.ok(block);
  assert.ok(block.type === "text");
  const items: RecalledMemoryItem[] = JSON.parse(block.text).items;
  assert.equal(items.length, 8);
  assert.equal(items[0]?.noteId, "root");
  assert.ok(items.slice(1).every(item => item.noteId.startsWith("neighbor") && item.hop === 1));
  assert.ok(items.every(item => item.body.length <= 600 && item.title.length <= 120));
  assert.ok(items.reduce((n, item) => n + item.body.length, 0) <= 2400);
  assert.ok(Buffer.byteLength(block.text) <= 16384);
  const ids = items.map(item => item.noteId).sort();
  assert.deepEqual(listConversationSources(db, "fixture", "1").map(s => s.source_id.slice(7)).sort(), ids);
  assert.equal(db.prepare("SELECT recall_count FROM memory_notes WHERE note_id='remote'").get()?.recall_count, 1);
  const returned = db.prepare(`SELECT note_id FROM memory_notes WHERE recall_count>0 AND
    (note_id IN ('root','other','denied','hidden') OR note_id LIKE 'neighbor%') ORDER BY note_id`).all();
  assert.deepEqual(returned.map(r => r.note_id), ids);
  seed("undisclosed", "查库", "查库");
  // Sparse Chinese hits must not require disclosure checks on every unrelated note.
  for (const size of [100, 2000]) {
    db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<${size})
      INSERT OR IGNORE INTO memory_notes(note_id, principal_id, scope_id, domain, tier, title, body,
        version, content_digest, quarantined, quarantine_reasons_json, created_at, updated_at)
      SELECT 'bulk'||i,'one','scope','default','L2','备份记录'||i,'正常完成',1,'fixture',0,'[]',1,1 FROM n`);
    db.exec(`INSERT INTO memory_notes_fts(note_id,title,body)
      SELECT note_id,title,body FROM memory_notes WHERE note_id LIKE 'bulk%'
      AND note_id NOT IN (SELECT note_id FROM memory_notes_fts)`);
    let checks = 0;
    const times = [];
    for (let i=0; i<4; i++) {
      checks = 0;
      const start = performance.now();
      const hits = recallMemory(db, { ...owner, domain: "default", query: "查库", forModel: true, limit: 1,
        canDisclose: note => { checks++; return note.note_id === "short"; } });
      times.push(performance.now()-start);
      assert.deepEqual(hits.items.map(row => row.noteId), ["short"]);
    }
    console.log("sparse recall", size, "median ms", times.slice(1).sort((a,b)=>a-b)[1], "checks", checks);
    assert.equal(checks, 2);
    assert.equal(db.prepare("SELECT recall_count FROM memory_notes WHERE note_id='undisclosed'").get()?.recall_count, 0);
  }
  db.exec("UPDATE scopes SET cancelled=1");
  assert.deepEqual(find("Quartz"), []);
  console.log("PASS E02-E04 top1 4/4 + held-out 4/4, unrelated 0/6, 8 returned and registered, zero hidden");
} finally { db.close(); }
