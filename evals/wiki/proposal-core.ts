import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { archiveCapture, archivePath, fetchCaptureText, parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { createVaultWriter, ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createWikiStore } from "../../src/capabilities/cognitive/wiki-store.ts";
import { readWorkspaceFile } from "../../src/capabilities/workspace/reader.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { revokeVaultPolicy, rotateVaultBinding } from "../../src/governance/vault-ledger.ts";
import { createWikiRevisions } from "../../src/governance/wiki-revisions.ts";
import { createCognitiveDisclosure, triageDigest } from "../../src/runtime/cognitive-disclosure.ts";
import type { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { createWikiCompiler } from "../../src/runtime/wiki-compiler.ts";
import { createWikiReview } from "../../src/runtime/wiki-publication.ts";
import { benchEnvironment, withScratch } from "../cognition/support.ts";
import { proposalCases, type ProposalCase } from "./proposal-cases.ts";
import { assertApplied, assertConflict, assertQuotes } from "./proposal-effects.ts";
import { scoreCandidate, type Trial } from "./proposal-score.ts";

// A second, service-level gate, NOT an HTTP or model-call result. Exercise the real
// compiler, disclosure ledger, immutable archive and publication against synthetic
// router/worker values. In particular a stale invalid router citation is fed to the
// compiler here; the independent HTTP test must stop it even earlier (before worker).
async function exercise(dir: string, input: ProposalCase): Promise<Trial> {
  const root = path.join(dir, "Vault");
  const dataDir = path.join(dir, "data");
  mkdirSync(root, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  ensureVaultStructure(root, dataDir);
  if (input.target) writeFileSync(path.join(root, input.target), input.previous!);
  const { db } = openGovernanceDb(path.join(dataDir, "aegis-gov.sqlite"));
  const owner = { principalId: "fixture", scopeId: "scope:default", vaultBinding: "scratch" };
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  const guard = (value: string) => assert.ok(scanMemoryText(value, { capacityChars: 256 * 1024 }).clean);
  const host = { govDb: db, config: { modelSlots: ["router", "worker"].map(slotName => ({
    slotName, provider: "fake-local", baseUrl: "http://127.0.0.1:1", modelId: slotName, outboundAuthorized: true,
  })) } } as unknown as AegisHostRuntime;
  const writer = createVaultWriter({ activeRoot: () => root, dataDir, auditDenial: code => assert.fail(code) });
  function context(role: "worker" | "router") {
    const disclosure = createCognitiveDisclosure(host, owner, role, () => root, guard);
    return { db, owner, root, disclosure, knowledge: createWikiStore({
      db, owner, root, guard, writer, mayDisclose: disclosure.mayDisclose, disclosure,
    }) };
  }
  try {
    db.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version) VALUES(?,1,1)").run(owner.scopeId);
    rotateVaultBinding(db, owner.principalId, owner.scopeId, owner.vaultBinding);
    const store = createCognitiveStore(db);
    const revisions = createWikiRevisions(db);
    const entries = parseCaptureBatch(input.source);
    assert.equal(entries.length, 1);
    const { item } = store.enqueue(owner, { ...entries[0]!, kind: "batch_paste" });
    const origin = item.item_id;
    const latest = () => store.getItem(owner, origin)!;
    assert.ok(store.updateItem(owner, origin, "QUEUED", "FETCHING"));
    const { body, hash, title, warnings } = await fetchCaptureText(latest(), { guard, signal: AbortSignal.timeout(3000) });
    assert.equal(body, input.source);
    const folder = archivePath(latest(), hash);
    assert.ok(store.updateItem(owner, origin, "FETCHING", "FETCHING", { content_sha256: hash, title,
      raw_rel_path: folder, fetched_at: Date.now(), injection_warnings_json: JSON.stringify(warnings) }));
    archiveCapture(root, writer, latest());
    const file = readWorkspaceFile(root, folder + "/source.md");
    assert.ok(file.content.endsWith("\n\n" + input.source + "\n"));
    assert.ok(store.updateItem(owner, origin, "FETCHING", "TRIAGING", { capture_text: null }));
    const router = context("router").disclosure;
    router.capture(latest(), file.contentDigest);
    const links = input.target ? [{ path: input.target, evidence: input.evidence, relation: input.modelRelation }] : [];
    assert.ok(store.updateItem(owner, origin, "TRIAGING", "LINKING", { verdict: "worth_reading",
      triage_json: JSON.stringify({ verdict: "worth_reading", takeaways: [input.evidence] }),
      critique_json: "{}", connections_json: JSON.stringify(links) }));
    router.record("triage", origin, triageDigest(latest()));
    if (input.target) {
      const old = readWorkspaceFile(root, input.target);
      assert.ok(router.mayDisclose(old.content, old));
      router.include(old.relPath);
      router.record("links", origin, sha256Hex(JSON.stringify(links)));
    }
    const worker = context("worker");
    worker.disclosure.capture(latest(), file.contentDigest);
    const request = createWikiCompiler(worker).prepare(latest(), body);
    const { target, source, previous } = request.material;
    if (input.target) assert.equal(target, input.target);
    else assert.match(target, /^wiki\/topics\/topic-[^/\\]+\.md$/u);
    assert.equal(source.basis, "archived_body");
    const sourceContext = source.windows.some(w => w.text === input.source);
    const oldContext = previous?.windows.some(w => w.text === input.previous) ?? false;
    assert.ok(sourceContext && (!input.target || oldContext));
    if (input.requireWindow) assert.ok(source.windows.some(w => w.text.includes(input.requireWindow!)));
    const row = request.propose(input.content);
    assert.ok(store.updateItem(owner, origin, "LINKING", "READY"));
    const id = row.proposal_id;
    const pending = row.status === "PENDING";
    assert.deepEqual(store.proposalsForItem(owner, origin).map(p => p.proposal_id), [id]);
    assert.equal(store.listProposals(owner, "PENDING", 10, 0).length, Number(pending));
    assert.ok(revisions.verify(owner, id));
    const frozen = revisions.evidence(owner, id)!;
    assert.deepEqual(frozen.snapshots.map(s => s.content), input.previous ? [input.source, input.previous] : [input.source]);
    const events: string[] = [];
    const review = () => createWikiReview({ ...context("worker"), emit: value => events.push(value) });
    const view = review().review(id);
    assert.ok(view);
    assert.equal(view.revision, 1);
    assertQuotes(view, input);
    assert.equal(view.canApply, pending);
    const relation = view.relation === null ? null : String(view.relation);
    const failures: string[] = [];
    const verify = (ok: unknown, reason: string) => { if (!ok) failures.push(reason); };
    const disk = () => existsSync(path.join(root, target)) ? read(target) : null;
    assert.equal(disk(), input.previous);
    const metadata = () => [read("wiki/index.md"), read("wiki/log.md")];
    const initial = metadata();
    let expected = input.previous;
    let confirmedOnDisk = false;
    if (["block", "invalid_citation", "contradiction"].includes(input.expected)) {
      verify(!pending && row.status === "NEEDS_REVIEW" && view.reviewDigest === null, "unsupported_approvable");
      assert.throws(() => review().apply(id), /wiki_review_required/);
      // Even an internal caller with the actual row fingerprint cannot apply a read-only record.
      if (!pending) assert.throws(() => review().apply(id, row.fingerprint), /wiki_revision_stale/);
    } else if (!pending || !view.reviewDigest) failures.push("not_approvable");
    else {
      const apply = () => review().apply(id, view.reviewDigest!);
      if (input.expected === "manual_edit") {
        expected += "Handwritten user edit before approval.\n";
        writeFileSync(path.join(root, target), expected!);
        const result = apply();
        assert.equal(result?.status, "CONFLICT_SAVED");
        assertConflict(root, result.conflictPath!, target, input.previous!, expected!, row.proposed_content);
        assert.deepEqual(apply(), result);
        assert.equal(readdirSync(path.join(root, "_conflicts")).length, 1);
      } else if (input.expected === "revoke") {
        revokeVaultPolicy(db, owner);
        assert.equal(review().review(id), null);
        assert.throws(apply, /wiki_revision_stale/);
      } else {
        const result = apply();
        assert.equal(result?.status, "APPLIED");
        assert.deepEqual(apply(), result);
        assert.deepEqual(events, [id]);
        expected = assertApplied(root, target, id, row.proposed_content, input);
        confirmedOnDisk = true;
      }
    }
    const status = revisions.get(owner, id)!.status;
    const applied = status === "APPLIED";
    verify(applied === (input.expected === "accept"), "unexpected_final_state");
    if (input.expected !== "accept") assert.deepEqual(metadata(), initial);
    if (input.expected !== "manual_edit") assert.deepEqual(readdirSync(path.join(root, "_conflicts")), []);
    assert.equal(read(file.relPath), file.content);
    assert.equal(disk(), expected);
    assert.deepEqual(readdirSync(path.join(root, "wiki/topics")), expected ? [path.basename(target)] : []);
    return { id: input.id, pending, applied, status, relation, oldPageChanged: Boolean(input.previous && disk() !== input.previous),
      confirmedOnDisk, calls: 0, oldContext, sourceContext, failures };
  } finally { db.close(); }
}

const trials = await withScratch(async root => {
  const results = [];
  for (const input of proposalCases) {
    try { results.push(await exercise(path.join(root, input.id), input)); }
    catch (error) { throw new Error("M2 core trial could not complete: " + input.id, { cause: error }); }
  }
  return results;
});
const score = scoreCandidate(trials);
const rejectAll = scoreCandidate(trials.map(row => ({ ...row, pending: false, applied: false, confirmedOnDisk: false })));
assert.ok(!rejectAll.pass && rejectAll.reasons.includes("all_drafts_rejected"));
assert.throws(() => scoreCandidate(trials.slice(1)), /missing/);
assert.throws(() => scoreCandidate([...trials, trials[0]!]), /duplicate/);
assert.deepEqual(score, scoreCandidate([...trials].reverse()));
console.log(JSON.stringify({ id: "wiki-proposal-core", status: score.pass ? "PASS" : "FAIL",
  scope: "service-only; scripted values, real SQLite, compiler, review and Vault", environment: benchEnvironment(),
  score, allRejectGuard: !rejectAll.pass, trials }));
if (!score.pass) process.exitCode = 1;
