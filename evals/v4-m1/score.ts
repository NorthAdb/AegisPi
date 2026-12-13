import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { B02_CORPUS_PAGES, B02_QUERIES, textContainsCueToken, type B02ResolvedQuery } from "../v4-m0/b02-bilingual-fixtures.ts";

export type Hit = { path: string; title: string; text: string; span: { startByte: number; endByte: number } };
const pages = new Map(B02_CORPUS_PAGES.map(page => [page.relPath, Buffer.from(page.content)]));
const round = (x: number) => Math.round(x * 10_000) / 10_000;

export function score(q: B02ResolvedQuery, hits: Hit[], comparable: boolean) {
  assert.ok(hits.length <= 5);
  const paths = hits.map(h => h.path);
  assert.equal(paths.length, new Set(paths).size);
  for (const h of hits) {
    const bytes = pages.get(h.path)!;
    const { startByte, endByte } = h.span;
    assert.ok(startByte >= 0 && endByte <= bytes.length && endByte > startByte && endByte - startByte <= 3600);
    if (comparable) assert.ok(h.text.length <= 1200);
    assert.deepEqual(bytes.subarray(startByte, endByte), Buffer.from(h.text));
  }
  const relevant = q.relevant.filter(r => paths.includes(r.relPath));
  const rank = paths.findIndex(p => relevant.some(r => r.relPath === p)) + 1;
  const title = relevant.some(r => r.titleMatchesQuery &&
    r.titleMatchTokens.some(token => textContainsCueToken(hits[paths.indexOf(r.relPath)]!.title, token)));
  const supported = relevant.filter(r => {
    const { span } = hits[paths.indexOf(r.relPath)]!;
    return span.startByte <= r.startByte && span.endByte >= r.endByte;
  });
  const direct = supported.filter(r => r.supportRole === "direct_answer");
  return {
    id: q.id, split: q.split, mode: q.mode, category: q.category, paths, spans: hits.map(h => [h.span.startByte, h.span.endByte]),
    direct: direct.map(r => r.relPath), background: supported.filter(r => r.supportRole === "background").map(r => r.relPath),
    relevant: relevant.map(r => r.relPath), rank, title, insufficient: title && !direct.length,
    covered: direct.length > 0, first: direct.some(r => r.relPath === paths[0]),
    negatives: paths.filter(p => q.validNegatives.some(n => n.relPath === p)),
    recall: q.relevant.length ? round(relevant.length / q.relevant.length) : null,
    reciprocal: rank ? round(1 / rank) : 0,
  };
}

type Row = ReturnType<typeof score>;
type BaselineRow = { id: string; query: string; mode: string; split: string;
  returnedPaths: string[]; matchedRelevantPaths: string[]; firstRelevantRank: number | null;
  titleHit: boolean | null; titleHitButInsufficientExcerpt: boolean | null;
  negativeIntrusions: string[]; answerableWindowCovered: boolean | null; top1DirectlySupports: boolean | null };
const frozen = JSON.parse(readFileSync(new URL("../v4-m0/b02-v3-baseline.json", import.meta.url), "utf8")) as {
  schemaVersion: number; perQuery: BaselineRow[];
};
assert.equal(frozen.schemaVersion, 2);
assert.equal(B02_CORPUS_PAGES.length, 21);
assert.equal(B02_QUERIES.length, 46);
assert.deepEqual(frozen.perQuery.map(r => [r.id, r.query, r.mode, r.split]), B02_QUERIES.map(q => [q.id, q.query, q.mode, q.split]));

function aggregate(rows: Row[]) {
  const yes = rows.filter(r => r.recall !== null);
  const no = rows.filter(r => r.recall === null);
  const recall = yes.reduce((a,r) => a + r.recall!, 0);
  const mrr = yes.reduce((a,r) => a + r.reciprocal, 0);
  return {
    answers: yes.length, noAnswers: no.length,
    recallSum: round(recall), recall: round(recall / yes.length), mrrSum: round(mrr), mrr: round(mrr / yes.length),
    relevant: yes.filter(r => r.rank).length, title: yes.filter(r => r.title).length,
    insufficient: yes.filter(r => r.insufficient).length, pageInsufficient: yes.filter(r => r.rank && !r.covered).length,
    covered: yes.filter(r => r.covered).length,
    first: yes.filter(r => r.first).length, intrusions: rows.filter(r => r.negatives.length).length,
    falseQueries: no.filter(r => r.paths.length).length, falsePages: no.reduce((a,r) => a + r.paths.length, 0),
  };
}

export function compare(rows: Row[], dev: boolean) {
  const expected = B02_QUERIES.filter(q => !dev || q.split === "dev");
  assert.deepEqual(rows.map(r => r.id), expected.map(q => q.id));
  const changes = rows.map(r => {
    const b = frozen.perQuery.find(x => x.id === r.id)!;
    return {
      id: r.id, gained: r.relevant.filter(p => !b.matchedRelevantPaths.includes(p)),
      lost: b.matchedRelevantPaths.filter(p => !r.relevant.includes(p)),
      down: r.relevant.filter(p => b.returnedPaths.includes(p) && r.paths.indexOf(p) > b.returnedPaths.indexOf(p)),
      added: r.paths.filter(p => !b.returnedPaths.includes(p)), removed: b.returnedPaths.filter(p => !r.paths.includes(p)),
      newNegatives: r.negatives.filter(p => !b.negativeIntrusions.includes(p)),
      resolvedNegatives: b.negativeIntrusions.filter(p => !r.negatives.includes(p)),
      title: [b.titleHit, r.title], titleInsufficient: [b.titleHitButInsufficientExcerpt, r.insufficient],
      before: [b.firstRelevantRank, b.answerableWindowCovered, b.top1DirectlySupports],
      after: [r.rank || null, r.covered, r.first],
    };
  });
  const groups = [
    ["dev", 23, 3, 0.7174, 0.7609, 15, 13, 1, 3],
    ["holdout", 17, 3, 0.5686, 0.5882, 10, 10, 0, 0],
    ["all", 40, 6, 0.6542, 0.6875, 26, 23, 1, 3],
  ] as const;
  const metrics = groups.filter(([split]) => !dev || split === "dev").map(([split, yes, no, recall, mrr, covered, first, fq, fp]) => {
    const m = aggregate(rows.filter(r => split === "all" || r.split === split));
    return { split, ...m, pass: m.answers === yes && m.noAnswers === no && m.recall >= recall && m.mrr >= mrr &&
      m.covered >= covered && m.first >= first && m.falseQueries <= fq && m.falsePages <= fp };
  });
  return { metrics, changes, rows };
}

export function verifyReplay(rows: Row[]) {
  for (const row of rows) {
    const b = frozen.perQuery.find(x => x.id === row.id)!;
    assert.deepEqual(row.paths, b.returnedPaths, row.id);
    assert.deepEqual(row.negatives, b.negativeIntrusions, row.id);
    assert.equal(row.rank || null, b.firstRelevantRank, row.id);
    assert.equal(row.title, Boolean(b.titleHit), row.id);
    assert.equal(row.covered, Boolean(b.answerableWindowCovered), row.id);
    assert.equal(row.first, Boolean(b.top1DirectlySupports), row.id);
  }
}
