import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { archiveCapture, archivePath, parseCaptureBatch } from "../../src/capabilities/cognitive/capture.ts";
import { createVaultWriter, ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createWikiStore } from "../../src/capabilities/cognitive/wiki-store.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore, type CognitiveItem } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import { vaultSourceAt } from "../../src/governance/vault-ledger.ts";
import { createWikiRevisions } from "../../src/governance/wiki-revisions.ts";
import { createCognitiveDisclosure, triageDigest } from "../../src/runtime/cognitive-disclosure.ts";
import { createWikiCompiler } from "../../src/runtime/wiki-compiler.ts";

const owner = { principalId: "compile", scopeId: "scope:compile", vaultBinding: "compile-vault" };
const first = "Spruce observations include needles.";
const body = first + "\nSpruce observations include cones.";
const draft = "# Spruce\n" + first;
type Mode = "automatic" | "manual" | "reuse";
type Cut = "before-ready" | "after-commit";

function open(dir: string) {
  const dataDir = join(dir, "data");
  const root = join(dir, "vault");
  const { db } = openGovernanceDb(join(dataDir, "compile.sqlite"));
  const store = createCognitiveStore(db);
  const revisions = createWikiRevisions(db);
  const activeRoot = () => root;
  const guard = (value: string) => assert.ok(scanMemoryText(value, { capacityChars: 256 * 1024 }).clean);
  const writer = createVaultWriter({ activeRoot, dataDir, auditDenial: code => assert.fail(code), zone: "UTC" });
  const host = { govDb: db, config: { modelSlots: [
    { slotName: "worker", provider: "synthetic", modelId: "fixture", baseUrl: "http://127.0.0.1:9", outboundAuthorized: true },
  ] } } as unknown as Parameters<typeof createCognitiveDisclosure>[0];
  function prepare(item: CognitiveItem) {
    const disclosure = createCognitiveDisclosure(host, owner, "worker", activeRoot, guard);
    const knowledge = createWikiStore({ db, owner, root, writer, guard, zone: "UTC", disclosure, mayDisclose: disclosure.mayDisclose });
    disclosure.capture(item, knowledge.read(item.raw_rel_path + "/source.md").contentDigest);
    return { disclosure, compiler: createWikiCompiler({ db, owner, knowledge, disclosure }) };
  }
  // The script supplies a synthetic Worker answer. The production completion
  // and durable recovery queue, not a second scheduling model, decide replay.
  function complete(item: CognitiveItem, answer: string) {
    return prepare(item).compiler.prepare(item, body).complete(answer);
  }
  function seed(mode: Mode) {
    mkdirSync(root);
    ensureVaultStructure(root, dataDir);
    db.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES(?,1,1,?)")
      .run(owner.scopeId, JSON.stringify([owner.principalId]));
    const { item } = store.enqueue(owner, { ...parseCaptureBatch(body)[0]!, kind: "batch_paste" });
    const id = item.item_id;
    const get = () => store.getItem(owner, id)!;
    const raw = archivePath(item, sha256Hex(body), "UTC");
    assert.ok(store.updateItem(owner, id, "QUEUED", "FETCHING", { raw_rel_path: raw, fetched_at: Date.now() }));
    archiveCapture(root, writer, get(), false, "UTC");
    assert.ok(store.updateItem(owner, id, "FETCHING", "TRIAGING", { capture_text: null }));
    const verdict = mode === "automatic" ? "worth_reading" : "skim";
    assert.ok(store.updateItem(owner, id, "TRIAGING", "LINKING", { verdict,
      triage_json: JSON.stringify({ verdict, takeaways: [first] }), critique_json: "{}", connections_json: "[]" }));
    prepare(get()).disclosure.record("triage", id, triageDigest(get()));
    if (mode !== "automatic") assert.ok(store.updateItem(owner, id, "LINKING", "READY", { compile_requested: 1 }));
    const prior = mode === "reuse" ? complete(get(), draft) : undefined;
    if (prior) assert.ok(store.updateItem(owner, id, "READY", "READY", { compile_requested: 1 }));
    assert.deepEqual(store.recover(owner).map(row => row.item_id), [id]);
    return { id, prior };
  }
  return { db, root, store, revisions, seed, complete, prepare };
}

