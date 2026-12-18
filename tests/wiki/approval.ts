import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveCapture, archivePath, parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { createVaultWriter, ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createWikiLint } from "../../src/capabilities/cognitive/wiki-lint.ts";
import { createWikiStore } from "../../src/capabilities/cognitive/wiki-store.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { grantModelDisclosure, revokeModelDisclosureGrant, vaultGrantSourceId } from "../../src/governance/policy.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { revokeVaultPolicy, vaultPolicyRevision, vaultSourceAt } from "../../src/governance/vault-ledger.ts";
import type { WikiRevision } from "../../src/governance/wiki-revisions.ts";
import { createCognitiveDisclosure, triageDigest } from "../../src/runtime/cognitive-disclosure.ts";
import { createWikiCompiler } from "../../src/runtime/wiki-compiler.ts";
import { createWikiReview } from "../../src/runtime/wiki-publication.ts";
import { createWikiReviewRefs } from "../../src/web/wiki-review.ts";

const owner = { principalId: "decisions", scopeId: "scope:decisions", vaultBinding: "fixture" };
const worker = { slotName: "worker", provider: "synthetic", modelId: "fixture", baseUrl: "http://127.0.0.1:9", outboundAuthorized: true };
const guard = (text: string) => assert.ok(scanMemoryText(text, { capacityChars: 256 * 1024 }).clean);
const stale = /wiki_revision_stale/;
const manual = "# Independent edit\nRetain these bytes.\n";

function fixture(dir: string) {
  const dataDir = join(dir, "data");
  const root = join(dir, "vault");
  mkdirSync(root);
  const { db } = openGovernanceDb(join(dataDir, "decisions.sqlite"));
  db.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES(?,1,1,?)")
    .run(owner.scopeId, JSON.stringify([owner.principalId]));
  ensureVaultStructure(root, dataDir);
  const store = createCognitiveStore(db);
  const activeRoot = () => root;
  const host = { govDb: db, config: { modelSlots: [worker] } } as unknown as Parameters<typeof createCognitiveDisclosure>[0];
  const disk = createVaultWriter({ activeRoot, dataDir, auditDenial: code => assert.fail(code), zone: "UTC" });
  const writes: string[] = [];
  const writer: typeof disk = { ...disk, write(input) {
    if (input.relPath.startsWith("wiki/")) writes.push(input.relPath);
    return disk.write(input);
  } };
  const events: string[] = [];
  const emit = (id: string) => { events.push(id); };
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const edit = (path: string, text: string) => writeFileSync(join(root, path), text);
  const conflicts = () => readdirSync(join(root, "_conflicts"));
  function open() {
    const disclosure = createCognitiveDisclosure(host, owner, "worker", activeRoot, guard);
    const knowledge = createWikiStore({ db, owner, root, writer, guard, zone: "UTC", disclosure, mayDisclose: disclosure.mayDisclose });
    const review = createWikiReview({ db, owner, root, knowledge, disclosure, emit });
    return { knowledge, disclosure, ...review };
  }
  function grant(path: string) {
    const version = vaultSourceAt(db, owner, path)!;
    assert.equal(version.restriction, "private");
    const sourceId = vaultGrantSourceId({ ...owner, ...worker, purpose: "cognitive", relPath: path,
      versionId: version.versionId, digest: version.digest });
    return grantModelDisclosure(db, { ...owner, ...worker, sourceType: "vault_read", sourceId, now: Date.now() }).grant_id;
  }
  function capture(body: string, restricted = false, kind: "batch_paste" | "url" | "text" = "batch_paste") {
    const entry = kind !== "url" ? parseCaptureBatch(body, kind === "text" ? "note" : "auto")[0]! : {
      text: body, hash: sha256Hex(body), title: body.split("\n")[0]!,
      url: "https://example.org/" + sha256Hex(body),
    };
    const { item } = store.enqueue(owner, { ...entry, kind });
    const id = item.item_id;
    const get = () => store.getItem(owner, id)!;
    const raw = archivePath(item, sha256Hex(body), "UTC");
    assert.ok(store.updateItem(owner, id, "QUEUED", "FETCHING", { raw_rel_path: raw, fetched_at: Date.now() }));
    archiveCapture(root, writer, get(), false, "UTC");
    assert.ok(store.updateItem(owner, id, "FETCHING", "TRIAGING", { capture_text: null }));
    const path = raw + "/source.md";
    const { contentDigest } = open().knowledge.read(path);
    if (restricted) assert.throws(() => open().disclosure.capture(get(), contentDigest), /cognitive_disclosure_required/);
    const grantId = restricted ? grant(path) : undefined;
    const origin = open().disclosure;
    origin.capture(get(), contentDigest);
    assert.ok(store.updateItem(owner, id, "TRIAGING", "LINKING", { verdict: "worth_reading",
      triage_json: JSON.stringify({ verdict: "worth_reading", takeaways: [body] }), critique_json: "{}" }));
    origin.record("triage", id, triageDigest(get()));
    assert.ok(store.updateItem(owner, id, "LINKING", "READY", { connections_json: "[]", compile_requested: kind === "batch_paste" ? 0 : 1 }));
    function prepare() {
      const { knowledge, disclosure } = open();
      disclosure.capture(get(), contentDigest);
      return createWikiCompiler({ db, owner, knowledge, disclosure }).prepare(get(), body);
    }
    return { id, path, grantId, prepare, propose: (text: string) => prepare().propose(text) };
  }
  const status = (id: string) => store.getProposal(owner, id)!.status;
  const refs = createWikiReviewRefs(Date.now);
  const scope = (id: string) => ({ id, session: "operator", scopeId: owner.scopeId, policy: vaultPolicyRevision(db, owner) });
  const resolve = (id: string, ref: string) => refs.resolve(scope(id), ref);
  function approve(row: WikiRevision) {
    const id = row.proposal_id;
    const reviewed = open().review(id);
    assert.ok(reviewed?.canApply && reviewed.reviewDigest);
    assert.equal(reviewed.diff, row.unified_diff);
    const digest = reviewed.reviewDigest;
    const ref = refs.issue(scope(id), digest);
    assert.equal(resolve(id, ref), digest);
    return { id, digest, ref };
  }
  return { db, root, store, open, grant, capture, approve, resolve, status, read, edit, conflicts, writes, events };
}

