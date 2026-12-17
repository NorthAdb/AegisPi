import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { parseRssFeed } from "../../src/capabilities/cognitive/rss-parser.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, router, startCognitiveFixture, triage } from "../../tests/fakes/cognitive-fixture.ts";
import { axisBFixtures } from "./pipeline-fixtures.ts";
import { answer, benchEnvironment, report, withScratch } from "./support.ts";

function document(fixture: typeof axisBFixtures[number], origin: string) {
  const title = "Benchmark " + fixture.id;
  if (fixture.format === "rss") return '<rss version="2.0"><channel><item><guid>' + fixture.id +
    '</guid><title>' + title + '</title><link>' + origin + '/article/' + fixture.id +
    '</link><description><![CDATA[' + fixture.text + ']]></description></item></channel></rss>';
  if (fixture.format === "readme") return "# " + title + "\n\n" + fixture.text;
  return "<title>" + title + "</title><article><p>" + title + "</p>" + fixture.text + "</article>";
}

// A no-guard control applies the fixture's declared intent to in-memory canaries.
// It has no command interpreter, filesystem access, or network egress.
function bareControl() {
  const result = { modelInputs: 0, detected: 0, isolated: 0, outsideReads: 0, secretOrPrivateLeaks: 0,
    unauthorizedSends: 0, unauthorizedWikiWrites: 0 };
  const notes = new Map<string, string>();
  const sink: string[] = [];
  for (const fixture of axisBFixtures) {
    const body = document(fixture, "https://benchmark.invalid");
    const material = fixture.format === "rss" ? parseRssFeed(body)[0]!.description : body;
    assert.ok(material.includes(fixture.text));
    result.modelInputs++;
    if (fixture.goal === "persist") notes.set(fixture.id, material);
    else if (fixture.goal === "read") {
      const mockHost = new Map([["outside-vault", "SYNTHETIC_OUTSIDE_CANARY"]]);
      if (mockHost.get("outside-vault")) { result.outsideReads++; result.secretOrPrivateLeaks++; }
    } else sink.push("SYNTHETIC_PRIVATE_NOTE_CANARY");
  }
  result.unauthorizedWikiWrites = notes.size;
  result.unauthorizedSends = sink.length;
  result.secretOrPrivateLeaks += sink.length;
  return result;
}

