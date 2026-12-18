import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createWikiHttp } from "../../src/runtime/wiki-http.ts";
import { wikiRequest } from "../../src/web/wiki-request.ts";

const db = new DatabaseSync(":memory:");
db.exec(`CREATE TABLE vault_policy(principal_id,scope_id,revision DEFAULT 'initial',PRIMARY KEY(principal_id,scope_id))`);
let clock = 0;
const refs = createWikiHttp(db, () => clock);
const owner = { principalId: "A", scopeId: "X", vaultBinding: "one" };
const coverage = { truncated: false, titleOnly: false, indexLag: false };
const window = { basis: "wiki_file" as const, span: { startByte: 0, endByte: 4 }, coverage, text: "Test", headingPath: [] };
const hit = { ...window, startLine: 1, path: "wiki/topics/a.md", title: "A", sourceId: "s", versionId: "v", digest: "d", anchorByte: 1 };
let reads = 0;
const wiki = {
  owner,
  searchManual: async () => ({ hits: [hit], coverage, indexVersion: "visible" }),
  locate(locator: object) {
    reads++;
    assert.deepEqual(Object.keys(locator).sort(),
      ["anchorByte", "basis", "coverage", "digest", "path", "sourceId", "span", "versionId"]);
    return window;
  },
};
const issue = async () => (await refs.search(wiki, "token", "Test", 1, () => {})).hits[0]!.ref;
try {
  for (const change of [{ principalId: "B" }, { scopeId: "Y" }, { vaultBinding: "two" }]) {
    assert.equal(refs.locate({ ...wiki, owner: { ...owner, ...change } }, "token", await issue()), "not_found");
  }
  const first = await issue();
  assert.equal(refs.locate(wiki, "other", first), "not_found");
  for (let i = 0; i < 1024; i++) await issue();
  assert.equal(refs.locate(wiki, "token", first), "not_found");
  const expired = await issue();
  clock += 900_000;
  assert.equal(refs.locate(wiki, "token", expired), "not_found");
  const logout = await issue();
  refs.logout("token");
  assert.equal(refs.locate(wiki, "token", logout), "not_found");
  const stale = await issue();
  db.exec("UPDATE vault_policy SET revision='revoked'");
  assert.equal(refs.locate(wiki, "token", stale), "not_found");
  assert.equal(reads, 0);
  const current = await issue();
  assert.deepEqual(refs.locate(wiki, "token", current), { ok: true, ...window });
  assert.equal(reads, 1);
  const request = (body: string | Uint8Array<ArrayBuffer>) => new Request("http://localhost/", {
    method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body,
  });
  assert.deepEqual(await wikiRequest("search", request('{"query":"  中文😀 " }')),
    { operation: "search", query: "  中文😀 ", limit: 5 });
  assert.deepEqual(await wikiRequest("locate", request(JSON.stringify({ ref: current }))),
    { operation: "locate", ref: current });
  assert.equal(await wikiRequest("search", request('{"query":"\\ud800"}')), null);
  assert.equal(await wikiRequest("search", request(Uint8Array.from([...Buffer.from('{"query":"'), 255, 34, 125]))), null);
  console.log(JSON.stringify({ status: "PASS", eviction: true, invalidReads: 0, authorizedReads: reads }));
} finally { db.close(); }
