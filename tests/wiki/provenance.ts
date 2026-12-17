import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { archiveCapture, archivePath, parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { createVaultWriter, ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createWikiStore } from "../../src/capabilities/cognitive/wiki-store.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { grantModelDisclosure, revokeModelDisclosureGrant, vaultGrantSourceId } from "../../src/governance/policy.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { vaultSourceAt } from "../../src/governance/vault-ledger.ts";
import { createWikiRevisions } from "../../src/governance/wiki-revisions.ts";
import { createCognitiveDisclosure, triageDigest } from "../../src/runtime/cognitive-disclosure.ts";
import { createWikiCompiler } from "../../src/runtime/wiki-compiler.ts";
import { createWikiReview } from "../../src/runtime/wiki-publication.ts";

const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "aegis-m2-provenance-"));
const dataDir = join(dir, "data"), root = join(dir, "vault");
const target = "wiki/topics/Horizon.md";
const disk = () => readFileSync(join(root, target), "utf8");
const owner = { principalId: "operator", scopeId: "scope:fixture", vaultBinding: "fixture" };
const worker = { slotName: "worker", provider: "synthetic", modelId: "fixture",
  baseUrl: "http://127.0.0.1:9", outboundAuthorized: true };
const guard = (text: string) => assert.ok(scanMemoryText(text, { capacityChars: 256 * 1024 }).clean);
const activeRoot = () => root;
const local = "Horizon 1.0 supports Linux.";
const decision = "Keep the current deployment.";
const record = "project-test: " + JSON.stringify({
  subject: "Horizon", version: "1.0", platform: "Linux", claim: local, project: "研究记录",
  time: "2025-01-01T10:00:00Z", commit: "abc1234", inputSha256: sha256Hex("sample"),
  command: "node verify.ts", environment: "Linux 6.8", exitCode: "0", result: local, resultSha256: sha256Hex(local),
});
const personal = "personal-decision: " + JSON.stringify({
  subject: "Horizon", claim: decision, actor: "Owner", constraint: "Budget", reason: "Review later",
  time: "2025-01-03T10:00:00Z", reviewAt: "2099-01-01T10:00:00Z",
});
const original = "---\ncustom: preserved\n---\n# Horizon\n原始项目记录。\n" + record + "\n" + personal + "\n";

// Each round opens a fresh database connection and disclosure context.
// Only the text values normally supplied by a worker are scripted.
function session<T>(run: (api: ReturnType<typeof fixture>) => T, first = false) {
  const { db } = openGovernanceDb(join(dataDir, "evidence.sqlite"));
  try {
    if (first) {
      db.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES(?,1,1,?)")
        .run(owner.scopeId, JSON.stringify([owner.principalId]));
      mkdirSync(root);
      ensureVaultStructure(root, dataDir);
      writeFileSync(join(root, target), original);
    }
    return run(fixture(db));
  } finally { db.close(); }
}

