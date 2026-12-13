import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { indexedTerms, occurrences, wikiQuery, wikiTerms } from "../../src/capabilities/cognitive/wiki-terms.ts";

assert.deepEqual(wikiTerms("微信检索与CI流程 用Go开发 PR 22.23.5").map(x => x.value),
  ["微信检索与", "ci", "流程", "用", "go", "开发", "pr", "22.23.5"]);
const content = "微信检索与CI流程 用Go开发 PR 22.23.5";
const distractor = "Google price citation 22 / 23 / 5 微信和检索";
const db = new DatabaseSync(":memory:");
for (const tokenizer of ["trigram", "unicode61"]) {
  db.exec("CREATE VIRTUAL TABLE documents USING fts5(terms,tokenize='" + tokenizer + "')");
  for (const page of [content, distractor]) db.prepare("INSERT INTO documents VALUES(?)").run(indexedTerms(page));
  for (const query of ["微信", "检索", "微信检索", "CI", "go", "PR", "22.23.5", '"Go" OR *']) {
    const { values, match } = wikiQuery(query);
    const rows = db.prepare("SELECT rowid FROM documents WHERE documents MATCH ? ORDER BY rowid").all(match);
    const expected = ["微信", "检索"].includes(query) ? [1,2] : [1];
    assert.deepEqual(rows.map(row => row.rowid), expected, query);
    assert.ok(occurrences(content, values).length);
  }
  db.exec("DROP TABLE documents");
}
const limit = wikiQuery(Array.from({ length: 80 }, (_, i) => "word" + i).join(" "));
assert.equal(limit.values.length, 64);
assert.equal(limit.truncated, true);
db.close();
console.log(JSON.stringify({ status: "PASS", tokenizers: 2, queries: 8 }));
