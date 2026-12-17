import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { observeVaultSource, rotateVaultBinding, vaultPolicyRevision } from "../../src/governance/vault-ledger.ts";
import { classifyVaultPrivacy } from "../../src/governance/vault-privacy.ts";
import { createWikiRevisions, wikiQuote, type WikiEvidence, type WikiSnapshot } from "../../src/governance/wiki-revisions.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";
import { historicalV19 } from "../migration/historical-v19.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-wiki-revisions-")));
const file = path.join(root, "fixture.sqlite");
const owner = { principalId: "owner", scopeId: "scope:default", vaultBinding: "alpha" };
const schema = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
const raw = "raw/2026-12/fixture";
const quote = "系统支持 💡。";
const body = "# 说明\r\n" + quote + "\r\n";
const target = "wiki/topics/Notice.md";
const old = "# 说明\r\n保留手改。\r\n";
const event = "wiki_proposal_updated";

function privacy() {
  const citation = "sources:\n  - id: src-" + "a".repeat(24) + "\n    resource: urn:aegispi:source:" + "b".repeat(64);
  const classify = (header: string) => classifyVaultPrivacy("---\ntype: concept\n" + header + "\n---\n# Title");
  assert.equal(classify(citation), "normal");
  assert.equal(classify(citation + "\nx-aegispi-local-only: true"), "local-only");
  assert.equal(classify("sensitivity: private\n" + citation), "private");
  for (const bad of [citation + "\n" + citation, citation + "\n    other: yes", citation.slice(0, -1),
    citation.split("\n    ")[0]!, citation.replace("  - id:", "   - id:"), citation.replace("resource:", "value:"),
    citation.replace("urn:", "https:"), citation + "\nprivate: no\nprivate: yes",
    citation + "\n    resource: extra", citation + "\n  - id: another"]) assert.equal(classify(bad), "unknown");
  assert.notEqual(classify(citation + "\n    sensitivity: private"), "normal");
  assert.notEqual(classify(citation + "\n    local-only: true"), "normal");
}

function seed(db: DatabaseSync) {
  const store = createCognitiveStore(db);
  const item = store.enqueue(owner, { kind: "text", title: "说明", text: body, url: null, hash: sha256Hex(body) }).item;
  db.prepare("UPDATE cognitive_items SET raw_rel_path=?, status='READY', fetched_at=1 WHERE item_id=?").run(raw, item.item_id);
  const input = { origin_kind: "ingest" as const, origin_id: item.item_id, target_rel_path: target,
    base_content_sha256: sha256Hex(old), proposed_content: old + quote, unified_diff: "+" + quote,
    wikilinks_json: "[]", index_summary: quote };
  return { store, item, input };
}

async function upgradeV19() {
  const legacyFile = path.join(root, "v19.sqlite");
  const prior = (await historicalV19(root)).openGovernanceDb(legacyFile).db;
  assert.equal(schema(prior), 19);
  prior.exec("INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES('scope:default',1,1)");
  const { store, item, input } = seed(prior);
  const pending = store.putProposal(owner, input)!;
  prior.close();
  for (let i = 0; i < 2; i++) {
    const upgraded = openGovernanceDb(legacyFile).db;
    try {
      const current = createCognitiveStore(upgraded);
      assert.equal(schema(upgraded), 24);
      assert.equal(current.getProposal(owner, pending.proposal_id)?.status, "SUPERSEDED");
      assert.equal(current.getItem(owner, item.item_id)?.raw_rel_path, raw);
      assert.equal(current.putProposal(owner, input), null);
      assert.equal(current.decideProposal(owner, pending.proposal_id, "APPLIED"), false);
      assert.equal(createWikiRevisions(upgraded).verify(owner, pending.proposal_id), false);
      assert.deepEqual(upgraded.prepare("PRAGMA foreign_key_check").all(), []);
    } finally { upgraded.close(); }
  }
}

