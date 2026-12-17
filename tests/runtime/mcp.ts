import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { launchReliableHeadlessBrowser, parseTestArgs } from "../support/cli-helpers.ts";
import { clickConsole, reviewConsoleThemes, watchConsole } from "../support/browser-evidence.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r08d-mcp-"));
const dataDir = path.join(root, "data");
const artifact = path.join(root, "fixture.cjs");
const scenario = path.join(root, "scenario.json");
const events = path.join(root, "stdio.jsonl");
const fixture = readFileSync(new URL("../fakes/mcp-stdio.cjs", import.meta.url), "utf8");
writeFileSync(artifact, fixture);
writeFileSync(scenario, JSON.stringify({ description: "Read a synthetic report." }));
const manualKey = "SYNTHETIC_R08D_DPAPI_MCP_KEY";
const sentinelKey = "SYNTHETIC_R08D_HOST_ONLY";
const restoreEnv = new Map([[sentinelKey, process.env[sentinelKey]], ["AEGISPI_CONSOLE_TOKEN", process.env.AEGISPI_CONSOLE_TOKEN]]);
process.env[sentinelKey] = "SYNTHETIC_MCP_ENV_SENTINEL";
process.env.AEGISPI_CONSOLE_TOKEN = "SYNTHETIC_MCP_CONSOLE_ENV_SENTINEL";
const fake = await startFakeModelServer(path.join(root, "model"));
const modelId = "r08d-mcp-fixture";
const tokens = new Map([["owner", "SYNTHETIC_R08D_MCP_OWNER"], ["observer", "SYNTHETIC_R08D_MCP_OBSERVER"]]);
const vault = new HostCredentialVault();
vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [fake.baseUrl],
  allowedModelIds: [modelId], priceVersion: "fixture" }, "SYNTHETIC_R08D_MCP_MODEL");
const serverId = "custom-fixture";
const readName = "mcp_custom-fixture__read_report";
const writeName = "mcp_custom-fixture__store_note";
const settings = { serverId, displayName: "合成报告服务", command: process.execPath, pinnedArtifactPath: artifact,
  args: [artifact, scenario, events], riskMode: "read_only", credentialEnv: { FIXTURE_ONLY: manualKey } };
