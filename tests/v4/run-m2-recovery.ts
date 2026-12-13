import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { archiveCapture, archivePath, parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { createVaultWriter, ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createWikiStore } from "../../src/capabilities/cognitive/wiki-store.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { createWikiRevisions } from "../../src/governance/wiki-revisions.ts";
import { createCognitiveDisclosure, triageDigest } from "../../src/runtime/cognitive-disclosure.ts";
import { createWikiCompiler } from "../../src/runtime/wiki-compiler.ts";
import { createWikiReview } from "../../src/runtime/wiki-publication.ts";

const owner = { principalId: "recovery-owner", scopeId: "recovery-scope", vaultBinding: "recovery-vault" };
const original = "# Solstice\nSolstice records are handwritten.\n";
const body = "Solstice observations include heliographs.";
const manual = "# Solstice\nUnrelated manual edit.\n";
const cuts = ["before-write", "after-write", "before-commit", "after-commit", "before-enqueue", "after-enqueue"] as const;
type Cut = typeof cuts[number];

function open(dir: string, stopAt?: Cut) {
  const dataDir = join(dir, "data");
  const root = join(dir, "vault");
  const { db } = openGovernanceDb(join(dataDir, "recovery.sqlite"));
  const record = (value: string) => appendFileSync(join(dir, "effects"), value + "\n");
  // The parent signals only its own child. Wait synchronously at the boundary:
  // neither a JS exception nor a clean DB close may substitute for a hard kill.
  function barrier(point: Cut) {
    if (point !== stopAt) return;
    writeSync(1, point + "\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);
    throw new Error("parent failed to stop writer");
  }
  // Connection-local observers only. The first is inside the final SQLite
  // statement; the second is in a separate statement AFTER its commit and
  // BEFORE the notification ledger insert. No production failure switches.
  if (stopAt === "before-commit" || stopAt === "after-commit") {
    db.function("test_stop", () => { barrier(stopAt); return null; });
    db.exec(stopAt === "before-commit"
      ? "CREATE TEMP TRIGGER stop_apply BEFORE UPDATE OF status ON wiki_revisions " +
        "WHEN OLD.status='WRITING' AND NEW.status='APPLIED' BEGIN SELECT test_stop(); END"
      : "CREATE TEMP TRIGGER stop_notify BEFORE INSERT ON wiki_revision_events " +
        "WHEN NEW.event='wiki_proposal_updated' BEGIN SELECT test_stop(); END");
  }
  const activeRoot = () => root;
  const guard = (text: string) => assert.ok(scanMemoryText(text, { capacityChars: 256 * 1024 }).clean);
  const disk = createVaultWriter({ activeRoot, dataDir, auditDenial: code => assert.fail(code), zone: "UTC" });
  const writer: typeof disk = {
    ...disk,
    write(input) {
      const target = input.relPath.startsWith("wiki/topics/");
      if (target) barrier("before-write");
      const result = disk.write(input);
      if (input.relPath.startsWith("wiki/")) record(input.relPath);
      if (target) barrier("after-write");
      return result;
    },
  };
  // Synthetic destination identity for local disclosure checks. No provider
  // request or live host: all publication, storage and recovery code is real.
  const host = { govDb: db, config: { modelSlots: [
    { slotName: "worker", provider: "synthetic", modelId: "fixture", baseUrl: "http://127.0.0.1:9", outboundAuthorized: true },
  ] } } as unknown as Parameters<typeof createCognitiveDisclosure>[0];
  const disclosure = createCognitiveDisclosure(host, owner, "worker", activeRoot, guard);
  const knowledge = createWikiStore({ db, owner, root, writer, guard, zone: "UTC", disclosure, mayDisclose: disclosure.mayDisclose });
  const review = createWikiReview({ db, owner, root, knowledge, disclosure, emit: id => {
    barrier("before-enqueue");
    // The SSE queue is process-local until this synchronous turn returns.
    const notice = "notify " + id;
    barrier("after-enqueue");
    record(notice);
  } });
  return { db, root, dataDir, writer, knowledge, disclosure, review };
}

function seed(dir: string, existing: boolean) {
  const { db, root, dataDir, writer, knowledge, disclosure } = open(dir);
  try {
    mkdirSync(root);
    ensureVaultStructure(root, dataDir);
    db.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES(?,1,1,?)")
      .run(owner.scopeId, JSON.stringify([owner.principalId]));
    if (existing) writeFileSync(join(root, "wiki/topics/Solstice.md"), original);
    const store = createCognitiveStore(db);
    const entry = parseCaptureBatch(body)[0]!;
    const { item } = store.enqueue(owner, { ...entry, kind: "text" });
    const id = item.item_id;
    const get = () => store.getItem(owner, id)!;
    const path = archivePath(item, sha256Hex(body), "UTC");
    assert.ok(store.updateItem(owner, id, "QUEUED", "FETCHING", { raw_rel_path: path, fetched_at: Date.now() }));
    archiveCapture(root, writer, get(), false, "UTC");
    assert.ok(store.updateItem(owner, id, "FETCHING", "TRIAGING", { capture_text: null }));
    disclosure.capture(get(), knowledge.read(path + "/source.md").contentDigest);
    assert.ok(store.updateItem(owner, id, "TRIAGING", "LINKING", { verdict: "worth_reading",
      triage_json: JSON.stringify({ verdict: "worth_reading", takeaways: [body] }), critique_json: "{}" }));
    disclosure.record("triage", id, triageDigest(get()));
    assert.ok(store.updateItem(owner, id, "LINKING", "READY", { connections_json: "[]" }));
    const prepared = createWikiCompiler({ db, owner, knowledge, disclosure }).prepare(get(), body);
    const row = prepared.propose((existing ? original : "# Solstice\n") + body + "\n");
    assert.equal(row.status, "PENDING");
    assert.equal(row.base_content_sha256, existing ? sha256Hex(original) : null);
    if (existing) assert.equal(row.target_rel_path, "wiki/topics/Solstice.md");
    assert.ok(row.proposed_content.includes(body));
    return row;
  } finally { db.close(); }
}

async function interrupt(dir: string, id: string, cut: Cut) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--writer", dir, id, cut],
    { stdio: ["ignore", "pipe", "inherit"], timeout: 45_000 });
  let message = "";
  child.stdout.setEncoding("utf8").on("data", chunk => {
    message += chunk;
    if (message === cut + "\n") child.kill("SIGKILL");
  });
  const [code, signal] = await once(child, "close");
  assert.equal(message, cut + "\n", "writer did not reach " + cut);
  assert.equal(code, null);
  assert.equal(signal, "SIGKILL");
}

