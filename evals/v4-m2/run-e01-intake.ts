import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, router, startCognitiveFixture, triage, worker } from "../../tests/v3/cognitive-fixture.ts";
import { answer, benchEnvironment, withScratch } from "../cognitive-bench/support.ts";

import { checkArchive, source, startPublisher, unavailable } from "./run-e01-archive.ts";

// Real capture → worker dispatch via the same-origin API. Only the publisher and model are loopback stand-ins.
await checkArchive();
const { web, publisher, requests } = await startPublisher();
try {
  const outcomes = await withScratch(async root => {
    const verdicts = ["skim", "summary_only", "skip", "must_read", "worth_reading"];
    const results = [];
    for (const verdict of verdicts) {
      const folder = path.join(root, verdict);
      const vault = path.join(folder, "Vault");
      mkdirSync(vault, { recursive: true });
      const fake = await startFakeModelServer(path.join(folder, "model"));
      let host: Awaited<ReturnType<typeof startCognitiveFixture>> | undefined;
      try {
        const api = host = await startCognitiveFixture(path.join(folder, "data"), vault, fake.baseUrl, web,
          { now: Date.UTC(2026, 3, 10, 6) });
        const capture = "/cognitive/capture-batch";
        const detail = "/cognitive/items/";
        const item = async (id: string) => eventually(async () => {
          const { item } = await api.json(detail + id);
          return ["READY", "FAILED"].includes(item.status) && !item.compileRequested && item;
        });
        const proposals = async () => (await api.json("/wiki/proposals")).proposals;
        assert.deepEqual((await api.json("/cognitive/items")).items, []);
        assert.deepEqual(await proposals(), []);
        if (verdict === "skim") {
          for (const endpoint of ["/failed", "/title-only"]) {
            const { items } = await api.json(capture, { text: unavailable + "\n" + web + endpoint });
            assert.equal(items.length, 1);
            const failed = await item(items[0].id);
            assert.equal(failed.status, "FAILED");
            assert.equal(failed.verdict, null);
            assert.equal(failed.triage, null);
            assert.equal(failed.source, null);
            assert.equal(failed.rawPath, null);
            assert.ok(failed.errorCode, "fetch failure is not a skip verdict");
            const refused = await api.call(detail + failed.id + "/compile-wiki", {});
            assert.equal(refused.status, 409);
            assert.equal((await refused.json()).error, "cognitive_item_not_ready");
          }
          assert.equal((await fake.stats()).totalPhysicalRequests, 0);
          assert.deepEqual(await proposals(), []);
        }
        const auto = verdict === "must_read" || verdict === "worth_reading";
        const compile = answer(worker, { content: "# Lumen\n" + source + "\n", summary: "Lumen release." });
        await fake.queue({ watchMarkers: [source], scripts: [
          answer(router, { ...triage(verdict), takeaways: [source] }), ...(auto ? [compile] : []),
        ] });
        // Exercise the manual WeChat-style link, as well as pasted full text for restricted pages.
        const paste = { text: verdict === "skim" ? "微信转发标题\n" + web + "/article" : source };
        const preview = await api.json(capture, { ...paste, preview: true });
        assert.equal(preview.count, 1);
        assert.equal((await fake.stats()).totalPhysicalRequests, 0);
        const { items } = await api.json(capture, paste);
        assert.equal(items.length, 1);
        const received = items[0];
        assert.equal(received.duplicate, false);
        const ready = await item(received.id);
        assert.equal(ready.status, "READY");
        assert.equal(ready.verdict, verdict);
        assert.equal(ready.triage.verdict, verdict);
        assert.equal(ready.sourceKind, "batch_paste");
        assert.ok(ready.source.endsWith("\n\n" + source + "\n"), "archived body must come from article or paste");
        const sourceFile = path.join(vault, ready.rawPath, "source.md");
        const before = readFileSync(sourceFile, "utf8");
        assert.equal(before, ready.source);
        const duplicate = (await api.json(capture, paste)).items;
        assert.equal(duplicate.length, 1);
        assert.equal(duplicate[0].duplicate, true);
        assert.equal(duplicate[0].id, received.id);
        const first = await fake.stats();
        assert.equal(first.queuedScripts, 0);
        assert.deepEqual(first.records.map(r => r.model), auto ? [router, worker] : [router]);
        const firstRows = await proposals();
        // The archived article compiles locally. Explicitly exercise the worker on pasted text too.
        const manualWorker = verdict === "summary_only";
        let explicit = false;
        if (!auto) {
          assert.deepEqual(firstRows, [], "a lower verdict must not force a draft");
          if (verdict === "skim" || manualWorker) {
            explicit = true;
            if (manualWorker) await fake.queue({ scripts: [compile] });
            const triggered = await api.call(detail + received.id + "/compile-wiki", {});
            assert.equal(triggered.status, 202);
            await triggered.json();
            assert.equal((await item(received.id)).status, "READY");
          }
        }
        const final = await fake.stats();
        assert.equal(final.queuedScripts, 0);
        const calls = final.records.map(r => r.model);
        assert.deepEqual(calls, auto || manualWorker ? [router, worker] : [router]);
        const rows = await proposals();
        if (auto || explicit) {
          assert.equal(rows.length, 1, "grounded positive should reach review");
          assert.equal(rows[0].status, "PENDING");
          assert.equal(rows[0].originId, received.id);
          if (auto || manualWorker) assert.ok(final.records[1]!.markerHits?.[source]);
          else assert.ok(rows[0].diff.includes(source), "local draft must retain the archived claim");
        } else {
          assert.deepEqual(rows, []);
        }
        assert.deepEqual(readdirSync(path.join(vault, "wiki/topics")), []);
        assert.equal(readFileSync(sourceFile, "utf8"), before);
        results.push({ verdict, duplicate: duplicate[0].duplicate, automaticWorkerCalls: first.records.length - 1,
          explicit, totalWorkerCalls: calls.length - 1, pending: rows.length });
      } finally {
        try { await host?.close(); } finally { await fake.stop(); }
      }
    }
    return results;
  });
  assert.deepEqual(requests, ["/failed", "/failed", "/title-only", "/article"]);
  console.log(JSON.stringify({ id: "E01", status: "PASS", environment: benchEnvironment(),
    fetchFailures: 2, publisherRequests: requests.length, outcomes }));
} finally {
  publisher.close();
}
