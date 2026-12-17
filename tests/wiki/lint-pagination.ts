import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createWikiStore } from "../../src/capabilities/cognitive/wiki-store.ts";
import { canonicalJson, sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore, type WikiProposal } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb, writeAuditEvent } from "../../src/governance/db.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { revokeVaultPolicy, vaultSourceAt } from "../../src/governance/vault-ledger.ts";
import { putLintFinding } from "../../src/governance/wiki-lint-proposals.ts";
import { createCognitiveDisclosure } from "../../src/runtime/cognitive-disclosure.ts";
import { createCognitivePipeline } from "../../src/runtime/cognitive-pipeline.ts";
import { createRadarScheduler } from "../../src/runtime/radar-scheduler.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";

const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "aegis-m2-lint-"));
const dataDir = join(dir, "data"), root = join(dir, "vault"), file = join(dataDir, "gov.sqlite");
const identity = { principalId: "fixture", scopeId: "scope:fixture" };
const workspace = createVaultWorkspace({ owner: identity, dataDir, legacyRoot: () => undefined,
  preferences: () => ({ trustProfile: "standard", vaultRoot: root }) });
const topic = "wiki/topics/Almanac.md";
const original = "# Almanac\nA missing [[Entry|citation]].\n";
const router = { slotName: "router", provider: "synthetic", modelId: "fixture", baseUrl: "http://127.0.0.1:9",
  outboundAuthorized: true };
const guard = (s: string) => assert.ok(scanMemoryText(s, { capacityChars: 256 * 1024 }).clean);
const hash = (data: unknown) => sha256Hex(canonicalJson(data));
const write = (path: string, value: string) => writeFileSync(join(root, path), value);
let now = Date.UTC(2026, 11, 10, 12);

async function migrate() {
  // Run the signed-off initializer, not today's schema with a forged version.
  for (const source of ["db.ts", "wiki-index-schema.ts"]) {
    const ref = "869eca88576a1150dee2c82d435f211e55cefe0c:src/governance/" + source;
    writeFileSync(join(dir, source), execFileSync("git", ["show", ref], { windowsHide: true }), { flag: "wx" });
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }), { flag: "wx" });
  const prior: typeof import("../../src/governance/db.ts") = await import(pathToFileURL(join(dir, "db.ts")).href);
  const db = prior.openGovernanceDb(file).db;
  try {
    assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 21);
    db.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES(?,1,1,?)")
      .run(identity.scopeId, JSON.stringify([identity.principalId]));
    const owner = { ...identity, vaultBinding: workspace.binding(db, identity).id };
    const store = createCognitiveStore(db);
    const digest = sha256Hex(original);
    const rows = ["Broken Wikilink", "Stale"].map(kind => store.putProposal(owner, {
      origin_kind: "lint", origin_id: hash([owner.vaultBinding, kind, topic, digest, kind === "Stale" ? null : ["Entry"]]),
      target_rel_path: topic, base_content_sha256: digest, proposed_content: "# Historical " + kind,
      unified_diff: "+ Historical " + kind, index_summary: kind, wikilinks_json: "[]",
    })!);
    // A completed v21 quiet/manual pass and its model batch both exist.
    const entityId = hash([owner.principalId, owner.scopeId, owner.vaultBinding]);
    writeAuditEvent(db, { entityId, entityType: "wiki_lint", eventKey: "manual:" + now,
      eventType: "wiki_lint_completed", occurredAt: now - 1 });
    writeAuditEvent(db, { entityId, entityType: "wiki_lint_check", eventKey: hash([[topic, digest, null, null, true]]),
      eventType: "wiki_lint_check_completed", occurredAt: now - 1 });
    return { owner, rows };
  } finally { db.close(); }
}

