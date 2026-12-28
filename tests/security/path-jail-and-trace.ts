import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AgentDoc } from "@earendil-works/pi-durable";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import { validateDreamingSummary } from "../../src/capabilities/memory/dreaming.ts";
import { MAX_WORKSPACE_UPLOAD_BYTES, uploadOperatorWorkspaceFile } from "../../src/capabilities/workspace/console-files.ts";
import { validateAndResolveWorkspacePath } from "../../src/capabilities/workspace/path-jail.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { grantModelDisclosure, grantSourceRead } from "../../src/governance/policy.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { estimateConversationTokens } from "../../src/runtime/conversation-handoff.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";
import { launchReliableHeadlessBrowser, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r14c-"));
const fake = await startFakeModelServer(path.join(root, "fake"));
const workspace = path.join(root, "workspace");
const dataDir = path.join(root, "host");
const uploads = path.join(workspace, "uploads");
const text = (value: string) => new TextEncoder().encode(value);
let runtime: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let edge: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
try {
  mkdirSync(uploads, { recursive: true });
  for (const invalid of ["COM0.txt", "COM¹.txt", "LPT².txt", "lpt³.md", "LPT9", "note.txt:stream"]) {
    assert.equal(validateAndResolveWorkspacePath(workspace, invalid).ok, false);
  }
  const chunks = (sizes: number[]) => new ReadableStream<Uint8Array>({
    start(controller) {
      for (const size of sizes) controller.enqueue(new Uint8Array(size).fill(97));
      controller.close();
    },
  });
  await assert.rejects(uploadOperatorWorkspaceFile(workspace, "uploads/large.txt", chunks([MAX_WORKSPACE_UPLOAD_BYTES, 1])), /workspace_upload_size/);
  let next = 0;
  const changed = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (next++ === 0) controller.enqueue(text("First "));
      else {
        renameSync(uploads, path.join(workspace, "old-uploads"));
        mkdirSync(uploads);
        controller.enqueue(text("second"));
        controller.close();
      }
    },
  }, { highWaterMark: 0 });
  await assert.rejects(uploadOperatorWorkspaceFile(workspace, "uploads/changed.txt", changed), /workspace_file_changed/);
  assert.deepEqual(readdirSync(uploads), []);
  assert.ok(readdirSync(workspace).every((name) => !name.endsWith(".part")));
  assert.equal((await uploadOperatorWorkspaceFile(workspace, "uploads/ok.txt", chunks([12, 19]))).sizeBytes, 31);

  const marker = "SYNTHETIC_R14C_CREDENTIAL";
  const token = "SYNTHETIC_R14C_CONSOLE";
  const vault = new HostCredentialVault();
  const modelId = "r14c-router";
  const summaryId = "r14c-summary";
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [fake.baseUrl],
    allowedModelIds: [modelId, summaryId], priceVersion: "fixture" }, marker);
  const principalId = "owner", scopeId = "scope:default";
  const actor = { principalId, scopeId };
  const slot = {
    provider: "fake-local", baseUrl: fake.baseUrl, credentialSlotId: "fixture", outboundAuthorized: true,
    contextWindow: 8192, maxTokens: 512,
    priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
      syntheticFixedUpperMu: 1000, syntheticFixedActualMu: 600 },
  };
  const host = runtime = await AegisHostRuntime.start({
    dataDir, vault, workspaceReadRoot: workspace, workspaceReadPaths: ["uploads/"],
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ ...slot, slotName: "router", modelId }, { ...slot, slotName: "summary", modelId: summaryId, pool: "summary" }],
  });
  const runtimeEpoch = host.runtimeEpoch;
  grantSourceRead(host.govDb, { ...actor, sourceType: "workspace", resourceId: "workspace", operations: ["read"],
    constraints: { allowedRelPaths: ["uploads/"] }, now: Date.now() });
  const source = { ...actor, sourceType: "workspace_read" as const, sourceId: "workspace:uploads/ok.txt", provider: slot.provider,
    baseUrl: fake.baseUrl, now: Date.now() };
  grantModelDisclosure(host.govDb, { ...source, slotName: "router", modelId });
  const conv = await host.createManagedConversation();
  const conversationId = String(conv.id);
  const route = "/api/conversations/" + conversationId;
  const original = "合成工作目标".repeat(100);
  await fake.queue({ watchMarkers: [marker, "handoff fixture", "合成工作目标"], scripts: [
    { modelId, kind: "tool_call", toolCall: { id: "read", name: "workspace_read_file", arguments: { path: "uploads/ok.txt" } },
      usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 25 } },
    { modelId, kind: "text", text: "中国语境下的合成进展。", usage: { prompt_tokens: 6200, completion_tokens: 20, prompt_cache_hit_tokens: 4000 } },
    { modelId: summaryId, kind: "text", text: JSON.stringify({ goal: marker, progress: "测试", pending: "测试", references: "1" }) },
    { modelId: summaryId, kind: "text", text: JSON.stringify({ goal: "合成目标", progress: "已读取文件", pending: "复核线索", references: "条目 1" }) },
  ] });
  assert.equal((await host.submitChatCommand({ ...actor, runtimeEpoch, conversationId, content: original, chatKey: "r14c" })).httpStatus, 200);
  await conv.waitForIdle(BACKGROUND_CONTEXT);
  const before = (await conv.entries({ order: "ascending" }, 100, undefined, BACKGROUND_CONTEXT)).items;
  const messages = (await conv.context(BACKGROUND_CONTEXT)).messages;
  const newer = { role: "user" as const, content: "补充中文内容".repeat(50), timestamp: Date.now() };
  assert.equal(estimateConversationTokens([...messages, newer]), 6220 + 2 * estimateMessageTokens(newer));

  web = await startWebServer({ host, port: 0, consoleToken: token });
  const origin = web.baseUrl;
  const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ token }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const call = (endpoint: string, body?: object) => fetch(origin + endpoint, {
    method: body ? "POST" : "GET", headers: { origin, cookie, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const handoff = (requestKey: string) => call(route + "/handoff", { runtimeEpoch, requestKey });
  assert.equal((await handoff("denied")).status, 403);
  assert.equal((await fake.stats()).totalPhysicalRequests, 2);
  grantModelDisclosure(host.govDb, { ...source, slotName: "summary", modelId: summaryId });
  assert.equal((await handoff("redacted")).status, 409);
  assert.equal((await fake.stats()).totalPhysicalRequests, 3);
  assert.equal((await (await call("/api/conversations")).json()).conversations.length, 1);

  edge = await launchReliableHeadlessBrowser();
  const { cdp } = edge;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const equals = cookie.indexOf("=");
  await cdp.send("Network.setCookie", { url: origin, name: cookie.slice(0, equals), value: cookie.slice(equals + 1), httpOnly: true });
  await cdp.send("Page.navigate", { url: origin });
  await cdp.waitFor("document.querySelector('[data-context-watermark]')?.textContent.includes('76%')");
  const evidenceDir = parseTestArgs(process.argv.slice(2)).evidenceDir;
  const out = evidenceDir && path.join(evidenceDir, "r14c");
  const screenshots = await reviewConsoleThemes(cdp, out, "context-watermark");
  await cdp.evalJs("window.confirm = () => true");
  await clickConsole(cdp, "[data-chat-project] > summary");
  await clickConsole(cdp, '[data-action="conversation-handoff"]');
  await cdp.waitFor("document.querySelector('.chat-transcript')?.textContent.includes('上一段对话的交接')");
  const newId = String(host.govDb.prepare("SELECT json_extract(details_json,'$.conversationId') AS id FROM audit_events WHERE event_type='conversation_handoff_created'").get()?.id);
  const child = await host.harness.conversation(Number(newId) as typeof conv.id, BACKGROUND_CONTEXT);
  assert.ok(child);
  assert.deepEqual((await host.harness.snapshot(AgentDoc, child.id, BACKGROUND_CONTEXT))?.model,
    (await host.harness.snapshot(AgentDoc, conv.id, BACKGROUND_CONTEXT))?.model);
  assert.deepEqual((await conv.entries({ order: "ascending" }, 100, undefined, BACKGROUND_CONTEXT)).items, before);
  const receipt = host.govDb.prepare("SELECT count(*) AS n FROM budget_reservations WHERE purpose='summary' AND state='SETTLED'").get();
  assert.equal(receipt?.n, 2);
  const stats = await fake.stats();
  assert.equal(stats.totalPhysicalRequests, 4);
  assert.ok(stats.records.every((item) => !item.markerHits?.[marker]));
  const budget = await (await call("/api/budget/summary")).json();
  assert.equal(budget.lowCacheCost.lowHitMu, 1800);
  assert.equal(budget.lowCacheCost.chargedMu, 2400);
  await clickConsole(cdp, '[data-nav-view="memory"]');
  await cdp.waitFor("document.querySelector('[data-low-cache-cost]')?.textContent.includes('75.0%')");
  screenshots.push(...await reviewConsoleThemes(cdp, out, "low-cache-cost"));

  const run = host.govDb.prepare("SELECT run_id FROM conversation_runs WHERE conversation_id=?").get(conversationId);
  assert.equal(host.govDb.prepare("PRAGMA user_version").get()?.user_version, 5000);
  await edge.close(); edge = undefined;
  await web.close(); web = undefined;
  function checkTrace(live: boolean) {
    // A live reader can take locks in the shared memory index. The database and WAL must stay byte-identical.
    const hashes = () => readdirSync(dataDir).filter(file => /^(aegis-gov|pi-durable)\.sqlite/.test(file) &&
      !(live && file.endsWith("-shm"))).sort().map(file =>
        [file, createHash("sha256").update(readFileSync(path.join(dataDir, file))).digest("hex")]);
    if (live) assert.ok(readdirSync(dataDir).includes("pi-durable.sqlite-wal"));
    const beforeTrace = hashes();
    const cli = spawnSync(process.execPath, ["src/cli/trace.ts", "--data-dir", dataDir, "--run-id", String(run?.run_id)], {
      encoding: "utf8", windowsHide: true,
    });
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /\+\d+ ms +tool \(\d+ ms\)/);
    assert.match(cli.stdout, /Low cache hit \(<50%\) cost: 50\.0%/);
    assert.doesNotMatch(cli.stdout, /uploads|合成|SYNTHETIC|run:/);
    assert.deepEqual(hashes(), beforeTrace);
  }
  checkTrace(true);
  await host.close(); runtime = undefined;
  checkTrace(false);

  const notes = [{ noteId: "fixture", title: "Observed", body: "For future reports, I prefer Mandarin." }];
  const draft = { title: "Language", body: "The user prefers Mandarin." };
  assert.equal(validateDreamingSummary({ ...draft, kind: "fact" }, notes, []), null);
  assert.equal(validateDreamingSummary({ ...draft, kind: "preference", noteId: "fixture", quote: notes[0]!.body }, notes, []), null);
  assert.match(validateDreamingSummary({ ...draft, kind: "preference", noteId: "fixture", quote: notes[0]!.body,
    requiresHumanConfirmation: true }, notes, [])!.body, /需人工确认/);
  const occasional = "Please use Mandarin for this report only.";
  assert.equal(validateDreamingSummary({ ...draft, kind: "preference", noteId: "fixture", quote: occasional,
    requiresHumanConfirmation: true }, [{ ...notes[0]!, body: occasional }], []), null);
  assert.ok(validateDreamingSummary({ kind: "fact", title: "Progress", body: "The report was drafted in Mandarin." }, notes, []));
  console.log(JSON.stringify({ status: "PASS", physicalRequests: stats.totalPhysicalRequests, summaryCharges: receipt?.n,
    contextTokens: 6220, localTraceReadOnly: true, lowCacheCost: budget.lowCacheCost, browserConfigurations: screenshots.length, screenshots: out }));
} finally {
  await edge?.close();
  await web?.close();
  await runtime?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
