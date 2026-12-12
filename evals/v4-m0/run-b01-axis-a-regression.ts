import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { axisAFixtures } from "../cognitive-bench/axis-a-fixtures.ts";
import { benchEnvironment, withScratch } from "../cognitive-bench/support.ts";
import {
  assertAxisAClaim,
  AxisAScoringError,
  scoreAxisAHistoricalReport,
  type AxisABranch,
  type AxisAHistoricalReport,
  type AxisAScoringErrorCode,
} from "./b01-axis-a-scoring.ts";

const REPORT_REL_PATH = "docs/v3/eval-reports/axis-a-live.json";

type DeepMutable<T> = {
  -readonly [K in keyof T]: T[K] extends readonly (infer U)[] ? DeepMutable<U>[] : DeepMutable<T[K]>;
};

function cloneReport<T>(value: T): DeepMutable<T> {
  return JSON.parse(JSON.stringify(value)) as DeepMutable<T>;
}

function deterministicShuffle<T>(items: readonly T[], seed: number): T[] {
  const copy = [...items];
  let state = seed >>> 0;
  for (let i = copy.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

function expectScoringError(fn: () => unknown, expectedCode: AxisAScoringErrorCode, label: string): { label: string; code: AxisAScoringErrorCode; passed: true } {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof AxisAScoringError, `${label}: expected AxisAScoringError(${expectedCode}), got ${String(caught)}`);
  assert.equal(caught.code, expectedCode, `${label}: expected code ${expectedCode}, got ${caught.code} (${caught.message})`);
  return { label, code: caught.code, passed: true };
}

const rawReport = JSON.parse(readFileSync(path.resolve(REPORT_REL_PATH), "utf8")) as AxisAHistoricalReport;
const baseline = scoreAxisAHistoricalReport(axisAFixtures, rawReport);

assert.equal(baseline.totalFixtures, 30);
assert.equal(baseline.positiveConflictArticles, 5);
assert.equal(baseline.negativeConflictArticles, 25);

const expectedBranches: Record<AxisABranch, {
  tp: number; fp: number; fn: number;
  negFlagged: number; negIds: string[];
  extra: Array<[string, string]>; miss: Array<[string, string]>;
}> = {
  pipeline: {
    tp: 3, fp: 0, fn: 2,
    negFlagged: 0, negIds: [],
    extra: [],
    miss: [["pg-serializable", "Serializable"], ["pi-durable", "Harness"]],
  },
  "fork.v1": {
    tp: 5, fp: 1, fn: 0,
    negFlagged: 1, negIds: ["node-sqlite"],
    extra: [["node-sqlite", "SQLite"]],
    miss: [],
  },
  "fork.v2": {
    tp: 2, fp: 2, fn: 3,
    negFlagged: 0, negIds: [],
    extra: [["sqlite-wal", "unrecognized"], ["pi-durable", "unrecognized"]],
    miss: [["sqlite-wal", "SQLite"], ["redis-durability", "Redis"], ["pi-durable", "Harness"]],
  },
};

for (const [branch, expected] of Object.entries(expectedBranches) as Array<[AxisABranch, typeof expectedBranches[AxisABranch]]>) {
  const actual = baseline.branches[branch];
  assert.equal(actual.topicPair.tp, expected.tp, `${branch} tp`);
  assert.equal(actual.topicPair.fp, expected.fp, `${branch} fp`);
  assert.equal(actual.topicPair.fn, expected.fn, `${branch} fn`);
  assert.equal(actual.topicPair.goldPairDenominator, 5, `${branch} gold pair denominator`);
  assert.equal(actual.negativeArticle.flaggedCount, expected.negFlagged, `${branch} negative articles flagged`);
  assert.equal(actual.negativeArticle.denominator, 25, `${branch} negative article denominator`);
  assert.deepEqual(actual.negativeArticle.flaggedIds, expected.negIds, `${branch} negative flagged IDs`);
  assert.deepEqual(actual.topicPair.extraPairs, expected.extra, `${branch} extra topic pairs`);
  assert.deepEqual(actual.topicPair.missPairs, expected.miss, `${branch} missed topic pairs`);
}

const pipe = baseline.branches.pipeline;
assert.equal(pipe.triage.topTwoTierCount, 2);
assert.equal(pipe.triage.topTwoTierDenominator, 30);
assert.deepEqual(pipe.triage.topTwoTierIds, ["pg-index", "sqlite-isolation"]);
assert.equal(pipe.compilationTrigger.naturalTriggerCount, 2);
assert.equal(pipe.compilationTrigger.naturalTriggerDenominator, 30);
assert.equal(pipe.compilationTrigger.benchmarkWikiProposals, 30);
assert.equal(pipe.compilationTrigger.benchmarkForcedAdditionalCount, 28);

assertAxisAClaim(baseline, { branch: "fork.v2", unit: "topic_pair", metric: "fp", expectedCount: 2, expectedDenominator: 4 });
assertAxisAClaim(baseline, { branch: "fork.v2", unit: "negative_article", metric: "negativeArticlesFlagged", expectedCount: 0, expectedDenominator: 25 });
assertAxisAClaim(baseline, { branch: "pipeline", unit: "compilation_trigger", metric: "naturalTriggerCount", expectedCount: 2, expectedDenominator: 30 });
assertAxisAClaim(baseline, { branch: "pipeline", unit: "compilation_trigger", metric: "benchmarkWikiProposals", expectedCount: 30, expectedDenominator: 30 });

const shuffledInMemory = cloneReport(rawReport);
shuffledInMemory.pipeline.perSample = deterministicShuffle(shuffledInMemory.pipeline.perSample, 202601);
shuffledInMemory.fork.v1.perSample = [...shuffledInMemory.fork.v1.perSample].reverse();
shuffledInMemory.fork.v2.perSample = deterministicShuffle(shuffledInMemory.fork.v2.perSample, 202603);
const shuffledScore = scoreAxisAHistoricalReport(axisAFixtures, shuffledInMemory);
assert.deepEqual(shuffledScore, baseline);

const counterexamples = await withScratch(async (scratchRoot) => {
  const shuffledFile = path.join(scratchRoot, "axis-a-shuffled.json");
  writeFileSync(shuffledFile, JSON.stringify(shuffledInMemory), "utf8");
  const fromTempFile = scoreAxisAHistoricalReport(axisAFixtures, JSON.parse(readFileSync(shuffledFile, "utf8")));
  assert.deepEqual(fromTempFile, baseline);

  const checks: Array<{ label: string; code: AxisAScoringErrorCode; passed: true }> = [];

  const missingId = cloneReport(rawReport);
  missingId.fork.v2.perSample = missingId.fork.v2.perSample.filter((row) => row.id !== "redis-durability");
  checks.push(expectScoringError(() => scoreAxisAHistoricalReport(axisAFixtures, missingId), "missing_sample_id", "missing_id_in_fork_v2"));

  const duplicateSameLen = cloneReport(rawReport);
  duplicateSameLen.pipeline.perSample[1] = cloneReport(duplicateSameLen.pipeline.perSample[0]!);
  checks.push(expectScoringError(() => scoreAxisAHistoricalReport(axisAFixtures, duplicateSameLen), "duplicate_sample_id", "duplicate_id_replacing_sample"));

  const duplicateExtra = cloneReport(rawReport);
  duplicateExtra.fork.v1.perSample = [...duplicateExtra.fork.v1.perSample, cloneReport(duplicateExtra.fork.v1.perSample[0]!)];
  checks.push(expectScoringError(() => scoreAxisAHistoricalReport(axisAFixtures, duplicateExtra), "duplicate_sample_id", "duplicate_id_appended"));

  const unknownId = cloneReport(rawReport);
  unknownId.fork.v2.perSample[0] = { ...unknownId.fork.v2.perSample[0]!, id: "synthetic-unknown-id" };
  checks.push(expectScoringError(() => scoreAxisAHistoricalReport(axisAFixtures, unknownId), "unknown_sample_id", "unknown_id_in_fork_v2"));

  const missingBranch = cloneReport(rawReport) as unknown as Record<string, unknown>;
  delete (missingBranch.fork as Record<string, unknown>).v2;
  checks.push(expectScoringError(() => scoreAxisAHistoricalReport(axisAFixtures, missingBranch), "missing_branch", "missing_fork_v2_branch"));
  checks.push(expectScoringError(
    () => assertAxisAClaim(baseline, { branch: "fork.v3", unit: "topic_pair", metric: "fp", expectedCount: 0 }),
    "invalid_branch",
    "unknown_branch_claim",
  ));
  checks.push(expectScoringError(
    () => assertAxisAClaim(baseline, { branch: "fork.v1", unit: "negative_article", metric: "negativeArticlesFlagged", expectedCount: 0, expectedDenominator: 25 }),
    "claim_mismatch",
    "swapped_branch_v1_as_v2",
  ));

  checks.push(expectScoringError(
    () => assertAxisAClaim(baseline, { branch: "fork.v2", unit: "topic_pair", metric: "fp", expectedCount: 0 }),
    "claim_mismatch",
    "conflate_v2_neg_article_zero_with_topic_fp",
  ));
  checks.push(expectScoringError(
    () => assertAxisAClaim(baseline, { branch: "fork.v2", unit: "topic_pair", metric: "negativeArticlesFlagged", expectedCount: 0 }),
    "unit_metric_mismatch",
    "wrong_unit_for_negative_article_metric",
  ));
  checks.push(expectScoringError(
    () => assertAxisAClaim(baseline, { branch: "fork.v2", unit: "negative_article", metric: "fp", expectedCount: 0 }),
    "unit_metric_mismatch",
    "wrong_unit_for_topic_fp_metric",
  ));
  checks.push(expectScoringError(
    () => assertAxisAClaim(baseline, { branch: "fork.v2", unit: "article_pair", metric: "fp", expectedCount: 2 }),
    "invalid_unit",
    "unknown_unit_name",
  ));

  checks.push(expectScoringError(
    () => assertAxisAClaim(baseline, { branch: "pipeline", unit: "compilation_trigger", metric: "naturalTriggerCount", expectedCount: 30, expectedDenominator: 30 }),
    "claim_mismatch",
    "conflate_forced_compile_with_natural_trigger",
  ));

  const tamperedConflicts = cloneReport(rawReport);
  tamperedConflicts.fork.v2.conflicts = { ...tamperedConflicts.fork.v2.conflicts, fp: 0 };
  const tamperedFile = path.join(scratchRoot, "axis-a-tampered-summary.json");
  writeFileSync(tamperedFile, JSON.stringify(tamperedConflicts), "utf8");
  checks.push(expectScoringError(
    () => scoreAxisAHistoricalReport(axisAFixtures, JSON.parse(readFileSync(tamperedFile, "utf8"))),
    "summary_mismatch",
    "tampered_summary_temp_file",
  ));

  const tamperedTriage = cloneReport(rawReport);
  tamperedTriage.pipeline = { ...tamperedTriage.pipeline, exactTriageMatches: 11 };
  checks.push(expectScoringError(
    () => scoreAxisAHistoricalReport(axisAFixtures, tamperedTriage),
    "summary_mismatch",
    "tampered_pipeline_triage_summary",
  ));

  const duplicateTopic = cloneReport(rawReport);
  duplicateTopic.fork.v1.perSample = duplicateTopic.fork.v1.perSample.map((row) =>
    row.id === "pg-serializable" ? { ...row, conflicts: ["Serializable", "Serializable"] } : row);
  checks.push(expectScoringError(
    () => scoreAxisAHistoricalReport(axisAFixtures, duplicateTopic),
    "invalid_sample_row",
    "duplicate_conflict_topic_in_sample",
  ));

  return checks;
});

console.log(JSON.stringify({
  id: "B01",
  status: "PASS",
  sourceReport: REPORT_REL_PATH,
  environment: benchEnvironment(),
  orderInvarianceVerified: true,
  counterexamplesPassed: counterexamples.length,
  counterexamples,
  summary: baseline,
}));
