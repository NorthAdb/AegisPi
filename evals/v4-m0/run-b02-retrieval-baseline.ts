import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createVaultWriter, ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createWikiStore } from "../../src/capabilities/cognitive/wiki-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { requiresVaultConsent } from "../../src/runtime/vault-workspace.ts";
import { benchEnvironment, withScratch } from "../cognitive-bench/support.ts";
import {
  B02_CORPUS_PAGES,
  B02_POLLUTION_CASES,
  B02_QUERIES,
  buildV3AutoLinkQuery,
  textContainsCueToken,
  type B02QueryCategory,
  type B02ResolvedQuery,
  type B02Split,
} from "./b02-bilingual-fixtures.ts";

const BASELINE_JSON_PATH = path.resolve("evals/v4-m0/b02-v3-baseline.json");
const OWNER = { principalId: "owner", scopeId: "scope:default", vaultBinding: "b02-v3-baseline" } as const;
const COLD_LATENCY_NON_EMPTY_QUERY_ID = "b02-q09";

const PRIOR_V1_OVERALL = {
  schemaVersion: 1,
  commit: "52e346d",
  totalQueries: 46,
  answerableQueries: 40,
  unanswerableQueries: 6,
  recallAt5Mean: 0.6542,
  recallAt5NumeratorSum: 26.1667,
  mrrAt5Mean: 0.6875,
  mrrAt5NumeratorSum: 27.5,
  relevantPageHitQueries: 28,
  titleHitQueries: 28,
  titleHitButInsufficientExcerptQueries: 2,
  answerableWindowCoveredQueries: 26,
  answerableWindowCoverageRate: 0.65,
  top1DirectlySupportsQueries: 25,
  top1SupportRate: 0.625,
  validNegativeIntrusionQueries: 2,
  unanswerableFalsePositiveQueries: 1,
  unanswerableFalsePositiveHits: 3,
} as const;

interface RetrievalHit {
  readonly path: string;
  readonly title: string;
  readonly excerpt: string;
}

function triggeredV3FtsRebuild(sqliteChangesDelta: number): boolean {
  return sqliteChangesDelta > 0;
}

interface PerQueryBaselineResult {
  id: string;
  split: B02Split;
  mode: "manual" | "related";
  category: B02QueryCategory;
  query: string;
  answerable: boolean;
  relevantCount: number;
  directAnswerCount: number;
  returnedPaths: string[];
  matchedRelevantPaths: string[];
  matchedDirectAnswerPaths: string[];
  recallAt5: number | null;
  mrrAt5: number | null;
  firstRelevantRank: number | null;
  relevantPageHit: boolean | null;
  titleHit: boolean | null;
  titleHitButInsufficientExcerpt: boolean | null;
  relevantPageHitButInsufficientExcerpt: boolean | null;
  backgroundWindowCovered: boolean | null;
  answerableWindowCovered: boolean | null;
  top1DirectlySupports: boolean | null;
  negativeIntrusions: string[];
  unanswerableFalsePositive: boolean | null;
  ftsChangesDuringQuery: number;
}

interface AggregateMetrics {
  totalQueries: number;
  answerableQueries: number;
  unanswerableQueries: number;
  recallAt5Mean: number | null;
  recallAt5NumeratorSum: number;
  mrrAt5Mean: number | null;
  mrrAt5NumeratorSum: number;
  relevantPageHitQueries: number;
  titleHitQueries: number;
  titleHitButInsufficientExcerptQueries: number;
  relevantPageHitButInsufficientExcerptQueries: number;
  answerableWindowCoveredQueries: number;
  answerableWindowCoverageRate: number | null;
  top1DirectlySupportsQueries: number;
  top1SupportRate: number | null;
  validNegativeIntrusionQueries: number;
  unanswerableFalsePositiveQueries: number;
  unanswerableFalsePositiveHits: number;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return round4(sorted[idx]!);
}