function fixture(db: DatabaseSync) {
  const store = createCognitiveStore(db);
  const host = { govDb: db, config: { modelSlots: [worker] } } as unknown as Parameters<typeof createCognitiveDisclosure>[0];
  const writer = createVaultWriter({ activeRoot, dataDir, auditDenial: code => assert.fail(code), zone: "UTC" });
  const disclosure = createCognitiveDisclosure(host, owner, "worker", activeRoot, guard);
  const knowledge = createWikiStore({ db, owner, root, writer, guard, disclosure, mayDisclose: disclosure.mayDisclose });
  const open = () => {
    const current = createCognitiveDisclosure(host, owner, "worker", activeRoot, guard);
    const wiki = createWikiStore({ db, owner, root, writer, guard, disclosure: current, mayDisclose: current.mayDisclose });
    const review = createWikiReview({ db, owner, root, knowledge: wiki, disclosure: current, emit() {} });
    return { knowledge: wiki, disclosure: current, review };
  };
  const page = () => vaultSourceAt(db, owner, target)!;
  const grant = (path: string) => {
    const version = vaultSourceAt(db, owner, path)!;
    assert.equal(version.restriction, "private");
    const sourceId = vaultGrantSourceId({ ...owner, ...worker, purpose: "cognitive", relPath: path,
      versionId: version.versionId, digest: version.digest });
    return grantModelDisclosure(db, { ...owner, ...worker, sourceType: "vault_read", sourceId, now: Date.now() }).grant_id;
  };
  function propose(statement: string, body = statement, restricted = false) {
    const { item } = store.enqueue(owner, { ...parseCaptureBatch(body)[0]!, kind: "batch_paste" });
    const id = item.item_id;
    const get = () => store.getItem(owner, id)!;
    const folder = archivePath(item, sha256Hex(body), "UTC");
    assert.ok(store.updateItem(owner, id, "QUEUED", "FETCHING", { raw_rel_path: folder, fetched_at: Date.now() }));
    archiveCapture(root, writer, get(), false, "UTC");
    assert.ok(store.updateItem(owner, id, "FETCHING", "TRIAGING", { capture_text: null }));
    const path = folder + "/source.md";
    const { contentDigest } = knowledge.read(path);
    if (restricted) assert.throws(() => disclosure.capture(get(), contentDigest), /cognitive_disclosure_required/);
    const grantId = restricted ? grant(path) : null;
    const active = open();
    active.disclosure.capture(get(), contentDigest);
    assert.ok(store.updateItem(owner, id, "TRIAGING", "LINKING", { verdict: "worth_reading",
      triage_json: JSON.stringify({ verdict: "worth_reading", takeaways: [statement] }), critique_json: "{}" }));
    active.disclosure.record("triage", id, triageDigest(get()));
    assert.ok(store.updateItem(owner, id, "LINKING", "READY", { connections_json: "[]" }));
    const prepared = createWikiCompiler({ db, owner, knowledge: active.knowledge, disclosure: active.disclosure }).prepare(get(), body);
    assert.equal(prepared.material.target, target);
    assert.equal(prepared.material.previous?.windows[0]!.text, disk());
    assert.equal(prepared.material.source.windows[0]!.text, body);
    assert.ok(!("recordOrigins" in prepared.material));
    const row = prepared.propose(disk() + statement + "\n");
    const view = open().review.review(row.proposal_id);
    assert.ok(view);
    return { row, view, grantId };
  }
  return { db, page, grant, propose, knowledge, open, revisions: createWikiRevisions(db) };
}

