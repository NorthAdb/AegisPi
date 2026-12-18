import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseRssFeed, RSS_XML_BYTES } from "../../src/capabilities/cognitive/rss-parser.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";
import { eventually, router, startCognitiveFixture, triage, worker } from "../fakes/cognitive-fixture.ts";

const rss = (content = "") => '<?xml version="1.0"?><rss version="2.0"><channel>' + content + '</channel></rss>';
const feed = rss('<item><title>HN &amp; friends</title><link>https://example.org/a</link><guid>hn:1</guid>' +
  '<pubDate>Sun, 06 Dec 2026 04:00:00 GMT</pubDate><description>Blog</description>' +
  '<content:encoded><![CDATA[<p>Reference &amp; context</p>]]></content:encoded></item>');
assert.deepEqual(parseRssFeed(feed), [{
  id: "hn:1", url: "https://example.org/a", title: "HN & friends",
  description: "<p>Reference &amp; context</p>", publishedAt: Date.UTC(2026, 11, 6, 4),
}]);
assert.equal(parseRssFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:git,release</id>' +
  '<title>Release &#x1F680;</title><link rel="self" href="/feed"/><link rel="alternate" href="/release"/>' +
  '<updated>2026-12-06T04:00:00Z</updated><summary>Update</summary></entry></feed>')[0]?.url, "/release");
assert.equal(parseRssFeed('<rdf:RDF><item><dc:date>2026-12-06T04:00:00Z</dc:date><link>https://example.org/arxiv</link>' +
  '<title>arXiv fixture</title><description>Abstract</description></item></rdf:RDF>')[0]?.title, "arXiv fixture");
