import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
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
import { processPending } from "../../src/governance/project-impacts.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { projectContext } from "../../src/runtime/project-context.ts";
import { createHandoffs } from "../../src/runtime/project-handoff.ts";
import { createResearchEvidence } from "../../src/runtime/research-evidence.ts";
import { createWatchEvidence } from "../../src/runtime/watch-evidence.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { openCognitiveFixture, owner, tokens } from "../fakes/cognitive-fixture.ts";
import { intent, observe } from "../follow/store-fixture.ts";
import { removeTestScratch } from "../support/scratch.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegis-project-sources-"));
const vault = path.join(root, "vault");
mkdirSync(vault);
const server = await startFakeModelServer(path.join(root, "fake"));
type Fixture = Awaited<ReturnType<typeof openCognitiveFixture>>;
type Materials = {derived: string; private: string; local: string; normal: string};
function newWatch(host: Fixture["host"]) {
  const { govDb: db, runtimeEpoch } = host;
  const access = projectSources(host, owner);
  const actor = { ...owner, vaultBinding: access.binding()! };
  const now = Date.now();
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
  return { task, w };
}

async function unknownHistory() {
  const data = path.join(root, "history");
  const home = path.join(root, "watch-vault");
  mkdirSync(home);
  const first = await openCognitiveFixture(data, home, server.baseUrl);
  let eventId: string;
  let projectId: string;
  function assertCards(host: Fixture["host"]) {
    const access = projectSources(host, owner);
    while (processPending(host.govDb, actor => projectSources(host, actor))) { /* drain the isolated queue */ }
    const cards = createProjectStore(host.govDb, () => true, access).get(owner, projectId).impacts;
    assert.deepEqual(cards.map(c => c.quote).sort(), ["Requires JDK 18.0+.", "Requires JDK 19.0+.", "Requires JDK 9.0+."]);
  }
  try {
    const {host} = first;
    const db = host.govDb;
    const access = projectSources(host, owner);
    const { w } = newWatch(host);
    const projects = createProjectStore(db, () => true, access);
    projectId = projects.save(owner, { action: "create", name: "Maple", goal: "", receipt: "create" }).projectId;
    projects.save(owner, { projectId, action: "entries", expectedRevision: 1, receipt: "pin", entries: [
      { kind: "decision", body: "Pin JDK 8", status: "confirmed", origin: "implemented",
        match: { subject: "JDK", aliases: [], type: "locked", value: "8.0", platform: "", channel: "stable" } },
    ] });
    projects.save(owner, { projectId, action: "alerts", expectedRevision: 2, receipt: "on", enabled: true });
    let tick = 0;
    function sample(value: string | null, body?: string) {
      const quote = "Requires JDK " + value + "+.";
      const text = body ?? (value ? quote : "Pending " + tick);
      const now = Date.now() + ++tick * 60_000;
      return observe(db, w, "sample" + tick, { text, coverage: "extracted", now,
        assessment: value ? { status: Number(value) >= 11 ? "met" : "unmet", quote, value,
          startByte: 0, endByte: Buffer.byteLength(quote), reason: "reviewed" } :
          { status: "unknown", value: null, quote: null, startByte: null, endByte: null, reason: "unknown" } }).check;
    }
    sample("8.0");
    const gap = sample(null);
    sample(null);
    const met = sample("18.0");
    const resolve = (id: string) => access.resolve("watch-event", id);
    assert.equal(resolve(met.eventId!)?.automatic, true, "met after two unknown bodies");
    const parent = db.prepare("UPDATE watch_versions SET parent_version_id=? WHERE version_id=?");
    parent.run(gap.versionId, met.versionId);
    assert.equal(resolve(met.eventId!), null, "skipped parent");
    parent.run(met.previousVersionId, met.versionId);
    db.prepare("UPDATE watch_checks SET previous_version_id=NULL WHERE check_id=?").run(gap.checkId);
    assert.equal(resolve(met.eventId!), null, "broken observation chain");
    db.prepare("UPDATE watch_checks SET previous_version_id=? WHERE check_id=?").run(gap.previousVersionId, gap.checkId);
    sample(null);
    assert.equal(resolve(sample("18.0").eventId!), null, "unchanged measurement");
    sample(null, "Requires JDK 19.0+.");
    assert.equal(resolve(sample("19.0").eventId!)?.automatic, true, "confirmed on identical body");
    sample(null);
    const unmet = sample("9.0");
    eventId = unmet.eventId!;
    assert.equal(resolve(eventId)?.automatic, true, "unmet after unknown");
    assertCards(host);
  } finally { await first.close(); }
  const second = await openCognitiveFixture(data, home, server.baseUrl);
  try {
    const access = projectSources(second.host, owner);
    assert.equal(access.resolve("watch-event", eventId)?.automatic, true, "reopen");
    assertCards(second.host);
    const db = second.host.govDb;
    const watches = createWatchStore(db);
    const actor = { ...owner, vaultBinding: access.binding()! };
    const watch = watches.get(actor, String(db.prepare("SELECT watch_id FROM watch_events WHERE event_id=?").get(eventId)?.watch_id))!;
    const now = Date.now() + 30 * 60_000;
    const revised = watches.revise(watch, { ...watch, rule: { ...watch.rule, threshold: "12.0" }, now });
    const quote = "Requires JDK 21.0+.";
    const next = observe(db, revised, "revised", { now, text: quote, coverage: "extracted",
      assessment: { status: "met", quote, value: "21.0", startByte: 0, endByte: quote.length, reason: "reviewed" } });
    assert.equal(access.resolve("watch-event", next.check.eventId!), null, "changed rule");
    console.log("PASS Watch unknown, confirmed, unchanged, broken links, restart, rule edit");
  } finally { await second.close(); }
}
async function checkExports({host, origin}: Fixture, ids: Materials) {
  const db = host.govDb;
  const sources = projectSources(host, owner);
  const actor = {...owner,vaultBinding:sources.binding()!};
  const store = createCognitiveStore(db);
  const raw = (id:string) => store.getItem(actor,id)!.raw_rel_path + "/source.md";
  const {local: localId, derived: derivedId} = ids;
  // A normal document inherits both a restricted parent and an ordinary one.
  const parents = [localId,ids.normal].map(id=>sources.resolve("material",id)!.version);
  observeVaultFile(db,actor,vault,readWorkspaceFile(vault,raw(derivedId)),parents);
  const projects = createProjectStore(db, () => true, sources);
  const {projectId} = projects.save(owner,{action:"create",receipt:"export",name:"离线交接",goal:"仅发送这个目标"});
  const post = (endpoint: string, body: unknown, cookie = "") => fetch(origin+"/api/"+endpoint,{
    method:"POST", headers:{origin,cookie,"content-type":"application/json"}, body:JSON.stringify(body) });
  async function login(token: string) {
    const result = await post("auth/login",{token});
    assert.equal(result.status,200);
    return result.headers.get("set-cookie")!.split(";")[0]!;
  }
  const cookie = await login(tokens.owner);
  const observer = await login(tokens.observer);
  const read = () => projects.get(owner,projectId);
  const baseline = projectContext(read());
  async function check() {
    const detail = read();
    assert.deepEqual(projectContext(detail),baseline);
    for (const principalId of ["owner","observer"]) for (const scopeId of [owner.scopeId,"scope:other"]) {
      if (principalId===owner.principalId && scopeId===owner.scopeId) continue;
      const other = {principalId,scopeId};
      const isolated = createProjectStore(db,()=>true,projectSources(host,other));
      assert.deepEqual(isolated.list(other),[]);
      assert.throws(()=>isolated.get(other,projectId),/project_unavailable/);
    }
    for (const target of ["Editor","Reviewer"]) {
      const plan = {projectId,target,purpose:"review",fields:["goal"],fourLines:false,expectedRevision:detail.revision};
      const preview = await post("projects/handoff",plan,cookie);
      assert.equal(preview.status,200);
      const {text,confirmation} = await preview.json();
      assert.match(text,/仅发送这个目标/);
      assert.doesNotMatch(text,/合成标记|source.md|local-only|private/);
      for (const e of detail.entries) {
        assert.ok(e.linked);
        const denied = await post("projects/handoff",{...plan,fields:["goal",e.entryId]},cookie);
        assert.equal(denied.status,403);
        assert.doesNotMatch(await denied.text(),/合成标记/);
      }
      const copy = {...plan,confirm:confirmation};
      assert.equal((await post("projects/handoff",copy,observer)).status,404);
      assert.equal((await post("projects/handoff",{...copy,scopeId:"scope:other"},cookie)).status,400);
      assert.equal((await (await post("projects/handoff",copy,cookie)).json()).text,text);
    }
  }
  await check();
  for (const id of [derivedId,ids.private,localId]) {
    const item = sources.resolve("material",id);
    assert.ok(item);
    assert.equal(item.automatic,false);
    const excerpt = item.text.match(/合成标记\S+/)![0];
    projects.save(owner,{action:"link",receipt:"export"+id,projectId,expectedRevision:read().revision,
      source:{kind:"material",id,version:item.version},excerpt});
    assert.ok(read().entries.some(e=>e.body===excerpt));
    await check();
  }
  const filename = path.join(vault,raw(localId));
  const bytes = readFileSync(filename);
  const old = read().sources.find(s=>s.id===localId)!;
  // Simulate external loss in this disposable vault. Never use a host write API.
  unlinkSync(filename);
  try {
    assert.equal(sources.resolve("material",localId),null);
    assert.equal(sources.resolve("material",derivedId),null);
    assert.ok(!JSON.stringify(read()).includes(old.linkId));
    assert.doesNotMatch(JSON.stringify(read()),/合成标记本地|合成标记派生/);
  } finally { writeFileSync(filename,bytes,{flag:"wx"}); }
  const restored = sources.resolve("material",localId)!;
  assert.ok(restored);
  assert.ok(!read().sources.some(s=>s.id===localId || s.id===derivedId));
  assert.doesNotMatch(JSON.stringify(read()),/合成标记本地|合成标记派生/);
  projects.save(owner,{action:"link",receipt:"export"+"-renew",projectId,expectedRevision:read().revision,
    source:{kind:"material",id:localId,version:restored.version},excerpt:"合成标记本地"});
  assert.notEqual(read().sources.find(s=>s.id===localId)!.linkId,old.linkId);
  await check();
  console.log("PASS isolated metadata, handoff to two targets, deletion and identical restore");
}
try {
  await unknownHistory();
  let restricted: Materials;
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
    const projects = createProjectStore(db, () => true,access);
    const {projectId} = projects.save(owner,{action:"create",receipt:"local",name:"灰度迁移",goal:"保留旧格式"});
    const read = () => projects.get(owner,projectId);
    const constraint = {kind:"constraint",origin:"personal_judgment",status:"confirmed",body:"保留旧格式"} as const;
    for (let i=3; i<=16; i++) index(i,i===7 ? constraint.body : "记录 "+i);
    const transcript = () => db.prepare("SELECT entry_id,message FROM conversation_messages_fts WHERE conversation_id=? ORDER BY entry_id").all(conversationId);
    const before = transcript();
    assert.equal(before.length,16);
    projects.save(owner,{action:"entries",receipt:"record",projectId,expectedRevision:1,entries:[
      constraint,{kind:"decision",origin:"external_claim",status:"confirmed",body:"立即改仓"}]});
    const phases = projects.save(owner,{action:"create",receipt:"phases",name:"阶段核对",goal:""});
    projects.save(owner,{action:"entries",receipt:"phase-log",projectId:phases.projectId,expectedRevision:1,entries:[
      {...constraint,kind:"decision",origin:"plan",body:"计划部署"},
      {...constraint,kind:"progress",origin:"implemented",body:"完成部署"},
      {...constraint,kind:"decision",body:"决定试运行"},
      {...constraint,kind:"decision",origin:"external_claim",body:"预览宣称可用"}]});
    const phase = projects.get(owner,phases.projectId);
    assert.deepEqual(projectContext(phase,false).entries.map(e=>e.body),["决定试运行"]);
    assert.deepEqual(projectContext(phase).entries.map(e=>e.body).sort(),["决定试运行","完成部署"].sort());
    const phased = createHandoffs()(phase,{projectId:phases.projectId,expectedRevision:2,target:"Editor",purpose:"review",
      fields:phase.entries.filter(e=>e.origin!=="external_claim").map(e=>e.entryId),fourLines:false},"session",now,"fixture");
    assert.match(phased.text,/核实进展\n- 用户记录已实施 · 完成部署\n\n确认决定及原因\n- 用户决定 · 决定试运行\n\n有效限制/);
    assert.match(phased.text,/待核实与下一步\n- 计划 · 计划部署/);
    assert.doesNotMatch(phased.text,/预览宣称可用/);
    const first = projectContext(read());
    assert.equal(first.entries.length,1);
    assert.doesNotMatch(JSON.stringify(first),/立即改仓/);
    const source = {kind:"conversation",id:conversationId,version:initial.version} as const;
    projects.save(owner,{action:"link",receipt:"attach",projectId,expectedRevision:2,source});
    assert.deepEqual(projectContext(read()),first);
    const otherProject = projects.save(owner,{action:"create",receipt:"second",name:"独立项目",goal:""});
    assert.throws(()=>projects.save(owner,{action:"link",receipt:"repeat",projectId:otherProject.projectId,
      expectedRevision:1,source}),/already_linked/);
    const entryId = first.entries[0]!.entryId;
    const handoff = createHandoffs();
    const fields = {projectId,target:"Editor",purpose:"review",fields:[entryId],fourLines:false,expectedRevision:3};
    const old = handoff(read(),fields,"session",now,"fixture");
    assert.doesNotMatch(old.text,/立即改仓/);
    projects.save(owner,{action:"entries",receipt:"revise",projectId,expectedRevision:3,
      entries:[{...constraint,entryId,expectedVersion:1,body:"仅保留只读兼容"}]});
    assert.throws(()=>handoff(read(),{...fields,confirm:old.confirmation},"session",now,"fixture"),/project_changed/);
    const corrected = handoff(read(),{...fields,expectedRevision:4},"session",now,"fixture");
    assert.match(corrected.text,/仅保留只读兼容/);
    assert.doesNotMatch(corrected.text,/保留旧格式|立即改仓/);
    assert.notEqual(projectContext(read()).digest,first.digest);
    assert.deepEqual(transcript(),before);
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

    const { task, w } = newWatch(host);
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
    restricted = {derived:archive("合成标记派生"),private:archive("---\nsensitivity: private\n---\n合成标记私密"),
      local:archive("---\nsensitivity: local-only\n---\n合成标记本地"),normal:archive("合成标记普通")};
    db.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json)
      VALUES('scope:other',1,1,'["owner","observer"]');
      UPDATE scopes SET allowed_principals_json='["owner","observer"]' WHERE scope_id='scope:default'`);
    await checkExports(fixture,restricted);
    db.exec("UPDATE scopes SET cancelled=1");
    assert.equal(access.resolve("material", material), null);
    assert.equal(access.resolve("conversation", conversationId), null);
    db.exec("UPDATE scopes SET cancelled=0");
    assert.equal((await server.stats()).totalPhysicalRequests, 0);
  } finally { await fixture.close(); }
  const detached = await openCognitiveFixture(path.join(root,"data"),vault,server.baseUrl,undefined,{unbound:true,now:Date.now()});
  try {
    const sources = projectSources(detached.host, owner);
    assert.equal(sources.binding(), null);
    assert.equal(sources.resolve("material", restricted.normal), null);
    assert.equal((await server.stats()).totalPhysicalRequests,0);
  } finally { await detached.close(); }
} finally { await server.stop(); }
removeTestScratch(root, "aegis-project-sources-");
console.log("PASS project sources: 5 kinds, pinned messages, local-only, Watch bytes, revoke, zero requests");