async function migrate() {
  // Execute the actual M1 initializer; changing user_version on a new DB is not an upgrade test.
  const baseline = "869eca88576a1150dee2c82d435f211e55cefe0c";
  for (const source of ["db.ts", "wiki-index-schema.ts"]) {
    writeFileSync(path.join(root, source), execFileSync("git", ["show", baseline + ":src/governance/" + source],
      { windowsHide: true }), { flag: "wx" });
  }
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }), { flag: "wx" });
  const prior: typeof import("../../src/governance/db.ts") = await import(pathToFileURL(path.join(root, "db.ts")).href);
  const db = prior.openGovernanceDb(file).db;
  assert.equal(schema(db), 21);
  db.exec("INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES('scope:default',1,1)");
  rotateVaultBinding(db, owner.principalId, owner.scopeId, owner.vaultBinding);
  const policy = vaultPolicyRevision(db, owner);
  const { store, item, input } = seed(db);
  const legacy = store.putProposal(owner, input)!;
  const lint = store.putProposal(owner, { ...input, origin_kind: "lint", origin_id: "lint-old" })!;
  const history = ["APPLIED", "REJECTED", "CONFLICT_SAVED"] as const;
  const decided = history.map(status => {
    const row = store.putProposal(owner, { ...input, target_rel_path: "wiki/topics/" + status + ".md" })!;
    assert.ok(store.decideProposal(owner, row.proposal_id, status, status === "CONFLICT_SAVED" ? "_conflicts/old.md" : null));
    return store.getProposal(owner, row.proposal_id)!;
  });
  db.exec("CREATE TRIGGER interrupt BEFORE UPDATE OF status ON wiki_proposals BEGIN SELECT RAISE(ABORT,'fixture interrupted'); END");
  db.close();
  assert.throws(() => openGovernanceDb(file), /fixture interrupted/u);
  const failed = new DatabaseSync(file);
  assert.equal(schema(failed), 21);
  assert.equal(failed.prepare("SELECT COUNT(*) n FROM wiki_proposals WHERE status='PENDING'").get()?.n, 2);
  for (const name of ["wiki_revisions", "wiki_frozen_sources", "wiki_revision_events", "wiki_all_proposals"]) {
    assert.equal(failed.prepare("SELECT 1 FROM sqlite_schema WHERE name=?").get(name), undefined);
  }
  failed.exec("DROP TRIGGER interrupt");
  failed.close();
  for (let pass = 0; pass < 2; pass++) {
    const current = openGovernanceDb(file).db;
    try {
      assert.equal(schema(current), 24);
      assert.equal(vaultPolicyRevision(current, owner), policy);
      const visible = createCognitiveStore(current);
      for (const pending of [legacy, lint]) {
        assert.equal(visible.getProposal(owner, pending.proposal_id)?.status, "SUPERSEDED");
        assert.equal(visible.decideProposal(owner, pending.proposal_id, "APPLIED"), false);
      }
      for (const row of decided) assert.deepEqual(visible.getProposal(owner, row.proposal_id), row);
      assert.equal(visible.putProposal(owner, input), null);
      assert.equal(visible.listProposals(owner, null, 100, 0).length, 5);
      assert.equal(visible.getItem(owner, item.item_id)?.content_sha256, sha256Hex(body));
    } finally { current.close(); }
  }
  return { input, policy };
}

function snapshot(db: DatabaseSync, basis: WikiSnapshot["basis"]): WikiSnapshot {
  const archived = basis === "archived_body";
  const content = archived ? body : old;
  const { sourceId, versionId, restriction, parents } = observeVaultSource(db, owner, {
    path: archived ? raw + "/source.md" : target, digest: sha256Hex(archived ? "header\n" + content + "\n" : content),
    restriction: "normal",
  });
  return { sourceId, versionId, basis, contentSha256: sha256Hex(content), content, capturedAt: 1,
    coverage: "complete", kind: archived ? "text" : "wiki", restriction, parents };
}