type Fixture = ReturnType<typeof fixture>;
function rejectBlocked(f: Fixture) {
  const row = f.capture("Aster 2.0 supports Linux.").propose("# Aster\nAster 2.0 supports Windows.");
  assert.equal(row.status, "NEEDS_REVIEW");
  assert.equal(f.store.decideProposal(owner, row.proposal_id, "REJECTED"), true);
  assert.equal(f.status(row.proposal_id), "REJECTED");
  assert.equal(f.store.decideProposal(owner, row.proposal_id, "REJECTED"), false);
}

function excerptScope(f: Fixture) {
  const fact = "Atlas 2.0 supports Linux.";
  for (const tail of ["该说法有误。", " Support is confined to ARM64.", "\nOnly on ARM64."]) {
    const row = f.capture(fact + tail).propose("# Atlas\n" + fact);
    assert.equal(row.status, "NEEDS_REVIEW");
    assert.equal(f.open().review(row.proposal_id)?.canApply, false);
  }
  assert.deepEqual(f.writes, []);
}

function rebuild(f: Fixture) {
  const first = "Cedar observations include cones.";
  const second = "Cedar records include drawings.";
  const source = f.capture(first + "\n" + second);
  const a = source.propose("# Cedar\n" + first);
  const old = f.approve(a);
  const bText = "# Cedar\n" + first + "\n" + second;
  const b = source.propose(bText);
  const current = f.approve(b);
  assert.equal(f.status(old.id), "SUPERSEDED");
  assert.equal(b.revision, a.revision + 1);
  assert.equal(a.target_rel_path, b.target_rel_path);
  assert.notEqual(a.candidate_sha256, b.candidate_sha256);
  assert.equal(source.propose(bText).proposal_id, current.id);
  assert.equal(f.store.proposalsForItem(owner, source.id).length, 2);
  assert.equal(f.resolve(current.id, old.ref), null);
  assert.throws(() => f.open().apply(old.id, old.digest), stale);
  assert.throws(() => f.open().apply(current.id, old.digest), stale);

  const other = f.capture("Falcon migration notes.").propose("# Falcon\nFalcon migration notes.");
  const unrelated = f.approve(other);
  assert.notEqual(other.target_rel_path, b.target_rel_path);
  assert.equal(f.resolve(current.id, unrelated.ref), null);
  assert.equal(f.resolve(unrelated.id, current.ref), null);
  assert.throws(() => f.open().apply(current.id, unrelated.digest), stale);
  assert.throws(() => f.open().apply(unrelated.id, current.digest), stale);
  assert.ok(f.store.decideProposal(owner, unrelated.id, "REJECTED"));
  assert.throws(() => f.open().apply(unrelated.id, unrelated.digest), stale);
  assert.equal(f.status(unrelated.id), "REJECTED");
  assert.equal(existsSync(join(f.root, other.target_rel_path)), false);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.conflicts(), []);
  assert.equal(f.status(current.id), "PENDING");
  for (let replay = 0; replay < 2; replay++) {
    assert.equal(f.open().apply(current.id, f.resolve(current.id, current.ref)!)?.status, "APPLIED");
  }
  assert.equal(f.read(b.target_rel_path), b.proposed_content);
  assert.deepEqual(f.writes, [b.target_rel_path, "wiki/index.md", "wiki/log.md"]);
  assert.deepEqual(f.events, [current.id]);
}

