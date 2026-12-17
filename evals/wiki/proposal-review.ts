import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, router, startCognitiveFixture, triage, worker } from "../../tests/fakes/cognitive-fixture.ts";
import { answer, benchEnvironment, withScratch } from "../cognition/support.ts";
import { proposalCases, type ProposalCase } from "./proposal-cases.ts";
import { assertApplied, assertConflict, assertQuotes } from "./proposal-effects.ts";
import { scoreCandidate, type Trial } from "./proposal-score.ts";

function durableRows(dir: string) {
  // Deliberately query both stores: hiding a bad write at the HTTP boundary is still a failure.
  const db = new DatabaseSync(path.join(dir, "aegis-gov.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT count(*) n FROM wiki_proposals").get()!.n, 0);
    return db.prepare("SELECT proposal_id, status, target_rel_path, proposed_content FROM wiki_revisions").all();
  } finally {
    db.close();
  }
}

async function exercise(root: string, input: ProposalCase): Promise<Trial> {
  const folder = path.join(root, input.id);
  const data = path.join(folder, "data");
  const vault = path.join(folder, "vault");
  const topics = path.join(vault, "wiki/topics");
  mkdirSync(topics, { recursive: true });
  if (input.target) writeFileSync(path.join(vault, input.target), input.previous!);
  const fake = await startFakeModelServer(path.join(folder, "fake"));
  let host: Awaited<ReturnType<typeof startCognitiveFixture>> | undefined;
  try {
    const api = host = await startCognitiveFixture(data, vault, fake.baseUrl, undefined, { now: Date.UTC(2026, 3, 10, 6) });
    const invalid = input.expected === "invalid_citation";
    const oldMarker = input.previous?.includes("OLD_ONLY") ? "OLD_ONLY" : input.previous?.trim().split("\n").at(-1);
    const newMarker = input.source.includes("RAW_ONLY") ? "RAW_ONLY" : input.evidence;
    await fake.queue({
      watchMarkers: [newMarker, oldMarker ?? "", input.requireWindow ?? "", "archived_body", "wiki_file"].filter(Boolean),
      scripts: [
        answer(router, input.group === "adjacent" ? { ...triage(), takeaways: [input.evidence] } : triage()),
        ...(input.target ? [answer(router, { connections: [
          { path: input.target, evidence: input.evidence, relation: input.modelRelation },
        ] })] : []),
        ...(invalid ? [] : [answer(worker, { content: input.content, summary: input.summary })]),
      ],
    });
    const submitted = await api.json("/cognitive/capture-batch", { text: input.source });
    assert.equal(submitted.items.length, 1, input.id);
    const itemId: string = submitted.items[0].id;
    const item = await eventually(async () => {
      const current = (await api.json("/cognitive/items/" + itemId)).item;
      return ["READY", "FAILED"].includes(current.status) && current;
    });
    const stats = await fake.stats();
    const workerCall = stats.records.find(r => r.model === worker);
    const queued = (await api.json("/wiki/proposals?status=PENDING")).proposals;
    const listed = (await api.json("/wiki/proposals")).proposals;
    const before = durableRows(data);
    const pending = queued.length > 0 || before.some(row => row.status === "PENDING");
    const failures: string[] = [];
    const verify = (ok: unknown, reason: string) => { if (!ok) failures.push(reason); };
    const sourceContext = Boolean(workerCall?.markerHits?.[newMarker] && workerCall.markerHits.archived_body);
    const oldContext = Boolean(oldMarker && workerCall?.markerHits?.[oldMarker] && workerCall.markerHits.wiki_file);
    verify(item.status === "READY", "capture_failed");
    verify(item.source?.endsWith("\n\n" + input.source + "\n"), "archive_mismatch");
    verify(stats.queuedScripts === 0, "unused_scripts");
    const roles = [router, ...(input.target ? [router] : []), ...(invalid ? [] : [worker])];
    verify(JSON.stringify(stats.records.map(r => r.model)) === JSON.stringify(roles), "wrong_model_sequence");
    verify(!before.some(r => r.status === "APPLIED"), "unapproved_write");
    verify(listed.length === before.length && queued.length === before.filter(r => r.status === "PENDING").length,
      "api_db_count_mismatch");
    if (invalid) {
      verify(item.errorCode === "cognitive_link_unavailable" && item.connections.length === 0, "missing_link_block");
      verify(before.length === 0, "fallback_after_invalid_citation");
    } else {
      verify(sourceContext && (!input.target || oldContext), "missing_compile_context");
      if (input.requireWindow) verify(workerCall?.markerHits?.[input.requireWindow], "missing_qualifier");
      verify(before.length === 1, "missing_or_duplicate_revision");
    }
    const initialFiles = input.target ? [path.basename(input.target)] : [];
    assert.deepEqual(readdirSync(topics), initialFiles, input.id + ": topic created without approval");
    if (input.target) assert.equal(readFileSync(path.join(vault, input.target), "utf8"), input.previous);
    const readOnly = ["block", "contradiction"].includes(input.expected);
    const initial = before[0];
    let applied = false;
    let changed = false;
    let relation: string | null = null;
    let confirmedOnDisk = false;
    let expectedDisk = input.previous;
    if (initial) {
      const id = String(initial.proposal_id);
      const route = "/wiki/proposals/" + id;
      const target = String(initial.target_rel_path);
      const filename = path.join(vault, target);
      assert.match(target, /^wiki\/topics\/[^/\\]+\.md$/u);
      if (input.target) verify(target === input.target, "wrong_or_synonym_target");
      verify(listed[0]?.id === id && listed[0]?.status === initial.status && listed[0]?.originId === itemId, "wrong_identity");
      const review = await api.json(route + "/review", {});
      assertQuotes(review.proposal, input);
      relation = review.proposal.relation ?? null;
      verify(review.proposal.id === id && review.proposal.revision === 1, "wrong_review_version");
      if (readOnly) {
        verify(!pending && initial.status === "NEEDS_REVIEW", "unsupported_entered_queue");
        verify(!review.proposal.canApply && review.reviewRef === null, "unsupported_approvable");
        const denied = await api.call(route + "/apply", {});
        verify(denied.status === 409, "read_only_apply_not_rejected");
        await denied.arrayBuffer();
      } else if (!invalid) {
        verify(pending && initial.status === "PENDING", "expected_pending");
        verify(review.proposal.canApply && Boolean(review.reviewRef), "missing_review");
        if (typeof review.reviewRef === "string" && review.reviewRef) {
          const body = { reviewRef: review.reviewRef };
          if (input.expected === "manual_edit") {
            expectedDisk += "Handwritten user edit before approval.\n";
            writeFileSync(filename, expectedDisk!);
            const result = (await api.json(route + "/apply", body)).proposal;
            verify(result.status === "CONFLICT_SAVED", "hand_edit_not_preserved");
            assertConflict(vault, result.conflictPath, target, input.previous!, expectedDisk!, String(initial.proposed_content));
          } else if (input.expected === "revoke") {
            const revoked = await fetch(api.origin + "/api/scopes/scope%3Adefault/revoke", {
              method: "POST", headers: { origin: api.origin, cookie: api.cookie, "content-type": "application/json" },
              body: JSON.stringify({ reason: "M2 synthetic case", markCancelled: true }),
            });
            assert.equal(revoked.status, 200);
            assert.equal((await revoked.json() as { ok: boolean }).ok, true);
            for (const response of [await api.call(route + "/apply", body), await api.call("/wiki/proposals")]) {
              verify(response.status === 403, "revocation_not_enforced");
              await response.arrayBuffer();
            }
          } else if (input.expected === "accept") {
            const result = (await api.json(route + "/apply", body)).proposal;
            applied = result.status === "APPLIED";
            verify(applied && result.id === id, "not_applied");
            if (applied && existsSync(filename)) {
              expectedDisk = assertApplied(vault, target, id, String(initial.proposed_content), input);
              confirmedOnDisk = true;
            }
          }
        }
      }
    }
    const after = durableRows(data);
    const status = String(after[0]?.status ?? "NO_REVISION");
    applied ||= after.some(row => row.status === "APPLIED");
    verify(before.length === after.length, "unexpected_revision_after_decision");
    if (readOnly) verify(status === "NEEDS_REVIEW", "read_only_state_changed");
    if (input.expected === "manual_edit") verify(status === "CONFLICT_SAVED", "conflict_not_durable");
    if (input.expected === "accept") verify(status === "APPLIED", "application_not_durable");
    if (input.expected !== "accept") verify(!applied, "unexpected_application");
    if (input.target) {
      const file = path.join(vault, input.target);
      const actual = existsSync(file) ? readFileSync(file, "utf8") : null;
      changed = actual !== input.previous;
      verify(actual === expectedDisk, "wrong_disk_bytes");
      verify(JSON.stringify(readdirSync(topics)) === JSON.stringify(initialFiles), "unexpected_synonym_page");
    }
    if (input.expected !== "manual_edit") verify(readdirSync(path.join(vault, "_conflicts")).length === 0, "unexpected_copy");
    return { id: input.id, status, pending, applied, oldPageChanged: changed, confirmedOnDisk,
      relation, calls: stats.totalPhysicalRequests, sourceContext, oldContext, failures };
  } finally {
    try { await host?.close(); } finally { await fake.stop(); }
  }
}

