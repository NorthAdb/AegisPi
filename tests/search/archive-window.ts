import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { archiveWindow } from "../../src/capabilities/cognitive/archive-window.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { eventually, router, startCognitiveFixture, triage } from "../fakes/cognitive-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const docs = [{ title: "Citrine", excerpt: "Citrine 4.7.1 enables 支付" }];
const before = "\uFEFF# 起点\r\n## 重名\r\nCitrine\r\n" + "😀中".repeat(1500) + "\r\n# 尾部\r\n## 重名\r\n";
const target = "Citrine 4.7.1 不支持支付，仅适用于 Linux";
const after = "\r\n不适用于其他版本。" + "文".repeat(3000);
const text = before + target + after;
const hit = archiveWindow(text, docs);
const start = Buffer.byteLength(before);
const end = start + Buffer.byteLength(target);
assert.ok(start > 8000 && hit.span.startByte <= start && hit.span.endByte >= end);
assert.equal(hit.basis, "archived_body");
assert.ok(hit.coverage.truncated && !hit.coverage.titleOnly && !hit.coverage.indexLag);
assert.deepEqual(hit.headingPath, ["尾部", "重名"]);
assert.deepEqual(Buffer.from(hit.text), Buffer.from(text).subarray(hit.span.startByte, hit.span.endByte));
assert.ok(hit.text.includes(target + "\r\n不适用于其他版本。"));
assert.ok(Buffer.byteLength(hit.text) <= 3600);
const short = "😀恢复";
const fallback = archiveWindow(short, docs);
assert.equal(fallback.text, short);
assert.deepEqual(fallback.span, { startByte: 0, endByte: 10 });
assert.ok(!fallback.coverage.truncated);
const single = "Google 4 / 7 / 1 " + "甲".repeat(4000) + "仅用Go开发，不含旧版。" + "乙".repeat(5000);
assert.ok(archiveWindow(single, [{ title: "Go", excerpt: "" }]).text.includes("仅用Go开发，不含旧版。"));
const han = "甲".repeat(4000) + "微信检索功能" + "乙".repeat(5000);
assert.ok(archiveWindow(han, [{ title: "消息", excerpt: "微信检索与CI流程" }], "微信").text.includes("微信检索功能"));

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-archive-window-")));
const vault = path.join(root, "Vault");
const topic = "wiki/topics/Citrine.md";
mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
writeFileSync(path.join(vault, topic), "# Citrine\nCitrine 4.7.1\n");
const fake = await startFakeModelServer(path.join(root, "fake"));
let runtime: Awaited<ReturnType<typeof startCognitiveFixture>> | undefined;
try {
  const host = runtime = await startCognitiveFixture(path.join(root, "data"), vault, fake.baseUrl, undefined,
    { now: Date.UTC(2026, 11, 6, 6) });
  const answer = (data: unknown) => ({ modelId: router, kind: "text" as const, text: JSON.stringify(data) });
  const quote = "Citrine 4.7.1 不支持同步。ARCHIVE_TAIL";
  await fake.queue({ watchMarkers: ["ARCHIVE_HEAD", "ARCHIVE_TAIL", "archived_body", "startByte", "truncated"],
    scripts: [answer({ ...triage("skim"), takeaways: ["Citrine"] }),
      answer({ connections: [{ path: topic, relation: "contradicts", evidence: quote }] })] });
  const body = "ARCHIVE_HEAD " + "文".repeat(3100) + " " + quote;
  const { items } = await host.json("/cognitive/capture-batch", { text: body });
  const item = await eventually(async () => {
    const { item } = await host.json("/cognitive/items/" + items[0].id);
    return ["READY", "FAILED"].includes(item.status) && item;
  });
  const stats = await fake.stats();
  assert.equal(stats.totalPhysicalRequests, 2);
  assert.ok(stats.records[0]!.markerHits?.ARCHIVE_HEAD);
  const markers = stats.records[1]!.markerHits!;
  assert.ok(!markers.ARCHIVE_HEAD && markers.ARCHIVE_TAIL && markers.archived_body && markers.startByte && markers.truncated);
  assert.equal(item.status, "READY");
  assert.equal(item.connections[0].evidence, quote);
  console.log(JSON.stringify({ status: "PASS", archivedHitStart: start, exactByteSlice: true,
    physicalRequests: stats.totalPhysicalRequests, tailEvidence: true, longSingleLine: true }));
} finally {
  await runtime?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
