// Exploratory report. Mismatches are findings, never a release gate.
import { parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { judgeWatch, watchHtmlWitness } from "../../src/capabilities/cognitive/watch-condition.ts";
import { listOperatorModelCatalog, resolveOperatorModel } from "../../src/runtime/models.ts";

const catalog = listOperatorModelCatalog();
const models = catalog.flatMap(p => p.models);
const supported = models.filter(m => m.apiKeySupported);
const removed = ["gpt-4", "gpt-4-turbo"].map(id => resolveOperatorModel("openai", id, "", "standard") === null);
console.log({ providers: catalog.length, models: models.length, supported: supported.length, removed,
  zeroRates: supported.filter(m => m.cost.input === 0 && m.cost.output === 0).length });
const resolved = catalog.flatMap(p => p.models.filter(m => m.apiKeySupported)
  .map(m => resolveOperatorModel(p.id, m.id, "", "standard")));
console.log({ rejectedDefault: resolved.filter(m => !m).length,
  zeroSchedules: resolved.filter(m => m && m.priceSchedule.inputPerMTokMu === 0 &&
    m.priceSchedule.outputPerMTokMu === 0).length });

const url = "https://example.org/atlas";
for (const input of [url, "参考链接：“" + url + "”。", '参考链接："' + url + '"。',
  "'" + url + "'", "(" + url + ")", url + "/a_(b)", "[Atlas](" + url + "/a_(b))"]) {
  console.log(input, parseCaptureBatch(input).map(row => row.url ?? "note"));
}

const rule = { subject: "Atlas", scope: "", metric: "Engine", unit: "版", operator: "gte" as const, threshold: "24.21.0" };
for (const quote of ["需要 Engine 24.21.0+。", "Requires Engine 24.21.0+.",
  "Requires Engine >=24.20.0.", "Requires Engine 24.21.0 or later.",
  "Minimum Engine version: 24.21.0.", "Atlas requires Engine 24.21.0+.",
  "Recommended: Engine 24.21.0+.", "Requires Engine 24.21.0+ only on Linux.",
  "Requires Engine 24.21.0+.\n\nMinimum Engine version: 20.0.0.",
  "Minimum Engine version: 20.0.0.\n\nRequires Engine 24.21.0+.",
  "Requires Engine 20.0.0+.\n\nMinimum Engine version: 24.21.0.",
  "Requires Engine 24.21.0+.\n\nRequires Engine 20.0.0+."]) {
  const witness = watchHtmlWitness(quote.split("\n\n").map(row => "<p>" + row + "</p>").join(""));
  const evidenceQuote = quote.split("\n\n").find(line => line.startsWith("Requires")) ?? quote;
  console.log(quote.replaceAll("\n", " "), ...[undefined, JSON.stringify({ evidenceQuote })]
    .map(candidate => judgeWatch(rule, "Atlas\n\n" + quote, candidate, witness).status));
}
