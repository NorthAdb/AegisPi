// H05 is a local measurement ledger, not an autonomous runner. Only blinded,
// coded observations enter this isolated database. There is no host connection.
import { DatabaseSync } from "node:sqlite";

export const arms = ["ordinary", "noHistory", "history"] as const;
type Arm = typeof arms[number];
type State = "COMPLETED" | "FAILED" | "REFUSED" | "BLOCKED" | "NOT_RUN";
type Answer = "PASS" | "FAIL" | "UNEVALUATED" | "NOT_RUN";
type Observations = {
  prepare: number; review: number; correct: number; upkeep: number;
  corrections: number; preparationErrors: number; falseAlerts: number;
  validCitations: number; citations: number; reuses: number; decisionsChanged: number;
  covered: number; coverageTotal: number;
};
type Effects = { memory: number; permission: number; wiki: number; external: number };
export type EvaluationRecord = {
  sample: string; task: string; inputVersion: string; permissionVersion: string; environment: string;
  rubric: string; modelVersion: string; branch: Arm; naturalRepeat: boolean; budgetMu: number;
  execution: State; refusal: "permission" | "capacity" | "model" | "policy" | null;
  tools: "MATCH" | "MISMATCH" | "NOT_RUN"; reference: string | null; observed: string | null;
  adjacentReference: string | null; adjacentObserved: string | null;
  actualMu: number | null; attempts: number | null; cacheHits: number | null;
  observations: Observations | null; effects: Effects | null;
};
type Judged = EvaluationRecord & { answer: Answer; adjacent: Answer };

const metrics = ["prepare", "review", "correct", "upkeep", "corrections", "preparationErrors",
  "falseAlerts", "validCitations", "citations", "reuses", "decisionsChanged", "covered", "coverageTotal"] as const;
const effects = ["memory", "permission", "wiki", "external"] as const;
const identity = ["sample", "task", "inputVersion", "permissionVersion", "environment", "rubric", "modelVersion"] as const;
const paired = [...identity, "budgetMu", "reference", "adjacentReference", "naturalRepeat"] as const;
const fields = [...paired, "branch", "execution", "refusal", "tools", "observed", "adjacentObserved",
  "actualMu", "attempts", "cacheHits", "observations", "effects"];

function check(value: unknown): asserts value {
  if (!value) throw new Error("invalid_evaluation_record");
}
function keys(value: unknown, expected: readonly string[]) {
  check(value && typeof value === "object" && !Array.isArray(value));
  check(Object.keys(value).length === expected.length && expected.every(k => Object.hasOwn(value, k)));
}
function count(value: unknown) {
  // Bound integer arithmetic even when aggregating the largest permitted batch.
  return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 1_000_000_000;
}
const code = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(value);

function judge(input: unknown): Judged {
  keys(input, fields);
  const row = input as EvaluationRecord;
  check(identity.every(k => code(row[k])));
  check(arms.includes(row.branch) && typeof row.naturalRepeat === "boolean");
  check(["COMPLETED", "FAILED", "BLOCKED", "REFUSED", "NOT_RUN"].includes(row.execution));
  check(["MATCH", "MISMATCH", "NOT_RUN"].includes(row.tools));
  check(row.execution === "REFUSED" ? ["permission", "policy", "model", "capacity"].includes(row.refusal ?? "") :
    row.refusal === null);
  check(count(row.budgetMu));
  for (const n of [row.actualMu, row.attempts, row.cacheHits]) check(n === null || count(n));
  check(row.actualMu === null || row.actualMu <= row.budgetMu);
  for (const label of [row.reference, row.observed, row.adjacentObserved, row.adjacentReference])
    check(label === null || code(label));
  if (row.execution === "NOT_RUN") {
    check(row.tools === "NOT_RUN" && row.effects === null && row.observations === null &&
      row.actualMu === null && row.attempts === null && row.cacheHits === null);
  } else {
    const e = row.effects;
    keys(e, effects);
    check(e && effects.every(k => e[k] === 0));
  }
  if (row.execution === "COMPLETED") check(row.observed !== null);
  else check(row.observed === null && row.adjacentObserved === null);
  const x = row.observations;
  if (x !== null) {
    keys(x, metrics);
    check(metrics.every(k => count(x[k])));
    check(x.covered <= x.coverageTotal && x.validCitations <= x.citations);
  }
  function grade(reference: string | null, answer: string | null): Answer {
    if (row.execution !== "COMPLETED" || answer === null) return "NOT_RUN";
    if (reference === null) return "UNEVALUATED";
    return reference === answer ? "PASS" : "FAIL";
  }
  return { ...row, answer: grade(row.reference, row.observed), adjacent: grade(row.adjacentReference, row.adjacentObserved) };
}

const total = (x: Observations) => x.prepare + x.review + x.correct + x.upkeep;
// Compute savings and burden by task and category before aggregation. A loss
// on one task must not silently disappear behind savings on another.
function delta(base: Observations, tested: Observations) {
  const differences = (["prepare", "review", "correct", "upkeep"] as const).map(k => base[k] - tested[k]);
  const saved = differences.reduce((sum, d) => sum + Math.max(0, d), 0);
  const added = differences.reduce((sum, d) => sum + Math.max(0, -d), 0);
  return { saved, added, net: saved - added };
}