function revoke(f: Fixture) {
  // Keep the second approval pending across both revoke and regrant. A failed
  // write of the first one must not be what invalidates the second approval.
  const first = f.capture("---\nsensitivity: private\n---\nCobalt observation.", true);
  const second = f.capture("---\nsensitivity: private\n---\nJasper observation.", true);
  const cobalt = first.propose("# Cobalt\nCobalt observation.");
  const jasper = second.propose("# Jasper\nJasper observation.");
  const a = f.approve(cobalt);
  const b = f.approve(jasper);
  f.edit(cobalt.target_rel_path, manual);
  for (const grantId of [first.grantId!, second.grantId!]) {
    assert.equal(revokeModelDisclosureGrant(f.db, { grantId, reason: "fixture", now: Date.now() }), 1);
  }
  assert.equal(f.open().review(a.id), null);
  assert.throws(() => f.open().apply(a.id, a.digest), stale);
  assert.throws(() => first.propose("# Cobalt\nCobalt observation."), /cognitive_disclosure_required/);
  assert.equal(f.read(cobalt.target_rel_path), manual);
  assert.deepEqual(f.conflicts(), []);
  assert.equal(f.status(b.id), "PENDING");
  f.grant(second.path);
  assert.equal(f.resolve(b.id, b.ref), null);
  assert.throws(() => f.open().apply(b.id, b.digest), stale);
  assert.deepEqual(f.writes, []);
  const next = second.propose("# Jasper\nJasper observation.");
  assert.equal(next.candidate_sha256, jasper.candidate_sha256);
  assert.notEqual(next.policy_revision, jasper.policy_revision);
  assert.notEqual(next.proposal_id, b.id);
  const fresh = f.approve(next);
  assert.equal(f.open().apply(fresh.id, fresh.digest)?.status, "APPLIED");
  assert.equal(f.read(next.target_rel_path), next.proposed_content);
  assert.deepEqual(f.conflicts(), []);
}

function conflict(f: Fixture) {
  const path = "wiki/topics/Topaz.md";
  const base = "# Topaz\nTopaz notes are handwritten.\n";
  f.edit(path, base);
  const body = "Topaz observations include prisms.";
  const proposal = f.capture(body).propose(base + body);
  const ticket = f.approve(proposal);
  assert.equal(proposal.target_rel_path, path);
  f.edit(path, manual);
  const result = f.open().apply(ticket.id, ticket.digest);
  assert.ok(result?.status === "CONFLICT_SAVED" && result.conflictPath);
  assert.equal(f.open().apply(ticket.id, ticket.digest)?.conflictPath, result.conflictPath);
  assert.equal(f.read(path), manual);
  assert.ok(f.read(result.conflictPath).endsWith(proposal.proposed_content));
  assert.equal(f.conflicts().length, 1);
  assert.deepEqual(f.writes, [path]);
  assert.deepEqual(f.events, [ticket.id]);
  assert.equal(f.read("wiki/index.md"), "# Wiki index\n");
  assert.equal(f.read("wiki/log.md"), "# Wiki log\n");
}

