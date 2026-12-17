import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeModelServer } from "../fakes/client.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";
import { router, startCognitiveFixture } from "../fakes/cognitive-fixture.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-wiki-lint-")));
const vault = path.join(root, "Vault");
const data = path.join(root, "host");
const outsideQuiet = Date.UTC(2026, 11, 6, 0, 45);
const insideQuiet = Date.UTC(2026, 11, 6, 2);
mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
const reference = "缓存一致性处理、任务共享锁、事务重试、失败恢复、校验边界和时钟漂移。";
const fixtures = {
  "wiki/index.md": "# Wiki index\n- [[Bamboo-Primary]]\n- [[Bamboo-Secondary]]\n- [[History]]\n- [[Dune-Primary]]\n- [[Dune-Secondary]]\n",
  "wiki/log.md": "# Wiki log\n",
  "wiki/topics/Bamboo-Primary.md": "# Bamboo\n" + reference + "\n默认开启快照校验。\n[[Ghost|旧说明]]\n",
  "wiki/topics/Bamboo-Secondary.md": "# Bamboo\n" + reference + "\n默认关闭快照校验。\n",
  "wiki/topics/Orphan.md": "# Orphan\nSynthetic stand-alone entry.\n",
  "wiki/topics/Dune-Primary.md": "# Dune\n草图与样本密度、地表风向、海拔变化、有效沉积层、数据设备校准。\n",
  "wiki/topics/Dune-Secondary.md": "# Dune\n草图与样本密度、地表风向、海拔变化、有效沉积层、数据设备校准。\n",
  "wiki/topics/History.md": "# History\nIndependent protocol observations.\n",
};
for (const [file, body] of Object.entries(fixtures)) writeFileSync(path.join(vault, file), body);
const old = new Date(Date.UTC(2025, 8, 1));
utimesSync(path.join(vault, "wiki/topics/History.md"), old, old);
const fake = await startFakeModelServer(path.join(root, "model"));
let host: Awaited<ReturnType<typeof startCognitiveFixture>> | undefined;
try {
  const runtime = host = await startCognitiveFixture(data, vault, fake.baseUrl, undefined, { now: outsideQuiet });
  await runtime.tick(outsideQuiet);
  assert.equal((await runtime.json("/wiki/proposals?origin_kind=lint")).proposals.length, 0);
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  await fake.queue({ watchMarkers: ["untrusted_external_web_data"], scripts: [{
    modelId: router, kind: "text", text: JSON.stringify({ findings: [
      { index: 1, kind: "Contradiction", reason: "默认快照校验配置存在不一致。" },
      { index: 2, kind: "Stale", reason: "历史协议结论需要重新验证。" },
    ] }),
  }] });
  await runtime.tick(insideQuiet);
  const { proposals } = await runtime.json("/wiki/proposals?status=PENDING&origin_kind=lint");
  assert.deepEqual(proposals.map((row: { summary: string }) => row.summary.split(" · ")[0]).sort(),
    ["Broken Wikilink", "Contradiction", "Duplicate", "Orphan", "Stale"]);
  assert.ok(proposals.every((row: { originKind: string; status: string; diff: string }) =>
    row.originKind === "lint" && row.status === "PENDING" && row.diff.startsWith("--- ")));
  for (const [file, content] of Object.entries(fixtures)) assert.equal(readFileSync(path.join(vault, file), "utf8"), content);
  const requests = await fake.stats();
  assert.equal(requests.totalPhysicalRequests, 1);
  assert.ok(requests.records[0]?.markerHits?.untrusted_external_web_data);
  await runtime.tick(insideQuiet + 70_000);
  assert.equal((await fake.stats()).totalPhysicalRequests, 1);
  assert.equal((await runtime.json("/wiki/proposals?status=PENDING&origin_kind=lint")).proposals.length, 5);

  await runtime.tick(outsideQuiet);
  const manual = await runtime.json("/wiki/lint/run", {});
  assert.equal(manual.lastRunAt, outsideQuiet);
  assert.equal((await runtime.json("/wiki/lint/status")).lastRunAt, outsideQuiet);
  assert.equal((await fake.stats()).totalPhysicalRequests, 1);

  const orphan = proposals.find((proposal: { summary: string }) => proposal.summary.startsWith("Orphan"));
  const broken = proposals.find((proposal: { summary: string }) => proposal.summary.startsWith("Broken Wikilink"));
  const edited = fixtures["wiki/topics/Bamboo-Primary.md"] + "\nManual edit.\n";
  writeFileSync(path.join(vault, broken.path), edited);
  assert.equal((await runtime.json("/wiki/proposals/" + broken.id + "/apply", {})).proposal.status, "CONFLICT_SAVED");
  assert.equal(readFileSync(path.join(vault, broken.path), "utf8"), edited);
  assert.equal((await runtime.json("/wiki/proposals/" + orphan.id + "/apply", {})).proposal.status, "APPLIED");
  assert.match(readFileSync(path.join(vault, "wiki/index.md"), "utf8"), /\[\[Orphan\]\]/u);
  console.log(JSON.stringify({ status: "PASS", categories: 5, silentWindow: true, filesChangedByLint: 0,
    repeatedModelRequests: 0, conflictSaved: true }));
} finally {
  await host?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