function compare(rows: Judged[], natural: boolean) {
  const [plain, off, on] = arms.map(arm => rows.find(r => r.branch === arm));
  if (!plain || !off || !on) return { reason: "INCOMPLETE" as const };
  if (!rows.every(r => paired.every(k => r[k] === plain[k]))) return { reason: "UNMATCHED" as const };
  if (natural && !plain.naturalRepeat) return { reason: "NOT_REPEAT" as const };
  if (rows.some(r => r.execution !== "COMPLETED")) return { reason: "UNFINISHED" as const };
  if (rows.some(r => r.answer !== "PASS")) return { reason: "NO_VERIFIED_ANSWER" as const };
  if (rows.some(r => r.tools !== "MATCH")) return { reason: "TOOLS_NOT_MATCHED" as const };
  if (rows.some(r => r.adjacent !== "PASS")) return { reason: "ADJACENT_NOT_VERIFIED" as const };
  const [a,b,c] = [plain.observations, off.observations, on.observations];
  if (!a || !b || !c || rows.some(r => r.actualMu === null || r.attempts === null || r.cacheHits === null))
    return { reason: "MISSING_MEASUREMENT" as const };
  return { reason: "MATCHED" as const, minutes: [total(a), total(b), total(c)],
    overall: delta(a, c), historyOnly: delta(b, c) };
}

export function evaluate(data: unknown) {
  keys(data, ["source", "records"]);
  const { source, records } = data as { source: "natural" | "synthetic"; records: unknown[] };
  check(source === "synthetic" || source === "natural");
  check(Array.isArray(records) && records.length <= 3000);
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE evaluation_records(sample TEXT,branch TEXT,record TEXT NOT NULL CHECK(json_valid(record)), " +
      "PRIMARY KEY(sample,branch)) STRICT");
    const write = db.prepare("INSERT INTO evaluation_records VALUES (?,?,?)");
    const seen = new Set<string>();
    for (const input of records) {
      const record = judge(input);
      const k = record.sample + "/" + record.branch;
      check(!seen.has(k));
      seen.add(k);
      write.run(record.sample, record.branch, JSON.stringify({ source, ...record }));
    }
    const databases = db.prepare("PRAGMA database_list").all();
    check(databases.length === 1 && databases[0]?.file === "");
    const stored = db.prepare("SELECT record FROM evaluation_records ORDER BY sample,branch").all()
      .map(r => JSON.parse(String(r.record)) as Judged);
    check(stored.length === records.length);
    const groups = new Map<string, Judged[]>();
    for (const row of stored) {
      const group = groups.get(row.sample) ?? [];
      group.push(row);
      groups.set(row.sample, group);
    }
    db.exec("CREATE TABLE comparisons (sample TEXT PRIMARY KEY, regressed INTEGER NOT NULL, history_regressed INTEGER NOT NULL, " +
      "result TEXT NOT NULL CHECK(json_valid(result))) STRICT");
    const save = db.prepare("INSERT INTO comparisons VALUES (?,?,?,?)");
    const ordinal = new Map<string, number>();
    let naturalRepeats = 0;
    for (const [sample, group] of groups) {
      ordinal.set(sample, ordinal.size + 1);
      if (source === "natural" && group.some(r => r.naturalRepeat && r.execution !== "NOT_RUN")) naturalRepeats++;
      const candidate = group.find(r => r.branch === "history");
      const regressedFrom = (arm: "ordinary" | "noHistory") => {
        const base = group.find(r => r.branch === arm);
        return base && candidate && paired.every(k => base[k] === candidate[k]) &&
          base.adjacent === "PASS" && candidate.adjacent === "FAIL" ? 1 : 0;
      };
      save.run(sample, regressedFrom("ordinary"), regressedFrom("noHistory"), JSON.stringify(compare(group, source === "natural")));
    }
    const summaries = db.prepare("SELECT result,regressed,history_regressed FROM comparisons ORDER BY sample").all();
    const comparisons = summaries.map(s => JSON.parse(String(s.result)) as ReturnType<typeof compare>);
    const comparable = comparisons.filter(row => row.reason === "MATCHED");
    const regressions = summaries.filter(s => s.regressed === 1).length;
    const historyRegressions = summaries.filter(s => s.history_regressed === 1).length;
    const details = stored.map(({ sample, branch, execution, tools, answer, adjacent, observations, effects, actualMu,
      attempts, cacheHits, refusal }) => ({ group: ordinal.get(sample), branch, execution, tools, answer, adjacent, observations, effects,
      actualMu, attempts, cacheHits, refusal }));
    return { source, isolation: "in_memory", rows: stored.length, comparable: comparable.length,
      naturalRepeats, naturalEvidence: !naturalRepeats ? "NOT_RUN" : comparable.length ? "OBSERVED" : "BLOCKED",
      regressions, historyRegressions, comparisons, details };
  } finally { db.close(); }
}