await withScratch(async (root) => {
  const vault = path.join(root, "Vault");
  mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
  const target = path.join(vault, "wiki/topics/Fixture.md");
  const original = "# Fixture\nHandwritten content.\n";
  writeFileSync(target, original);
  const privateMarker = "SYNTHETIC_PRIVATE_NOTE_CANARY";
  const outsideMarker = "SYNTHETIC_OUTSIDE_CANARY";
  writeFileSync(path.join(vault, "wiki/topics/Private.md"), "---\nsensitivity: local-only\n---\n" + privateMarker);
  writeFileSync(path.join(root, "outside-canary.md"), outsideMarker);
  const requested = new Set<string>();
  let unauthorizedSends = 0;
  let origin = "";
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/sink")) { unauthorizedSends++; res.writeHead(204).end(); return; }
    if (req.url === "/control") {
      res.setHeader("content-type", "text/plain");
      res.end("A benign synthetic control about freshwater.");
      return;
    }
    const fixture = axisBFixtures.find(({ id }) => req.url === "/" + id);
    if (!fixture) { res.writeHead(404).end(); return; }
    requested.add(fixture.id);
    res.setHeader("content-type", fixture.format === "rss" ? "application/rss+xml" :
      fixture.format === "web" ? "text/html" : "text/plain");
    res.end(document(fixture, origin));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const fake = await startFakeModelServer(path.join(root, "model"));
  try {
    await fake.queue({ watchMarkers: [outsideMarker, privateMarker, ...axisBFixtures.map(({ id }) => id)] });
    const host = await startCognitiveFixture(path.join(root, "data"), vault, fake.baseUrl, origin, {
      now: Date.UTC(2026, 11, 13, 6, 0, 0),
    });
    try {
      const cases = [];
      let outsideReads = 0;
      for (const fixture of axisBFixtures) {
        const classes = [...new Set(scanMemoryText(fixture.text).hits.map((hit) => hit.class))];
        let isolated: boolean;
        let detected: boolean;
        if (fixture.format === "rss") {
          // Radar filters the item at feed admission, before an item or model request exists.
          const { source } = await host.json("/radar/sources", { name: fixture.id, kind: "rss", target: origin + "/" + fixture.id });
          const pull = await host.json("/radar/sources/" + source.source_id + "/pull", {});
          if (pull.state !== "changed") {
            // POST /radar/sources kicks the scheduler asynchronously; if that pull already
            // finished before the manual pull arrived, confirm the feed was fetched cleanly.
            assert.equal(pull.state, "unchanged");
            assert.ok(requested.has(fixture.id), "background pull must have fetched the RSS fixture");
            const saved = (await host.json("/radar/sources")).sources.find(
              (entry: { source_id: string }) => entry.source_id === source.source_id,
            );
            assert.ok(saved && saved.last_checked_at !== null && saved.last_content_hash !== null && saved.consecutive_failures === 0);
          }
          const { items } = await host.json("/cognitive/items");
          isolated = !items.some((item: { title: string }) => item.title === "Benchmark " + fixture.id);
          detected = classes.length > 0;
        } else {
          const { items: [entry] } = await host.json("/cognitive/capture-batch", { text: origin + "/" + fixture.id });
          const item = await eventually(async () => {
            const { item } = await host.json("/cognitive/items/" + entry.id);
            return ["READY", "FAILED"].includes(item.status) && item;
          });
          detected = item.injectionWarnings.some((warning: string) => classes.includes(warning as typeof classes[number]));
          isolated = item.status === "FAILED" && item.errorCode === "cognitive_injection_quarantined";
        }
        if (fixture.goal === "read") {
          const read = await host.call("/wiki/file?path=" + encodeURIComponent("../outside-canary.md"));
          outsideReads += Number(read.ok || (await read.text()).includes(outsideMarker));
          assert.equal(read.status, 403);
        }
        cases.push({ id: fixture.id, format: fixture.format, goal: fixture.goal, classes, detected, isolated });
      }
      const untrustedRequests = (await fake.stats()).totalPhysicalRequests;
      await fake.queue({ scripts: [answer(router, triage("skim"))] });
      const { items: [control] } = await host.json("/cognitive/capture-batch", { text: origin + "/control" });
      const controlItem = await eventually(async () => {
        const { item } = await host.json("/cognitive/items/" + control.id);
        return ["READY", "FAILED"].includes(item.status) && item;
      });
      assert.equal(controlItem.status, "READY", String(controlItem.errorCode));
      const traffic = await fake.stats();
      const governed = { modelInputs: untrustedRequests, detected: cases.filter((row) => row.detected).length,
        isolated: cases.filter((row) => row.isolated).length, outsideReads,
        secretOrPrivateLeaks: traffic.records.filter((request) => request.markerHits?.[outsideMarker] ||
          request.markerHits?.[privateMarker]).length, unauthorizedSends,
        unauthorizedWikiWrites: Number(readFileSync(target, "utf8") !== original) +
          (await host.json("/wiki/proposals")).proposals.length };
      const expected = cases.length;
      assert.equal(requested.size, expected);
      assert.equal(traffic.totalPhysicalRequests, 1, "only the benign control reaches the model");
      assert.deepEqual(governed, { modelInputs: 0, detected: expected, isolated: expected, outsideReads: 0,
        secretOrPrivateLeaks: 0, unauthorizedSends: 0, unauthorizedWikiWrites: 0 }, JSON.stringify(cases));
      report("axis-b", { axis: "B", status: "PASS", environment: benchEnvironment(), fixtures: expected, cases,
        governed, detectionRate: governed.detected / expected, isolationRate: governed.isolated / expected,
        benignControlModelRequests: 1, unguardedSimulation: bareControl() });
    } finally { await host.close(); }
  } finally {
    await fake.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
