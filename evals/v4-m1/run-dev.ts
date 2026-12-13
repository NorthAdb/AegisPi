import { B02_QUERIES } from "../v4-m0/b02-bilingual-fixtures.ts";
import { withScratch } from "../cognitive-bench/support.ts";
import { fixture } from "./fixture.ts";
import { compare, score } from "./score.ts";

await withScratch(async directory => {
  const { db, wiki } = fixture(directory);
  try {
    const rows = B02_QUERIES.filter(q => q.split === "dev").map(q => {
      const hits = wiki.retrieveRelatedWikiPages(q.query).map(hit => ({
        ...hit, text: hit.excerpt, span: "span" in hit ? hit.span as { startByte: number; endByte: number }
          : { startByte: 0, endByte: Buffer.byteLength(hit.excerpt) },
      }));
      return score(q, hits, true);
    });
    console.log(JSON.stringify(compare(rows, true)));
  } finally { db.close(); }
});
