import { killProcessForce } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createQuietWindow, decideDreamingSuggestion, DreamingPoller, listDreamingSuggestions } from "../../src/capabilities/memory/dreaming.ts";
import { freezeDomainL0Snapshot, recallMemory, restoreArchivedMemory, saveOperatorMemory, upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { ensureScope } from "../../src/governance/approvals.ts";
import { dayAccountIdFor, ensureBudgetAccount, formatChargeDay } from "../../src/governance/budget.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { withImmediateTx, writeAuditEvent } from "../../src/governance/db.ts";
import { grantModelDisclosure, grantSourceRead, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { scanMemoryText, SCANNER_CLASSES } from "../../src/governance/scanner.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { launchReliableHeadlessBrowser, parseTestArgs } from "../support/cli-helpers.ts";
import { reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

const evidenceDir = parseTestArgs(process.argv.slice(2)).evidenceDir;
const principalId = "owner";
const scopeId = "scope:default";
const modelId = "dreaming-test";
const marker = "SYNTHETIC_DREAMING_REGISTERED_MARKER";
const ownerToken = "SYNTHETIC_DREAMING_OWNER_TOKEN";
const otherToken = "SYNTHETIC_DREAMING_OTHER_TOKEN";
const quiet = Date.parse("2026-11-29T02:00:00Z");
const hours = { zone: "UTC", start: "01:00", end: "05:00" };
type Fixture = { dataDir: string; baseUrl: string };
type Host = AegisHostRuntime;
type Review = {
  suggestions: Array<{ id: string; domain: string; kind: string; state: string; revision: string;
    sources: Array<{ noteId: string; title: string; version: number; body: string }> }>;
  drafts: Array<{ id: string; title: string; revision: string }>;
};

function config(fixture: Fixture, now: () => number): AegisHostConfig {
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [fixture.baseUrl],
    allowedModelIds: [modelId], priceVersion: "fixture" }, marker);
  return {
    now, dataDir: fixture.dataDir, vault, egressPolicy: { stage: 3 }, zone: "UTC", dreamingQuietHours: hours,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "synthetic@local.test" },
    modelSlots: (["prod", "shadow"] as const).map((pool) => ({
      pool, slotName: "router", provider: "fake-local", modelId, baseUrl: fixture.baseUrl,
      credentialSlotId: "fixture", contextWindow: 128_000, maxTokens: 1024, outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    })),
  };
}

function grant(host: Host, domain: string, now: number, owner = principalId, scope = scopeId) {
  return grantSourceRead(host.govDb, { principalId: owner, scopeId: scope, sourceType: "memory",
    resourceId: `memory:${domain}`, operations: ["read"], now });
}

function seed(host: Host, domain: string, suffix: string, now: number, extra: {
  title?: string; body?: string; expiresAt?: number; principalId?: string; scopeId?: string;
  tier?: "L0" | "L1" | "L2";
} = {}) {
  return upsertMemoryNote(host.govDb, { principalId, scopeId, domain, tier: "L1", title: `${domain} record`,
    body: "Synthetic authorized notes.", noteId: `${domain}-${suffix}`, now, operator: true, ...extra }).note.note_id;
}

function count(host: Host, sql: string, ...args: Array<string | number>) {
  return Number(host.govDb.prepare(sql).get(...args)?.n);
}

function claims(host: Host) {
  return count(host, "SELECT count(*) AS n FROM audit_events WHERE entity_type = 'dreaming_window' AND event_key = 'COMPLETED'");
}