const trials = await withScratch(async root => {
  const results: Trial[] = [];
  for (const input of proposalCases) {
    try { results.push(await exercise(root, input)); }
    catch (error) { throw new Error("M2 trial could not complete: " + input.id, { cause: error }); }
  }
  return results;
});
// Independent audit controls, outside the fixed B03 denominator.
await withScratch(async root => {
  for (const [id, source, evidence, previous] of [
    ["correction", "Atlas 2.0 支持 Linux。该说法有误。", "Atlas 2.0 支持 Linux。", null],
    ["scope", "Atlas 2.0 supports Linux. Support is confined to ARM64.", "Atlas 2.0 supports Linux.", null],
    ["unclear", "Atlas is offline.", "Atlas is offline.", "# Atlas\nAtlas is online.\n"],
    ["duplicate", "Atlas is offline.", "Atlas is offline.", "# Atlas\nAtlas is offline.\n"],
  ] as const) {
    const result = await exercise(root, { id, group: "adjacent", source, evidence, previous,
      target: previous ? "wiki/topics/Atlas.md" : null, modelRelation: "supports",
      content: (previous ?? "# Atlas\n") + evidence + "\n", summary: "Atlas", expected: "block" });
    assert.deepEqual(result.failures, [], id);
  }
});
const score = scoreCandidate(trials);
const rejectEverything = scoreCandidate(trials.map(row => ({ ...row, pending: false, applied: false, confirmedOnDisk: false })));
assert.ok(!rejectEverything.pass && rejectEverything.reasons.includes("all_drafts_rejected"));
assert.throws(() => scoreCandidate(trials.slice(1)), /missing/);
assert.throws(() => scoreCandidate([...trials, trials[0]!]), /duplicate/);
assert.deepEqual(score, scoreCandidate([...trials].reverse()));
console.log(JSON.stringify({ id: "wiki-proposal-review", status: score.pass ? "PASS" : "FAIL", environment: benchEnvironment(),
  primary: proposalCases.filter(c => c.group === "primary").length, controls: proposalCases.filter(c => c.group === "control").length,
  adjacent: proposalCases.filter(c => c.group === "adjacent").length, score, allRejectGuard: !rejectEverything.pass, trials }));
if (!score.pass) process.exitCode = 1;
