// R06: one real archived item, an independent read-only report, then a separately authorized M2 review.
// The local model suggests a stop. It cannot create a task, determine provenance or approve the revision.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startFakeModelServer } from "../fakes/client.ts";
import { eventually, router, startCognitiveFixture, triage, worker } from "../fakes/cognitive-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

type Host = Awaited<ReturnType<typeof startCognitiveFixture>>;
const existing = process.argv[2] === "--existing";
assert.deepEqual(process.argv.slice(2), existing ? ["--existing"] : []);
const previous = "---\r\ncustom-field: intact\r\n---\r\n# Cobalt\r\nCobalt 3.6 supports Linux.\r\nUnrelated notes: 原始项目记录。\r\n";
const oldTarget = "wiki/topics/Cobalt.md";
const statement = "Cobalt 3.7 supports Linux.";
const question = "Which platform does the Cobalt 3.7 announcement name?";
const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const root = realpathSync(mkdtempSync(join(tmpdir(), "m3-isolation-")));
const data = join(root, "data");
const vault = join(root, "Vault");
const proposals = "/wiki/proposals";
const items = "/cognitive/items/";
mkdirSync(vault);

async function request(api: Host, route: string, body?: object, status = 200) {
  const response = await api.call(route, body);
  assert.equal(response.status, status, route + " HTTP " + response.status);
  assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/i);
  const result = await response.json();
  assert.equal(result.ok, status < 300, route);
  return result;
}

async function finishedItem(api: Host, id: string) {
  return eventually(async () => {
    const { item } = await request(api, items + id);
    assert.notEqual(item.status, "FAILED", "archive or compile failed");
    return item.status === "READY" && !item.compileRequested && item;
  });
}

// Read independent stores, not just the UI projection. Database access is read-only and scoped to this fixture.
function durable() {
  const db = new DatabaseSync(join(data, "aegis-gov.sqlite"), { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const count = (table: string) => db.prepare("SELECT count(*) n FROM " + table).get()!.n;
    return {
      notes: db.prepare("SELECT note_id,version,content_digest,deleted_at FROM memory_notes ORDER BY note_id").all(),
      related: [count("memory_refs"), count("memory_tombstones"), count("memory_dreaming_suggestions"),
        count("dreaming_proposals"), count("proposals")],
      legacy: count("wiki_proposals"),
      revisions: db.prepare("SELECT origin_kind,origin_id,proposal_id,status FROM wiki_revisions").all().map(r => ({ ...r })),
      events: db.prepare("SELECT event FROM wiki_revision_events ORDER BY event").all().map(r => r.event),
      tasks: db.prepare("SELECT task_id,revision,status,report_json IS NOT NULL AS report,pi_task_id IS NOT NULL AS pi FROM research_tasks")
        .all().map(r => ({ ...r })),
      fees: db.prepare("SELECT b.state,b.actual_mu FROM research_steps s LEFT JOIN budget_reservations b ON b.request_id=s.request_id WHERE s.kind='model'")
        .all().map(r => ({ ...r })),
      evidence: db.prepare("SELECT source_id,version_id,content_sha256 FROM research_snapshots").all().map(r => ({ ...r })),
    };
  } finally { db.close(); }
}

// E06 publishes a third, version-specific receipt. Derive its identity from the
// actual target and the current Vault version, never from the event under test.
function publication(id: string, path: string, status: "PENDING" | "APPLIED") {
  const db = new DatabaseSync(join(data, "aegis-gov.sqlite"), { readOnly: true });
  try {
    const rows = db.prepare('SELECT r.status, r.base_content_sha256 AS base, r.candidate_sha256 AS candidate, ' +
      'r.fingerprint, r.proposed_content AS body, v.version_id AS version, v.digest, v.file_id AS file ' +
      'FROM wiki_revisions r LEFT JOIN vault_versions v ON v.principal_id=r.principal_id ' +
      "AND v.scope_id=r.scope_id AND v.vault_binding=r.vault_binding AND v.path=r.target_rel_path AND v.kind='file' " +
      'AND v.current=1 WHERE r.proposal_id=? AND r.target_rel_path=?').all(id, path);
    assert.equal(rows.length, 1);
    const row = rows[0]!;
    assert.equal(row.status, status);
    assert.equal(row.base, existing ? digest(previous) : null);
    assert.match(String(row.fingerprint), /^[a-f0-9]{64}$/);
    assert.equal(digest(String(row.body)), row.candidate);
    if (status === "PENDING" && !existing) {
      assert.equal(row.version, null);
    } else if (status === "PENDING") {
      assert(typeof row.version === "string" && row.version && row.file);
      assert.equal(row.digest, digest(previous));
      assert.equal(readFileSync(join(vault, path), "utf8"), previous);
    } else {
      assert(typeof row.version === "string" && row.version && row.file);
      const actual = digest(readFileSync(join(vault, path)));
      assert.equal(row.digest, actual);
      assert.equal(row.candidate, actual);
    }
    return { version: row.version, fingerprint: row.fingerprint, candidate: row.candidate };
  } finally { db.close(); }
}

// Include metadata to detect an identical-content rewrite on duplicate approval.
function files(directory = vault) {
  const result: Record<string, string> = {};
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      for (const [name, hash] of Object.entries(files(path))) result[entry.name + "/" + name] = hash;
    } else {
      assert(entry.isFile() && /\.(?:json|md)$/.test(entry.name), "unexpected fixture output");
      const stat = statSync(path, { bigint: true });
      result[entry.name] = [stat.ino, stat.mtimeNs, digest(readFileSync(path))].join(":");
    }
  }
  return result;
}