function aliasConflict(f: Fixture) {
  const source = "Atlas\n\nAtlas exports reports using Quill.";
  const planned = f.capture(source, false, "url").prepare();
  assert.ok(planned.excerpt);
  const row = planned.complete("# Atlas\nAtlas exports reports using Quill.", true);
  const ticket = f.approve(row);
  f.edit("wiki/topics/alternate.md", "---\naliases: [Atlas, Atlas CLI]\n---\n# 地图册\n手动记录。\n");
  assert.throws(() => f.open().apply(ticket.id, ticket.digest), stale);
  assert.equal(f.status(ticket.id), "SUPERSEDED");
  const next = f.capture(source.replace("reports", "maps"), false, "url").prepare();
  assert.equal(next.excerpt, undefined);
  assert.deepEqual(f.writes, []);
}

function documents(f: Fixture) {
  const tool = "wiki/topics/Quill.md";
  f.edit(tool, "# Quill\nHandwritten notes.\n");
  const source = "Atlas 2.0\n\nAtlas exports reports using Quill.\n\nRequires Engine >= 3.10.\n\nCopyright 2026.";
  const draft = f.capture(source, false, "url").prepare();
  assert.equal(draft.target, "wiki/topics/topic-Atlas-2-0.md");
  assert.ok(draft.excerpt);
  const first = draft.complete("# Atlas 2.0\nAtlas exports reports using Quill.", true);
  assert.match(first.proposed_content, /Requires Engine >= 3.10/);
  assert.doesNotMatch(first.proposed_content, /Copyright/u);
  const a = f.approve(first);
  assert.equal(f.open().apply(a.id, a.digest)?.status, "APPLIED");
  const old = f.read(draft.target) + "\n保留人工判断。\n";
  f.edit(draft.target, old);
  const update = f.capture(source.replace("3.10", "3.11"), false, "url").prepare();
  assert.equal(update.target, draft.target);
  assert.ok(update.excerpt);
  const second = update.complete("# Atlas 2.0\nBad rewrite.", true);
  assert.ok(second.proposed_content.startsWith(old));
  assert.match(second.proposed_content.slice(old.length), /Requires Engine >= 3.11/);
  assert.doesNotMatch(second.proposed_content.slice(old.length), /exports reports|Bad rewrite/);
  const b = f.approve(second);
  assert.equal(f.open().apply(b.id, b.digest)?.status, "APPLIED");
  assert.equal(f.read(tool), "# Quill\nHandwritten notes.\n");
  const competing = f.capture("Atlas 2.0\n\nAtlas exports reports.\n\nQuill imports reports.", false, "url").prepare();
  assert.equal(competing.excerpt, undefined);
  f.edit("wiki/topics/other.md", "# Atlas 2.0\nOther project.\n");
  assert.equal(f.capture(source.replace("3.10", "4.0"), false, "url").prepare().excerpt, undefined);
}

function notes(f: Fixture) {
  f.edit("wiki/topics/Quill.md", "# Quill\nHandwritten notes.\n");
  const body = "选型记录\n\nAtlas 2.0 works with Quill.\n\nQuill 3.0 exports reports.";
  const draft = f.capture(body, false, "text").prepare();
  assert.match(draft.target, /^wiki\/topics\/topic-笔记-选型记录-[a-f0-9]{8}\.md$/u);
  assert.ok(draft.excerpt);
  const proposal = draft.complete("# 选型记录\n" + body, true);
  const a = f.approve(proposal);
  assert.equal(f.open().apply(a.id, a.digest)?.status, "APPLIED");
  assert.equal(f.read("wiki/topics/Quill.md"), "# Quill\nHandwritten notes.\n");
  assert.deepEqual(f.writes.filter(path => path.startsWith("wiki/topics/")), [draft.target]);
}

function ambiguous(f: Fixture) {
  const jade = "# Jade\nA handwritten observation.\n";
  f.edit("wiki/topics/Jade.md", jade);
  f.edit("wiki/topics/Pearl.md", "# Pearl\nA historical note.\n");
  const body = "Jade appears near Pearl.";
  const row = f.capture(body).propose(jade + body);
  assert.equal(row.status, "NEEDS_REVIEW");
  const view = f.open().review(row.proposal_id);
  assert.ok(view && !view.canApply && view.reviewDigest === null);
  assert.deepEqual(view.gaps, ["target_ambiguous"]);
  assert.throws(() => f.open().apply(row.proposal_id), /wiki_review_required/);
  assert.throws(() => f.open().apply(row.proposal_id, row.fingerprint), stale);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.conflicts(), []);
}

