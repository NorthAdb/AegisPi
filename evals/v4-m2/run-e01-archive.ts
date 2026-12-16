import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { archiveCapture, archivePath, fetchCaptureText, parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { createVaultWriter, ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createCognitiveStore, type CognitiveItem } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { benchEnvironment, withScratch } from "../cognitive-bench/support.ts";

export const source = "Lumen 4.6 supports FreeBSD.";
export const unavailable = "微信收藏：只看得见标题。";

export async function startPublisher() {
  const requests: string[] = [];
  const publisher = createServer((req, res) => {
    requests.push(req.url!);
    const code = req.url === "/failed" ? 503 : 200;
    const body = req.url === "/article" ? "<article>" + source + "</article>" : "";
    res.writeHead(code, { "content-type": "text/html; charset=utf-8" })
      .end("<html><head><title>" + unavailable + "</title></head><body>" + body + "</body></html>");
  });
  publisher.listen(0, "127.0.0.1");
  await once(publisher, "listening");
  const web = "http://127.0.0.1:" + (publisher.address() as AddressInfo).port;
  return { web, requests, publisher };
}

// Narrow E01 assertion: exercise the real fetcher, store and immutable archive.
// This does not test scheduling, model routing, or the application's HTTP service.
export async function checkArchive() {
  const { web, requests, publisher } = await startPublisher();
  try {
    await withScratch(async dir => {
      const root = path.join(dir, "Vault");
      const dataDir = path.join(dir, "data");
      mkdirSync(root);
      mkdirSync(dataDir);
      ensureVaultStructure(root, dataDir);
      const { db } = openGovernanceDb(path.join(dataDir, "aegis-gov.sqlite"));
      try {
        const owner = { principalId: "fixture", scopeId: "scope:default", vaultBinding: "scratch" };
        db.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES(?,1,1)").run(owner.scopeId);
        const store = createCognitiveStore(db);
        const writer = createVaultWriter({ activeRoot: () => root, dataDir, auditDenial: code => assert.fail(code) });
        assert.deepEqual(store.listItems(owner, { limit: 10, offset: 0 }), []);
        const fetchText = (item: CognitiveItem) => fetchCaptureText(item, {
          signal: AbortSignal.timeout(5000), fixture: { loopbackOrigins: [web] },
          guard: text => assert.ok(scanMemoryText(text).clean),
        });
        const forward = (suffix: string) => {
          const entries = parseCaptureBatch("微信转发标题\n" + web + suffix);
          assert.equal(entries.length, 1);
          assert.equal(entries[0]!.title, "微信转发标题");
          assert.equal(entries[0]!.text, null, "the forwarded title is not the article");
          return store.enqueue(owner, { ...entries[0]!, kind: "batch_paste" });
        };
        for (const endpoint of ["/failed", "/title-only"]) {
          const { item } = forward(endpoint);
          await assert.rejects(fetchText(item), /capture_web_unavailable/);
          assert.equal(store.getItem(owner, item.item_id)?.verdict, null);
          assert.deepEqual(readdirSync(path.join(root, "raw")), []);
        }
        const { item } = forward("/article?utm_source=wechat#preview");
        const fetched = await fetchText(item);
        assert.equal(fetched.title, "微信收藏：只看得见标题"); // captureTitle stops at the sentence boundary.
        assert.equal(fetched.body, source);
        assert.equal(fetched.hash, createHash("sha256").update(source).digest("hex"));
        const raw = archivePath(item, fetched.hash);
        assert.ok(store.updateItem(owner, item.item_id, "QUEUED", "FETCHING", { raw_rel_path: raw, fetched_at: Date.now(),
          title: fetched.title, content_sha256: fetched.hash, capture_text: fetched.body }));
        const fetchedRow = store.getItem(owner, item.item_id)!;
        archiveCapture(root, writer, fetchedRow);
        const filename = path.join(root, raw, "source.md");
        const bytes = readFileSync(filename);
        assert.ok(bytes.toString("utf8").endsWith("\n\n" + source + "\n"));
        const duplicate = forward("/article");
        assert.ok(duplicate.duplicate);
        assert.equal(duplicate.item.item_id, item.item_id);
        archiveCapture(root, writer, fetchedRow);
        assert.throws(() => archiveCapture(root, writer, { ...fetchedRow, capture_text: unavailable }), /raw_archive_conflict/);
        assert.deepEqual(readFileSync(filename), bytes);
        assert.deepEqual(store.listProposals(owner, null, 10, 0), []);
      } finally { db.close(); }
    });
    // A 503 gets exactly one retry. An empty 200 and a duplicate get none.
    assert.deepEqual(requests, ["/failed", "/failed", "/title-only", "/article"]);
    console.log(JSON.stringify({ id: "E01-archive", status: "PASS", environment: benchEnvironment(),
      unavailable: 2, archived: 1, duplicates: 1, publisherRequests: requests.length, immutable: true }));
  } finally { publisher.close(); }
}

if (import.meta.main) await checkArchive();