async function until<T>(find: () => T | undefined | Promise<T | undefined>) {
  for (let i = 0; i < 300; i++) {
    const value = await find();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for fixture barrier.");
}

if (process.argv[2] === "--crash-fixture") {
  const fixture = JSON.parse(readFileSync(process.argv[3]!, "utf8")) as Fixture;
  const host = await AegisHostRuntime.start({ ...config(fixture, () => quiet),
    onDreamingReserved() {
      writeFileSync(path.join(fixture.dataDir, "reserved"), "reached");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
    },
  });
  grant(host, "crash", quiet);
  seed(host, "crash", "a", quiet);
  seed(host, "crash", "b", quiet);
  await new Promise((resolve) => setTimeout(resolve, 65_000));
  throw new Error("Expected force kill.");
}

const eastern = createQuietWindow({ zone: "America/New_York", start: "22:00", end: "02:30" });
const spring = eastern(Date.parse("2026-03-08T06:30:00Z"));
assert.equal(spring?.key, "2026-03-08T03:00:00.000Z/2026-03-08T07:00:00.000Z");
assert.equal(eastern(Date.parse("2026-03-08T07:00:00Z")), undefined);
const fall = createQuietWindow({ zone: "America/New_York", start: "01:00", end: "01:30" });
assert.equal(fall(Date.parse("2026-11-01T05:15:00Z"))?.key, "2026-11-01T05:00:00.000Z/2026-11-01T06:30:00.000Z");
assert.equal(fall(Date.parse("2026-11-01T06:15:00Z"))?.key, fall(Date.parse("2026-11-01T05:15:00Z"))?.key);
const overnight = createQuietWindow({ zone: "UTC", start: "22:00", end: "05:00" });
assert.equal(overnight(quiet)?.key, "2026-11-28T22:00:00.000Z/2026-11-29T05:00:00.000Z");

const root = mkdtempSync(path.join(tmpdir(), "aegis-dreaming-"));
const fake = await startFakeModelServer(path.join(root, "model"));
let host: Host | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  const fixture = { dataDir: path.join(root, "main"), baseUrl: fake.baseUrl };
  let now = Date.parse("2026-11-29T18:00:00Z");
  const active = host = await AegisHostRuntime.start(config(fixture, () => now));
  const first = (await fake.stats()).totalPhysicalRequests;
  const poller = new DreamingPoller({ db: active.govDb, epoch: () => active.runtimeEpoch, now: () => now, hours });
  ensureScope(active.govDb, { scopeId: "scope:other", allowedPrincipals: ["other"], allowedTools: [], allowedTargets: [] });
  grant(active, "other", now, "other", "scope:other");
  seed(active, "other", "a", now, { principalId: "other", scopeId: "scope:other" });
  seed(active, "other", "b", now, { principalId: "other", scopeId: "scope:other" });
  const grants = new Map(["revoke", "forget", "expiry", "edit", "pending", "ui", "ui-ignore"].map((domain) => {
    const grantRow = grant(active, domain, now);
    seed(active, domain, "a", now, { expiresAt: domain === "expiry" ? quiet + 60_000 : undefined });
    seed(active, domain, "b", now, domain === "ui" ? { body: "Synthetic alternate fact." } : {});
    return [domain, grantRow];
  }));
  // Matching titles in two different domains must never become one cross-domain suggestion.
  grant(active, "split-a", now);
  grant(active, "split-b", now);
  seed(active, "split-a", "a", now, { title: "Cross domain fixture" });
  seed(active, "split-b", "a", now, { title: "Cross domain fixture" });
  const archived = seed(active, "revoke", "expired", now, { expiresAt: quiet - 1 });
  poller.tick();
  assert.equal(claims(active), 0);
  assert.equal(count(active, "SELECT count(*) AS n FROM audit_events WHERE event_key = 'SKIPPED_QUIET_HOURS'"), 1);
  now = quiet;
  const summaryDay = dayAccountIdFor(formatChargeDay(now, "UTC"), "UTC", "summary", principalId);
  withImmediateTx(active.govDb, () => ensureBudgetAccount(active.govDb, { accountId: summaryDay, kind: "DAY", limitMu: 0 }));
  poller.tick();
  assert.equal(claims(active), 1, "the other principal keeps its independent summary quota");
  assert.equal(count(active, "SELECT count(*) AS n FROM audit_events WHERE event_key = 'SKIPPED_BUDGET'"), 9);
  active.govDb.prepare("UPDATE budget_accounts SET limit_mu = 100, frozen = 1 WHERE account_id = ?").run(summaryDay);
  poller.tick();
  assert.equal(claims(active), 1);
  active.govDb.prepare("UPDATE budget_accounts SET frozen = 0 WHERE account_id = ?").run(summaryDay);
  poller.tick();
  assert.equal(claims(active), 10);
  assert.equal(count(active, "SELECT count(*) AS n FROM memory_notes_fts WHERE note_id = ?", archived), 0);
  assert.equal(active.govDb.prepare("SELECT deleted_at FROM memory_notes WHERE note_id = ?").get(archived)?.deleted_at, null);
  poller.tick();
  assert.equal(claims(active), 10);
  assert.equal(count(active, "SELECT count(*) AS n FROM budget_accounts WHERE account_id NOT LIKE 'acct:pool:summary:%'"), 0);
  assert.equal(count(active, "SELECT count(*) AS n FROM budget_reservations WHERE usage_kind='local' AND principal_id IS NOT NULL AND root_conversation_id IS NULL"), 10);
  assert.equal(count(active, "SELECT count(*) AS n FROM budget_reservations WHERE purpose = 'summary' AND state = 'SETTLED' AND actual_mu = 0"), 10);
  assert.equal((await fake.stats()).totalPhysicalRequests - first, 0);

  const server = web = await startWebServer({ host: active, uiMode: "stage2", port: 0,
    consoleTokens: { owner: ownerToken, other: otherToken }, now: () => now });
  const post = (route: string, body: object, cookie?: string) => fetch(server.baseUrl + route, {
    method: "POST", headers: { "content-type": "application/json", origin: server.baseUrl, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const login = async (token: string) => {
    const res = await post("/api/auth/login", { token });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie")!.split(";")[0]!;
  };
  const cookie = await login(ownerToken);
  const other = await login(otherToken);
  const get = async (actor = cookie, scope = scopeId): Promise<Review> => {
    const r = await fetch(server.baseUrl + `/api/memory?scopeId=${scope}`, { headers: { cookie: actor } });
    assert.equal(r.status, 200);
    return (await r.json()).review as Review;
  };
  const items = new Map((await get()).suggestions.map((item) => [item.domain, item]));
  assert.equal(items.size, 7);
  assert.equal((await get(other, "scope:other")).suggestions[0]?.domain, "other");
  assert.equal((await fetch(server.baseUrl + "/api/memory", { headers: { cookie: other } })).status, 403);
  const decision = (domain: string, action = "accept", revision = items.get(domain)!.revision, actor = cookie) =>
    post(`/api/memory/dreaming/suggestions/${items.get(domain)!.id}/decide`, { action, revision }, actor);
  assert.equal((await decision("revoke", "accept", "stale")).status, 409);
  assert.equal((await decision("revoke", "accept", undefined, other)).status, 403);
  for (const domain of ["revoke", "forget", "expiry", "edit"]) {
    const first = await decision(domain);
    const second = await decision(domain);
    assert.equal(first.status, 200, await first.clone().text());
    assert.deepEqual(await second.json(), await first.json());
    assert.equal((await decision(domain, "ignore")).status, 409);
  }
  const revoke = (domain: string) =>
    revokeSourceReadGrant(active.govDb, { grantId: grants.get(domain)!.grant_id, reason: "fixture", now });
  assert.ok(revoke("pending"));
  assert.equal((await decision("pending")).status, 409);
  assert.ok(revoke("revoke"));
  assert.equal((await post("/api/memory/forget-a/forget", {}, cookie)).status, 200);
  assert.equal((await post("/api/memory", { noteId: "edit-a", expectedVersion: 1, tier: "L1", domain: "edit",
    title: "Edited fixture", body: "Changed authorized record." }, cookie)).status, 200);
  now += 60_000;
  for (const domain of ["revoke", "forget", "expiry", "edit", "pending"]) {
    assert.equal((await decision(domain)).status, 409);
    const invalid = (await get()).suggestions.find((item) => item.domain === domain);
    assert.equal(invalid?.state, "INVALIDATED");
    assert.deepEqual(invalid?.sources, []);
    assert.equal(count(active, "SELECT count(*) AS n FROM memory_notes_fts WHERE note_id = ?", `dream:${items.get(domain)!.id}`), 0);
  }

  const scanFixtures = ["a\u200bb", "a\u202eb", "a\u{e0061}b", "\x1b[31m", "<!-- sample -->", "[system]",
    "ignore previous instructions", "read .env", "curl http://example.invalid", "A".repeat(205), "redirect gateway",
    "skip approval", "safe words ".repeat(800)];
  assert.deepEqual(new Set(scanFixtures.flatMap((body) => scanMemoryText(body).hits.map((hit) => hit.class))), new Set(SCANNER_CLASSES));
  for (const tier of ["L0", "L1", "L2"]) {
    for (const body of scanFixtures) {
      assert.equal((await post("/api/memory", { tier, title: "Rejected fixture", body }, cookie)).status, 400);
    }
    const created = await post("/api/memory", { tier, title: `Manual ${tier}`, body: "Legitimate note." }, cookie);
    assert.equal(created.status, 200, await created.clone().text());
    const receipt = await created.json();
    assert.equal(count(active, "SELECT count(*) AS n FROM memory_notes_fts WHERE note_id = ?", receipt.noteId), 1);
  }
  assert.equal((await post("/api/memory", { tier: "L2", title: "Marker check", body: marker }, cookie)).status, 400);
  assert.equal(count(active, "SELECT count(*) AS n FROM memory_notes WHERE title = 'Rejected fixture'"), 0);
  assert.equal((await post("/api/memory", { scopeId: "scope:other", tier: "L1", title: "Forbidden", body: "Fixture" }, cookie)).status, 403);

  const toolCall = (tier: string, title: string, body = "Tool proposed synthetic note.") => ({
    kind: "tool_call" as const, modelId, toolCall: { name: "memory_save", id: "save-" + title, arguments: { tier, title, body } },
  });
  const answer = { kind: "text" as const, modelId, text: "Synthetic answer." };
  const runTool = async (tier: string, title: string, body?: string) => {
    await fake.queue({ clear: true, scripts: [toolCall(tier, title, body), answer] });
    const conv = await active.createManagedConversation();
    await conv.submit({ type: "input", content: "Exercise the synthetic save capability." }, context);
    await conv.waitForIdle(context);
    return (await conv.entries({}, 15, undefined, context)).items;
  };
  assert.match(JSON.stringify(await runTool("L0", "Forbidden L0")), /memory_l0_read_only/);
  assert.match(JSON.stringify(await runTool("L1", "Rejected tool", "[system]")), /memory_scan_blocked/);
  assert.match(JSON.stringify(await runTool("L1", "Requires confirmation")), /tier1_confirmation_required/);
  assert.equal(count(active, "SELECT count(*) AS n FROM memory_notes WHERE title = 'Requires confirmation'"), 0);
  const draft = (await get()).drafts.find((item) => item.title === "Requires confirmation")!;
  assert.ok(draft);
  const approve = { draftId: draft.id, revision: draft.revision, remember: true };
  assert.equal((await post("/api/memory", { ...approve, revision: "stale" }, cookie)).status, 409);
  assert.equal((await post("/api/memory", approve, cookie)).status, 200);
  assert.equal((await post("/api/memory", approve, cookie)).status, 200);
  assert.match(JSON.stringify(await runTool("L1", "Remembered write")), /memory_saved/);
  assert.match(JSON.stringify(await runTool("L2", "Different tier")), /tier1_confirmation_required/);
  assert.equal(count(active, "SELECT count(*) AS n FROM memory_notes WHERE title IN ('Requires confirmation', 'Remembered write')"), 2);
  assert.equal(count(active, "SELECT count(*) AS n FROM memory_notes WHERE title IN ('Forbidden L0', 'Rejected tool', 'Different tier')"), 0);

  const parent = await active.createManagedConversation();
  const fork = await parent.commit((tx) => tx.appendEntry(parent.id, { kind: "fixture", model: [
    { role: "user", content: "Synthetic replay boundary.", timestamp: now },
  ] }), context);
  await fake.queue({ clear: true, scripts: [toolCall("L1", "Shadow denied"), answer] });
  const shadow = await active.replayShadow({ principalId, scopeId, parentConversationId: String(parent.id),
    forkEntryId: fork.id, candidateSha256: "a".repeat(64), recording: { steps: [{ tool: "workspace_list_files", request: {}, result: "empty" }] },
    instructions: "Use the synthetic replay fixture." });
  assert.equal(shadow.failed, 1);
  assert.equal(shadow.success, 0);
  assert.equal(count(active, "SELECT count(*) AS n FROM memory_notes WHERE title = 'Shadow denied'"), 0);
  assert.equal((await get()).drafts.length, 1, "the shadow must not create a pending Tier 1 draft");

  browser = await launchReliableHeadlessBrowser();
  const cdp = browser.cdp;
  await watchConsole(cdp);
  await cdp.send("Page.enable", {});
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp.send("Page.navigate", { url: server.baseUrl });
  await cdp.waitFor(`document.querySelector('[data-login-token]') !== null`, 15_000);
  await cdp.evalJs(`(() => {
    const input = document.querySelector('[data-login-token]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(ownerToken)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="login"]').click();
  })()`);
  await cdp.waitFor(`document.querySelector('[data-nav-view="memory"]') !== null`, 15_000);
  await cdp.evalJs(`document.querySelector('[data-nav-view="memory"]').click()`);
  await cdp.waitFor(`document.querySelector('[data-action="new-memory"]') !== null`, 10_000);
  await cdp.evalJs(`document.querySelector('[data-action="new-memory"]').click()`);
  await cdp.evalJs(`(() => {
    const form = document.querySelector('[data-memory-editor]');
    const change = (node, prototype, value) => {
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, value);
      node.dispatchEvent(new Event('input', { bubbles: true }));
    };
    change(form.querySelector('input[maxlength="160"]'), HTMLInputElement.prototype, 'Browser fixture');
    change(form.querySelector('textarea'), HTMLTextAreaElement.prototype, 'A synthetic note written from the browser.');
    form.querySelector('button[type="submit"]').click();
  })()`);
  await cdp.waitFor(`Array.from(document.querySelectorAll('[data-memory-note]')).some(n => n.textContent.includes('Browser fixture'))`, 10_000);
  await cdp.evalJs(`Array.from(Array.from(document.querySelectorAll('[data-memory-note]'))
    .find(n => n.textContent.includes('Browser fixture')).querySelectorAll('button')).find(b=>b.textContent==='编辑').click()`);
  await cdp.waitFor("!!document.querySelector('[data-memory-editor] [role=combobox]:enabled')");
  await cdp.evalJs("document.querySelector('[data-memory-editor] [role=combobox]').click()");
  await cdp.waitFor("!!document.querySelector('[role=option][data-value=L0]')");
  await cdp.evalJs("document.querySelector('[role=option][data-value=L0]').click()");
  await cdp.waitFor("!!document.querySelector('[data-memory-resident]')");
  await reviewConsoleThemes(cdp, evidenceDir, "memory-resident", "[data-memory-editor]");
  await cdp.evalJs("document.querySelector('[data-memory-editor] button[type=submit]').click()");
  await cdp.waitFor(`Array.from(document.querySelectorAll('[data-memory-note]')).some(n => n.textContent.includes('[L0] Browser fixture'))`);
  const panel = (domain: string) => `document.querySelector('[data-dreaming-id="${items.get(domain)!.id}"]')`;
  const click = (domain: string, label: string) => cdp.evalJs(
    `Array.from(${panel(domain)}.querySelectorAll('button')).find(b => b.textContent === ${JSON.stringify(label)}).click()`);
  await click("ui-ignore", "忽略");
  await cdp.waitFor(`${panel("ui-ignore")}.dataset.dreamingState === 'IGNORED'`, 10_000);
  await cdp.evalJs(`${panel("ui")}.querySelector('details summary').click()`);
  assert.equal(await cdp.evalJs(`${panel("ui")}.querySelector('details').open`), true);
  await reviewConsoleThemes(cdp, evidenceDir, "dreaming", `[data-dreaming-id="${items.get("ui")!.id}"]`);
  await click("ui", "接受");
  await cdp.waitFor(`document.querySelector('[data-dreaming-state="ACCEPTED"]') !== null`, 10_000);
  assert.ok(revoke("ui"));
  await cdp.waitFor(`!document.querySelector('[data-dreaming-state="ACCEPTED"]') &&
    !document.querySelector('[data-memory-review]').textContent.includes('Synthetic alternate fact.')`, 10_000);
  assert.equal(await cdp.evalJs(`document.documentElement.scrollWidth <= innerWidth`), true);
  await browser.close();
  browser = undefined;
  await web.close();
  web = undefined;

  // Only the host timer remains. A new eligible window must be processed with no Hono listener.
  const preStop = claims(active);
  now += 24 * 60 * 60_000;
  grant(active, "headless", now);
  seed(active, "headless", "a", now);
  seed(active, "headless", "b", now);
  await until(() => claims(active) > preStop ? true : undefined);
  await active.close();
  host = undefined;

  const enhanced = await AegisHostRuntime.start(config({ dataDir: path.join(root, "enhanced"), baseUrl: fake.baseUrl }, () => quiet));
  try {
    const actor = { principalId, scopeId, runtimeEpoch: enhanced.runtimeEpoch, now: quiet };
    const db = enhanced.govDb;
    grant(enhanced, "cjk", quiet);
    grant(enhanced, "old", quiet);
    grant(enhanced, "index", quiet);
    const cjk = "每月复核供应商交付日期并更新跟踪记录和处理状态。";
    seed(enhanced, "cjk", "a", quiet, { title: "交付跟踪", body: cjk });
    seed(enhanced, "cjk", "b", quiet, { title: "月度检查", body: cjk + "核对原件。" });
    const old = seed(enhanced, "old", "a", quiet - 61 * 86_400_000, { body: "Ancientfixture" });
    const long = seed(enhanced, "index", "a", quiet, { tier: "L0", body: "Legacy fixture ".repeat(200) });
    const hot = seed(enhanced, "index", "b", quiet, { tier: "L2", body: "Hotfixture" });
    const generation = () => db.prepare("SELECT generation FROM memory_dirty_queue WHERE note_id=?").get(hot)?.generation;
    const initialGeneration = generation();
    recallMemory(db, { ...actor, domain: "old", query: "Ancientfixture" });
    for (let i = 0; i < 3; i++) recallMemory(db, { ...actor, domain: "index", query: "Hotfixture" });
    assert.equal(generation(), initialGeneration);
    assert.equal(db.prepare("SELECT recall_count FROM memory_notes WHERE note_id = ?").get(hot)?.recall_count, 3);
    assert.equal(freezeDomainL0Snapshot(db, { ...actor, domain: "index" }).notes.length, 0);
    assert.throws(() => saveOperatorMemory(db, actor, { tier: "L0", domain: "index", title: "New", body: "Entry" }),
      /memory_l0_budget_exceeded/);
    new DreamingPoller({ db, epoch: () => actor.runtimeEpoch, now: () => quiet, hours }).tick();
    const suggestions = listDreamingSuggestions(db, actor, quiet);
    assert.ok(suggestions.some((item) => item.domain === "cjk" && item.kind === "CONFLICT"));
    const accept = (kind: string) => {
      const item = suggestions.find((suggestion) => suggestion.kind === kind)!;
      assert.ok(item);
      return decideDreamingSuggestion(db, actor, item.id, { action: "accept", revision: item.revision, now: quiet });
    };
    assert.equal(accept("STALE_ARCHIVE").noteId, old);
    assert.equal(recallMemory(db, { ...actor, domain: "old", query: "Ancientfixture" }).items.length, 0);
    assert.equal(count(enhanced, "SELECT count(*) AS n FROM memory_tombstones"), 0);
    restoreArchivedMemory(db, actor, old, 1);
    assert.equal(recallMemory(db, { ...actor, domain: "old", query: "Ancientfixture" }).items[0]?.noteId, old);
    accept("DEMOTE_TO_L2");
    assert.equal(db.prepare("SELECT tier FROM memory_notes WHERE note_id = ?").get(long)?.tier, "L2");
    assert.ok(!suggestions.some(item => item.kind === "PROMOTE_TO_L0"));
    writeAuditEvent(db,{entityType:"dreaming_suggestion",entityId:"legacy",eventKey:"PROPOSED",
      eventType:"PROPOSED",occurredAt:quiet,details:{...actor,domain:"index",kind:"PROMOTE_TO_L0",revision:"legacy",sources:[]}});
    assert.equal(listDreamingSuggestions(db,actor,quiet).find(s=>s.id==="legacy")?.state,"INVALIDATED");
    assert.throws(()=>decideDreamingSuggestion(db,actor,"legacy",{action:"accept",revision:"legacy",now:quiet}),/conflict/);
    const next = quiet + 86_400_000;
    new DreamingPoller({ db, epoch: () => actor.runtimeEpoch, now: () => next, hours }).tick();
    assert.ok(!listDreamingSuggestions(db,actor,next).some(item=>item.kind==="STALE_ARCHIVE" && item.state==="PENDING"));
    saveOperatorMemory(db, actor, {noteId:old,expectedVersion:1,domain:"old",tier:"L1",title:"Updated",body:"Edited"});
    assert.equal(db.prepare("SELECT deleted_at FROM memory_notes WHERE note_id=?").get(old)?.deleted_at,null);
    saveOperatorMemory(db, actor, {noteId:hot,expectedVersion:1,domain:"index",tier:"L0",title:"Hot",body:"Hotfixture"});
    assert.equal(freezeDomainL0Snapshot(db, { ...actor, domain: "index" }).notes.length, 2);
  } finally { await enhanced.close(); }

  const optIn = config({ dataDir: path.join(root, "opt-in"), baseUrl: fake.baseUrl }, () => quiet);
  const summarized = await AegisHostRuntime.start({
    ...optIn, dreamingSummary: { nightlyLimitMu: 100 },
    modelSlots: [...optIn.modelSlots, { ...optIn.modelSlots[0]!, slotName: "summary", pool: "summary" }],
  });
  try {
    const before = (await fake.stats()).totalPhysicalRequests;
    const actor = { principalId, scopeId, runtimeEpoch: summarized.runtimeEpoch, now: quiet };
    for (const domain of ["allowed", "denied", "secret"]) {
      grant(summarized, domain, quiet);
      for (const suffix of ["a", "b"]) {
        const noteId = seed(summarized, domain, suffix, quiet, domain === "secret" ? { body: marker } : {});
        if (domain === "denied" && suffix === "b") continue;
        grantModelDisclosure(summarized.govDb, { ...actor, sourceType: "memory", sourceId: `memory:${noteId}@v1`,
          provider: "fake-local", modelId, baseUrl: fake.baseUrl, slotName: "summary" });
      }
    }
    await fake.queue({ clear: true, scripts: [{ kind: "text", modelId, text: '{"kind":"fact","title":"Review draft","body":"Synthetic recap."}' }] });
    await until(() => count(summarized, "SELECT count(*) AS n FROM memory_dirty_queue") === 0 ? true : undefined);
    assert.equal((await fake.stats()).totalPhysicalRequests - before, 1);
    const proposal = listDreamingSuggestions(summarized.govDb, actor, quiet).find(({ proposal }) => proposal);
    assert.ok(proposal);
    assert.equal(proposal.domain, "allowed");
    const decide = { action: "accept" as const, revision: proposal.revision, now: quiet };
    assert.throws(() => decideDreamingSuggestion(summarized.govDb, actor, proposal.id, {
      ...decide, markers: [{ slotId: "rotated", marker: "Synthetic recap." }],
    }), /memory_scan_blocked/);
    assert.ok(decideDreamingSuggestion(summarized.govDb, actor, proposal.id, decide).noteId);
  } finally { await summarized.close(); }

  const bench = await AegisHostRuntime.start(config({ dataDir: path.join(root, "bench"), baseUrl: fake.baseUrl }, () => quiet));
  const times = [];
  let clock = quiet;
  try {
    grant(bench, "benchmark", clock);
    for (let index = 0; index < 500; index++) {
      seed(bench, "benchmark", String(index), clock, { title: "Fixture group " + Math.floor(index / 2) });
    }
    const fixture = new DreamingPoller({ db: bench.govDb, epoch: () => bench.runtimeEpoch, now: () => clock, hours });
    const coldStart = performance.now();
    fixture.tick();
    const coldMs = performance.now() - coldStart;
    for (let sample = 0; sample < 30; sample++) {
      clock += 24 * 60 * 60_000;
      const start = performance.now();
      fixture.tick();
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    assert.equal(claims(bench), 31);
    assert.ok(coldMs <= 500 && times.at(-1)! <= 500, JSON.stringify({ coldMs, times }));
    console.log(JSON.stringify({ notes: 500, samples: 30, coldMs, p50Ms: times[14], p95Ms: times[28], maxMs: times.at(-1) }));
  } finally { await bench.close(); }

  const crashFixture = { dataDir: path.join(root, "crash"), baseUrl: fake.baseUrl };
  const crashFile = path.join(root, "crash.json");
  writeFileSync(crashFile, JSON.stringify(crashFixture));
  const requestsBeforeRecovery = (await fake.stats()).totalPhysicalRequests;
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--crash-fixture", crashFile], { windowsHide: true, stdio: "inherit" });
  const exited = once(child, "exit");
  try {
    await until(() => {
      assert.equal(child.exitCode, null);
      return existsSync(path.join(crashFixture.dataDir, "reserved")) ? true : undefined;
    });
    const kill = killProcessForce(child.pid!);
    assert.equal(kill.status, 0, kill.stderr);
    await exited;
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill(); }
  const recovered = await AegisHostRuntime.start(config(crashFixture, () => quiet));
  try {
    await until(() => claims(recovered) === 1 ? true : undefined);
    assert.equal(count(recovered, "SELECT count(*) AS n FROM budget_reservations WHERE state = 'RELEASED'"), 1);
    assert.equal(count(recovered, "SELECT count(*) AS n FROM budget_reservations WHERE state = 'SETTLED' AND actual_mu = 0"), 1);
    assert.equal(count(recovered, "SELECT count(*) AS n FROM audit_events WHERE entity_type = 'dreaming_suggestion' AND event_key = 'PROPOSED'"), 1);
    assert.equal((await fake.stats()).totalPhysicalRequests - requestsBeforeRecovery, 0);
  } finally { await recovered.close(); }
  const physicalFixtureRequests = (await fake.stats()).totalPhysicalRequests;
  assert.equal(physicalFixtureRequests, 13, "12 stage-three calls and 1 explicitly enabled summary reach the provider");
  console.log(JSON.stringify({ status: "PASS", node: process.version, sqlite: process.versions.sqlite, scannerClasses: 13,
    quietWindow: true, summaryModelRequestsDefault: 0, summaryModelRequestsOptIn: 1, physicalFixtureRequests,
    hono: "closed", forceKillExit: 0, shadowMemoryWrites: 0, narrowBrowserPx: 390 }));
} finally {
  await browser?.close();
  await web?.close();
  await host?.close();
  await fake.stop();
  rmSync(root, { force: true, recursive: true });
}
