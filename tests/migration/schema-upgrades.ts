import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { installV25 } from "../support/install-v25.ts";
import { oldInstallation, transfer } from "../../evals/v5-m1/cross.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { copyFileSync, renameSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { LOCKED_NODE_EXE, startFakeModelServer } from "../fakes/client.ts";

const baselineVersion = Number(process.argv[3] ?? 12);
const baselines: Record<number, string> = {
  20: "10a0589", 24: "ae1b43e", 25: "f338752add2bf73343e705773f72875f75f45782",
  12: "3b9d215", 14: "ddeba96", 15: "6a6cea8f6a40237a92edd9953d02a78e042b0760", 16: "4ad0ae9", 17: "dd1188d",
};
const baseline = baselines[baselineVersion];
assert.ok(baseline);
const expected = Number(process.argv[2] ?? 26);
const forwardRef = process.argv[4];
// Historical hosts resolve Pi inside the isolated old installation.
const root = mkdtempSync(path.resolve(".tmp-legacy-aegispi-r08d-migration-"));
const dataDir = path.join(root, "data");
const backup = path.join(root, "backup");
const archive = path.join(root, "baseline.tar");
const baselineDir = path.join(root, "v25", "baseline");
const commands: Array<{ command: string[]; exitCode: number }> = [];
const run = (exe: string, args: string[]) => {
  const result = spawnSync(exe, args, { encoding: "utf8", timeout: 45_000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  commands.push({ command: [exe, ...args], exitCode: result.status });
};
const maintenance = (entry: string, action: string) =>
  run(LOCKED_NODE_EXE, [entry, "--stage", "3", "--data-dir", dataDir, action, backup]);
const hashes = (dir: string) => ["aegis-gov.sqlite", "pi-durable.sqlite"].map((file) =>
  createHash("sha256").update(readFileSync(path.join(dir, file))).digest("hex"));

const model = await startFakeModelServer(path.join(root, "model"));
let open: AegisHostRuntime | undefined;
try {
  const bridge = installV25(root);
  mkdirSync(baselineDir);
  run("git", ["archive", "--format=tar", "-o", archive, baseline, "src", "package.json"]);
  run("tar", ["-xf", archive, "-C", baselineDir]);
  const oldEntry = path.join(baselineDir, "src", "index.ts");
  const { AegisHostRuntime: BaselineHost } = await import(pathToFileURL(path.join(baselineDir, "src", "runtime", "harness.ts")).href);
  const { upsertMemoryNote } = await import(pathToFileURL(path.join(baselineDir, "src", "capabilities", "memory", "store.ts")).href);
  const modelId = "migration-fixture";
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [model.baseUrl],
    allowedModelIds: [modelId], priceVersion: "fixture" }, "SYNTHETIC_MIGRATION_MODEL");
  const config: AegisHostConfig = { dataDir, vault, now: () => Date.parse("2026-12-01T12:00:00Z"),
    zone: "UTC", egressPolicy: { stage: 3 },
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId, baseUrl: model.baseUrl, contextWindow: 8192,
      maxTokens: 1024, credentialSlotId: "fixture", outboundAuthorized: true, priceSchedule: {
        priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60,
      } }],
  };
  config.modelSlots.push({ ...config.modelSlots[0]!, pool: "shadow" });
  const noteId = "legacy-memory";
  const schema = (host: AegisHostRuntime) => Number(host.govDb.prepare("PRAGMA user_version").get()?.user_version);
  const legacy = open = await BaselineHost.start(config) as AegisHostRuntime;
  assert.equal(schema(legacy), baselineVersion);
  const note = upsertMemoryNote(legacy.govDb, { noteId, principalId: "owner", scopeId: "scope:default", domain: "default",
    tier: "L2", title: "Legacy memory fixture", body: "Synthetic migration data", now: config.now!(), operator: true }).note;
  await model.queue({ scripts: [{ kind: "text", modelId, text: "Synthetic rollback trace." }] });
  const conversation = await legacy.createManagedConversation();
  await (await conversation.submit({ type: "input", content: "Synthetic migration input." }, context)).wait(context);
  const epoch = legacy.runtimeEpoch;
  const conversationId = conversation.id;
  const legacyTitle = `Synthetic version ${baselineVersion} title`;
  if (baselineVersion >= 15) {
    legacy.updateConversationDetails({ principalId: "owner", runtimeEpoch: epoch, conversationId: String(conversationId) }, {
      title: legacyTitle,
    });
  }
  const entries = (await conversation.entries({ order: "ascending" }, 30, undefined, context)).items;
  assert.ok(entries.length > 0);
  await model.queue({ scripts: [
    { kind: "tool_call", modelId, toolCall: { name: "workspace_read_file", arguments: { path: "legacy.txt" }, id: "legacy-read" } },
    { kind: "text", modelId, text: "Synthetic legacy replay." },
  ] });
  const shadow = await legacy.replayShadow({ principalId: "owner", scopeId: "scope:default",
    parentConversationId: String(conversationId), forkEntryId: entries[0]!.id, candidateSha256: "a".repeat(64),
    instructions: "Replay the legacy fixture.", recording: {
      steps: [{ tool: "workspace_read_file", request: { path: "legacy.txt" }, result: "available" }],
    } });
  assert.equal(shadow.passed, true);
  const shadowRow = legacy.govDb.prepare("SELECT * FROM shadow_runs WHERE shadow_run_id = ?").get(shadow.runId);
  const bills = legacy.govDb.prepare("SELECT * FROM budget_reservations ORDER BY request_id").all();
  const ledger = legacy.govDb.prepare("SELECT * FROM budget_accounts ORDER BY account_id").all();
  assert.ok(ledger.some(({ charged_mu }) => Number(charged_mu) > 0));
  await legacy.close();
  open = undefined;
  maintenance(oldEntry, "--paired-backup");
  maintenance(oldEntry, "--verify-paired-backup");
  let currentEntry = path.resolve("src/index.ts");
  let ForwardHost = AegisHostRuntime;
  if (forwardRef) {
    const forward = path.join(bridge, "forward");
    const forwardArchive = path.join(root, "forward.tar");
    mkdirSync(forward);
    run("git", ["archive", "--format=tar", "-o", forwardArchive, forwardRef, "src", "package.json"]);
    run("tar", ["-xf", forwardArchive, "-C", forward]);
    currentEntry = path.join(forward, "src", "index.ts");
    ForwardHost = (await import(pathToFileURL(path.join(forward, "src", "runtime", "harness.ts")).href)).AegisHostRuntime;
    maintenance(currentEntry, "--verify-paired-backup");
  } else {
    // Exercise the entire governance chain independently. Live admission accepts
    // only the verified v25 pair, so bridge the untouched second copy separately.
    const direct = path.join(root, "direct.sqlite");
    copyFileSync(path.join(backup, "aegis-gov.sqlite"), direct);
    const db = openGovernanceDb(direct).db;
    try {
      assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, expected);
      assert.deepEqual(db.prepare("SELECT * FROM budget_accounts ORDER BY account_id").all(), ledger);
      assert.equal(db.prepare("SELECT body FROM memory_notes WHERE note_id=?").get(noteId)?.body, note.body);
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    } finally { db.close(); }
    const old = oldInstallation(bridge);
    const prior = await old.load("src/governance/db.ts");
    prior.openGovernanceDb(path.join(dataDir, "aegis-gov.sqlite")).db.close();
    const isolated = path.join(root, "transfer");
    mkdirSync(isolated);
    renameSync(dataDir, path.join(isolated, "data"));
    await transfer(old, isolated);
    config.dataDir = path.join(isolated, "data");
  }
  const snapshots = hashes(backup);

  for (const [label, version] of [["forward", expected], ["rollback", baselineVersion]] as const) {
    if (label === "rollback") {
      // v20+ recovery writes a Vault authority merge audit. Use the matching
      // program on an empty target, never open the migrated pair with old code.
      if (!forwardRef || baselineVersion >= 20) {
        config.dataDir = path.join(root, "restored");
        mkdirSync(config.dataDir);
        run(LOCKED_NODE_EXE, [oldEntry, "--stage", "3", "--data-dir", config.dataDir, "--restore-paired-backup", backup]);
        assert.equal(hashes(config.dataDir)[1], snapshots[1]);
        if (baselineVersion < 20) assert.deepEqual(hashes(config.dataDir), snapshots);
      } else {
        maintenance(currentEntry, "--restore-paired-backup");
        assert.deepEqual(hashes(dataDir), snapshots);
      }
      assert.deepEqual(hashes(backup), snapshots);
    }
    const host = open = label === "forward" ? await ForwardHost.start(config) : await BaselineHost.start(config);
    assert.equal(schema(host), version);
    if (label === "rollback" && baselineVersion >= 20) {
      assert.equal(host.govDb.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked, 1);
      assert.ok(host.govDb.prepare("SELECT 1 FROM audit_events WHERE event_type='vault_authority_merged'").get());
    }
    if (baselineVersion === 25) assert.deepEqual(host.govDb.prepare(
      "SELECT * FROM budget_reservations ORDER BY request_id").all(), bills);
    const tokenColumns = ["input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"];
    const reservationSchema = host.govDb.prepare("PRAGMA table_info(budget_reservations)").all() as Array<{ name: string }>;
    for (const column of ["principal_id","scope_id","root_conversation_id","usage_kind","send_evidence"]) {
      assert.equal(reservationSchema.some(field => field.name === column), version >= 25);
      if (version >= 25 && baselineVersion < 25) assert.equal(host.govDb.prepare(
        "SELECT 1 FROM budget_reservations WHERE " + column + " IS NOT NULL").get(), undefined);
    }
    for (const column of tokenColumns) {
      assert.equal(reservationSchema.some((field) => field.name === column), version >= 17);
    }
    const routineSchema = host.govDb.prepare("PRAGMA table_info(routines)").all() as Array<{ name: string }>;
    for (const column of ["consecutive_failures", "failure_notified", "precheck_spec_json"]) {
      assert.equal(routineSchema.some((field) => field.name === column), version >= 18);
    }
    if (version >= 17 && baselineVersion < 17) {
      assert.equal(host.govDb.prepare(`SELECT count(*) AS n FROM budget_reservations
        WHERE ${tokenColumns.map((column) => column + " IS NOT NULL").join(" OR ")}`).get()?.n, 0);
    }
    assert.equal(host.runtimeEpoch, epoch);
    assert.equal(host.startupReport.pairedCheck.ok, true);
    const row = host.govDb.prepare("SELECT * FROM memory_notes WHERE note_id = ?").get(noteId)!;
    if (label === "forward") {
      assert.equal(row.recall_count, 0);
      assert.equal(row.archived_at, null);
      assert.ok(host.govDb.prepare("SELECT 1 FROM memory_dirty_queue WHERE note_id = ?").get(noteId));
      if (version >= 15) {
        const target = { principalId: "owner", runtimeEpoch: epoch, conversationId: String(conversationId) };
        assert.equal(host.updateConversationDetails(target, { title: "Synthetic rollback title" })?.title_source, "manual");
        const [match] = await host.searchConversations("owner", "rollback trace");
        assert.equal(match?.conversationId, target.conversationId);
        assert.equal(match.title, "Synthetic rollback title");
        assert.ok(Number(host.govDb.prepare("SELECT count(*) AS n FROM conversation_messages_fts").get()?.n) > 0);
        if (version >= 16 && baselineVersion === 15) {
          const attachment = host.uploadAttachment(target, "migration.txt", "text/plain", Buffer.from("Synthetic migration attachment"));
          assert.ok(attachment && "attachmentId" in attachment);
          assert.equal(host.govDb.prepare("SELECT count(*) AS n FROM conversation_attachments").get()?.n, 1);
        }
      }
    } else {
      if (baselineVersion >= 15) {
        assert.equal(host.govDb.prepare("SELECT title FROM conversation_metadata WHERE conversation_id = ?").get(String(conversationId))?.title,
          legacyTitle);
      } else {
        assert.equal(host.govDb.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'conversation_metadata'").get(), undefined);
      }
      assert.equal(host.govDb.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('conversation_attachments', 'custom_mcp_servers')").get()?.n,
        baselineVersion >= 16 ? 2 : 0);
    }
    assert.deepEqual(Object.fromEntries(Object.keys(note).map((key) => [key, row[key]])), { ...note });
    assert.deepEqual(host.govDb.prepare("SELECT * FROM budget_accounts ORDER BY account_id").all(), ledger);
    const restored = await host.harness.conversation(conversationId, context);
    assert.ok(restored);
    assert.deepEqual((await restored.entries({ order: "ascending" }, 30, undefined, context)).items, entries);
    assert.deepEqual(host.govDb.prepare("SELECT * FROM shadow_runs WHERE shadow_run_id = ?").get(shadow.runId), shadowRow);
    assert.equal(host.reviewShadow({ principalId: "owner", scopeId: "scope:default",
      runId: shadow.runId, candidateSha256: "a".repeat(64) })?.comparison?.passed, true);
    await host.close();
    open = undefined;
  }
  assert.equal((await model.stats()).totalPhysicalRequests, 3);
  console.log(JSON.stringify({ schema: [baselineVersion, expected, baselineVersion], baseline, forward: forwardRef ?? "working-tree",
    commands, snapshots, physicalRequests: 3,
    titleAndSearchWritten: expected >= 15, attachmentWritten: expected >= 16 && baselineVersion === 15,
    restoredPairByteIdentical: baselineVersion < 20, vaultRecoveryBlocked: baselineVersion >= 20,
    preserved: ["memory", "ledger", "epoch", "Pi trace", "single-session shadow"], node: process.version, sqlite: process.versions.sqlite }));
} finally {
  await open?.close();
  await model.stop();
  rmSync(root, { recursive: true, force: true });
}
