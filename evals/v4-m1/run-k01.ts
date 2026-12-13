import assert from "node:assert/strict";
import { withScratch } from "../cognitive-bench/support.ts";
import { B02_POLLUTION_CASES, buildV3AutoLinkQuery } from "../v4-m0/b02-bilingual-fixtures.ts";
import { fixture } from "./fixture.ts";
import { relatedQuery } from "../../src/capabilities/cognitive/related-query.ts";

await withScratch(async directory => {
  const { wiki, db } = fixture(directory);
  try {
    const find = (query: string) => wiki.retrieveRelatedWikiPages(query).map(page => page.path);
    const records = [];
    const common = new Set<string>();
    for (const sample of B02_POLLUTION_CASES) {
      const { articleTitle, verdict, takeaways } = sample;
      const body = takeaways.join("\n");
      const query = relatedQuery(articleTitle, body, { verdict, takeaways, verifyPoints: ["unsupported"] });
      assert.equal(query, relatedQuery(articleTitle, body, { takeaways, verdict }));
      const after = find(query);
      if (!sample.shouldHitSkimPages) common.add(JSON.stringify(after));
      assert.equal(after.some(path => sample.expectedSkimPages.includes(path)), sample.shouldHitSkimPages);
      records.push({ id: sample.id, before: buildV3AutoLinkQuery(sample), previous: sample.expectedV3ReturnedPaths, query, after });
    }
    assert.equal(common.size, 1);
    assert.equal(relatedQuery("A", "skimming", { takeaways: ["skim"], readMinutes: 3 }), "A");
    assert.equal(relatedQuery("A", "the skim method", { takeaways: ["skim"] }), "A skim");
    assert.equal(relatedQuery("Title", "Article", { takeaways: ["https://example.invalid/?q=skim"] }), "Title");
    console.log(JSON.stringify({ id: "K01", records }));
  } finally { db.close(); }
});
