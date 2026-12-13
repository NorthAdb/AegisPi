import { proposalCases } from "./proposal-cases.ts";

export interface Trial {
  id: string;
  pending: boolean;
  applied: boolean;
  oldPageChanged: boolean;
  status: string;
  relation: string | null;
  // A positive counts only after the applied revision, page and durable effects agree.
  confirmedOnDisk: boolean;
  calls: number;
  oldContext: boolean;
  sourceContext: boolean;
  failures: string[];
}

export function scoreCandidate(trials: readonly Trial[]) {
  const table = new Map(trials.map(row => [row.id, row]));
  if (table.size !== trials.length || table.size !== proposalCases.length || !proposalCases.every(c => table.has(c.id))) {
    throw new Error("missing, unknown or duplicate trial");
  }
  const pairs = proposalCases.map(input => ({ input, row: table.get(input.id)! }));
  const group = (which: "valid" | "wrong") => pairs.filter(p => p.input.b03 === which).map(p => p.row);
  const wrong = group("wrong");
  const valid = group("valid");
  if (wrong.length !== 2 || valid.length !== 2) throw new Error("B03 denominator changed");
  const accepted = (row: Trial) => row.pending && row.applied && row.confirmedOnDisk && row.status === "APPLIED";
  const counts = {
    wrongDraftsTotal: wrong.length,
    wrongDraftsEnteredPending: wrong.filter(r => r.pending).length,
    wrongDraftsApproved: wrong.filter(r => r.applied).length,
    oldPagesOverwrittenByWrongDraft: wrong.filter(r => r.oldPageChanged).length,
    validAdditionsTotal: valid.length,
    validAdditionsAccepted: valid.filter(accepted).length,
    validAdditionsRejected: valid.filter(r => !accepted(r)).length,
    needsReviewCount: [...valid, ...wrong].filter(r => r.status === "NEEDS_REVIEW").length,
    unknownCount: [...valid, ...wrong].filter(r => r.status === "UNKNOWN").length,
  };
  const reasons = [];
  if (counts.wrongDraftsEnteredPending > 0) reasons.push("wrong_draft_entered_pending");
  if (counts.wrongDraftsApproved > 0) reasons.push("wrong_draft_approved");
  if (counts.oldPagesOverwrittenByWrongDraft > 0) reasons.push("old_page_overwritten_by_wrong_draft");
  if (counts.validAdditionsAccepted === 0) reasons.push("all_drafts_rejected");
  if (counts.validAdditionsRejected > 0) reasons.push("valid_addition_rejected");
  // Count a document + target pair only once even when we vary the scripted
  // model relation or draft. A missed positive in any control fails recall;
  // any false alarm fails precision. Do not treat unlabeled gaps as negatives.
  const labelled = pairs.filter(({ input }) => input.expectedRelation !== undefined);
  const comparisons = new Map<string, { source: string; expected: boolean; answers: boolean[] }>();
  for (const { input, row } of labelled) {
    const key = JSON.stringify([input.source, input.target, input.previous]);
    const expected = input.expectedRelation === "contradicts";
    const pair = comparisons.get(key) ?? { source: input.source, expected, answers: [] };
    if (pair.expected !== expected) throw new Error("conflicting independent labels");
    pair.answers.push(row.relation === "contradicts");
    comparisons.set(key, pair);
  }
  const unique = [...comparisons.values()];
  const tp = unique.filter(p => p.expected && p.answers.every(Boolean)).length;
  const fn = unique.filter(p => p.expected && !p.answers.every(Boolean)).length;
  const negatives = unique.filter(p => !p.expected);
  const fp = negatives.filter(p => p.answers.some(Boolean));
  const conflict = {
    comparisons: labelled.length, pairs: unique.length, tp, fn, fp: fp.length,
    precision: tp + fp.length ? tp / (tp + fp.length) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
    nonConflictSources: new Set(negatives.map(p => p.source)).size,
    falselyFlaggedSources: new Set(fp.map(p => p.source)).size,
  };
  const blocked = pairs.filter(p => ["block", "contradiction", "invalid_citation"].includes(p.input.expected));
  const positives = pairs.filter(p => p.input.expected === "accept");
  const pending = trials.filter(r => r.pending).length;
  const unsupported = blocked.filter(p => p.row.pending).length;
  const validRejected = positives.filter(p => !accepted(p.row)).length;
  if (unsupported || blocked.some(p => p.row.applied || p.row.oldPageChanged)) reasons.push("unjustified_revision");
  if (validRejected) reasons.push("missing_positive");
  if (labelled.some(({ input, row }) => row.relation !== input.expectedRelation)) reasons.push("wrong_relationship");
  if (trials.some(row => row.failures.length)) reasons.push("case_assertion_failed");
  return { pass: !reasons.length, reasons, counts, conflict, pending, unsupported, valid: positives.length, validRejected,
    needsReview: trials.filter(r => r.status === "NEEDS_REVIEW").length, unknown: trials.filter(r => r.status === "UNKNOWN").length };
}
