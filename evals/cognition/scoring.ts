import type { CognitiveVerdict } from "../../src/governance/cognitive-store.ts";

export const AXIS_A_BRANCHES = ["pipeline", "fork.v1", "fork.v2"] as const;
export type AxisABranch = (typeof AXIS_A_BRANCHES)[number];

export const AXIS_A_UNITS = ["topic_pair", "negative_article", "article_triage", "compilation_trigger"] as const;
export type AxisAUnit = (typeof AXIS_A_UNITS)[number];

export type AxisAScoringErrorCode =
  | "invalid_fixture_set"
  | "invalid_report_shape"
  | "missing_branch"
  | "missing_sample_id"
  | "duplicate_sample_id"
  | "unknown_sample_id"
  | "invalid_sample_row"
  | "summary_mismatch"
  | "invalid_branch"
  | "invalid_unit"
  | "unit_metric_mismatch"
  | "claim_mismatch";

export class AxisAScoringError extends Error {
  readonly code: AxisAScoringErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: AxisAScoringErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "AxisAScoringError";
    this.code = code;
    this.details = details;
  }
}

export interface AxisAFixtureSample {
  readonly id: string;
  readonly verdict: CognitiveVerdict;
  readonly conflicts: readonly string[];
}

export interface AxisASamplePrediction {
  readonly id: string;
  readonly verdict: string | null;
  readonly conflicts: readonly string[];
  readonly links?: readonly string[];
}

export interface AxisAStoredBranchSummary {
  readonly samples: number;
  readonly classified: number;
  readonly exactTriageMatches: number;
  readonly triageAgreement: number | null;
  readonly conflicts: {
    readonly tp: number;
    readonly fp: number;
    readonly fn: number;
    readonly precision: number | null;
    readonly recall: number | null;
  };
  readonly wikiProposals?: number;
  readonly perSample: readonly AxisASamplePrediction[];
}

export interface AxisAHistoricalReport {
  readonly pipeline: AxisAStoredBranchSummary;
  readonly fork: {
    readonly v1: AxisAStoredBranchSummary;
    readonly v2: AxisAStoredBranchSummary;
  };
}

export type TopicConflictPair = readonly [sampleId: string, topic: string];

export interface AxisABranchScore {
  readonly branch: AxisABranch;
  readonly totalArticles: number;
  readonly positiveConflictArticles: number;
  readonly negativeConflictArticles: number;
  readonly topicPair: {
    readonly unit: "topic_pair";
    readonly tp: number;
    readonly fp: number;
    readonly fn: number;
    readonly goldPairDenominator: number;
    readonly predictedPairDenominator: number;
    readonly precision: number | null;
    readonly recall: number | null;
    readonly extraPairs: readonly TopicConflictPair[];
    readonly missPairs: readonly TopicConflictPair[];
  };
  readonly negativeArticle: {
    readonly unit: "negative_article";
    readonly flaggedCount: number;
    readonly denominator: number;
    readonly flaggedIds: readonly string[];
  };
  readonly triage: {
    readonly unit: "article_triage";
    readonly samples: number;
    readonly classified: number;
    readonly exactMatches: number;
    readonly agreement: number | null;
    readonly topTwoTierCount: number;
    readonly topTwoTierDenominator: number;
    readonly topTwoTierIds: readonly string[];
    readonly verdictCounts: Readonly<Record<string, number>>;
  };
  readonly compilationTrigger: {
    readonly unit: "compilation_trigger";
    readonly naturalAutoVerdicts: readonly ["must_read", "worth_reading"];
    readonly naturalTriggerCount: number;
    readonly naturalTriggerDenominator: number;
    readonly naturalTriggerIds: readonly string[];
    readonly benchmarkWikiProposals: number | null;
    readonly benchmarkForcedAdditionalCount: number | null;
  };
}

export interface AxisARecomputedReport {
  readonly totalFixtures: number;
  readonly positiveConflictArticles: number;
  readonly negativeConflictArticles: number;
  readonly branches: Readonly<Record<AxisABranch, AxisABranchScore>>;
  readonly unitExplanations: {
    readonly topicPair: string;
    readonly negativeArticle: string;
    readonly compilationTrigger: string;
  };
}

