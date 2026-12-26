import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { installV25 } from "../support/install-v25.ts";
import { historicalV19 } from "./historical-v19.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

// Keep both the v18 host and the historical backup CLI below the old SDK installation.
const root = mkdtempSync(path.resolve(".tmp-legacy-aegis-v19-"));
const baseline = path.join(root, "v25", "baseline");
const data = path.join(root, "data");
const backup = path.join(root, "backup");
const currentBackup = path.join(root, "current");
const gov = path.join(data, "aegis-gov.sqlite");
const pi = path.join(data, "pi-durable.sqlite");
const commands: { command: string; exitCode: number }[] = [];
const run = (label: string, exe: string, args: string[]) => {
  const result = spawnSync(exe, args, { encoding: "utf8", timeout: 45_000, windowsHide: true });
  assert.equal(result.status, 0, label + " " + (result.stderr || result.error?.message || "").replaceAll(root, "<fixture>"));
  commands.push({ command: label, exitCode: result.status });
};
const maintenance = (entry: string, flag: string, destination: string) =>
  run("node src/index.ts --stage 3 --data-dir <fixture> " + flag + " <snapshot>", process.execPath,
    [entry, "--stage", "3", "--data-dir", data, flag, destination]);
const hashes = () => [gov, pi].map((file) => createHash("sha256").update(readFileSync(file)).digest("hex"));

const fake = await startFakeModelServer(path.join(root, "fake"));
try {
  const { openGovernanceDb } = await historicalV19(root);
  const maintenanceEntry = path.join(installV25(root), "src/index.ts");
  mkdirSync(baseline);
  const archive = path.join(root, "baseline.tar");
  run("git archive 7b3ffb6", "git", ["archive", "--format=tar", "-o", archive, "7b3ffb6", "src", "package.json"]);
  run("tar -xf <baseline>", "tar", ["-xf", archive, "-C", baseline]);
  const { AegisHostRuntime } = await import(pathToFileURL(path.join(baseline, "src/runtime/harness.ts")).href);
  const { HostCredentialVault } = await import("../../src/governance/credentials.ts");
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedModelIds: ["migration-fixture"],
    allowedBaseUrls: [fake.baseUrl], priceVersion: "fixture" }, "SYNTHETIC_V19_MIGRATION");
  const host = await AegisHostRuntime.start({ dataDir: data, vault, egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId: "migration-fixture", baseUrl: fake.baseUrl,
      contextWindow: 8192, maxTokens: 128, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } }],
  });
  try { assert.equal(host.govDb.prepare("PRAGMA user_version").get()?.user_version, 18); }
  finally { await host.close(); }
  maintenance(maintenanceEntry, "--paired-backup", backup);
  maintenance(maintenanceEntry, "--verify-paired-backup", backup);
  const snapshot = ["aegis-gov.sqlite", "pi-durable.sqlite"].map((name) =>
    createHash("sha256").update(readFileSync(path.join(backup, name))).digest("hex"));
  const actor = { principalId: "owner", scopeId: "scope:default", vaultBinding: "fixture" };
  for (const reopening of [false, true]) {
    const { db, pragmas } = openGovernanceDb(gov);
    try {
      assert.equal(pragmas.journalMode, "wal");
      assert.equal(db.prepare("PRAGMA synchronous").get()?.synchronous, 2);
      assert.equal(db.prepare("PRAGMA foreign_keys").get()?.foreign_keys, 1);
      assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 19);
      const repository = createCognitiveStore(db);
      const entry = { kind: "batch_paste" as const, text: "Synthetic source", title: "Quartz", hash: "a".repeat(64), url: null };
      assert.equal(repository.enqueue(actor, entry).duplicate, reopening);
      assert.equal(repository.enqueue(actor, entry).duplicate, true);
      assert.equal(repository.enqueue({ ...actor, principalId: "observer" }, entry).duplicate, reopening);
      assert.throws(() => db.exec("UPDATE cognitive_items SET status = 'UNKNOWN'"), /CHECK constraint/);
      assert.throws(() => db.exec("UPDATE cognitive_items SET verdict = 'unknown'"), /CHECK constraint/);
      assert.throws(() => db.exec(`
        INSERT INTO wiki_proposals (proposal_id,principal_id,scope_id,origin_kind,origin_id,target_rel_path,proposed_content,
          unified_diff,wikilinks_json,status,created_at,vault_binding,index_summary)
        VALUES ('p','owner','scope:default','ingest','i','wiki/topics/Quartz.md','Quartz','diff','[]','UNKNOWN',1,'fixture','Quartz')
      `), /CHECK constraint/);
      assert.throws(() => db.exec("INSERT INTO radar_sources VALUES ('s','owner','scope:default','unknown','x','x',NULL,5,NULL,NULL,NULL,0,1)"), /CHECK constraint/);
      const briefing = { briefing_id: "fixture-briefing", date_key: "2026-12-06", rel_path: "briefings/fixture.md",
        highlights_json: "[]", matched_topics_json: "[]", sentinel_hits_json: "[]", cost_mu: 0, created_at: 1 };
      assert.equal(repository.putBriefing(actor, briefing), !reopening);
      assert.equal(repository.putBriefing(actor, { ...briefing, briefing_id: "duplicate-date" }), false);
      if (!reopening) db.exec("INSERT INTO wiki_pages_fts VALUES ('owner','scope:default','fixture','wiki/topics/quartz.md','Quartz 航海手册','合成知识')");
      assert.equal(db.prepare("SELECT count(*) AS n FROM wiki_pages_fts WHERE wiki_pages_fts MATCH ?").get("航海手")?.n, 1);
      assert.equal(db.prepare("SELECT count(*) AS n FROM wiki_pages_fts WHERE wiki_pages_fts MATCH ?").get("uart")?.n, 1);
      assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    } finally { db.close(); }
  }
  maintenance(maintenanceEntry, "--paired-backup", currentBackup);
  maintenance(maintenanceEntry, "--verify-paired-backup", currentBackup);
  maintenance(maintenanceEntry, "--restore-paired-backup", backup);
  assert.deepEqual(hashes(), snapshot);
  const restored = new DatabaseSync(gov, { readOnly: true });
  try {
    assert.equal(restored.prepare("PRAGMA user_version").get()?.user_version, 18);
    assert.equal(restored.prepare("SELECT 1 FROM sqlite_schema WHERE name='cognitive_items'").get(), undefined);
  } finally { restored.close(); }
  console.log(JSON.stringify({ status: "PASS", schema: [18, 19, 19, 18], restoredPairByteIdentical: true,
    commands, node: process.version, sqlite: process.versions.sqlite }));
} finally {
  await fake.stop();
  await rmDirWithRetry(root);
}
