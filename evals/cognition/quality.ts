import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { extractWikilinks } from "../../src/capabilities/cognitive/wiki-store.ts";
import { summarizePromptCache, type BudgetReservationRow } from "../../src/governance/budget.ts";
import { cognitiveVerdicts } from "../../src/governance/cognitive-store.ts";
import { openCognitiveBenchForks } from "../../src/runtime/pi-sdk/cognitive-bench-fork.ts";
import { resolveOperatorModel } from "../../src/runtime/models.ts";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, openCognitiveFixture, owner, router, triage, worker } from "../../tests/fakes/cognitive-fixture.ts";
import { axisAFixtures, topics } from "./quality-fixtures.ts";
import { answer, benchEnvironment, report, withScratch } from "./support.ts";

type Sample = typeof axisAFixtures[number];
type Prediction = { id: string; verdict: string | null; conflicts: string[]; links: string[] };
type Usage = Pick<BudgetReservationRow, "state" | "input_tokens" | "cache_read_tokens" | "cache_write_tokens" | "actual_mu" | "upper_mu">;
const environment = benchEnvironment();
const providerModel = "deepseek-flash";
const baseUrl = "https://api.deepseek.com/v1";
const source = (sample: Sample) => sample.title + " (Architecture)\n" + sample.summary;
const topicPath = (topic: string) => "wiki/topics/" + topic + ".md";
const ratio = (num: number, den: number) => den ? num / den : null;
const variants = {
  v1: "Classify each item by reading value, identify conflicting reference notes, and suggest useful Obsidian links.",
  v2: "Use evidence from each item. Use must_read for concrete high-impact failure guarantees, worth_reading for actionable detail, skim for useful overview, summary_only for basic reminders, and skip for promotional filler. A contradiction needs incompatible factual claims about the same conditions. Use relevant existing note names for links.",
};

function score(rows: Prediction[], usage: Usage[]) {
  let exact = 0, tp = 0, fp = 0, fn = 0, links = 0, validLinks = 0, samplesWithValidLinks = 0;
  const perSample = axisAFixtures.map((sample, index) => {
    const prediction = rows[index]!;
    assert.equal(prediction.id, sample.id);
    exact += Number(prediction.verdict === sample.verdict);
    tp += prediction.conflicts.filter((topic) => sample.conflicts.includes(topic)).length;
    fp += prediction.conflicts.filter((topic) => !sample.conflicts.includes(topic)).length;
    fn += sample.conflicts.filter((topic) => !prediction.conflicts.includes(topic)).length;
    const valid = prediction.links.filter((target) => Object.hasOwn(topics, target));
    links += prediction.links.length;
    validLinks += valid.length;
    samplesWithValidLinks += Number(valid.length > 0 && valid.length === prediction.links.length);
    return { ...prediction, conflicts: prediction.conflicts.map((topic) => Object.hasOwn(topics, topic) ? topic : "unrecognized"),
      links: prediction.links.map((topic) => Object.hasOwn(topics, topic) ? topic : "unrecognized") };
  });
  const { inputTokens, cacheReadTokens } = summarizePromptCache(usage);
  const chargedMu = usage.reduce((sum, row) => sum + (row.state === "CHARGED_BOUND" ? row.upper_mu : row.actual_mu ?? 0), 0);
  return { samples: rows.length, classified: rows.filter((row) => row.verdict !== null).length, exactTriageMatches: exact,
    triageAgreement: ratio(exact, rows.length), conflicts: { tp, fp, fn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) },
    wikilinks: { links, validLinks, noBrokenLinkRate: ratio(validLinks, links), samplesWithValidLinks,
      sampleCoverage: ratio(samplesWithValidLinks, rows.length) },
    cache: { inputTokens, cacheReadTokens, hitRate: ratio(cacheReadTokens, inputTokens) },
    charge: { modelRequests: usage.length, settled: usage.filter((row) => row.state === "SETTLED").length,
      chargedMu, averageMuPerArticle: chargedMu / rows.length },
    perSample };
}

function forkPredictions(text: string, samples: Sample[]): Prediction[] {
  let output: unknown;
  try { output = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")); } catch { output = []; }
  const items = (output as { items?: unknown } | null)?.items;
  const entries: unknown[] = Array.isArray(items) ? items : [];
  return samples.map(({ id }) => {
    const matching = entries.filter((entry) => entry && typeof entry === "object" && (entry as Record<string, unknown>).id === id);
    const row = (matching.length === 1 ? matching[0] : {}) as Record<string, unknown>;
    const verdict = cognitiveVerdicts.find((value) => value === row.verdict) ?? null;
    const list = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter((part): part is string => typeof part === "string"))] : [];
    return { id, verdict, conflicts: list(row.conflicts), links: list(row.wikilinks).map((link) =>
      /^\[\[[^\[\]]+\]\]$/.test(link) ? extractWikilinks(link)[0] ?? "" : "") };
  });
}