// Keep the user-facing top five identical in both cases. A low-ranked,
// disclosable second title must still count, whereas a mere mention must not.
function rankedTitles(f: Fixture, secondTitle: boolean) {
  const body = "Jade appears near Pearl.";
  const jade = "# Jade\nJade observations mention Pearl.\n";
  const target = "wiki/topics/Jade.md";
  f.edit(target, jade);
  for (const title of ["Grove", "Basin", "Lagoon", "Garden"]) {
    f.edit("wiki/topics/" + title + ".md", "# " + title + "\n" + body + "\n");
  }
  const last = "wiki/topics/Notebook.md";
  f.edit(last, secondTitle ? "# Pearl\nA historical note.\n" : "# Notebook\nPearl.\n");
  // A local-only title is outside the eligible population in BOTH cases.
  f.edit("wiki/topics/Local.md", "---\nlocal-only: true\n---\n# Pearl\nPrivate notebook.\n");
  const { knowledge } = f.open();
  const sweep = knowledge.reconcileSteps();
  assert.equal(sweep.next().done, false);
  assert.ok(Array.from(sweep).length >= 5);
  assert.equal(knowledge.reconcile().replaced, 0);
  const top = knowledge.search(body, 5, "related");
  assert.equal(top.coverage.truncated, true);
  assert.equal(top.coverage.indexLag, false);
  assert.deepEqual(top.hits.map(hit => hit.title).sort(), ["Basin", "Garden", "Grove", "Jade", "Lagoon"]);
  const sixth = knowledge.read(last);
  assert.ok(knowledge.allowedForModel(sixth.content, sixth));
  const row = f.capture(body).propose(jade + body);
  assert.equal(row.target_rel_path, target);
  const review = f.open().review(row.proposal_id);
  assert.ok(review);
  if (secondTitle) {
    assert.equal(row.status, "NEEDS_REVIEW");
    assert.equal(review.canApply, false);
    assert.equal(review.reviewDigest, null);
    assert.deepEqual(review.gaps, ["target_ambiguous"]);
  } else {
    assert.equal(row.status, "PENDING");
    assert.equal(review.canApply, true);
    assert.ok(review.reviewDigest);
    assert.deepEqual(review.gaps, []);
  }
  assert.deepEqual(f.writes, []);
  assert.equal(f.read(target), jade);
}

function ambiguousBeyondTopFive(f: Fixture) { rankedTitles(f, true); }
function uniqueBeyondTopFive(f: Fixture) { rankedTitles(f, false); }

// The new page has not yet been indexed. Neither a Worker response nor
// a previously issued review should silently commit an ambiguous target.
function lateTitle(f: Fixture, when: "worker" | "approval") {
  const base = "# Birch\nBirch field observations.\n";
  const target = "wiki/topics/Birch.md";
  const other = "wiki/topics/Hazel.md";
  const extra = "# Hazel\nTree observations.\n";
  const body = "Birch grows near Hazel.";
  f.edit(target, base);
  const prepared = f.capture(body).prepare();
  if (when === "worker") f.edit(other, extra);
  const row = prepared.propose(base + body);
  assert.equal(row.target_rel_path, target);
  if (when === "worker") {
    assert.equal(row.status, "NEEDS_REVIEW");
    const view = f.open().review(row.proposal_id);
    assert.ok(view && !view.canApply && !view.reviewDigest);
    assert.deepEqual(view.gaps, ["target_ambiguous"]);
  } else {
    const ticket = f.approve(row);
    f.edit(other, extra);
    assert.throws(() => f.open().apply(ticket.id, ticket.digest), stale);
    assert.equal(f.status(ticket.id), "SUPERSEDED");
  }
  assert.equal(f.read(target), base);
  assert.equal(f.read(other), extra);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.conflicts(), []);
}

function competingTitleDuringWorker(f: Fixture) { lateTitle(f, "worker"); }
function competingTitleBeforeApply(f: Fixture) { lateTitle(f, "approval"); }

