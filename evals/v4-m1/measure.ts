import assert from "node:assert/strict";
import { statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { B02_QUERIES, type B02ResolvedQuery } from "../v4-m0/b02-bilingual-fixtures.ts";
import { openFixture, type live } from "./fixture.ts";
import { compare, score, verifyReplay, type Hit } from "./score.ts";

type Setup = ReturnType<typeof openFixture>;
const changes = (db: DatabaseSync) => Number(db.prepare("SELECT total_changes() AS n").get()?.n);
const round = (n: number) => Math.round(n * 10_000) / 10_000;
function latency(samples: number[]) {
  const sorted = samples.toSorted((a, b) => a - b);
  const percentile = (p: number) => round(sorted[Math.ceil(samples.length * p) - 1]!);
  return { n: samples.length, p50: percentile(.5), p95: percentile(.95), min: round(sorted[0]!), max: round(sorted.at(-1)!) };
}

function size({ db, dbPath }: Setup, indexed: boolean) {
  const fts = indexed ? "wiki_index_fts" : "wiki_pages_fts";
  const bytes = (prefix: string) => Number(db.prepare("SELECT sum(pgsize) AS n FROM dbstat WHERE name GLOB ?").get(prefix + "*")?.n);
  return {
    db: statSync(dbPath).size, wal: statSync(dbPath + "-wal", { throwIfNoEntry: false })?.size ?? 0,
    logicalDb: bytes(""), index: bytes(indexed ? "wiki_index_" : fts) + bytes("sqlite_autoindex_wiki_index_"),
    fts: bytes(fts), rows: Number(db.prepare("SELECT count(*) AS n FROM " + fts).get()?.n),
  };
}

function refresh({ db, wiki }: Setup) {
  const before = changes(db);
  const start = performance.now();
  const summary = wiki.reconcile();
  return { ...summary, ms: round(performance.now() - start), sqliteChanges: changes(db) - before };
}

function updates(setup: Setup) {
  const probe = path.join(setup.root, "wiki/topics/Measure-Updates.md");
  const unchanged = refresh(setup);
  writeFileSync(probe, "# 增量复测\n\nFirst passage.\n", { flag: "wx" });
  const add = refresh(setup);
  writeFileSync(probe, "# 增量复测\n\nSecond passage.\n");
  const edit = refresh(setup);
  unlinkSync(probe);
  const remove = refresh(setup);
  assert.deepEqual([unchanged.replaced, add.replaced, edit.replaced, remove.deleted], [0, 1, 1, 1]);
  return { unchanged, add, edit, remove };
}

// Before K03 the only excerpt representation was a prefix starting at byte 0.
function prefixOrWindow(page: { path: string; title: string; excerpt: string; span?: Hit["span"] }): Hit {
  const { path, title, excerpt: text } = page;
  return { path, title, text, span: page.span ?? { startByte: 0, endByte: Buffer.byteLength(text) } };
}

function query({ db, wiki }: Setup, q: B02ResolvedQuery, indexed: boolean, comparable: boolean) {
  const before = changes(db);
  const start = performance.now();
  const hits = indexed
    ? wiki.search(q.query, 5, q.mode, comparable ? 1200 : undefined).hits
    : wiki.retrieveRelatedWikiPages(q.query, 5).map(prefixOrWindow);
  const ms = performance.now() - start;
  const delta = changes(db) - before;
  if (indexed) assert.equal(delta, 0, q.id + " mutated SQLite");
  return { hits, ms, delta };
}

export function measure(directory: string, engine: typeof live, stage: string, indexed: boolean, dev: boolean, comparable = true) {
  const cold = B02_QUERIES.find(q => q.id === "b02-q09")!;
  const questions = B02_QUERIES.filter(q => !dev || q.split === "dev");
  const build: number[] = [], first: number[] = [], total: number[] = [];
  let coldChanges = 0;
  for (let i = 0; i < 5; i++) {
    const setup = openFixture(path.join(directory, "cold-" + i), engine);
    try {
      const start = performance.now();
      if (indexed) build.push(refresh(setup).ms);
      const result = query(setup, cold, indexed, comparable);
      total.push(performance.now() - start);
      first.push(result.ms);
      coldChanges += result.delta;
      assert.ok(result.hits.length > 0);
    } finally { setup.db.close(); }
  }
  const setup = openFixture(path.join(directory, "warm"), engine);
  const { db } = setup;
  try {
    const initialBytes = size(setup, indexed);
    const initial = indexed ? refresh(setup) : null;
    // Enforce read-only authority for scoring and both measured passes.
    if (indexed) db.exec("PRAGMA query_only=ON");
    const rows: ReturnType<typeof score>[] = [];
    const warm: number[] = [], executed: number[] = [];
    let warmChanges = 0;
    let matchCalls = 0;
    const prepare = db.prepare.bind(db);
    db.prepare = sql => {
      if (/\bMATCH\b/iu.test(sql)) matchCalls++;
      return prepare(sql);
    };
    for (let pass = 0; pass < 2; pass++) {
      for (const [i, q] of questions.entries()) {
        const calls = matchCalls;
        const { ms, delta, hits } = query(setup, q, indexed, comparable);
        warm.push(ms);
        warmChanges += delta;
        // Legacy calls rebuild on each non-empty search. On the new path
        // count FTS execution separately from writes (always zero).
        if (matchCalls > calls) executed.push(ms);
        if (!pass) rows.push(score(q, hits, comparable));
        else assert.deepEqual(score(q, hits, comparable), rows[i], "unstable " + q.id);
      }
    }
    db.prepare = prepare;
    if (stage === "v3" || stage === "k01") verifyReplay(rows);
    const indexedBytes = size(setup, indexed);
    assert.ok(executed.length > 0, "no FTS MATCH observed");
    if (indexed) db.exec("PRAGMA query_only=OFF");
    return {
      stage, budget: comparable ? "comparable" : "product", initialBytes, indexedBytes,
      initial, updates: indexed ? updates(setup) : null,
      latencyMs: { build: indexed ? latency(build) : null, firstQuery: latency(first), endToEnd: latency(total),
        warm: latency(warm), executed: latency(executed), shortCircuits: warm.length - executed.length },
      coldChanges, warmChanges, ...compare(rows, dev),
    };
  } finally { db.close(); }
}