async function scenario(existing: boolean, cut: Cut, edited = false) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "aegis-m2-recovery-"));
  try {
    const row = seed(dir, existing);
    const { proposal_id: id, target_rel_path: target, proposed_content: candidate } = row;
    const filename = join(dir, "vault", target);
    await interrupt(dir, id, cut);
    assert.equal(existsSync(filename) ? readFileSync(filename, "utf8") : null,
      cut === "before-write" ? existing ? original : null : candidate);
    if (edited) writeFileSync(filename, manual);
    // Reopen on disk twice; check on each restart, not just in-memory retries.
    for (let attempt = 0; attempt < 2; attempt++) {
      const { db, root, review, knowledge } = open(dir);
      try {
        const status = () => createWikiRevisions(db).get(owner, id)!.status;
        const notifications = () => db.prepare("SELECT count(*) AS n FROM wiki_revision_events " +
          "WHERE proposal_id=? AND event='wiki_proposal_updated'").get(id)!.n;
        if (!attempt) {
          assert.equal(status(), cut === "after-commit" || cut.endsWith("-enqueue") ? "APPLIED" : "WRITING");
          assert.equal(notifications(), 0);
        }
        review.recover();
        assert.equal(status(), edited ? "UNKNOWN" : "APPLIED");
        if (edited) {
          assert.equal(review.review(id), null);
          assert.throws(() => review.apply(id, row.fingerprint), /wiki_revision_unknown/);
        } else {
          assert.equal(review.apply(id, row.fingerprint)?.status, "APPLIED");
          assert.equal(db.prepare("SELECT count(*) AS n FROM wiki_index_docs WHERE rel_path=? AND digest=?")
            .get(target, row.candidate_sha256)!.n, 1);
          const search = knowledge.search("heliographs");
          assert.equal(search.coverage.indexLag, false);
          assert.deepEqual(search.hits.map(hit => hit.path), [target]);
        }
        assert.equal(notifications(), 1);
        assert.deepEqual(readdirSync(join(root, "_conflicts")), []);
        assert.equal(readFileSync(filename, "utf8"), edited ? manual : candidate);
        const link = "[[" + target.slice("wiki/topics/".length, -3) + "]]";
        assert.equal(readFileSync(join(root, "wiki/index.md"), "utf8"),
          "# Wiki index\n" + (edited ? "" : "- " + link + " " + body + "\n"));
        const log = readFileSync(join(root, "wiki/log.md"), "utf8").trimEnd().split("\n");
        assert.equal(log.length, edited ? 1 : 2);
        if (!edited) assert.ok(log[1]!.endsWith(" → " + link + " (" + id + ")"));
        assert.deepEqual(readFileSync(join(dir, "effects"), "utf8").trimEnd().split("\n"),
          [target, ...edited ? [] : ["wiki/index.md", "wiki/log.md"], "notify " + id]);
        assert.equal(db.prepare("PRAGMA integrity_check").get()!.integrity_check, "ok");
        assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      } finally { db.close(); }
    }
    console.log("PASS E07", existing ? "replace" : "create", cut, edited ? "UNKNOWN" : "APPLIED");
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); }
}

if (process.argv[2] === "--writer") {
  const id = process.argv[4]!;
  const { review } = open(process.argv[3]!, process.argv[5] as Cut);
  const approval = review.review(id);
  assert.ok(approval?.canApply && approval.reviewDigest);
  review.apply(id, approval.reviewDigest);
  assert.fail("publication unexpectedly finished before interruption");
} else {
  for (const existing of [true, false]) {
    for (const cut of cuts) await scenario(existing, cut);
    await scenario(existing, "after-write", true);
  }
}