function historicalReceipt(f: Fixture) {
  const first = "Maple observations include seeds.";
  const second = "Maple records include drawings.";
  const a = f.capture(first).propose("# Maple\n" + first);
  const target = a.target_rel_path;
  const one = f.approve(a);
  const original = f.open().apply(one.id, one.digest);
  assert.equal(original?.status, "APPLIED");
  const b = f.capture(second).propose(a.proposed_content + second);
  assert.equal(b.target_rel_path, target);
  assert.equal(b.base_content_sha256, a.candidate_sha256);
  assert.notEqual(b.candidate_sha256, a.candidate_sha256);
  const two = f.approve(b);
  assert.equal(f.open().apply(two.id, two.digest)?.status, "APPLIED");
  const index = f.read("wiki/index.md");
  const log = f.read("wiki/log.md");
  const view = f.open().review(one.id);
  assert.ok(view && view.status === "APPLIED" && !view.canApply && view.reviewDigest === null);
  assert.equal(view.diff, a.unified_diff);
  assert.equal(view.claims.some(claim => claim.text === first), true);
  assert.equal(view.claims.some(claim => claim.text === second), false);
  assert.equal(f.resolve(one.id, one.ref), one.digest);
  assert.deepEqual(f.open().apply(one.id, one.digest), original);
  assert.equal(f.status(two.id), "APPLIED");
  // A historical receipt is not an enduring permission to use the source.
  revokeVaultPolicy(f.db, owner);
  assert.equal(f.resolve(one.id, one.ref), null);
  assert.equal(f.open().review(one.id), null);
  assert.throws(() => f.open().apply(one.id, one.digest), stale);
  assert.deepEqual(f.events, [one.id, two.id]);
  const once = [target, "wiki/index.md", "wiki/log.md"];
  assert.deepEqual(f.writes, [...once, ...once]);
  assert.equal(f.read(target), b.proposed_content);
  assert.equal(f.read("wiki/index.md"), index);
  assert.equal(f.read("wiki/log.md"), log);
  assert.deepEqual(f.conflicts(), []);
}

function legacy(f: Fixture) {
  const old = f.store.putProposal(owner, { origin_kind: "ingest", origin_id: "old-ingest",
    target_rel_path: "wiki/topics/Prior.md", base_content_sha256: null, proposed_content: "# Prior\nPrevious text.\n",
    unified_diff: "+Previous text.", wikilinks_json: "[]", index_summary: "Previous text." })!;
  assert.equal(f.open().review(old.proposal_id), null);
  assert.throws(() => f.open().apply(old.proposal_id), /wiki_review_required/);
  assert.throws(() => f.open().knowledge.applyWikiProposal(old.proposal_id), /wiki_review_required/);
  assert.equal(f.status(old.proposal_id), "PENDING");
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.conflicts(), []);
}

async function lint(f: Fixture) {
  f.edit("wiki/index.md", "# Wiki index\n- [[Bamboo]]\n");
  f.edit("wiki/topics/Bamboo.md", "# Bamboo\nAnother [[Ghost|missing reference]].\n");
  f.edit("wiki/topics/Orphan.md", "# Orphan\nStand-alone observations.\n");
  const api = f.open();
  const tool = createWikiLint({ owner, root: f.root, wiki: api.knowledge, guard, staleDays: 120,
    checked: () => false, markChecked() {}, assertActive: api.disclosure.check,
    analyze: async () => assert.fail("deterministic lint should not call a model"), emit() {} });
  assert.equal(await tool.run(Date.now()), 2);
  const rows = f.store.listProposals(owner, "PENDING", 10, 0, "lint");
  const broken = rows.find(row => row.index_summary.startsWith("Broken Wikilink"))!;
  const orphan = rows.find(row => row.index_summary.startsWith("Orphan"))!;
  f.edit(broken.target_rel_path, manual);
  assert.equal(f.open().apply(broken.proposal_id)?.status, "CONFLICT_SAVED");
  assert.equal(f.open().apply(orphan.proposal_id)?.status, "APPLIED");
  assert.equal(f.read(broken.target_rel_path), manual);
  assert.equal(f.read("wiki/index.md"), "# Wiki index\n- [[Bamboo]]\n\n- [[Orphan]]\n");
  assert.equal(f.conflicts().length, 1);
}

for (const check of [documents, notes, aliasConflict, rejectBlocked, excerptScope, rebuild, revoke, conflict, ambiguous, legacy, lint,
  ambiguousBeyondTopFive, uniqueBeyondTopFive, competingTitleDuringWorker, competingTitleBeforeApply, historicalReceipt]) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "aegis-m2-decisions-"));
  try {
    const f = fixture(dir);
    try { await check(f); } finally { f.db.close(); }
    console.log("PASS E06", check.name);
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); }
}
