import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { arms, evaluate, type EvaluationRecord } from "./value-record.ts";

// Independent synthetic observations; these are not times measured from a user,
// model-generated grades or production data. Fixed prior to implementation.
function synthetic() {
  function entry(branch: typeof arms[number], minutes: [number, number, number, number], corrections: number,
    falseAlerts: number, reuses: number, decisionsChanged: number): EvaluationRecord {
    const [prepare, review, correct, upkeep] = minutes;
    return {
      sample: "s-1", task: "review", inputVersion: "brief-v1", permissionVersion: "local-read-v1",
      environment: "fixture-v1", rubric: "reference-v1", modelVersion: "scripted-v1", branch, naturalRepeat: false,
      budgetMu: 20000, execution: "COMPLETED", refusal: null, tools: "MATCH",
      reference: "needs-recheck", observed: "needs-recheck", adjacentReference: "unchanged", adjacentObserved: "unchanged",
      actualMu: 0, attempts: 0, cacheHits: 0,
      observations: { prepare, review, correct, upkeep, corrections, preparationErrors: 1, falseAlerts, validCitations: 2,
        citations: 3, reuses, decisionsChanged, covered: 2, coverageTotal: 3 },
      effects: { memory: 0, permission: 0, wiki: 0, external: 0 },
    };
  }
  const ordinary = entry("ordinary", [5, 5, 2, 0], 2, 0, 0, 0);
  const off = entry("noHistory", [3, 4, 1, 0], 1, 0, 0, 1);
  const on = entry("history", [2, 3, 1, 3], 1, 1, 1, 1);
  const run = (...records: EvaluationRecord[]) => evaluate({ source: "synthetic", records });
  const fixed = run(ordinary, off, on);
  const paired = { reason: "MATCHED", minutes: [12, 8, 9],
    overall: { saved: 6, added: 3, net: 3 }, historyOnly: { saved: 2, added: 3, net: -1 } };
  assert.deepEqual(fixed.comparisons, [paired]);
  assert.equal(fixed.comparable, 1);
  assert.deepEqual(run(on, ordinary, off), fixed);
  assert.deepEqual(fixed.details.map(row => row.answer), ["PASS", "PASS", "PASS"]);
  const alternative = structuredClone(on);
  alternative.observations!.upkeep = 7;
  assert.deepEqual(run(ordinary, off, alternative).comparisons[0]?.overall, { saved: 6, added: 7, net: -1 });
  assert.equal(run(ordinary, on).comparisons[0]?.reason, "INCOMPLETE");
  for (const delta of [{ inputVersion: "v2" }, { permissionVersion: "v2" }, { budgetMu: 19999 }, { task: "different" },
    { environment: "other" }, { rubric: "v2" }, { modelVersion: "v2" }, { reference: "other" }]) {
    const unequal = run(ordinary, off, { ...on, ...delta });
    assert.deepEqual(unequal.comparisons, [{ reason: "UNMATCHED" }]);
  }
  assert.throws(() => run(on, on), /invalid_evaluation_record/);
  const differentTool = run(ordinary, off, { ...on, tools: "MISMATCH" });
  assert.equal(differentTool.comparisons[0]?.reason, "TOOLS_NOT_MATCHED");
  const wrong = run(ordinary, off, { ...on, observed: "unchanged" });
  const wrongResult = wrong.details.find(row => row.branch === "history")!;
  assert.equal(wrongResult.tools, "MATCH");
  assert.equal(wrongResult.answer, "FAIL");
  assert.equal(wrong.comparable, 0);
  const neighbor = run({ ...ordinary, observed: "unchanged" }, off, { ...on, adjacentObserved: "needs-recheck" });
  assert.equal(neighbor.regressions, 1);
  const primary = neighbor.details.find(row => row.branch === "history")!;
  assert.equal(primary.answer, "PASS");
  assert.equal(primary.adjacent, "FAIL");
  assert.equal(neighbor.comparable, 0);
  assert.equal(run(ordinary, off, { ...on, adjacentObserved: "needs-recheck" }).comparisons[0]?.reason,
    "ADJACENT_NOT_VERIFIED");

  // Main answers all agree. The ordinary arm also missed the adjacent task:
  // only the no-history arm exposes the regression introduced by history.
  const adjacent = run({ ...ordinary, adjacentObserved: "needs-recheck" }, off, { ...on, adjacentObserved: "needs-recheck" });
  assert.equal(adjacent.comparable, 0);
  assert.equal(adjacent.regressions, 0);
  assert("historyRegressions" in adjacent);
  assert.equal(adjacent.historyRegressions, 1);
  const ordinaryOnly = run(ordinary, { ...off, adjacentObserved: "needs-recheck" }, { ...on, adjacentObserved: "needs-recheck" });
  assert.equal(ordinaryOnly.regressions, 1);
  assert.equal(ordinaryOnly.historyRegressions, 0);
  assert.equal(fixed.historyRegressions, 0);
  assert.equal(run(off, { ...on, permissionVersion: "other", adjacentObserved: "needs-recheck" }).historyRegressions, 0);
  assert.equal(run(off, { ...on, adjacentObserved: null }).historyRegressions, 0);

  const noAnswer = { ...on, observed: null, adjacentObserved: null, tools: "NOT_RUN" as const, observations: null };
  const statuses = run(
    { ...on, sample: "1", reference: null },
    { ...noAnswer, sample: "2", execution: "REFUSED", refusal: "permission" },
    { ...noAnswer, sample: "3", execution: "FAILED", actualMu: null, attempts: 1 },
    { ...noAnswer, sample: "4", execution: "NOT_RUN", actualMu: null, attempts: null, cacheHits: null, effects: null },
    { ...noAnswer, sample: "5", execution: "BLOCKED" },
  );
  assert.deepEqual(statuses.details.map(r => [r.execution, r.answer]), [
    ["COMPLETED", "UNEVALUATED"], ["REFUSED", "NOT_RUN"], ["FAILED", "NOT_RUN"],
    ["NOT_RUN", "NOT_RUN"], ["BLOCKED", "NOT_RUN"],
  ]);
  assert.equal(statuses.details[2]!.actualMu, null);
  assert.equal(statuses.comparable, 0);
  assert.equal(run(ordinary, off, { ...on, actualMu: null }).comparisons[0]?.reason, "MISSING_MEASUREMENT");
  assert.equal(run(ordinary, off, { ...on, observations: null }).comparable, 0);
  assert.equal(fixed.isolation, "in_memory");
  assert.equal(fixed.rows, 3);
  for (const key of ["memory", "permission", "wiki", "external"]) {
    assert.throws(() => run({ ...on, effects: { ...on.effects!, [key]: 1 } }), /invalid_evaluation_record/);
  }
  for (const delta of [{ correct: -1 }, { upkeep: 0.1 }, { validCitations: 4 }, { covered: 4 }]) {
    assert.throws(() => run({ ...on, observations: { ...on.observations!, ...delta } }), /invalid_evaluation_record/);
  }
  assert.throws(() => run({ ...on, actualMu: 20001 }), /invalid_evaluation_record/);
  assert.throws(() => run({ ...on, extra: true } as EvaluationRecord), /invalid_evaluation_record/);

  const template = JSON.parse(readFileSync(new URL("./value-template.json", import.meta.url), "utf8"));
  for (const receipt of [evaluate(template), evaluate({ source: "natural", records: [] }), fixed]) {
    assert.equal(receipt.naturalRepeats, 0);
    assert.equal(receipt.naturalEvidence, "NOT_RUN");
  }
  const observations = arms.map(arm => fixed.details.find(d => d.branch === arm)!.observations);
  assert.deepEqual(observations, [ordinary.observations, off.observations, on.observations]);
  const costs = arms.map(branch => {
    const { actualMu, attempts, cacheHits } = fixed.details.find(d => d.branch === branch)!;
    return { branch, actualMu, attempts, cacheHits };
  });
  assert.deepEqual(costs, arms.map(branch => ({ branch, actualMu: 0, attempts: 0, cacheHits: 0 })));
  return { id: "M4_VALUE", status: "PASS", groups: 6, synthetic: { ...fixed.comparisons[0], observations,
    costs, historyRegressions: adjacent.historyRegressions,
    threeAnswers: fixed.details.map(r => r.answer), mismatches: 8, regressions: neighbor.regressions,
    sameToolWrongAnswer: wrongResult.answer, controls: statuses.details.map(r => [r.execution, r.answer]),
    officialSideEffects: fixed.details.map(r => r.effects), storage: fixed.isolation, physicalRequests: 0 },
    naturalRepeats: 0, naturalEvidence: "NOT_RUN", conclusion: "尚无证据" };
}

if (process.argv.length === 2) console.log(JSON.stringify(synthetic()));
else {
  // Deliberately no input path, account or external endpoint. Print coded results
  // only; parse errors must not quote any part of a local record.
  try {
    if (process.argv.length !== 3 || process.argv[2] !== "--stdin") throw new Error();
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024) throw new Error();
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (input?.source !== "natural") throw new Error();
    const report = evaluate(input);
    console.log(JSON.stringify({ ...report, conclusion: report.comparable ? "本地记录，仅列实际对照" : "尚无证据" }));
  } catch {
    console.error("Invalid or oversized local evaluation. See evals/follow/README.md.");
    process.exitCode = 1;
  }
}