async function run() {
  mkdirSync(root);
  ensureVaultStructure(root, dataDir);
  write("wiki/index.md", "# Wiki index\n- [[Almanac]]\n");
  write(topic, original);
  const old = new Date(Date.UTC(2025, 0, 1));
  utimesSync(join(root, topic), old, old);
  const { owner, rows } = await migrate();
  const { db } = openGovernanceDb(file);
  const store = createCognitiveStore(db);
  const host = { govDb: db, isAcceptingCommands: true, config: { now: () => now, zone: "UTC",
    modelSlots: [router], vault: { registeredSecretMarkersForAudit: () => [] } } } as unknown as
    Parameters<typeof createCognitiveDisclosure>[0];
  const writer = workspace.writer(db, identity, "UTC");
  const permission = () => createCognitiveDisclosure(host, owner, "router", () => workspace.binding(db, identity).root, guard);
  const wiki = (disclosure = permission()) => createWikiStore({ db, owner, root, writer, guard, zone: "UTC",
    disclosure, mayDisclose: disclosure.mayDisclose });
  let calls = 0;
  const events: string[] = [];
  const radar = createRadarScheduler({ host: () => host, owner: () => owner, assertActive: () => ({ root }),
    wiki: (_owner, _standard, disclosure) => wiki(disclosure), writer: () => writer, permission, guard,
    enqueue: () => assert.fail("unexpected intake"), emit: (_, event, id) => {
      assert.equal(event, "wiki_proposal_created"); events.push(id);
    }, analyze: async (_, request) => {
      assert.ok(request.authorized());
      request.check(router);
      calls++;
      return { value: { findings: [{ index: 0, kind: "Stale", reason: "Recheck the publication date." }] }, costMu: 0 };
    } });
  const pipeline = createCognitivePipeline({ ...identity, vault: workspace, host: () => host });
  const service = pipeline.console(identity.principalId, identity.scopeId);
  const scan = () => radar.console(owner).lint();
  const pending = () => store.listProposals(owner, "PENDING", 100, 0, "lint");
  const current = (row: WikiProposal) => store.getProposal(owner, row.proposal_id)!;
  try {
    assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 24);
    for (const old of rows) assert.equal(current(old).status, "SUPERSEDED");
    await scan();
    const fresh = pending();
    assert.equal(calls, 1);
    assert.equal(fresh.length, 2);
    assert.equal(events.length, 2);
    assert.deepEqual(fresh.map(row => row.index_summary.split(" · ")[0]).sort(), ["Broken Wikilink", "Stale"]);
    for (const old of rows) {
      assert.equal(current(old).origin_id, old.origin_id);
      assert.equal(current(old).unified_diff, old.unified_diff);
      assert.equal(wiki().applyWikiProposal(old.proposal_id)?.status, "SUPERSEDED");
      assert.equal(vaultSourceAt(db, owner, "authority:" + old.proposal_id, "proposal"), null);
    }
    for (const row of fresh) {
      assert.ok(!rows.some(old => old.proposal_id === row.proposal_id || old.origin_id === row.origin_id));
      assert.ok(vaultSourceAt(db, owner, "authority:" + row.proposal_id, "proposal"));
    }
    await scan();
    now += 60_000;
    await scan();
    assert.equal(calls, 1);
    assert.deepEqual(pending(), fresh);
    assert.equal(events.length, 2);
    const stale = fresh.find(row => row.index_summary.startsWith("Stale"))!;
    const broken = fresh.find(row => row.index_summary.startsWith("Broken"))!;
    assert.ok(store.decideProposal(owner, stale.proposal_id, "REJECTED"));
    revokeVaultPolicy(db, owner);
    assert.throws(() => wiki().applyWikiProposal(broken.proposal_id), /wiki_revision_stale/u);
    router.outboundAuthorized = false;
    await assert.rejects(async () => scan(), /cognitive_disclosure_required/u);
    router.outboundAuthorized = true;
    assert.equal(readFileSync(join(root, topic), "utf8"), original);
    db.exec("CREATE TEMP TRIGGER stop_lint BEFORE INSERT ON vault_versions WHEN NEW.kind='proposal' AND NEW.path LIKE 'authority:%' " +
      "BEGIN SELECT RAISE(ABORT,'authority interrupted'); END");
    await assert.rejects(async () => scan(), /authority interrupted/u);
    assert.deepEqual(pending(), [broken]);
    assert.equal(events.length, 2);
    db.exec("DROP TRIGGER stop_lint");
    await scan();
    assert.equal(current(stale).status, "REJECTED");
    assert.equal(current(broken).status, "SUPERSEDED");
    assert.equal(pending().length, 1);
    assert.equal(events.length, 3);
    const replacement = pending()[0]!;
    assert.notEqual(replacement.proposal_id, broken.proposal_id);
    assert.equal(wiki().applyWikiProposal(replacement.proposal_id)?.status, "APPLIED");
    assert.equal(readFileSync(join(root, topic), "utf8"), "# Almanac\nA missing citation.\n");
    for (const row of rows) {
      assert.equal(putLintFinding(db, owner, row, () => false, () => assert.fail("decided finding reissued")), null);
    }
    assert.equal(pending().length, 0);

    // Fill more than two raw batches with newer but unreadable findings.
    // Sort tie-breaking and offsets are defined over the surviving rows only.
    const target = "wiki/topics/Calendar.md";
    write(target, "# Calendar\n");
    const shown: WikiProposal[] = [];
    for (const [source, count] of [["wiki/topics/Older.md", 4], ["wiki/topics/Removed.md", 37]] as const) {
      write(source, "# A source for this proposal.\n");
      const reader = wiki();
      reader.topicSnapshot(source);
      const base = reader.topicSnapshot(target);
      for (let index = 0; index < count; index++) {
        const row = reader.propose(hash([source, index]), target, base, "# Calendar\nSuggestion " + index + "\n",
          "Suggestion " + index, "lint", [source])!;
        if (count === 4) shown.push(row);
        db.prepare("UPDATE wiki_proposals SET created_at=? WHERE proposal_id=?").run(count, row.proposal_id);
      }
    }
    write("wiki/topics/Removed.md", "# A different publication.\n");
    assert.ok(store.decideProposal(owner, shown.pop()!.proposal_id, "REJECTED"));
    shown.sort((a, b) => a.proposal_id < b.proposal_id ? -1 : 1);
    assert.equal(pending().length, 40);
    const ids = (offset: number) => service.proposals("PENDING", 2, offset, "lint").map(row => row.id);
    assert.deepEqual(ids(0), shown.slice(0, 2).map(row => row.proposal_id));
    assert.deepEqual(ids(1), shown.slice(1).map(row => row.proposal_id));
    assert.deepEqual(ids(2), [shown[2]!.proposal_id]);
    assert.deepEqual(ids(3), []);
    assert.deepEqual(service.proposals("PENDING", 2, 0, "ingest"), []);
    assert.deepEqual(service.proposals("PENDING", 2, 0).map(row => row.id), ids(0));
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    console.log(JSON.stringify({ status: "PASS", migration: [21, 24], historical: 2, issued: events.length,
      scriptedAnalyses: calls, rawPending: 40, visiblePending: 3, pageSize: 2 }));
  } finally {
    await radar.stop();
    await pipeline.stop();
    db.close();
  }
}

try { await run(); } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