const fake = await startFakeModelServer(join(root, "model"));
const start = () => startCognitiveFixture(data, vault, fake.baseUrl);
let host: Host | undefined;
try {
  let first = host = await start();
  // Skim archives the original but never auto-compiles it; the absence of a review queue is observable.
  await fake.queue({ watchMarkers: [statement, question], scripts: [
    { kind: "text", modelId: router, text: JSON.stringify({ ...triage("skim"), takeaways: [statement] }) },
  ] });
  const capture = await request(first, "/cognitive/capture-batch", { text: statement }, 202);
  assert.equal(capture.items.length, 1);
  const itemId: string = capture.items[0].id;
  const archived = await finishedItem(first, itemId);
  assert.equal(archived.verdict, "skim");
  assert(archived.source.endsWith("\n\n" + statement + "\n"));
  if (existing) {
    // An independent local edit between archiving and research, never a model write.
    // Starting a fresh host also forces normal discovery and versioning of the old page.
    await first.close();
    host = undefined;
    writeFileSync(join(vault, oldTarget), previous, { flag: "wx" });
    first = host = await start();
    assert.equal(readFileSync(join(vault, oldTarget), "utf8"), previous);
  }
  const before = files();
  const initial = durable();
  assert.equal(initial.legacy, 0);
  for (const values of [initial.revisions, initial.events, initial.tasks, initial.fees, initial.evidence]) {
    assert.equal(values.length, 0);
  }
  assert.deepEqual((await request(first, proposals)).proposals, []);
  assert.equal((await fake.stats()).totalPhysicalRequests, 1);

  const options = await request(first, "/research/options", {});
  const target = options.models.find((m: { slotName: string; modelId: string }) => m.slotName === "router" && m.modelId === router);
  assert.equal(target?.provider, "fake-local");
  await fake.queue({ scripts: [{ kind: "text", modelId: router, text: JSON.stringify({ tool: "finish" }) }] });
  const submitted = await request(first, "/research/create", {
    receipt: randomUUID(), entry: "selection", itemIds: [itemId], pages: [], extraPages: [], urls: [], question,
    tools: ["locate"], maxTools: 3, maxModels: 3, maxCostMu: 20_000, deadlineAt: Date.now() + 300_000,
    slotName: "router", modelId: router, provider: target.provider,
  });
  const ref = { taskId: submitted.task.taskId, revision: submitted.task.revision };
  assert.equal(ref.revision, 1);
  const done = await eventually(async () => {
    const { task } = await request(first, "/research/detail", ref);
    if (task.status === "queued" || task.status === "running") return false;
    assert.equal(task.status, "completed", "read-only announcement research must finish");
    return task;
  });
  assert.equal(done.question, question);
  assert.equal(done.usage.models, 1);
  assert.equal(done.usage.settledMu, 60);
  assert.equal(done.usage.heldMu, 0);
  assert.equal(done.report.claims.length, 1);
  const claim = done.report.claims[0];
  assert.equal(claim.text, statement);
  assert.equal(claim.anchors.length, 1);
  const anchor = claim.anchors[0];
  assert.equal(anchor.basis, "archived_body");
  assert.equal(anchor.startByte, 0);
  assert.equal(anchor.endByte, Buffer.byteLength(statement));
  assert.deepEqual(done.report.checked, [{ kind: "item", id: itemId, versionId: anchor.versionId, coverage: "complete" }]);
  const expected = { ...initial,
    tasks: [{ task_id: ref.taskId, revision: 1, status: "completed", report: 1, pi: 1 }],
    fees: [{ state: "SETTLED", actual_mu: 60 }],
    evidence: [{ source_id: anchor.sourceId, version_id: anchor.versionId, content_sha256: digest(statement) }],
  };
  assert.deepEqual(durable(), expected);
  assert.deepEqual(files(), before);
  await first.close();
  host = undefined;

  const next = host = await start();
  const recovered = (await request(next, "/research/detail", ref)).task;
  assert.equal(recovered.status, "completed");
  assert.deepEqual(recovered.report, done.report);
  assert.deepEqual(recovered.usage, done.usage);
  const located = await request(next, "/research/locate", { ...ref, claimId: claim.claimId, index: 0 });
  assert.equal(located.quote, statement);
  assert.deepEqual(located.anchor, anchor);
  assert.deepEqual(durable(), expected);
  assert.deepEqual(files(), before);
  const completed = await fake.stats();
  assert.equal(completed.totalPhysicalRequests, 2);
  assert.deepEqual(completed.records.map(r => r.model), [router, router]);
  assert(completed.records[1]!.markerHits?.[statement], "model did not receive the authorized archive");
  assert(completed.records[1]!.markerHits?.[question], "model did not receive the research question");
  assert.equal(completed.queuedScripts, 0);

  // Reports are keyed by task + revision, not a write handle. Exercise each distinct report identifier.
  const ids = [ref.taskId, claim.claimId, anchor.sourceId, anchor.versionId];
  assert(ids.every(id => typeof id === "string" && id.length > 0 && id !== itemId));
  assert.equal(new Set(ids).size, 4);
  let refused = 0;
  for (const id of ids) {
    const key = encodeURIComponent(id);
    for (const route of [items + key + "/compile-wiki", ...["review", "rebuild", "apply"].map(a => proposals + "/" + key + "/" + a)]) {
      const body = await request(next, route, {}, 404);
      assert.equal(body.error, "not_found");
      refused++;
    }
    assert.deepEqual(durable(), expected);
    assert.deepEqual(files(), before);
  }
  assert.equal(refused, 16);
  for (const origin of ["ingest", "lint"]) {
    assert.deepEqual((await request(next, proposals + "?origin_kind=" + origin)).proposals, []);
  }
  assert.equal((await fake.stats()).totalPhysicalRequests, 2);
  assert.equal((await request(next, items + itemId)).item.compileRequested, false);

  // Positive control: the independent original follows every M2 step, including explicit review.
  await fake.queue({ scripts: [{ kind: "text", modelId: worker,
    text: JSON.stringify({ content: (existing ? previous : "# Cobalt\n") + statement + "\n", summary: "Cobalt release." }) }] });
  await request(next, items + itemId + "/compile-wiki", {}, 202);
  await finishedItem(next, itemId);
  const pending = (await request(next, proposals + "?status=PENDING&origin_kind=ingest")).proposals;
  assert.equal(pending.length, 1);
  const row = pending[0];
  assert.equal(row.originId, itemId);
  assert.match(row.path, /^wiki\/topics\/[^/\\]+\.md$/);
  if (existing) assert.equal(row.path, oldTarget);
  const route = proposals + "/" + row.id;
  const review = await request(next, route + "/review", {});
  assert.equal(review.proposal.canApply, true);
  assert.equal(review.proposal.status, "PENDING");
  assert(review.proposal.claims.length > 0 && JSON.stringify(review.proposal.quotes).includes(statement));
  assert.equal(review.proposal.sources.length, existing ? 2 : 1);
  const [source, prior] = review.proposal.sources;
  assert.equal(source.basis, "archived_body");
  assert.equal(source.sourceId, anchor.sourceId);
  assert.equal(source.versionId, anchor.versionId);
  assert.equal(typeof review.reviewRef, "string");
  assert.deepEqual(files(), before);
  const candidate = publication(row.id, row.path, "PENDING");
  if (existing) {
    assert.equal(prior.basis, "wiki_file");
    assert.equal(prior.versionId, candidate.version);
    assert.notEqual(prior.sourceId, source.sourceId);
  }
  const approval = { reviewRef: review.reviewRef };
  const applied = await request(next, route + "/apply", approval);
  assert.equal(applied.proposal.status, "APPLIED");
  const committed = files();
  assert.equal(readFileSync(join(vault, row.path), "utf8").split(statement).length - 1, 1);
  assert.equal(readFileSync(join(vault, "wiki/log.md"), "utf8").split(row.id).length - 1, 1);
  assert.notEqual(committed["wiki/index.md"], before["wiki/index.md"]);
  const changed = Object.keys(committed).filter(k => committed[k] !== before[k]).sort();
  assert.deepEqual(changed, ["wiki/index.md", "wiki/log.md", row.path].sort());
  assert(Object.keys(before).every(k => k in committed), "missing original file");
  const published = publication(row.id, row.path, "APPLIED");
  assert.equal(published.fingerprint, candidate.fingerprint);
  assert.equal(published.candidate, candidate.candidate);
  assert.notEqual(published.version, anchor.versionId);
  if (existing) {
    assert.notEqual(published.version, candidate.version);
    const written = readFileSync(join(vault, oldTarget));
    assert.deepEqual(written.subarray(0, Buffer.byteLength(previous)), Buffer.from(previous));
    assert(written.subarray(Buffer.byteLength(previous)).toString().startsWith(statement));
  }
  const final = { ...expected, revisions: [{ origin_kind: "ingest", origin_id: itemId, proposal_id: row.id, status: "APPLIED" }],
    events: ["wiki_proposal_created", "wiki_proposal_updated", "wiki_published:" + published.version] };
  assert.deepEqual(durable(), final);
  assert.deepEqual(await request(next, route + "/apply", approval), applied);
  assert.deepEqual(durable(), final);
  assert.deepEqual(files(), committed);
  assert.deepEqual(publication(row.id, row.path, "APPLIED"), published);
  const revisited = (await request(next, "/research/detail", ref)).task;
  assert.equal(revisited.status, "completed");
  assert.deepEqual(revisited.report, done.report, "independent approval must not replace a research report");
  const stats = await fake.stats();
  assert.deepEqual(stats.records.map(r => r.model), [router, router, worker]);
  assert(stats.records[2]!.markerHits?.[statement], "M2 must compile the archive");
  assert.equal(stats.records[2]!.markerHits?.[question], undefined, "M2 must not compile the report");
  assert.equal(stats.queuedScripts, 0);
  assert.equal(stats.totalPhysicalRequests, 3);
  console.log(JSON.stringify({ id: "R06", status: "PASS", groups: { report: 1, boundary: 1, e06: 1 },
    restart: existing ? 2 : 1, refused, researchWikiWrites: 0, researchProposals: 0, memoryChanges: 0,
    existing,
    chargedResearchMu: 60, physicalRequests: stats.totalPhysicalRequests, approved: 1, publicationEvents: final.events.length, duplicateWrites: 0 }));
} finally {
  try { await host?.close(); } finally {
    try { await fake.stop(); } finally { await rmDirWithRetry(root); }
  }
}