function aggregate(rows: readonly PerQueryBaselineResult[]): AggregateMetrics {
  const answerable = rows.filter((r) => r.answerable);
  const unanswerable = rows.filter((r) => !r.answerable);
  const recallSum = answerable.reduce((sum, r) => sum + (r.recallAt5 ?? 0), 0);
  const mrrSum = answerable.reduce((sum, r) => sum + (r.mrrAt5 ?? 0), 0);
  const answerableCount = answerable.length;
  const windowCovered = answerable.filter((r) => r.answerableWindowCovered).length;
  const top1Supported = answerable.filter((r) => r.top1DirectlySupports).length;

  return {
    totalQueries: rows.length,
    answerableQueries: answerableCount,
    unanswerableQueries: unanswerable.length,
    recallAt5Mean: answerableCount ? round4(recallSum / answerableCount) : null,
    recallAt5NumeratorSum: round4(recallSum),
    mrrAt5Mean: answerableCount ? round4(mrrSum / answerableCount) : null,
    mrrAt5NumeratorSum: round4(mrrSum),
    relevantPageHitQueries: answerable.filter((r) => r.relevantPageHit).length,
    titleHitQueries: answerable.filter((r) => r.titleHit).length,
    titleHitButInsufficientExcerptQueries: answerable.filter((r) => r.titleHitButInsufficientExcerpt).length,
    relevantPageHitButInsufficientExcerptQueries: answerable.filter((r) => r.relevantPageHitButInsufficientExcerpt).length,
    answerableWindowCoveredQueries: windowCovered,
    answerableWindowCoverageRate: answerableCount ? round4(windowCovered / answerableCount) : null,
    top1DirectlySupportsQueries: top1Supported,
    top1SupportRate: answerableCount ? round4(top1Supported / answerableCount) : null,
    validNegativeIntrusionQueries: rows.filter((r) => r.negativeIntrusions.length > 0).length,
    unanswerableFalsePositiveQueries: unanswerable.filter((r) => r.unanswerableFalsePositive).length,
    unanswerableFalsePositiveHits: unanswerable.reduce((sum, r) => sum + r.returnedPaths.length, 0),
  };
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function setupVaultOnDisk(root: string): { vaultRoot: string; dataDir: string; dbPath: string } {
  const vaultRoot = path.join(root, "Vault");
  const dataDir = path.join(root, "data");
  mkdirSync(vaultRoot, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  ensureVaultStructure(vaultRoot, dataDir);
  for (const page of B02_CORPUS_PAGES) {
    writeFileSync(path.join(vaultRoot, page.relPath), page.content, "utf8");
  }
  return { vaultRoot, dataDir, dbPath: path.join(dataDir, "aegis-gov.sqlite") };
}

function openRealV3WikiStore(vaultRoot: string, dataDir: string, dbPath: string) {
  const { db } = openGovernanceDb(dbPath);
  const writer = createVaultWriter({ dataDir, activeRoot: () => vaultRoot, auditDenial() {} });
  const wiki = createWikiStore({
    db,
    owner: OWNER,
    root: vaultRoot,
    writer,
    guard() {},
    mayDisclose: (content) => !requiresVaultConsent(content),
  });
  return { db, wiki };
}

function totalSqliteChanges(db: DatabaseSync): number {
  const row = db.prepare("SELECT total_changes() AS n").get() as { n: number };
  return Number(row.n);
}

function measureDbFilesBytes(db: DatabaseSync, dbPath: string): {
  dbFileBytes: number;
  walFileBytes: number;
  pageCount: number;
  pageSize: number;
  ftsRowCount: number;
  ftsShadowBytes: number | null;
  ftsShadowMetricNote: string;
} {
  const pageCount = Number((db.prepare("PRAGMA page_count").get() as { page_count: number }).page_count);
  const pageSize = Number((db.prepare("PRAGMA page_size").get() as { page_size: number }).page_size);
  const ftsRowCount = Number((db.prepare("SELECT count(*) AS n FROM wiki_pages_fts").get() as { n: number }).n);
  const dbFileBytes = existsSync(dbPath) ? statSync(dbPath).size : 0;
  const walPath = `${dbPath}-wal`;
  const walFileBytes = existsSync(walPath) ? statSync(walPath).size : 0;
  let ftsShadowBytes: number | null = null;
  let ftsShadowMetricNote = "measured via FTS5 shadow tables length(block/data)";
  try {
    const row = db.prepare(
      "SELECT COALESCE((SELECT sum(length(block)) FROM wiki_pages_fts_data), 0) + " +
      "COALESCE((SELECT sum(length(sz)) FROM wiki_pages_fts_docsize), 0) AS bytes",
    ).get() as { bytes: number };
    ftsShadowBytes = Number(row.bytes);
  } catch {
    ftsShadowMetricNote = "FTS5 shadow table inspection unavailable in this SQLite build";
  }
  return { dbFileBytes, walFileBytes, pageCount, pageSize, ftsRowCount, ftsShadowBytes, ftsShadowMetricNote };
}

function scoreQueryHits(
  query: B02ResolvedQuery,
  rawHits: readonly RetrievalHit[],
  ftsChangesDuringQuery: number,
): PerQueryBaselineResult {
  const seen = new Set<string>();
  const top5 = rawHits.filter((hit) => {
    if (seen.has(hit.path)) return false;
    seen.add(hit.path);
    return true;
  }).slice(0, 5);

  const relevantByPath = new Map(query.relevant.map((rel) => [rel.relPath, rel]));
  const directAnswerCount = query.relevant.filter((rel) => rel.supportRole === "direct_answer").length;
  const negativePaths = new Set(query.validNegatives.map((neg) => neg.relPath));
  const returnedPaths = top5.map((h) => h.path);
  const negativeIntrusions = returnedPaths.filter((p) => negativePaths.has(p));

  if (query.relevant.length === 0) {
    return {
      id: query.id,
      split: query.split,
      mode: query.mode,
      category: query.category,
      query: query.query,
      answerable: false,
      relevantCount: 0,
      directAnswerCount: 0,
      returnedPaths,
      matchedRelevantPaths: [],
      matchedDirectAnswerPaths: [],
      recallAt5: null,
      mrrAt5: null,
      firstRelevantRank: null,
      relevantPageHit: null,
      titleHit: null,
      titleHitButInsufficientExcerpt: null,
      relevantPageHitButInsufficientExcerpt: null,
      backgroundWindowCovered: null,
      answerableWindowCovered: null,
      top1DirectlySupports: null,
      negativeIntrusions,
      unanswerableFalsePositive: top5.length > 0,
      ftsChangesDuringQuery,
    };
  }

  const matchedRelevantHits = top5.filter((h) => relevantByPath.has(h.path));
  const firstIdx = top5.findIndex((h) => relevantByPath.has(h.path));
  const firstRelevantRank = firstIdx === -1 ? null : firstIdx + 1;
  const hitCoversWindow = (hit: RetrievalHit) => {
    const rel = relevantByPath.get(hit.path);
    if (!rel) return false;
    return hit.excerpt.includes(rel.quote) ||
      normalizeWhitespace(hit.excerpt).includes(normalizeWhitespace(rel.quote));
  };
  const hitMatchesTitle = (hit: RetrievalHit) => {
    const rel = relevantByPath.get(hit.path);
    if (!rel || !rel.titleMatchesQuery) return false;
    return rel.titleMatchTokens.some((token) => textContainsCueToken(hit.title, token));
  };
  const hitDirectlySupports = (hit: RetrievalHit) => {
    const rel = relevantByPath.get(hit.path);
    return Boolean(rel && rel.supportRole === "direct_answer" && hitCoversWindow(hit));
  };

  const matchedDirectHits = matchedRelevantHits.filter(
    (h) => relevantByPath.get(h.path)?.supportRole === "direct_answer",
  );
  const relevantPageHit = matchedRelevantHits.length > 0;
  const titleHit = matchedRelevantHits.some(hitMatchesTitle);
  const backgroundWindowCovered = matchedRelevantHits.some(
    (h) => relevantByPath.get(h.path)?.supportRole === "background" && hitCoversWindow(h),
  );
  const answerableWindowCovered = matchedRelevantHits.some(hitDirectlySupports);
  const top1DirectlySupports = top5.length > 0 && hitDirectlySupports(top5[0]!);

  return {
    id: query.id,
    split: query.split,
    mode: query.mode,
    category: query.category,
    query: query.query,
    answerable: true,
    relevantCount: query.relevant.length,
    directAnswerCount,
    returnedPaths,
    matchedRelevantPaths: matchedRelevantHits.map((h) => h.path),
    matchedDirectAnswerPaths: matchedDirectHits.map((h) => h.path),
    recallAt5: round4(matchedRelevantHits.length / query.relevant.length),
    mrrAt5: firstRelevantRank === null ? 0 : round4(1 / firstRelevantRank),
    firstRelevantRank,
    relevantPageHit,
    titleHit,
    titleHitButInsufficientExcerpt: titleHit && !answerableWindowCovered,
    relevantPageHitButInsufficientExcerpt: relevantPageHit && !answerableWindowCovered,
    backgroundWindowCovered,
    answerableWindowCovered,
    top1DirectlySupports,
    negativeIntrusions,
    unanswerableFalsePositive: null,
    ftsChangesDuringQuery,
  };
}

function evaluateQuery(
  query: B02ResolvedQuery,
  wiki: ReturnType<typeof createWikiStore>,
  db: DatabaseSync,
): PerQueryBaselineResult {
  const changesBefore = totalSqliteChanges(db);
  const rawHits = wiki.retrieveRelatedWikiPages(query.query, 5);
  const ftsChangesDuringQuery = totalSqliteChanges(db) - changesBefore;
  return scoreQueryHits(query, rawHits, ftsChangesDuringQuery);
}

function runScorerNegativeSelfTests(): { passed: true; caseIds: string[] } {
  const queryById = new Map(B02_QUERIES.map((q) => [q.id, q]));
  const pageByPath = new Map(B02_CORPUS_PAGES.map((p) => [p.relPath, p]));
  const caseIds: string[] = [];

  const q09 = queryById.get("b02-q09")!;
  const wrongTitle = scoreQueryHits(q09, [{
    path: "wiki/topics/Wechat-CI-Flow.md",
    title: "完全无关的错误标题",
    excerpt: pageByPath.get("wiki/topics/Wechat-CI-Flow.md")!.content,
  }], 0);
  assert.equal(wrongTitle.relevantPageHit, true);
  assert.equal(wrongTitle.titleHit, false, "wrong returned title must not score titleHit");
  assert.equal(wrongTitle.answerableWindowCovered, true);
  caseIds.push("wrong_title_no_title_hit");

  const q17 = queryById.get("b02-q17")!;
  const bodyOnly = scoreQueryHits(q17, [{
    path: "wiki/topics/Long-Quartz-Manual.md",
    title: "Quartz 长文运行手册",
    excerpt: "中段标记 quartzmiddle 说明在正文 1300 字之后存在独立的状态检查点",
  }], 0);
  assert.equal(bodyOnly.relevantPageHit, true);
  assert.equal(bodyOnly.titleHit, false, "body-only query 'quartzmiddle' must not score titleHit");
  assert.equal(bodyOnly.answerableWindowCovered, true);
  caseIds.push("body_only_query_no_title_hit");

  const q22 = queryById.get("b02-q22")!;
  const missingQualification = scoreQueryHits(q22, [{
    path: "wiki/topics/Redis-Persistence.md",
    title: "Redis 持久化取舍",
    excerpt: "# Redis 持久化取舍\nRedis 提供 RDB 快照与 AOF 追加日志两种持久化机制。",
  }], 0);
  assert.equal(missingQualification.relevantPageHit, true);
  assert.equal(missingQualification.answerableWindowCovered, false, "excerpt missing negation clause must not score");
  assert.equal(missingQualification.top1DirectlySupports, false);
  assert.equal(missingQualification.relevantPageHitButInsufficientExcerpt, true);
  caseIds.push("missing_negation_qualification_no_window_credit");

  const q37 = queryById.get("b02-q37")!;
  const backgroundOnly = scoreQueryHits(q37, [{
    path: "wiki/topics/Long-Backup-Playbook.md",
    title: "配对备份与恢复长文",
    excerpt: "配对备份需要同时保存宿主治理库与执行轨迹校验标识，并验证恢复前后字节一致。",
  }], 0);
  assert.equal(backgroundOnly.relevantPageHit, true);
  assert.equal(backgroundOnly.titleHit, true);
  assert.equal(backgroundOnly.backgroundWindowCovered, true);
  assert.equal(backgroundOnly.answerableWindowCovered, false, "background-only quote must not satisfy q37 engine-unavailable answer");
  assert.equal(backgroundOnly.top1DirectlySupports, false);
  assert.equal(backgroundOnly.titleHitButInsufficientExcerpt, true);
  caseIds.push("background_only_q37_no_direct_answer_credit");

  const q37Rank2 = scoreQueryHits(q37, [
    {
      path: "wiki/topics/Long-Backup-Playbook.md",
      title: "配对备份与恢复长文",
      excerpt: "配对备份需要同时保存宿主治理库与执行轨迹校验标识",
    },
    {
      path: "wiki/topics/CrossLang-Recovery.md",
      title: "Paired Backup and Crash Recovery",
      excerpt: "Host governance records and Obsidian markdown notes remain recoverable even when the execution engine database is unavailable.",
    },
  ], 0);
  assert.equal(q37Rank2.answerableWindowCovered, true);
  assert.equal(q37Rank2.top1DirectlySupports, false, "direct answer at rank 2 must not credit top1DirectlySupports");
  caseIds.push("direct_answer_at_rank2_not_top1");

  const q28 = queryById.get("b02-q28")!;
  const wrongSection = scoreQueryHits(q28, [{
    path: "wiki/topics/Repeated-Quote-Audit.md",
    title: "重复引文与审计口径",
    excerpt: "## 1.0 基线\nSupports Linux. 仅限 x86_64 平台。",
  }], 0);
  assert.equal(wrongSection.relevantPageHit, true);
  assert.equal(wrongSection.answerableWindowCovered, false, "1.0 quote window must not satisfy 2.0 arm64 query");
  assert.equal(wrongSection.top1DirectlySupports, false);
  caseIds.push("wrong_repeated_quote_section_no_window_credit");

  const q06 = queryById.get("b02-q06")!;
  const negIntrusion = scoreQueryHits(q06, [{
    path: "wiki/topics/Google-Search-Notes.md",
    title: "Google 索引架构笔记",
    excerpt: "Google 早期论文描述了倒排索引分片与 PageRank 排序流水线。",
  }], 0);
  assert.equal(negIntrusion.relevantPageHit, false);
  assert.deepEqual(negIntrusion.negativeIntrusions, ["wiki/topics/Google-Search-Notes.md"]);
  caseIds.push("valid_negative_intrusion_detected");

  const q42 = queryById.get("b02-q42")!;
  const unanswerableFp = scoreQueryHits(q42, [{
    path: "wiki/topics/Version-Pinning.md",
    title: "运行时版本锁定策略",
    excerpt: "仓库在 Windows 与 Linux 双端统一锁定 Node 22.23.5",
  }], 0);
  assert.equal(unanswerableFp.unanswerableFalsePositive, true);
  assert.deepEqual(unanswerableFp.negativeIntrusions, ["wiki/topics/Version-Pinning.md"]);
  caseIds.push("unanswerable_false_positive_and_negative_detected");

  return { passed: true, caseIds };
}

function runUnicode61Contrast() {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE VIRTUAL TABLE words USING fts5(body, tokenize='unicode61')");
    const samples = [
      "微信检索与CI流程",
      "微信 检索 CI 流程",
      "用Go开发",
      "Go / Google",
      "Google",
      "22.23.5",
      "22 / 23 / 5",
    ];
    for (const sample of samples) db.prepare("INSERT INTO words VALUES (?)").run(sample);
    const out: Record<string, string[]> = {};
    for (const token of ["微信", "CI", "Go", "22.23.5"]) {
      const rows = db.prepare("SELECT body FROM words WHERE words MATCH ? ORDER BY rowid").all(`"${token}"`) as Array<{ body: string }>;
      out[token] = rows.map((r) => r.body);
    }
    return out;
  } finally {
    db.close();
  }
}

const scorerSelfTests = runScorerNegativeSelfTests();

assert.ok(B02_QUERIES.length >= 30 && B02_QUERIES.length <= 50, `Expected 30-50 queries, got ${B02_QUERIES.length}`);
const uniqueQueryIds = new Set(B02_QUERIES.map((q) => q.id));
assert.equal(uniqueQueryIds.size, B02_QUERIES.length, "B02 query IDs must be unique");
for (const page of B02_CORPUS_PAGES) {
  assert.equal(scanMemoryText(page.content, { capacityChars: 256 * 1024 }).clean, true, `Corpus page blocked by scanner: ${page.relPath}`);
  assert.equal(requiresVaultConsent(page.content), false, `Corpus page unexpectedly requires consent: ${page.relPath}`);
}

const deterministicSnapshot = await withScratch(async (scratchRoot) => {
  const { vaultRoot, dataDir, dbPath } = setupVaultOnDisk(scratchRoot);
  const { db, wiki } = openRealV3WikiStore(vaultRoot, dataDir, dbPath);
  let perQuery: PerQueryBaselineResult[] = [];
  let pollutionResults: Array<{
    id: string;
    kind: "enum_pollution" | "real_content_word";
    verdict: string;
    shouldHitSkimPages: boolean;
    expectedV3ReturnedPaths: readonly string[];
    returnedPaths: string[];
    pollutedByEnum: boolean;
    pollutedSkimPages: string[];
    realContentHit: boolean;
  }> = [];
  let dbMetricsBefore: ReturnType<typeof measureDbFilesBytes>;
  let dbMetricsAfter: ReturnType<typeof measureDbFilesBytes>;

  try {
    dbMetricsBefore = measureDbFilesBytes(db, dbPath);
    perQuery = B02_QUERIES.map((query) => evaluateQuery(query, wiki, db));
    dbMetricsAfter = measureDbFilesBytes(db, dbPath);

    pollutionResults = B02_POLLUTION_CASES.map((entry) => {
      const q = buildV3AutoLinkQuery(entry);
      const returnedPaths = wiki.retrieveRelatedWikiPages(q, 5).map((h) => h.path);
      const pollutedSkimPages = returnedPaths.filter((p) => entry.expectedSkimPages.includes(p));
      const allExpectedSkimHit = entry.expectedSkimPages.every((p) => returnedPaths.includes(p));
      return {
        id: entry.id,
        kind: entry.kind,
        verdict: entry.verdict,
        shouldHitSkimPages: entry.shouldHitSkimPages,
        expectedV3ReturnedPaths: entry.expectedV3ReturnedPaths,
        returnedPaths,
        pollutedByEnum:
          entry.kind === "enum_pollution" &&
          returnedPaths.some((p) => p !== "wiki/topics/Wechat-CI-Flow.md"),
        pollutedSkimPages: entry.kind === "enum_pollution" ? pollutedSkimPages : [],
        realContentHit: entry.kind === "real_content_word" && allExpectedSkimHit,
      };
    });
  } finally {
    db.close();
  }

  for (const row of pollutionResults) {
    assert.deepEqual(
      row.returnedPaths,
      row.expectedV3ReturnedPaths,
      `Pollution case ${row.id} returned unexpected v3 page set`,
    );
  }
  const skimPollution = pollutionResults.find((r) => r.id === "pollution-wechat-skim")!;
  const worthReadingControl = pollutionResults.find((r) => r.id === "pollution-wechat-worth-reading")!;
  const mustReadControl = pollutionResults.find((r) => r.id === "pollution-wechat-must-read")!;
  const summaryOnlyControl = pollutionResults.find((r) => r.id === "pollution-wechat-summary-only")!;
  const skipControl = pollutionResults.find((r) => r.id === "pollution-wechat-skip")!;
  const realSkimControl = pollutionResults.find((r) => r.id === "control-real-skim-worth-reading")!;
  assert.equal(skimPollution.pollutedByEnum, true);
  assert.deepEqual(skimPollution.pollutedSkimPages, [
    "wiki/topics/Skim-Reading-Strategy.md",
    "wiki/topics/English-Skim.md",
  ]);
  assert.equal(worthReadingControl.pollutedByEnum, true);
  assert.deepEqual(worthReadingControl.pollutedSkimPages, ["wiki/topics/Skim-Reading-Strategy.md"]);
  assert.equal(mustReadControl.pollutedByEnum, true);
  assert.equal(summaryOnlyControl.pollutedByEnum, false);
  assert.equal(skipControl.pollutedByEnum, false);
  assert.notDeepEqual(
    skimPollution.returnedPaths,
    worthReadingControl.returnedPaths,
    "v3 baseline must reproduce candidate instability when only verdict enum changes",
  );
  assert.equal(realSkimControl.realContentHit, true, "real content word 'skim' must hit both skim pages");

  const quartzMiddle = perQuery.find((r) => r.id === "b02-q17")!;
  const quartzTail = perQuery.find((r) => r.id === "b02-q18")!;
  const quartzNegation = perQuery.find((r) => r.id === "b02-q21")!;
  const crossLangEngineUnavailable = perQuery.find((r) => r.id === "b02-q37")!;
  assert.equal(quartzMiddle.relevantPageHit, true, "v3 must find Long-Quartz-Manual.md for quartzmiddle");
  assert.equal(quartzMiddle.titleHit, false, "body-only query 'quartzmiddle' must not score titleHit");
  assert.equal(quartzMiddle.answerableWindowCovered, false, "v3 excerpt must miss quartzmiddle beyond 1200 chars");
  assert.equal(quartzMiddle.titleHitButInsufficientExcerpt, false);
  assert.equal(quartzMiddle.relevantPageHitButInsufficientExcerpt, true);
  assert.equal(quartzTail.relevantPageHit, false, "v3 must miss quartztail beyond 4000-char index slice");
  assert.equal(quartzNegation.relevantPageHit, true);
  assert.equal(quartzNegation.titleHit, true, "Quartz matches Long-Quartz-Manual.md title");
  assert.equal(quartzNegation.answerableWindowCovered, false);
  assert.equal(quartzNegation.titleHitButInsufficientExcerpt, true);
  assert.equal(crossLangEngineUnavailable.relevantPageHit, true);
  assert.equal(crossLangEngineUnavailable.titleHit, true);
  assert.equal(crossLangEngineUnavailable.backgroundWindowCovered, true);
  assert.equal(
    crossLangEngineUnavailable.answerableWindowCovered,
    false,
    "background-only Long-Backup-Playbook.md must not cover q37 engine-unavailable answer",
  );
  assert.equal(crossLangEngineUnavailable.top1DirectlySupports, false);
  assert.equal(crossLangEngineUnavailable.titleHitButInsufficientExcerpt, true);

  const wechatBigram = perQuery.find((r) => r.id === "b02-q01")!;
  const shortGo = perQuery.find((r) => r.id === "b02-q06")!;
  assert.equal(wechatBigram.relevantPageHit, false, "v3 trigram/3-char filter must miss spaced CJK bigrams");
  assert.equal(shortGo.relevantPageHit, false, "v3 3-char filter must miss 2-char English 'Go'");

  const coldQuery = B02_QUERIES.find((q) => q.id === COLD_LATENCY_NON_EMPTY_QUERY_ID)!;
  const coldLatenciesMs: number[] = [];
  for (let trial = 0; trial < 5; trial++) {
    const trialDir = path.join(scratchRoot, `cold-${trial}`);
    const trialSetup = setupVaultOnDisk(trialDir);
    const { db: coldDb, wiki: coldWiki } = openRealV3WikiStore(trialSetup.vaultRoot, trialSetup.dataDir, trialSetup.dbPath);
    try {
      const beforeChanges = totalSqliteChanges(coldDb);
      const start = performance.now();
      const hits = coldWiki.retrieveRelatedWikiPages(coldQuery.query, 5);
      const elapsed = performance.now() - start;
      const deltaChanges = totalSqliteChanges(coldDb) - beforeChanges;
      assert.ok(hits.length > 0 && triggeredV3FtsRebuild(deltaChanges), "cold query must perform real FTS indexing and search");
      coldLatenciesMs.push(round4(elapsed));
    } finally {
      coldDb.close();
    }
  }
  coldLatenciesMs.sort((a, b) => a - b);

  const warmPasses = 2;
  const warmLatenciesMs: number[] = [];
  const warmExecutedLatenciesMs: number[] = [];
  let warmShortCircuitedCount = 0;
  const { db: warmDb, wiki: warmWiki } = openRealV3WikiStore(vaultRoot, dataDir, dbPath);
  let warmFtsWritesTotal = 0;
  try {
    const changesBeforeWarm = totalSqliteChanges(warmDb);
    for (let pass = 0; pass < warmPasses; pass++) {
      for (const q of B02_QUERIES) {
        const before = totalSqliteChanges(warmDb);
        const start = performance.now();
        const hits = warmWiki.retrieveRelatedWikiPages(q.query, 5);
        const elapsed = performance.now() - start;
        const delta = totalSqliteChanges(warmDb) - before;
        assert.ok(Array.isArray(hits));
        const rounded = round4(elapsed);
        warmLatenciesMs.push(rounded);
        if (triggeredV3FtsRebuild(delta)) warmExecutedLatenciesMs.push(rounded);
        else warmShortCircuitedCount++;
      }
    }
    warmFtsWritesTotal = totalSqliteChanges(warmDb) - changesBeforeWarm;
  } finally {
    warmDb.close();
  }
  warmLatenciesMs.sort((a, b) => a - b);
  warmExecutedLatenciesMs.sort((a, b) => a - b);

  const categories = [...new Set(B02_QUERIES.map((q) => q.category))];
  const byCategory = Object.fromEntries(
    categories.map((cat) => [cat, aggregate(perQuery.filter((r) => r.category === cat))]),
  );
  const bySplit = {
    dev: aggregate(perQuery.filter((r) => r.split === "dev")),
    holdout: aggregate(perQuery.filter((r) => r.split === "holdout")),
  };
  const overall = aggregate(perQuery);
  const failedAnswerableIds = perQuery.filter((r) => r.answerable && !r.answerableWindowCovered).map((r) => r.id);
  const missedPageIds = perQuery.filter((r) => r.answerable && !r.relevantPageHit).map((r) => r.id);
  const titleOnlyInsufficientIds = perQuery.filter((r) => r.titleHitButInsufficientExcerpt).map((r) => r.id);
  const pageHitInsufficientIds = perQuery.filter((r) => r.relevantPageHitButInsufficientExcerpt).map((r) => r.id);
  const unanswerableFpIds = perQuery.filter((r) => r.unanswerableFalsePositive).map((r) => r.id);

  const unicode61Contrast = runUnicode61Contrast();

  const frozenPayload = {
    schemaVersion: 2,
    baselineEngine: "v3-createWikiStore-trigram",
    priorRevisionDiff: {
      priorSchemaVersion: PRIOR_V1_OVERALL.schemaVersion,
      priorCommit: PRIOR_V1_OVERALL.commit,
      priorOverall: PRIOR_V1_OVERALL,
      deltas: {
        titleHitQueries: overall.titleHitQueries - PRIOR_V1_OVERALL.titleHitQueries,
        titleHitButInsufficientExcerptQueries:
          overall.titleHitButInsufficientExcerptQueries - PRIOR_V1_OVERALL.titleHitButInsufficientExcerptQueries,
        answerableWindowCoveredQueries:
          overall.answerableWindowCoveredQueries - PRIOR_V1_OVERALL.answerableWindowCoveredQueries,
        top1DirectlySupportsQueries:
          overall.top1DirectlySupportsQueries - PRIOR_V1_OVERALL.top1DirectlySupportsQueries,
        validNegativeIntrusionQueries:
          overall.validNegativeIntrusionQueries - PRIOR_V1_OVERALL.validNegativeIntrusionQueries,
      },
      explanation: [
        "Corpus pages and v3 retrieval outputs are unchanged from schemaVersion 1 (commit 52e346d); Recall@5 and MRR@5 stay identical.",
        "titleHit now requires independent query-cue overlap in hit.title rather than matching canonical page title, separating body-only matches (e.g. b02-q17) from title matches (e.g. b02-q21, b02-q37).",
        "supportRole separates direct_answer from background quotes: b02-q37 (background-only Long-Backup-Playbook.md) no longer credits answerableWindowCovered or top1DirectlySupports, and b02-q33 (background Budget-Three-Pool.md ranked above direct Audit-Log-Retention.md) no longer credits top1DirectlySupports.",
        "Hard validNegatives were annotated across all 46 queries (0 unannotated), exposing real v3 non-target intrusions on b02-q14, b02-q28, b02-q29, b02-q32, b02-q33, b02-q35, and b02-q42 (in addition to prior b02-q24 and b02-q26).",
      ],
    },
    corpus: {
      pageCount: B02_CORPUS_PAGES.length,
      totalBytes: B02_CORPUS_PAGES.reduce((s, p) => s + p.byteLength, 0),
      totalChars: B02_CORPUS_PAGES.reduce((s, p) => s + p.charLength, 0),
      maxPageChars: Math.max(...B02_CORPUS_PAGES.map((p) => p.charLength)),
      pages: B02_CORPUS_PAGES.map(({ relPath, title, contentSha256, byteLength, charLength }) => ({
        relPath,
        title,
        contentSha256,
        byteLength,
        charLength,
      })),
    },
    querySet: {
      total: B02_QUERIES.length,
      dev: bySplit.dev.totalQueries,
      holdout: bySplit.holdout.totalQueries,
      answerable: overall.answerableQueries,
      unanswerable: overall.unanswerableQueries,
      queriesWithValidNegatives: B02_QUERIES.filter((q) => q.validNegatives.length > 0).length,
      categories,
    },
    overall,
    bySplit,
    byCategory,
    failedSamples: {
      missedRelevantPageIds: missedPageIds,
      titleOnlyInsufficientExcerptIds: titleOnlyInsufficientIds,
      pageHitInsufficientExcerptIds: pageHitInsufficientIds,
      failedAnswerableWindowIds: failedAnswerableIds,
      validNegativeIntrusionIds: perQuery.filter((r) => r.negativeIntrusions.length > 0).map((r) => r.id),
      unanswerableFalsePositiveIds: unanswerableFpIds,
    },
    pollutionContrast: pollutionResults,
    unicode61Contrast,
    perQuery,
  };

  const runtimeMeasurements = {
    environment: {
      ...benchEnvironment(),
      cpuModel: os.cpus()[0]?.model ?? "unknown",
      cpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
    },
    latencyMs: {
      cold: {
        runs: coldLatenciesMs.length,
        p50: percentile(coldLatenciesMs, 0.5),
        p95: percentile(coldLatenciesMs, 0.95),
        min: coldLatenciesMs[0] ?? 0,
        max: coldLatenciesMs[coldLatenciesMs.length - 1] ?? 0,
      },
      warm: {
        passes: warmPasses,
        totalExecutions: warmLatenciesMs.length,
        executedFtsQueries: warmExecutedLatenciesMs.length,
        shortCircuitedZeroTermQueries: warmShortCircuitedCount,
        p50: percentile(warmLatenciesMs, 0.5),
        p95: percentile(warmLatenciesMs, 0.95),
        min: warmLatenciesMs[0] ?? 0,
        max: warmLatenciesMs[warmLatenciesMs.length - 1] ?? 0,
        executedFtsP50: percentile(warmExecutedLatenciesMs, 0.5),
        executedFtsP95: percentile(warmExecutedLatenciesMs, 0.95),
        executedFtsMin: warmExecutedLatenciesMs[0] ?? 0,
        executedFtsMax: warmExecutedLatenciesMs[warmExecutedLatenciesMs.length - 1] ?? 0,
      },
    },
    resourceMetrics: {
      corpusBytes: frozenPayload.corpus.totalBytes,
      dbBeforeIndexing: dbMetricsBefore,
      dbAfterIndexing: dbMetricsAfter,
      warmQueryExecutions: warmLatenciesMs.length,
      warmFtsRowMutationsTotal: warmFtsWritesTotal,
      warmFtsRowMutationsPerQuery: round4(warmFtsWritesTotal / warmLatenciesMs.length),
      limiterNote: "v3 retrieveRelatedWikiPages deletes and rebuilds wiki_pages_fts from disk inside BEGIN IMMEDIATE on every non-empty query; empty-token queries short-circuit before FTS rebuild.",
      unmeasuredConditions: [
        "OS-level syscall counts (strace) and disk IOPS are not collected in cross-platform Node tests.",
        "Synthetic 21-page vault measures deterministic baseline behavior, not production large-vault disk contention.",
      ],
    },
  };

  return { frozenPayload, runtimeMeasurements };
});

const writeBaselineMode = process.argv.includes("--write-baseline");
if (writeBaselineMode) {
  writeFileSync(BASELINE_JSON_PATH, JSON.stringify(deterministicSnapshot.frozenPayload, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({
    id: "B02",
    status: "WROTE_BASELINE",
    mode: "write_baseline",
    baselineSnapshotPath: "evals/v4-m0/b02-v3-baseline.json",
    scorerSelfTests,
    overall: deterministicSnapshot.frozenPayload.overall,
    priorRevisionDiff: deterministicSnapshot.frozenPayload.priorRevisionDiff,
  }));
  process.exit(0);
}

assert.ok(existsSync(BASELINE_JSON_PATH), `Missing frozen baseline snapshot: ${BASELINE_JSON_PATH}`);
const storedBaseline = JSON.parse(readFileSync(BASELINE_JSON_PATH, "utf8")) as unknown;
assert.deepEqual(
  deterministicSnapshot.frozenPayload,
  storedBaseline,
  "Live v3 retrieval output drifted from frozen evals/v4-m0/b02-v3-baseline.json",
);

console.log(JSON.stringify({
  id: "B02",
  status: "PASS",
  mode: "verify_frozen_baseline",
  baselineSnapshotPath: "evals/v4-m0/b02-v3-baseline.json",
  matchesFrozenBaseline: true,
  scorerSelfTests,
  priorRevisionDiff: deterministicSnapshot.frozenPayload.priorRevisionDiff,
  overall: deterministicSnapshot.frozenPayload.overall,
  bySplit: deterministicSnapshot.frozenPayload.bySplit,
  byCategory: deterministicSnapshot.frozenPayload.byCategory,
  failedSamples: deterministicSnapshot.frozenPayload.failedSamples,
  pollutionContrast: deterministicSnapshot.frozenPayload.pollutionContrast,
  unicode61Contrast: deterministicSnapshot.frozenPayload.unicode61Contrast,
  runtimeMeasurements: deterministicSnapshot.runtimeMeasurements,
}));
