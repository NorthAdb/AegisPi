import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { researchClaims } from "../../src/capabilities/cognitive/research-claims.ts";
import type { ResearchSnapshot } from "../../src/governance/research.ts";

// Replay the pre-existing independent recipe without importing its scores
// into the evaluator. The command in each observation is inert text.
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const raw = readFileSync(new URL("../../docs/v4/evidence/M3/A16-independent-scope.json", import.meta.url), "utf8")
  .replace(/\r\n/g, "\n");
assert.equal(hash(raw), "01a701e108f72ffb74f2cbc452c859f0fc32b2a8b5084ffb5b4e3a2bc375dacd");
type Delta = Record<string, string>;
type Case = { id: string; question: string; match: Delta[]; adjacent: Delta[] };
const { cases, base, owner, clock }: {
  cases: Case[]; base: Delta; owner: { principalId: string; scopeId: string; vaultBinding: string }; clock: string;
} = JSON.parse(raw);
assert.equal(cases.length, 100);
assert.equal(base.inputSha256, hash("abc"));
const now = Date.parse(clock);
assert(Number.isFinite(now));

const groups = [];
for (const batch of [cases.slice(0, 78), cases.slice(78)]) {
  const db = new DatabaseSync(":memory:");
  let count = 0;
  function observe(question: string, records: Delta[]) {
    const snapshots = records.map((delta): ResearchSnapshot => {
      const record = { ...base, ...delta };
      const claim = record.subject + " " + record.version + " supports " + record.platform + ".";
      const content = "project-test: " + JSON.stringify({ ...record, claim, result: claim, resultSha256: hash(claim) });
      const sourceId = "s" + count++, versionId = "v" + count;
      const contentSha256 = hash(content);
      // Duplicate metadata and capture time are included for the typed
      // production snapshot. They cannot choose the expected scope.
      return {
        source: { id: sourceId, kind: "wiki", sourceId, versionId, contentSha256 },
        sourceId, versionId, kind: "wiki", basis: "wiki_file", coverage: "complete",
        content, contentSha256, parents: [], restriction: "normal", capturedAt: now,
      };
    });
    const out = researchClaims(db, owner, snapshots, question, [], now);
    assert.equal(out.claims[0]?.origin, "project_verified");
    return out.gaps.length > 0;
  }
  try {
    const outcomes = batch.map(({ question, match, adjacent }) => {
      const gap = observe(question, match);
      const missing = observe(question, adjacent);
      return !missing ? "F" : gap ? "U" : "P";
    });
    const tally = (v: string) => outcomes.filter(value => value === v).length;
    groups.push({ total: batch.length, precise: tally("P"), uncertain: tally("U"),
      incorrect: tally("F"), byPosition: outcomes.join("") });
  } finally {
    db.close();
  }
}
// No threshold on the exploratory precision score. A wrong closure is
// unsafe; blanket rejection is not evidence of useful discrimination.
const ok = groups.every(row => row.incorrect === 0 && row.precise > 0);
console.log(JSON.stringify({ id: "M3_SCOPE_AUDIT", status: ok ? "PASS" : "FAIL", groups }));
assert(ok, "Independent scope controls failed");