function examples(db: DatabaseSync) {
  const source = snapshot(db, "archived_body"), page = snapshot(db, "wiki_file");
  const startByte = Buffer.byteLength("# 说明\r\n");
  const anchor = { sourceId: source.sourceId, versionId: source.versionId, basis: source.basis,
    contentSha256: source.contentSha256, startByte, endByte: startByte + Buffer.byteLength(quote) };
  const evidence: WikiEvidence = { snapshots: [source, page], claims: [
    { claimId: sha256Hex(quote), text: quote, subject: "系统", appliesTo: { version: null, project: null },
      origin: "external_claim", anchors: [anchor], assessment: { support: "supported" }, gaps: [], checkedAt: 1 },
  ] };
  return { source, page, anchor, startByte, evidence };
}

// This mode intentionally uses the real host, lock and Pi backup adapter.
// It is a separate gate, not an optional success branch of the database test.
async function paired() {
  const { openCognitiveFixture } = await import("../fakes/cognitive-fixture.ts");
  const { createPairedBackupSnapshot, restorePairedBackupSnapshot, verifyPairedBackupManifest } =
    await import("../../src/governance/recovery.ts");
  const { checkpointPairedBackupTrace, inspectPairedBackupTraceIdentity } = await import("../../src/runtime/pi-sdk/index.ts");
  const data = path.join(root, "live"), vault = path.join(root, "vault"), backup = path.join(root, "backup");
  mkdirSync(vault);
  const fixture = await openCognitiveFixture(data, vault, "http://127.0.0.1:9");
  await fixture.close();
  const gov = path.join(data, "aegis-gov.sqlite");
  function pending() {
    const db = openGovernanceDb(gov).db;
    try {
      rotateVaultBinding(db, owner.principalId, owner.scopeId, owner.vaultBinding);
      const { input } = seed(db);
      const { evidence } = examples(db);
      const revisions = createWikiRevisions(db);
      const row = revisions.put(owner, input, evidence, vaultPolicyRevision(db, owner));
      assert.ok(revisions.verify(owner, row.proposal_id));
      return { row, evidence };
    } finally { db.close(); }
  }
  const { row, evidence } = pending();
  const manifest = await createPairedBackupSnapshot(data, backup, inspectPairedBackupTraceIdentity, checkpointPairedBackupTrace);
  const current = openGovernanceDb(gov).db;
  try {
    assert.ok(createCognitiveStore(current).decideProposal(owner, row.proposal_id, "REJECTED"));
    rotateVaultBinding(current, owner.principalId, owner.scopeId, "beta");
  } finally { current.close(); }
  await restorePairedBackupSnapshot(data, backup, inspectPairedBackupTraceIdentity);
  assert.deepEqual(await verifyPairedBackupManifest(backup, inspectPairedBackupTraceIdentity), manifest);
  const restored = openGovernanceDb(gov).db;
  try {
    const after = createWikiRevisions(restored);
    assert.equal(schema(restored), 24);
    assert.deepEqual(after.evidence(owner, row.proposal_id), evidence);
    assert.equal(after.get(owner, row.proposal_id)?.fingerprint, row.fingerprint);
    assert.notEqual(vaultPolicyRevision(restored, owner), row.policy_revision);
    assert.equal(after.verify(owner, row.proposal_id), false);
    assert.equal(after.beginWrite(owner, row.proposal_id, row.fingerprint), false);
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(restored.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    console.log(JSON.stringify({ status: "PASS", paired: "restored", oldApprovalReusable: false, schema: 24,
      node: process.version, sqlite: process.versions.sqlite }));
  } finally { restored.close(); }
}

async function run() {
  privacy();
  const blank = openGovernanceDb(":memory:").db;
  assert.equal(schema(blank), 24);
  blank.close();
  await upgradeV19();
  const { input, policy } = await migrate();
  let db = openGovernanceDb(file).db;
  try {
    const store = createCognitiveStore(db);
    let revisions = createWikiRevisions(db);
    const { source, page, anchor, startByte, evidence } = examples(db);
    assert.equal(wikiQuote(source, anchor), quote);
    for (const patch of [{ startByte: startByte + 1 }, { endByte: anchor.endByte - 1 }, { endByte: startByte },
      { endByte: Buffer.byteLength(body) + 1 }, { startByte: -1 }, { basis: page.basis }, { versionId: page.versionId }]) {
      assert.throws(() => wikiQuote(source, { ...anchor, ...patch }), /wiki_revision_invalid/u);
    }
    for (const patch of [{ base_content_sha256: null }, { target_rel_path: "wiki/topics/Other.md" }]) {
      assert.throws(() => revisions.put(owner, { ...input, ...patch }, evidence, policy), /wiki_revision_invalid/u);
    }
    for (const invalid of [{ snapshots: [source] }, { snapshots: [page] }, { claims: [] },
      { snapshots: [{ ...source, kind: "url" }, page] }, { snapshots: [{ ...source, coverage: "truncated" as const }, page] },
      { snapshots: [{ ...source, content: "wrong" }, page] }, { snapshots: [source, { ...page, parents: ["bad"] }] }]) {
      assert.throws(() => revisions.put(owner, input, { ...evidence, ...invalid }, policy), /wiki_revision_invalid/u);
    }
    const review = revisions.put(owner, input, { ...evidence, claims: [] }, policy, "NEEDS_REVIEW");
    assert.equal(revisions.beginWrite(owner, review.proposal_id, review.fingerprint), false);
    const first = revisions.put(owner, input, evidence, policy);
    assert.equal(first.revision, 2);
    assert.equal(store.getProposal(owner, review.proposal_id)?.status, "SUPERSEDED");
    assert.equal(store.listProposals(owner, "PENDING", 10, 0).length, 1);
    assert.equal(store.proposalsForItem(owner, input.origin_id).length, 6);
    assert.equal(store.decideProposal(owner, first.proposal_id, "APPLIED"), false);
    assert.deepEqual(revisions.evidence(owner, first.proposal_id), evidence);
    const retry = structuredClone(evidence);
    retry.snapshots[0]!.capturedAt++;
    retry.claims[0]!.checkedAt++;
    assert.equal(revisions.put(owner, input, retry, policy).proposal_id, first.proposal_id);
    for (const key of Object.keys(owner)) {
      const other = { ...owner, [key]: "different" };
      assert.equal(revisions.get(other, first.proposal_id), undefined);
      assert.equal(revisions.evidence(other, first.proposal_id), undefined);
      assert.equal(revisions.beginWrite(other, first.proposal_id, first.fingerprint), false);
      assert.equal(store.getProposal(other, first.proposal_id), undefined);
    }
    const altered = { ...input, proposed_content: input.proposed_content + "\n", unified_diff: input.unified_diff + "\n" };
    db.exec("CREATE TRIGGER interrupt BEFORE INSERT ON wiki_revisions BEGIN SELECT RAISE(ABORT,'revision interrupted'); END");
    assert.throws(() => revisions.put(owner, altered, evidence, policy), /revision interrupted/u);
    assert.equal(revisions.get(owner, first.proposal_id)?.status, "PENDING");
    db.exec("DROP TRIGGER interrupt");
    const second = revisions.put(owner, altered, evidence, policy);
    assert.equal(second.revision, 3);
    assert.equal(revisions.get(owner, first.proposal_id)?.status, "SUPERSEDED");
    assert.equal(revisions.beginWrite(owner, first.proposal_id, first.fingerprint), false);
    assert.equal(revisions.beginWrite(owner, second.proposal_id, first.fingerprint), false);
    assert.ok(store.decideProposal(owner, second.proposal_id, "REJECTED"));
    assert.equal(revisions.put(owner, altered, evidence, policy).status, "REJECTED");
    const pending = revisions.put(owner, input, evidence, policy);
    assert.equal(pending.revision, 4);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM wiki_frozen_sources").get()?.n, 2);
    for (const tamper of ["UPDATE wiki_frozen_sources SET content=x'ff'",
      "UPDATE wiki_revisions SET target_rel_path='wiki/topics/other.md'", "UPDATE wiki_revisions SET proposed_content='other'",
      "UPDATE wiki_revisions SET evidence_json='{}'", "UPDATE wiki_revisions SET base_content_sha256=NULL"]) {
      db.exec("BEGIN");
      db.exec(tamper);
      assert.equal(revisions.verify(owner, pending.proposal_id), false);
      db.exec("ROLLBACK");
    }
    assert.ok(revisions.beginWrite(owner, pending.proposal_id, pending.fingerprint));
    assert.equal(revisions.beginWrite(owner, pending.proposal_id, pending.fingerprint), false);
    assert.throws(() => revisions.put(owner, altered, evidence, policy), /wiki_revision_unresolved/u);
    db.close();
    db = openGovernanceDb(file).db;
    revisions = createWikiRevisions(db);
    assert.deepEqual(revisions.writing(owner).map(r => r.proposal_id), [pending.proposal_id]);
    assert.ok(revisions.finish(owner, pending.proposal_id, "APPLIED"));
    assert.equal(revisions.finish(owner, pending.proposal_id, "APPLIED"), false);
    db.close();
    db = openGovernanceDb(file).db;
    revisions = createWikiRevisions(db);
    assert.deepEqual(revisions.unnotified(owner).map(r => r.proposal_id), [pending.proposal_id]);
    assert.ok(revisions.markNotified(owner, pending.proposal_id, event));
    assert.equal(revisions.markNotified(owner, pending.proposal_id, event), false);
    assert.deepEqual(revisions.unnotified(owner), []);
    const next = revisions.put(owner, altered, evidence, policy);
    rotateVaultBinding(db, owner.principalId, owner.scopeId, "beta");
    rotateVaultBinding(db, owner.principalId, owner.scopeId, owner.vaultBinding);
    assert.equal(revisions.verify(owner, next.proposal_id), false);
    assert.equal(revisions.beginWrite(owner, next.proposal_id, next.fingerprint), false);
    assert.throws(() => revisions.put(owner, altered, evidence, policy), /wiki_revision_invalid/u);
    const fresh = vaultPolicyRevision(db, owner);
    const last = revisions.put(owner, altered, evidence, fresh);
    assert.equal(revisions.get(owner, next.proposal_id)?.status, "SUPERSEDED");
    assert.ok(revisions.beginWrite(owner, last.proposal_id, last.fingerprint));
    assert.ok(revisions.finish(owner, last.proposal_id, "UNKNOWN"));
    assert.throws(() => revisions.put(owner, input, evidence, fresh), /wiki_revision_unresolved/u);
    const freshPage = { ...input, target_rel_path: "wiki/topics/BrandNew.md", base_content_sha256: null };
    const single = { ...evidence, snapshots: [source] };
    const proposal = revisions.put(owner, freshPage, single, fresh);
    const adverse = revisions.put(owner, freshPage, single, fresh, "NEEDS_REVIEW");
    assert.equal(revisions.get(owner, proposal.proposal_id)?.status, "SUPERSEDED");
    assert.equal(revisions.beginWrite(owner, proposal.proposal_id, proposal.fingerprint), false);
    assert.equal(revisions.put(owner, freshPage, single, fresh).status, "NEEDS_REVIEW");
    assert.equal(revisions.verify(owner, adverse.proposal_id), true);
    observeVaultSource(db, owner, { path: raw + "/source.md", digest: sha256Hex(body + "new"), restriction: "normal" });
    assert.equal(revisions.verify(owner, adverse.proposal_id), false);
    assert.deepEqual(revisions.evidence(owner, adverse.proposal_id), single);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    console.log(JSON.stringify({ status: "PASS", schema: [21, 24, 24], interruptedSchema: 21, legacyRows: 5,
      fromV19: [19, 24, 24], revisions: [last.revision, adverse.revision], frozenSources: 2,
      node: process.version, sqlite: process.versions.sqlite }));
  } finally { db.close(); }
}

try {
  if (process.argv[2] === "--paired") await paired();
  else await run();
} finally { await rmDirWithRetry(root); }
