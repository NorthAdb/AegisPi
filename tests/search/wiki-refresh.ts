import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createCognitivePipeline } from "../../src/runtime/cognitive-pipeline.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { eventually, openCognitiveFixture, owner } from "../fakes/cognitive-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-k04-refresh-")));
const dataDir = path.join(root, "host");
const a = path.join(root, "Vault-A");
const b = path.join(root, "Vault-B");
function add(vault: string, topic: string) {
  mkdirSync(path.join(vault, "wiki/topics"), { recursive: true });
  writeFileSync(path.join(vault, "wiki/topics", topic + ".md"), "# " + topic + "\n");
}
add(a, "First");
add(b, "Second");
const fake = await startFakeModelServer(path.join(root, "fake"));
let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
let service: ReturnType<typeof createCognitivePipeline> | undefined;
try {
  fixture = await openCognitiveFixture(dataDir, a, fake.baseUrl);
  const { host, cognitive } = fixture;
  const indexed = (binding: string, topic: string) => Boolean(host.govDb.prepare(
    "SELECT 1 FROM wiki_index_docs WHERE principal_id=? AND scope_id=? AND vault_binding=? AND rel_path=?")
    .get(owner.principalId, owner.scopeId, binding, "wiki/topics/" + topic + ".md"));
  const first = cognitive.console(owner.principalId, owner.scopeId).owner.vaultBinding;
  assert.ok(indexed(first, "First"));
  await cognitive.stop();

  // Reuse the real DB with mutable preferences. Apply each update through
  // the same synchronizeBinding + kick sequence as the settings endpoint.
  let vaultRoot = a;
  let trustProfile: "strict" | "standard" = "standard";
  const vault = createVaultWorkspace({ dataDir, owner, legacyRoot: () => undefined,
    preferences: () => ({ trustProfile, vaultRoot }) });
  const pipeline = service = createCognitivePipeline({ ...owner, vault, host: () => host });
  function change(root: string, profile: typeof trustProfile) {
    vaultRoot = root;
    trustProfile = profile;
    vault.synchronizeBinding(host.govDb);
    pipeline.kick();
    return vault.binding(host.govDb, owner).id;
  }
  assert.equal(change(a, "standard"), first);
  const second = change(b, "strict");
  assert.notEqual(first, second);
  assert.ok(!indexed(second, "Second"));
  assert.equal(change(b, "standard"), second);
  assert.ok(indexed(second, "Second"));
  assert.ok(!indexed(second, "First"));
  add(a, "Offline");
  assert.equal(change(a, "standard"), first);
  assert.ok(indexed(first, "Offline"));
  assert.ok(!indexed(first, "Second"));
  add(a, "Missed");
  assert.ok(!indexed(first, "Missed"));
  // No query, kick, write hook or file watcher can trigger this update.
  await eventually(async () => indexed(first, "Missed"), 40_000);
  await pipeline.stop();
  add(a, "AfterStop");
  pipeline.kick();
  assert.ok(!indexed(first, "AfterStop"));
  assert.equal((await fake.stats()).totalPhysicalRequests, 0);
  console.log(JSON.stringify({ status: "PASS", startup: true, switched: true, periodic: true, stopped: true,
    strictIndexed: false, modelSends: 0 }));
} finally {
  await service?.stop();
  await fixture?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
