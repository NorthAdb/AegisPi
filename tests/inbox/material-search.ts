import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { openCognitiveFixture, triage } from "../fakes/cognitive-fixture.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const root = mkdtempSync(path.join(tmpdir(), "material-search-"));
const vault = path.join(root, "vault");
mkdirSync(vault);
const fake = await startFakeModelServer(path.join(root, "model"));
try {
  const app = await openCognitiveFixture(path.join(root, "data"), vault, fake.baseUrl);
  try {
    const service = app.cognitive.console("owner", "scope:default");
    const db = app.host.govDb;
    const insert = db.prepare(`INSERT INTO cognitive_items(item_id,principal_id,scope_id,vault_binding,source_kind,
      title,content_sha256,raw_rel_path,status,triage_json,critique_json,connections_json,created_at,updated_at)
      VALUES(?,'owner','scope:default',?,'text',?,?,?, 'READY',?,'{','[{}]',1,1)`);
    for (let i=0; i<25; i++) {
      const id = String(i).padStart(2, "0");
      const rel = "raw/2026-12/item-" + id;
      const body = "Archive " + id;
      const summary = i === 23 ? "{" : i === 24 ? '{"takeaways":"wrong-type"}' :
        JSON.stringify({ ...triage(), takeaways: i === 22 ? [123456, { nested: "nested-text" }, "可查"] : ["合成要点"] });
      insert.run(id, service.owner.vaultBinding, "Title " + id, sha256Hex(body), rel, summary);
      if (i<10) continue;
      mkdirSync(path.join(vault, rel), { recursive: true });
      writeFileSync(path.join(vault, rel, "source.md"), "---\nfixture: true\n---\n\n" + (i<20 ? "changed" : body) + "\n");
    }
    const search = (materialQuery: string, offset=0) => service.items({ view:"all", materialQuery, offset, limit:2 });
    assert.deepEqual(search("合成要点").map(x=>x.id), ["20","21"]);
    assert.deepEqual(search("Title", 2).map(x=>x.id), ["22","23"]);
    assert.equal(search("Title 23")[0]?.triage, null);
    assert.equal(search("item-24")[0]?.triage, null);
    assert.equal(search("可查")[0]?.id, "22");
    for (const term of ["wrong-type","123456","nested-text","Independent review","%"])
      assert.deepEqual(search(term), []);
    const [first] = search("20");
    assert.equal(first?.critique, null);
    assert.deepEqual(first?.connections, []);
    assert.deepEqual(first?.triage?.takeaways, ["合成要点"]);
    db.exec(`UPDATE cognitive_items SET status='FAILED', error_code='cognitive_injection_quarantined' WHERE item_id='20';
      UPDATE cognitive_items SET status='FAILED', injection_warnings_json='{' WHERE item_id='21';
      UPDATE cognitive_items SET status='FAILED', error_code='cognitive_model_json_invalid' WHERE item_id='22';
      UPDATE cognitive_items SET injection_warnings_json='[{}]' WHERE item_id='23'`);
    assert.deepEqual(search("Title").map(x=>x.id), ["22","24"]);
    assert.deepEqual(search("Title", 1).map(x=>x.id), ["24"]);
    assert.equal(service.items({ view:"failed", offset:0, limit:1 })[0]?.id, "20");
    db.exec("UPDATE scopes SET cancelled=1 WHERE scope_id='scope:default'");
    assert.deepEqual(search("Title"), []);
    assert.equal((await fake.stats()).totalPhysicalRequests, 0);
    console.log("PASS 25 candidates, 20 missing/changed, typed takeaways, malformed metadata, revoked scope, zero calls");
  } finally { await app.close(); }
} finally { await fake.stop(); await rmDirWithRetry(root); }