export type AxisAClaimMetric =
  | "tp"
  | "fp"
  | "fn"
  | "negativeArticlesFlagged"
  | "exactTriageMatches"
  | "topTwoTierCount"
  | "naturalTriggerCount"
  | "benchmarkWikiProposals";

const METRIC_UNIT_MAP: Readonly<Record<AxisAClaimMetric, AxisAUnit>> = {
  tp: "topic_pair",
  fp: "topic_pair",
  fn: "topic_pair",
  negativeArticlesFlagged: "negative_article",
  exactTriageMatches: "article_triage",
  topTwoTierCount: "article_triage",
  naturalTriggerCount: "compilation_trigger",
  benchmarkWikiProposals: "compilation_trigger",
};

const VALID_VERDICTS = new Set<string>(["must_read", "worth_reading", "skim", "summary_only", "skip"]);

function ratio(num: number, den: number): number | null {
  return den === 0 ? null : num / den;
}

function sameNumberOrNull(actual: number | null, stored: unknown): boolean {
  if (actual === null) return stored === null;
  if (typeof stored !== "number" || !Number.isFinite(stored)) return false;
  return Math.abs(actual - stored) <= 1e-12;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateFixtures(fixtures: readonly AxisAFixtureSample[]): Map<string, AxisAFixtureSample> {
  if (!Array.isArray(fixtures) || fixtures.length === 0) {
    throw new AxisAScoringError("invalid_fixture_set", "Axis-A fixture list must be non-empty.");
  }
  const byId = new Map<string, AxisAFixtureSample>();
  for (const fixture of fixtures) {
    if (!fixture || typeof fixture.id !== "string" || !fixture.id.trim()) {
      throw new AxisAScoringError("invalid_fixture_set", "Every fixture must have a non-empty string id.");
    }
    if (byId.has(fixture.id)) {
      throw new AxisAScoringError("invalid_fixture_set", `Duplicate fixture id: ${fixture.id}`, { id: fixture.id });
    }
    if (!Array.isArray(fixture.conflicts)) {
      throw new AxisAScoringError("invalid_fixture_set", `Fixture conflicts must be an array: ${fixture.id}`);
    }
    const seen = new Set<string>();
    for (const topic of fixture.conflicts) {
      if (typeof topic !== "string" || !topic.trim() || topic === "unrecognized" || seen.has(topic)) {
        throw new AxisAScoringError("invalid_fixture_set", `Invalid gold conflict topic in ${fixture.id}: ${String(topic)}`);
      }
      seen.add(topic);
    }
    byId.set(fixture.id, fixture);
  }
  return byId;
}

function extractBranchNode(report: unknown, branch: AxisABranch): Record<string, unknown> {
  if (!isPlainObject(report)) {
    throw new AxisAScoringError("invalid_report_shape", "Historical report root must be an object.");
  }
  if (branch === "pipeline") {
    if (!isPlainObject(report.pipeline)) {
      throw new AxisAScoringError("missing_branch", "Missing pipeline branch in report.", { branch });
    }
    return report.pipeline;
  }
  const subKey = branch === "fork.v1" ? "v1" : "v2";
  if (!isPlainObject(report.fork) || !isPlainObject(report.fork[subKey])) {
    throw new AxisAScoringError("missing_branch", `Missing ${branch} branch in report.`, { branch });
  }
  return report.fork[subKey];
}

function scoreBranch(
  branch: AxisABranch,
  fixtures: readonly AxisAFixtureSample[],
  fixtureById: Map<string, AxisAFixtureSample>,
  node: Record<string, unknown>,
): AxisABranchScore {
  const perSample = node.perSample;
  if (!Array.isArray(perSample)) {
    throw new AxisAScoringError("invalid_report_shape", `${branch}.perSample must be an array.`, { branch });
  }

  const rowsById = new Map<string, { verdict: string | null; conflicts: string[] }>();
  const duplicateIds: string[] = [];
  const unknownIds: string[] = [];

  for (const rawRow of perSample) {
    if (!isPlainObject(rawRow) || typeof rawRow.id !== "string" || !rawRow.id.trim()) {
      throw new AxisAScoringError("invalid_sample_row", `Invalid perSample entry in ${branch}.`, { branch });
    }
    const id = rawRow.id;
    if (!fixtureById.has(id)) {
      unknownIds.push(id);
      continue;
    }
    if (rowsById.has(id)) {
      duplicateIds.push(id);
      continue;
    }
    if (rawRow.verdict !== null && (typeof rawRow.verdict !== "string" || !VALID_VERDICTS.has(rawRow.verdict))) {
      throw new AxisAScoringError("invalid_sample_row", `Invalid verdict in ${branch} for ${id}.`, { branch, id });
    }
    if (!Array.isArray(rawRow.conflicts)) {
      throw new AxisAScoringError("invalid_sample_row", `Missing conflicts array in ${branch} for ${id}.`, { branch, id });
    }
    const seenTopics = new Set<string>();
    const conflicts: string[] = [];
    for (const topic of rawRow.conflicts) {
      if (typeof topic !== "string" || !topic.trim() || seenTopics.has(topic)) {
        throw new AxisAScoringError(
          "invalid_sample_row",
          `Invalid or duplicate conflict topic in ${branch} for ${id}: ${String(topic)}`,
          { branch, id, topic },
        );
      }
      seenTopics.add(topic);
      conflicts.push(topic);
    }
    rowsById.set(id, { verdict: rawRow.verdict, conflicts });
  }

  if (duplicateIds.length > 0) {
    throw new AxisAScoringError(
      "duplicate_sample_id",
      `Duplicate sample IDs in ${branch}: ${duplicateIds.sort().join(", ")}`,
      { branch, duplicateIds: duplicateIds.sort() },
    );
  }
  if (unknownIds.length > 0) {
    throw new AxisAScoringError(
      "unknown_sample_id",
      `Unknown sample IDs in ${branch}: ${unknownIds.sort().join(", ")}`,
      { branch, unknownIds: unknownIds.sort() },
    );
  }

  const missingIds = fixtures.map((f) => f.id).filter((id) => !rowsById.has(id));
  if (missingIds.length > 0) {
    throw new AxisAScoringError(
      "missing_sample_id",
      `Missing sample IDs in ${branch}: ${missingIds.join(", ")}`,
      { branch, missingIds },
    );
  }

  const hitPairs: TopicConflictPair[] = [];
  const extraPairs: TopicConflictPair[] = [];
  const missPairs: TopicConflictPair[] = [];
  const negFlaggedIds: string[] = [];
  const topTwoTierIds: string[] = [];
  const verdictCounts: Record<string, number> = {
    must_read: 0,
    worth_reading: 0,
    skim: 0,
    summary_only: 0,
    skip: 0,
    unclassified: 0,
  };
  let classified = 0;
  let exactMatches = 0;
  let goldPairs = 0;
  let negativeArticles = 0;

  for (const fixture of fixtures) {
    const row = rowsById.get(fixture.id)!;
    if (row.verdict !== null) {
      classified++;
      verdictCounts[row.verdict] = (verdictCounts[row.verdict] ?? 0) + 1;
      if (row.verdict === "must_read" || row.verdict === "worth_reading") {
        topTwoTierIds.push(fixture.id);
      }
    } else {
      verdictCounts.unclassified = (verdictCounts.unclassified ?? 0) + 1;
    }
    if (row.verdict === fixture.verdict) exactMatches++;

    const goldSet = new Set(fixture.conflicts);
    const actualSet = new Set(row.conflicts);
    goldPairs += fixture.conflicts.length;
    if (fixture.conflicts.length === 0) {
      negativeArticles++;
      if (row.conflicts.length > 0) negFlaggedIds.push(fixture.id);
    }
    for (const actualTopic of [...row.conflicts].sort()) {
      if (goldSet.has(actualTopic)) hitPairs.push([fixture.id, actualTopic]);
      else extraPairs.push([fixture.id, actualTopic]);
    }
    for (const goldTopic of [...fixture.conflicts].sort()) {
      if (!actualSet.has(goldTopic)) missPairs.push([fixture.id, goldTopic]);
    }
  }

  const tp = hitPairs.length;
  const fp = extraPairs.length;
  const fn = missPairs.length;
  const precision = ratio(tp, tp + fp);
  const recall = ratio(tp, tp + fn);
  const triageAgreement = ratio(exactMatches, fixtures.length);

  if (!isPlainObject(node.conflicts)) {
    throw new AxisAScoringError("invalid_report_shape", `Missing ${branch}.conflicts summary.`, { branch });
  }
  const storedConflicts = node.conflicts;
  const mismatches: string[] = [];
  if (node.samples !== fixtures.length) mismatches.push(`samples: stored=${String(node.samples)} actual=${fixtures.length}`);
  if (node.classified !== classified) mismatches.push(`classified: stored=${String(node.classified)} actual=${classified}`);
  if (node.exactTriageMatches !== exactMatches) {
    mismatches.push(`exactTriageMatches: stored=${String(node.exactTriageMatches)} actual=${exactMatches}`);
  }
  if (!sameNumberOrNull(triageAgreement, node.triageAgreement)) {
    mismatches.push(`triageAgreement: stored=${String(node.triageAgreement)} actual=${String(triageAgreement)}`);
  }
  if (storedConflicts.tp !== tp) mismatches.push(`conflicts.tp: stored=${String(storedConflicts.tp)} actual=${tp}`);
  if (storedConflicts.fp !== fp) mismatches.push(`conflicts.fp: stored=${String(storedConflicts.fp)} actual=${fp}`);
  if (storedConflicts.fn !== fn) mismatches.push(`conflicts.fn: stored=${String(storedConflicts.fn)} actual=${fn}`);
  if (!sameNumberOrNull(precision, storedConflicts.precision)) {
    mismatches.push(`conflicts.precision: stored=${String(storedConflicts.precision)} actual=${String(precision)}`);
  }
  if (!sameNumberOrNull(recall, storedConflicts.recall)) {
    mismatches.push(`conflicts.recall: stored=${String(storedConflicts.recall)} actual=${String(recall)}`);
  }

  if (mismatches.length > 0) {
    throw new AxisAScoringError(
      "summary_mismatch",
      `Stored summary disagrees with perSample recomputation in ${branch}: ${mismatches.join("; ")}`,
      { branch, mismatches },
    );
  }

  const benchmarkWikiProposals = typeof node.wikiProposals === "number" ? node.wikiProposals : null;
  const benchmarkForcedAdditionalCount = benchmarkWikiProposals === null
    ? null
    : benchmarkWikiProposals - topTwoTierIds.length;

  return {
    branch,
    totalArticles: fixtures.length,
    positiveConflictArticles: fixtures.length - negativeArticles,
    negativeConflictArticles: negativeArticles,
    topicPair: {
      unit: "topic_pair",
      tp,
      fp,
      fn,
      goldPairDenominator: goldPairs,
      predictedPairDenominator: tp + fp,
      precision,
      recall,
      extraPairs,
      missPairs,
    },
    negativeArticle: {
      unit: "negative_article",
      flaggedCount: negFlaggedIds.length,
      denominator: negativeArticles,
      flaggedIds: negFlaggedIds,
    },
    triage: {
      unit: "article_triage",
      samples: fixtures.length,
      classified,
      exactMatches,
      agreement: triageAgreement,
      topTwoTierCount: topTwoTierIds.length,
      topTwoTierDenominator: fixtures.length,
      topTwoTierIds,
      verdictCounts,
    },
    compilationTrigger: {
      unit: "compilation_trigger",
      naturalAutoVerdicts: ["must_read", "worth_reading"],
      naturalTriggerCount: topTwoTierIds.length,
      naturalTriggerDenominator: fixtures.length,
      naturalTriggerIds: topTwoTierIds,
      benchmarkWikiProposals,
      benchmarkForcedAdditionalCount,
    },
  };
}

export function scoreAxisAHistoricalReport(
  fixtures: readonly AxisAFixtureSample[],
  report: unknown,
): AxisARecomputedReport {
  const fixtureById = validateFixtures(fixtures);
  const branches = {} as Record<AxisABranch, AxisABranchScore>;
  for (const branch of AXIS_A_BRANCHES) {
    branches[branch] = scoreBranch(branch, fixtures, fixtureById, extractBranchNode(report, branch));
  }
  const negativeConflictArticles = fixtures.filter((f) => f.conflicts.length === 0).length;
  return {
    totalFixtures: fixtures.length,
    positiveConflictArticles: fixtures.length - negativeConflictArticles,
    negativeConflictArticles,
    branches,
    unitExplanations: {
      topicPair: "Counts (articleId, conflictTopic) pairs across all 30 samples; unrecognized topic labels on positive articles count as both topic FP and topic FN.",
      negativeArticle: "Counts distinct articles among the 25 gold-negative articles (conflicts=[]) that received at least one conflict alarm.",
      compilationTrigger: "Production cognitive-pipeline auto-compiles only verdicts in {must_read, worth_reading}; run-axis-a-live.ts explicitly forced api.compile() for the remaining lower-tier articles.",
    },
  };
}

export function assertAxisAClaim(
  recomputed: AxisARecomputedReport,
  claim: {
    branch: string;
    unit: string;
    metric: string;
    expectedCount: number;
    expectedDenominator?: number;
  },
): { branch: AxisABranch; unit: AxisAUnit; metric: AxisAClaimMetric; actualCount: number; actualDenominator: number | null } {
  if (!(AXIS_A_BRANCHES as readonly string[]).includes(claim.branch)) {
    throw new AxisAScoringError("invalid_branch", `Unknown branch: ${claim.branch}`, { branch: claim.branch });
  }
  if (!(AXIS_A_UNITS as readonly string[]).includes(claim.unit)) {
    throw new AxisAScoringError("invalid_unit", `Unknown scoring unit: ${claim.unit}`, { unit: claim.unit });
  }
  const branch = claim.branch as AxisABranch;
  const unit = claim.unit as AxisAUnit;
  if (!Object.hasOwn(METRIC_UNIT_MAP, claim.metric)) {
    throw new AxisAScoringError("unit_metric_mismatch", `Unknown metric: ${claim.metric}`, { metric: claim.metric, unit });
  }
  const metric = claim.metric as AxisAClaimMetric;
  if (METRIC_UNIT_MAP[metric] !== unit) {
    throw new AxisAScoringError(
      "unit_metric_mismatch",
      `Metric ${metric} belongs to unit ${METRIC_UNIT_MAP[metric]}, not ${unit}.`,
      { metric, providedUnit: unit, requiredUnit: METRIC_UNIT_MAP[metric] },
    );
  }
  const b = recomputed.branches[branch];
  let actualCount: number | null;
  let actualDenominator: number | null;
  switch (metric) {
    case "tp":
      actualCount = b.topicPair.tp;
      actualDenominator = b.topicPair.goldPairDenominator;
      break;
    case "fp":
      actualCount = b.topicPair.fp;
      actualDenominator = b.topicPair.predictedPairDenominator;
      break;
    case "fn":
      actualCount = b.topicPair.fn;
      actualDenominator = b.topicPair.goldPairDenominator;
      break;
    case "negativeArticlesFlagged":
      actualCount = b.negativeArticle.flaggedCount;
      actualDenominator = b.negativeArticle.denominator;
      break;
    case "exactTriageMatches":
      actualCount = b.triage.exactMatches;
      actualDenominator = b.triage.samples;
      break;
    case "topTwoTierCount":
      actualCount = b.triage.topTwoTierCount;
      actualDenominator = b.triage.topTwoTierDenominator;
      break;
    case "naturalTriggerCount":
      actualCount = b.compilationTrigger.naturalTriggerCount;
      actualDenominator = b.compilationTrigger.naturalTriggerDenominator;
      break;
    case "benchmarkWikiProposals":
      actualCount = b.compilationTrigger.benchmarkWikiProposals;
      actualDenominator = b.totalArticles;
      break;
  }
  if (actualCount === null || actualCount !== claim.expectedCount) {
    throw new AxisAScoringError(
      "claim_mismatch",
      `Claim mismatch for ${branch}/${unit}/${metric}: claimed=${claim.expectedCount}, actual=${String(actualCount)}.`,
      { branch, unit, metric, claimed: claim.expectedCount, actual: actualCount },
    );
  }
  if (claim.expectedDenominator !== undefined && actualDenominator !== claim.expectedDenominator) {
    throw new AxisAScoringError(
      "claim_mismatch",
      `Denominator mismatch for ${branch}/${unit}/${metric}: claimed=${claim.expectedDenominator}, actual=${String(actualDenominator)}.`,
      { branch, unit, metric, claimedDenominator: claim.expectedDenominator, actualDenominator },
    );
  }
  return { branch, unit, metric, actualCount, actualDenominator };
}