try {
  session(({ propose, open }) => {
    const text = "Horizon 3.0 supports Linux.";
    const { row, view } = propose(text, text + "\nDeployment tier: internal preview.");
    assert.equal(row.status, "NEEDS_REVIEW");
    assert.deepEqual(view.gaps, ["qualifier_omitted"]);
    assert.equal(view.reviewDigest, null);
    assert.throws(() => open().review.apply(row.proposal_id, row.fingerprint), /wiki_revision_stale/);
    assert.equal(disk(), original);
  }, true);

  let originalId = "";
  let inheritedGrant = "";
  let prior: { id: string; digest: string } | undefined;
  const statements = ["Horizon 2.0 supports Linux.", "Horizon 1.0 does not support Linux.",
    "Horizon 2.0 does not support Linux."];
  for (const [round, statement] of statements.entries()) {
    session(({ db, grant, page, propose, open, revisions }) => {
      if (prior) {
        const { id, digest } = prior;
        // The new grant authorizes the current file. It does not renew a
        // previous approval; only the exact publication can attest history.
        grant(target);
        assert.equal(revisions.verify(owner, id), false);
        assert.equal(open().review.review(id), null);
        assert.throws(() => open().review.apply(id, digest), /wiki_revision_stale/);
        assert.equal(revisions.appliedEvidence(owner, id, originalId), undefined);
        assert.equal(revisions.appliedEvidence({ ...owner, scopeId: "elsewhere" }, id, page().versionId), undefined);
        assert.ok(revisions.appliedEvidence(owner, id, page().versionId));
      }
      const before = disk();
      const body = round ? statement : "---\nsensitivity: private\n---\n" + statement;
      const { row, view, grantId } = propose(statement, body, !round);
      if (grantId) inheritedGrant = grantId;
      assert.equal(row.status, "PENDING", JSON.stringify({ round, gaps: view.gaps }));
      assert.ok(view.reviewDigest);
      const current = page();
      if (!round) originalId = current.versionId;
      assert.equal(current.parents.length, round);
      const data = revisions.evidence(owner, row.proposal_id)!;
      const snapshot = data.snapshots.find(s => s.basis === "wiki_file")!;
      assert.equal(snapshot.versionId, current.versionId);
      for (const [kind, text, line] of [["project_verified", local, record], ["personal_judgment", decision, personal]]) {
        const matching = view.claims.filter(c => c.origin === kind);
        assert.equal(matching.length, 1);
        const claim = matching[0]!;
        assert.equal(claim.text, text);
        const [anchor] = claim.anchors;
        assert.equal(anchor!.versionId, current.versionId);
        assert.equal(Buffer.from(before).subarray(anchor!.startByte, anchor!.endByte).toString(), line);
        assert.deepEqual((claim.assessment as { originalRecord: unknown }).originalRecord,
          { ...anchor, versionId: originalId });
        assert.equal(Buffer.from(original).subarray(anchor!.startByte, anchor!.endByte).toString(), line);
      }
      assert.equal(view.claims.filter(c => c.origin === "external_claim").length, round + 1);
      assert.equal(open().review.apply(row.proposal_id, view.reviewDigest)?.status, "APPLIED");
      prior = { id: row.proposal_id, digest: view.reviewDigest };
      assert.equal(disk(), row.proposed_content);
      assert.ok(disk().startsWith(before));
      assert.notEqual(page().versionId, current.versionId);
      assert.equal(page().restriction, "private");
      assert.equal(page().parents.length, round + 1);
      assert.ok(db.prepare("SELECT 1 FROM wiki_revision_events WHERE proposal_id=? AND event=?")
        .get(row.proposal_id, "wiki_published:" + page().versionId));
    });
  }

  session(({ db, grant, page, knowledge, propose }) => {
    // Replaying identical bytes after an intervening edit does not restore
    // the approval receipt, even with a new valid grant for those bytes.
    const prior = page();
    const originalBytes = disk();
    writeFileSync(join(root, target), originalBytes + "Manual edit.\n");
    assert.equal(knowledge.allowedForModel(disk(), knowledge.read(target)), false);
    writeFileSync(join(root, target), originalBytes);
    assert.equal(knowledge.allowedForModel(disk(), knowledge.read(target)), false);
    assert.equal(prior.digest, page().digest);
    assert.notEqual(prior.versionId, page().versionId);
    grant(target);
    assert.ok(knowledge.allowedForModel(disk(), knowledge.read(target)));
    const { row, view } = propose("Horizon 4.0 supports Linux.");
    assert.equal(row.status, "NEEDS_REVIEW");
    assert.ok((view.gaps as string[]).includes("record_origin_unverified"));
    assert.ok(!view.claims.some(c => c.origin === "project_verified" || c.origin === "personal_judgment"));
    assert.equal(revokeModelDisclosureGrant(db, { grantId: inheritedGrant, reason: "fixture", now: Date.now() }), 1);
    assert.equal(knowledge.allowedForModel(disk(), knowledge.read(target)), false);
    assert.equal(disk(), originalBytes);
  });
  console.log(JSON.stringify({ id: "M2_PROVENANCE", status: "PASS", approvedRounds: 3, preservedRecords: 2,
    omittedLineBlocked: true, identicalReplayDenied: true, staleApprovalDenied: true, inheritedRevocation: true, modelCalls: 0 }));
} finally { rmSync(dir, { recursive: true, force: true }); }
