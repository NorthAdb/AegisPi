import assert from "node:assert/strict";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { withScratch } from "../cognition/support.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { classifyVaultPrivacy } from "../../src/governance/vault-privacy.ts";
import { createWikiIndex } from "../../src/capabilities/cognitive/wiki-index.ts";

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

async function measureScale(pageCount: number) {
  return withScratch(async (root) => {
    const folder = path.join(root, "wiki/topics");
    mkdirSync(folder, { recursive: true });
    let corpusBytes = 0;
    for (let i = 0; i < pageCount; i++) {
      const content = [
        `# Topic ${i} · 知识检索与对账`,
        "",
        `## 概述 ${i}`,
        `这是第 ${i} 篇合成测试文档，用于测量版本 22.23.${i % 10} 在 SQLite FTS5 增量索引与微信检索中的读写开销。`,
        "包含中英文混排短词：Go、CI、WAL、Path Jail 与 UTF-8 原文定位。",
        `唯一标记：SCALE_DOC_${i}_TOKEN。`,
        "",
      ].join("\n");
      const file = path.join(folder, `ScaleDoc-${String(i).padStart(3, "0")}.md`);
      writeFileSync(file, content);
      corpusBytes += Buffer.byteLength(content);
    }
    const { db } = openGovernanceDb(path.join(root, "scale.sqlite"));
    const owner = { principalId: "scale", scopeId: "scope:default", vaultBinding: "vault:scale" };
    const wiki = createWikiIndex({
      db,
      root,
      owner,
      guard() {},
      mayDisclose: (text) => classifyVaultPrivacy(text) === "normal",
    });
    const changes = () => Number((db.prepare("SELECT total_changes() AS n").get() as { n: number }).n);
    try {
      const t0 = performance.now();
      const c0 = changes();
      const initial = wiki.reconcile();
      const initMs = Number((performance.now() - t0).toFixed(2));
      const initChanges = changes() - c0;
      assert.equal(initial.replaced, pageCount);
      assert.equal(initial.read, pageCount);

      const t1 = performance.now();
      const c1 = changes();
      const unchanged = wiki.reconcile();
      const unchangedMs = Number((performance.now() - t1).toFixed(2));
      const unchangedChanges = changes() - c1;
      assert.equal(unchanged.replaced, 0);
      assert.equal(unchanged.read, pageCount);
      assert.equal(unchangedChanges, 0);

      const queries = ["微信检索 22.23.5", "SQLite FTS5 WAL", "Go CI", `SCALE_DOC_${Math.floor(pageCount / 2)}_TOKEN`, "不存在的检索词xyz"];
      const queryTimes: number[] = [];
      let truncated = 0, located = 0;
      const c2 = changes();
      db.exec("PRAGMA query_only=ON");
      for (let round = 0; round < 3; round++) {
        for (const q of queries) {
          const qs = performance.now();
          const result = process.argv.includes("--serial") ? wiki.search(q, 5, "manual")
            : await wiki.searchManual(q, 5, () => {});
          queryTimes.push(performance.now() - qs);
          if (result.coverage.truncated) truncated++;
          if (q.startsWith("SCALE_DOC_")) {
            const expected = "wiki/topics/ScaleDoc-" + String(Math.floor(pageCount / 2)).padStart(3, "0") + ".md";
            if (result.hits.some(hit => hit.path === expected)) located++;
          }
        }
      }
      db.exec("PRAGMA query_only=OFF");
      const queryChanges = changes() - c2;
      assert.equal(queryChanges, 0);
      assert.equal(located, 3, "unique marker must reach the correct page in every round");

      // Add 1 page
      const probeFile = path.join(folder, "ScaleProbe.md");
      writeFileSync(probeFile, "# Probe\n增量新增页面 SCALE_PROBE_ADD\n");
      const cAdd = changes();
      const tAdd = performance.now();
      const added = wiki.reconcile();
      const addMs = Number((performance.now() - tAdd).toFixed(2));
      const addChanges = changes() - cAdd;
      assert.equal(added.replaced, 1);

      // Edit 1 page
      writeFileSync(probeFile, "# Probe\n增量更新页面 SCALE_PROBE_EDIT\n");
      const cEdit = changes();
      const tEdit = performance.now();
      const edited = wiki.reconcile();
      const editMs = Number((performance.now() - tEdit).toFixed(2));
      const editChanges = changes() - cEdit;
      assert.equal(edited.replaced, 1);

      // Delete 1 page
      unlinkSync(probeFile);
      const cDel = changes();
      const tDel = performance.now();
      const deleted = wiki.reconcile();
      const delMs = Number((performance.now() - tDel).toFixed(2));
      const delChanges = changes() - cDel;
      assert.equal(deleted.deleted, 1);

      const dbBytes = Number((db.prepare("SELECT SUM(pgsize) AS n FROM dbstat").get() as { n: number }).n);
      const indexBytes = Number((db.prepare(
        "SELECT COALESCE(SUM(pgsize), 0) AS n FROM dbstat WHERE name LIKE 'wiki_index_%'",
      ).get() as { n: number }).n);

      return {
        pages: pageCount,
        corpusBytes,
        dbBytes,
        indexBytes,
        initial: { ms: initMs, read: initial.read, bytes: initial.bytes, sqliteChanges: initChanges },
        unchanged: { ms: unchangedMs, read: unchanged.read, bytes: unchanged.bytes, sqliteChanges: unchangedChanges },
        query: { count: queryTimes.length, truncated, located, p50Ms: percentile(queryTimes, 0.5), p95Ms: percentile(queryTimes, 0.95), ftsWrites: queryChanges },
        add: { ms: addMs, read: added.read, bytes: added.bytes, sqliteChanges: addChanges },
        edit: { ms: editMs, read: edited.read, bytes: edited.bytes, sqliteChanges: editChanges },
        remove: { ms: delMs, read: deleted.read, bytes: deleted.bytes, sqliteChanges: delChanges },
      };
    } finally {
      db.close();
    }
  });
}

const scales = process.argv.includes("--thousand") ? [1000] : [21, 50, 100, 200];
const results = [];
for (const count of scales) results.push(await measureScale(count));
console.log(JSON.stringify({
  status: "PASS",
  mode: process.argv.includes("--serial") ? "serial" : "manual",
  environment: {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    sqlite: process.versions.sqlite,
    cpu: os.cpus()[0]?.model ?? "unknown",
    cores: os.cpus().length,
  },
  results,
}));