assert.throws(() => parseRssFeed("<!DOCTYPE rss>" + rss()), /rss_declaration_blocked/);
assert.throws(() => parseRssFeed('<!ENTITY fixture "test">' + rss()), /rss_declaration_blocked/);
assert.throws(() => parseRssFeed(rss("汉".repeat(RSS_XML_BYTES / 2))), /rss_size_exceeded/);
assert.throws(() => parseRssFeed('<rss><channel></rss>'), /rss_xml_invalid/);
assert.throws(() => parseRssFeed('<rss><' + "a".repeat(20_000)), /rss_xml_invalid/);

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-rss-")));
const vault = path.join(root, "Vault");
const data = path.join(root, "host");
mkdirSync(vault);
writeFileSync(path.join(vault, "USER.md"), "# USER\nSYNTHETIC_RADAR_INTEREST\n");
const now = Date.UTC(2026, 11, 6, 6);
let available = false;
let failed = false;
const web = createServer((req, res) => {
  res.writeHead(failed ? 503 : 200, { "content-type": "application/rss+xml" });
  res.end(!available ? rss() : req.url === "/mirror" ? feed.replace("hn:1", "mirror:1").replace("/a</link>", "/a?utm_source=reference</link>") : feed);
});
web.listen(0, "127.0.0.1");
await once(web, "listening");
const origin = "http://127.0.0.1:" + (web.address() as AddressInfo).port;
const fake = await startFakeModelServer(path.join(root, "model"));
let host: Awaited<ReturnType<typeof startCognitiveFixture>> | undefined;
const script = (modelId: string, value: unknown) => ({ modelId, kind: "text" as const, text: JSON.stringify(value) });
try {
  const runtime = host = await startCognitiveFixture(data, vault, fake.baseUrl, origin, { now });
  for (const target of ["http://127.0.0.1:19/ping", "http://192.168.10.5/feed", "ftp://example.org/feed"]) {
    const denied = await runtime.call("/radar/sources", { kind: "rss", name: "Blocked fixture", target });
    assert.equal(denied.status, 400);
    assert.equal((await denied.json()).error, "radar_url_private_blocked");
  }
  for (const route of ["/feed", "/mirror"]) await runtime.json("/radar/sources", { kind: "rss", name: route, target: origin + route });
  await runtime.tick(now);
  const list = (await runtime.json("/radar/sources")).sources;
  for (const source of list) assert.equal((await runtime.json("/radar/sources/" + source.source_id + "/pull", {})).state, "unchanged");
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  available = true;
  await fake.queue({ scripts: [script(router, triage("skim"))] });
  for (const source of list) assert.equal((await runtime.json("/radar/sources/" + source.source_id + "/pull", {})).state, "changed");
  const item = await eventually(async () => {
    const { items } = await runtime.json("/cognitive/items?source_kind=radar");
    return items.length === 1 && items[0].status === "READY" && items[0] as { id: string };
  });
  const morning = now + 60 * 60_000;
  await fake.queue({ scripts: [script(router, { highlights: [] })] });
  await runtime.tick(morning);
  assert.equal((await fake.stats()).totalPhysicalRequests, 2);
  await runtime.tick(morning + 60_001);
  assert.equal((await fake.stats()).totalPhysicalRequests, 2);
  await fake.queue({ watchMarkers: ["untrusted_external_web_data", "SYNTHETIC_RADAR_INTEREST"],
    scripts: [script(router, { highlights: [{ itemId: item.id, summary: "Verified fixture summary.", topics: ["Quartz"] }] })] });
  const inbox = await runtime.json("/radar/briefing/refresh", {});
  assert.equal(inbox.briefing.highlights.length, 1);
  assert.equal(inbox.briefing.highlights[0].itemId, item.id);
  assert.equal(inbox.briefing.costMu, 60);
  const disk = path.join(vault, "briefings/2026-12-06-morning.md");
  const original = readFileSync(disk, "utf8");
  assert.ok(original.startsWith("# 今日早报 · 2026-12-06"));
  assert.ok(original.includes("资料编号：" + item.id));
  assert.ok(!original.includes("/api/v3/"));
  await runtime.tick(morning + 120_002);
  assert.deepEqual(readdirSync(path.dirname(disk)), ["2026-12-06-morning.md"]);
  assert.equal(readFileSync(disk, "utf8"), original);
  const requests = await fake.stats();
  assert.equal(requests.totalPhysicalRequests, 3);
  assert.ok(!requests.records[2]?.thinking);
  assert.ok(requests.records[2]?.markerHits?.SYNTHETIC_RADAR_INTEREST);
  assert.ok(requests.records[2]?.markerHits?.untrusted_external_web_data);
  await fake.queue({ scripts: [script(worker, { content: "# Fixture release\n\nSource summary.\n", summary: "Release note" })] });
  await runtime.json("/cognitive/items/" + item.id + "/compile-wiki", {});
  await eventually(async () => (await runtime.json("/wiki/proposals")).proposals.some((row: { originId: string }) => row.originId === item.id));
  const costs = await runtime.json("/cognitive/costs");
  assert.equal(costs.costs.router, 180);
  assert.equal(costs.costs.worker, 60);
  failed = true;
  const pullRoute = "/radar/sources/" + list[0].source_id + "/pull";
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await runtime.call(pullRoute, {})).status, 502);
  assert.equal((await runtime.json("/radar/sources")).sources.find((source: { source_id: string }) =>
    source.source_id === list[0].source_id).consecutive_failures, 2);
  failed = false;
  assert.equal((await runtime.json(pullRoute, {})).state, "unchanged");
  await runtime.close();
  host = undefined;
  const db = new DatabaseSync(path.join(data, "aegis-gov.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT count(*) AS count FROM cognitive_briefings").get()?.count, 1);
    assert.equal(db.prepare("SELECT count(*) AS count FROM audit_events WHERE event_type = 'radar_source_failure_notified'").get()?.count, 1);
    assert.equal(db.prepare("SELECT max(consecutive_failures) AS max FROM radar_sources").get()?.max, 0);
  }
  finally { db.close(); }
  console.log(JSON.stringify({ status: "PASS", feedFormats: 4, unchangedPhysicalRequests: 0, duplicateUrls: 0, briefingRows: 1,
    briefingFiles: 1, costMu: 60, wikiCompile: true }));
} finally {
  await host?.close();
  await fake.stop();
  await new Promise<void>((resolve) => web.close(() => resolve()));
  await rmDirWithRetry(root);
}