// Wait without unwinding the stack or closing the WAL connection. Only the
// child created by this test is signalled, and only upon the exact barrier.
function pause(point: Cut): never {
  writeSync(1, point + "\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);
  throw new Error("compile interruption timed out");
}

function child(dir: string, point: string) {
  const f = open(dir);
  const queue = f.store.recover(owner);
  assert.equal(queue.length, 1);
  if (point === "before-ready") {
    f.db.function("pause_compile", () => pause("before-ready"));
    f.db.exec("CREATE TEMP TRIGGER pause_complete BEFORE UPDATE ON cognitive_items " +
      "WHEN NEW.status='READY' AND NEW.compile_requested=0 BEGIN SELECT pause_compile(); END");
  }
  const result = f.complete(queue[0]!, draft);
  assert.equal(result.status, "PENDING");
  assert.equal(f.db.isTransaction, false);
  if (point === "after-commit") pause("after-commit");
  assert.fail("expected an atomic completion boundary");
}

async function interrupt(dir: string, cut: Cut) {
  const proc = spawn(process.execPath, [fileURLToPath(import.meta.url), "--compile", dir, cut],
    { stdio: ["ignore", "pipe", "inherit"], timeout: 45_000 });
  let message = "";
  proc.stdout.setEncoding("utf8").on("data", chunk => {
    message += chunk;
    if (message === cut + "\n") proc.kill("SIGKILL");
  });
  const [code, signal] = await once(proc, "close");
  assert.equal(message, cut + "\n");
  assert.equal(code, null);
  assert.equal(signal, "SIGKILL");
}

async function scenario(mode: Mode, cut: Cut) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "aegis-m2-compile-"));
  try {
    const original = open(dir);
    const { id, prior } = (() => {
      try { return original.seed(mode); } finally { original.db.close(); }
    })();
    await interrupt(dir, cut);
    let retries = 0;
    let savedId = prior?.proposal_id;
    for (let restart = 0; restart < 2; restart++) {
      const f = open(dir);
      try {
        const get = () => f.store.getItem(owner, id)!;
        const proposals = () => f.store.proposalsForItem(owner, id);
        const queue = f.store.recover(owner);
        const rolledBack = !restart && cut === "before-ready";
        assert.equal(proposals().length, rolledBack && !prior ? 0 : 1);
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM wiki_frozen_sources").get()!.n, rolledBack && !prior ? 0 : 1);
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM vault_versions WHERE kind='proposal'").get()!.n,
          rolledBack && !prior ? 0 : 1);
        assert.deepEqual(queue.map(row => row.item_id), rolledBack ? [id] : []);
        // A lost uncommitted response can be requested again. A durable
        // response must not produce a second request or supersede itself.
        for (const pending of queue) { retries++; f.complete(pending, draft); }
        assert.equal(get().status, "READY");
        assert.equal(get().compile_requested, 0);
        assert.equal(get().error_code, null);
        assert.equal(proposals().length, 1);
        const row = proposals()[0]!;
        savedId ??= row.proposal_id;
        assert.equal(row.proposal_id, savedId);
        assert.equal(row.status, "PENDING");
        assert.ok(f.revisions.verify(owner, savedId));
        assert.equal(vaultSourceAt(f.db, owner, savedId, "proposal")?.digest, sha256Hex(row.proposed_content));
        assert.deepEqual(f.store.recover(owner), []);
        if (restart === 1) {
          // Only a new explicit request can produce a different answer.
          assert.ok(f.store.updateItem(owner, id, "READY", "READY", { compile_requested: 1 }));
          const next = f.complete(get(), "# Spruce\n" + body);
          assert.equal(next.status, "PENDING");
          assert.equal(next.revision, 2);
          assert.equal(f.revisions.get(owner, savedId)?.status, "SUPERSEDED");
          assert.equal(proposals().length, 2);
          assert.deepEqual(f.store.recover(owner), []);
        }
        assert.deepEqual(readdirSync(join(f.root, "wiki/topics")), []);
        assert.deepEqual(f.db.prepare("PRAGMA foreign_key_check").all(), []);
        assert.equal(f.db.prepare("PRAGMA integrity_check").get()!.integrity_check, "ok");
      } finally { f.db.close(); }
    }
    assert.equal(retries, Number(cut === "before-ready"));
    console.log("PASS compile recovery", mode, cut, { retries });
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); }
}

// Losing the request CAS must not retire an earlier pending candidate,
// leave a partial proposal chain or consume a newer compilation request.
function replacedTask() {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "aegis-m2-replaced-"));
  try {
    const f = open(dir);
    try {
      const { id, prior } = f.seed("reuse");
      assert.ok(prior);
      const get = () => f.store.getItem(owner, id)!;
      assert.ok(f.store.updateItem(owner, id, "READY", "READY", { pi_task_id: "101" }));
      const old = get();
      const waiting = f.prepare(old).compiler.prepare(old, body);
      assert.ok(f.store.updateItem(owner, id, "READY", "READY", { pi_task_id: "102" }));
      const active = get();
      const nextAnswer = "# Spruce\n" + body;
      for (const answer of [draft, nextAnswer]) {
        assert.throws(() => waiting.complete(answer), /wiki_revision_stale/);
        assert.deepEqual(f.store.recover(owner), [active]);
        assert.equal(f.store.proposalsForItem(owner, id).length, 1);
        assert.deepEqual(f.revisions.get(owner, prior.proposal_id), prior);
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM wiki_frozen_sources").get()!.n, 1);
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM vault_versions WHERE kind='proposal'").get()!.n, 1);
      }
      const next = f.complete(active, nextAnswer);
      assert.equal(next.revision, 2);
      assert.equal(next.status, "PENDING");
      assert.equal(f.revisions.get(owner, prior.proposal_id)?.status, "SUPERSEDED");
      assert.deepEqual(f.store.recover(owner), []);
      assert.equal(get().pi_task_id, "102");
      assert.deepEqual(readdirSync(join(f.root, "wiki/topics")), []);
    } finally { f.db.close(); }
    console.log("PASS compile recovery replaced-task rollback");
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); }
}

if (process.argv[2] === "--compile") {
  child(process.argv[3]!, process.argv[4]!);
} else {
  for (const mode of ["automatic", "manual", "reuse"] as const) {
    for (const cut of ["before-ready", "after-commit"] as const) await scenario(mode, cut);
  }
  replacedTask();
}
