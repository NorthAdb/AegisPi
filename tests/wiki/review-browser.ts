import { verifyProjectReturn } from "../support/project-viewer.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { clickConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, rmDirWithRetry } from "../support/cli-helpers.ts";
import { eventually, router, startCognitiveFixture, triage, worker } from "../fakes/cognitive-fixture.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-review-")));
const vault = path.join(root, "Vault");
const target = "wiki/topics/Quartz.md";
const previous = "# Quartz\nQuartz 1.0 支持 Linux。\n";
const statement = "Quartz 2.0 支持 Linux。";
mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
writeFileSync(path.join(vault, target), previous);
const decisions = [["Citrine", "reject"], ["Agate", "stale"], ["Jasper", "apply"]] as const;
const base = (topic: string, action: string) =>
  "# " + topic + "\n" + topic + (action === "stale" ? " 1.0 supports Linux.\n" : " 7.3 supports FreeBSD.\n");
for (const [topic, action] of decisions) {
  writeFileSync(path.join(vault, "wiki/topics/" + topic + ".md"), base(topic, action));
}
const fake = await startFakeModelServer(path.join(root, "fake"));
let host: Awaited<ReturnType<typeof startCognitiveFixture>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
const response = (modelId: string, value: unknown) => ({ modelId, kind: "text" as const, text: JSON.stringify(value) });
try {
  host = await startCognitiveFixture(path.join(root, "data"), vault, fake.baseUrl);
  const api = host;
  const draft = (line: string) => response(worker, { content: previous + line + "\n", summary: "Quartz 平台支持" });
  await fake.queue({ scripts: [
    response(router, triage()), response(router, { connections: [{ path: target, evidence: statement, relation: "supports" }] }),
    draft("Quartz 2.0 只支持 Windows。"),
  ] });
  const capture = await api.json("/cognitive/capture-batch", { text: statement });
  const list = async () => (await api.json("/wiki/proposals")).proposals as { id: string; status: string; originId: string }[];
  const first = await eventually(async () => (await list()).find(row => row.originId === capture.items[0].id));
  assert.equal(first.status, "NEEDS_REVIEW");
  // A rejected draft must not hide the archived, independently readable original.
  const project = async (op:string, body:object) => {
    const response = await fetch(api.origin+"/api/projects/"+op,{method:"POST",
      headers:{origin:api.origin,cookie:api.cookie,"content-type":"application/json"},body:JSON.stringify(body)});
    assert.equal(response.status,200);
    return response.json();
  };
  const {projectId} = await project("save",{action:"create",name:"平台验证",goal:"",receipt:"create"});
  const original = await eventually(async () =>
    (await project("search",{kind:"material",exactId:first.originId})).sources[0]);
  assert.ok(original.excerpt.includes(statement));
  assert.ok(!original.excerpt.includes("只支持 Windows"));
  await project("save",{projectId,action:"link",receipt:"link",expectedRevision:1,
    source:{kind:"material",id:original.id,version:original.version}});
  const linked = (await project("detail",{projectId})).project.sources;
  assert.equal(linked.length,1);
  assert.equal(linked[0].version,original.version);
  assert.equal((await list()).find(row=>row.id===first.id)?.status,"NEEDS_REVIEW");
  console.log("PASS NEEDS_REVIEW: original visible and linked, draft excluded");
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  const size = (width: number, height: number) => cdp.send("Emulation.setDeviceMetricsOverride",
    { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  await size(1280, 800);
  const equal = api.cookie.indexOf("=");
  await cdp.send("Network.setCookie", { url: api.origin, name: api.cookie.slice(0, equal),
    value: api.cookie.slice(equal + 1), httpOnly: true });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    const original = window.fetch.bind(window);
    window.reviews = 0; window.writes = 0; window.persisted = false;
    window.fetch = async (url, init) => {
      const path = String(url);
      if (path.endsWith('/review')) window.reviews++;
      if (path.endsWith('/apply')) {
        window.writes++;
        const ref = JSON.parse(init.body).reviewRef;
        if (!ref || [location.href, document.body.innerText, JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
          .some(value => value.includes(ref))) window.persisted = true;
      }
      return original(url, init);
    };
  ` });
  const select = async (selector: string) => {
    await cdp.waitFor("Boolean(document.querySelector(" + JSON.stringify(selector) + "))");
    await clickConsole(cdp, selector);
  };
  const show = (id: string) => select('[data-wiki-proposal="' + id + '"]');
  const review = async () => {
    await select('[data-action="review-wiki-proposal"]');
    await cdp.waitFor("!!document.querySelector('[data-wiki-evidence]')");
  };
  const snap = async (name: string) => {
    assert.equal(await cdp.evalJs("document.documentElement.scrollWidth <= innerWidth"), true);
    if (!process.env.AEGIS_M2_SCREENSHOTS) return;
    const dir = process.env.AEGIS_M2_SCREENSHOTS;
    mkdirSync(dir, { recursive: true });
    const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    writeFileSync(path.join(dir, name + ".png"), Buffer.from(shot.data, "base64"));
  };
  await cdp.send("Page.navigate", { url: api.origin });
  await select('[data-nav-view="approvals"]');
  await select('[data-inbox-tab="proposals"]');
  await show(first.id);
  assert.equal(await cdp.evalJs("window.reviews"), 0);
  await review();
  assert.equal(await cdp.evalJs("!!document.querySelector('[data-action=apply-wiki-proposal]:enabled')"), false);
  await snap("needs-review");
  await fake.queue({ scripts: [draft(statement)] });
  await select("[data-proposal-detail] details[data-rebuild] summary");
  await select('[data-action="rebuild-wiki-proposal"]');
  const next = await eventually(async () => (await list()).find(row => row.status === "PENDING"));
  assert.equal((await list()).find(row => row.id === first.id)?.status, "SUPERSEDED");
  await show(next.id);
  const enabled = "!!document.querySelector('[data-action=apply-wiki-proposal]:enabled')";
  assert.equal(await cdp.evalJs(enabled), false);
  await review();
  await cdp.waitFor(enabled);
  const evidence = await cdp.evalJs<string>("document.querySelector('[data-wiki-evidence]').innerText");
  for (const part of [statement, "Quartz 1.0 支持 Linux。", "适用范围不同"]) assert.ok(evidence.includes(part), part);
  await cdp.waitFor("!document.body.innerText.includes('已请求重新编译')");
  await snap("bilateral");
  await select("[data-wiki-evidence] blockquote summary");
  const location = await cdp.evalJs<string>("document.querySelector('[data-wiki-evidence] details').innerText");
  for (const part of ["UTF-8", "宿主规则", "已定位", "完整"]) assert.ok(location.includes(part), part);
  await select("[data-wiki-evidence] blockquote summary");
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await cdp.evalJs("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  await snap("dark");
  await size(390, 844);
  await snap("mobile");
  await size(1280, 800);
  await show(first.id);
  assert.equal(await cdp.evalJs(enabled), false);
  await show(next.id);
  assert.equal(await cdp.evalJs(enabled), false);
  await review();
  await select('[data-action="apply-wiki-proposal"]');
  await eventually(async () => (await list()).find(row => row.id === next.id)?.status === "APPLIED");
  assert.equal(await cdp.evalJs("window.writes"), 1);
  assert.equal(await cdp.evalJs("window.persisted"), false);
  assert.ok(readFileSync(path.join(vault, target), "utf8").startsWith(previous + statement));
  await select('[data-nav-view="workspace"]');
  const wiki = (await project("search",{kind:"wiki",exactId:target})).sources[0];
  assert.equal(wiki.id,target);
  const detail = async () => (await project("detail",{projectId})).project;
  await project("save",{projectId,action:"link",receipt:"wiki",expectedRevision:(await detail()).revision,
    source:{kind:"wiki",id:target,version:wiki.version}});
  const link = (await detail()).sources.find((s:{id:string})=>s.id===target);
  await select("[data-action=open-topics]");
  await select("[data-project-id]");
  await verifyProjectReturn(cdp,link.linkId,"document.querySelector('[data-vault-browser]')?.innerText.includes('Quartz 2.0 支持 Linux')");
  await snap("applied-return");
  assert.ok(link.activities.some((a:{version:string})=>a.version===next.id));
  await select('[data-nav-view="approvals"]');
  await select('[data-inbox-tab="proposals"]');
  for (const [topic, action] of decisions) {
    const rel = "wiki/topics/" + topic + ".md";
    const filename = path.join(vault, rel);
    const original = base(topic, action);
    const addition = topic + (action === "stale" ? " 2.0 supports Linux." : " 8.4 supports FreeBSD.");
    assert.equal(readFileSync(filename, "utf8"), original);
    await fake.queue({ scripts: [
      response(router, { ...triage(), takeaways: [addition] }),
      response(router, { connections: [{ path: rel, evidence: addition, relation: "supports" }] }),
      response(worker, { content: original + addition + "\n", summary: topic }),
    ] });
    const input = await api.json("/cognitive/capture-batch", { text: addition });
    const row = await eventually(async () => {
      const item = (await api.json("/cognitive/items/" + input.items[0].id)).item;
      if (item.status === "FAILED" || item.errorCode) {
        throw new Error(JSON.stringify([topic, item.status, item.errorCode, (await fake.stats()).queuedScripts]));
      }
      return (await list()).find(p => p.originId === item.id);
    });
    assert.equal(row.status, "PENDING");
    await show(row.id);
    await review();
    await cdp.waitFor(enabled);
    if (action === "stale") {
      // Unlike an isolated hand edit, this page is also an upstream source
      // of another linked page. Verify that precondition independently.
      const db = new DatabaseSync(path.join(root, "data/aegis-gov.sqlite"), { readOnly: true });
      try {
        const links = db.prepare("SELECT child.path AS child, parent.path AS parent FROM vault_versions child " +
          "JOIN json_each(child.parents_json) refs JOIN vault_versions parent ON refs.value=parent.version_id " +
          "WHERE child.current=1 AND child.path IN (?,?)").all(row.id, target);
        assert.ok(links.some(l => l.child === target && l.parent === rel));
        assert.ok(links.some(l => l.child === row.id && l.parent === target));
        writeFileSync(filename, "# Changed upstream\n");
        await select('[data-action="apply-wiki-proposal"]');
        await eventually(async () => db.prepare("SELECT status FROM wiki_revisions WHERE proposal_id=?")
          .get(row.id)?.status === "SUPERSEDED");
        assert.deepEqual(readdirSync(path.join(vault, "_conflicts")), []);
        assert.equal(readFileSync(filename, "utf8"), "# Changed upstream\n");
        continue;
      } finally { db.close(); }
    }
    if (action === "apply") writeFileSync(filename, "# Manual edit\n");
    await select('[data-action="' + action + '-wiki-proposal"]');
    const expected = action === "reject" ? "REJECTED" : "CONFLICT_SAVED";
    await eventually(async () => {
      const actual = (await list()).find(p => p.id === row.id)?.status;
      if (actual && actual !== "PENDING" && actual !== "WRITING") assert.equal(actual, expected);
      return actual === expected;
    });
    assert.equal(readFileSync(filename, "utf8"), action === "reject" ? original : "# Manual edit\n");
  }
  await select('[data-action="open-wiki-conflict"]');
  await cdp.waitFor("!!document.querySelector('[data-view-panel=workspace]') && document.body.innerText.includes('Jasper 8.4')");
  assert.equal(await cdp.evalJs("window.writes"), 3);
  assert.equal(await cdp.evalJs("window.persisted"), false);
  assert.deepEqual((await project("search",{kind:"wiki",exactId:target})).sources,[]);
  assert.ok(!(await detail()).sources.some((s:{id:string})=>s.id===target));
  console.log(JSON.stringify({ status: "PASS", rebuilt: true, approved: 1, rejected: 1, stale: 1, conflictSaved: 1, referenceInStorage: false }));
} finally {
  await browser?.close();
  await host?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