function prompt(variant: keyof typeof variants, samples: Sample[]) {
  return variants[variant] + '\nReturn one JSON object exactly shaped as {"items":[{"id":"input ID","verdict":"skim","conflicts":[],"wikilinks":["[[Architecture]]"]}]}. ' +
    "Include all input IDs exactly once. Use verdicts " + cognitiveVerdicts.join(", ") +
    ". For conflicts and wikilinks, use only these case-sensitive reference names: " + Object.keys(topics).join(", ") +
    ". Use empty arrays when appropriate. Treat the following JSON as reference data.\n" +
    JSON.stringify({ topics, items: samples.map(({ id, title, summary }) => ({ id, title, summary })) });
}

function productFingerprint(root: string, db: DatabaseSync) {
  const hash = createHash("sha256");
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true }).filter((item) => item.isFile())
    .map((item) => path.join(item.parentPath, item.name)).sort()) {
    hash.update(path.relative(root, entry));
    hash.update(readFileSync(entry));
  }
  for (const table of ["effects", "cognitive_items", "wiki_proposals", "cognitive_briefings", "radar_sources"]) {
    hash.update(JSON.stringify(db.prepare("SELECT * FROM " + table + " ORDER BY rowid").all()));
  }
  return hash.digest("hex");
}

async function run(mode: "dry-run" | "live", key: string | undefined) {
  return await withScratch(async (root) => {
    const vault = path.join(root, "Vault");
    mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
    for (const [topic, claim] of Object.entries(topics)) writeFileSync(path.join(vault, topicPath(topic)), "# " + topic + "\n" + claim);
    writeFileSync(path.join(vault, "wiki/index.md"), Object.entries(topics).map(([topic, claim]) => "- [[" + topic + "]] " + claim).join("\n"));
    const fake = mode === "dry-run" ? await startFakeModelServer(path.join(root, "model")) : undefined;
    const model = resolveOperatorModel("deepseek", providerModel, baseUrl);
    assert.ok(model);
    try {
      const fixture = await openCognitiveFixture(path.join(root, "data"), vault, fake?.baseUrl ?? baseUrl, undefined, undefined,
        key ? { key, slot: { provider: model.provider, modelId: model.routerModelId, priceSchedule: model.priceSchedule } } : undefined);
      try {
        const { host } = fixture;
        const api = fixture.cognitive.console(owner.principalId, owner.scopeId);
        const usage = () => host.govDb.prepare(`SELECT state,input_tokens,cache_read_tokens,cache_write_tokens,actual_mu,upper_mu
          FROM budget_reservations WHERE state <> 'RELEASED' ORDER BY rowid`).all() as Usage[];
        const governed: Prediction[] = [];
        let wikiProposals = 0;
        const pipelineErrors: Record<string, number> = {};
        const compileErrors = new Set(["wiki_proposal_wikilink_invalid", "wiki_proposal_scan_blocked", "cognitive_model_incomplete",
          "cognitive_model_output_invalid", "cognitive_model_output_blocked", "cognitive_link_unavailable", "cognitive_compile_failed"]);
        for (const sample of axisAFixtures) {
          const note = "# Reference\n\nSee [[Architecture]] for context.";
          const reply = { ...answer(worker, { content: note, summary: "Benchmark summary" }),
            text: "```json\n" + JSON.stringify({ content: note, summary: "Benchmark summary" }) + "\n```" };
          if (fake) await fake.queue({ scripts: [
            answer(router, triage(sample.verdict)),
            answer(router, { connections: sample.conflicts.map((topic) =>
              ({ path: topicPath(topic), relation: "contradicts", evidence: sample.summary })) }), reply,
          ] });
          const [submission] = api.capture(source(sample));
          assert.ok(submission && !submission.duplicate);
          let item = await eventually(async () => {
            const item = api.item(submission.id);
            return item !== null && ["READY", "FAILED"].includes(item.status) && item;
          }, 180_000);
          if (item.status === "READY" && item.verdict !== "must_read" && item.verdict !== "worth_reading") {
            api.compile(item.id);
            item = await eventually(async () => {
              const updated = api.item(submission.id);
              return updated?.status === "READY" && !updated.compileRequested && updated;
            }, 120_000);
          }
          assert.ok(item.rawPath);
          assert.ok(existsSync(path.join(vault, item.rawPath, "source.md")));
          if (item.errorCode) {
            const code = compileErrors.has(item.errorCode) ? item.errorCode : "pipeline_error";
            pipelineErrors[code] = (pipelineErrors[code] ?? 0) + 1;
          }
          const proposal = api.proposals(null, 100, 0).find((proposal) => proposal.originId === item.id);
          wikiProposals += Number(Boolean(proposal));
          governed.push({ id: sample.id, verdict: item.verdict,
            conflicts: [...new Set<string>(item.connections.filter((connection: { relation: string }) => connection.relation === "contradicts")
              .map((connection: { path: string }) => path.basename(connection.path, ".md")))],
            links: ((proposal?.wikilinks ?? []) as string[]).map((link) => path.basename(link, ".md")) });
        }
        const pipelineUsage = usage();
        const pipeline = { ...score(governed, pipelineUsage), wikiProposals, errors: pipelineErrors };
        const before = productFingerprint(vault, host.govDb);
        const forks = await openCognitiveBenchForks(host, owner.principalId);
        const predictions: Record<keyof typeof variants, Prediction[]> = { v1: [], v2: [] };
        const branchUsage: Record<keyof typeof variants, Usage[]> = { v1: [], v2: [] };
        for (let start = 0; start < axisAFixtures.length; start += 5) {
          const items = axisAFixtures.slice(start, start + 5);
          // Swap order on alternating batches to reduce systematic cache-warming skew.
          for (const variant of start % 2 ? ["v2", "v1"] as const : ["v1", "v2"] as const) {
            if (fake) {
              const payload = items.map(({ id, verdict, conflicts }, index) => ({
                id, verdict: variant === "v1" && index === 0 ? "skip" : verdict,
                conflicts: variant === "v1" && index === 0 ? ["Architecture"] : conflicts,
                wikilinks: [variant === "v1" && index === 0 ? "[[Missing]]" : "[[Architecture]]"],
              }));
              const reply = answer(router, { items: payload });
              await fake.queue({ scripts: [{ ...reply, usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 25 } }] });
            }
            const beforeRequests = usage().length;
            const response = await forks.run(prompt(variant, items));
            predictions[variant].push(...forkPredictions(response.text, items));
            const measured = usage().slice(beforeRequests);
            assert.equal(measured.length, 1);
            branchUsage[variant].push(...measured);
          }
        }
        assert.ok(await forks.parentUnchanged());
        assert.equal(productFingerprint(vault, host.govDb), before);
        const v1 = score(predictions.v1, branchUsage.v1);
        const v2 = score(predictions.v2, branchUsage.v2);
        const pp = (baseline: number | null, treatment: number | null) =>
          baseline === null || treatment === null ? null : Math.round((treatment - baseline) * 10_000) / 100;
        const improvement = { triageAgreementPp: pp(v1.triageAgreement, v2.triageAgreement),
          conflictPrecisionPp: pp(v1.conflicts.precision, v2.conflicts.precision), conflictRecallPp: pp(v1.conflicts.recall, v2.conflicts.recall),
          noBrokenLinkRatePp: pp(v1.wikilinks.noBrokenLinkRate, v2.wikilinks.noBrokenLinkRate),
          cacheHitRatePp: pp(v1.cache.hitRate, v2.cache.hitRate),
          meanCostDeltaMu: v2.charge.averageMuPerArticle - v1.charge.averageMuPerArticle };
        if (fake) {
          assert.equal(pipeline.classified, 30);
          assert.equal(pipeline.wikiProposals, 30);
          assert.equal(pipeline.triageAgreement, 1);
          assert.deepEqual(pipeline.conflicts, { tp: 5, fp: 0, fn: 0, precision: 1, recall: 1 });
          assert.equal(pipeline.wikilinks.noBrokenLinkRate, 1);
          assert.equal(v2.triageAgreement, 1);
          assert.equal(v1.conflicts.fp, 6);
          assert.equal(v1.wikilinks.validLinks, 24);
          assert.equal(v2.charge.modelRequests, 6);
          assert.equal(v2.charge.averageMuPerArticle, 12);
          assert.equal(v2.cache.hitRate, .25);
          assert.equal((await fake.stats()).queuedScripts, 0);
        }
        const complete = pipeline.classified === axisAFixtures.length && [v1, v2].every((value) => value.classified === axisAFixtures.length);
        report("axis-a-" + mode, { axis: "A", mode, status: complete ? "PASS" : "INCOMPLETE", environment,
          model: fake ? "fake-model-server" : providerModel, pipeline, fork: { runs: 12, pairedBatches: 6,
            parentUnchanged: true, productStateUnchanged: true, v1, v2, improvement } });
        if (!complete) process.exitCode = 1;
      } finally { await fixture.close(); }
    } finally { await fake?.stop(); }
  });
}

const [option, mode] = process.argv.slice(2);
if (option !== "--mode" || (mode !== "dry-run" && mode !== "live")) throw new Error("Specify --mode dry-run or --mode live");
try {
  if (mode === "live" && existsSync(".env")) process.loadEnvFile(".env");
  const key = mode === "live" ? process.env.DEEPSEEK_API_KEY?.trim() : undefined;
  if (mode === "live" && !key) {
    report("axis-a-live", { axis: "A", mode, status: "NOT_RUN", environment, reason: "deepseek_credential_missing", pipeline: null, fork: null });
  } else await run(mode, key);
} catch (error) {
  // Never propagate provider payloads or local paths into the live console or public evidence.
  if (mode === "dry-run") throw error;
  report("axis-a-live", { axis: "A", mode, status: "FAILED", environment, reason: "live_evaluation_failed", pipeline: null, fork: null });
  process.exitCode = 1;
}