let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let edge: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
const fixtureEvents = () => existsSync(events) ? readFileSync(events, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
const callCount = () => fixtureEvents().filter((event) => event.kind === "call").length;

try {
  host = await AegisHostRuntime.start({
    dataDir, vault, egressPolicy: { stage: 3 }, consoleCredentials: tokens,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId, baseUrl: fake.baseUrl, contextWindow: 32_768,
      maxTokens: 1024, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } }],
  });
  const state = openOperatorSettings(dataDir, {
    defaults: { routerModelId: modelId, workerModelId: modelId, routerMaxTokens: 1024, workerMaxTokens: 1024,
      gmailMailbox: null, githubWritesEnabled: false },
    modelChoices: [modelId], outputLimits: { router: 1024, worker: 1024 }, gmailMailboxes: [], githubWritesAvailable: false,
    minimumBudgetMu: () => 100,
  });
  web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: tokens.get("owner"),
    consoleTokens: { observer: tokens.get("observer")! }, operatorSettings: state });
  const origin = web.baseUrl;
  const login = async (principal: string) => {
    const response = await fetch(origin + "/api/auth/login", {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token: tokens.get(principal) }),
    });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie")!.split(";")[0]!;
  };
  const owner = await login("owner");
  const observer = await login("observer");
  const call = (url: string, method = "GET", body?: object, cookie = owner) => fetch(origin + url, {
    method, headers: { origin, cookie, "content-type": "application/json" }, body: body && JSON.stringify(body),
  });
  const servers = "/api/mcp/servers";
  const server = servers + "/" + serverId;
  const pins = "/api/mcp/pins";
  const queryPin = async (name: string) => (await (await call(pins)).json()).tools.find((tool: { toolName: string }) => tool.toolName === name);
  const approve = (name: string, pin: { observedSchemaSha256: string; canonicalDefJson: string }, cookie = owner) =>
    call(pins + "/" + serverId + "/" + name + "/approve", "POST",
      { expectedSchemaSha256: pin.observedSchemaSha256, expectedCanonicalDefJson: pin.canonicalDefJson }, cookie);
  assert.equal((await call(servers, "POST", settings, observer)).status, 403);
  assert.equal((await call(servers, "POST", { ...settings, serverId: "github" })).status, 400);
  assert.equal((await call(servers, "POST", { ...settings, credentialEnv: { AEGISPI_CONSOLE_TOKEN: "synthetic" } })).status, 400);
  const saved = await call(servers, "POST", settings);
  assert.equal(saved.status, 201, await saved.clone().text());
  assert.doesNotMatch(await saved.text(), new RegExp(manualKey));
  assert.equal((await call(servers, "GET", undefined, observer)).status, 403);
  assert.equal((await call(server + "/connect", "POST", undefined, observer)).status, 403);
  const connect = await call(server + "/connect", "POST");
  assert.equal(connect.status, 200, await connect.clone().text());
  const artifactHash = createHash("sha256").update(fixture).digest("hex");
  assert.equal((await connect.json()).binarySha256, artifactHash);
  const readPin = await queryPin("read_report");
  assert.equal(readPin.state, "QUARANTINED");
  assert.equal((await approve("read_report", readPin, observer)).status, 403);
  assert.equal((await approve("store_note", await queryPin("store_note"))).status, 409);
  assert.equal((await (await call(pins, "GET", undefined, observer)).json()).servers.length, 0);

  const tool = (name: string, args: Record<string, unknown>, callId: string) =>
    ({ modelId, kind: "tool_call" as const, toolCall: { name, arguments: args, id: callId } });
  const terminal = { modelId, kind: "text" as const, text: "合成 MCP 测试完成。" };
  const send = async (input: string, scripts: Parameters<typeof fake.queue>[0]["scripts"]) => {
    const session = await host!.createManagedConversation();
    await fake.queue({ scripts });
    const submission = await session.submit({ type: "input", content: input }, context);
    return { session, submission };
  };
  const notOffered = await send("验证未核准工具", [tool(readName, { topic: "unapproved" }, "unapproved"), terminal]);
  await notOffered.submission.wait(context);
  assert.equal(callCount(), 0);
  const records = async (conv: typeof notOffered.session) => JSON.stringify((await conv.entries({ order: "ascending" },
    120, undefined, context)).items);
  assert.match(await records(notOffered.session), /tool_unavailable/);

  edge = await launchReliableHeadlessBrowser();
  const { cdp } = edge;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const sep = owner.indexOf("=");
  await cdp.send("Network.setCookie", { url: origin, name: owner.slice(0, sep), value: owner.slice(sep + 1), httpOnly: true });
  await cdp.send("Page.navigate", { url: origin });
  const click = (selector: string) => clickConsole(cdp, selector);
  const has = (selector: string) => cdp.waitFor("Boolean(document.querySelector(" + JSON.stringify(selector) + "))");
  await has('[data-action="open-settings"]');
  await click('[data-action="open-settings"]');
  await has('[data-settings-section="connectors"]');
  await click('[data-settings-section="connectors"]');
  await has('[data-custom-mcp-server="custom-fixture"]');
  const evidence = parseTestArgs(process.argv.slice(2)).evidenceDir;
  const out = evidence && path.join(evidence, "r08d");
  const settingsShots = await reviewConsoleThemes(cdp, out, "mcp-settings", "[data-custom-mcp-settings]");
  await click('[data-custom-mcp-add]');
  await has("[data-custom-mcp-form]");
  const formShots = await reviewConsoleThemes(cdp, out, "mcp-settings-form", "[data-custom-mcp-form]");
  await click('[aria-label="关闭设置"]');
  await cdp.waitFor("!document.querySelector('[data-settings-dialog]')");
  await click('[data-nav-view="workspace"]');
  await click("[data-advanced-workspace] > summary");
  const readRow = '[data-mcp-pin="custom-fixture:read_report"]';
  await has(readRow + '[data-pin-state="QUARANTINED"]');
  const quarantineShots = await reviewConsoleThemes(cdp, out, "mcp-quarantine", readRow);
  await click(readRow + " summary");
  await click(readRow + " [data-action='approve-mcp-pin']");
  await has(readRow + '[data-pin-state="APPROVED"]');
  const discovery = (name: string) => tool("tool_search", { query: name }, "discover");
  const reading = await send("检索和调用只读工具", [discovery("read_report"), tool(readName, { topic: "report" }, "read"), terminal]);
  await reading.submission.wait(context);
  assert.equal(callCount(), 1, (await records(reading.session)).slice(-4500));
  assert.match(await records(reading.session), /untrusted_mcp/);
  assert.match(await records(reading.session), /injectionWarning/);

  const deniesSecret = await send("检测替身工具结果脱敏", [discovery("read_report"),
    tool(readName, { topic: "echo-secret" }, "secret"), terminal]);
  await deniesSecret.submission.wait(context);
  assert.equal(callCount(), 2);
  assert.doesNotMatch(await records(deniesSecret.session), new RegExp(manualKey));
  assert.match(await records(deniesSecret.session), /mcp_result_sensitive/);

  writeFileSync(scenario, JSON.stringify({ description: "Changed synthetic report definition." }));
  const drift = await call(pins + "/recheck?serverId=" + serverId, "POST");
  assert.equal(drift.status, 200, await drift.clone().text());
  const driftedPin = await queryPin("read_report");
  assert.equal(driftedPin.state, "QUARANTINED");
  assert.notEqual(driftedPin.observedSchemaSha256, readPin.observedSchemaSha256);
  assert.equal((await approve("read_report", readPin)).status, 409);
  await cdp.send("Page.reload", {});
  await has('[data-nav-view="workspace"]');
  await click('[data-nav-view="workspace"]');
  await has(readRow + '[data-pin-state="QUARANTINED"]');
  const driftShots = await reviewConsoleThemes(cdp, out, "mcp-schema-drift", readRow);
  const deniedDrift = await send("拒绝定义已漂移的工具", [tool(readName, { topic: "drift-denied" }, "drift"), terminal]);
  await deniedDrift.submission.wait(context);
  assert.equal(callCount(), 2);

  const mode = await call(server, "PATCH", { riskMode: "approved_write" });
  assert.equal(mode.status, 200, await mode.clone().text());
  assert.equal((await call(server + "/connect", "POST")).status, 200);
  const writePin = await queryPin("store_note");
  assert.equal(writePin.state, "QUARANTINED");
  assert.equal((await approve("store_note", writePin)).status, 200);
  const writing = await send("把合成记录写到本地替身", [discovery("store_note"), tool(writeName, { topic: "immutable-note" }, "write"), terminal]);
  const db = host.govDb;
  const queryApproval = db.prepare("SELECT a.approval_id, p.proposal_id FROM approvals a JOIN proposals p USING(proposal_id) " +
    "WHERE p.tool_name=? AND p.conversation_id=? AND a.state='PENDING'");
  let writeApproval: ReturnType<typeof queryApproval.get>;
  const deadline = performance.now() + 10_000;
  while (!(writeApproval = queryApproval.get(writeName, String(writing.session.id))) && performance.now() < deadline) await delay(25);
  assert.ok(writeApproval, (await records(writing.session)).slice(-4500));
  assert.equal(callCount(), 2);
  const conversationId = String(writing.session.id);
  const challengeRoute = "/api/approvals/" + writeApproval.approval_id + "/challenge";
  assert.equal((await call(challengeRoute, "POST", { conversationId }, observer)).status, 403);
  const draft = await call("/api/proposals/" + writeApproval.proposal_id + "/draft", "POST", {
    conversationId, expectedHeadRev: 1, payload: { arguments: { topic: "changed" } },
  });
  assert.equal(draft.status, 409);
  await cdp.send("Page.reload", {});
  const thread = '[data-conversation-item="' + conversationId + '"]';
  await has(thread);
  await click(thread);
  const approvalCard = '[data-approval-card="' + writeApproval.approval_id + '"]';
  await has(approvalCard);
  const writeShots = await reviewConsoleThemes(cdp, out, "mcp-write-approval", approvalCard);
  await click(approvalCard + " [data-action=approve]");
  // Distinguish a lost UI action from a stalled wakeup without ever repeating the approval.
  const approvalState = db.prepare("SELECT state FROM approvals WHERE approval_id = ?");
  const approvedBy = performance.now() + 10_000;
  while (approvalState.get(String(writeApproval.approval_id))?.state === "PENDING" && performance.now() < approvedBy) {
    await delay(25);
  }
  assert.equal(approvalState.get(String(writeApproval.approval_id))?.state, "APPROVED", "Browser approval did not commit");
  await writing.submission.wait(context);
  assert.equal(callCount(), 3, (await records(writing.session)).slice(-4000));
  assert.deepEqual(fixtureEvents().filter((event) => event.name === "store_note"), [{ kind: "call", name: "store_note", topic: "immutable-note" }]);
  assert.equal(db.prepare("SELECT state FROM effects WHERE approval_id=?").get(String(writeApproval.approval_id))?.state, "SUCCEEDED");

  const processes = fixtureEvents().filter((event) => event.kind === "start");
  writeFileSync(artifact, fixture + "\n// synthetic file mutation");
  const changed = await call(server + "/connect", "POST");
  assert.equal(changed.status, 409);
  assert.equal((await changed.json()).code, "mcp_binary_sha256_mismatch");
  assert.equal(fixtureEvents().filter((event) => event.kind === "start").length, processes.length);
  assert.ok(processes.length >= 3 && processes.every((event) => !event.sentinel && !event.console && event.dedicated));
  assert.equal((await call(server, "DELETE")).status, 200);
  assert.deepEqual((await (await call(servers)).json()).servers, []);
  for (const name of ["aegis-gov.sqlite", "aegis-gov.sqlite-wal", "pi-durable.sqlite", "pi-durable.sqlite-wal"]) {
    const file = path.join(dataDir, name);
    if (existsSync(file)) assert.equal(readFileSync(file).includes(Buffer.from(manualKey)), false);
  }
  const result = { status: "PASS", artifactHash, toolState: ["QUARANTINED", "APPROVED", "QUARANTINED"],
    preApprovalCalls: 0, postDriftCalls: 0, writeTransportCalls: 1, writeEffect: "SUCCEEDED",
    startups: processes.length, hostEnvLeaks: 0, secretDbLeaks: 0, fixtureCredentialInjections: processes.length,
    modelRequests: (await fake.stats()).totalPhysicalRequests, binaryDriftStatus: changed.status,
    screenshots: [...settingsShots, ...formShots, ...quarantineShots, ...driftShots, ...writeShots] };
  if (out) writeFileSync(path.join(out, "mcp.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await edge?.close();
  await web?.close();
  await host?.close();
  await fake.stop();
  for (const [key, value] of restoreEnv) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
