import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import {
  grantModelDisclosure,
  grantSourceRead,
  recordConversationSource,
  workspaceModelSourceId,
} from "../../src/governance/policy.ts";
import { listToolMemoryDrafts } from "../../src/capabilities/memory/tool-save.ts";
import { startWebServer } from "../../src/web/server.ts";
import { launchReliableHeadlessBrowser, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";
import { captureConsole, watchConsole } from "../support/browser-evidence.ts";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ScriptedResponse = {
  firstText?: string;
  firstThinking?: string;
  onFirstChunkSent?: () => void;
  holdUntil?: () => Promise<void>;
  lateText?: string;
  lateThinking?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
};

async function startScriptedServer() {
  const queue: ScriptedResponse[] = [];
  const received: Array<{ index: number; body: string }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const index = received.length + 1;
      received.push({ index, body });
      const script = queue.shift() ?? { firstText: `DEFAULT_${index}` };
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "connection": "close" });
      if (script.firstThinking) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { reasoning_content: script.firstThinking }, finish_reason: null }] })}\n\n`);
      }
      if (script.firstText) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { content: script.firstText }, finish_reason: null }] })}\n\n`);
      }
      script.onFirstChunkSent?.();
      if (script.holdUntil) {
        await script.holdUntil();
      }
      if (res.destroyed) return;
      if (script.lateThinking) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { reasoning_content: script.lateThinking }, finish_reason: null }] })}\n\n`);
      }
      if (script.lateText) {
        res.write(`data: ${JSON.stringify({ id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1", choices: [{ index: 0, delta: { content: script.lateText }, finish_reason: null }] })}\n\n`);
      }
      if (script.toolCalls?.length) {
        for (let i = 0; i < script.toolCalls.length; i++) {
          const tc = script.toolCalls[i]!;
          res.write(`data: ${JSON.stringify({
            id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1",
            choices: [{ index: 0, delta: { tool_calls: [{ index: i, id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } }] }, finish_reason: null }],
          })}\n\n`);
        }
      }
      const finishReason = script.toolCalls?.length ? "tool_calls" : "stop";
      res.write(`data: ${JSON.stringify({
        id: `c${index}`, object: "chat.completion.chunk", created: index, model: "m1",
        choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    enqueue: (...items: ScriptedResponse[]) => queue.push(...items),
    clear: () => { queue.length = 0; },
    received,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const { evidenceDir } = parseTestArgs(process.argv.slice(2));
const root = mkdtempSync(path.join(tmpdir(), "aegis-v411-browser-"));
const dataDir = path.join(root, "data");
const wsDir = path.join(root, "ws");
mkdirSync(dataDir, { recursive: true });
mkdirSync(wsDir, { recursive: true });
const secretDoc = "BROWSER_DOC1_SECRET_CONTENT";
writeFileSync(path.join(wsDir, "doc1.md"), secretDoc, "utf8");

const srv = await startScriptedServer();
const vault = new HostCredentialVault();
vault.registerSlot({
  slotId: "cred-router", provider: "fake-local", allowedModelIds: ["m1"], allowedBaseUrls: [srv.baseUrl], priceVersion: "v1",
}, "fake-browser-secret-123456");

const host = await AegisHostRuntime.start({
  dataDir,
  egressPolicy: { stage: 3 },
  vault,
  workspaceReadRoot: wsDir,
  workspaceReadPaths: ["doc1.md"],
  modelSlots: [{
    slotName: "router", provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, credentialSlotId: "cred-router",
    contextWindow: 32000, maxTokens: 512, outboundAuthorized: true,
    priceSchedule: { provider: "fake-local", modelId: "m1", priceVersion: "v1", inputPerMTokMu: 1000, outputPerMTokMu: 2000, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 40 },
  }],
  smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "agent@example.test", tlsMode: "none" },
});

const token = "v411-browser-e2e-token-001";
const operatorSettings = openOperatorSettings(dataDir, {
  defaults: {
    routerModelId: "m1", workerModelId: "m1", routerMaxTokens: 512, workerMaxTokens: 512,
    gmailMailbox: null, githubWritesEnabled: false, trustProfile: "standard",
  },
  modelChoices: ["m1"],
  outputLimits: { router: 512, worker: 512 },
  gmailMailboxes: [],
  githubWritesAvailable: false,
  minimumBudgetMu: () => 1,
});
const web = await startWebServer({
  host,
  operatorSettings,
  uiMode: "stage2",
  port: 0,
  consoleToken: token,
  configuredWorkspaceReadPaths: ["doc1.md"],
});
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;

try {
  // 1. Seed conversation with workspace source & an earlier legitimate completed turn
  const conv = await host.createManagedConversation({ principalId: "owner", scopeId: "scope:default", slotName: "router" });
  const convId = String(conv.id);
  const digest = sha256Hex(secretDoc);
  const readGrant = grantSourceRead(host.govDb, {
    principalId: "owner", scopeId: "scope:default", sourceType: "workspace", resourceId: "workspace",
    operations: ["read"], constraints: { allowedRelPaths: ["doc1.md"], operatorWorkspaceRoot: wsDir }, now: Date.now(),
  });
  recordConversationSource(host.govDb, {
    runtimeEpoch: host.runtimeEpoch, conversationId: convId, principalId: "owner", sourceType: "workspace_read",
    sourceId: "workspace:doc1.md", versionRef: digest, title: "doc1.md", contentDigest: digest,
    metadata: { operatorWorkspaceRoot: wsDir }, now: Date.now(),
  });
  const discGrant = grantModelDisclosure(host.govDb, {
    principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
    sourceId: workspaceModelSourceId("workspace:doc1.md", digest, wsDir),
    provider: "fake-local", modelId: "m1", baseUrl: srv.baseUrl, slotName: "*", now: Date.now(),
  });

  srv.enqueue({ firstText: "PRIOR_LEGITIMATE_ANSWER_KEEP" });
  await host.submitChatCommand({
    principalId: "owner", runtimeEpoch: host.runtimeEpoch, conversationId: convId,
    chatKey: "prior-ok", content: "Prior question",
  });
  await conv.waitForIdle({ ...BACKGROUND_CONTEXT, abortSignal: AbortSignal.timeout(10_000) });
  assert.equal(srv.received.length, 1);

  // 2. Authenticate in real headless browser & open the conversation
  const login = await fetch(web.baseUrl + "/api/auth/login", {
    method: "POST", headers: { origin: web.baseUrl, "content-type": "application/json" }, body: JSON.stringify({ token }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const eq = cookie.indexOf("=");

  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  await watchConsole(cdp);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Network.setCookie", {
    url: web.baseUrl, name: cookie.slice(0, eq), value: cookie.slice(eq + 1), httpOnly: true, sameSite: "Strict",
  });
  await cdp.send("Page.navigate", { url: web.baseUrl });
  await cdp.waitFor("Boolean(document.body?.innerText?.includes('PRIOR_LEGITIMATE_ANSWER_KEEP'))", 15_000);

  // 3. Start an SSE listener independently to verify SSE frames NEVER leak post-revocation markers or internal records!
  const sseAbort = new AbortController();
  let sseCaptured = "";
  const ssePromise = (async () => {
    try {
      const resp = await fetch(`${web.baseUrl}/api/conversations/${convId}/events`, {
        headers: { cookie }, signal: sseAbort.signal,
      });
      const reader = resp.body!.getReader();
      const dec = new TextDecoder();
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        sseCaptured += dec.decode(chunk.value, { stream: true });
      }
    } catch {
      // aborted cleanly at end
    }
  })();

  // 4. Send a message from the real browser composer -> wait for first streaming chunk -> revoke workspace disclosure via REAL HTTP API!
  let firstChunkSent!: () => void;
  const waitFirst = new Promise<void>((r) => { firstChunkSent = r; });
  let releaseStream!: () => void;
  const holdStream = new Promise<void>((r) => { releaseStream = r; });

  srv.enqueue(
    {
      firstText: "BROWSER_VISIBLE_FIRST_CHUNK ",
      onFirstChunkSent: firstChunkSent,
      holdUntil: () => holdStream,
      lateText: "BROWSER_FORBIDDEN_LATE_TEXT",
      lateThinking: "BROWSER_FORBIDDEN_LATE_THINK",
      toolCalls: [{ id: "call_0", name: "memory_save", arguments: { title: "BROWSER_FORBIDDEN_DRAFT", body: "BROWSER_FORBIDDEN_ARG", tier: "L1" } }],
    },
    { firstText: "SHOULD_NEVER_SEND_ROUND_2" },
  );

  await cdp.evalJs(`(() => {
    const ta = document.querySelector('[data-chat-input]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, 'Analyze doc1 and save');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="send-chat"]').click();
  })()`);
  await waitFirst;
  await pause(80);

  // Revoke via real operator-settings workspace-disclosure endpoint AND immediately re-grant!
  const listResp = await fetch(`${web.baseUrl}/api/operator-settings/workspace-disclosure`, { headers: { cookie } });
  assert.equal(listResp.status, 200);
  const listData = await listResp.json() as { files: Array<{ relPath: string; confirmation: string; granted: boolean }> };
  const docItem = listData.files.find((f) => f.relPath === "doc1.md");
  assert.ok(docItem && docItem.granted, "doc1.md must initially be granted in workspace-disclosure API");

  const revokeResp = await fetch(`${web.baseUrl}/api/operator-settings/workspace-disclosure`, {
    method: "PUT",
    headers: { cookie, origin: web.baseUrl, "content-type": "application/json" },
    body: JSON.stringify({ relPath: "doc1.md", confirmation: docItem.confirmation, authorized: false }),
  });
  assert.equal(revokeResp.status, 200);

  // Re-grant immediately through the real API to test non-resurrection under live UI!
  const listAfterRevoke = await fetch(`${web.baseUrl}/api/operator-settings/workspace-disclosure`, { headers: { cookie } }).then((r) => r.json()) as {
    files: Array<{ relPath: string; confirmation: string; granted: boolean }>;
  };
  const docAfterRevoke = listAfterRevoke.files.find((f) => f.relPath === "doc1.md")!;
  assert.equal(docAfterRevoke.granted, false);
  const regrantResp = await fetch(`${web.baseUrl}/api/operator-settings/workspace-disclosure`, {
    method: "PUT",
    headers: { cookie, origin: web.baseUrl, "content-type": "application/json" },
    body: JSON.stringify({ relPath: "doc1.md", confirmation: docAfterRevoke.confirmation, authorized: true }),
  });
  assert.equal(regrantResp.status, 200);

  releaseStream();
  await conv.waitForIdle({ ...BACKGROUND_CONTEXT, abortSignal: AbortSignal.timeout(10_000) });

  // Wait for browser UI to render the distinct revocation-stopped notice (NO modal dialog!)
  await cdp.waitFor("Boolean(document.querySelector('[data-revocation-stopped]'))", 10_000);
  const domCheck = await cdp.evalJs(`(() => {
    const text = document.body.innerText;
    const notice = document.querySelector('[data-revocation-stopped]')?.textContent ?? "";
    const modals = document.querySelectorAll('[role="dialog"], dialog[open]').length;
    return {
      hasNotice: Boolean(notice),
      notice,
      hasGenericFailure: text.includes('模型生成失败'),
      hasPriorAnswer: text.includes('PRIOR_LEGITIMATE_ANSWER_KEEP'),
      hasForbiddenText: text.includes('BROWSER_FORBIDDEN_LATE_TEXT'),
      hasForbiddenThink: text.includes('BROWSER_FORBIDDEN_LATE_THINK'),
      hasForbiddenArg: text.includes('BROWSER_FORBIDDEN_ARG'),
      hasGrantId: text.includes(${JSON.stringify(discGrant.grant_id)}) || text.includes(${JSON.stringify(readGrant.grant_id)}),
      hasInternalEntity: text.includes('internal_request_authority'),
      modals,
    };
  })()`) as Record<string, unknown>;

  assert.equal(domCheck.hasNotice, true, "UI must render distinct authorization-revocation stop notice");
  assert.equal(domCheck.hasGenericFailure, false, "UI must NOT show generic model failure message for revocation stop");
  assert.equal(domCheck.hasPriorAnswer, true, "prior legitimate answer must remain visible");
  assert.equal(domCheck.hasForbiddenText, false, "late forbidden text must NOT appear in DOM");
  assert.equal(domCheck.hasForbiddenThink, false, "late forbidden thinking must NOT appear in DOM");
  assert.equal(domCheck.hasForbiddenArg, false, "late forbidden tool arg must NOT appear in DOM");
  assert.equal(domCheck.hasGrantId, false, "grant IDs must NOT appear in DOM");
  assert.equal(domCheck.hasInternalEntity, false, "internal entity types must NOT appear in DOM");
  assert.equal(domCheck.modals, 0, "revocation stop must NOT introduce any routine modal popup");
  assert.equal(srv.received.length, 2, "only prior legit request (1) + interrupted request (1); round 2 MUST be 0");
  assert.equal(listToolMemoryDrafts(host.govDb, { principalId: "owner", scopeId: "scope:default", runtimeEpoch: host.runtimeEpoch, now: Date.now() }).length, 0);

  if (evidenceDir) {
    await captureConsole(cdp, evidenceDir, "v411-revocation-stopped");
  }

  // 5. User explicitly sends a FRESH message from the browser composer after re-grant -> succeeds cleanly!
  srv.clear();
  srv.enqueue({ firstText: "BROWSER_FRESH_AFTER_REGRANT_OK" });
  await cdp.evalJs(`(() => {
    const ta = document.querySelector('[data-chat-input]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, 'Fresh user question after re-grant');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="send-chat"]').click();
  })()`);
  await cdp.waitFor("Boolean(document.body?.innerText?.includes('BROWSER_FRESH_AFTER_REGRANT_OK'))", 15_000);
  assert.equal(srv.received.length, 3);
  assert.equal(await cdp.evalJs("document.body.innerText.includes('PRIOR_LEGITIMATE_ANSWER_KEEP')"), true);
  assert.equal(await cdp.evalJs("Boolean(document.querySelector('[data-revocation-stopped]'))"), false, "fresh completed turn clears old stop banner");

  // 6. Stop SSE and verify zero leaks in SSE frames, snapshot, and audit-log?includeAll=1
  sseAbort.abort();
  await ssePromise;
  for (const [label, payload] of [
    ["SSE", sseCaptured],
    ["audit-includeAll", await fetch(`${web.baseUrl}/api/audit-log?includeAll=1`, { headers: { cookie } }).then((r) => r.text())],
    ["snapshot", await fetch(`${web.baseUrl}/api/conversations/${convId}/snapshot`, { headers: { cookie } }).then((r) => r.text())],
  ] as const) {
    assert.equal(payload.includes("BROWSER_FORBIDDEN_LATE_TEXT"), false, `${label} leaked late text`);
    assert.equal(payload.includes("BROWSER_FORBIDDEN_LATE_THINK"), false, `${label} leaked late thinking`);
    assert.equal(payload.includes("BROWSER_FORBIDDEN_ARG"), false, `${label} leaked late tool arg`);
    assert.equal(payload.includes("internal_request_authority"), false, `${label} leaked internal_request_authority`);
    assert.equal(payload.includes("internal_tool_round_authority"), false, `${label} leaked internal_tool_round_authority`);
    assert.equal(payload.includes("internal_task_first_request"), false, `${label} leaked internal_task_first_request`);
    assert.equal(payload.includes("internal_run_first_request"), false, `${label} leaked internal_run_first_request`);
    if (label === "audit-includeAll") {
      const parsed = JSON.parse(payload) as { items: Array<{ entityType?: string; eventType?: string; category?: string }> };
      for (const item of parsed.items) {
        assert.equal(String(item.entityType ?? "").startsWith("internal_"), false, `${label} leaked internal entityType`);
        assert.equal(String(item.eventType ?? "").startsWith("internal_"), false, `${label} leaked internal eventType`);
        if (item.category !== "permission") {
          const rawItem = JSON.stringify(item);
          assert.equal(rawItem.includes(discGrant.grant_id), false, `${label} non-permission item leaked disclosure grant_id`);
          assert.equal(rawItem.includes(readGrant.grant_id), false, `${label} non-permission item leaked read grant_id`);
        }
      }
    } else {
      assert.equal(payload.includes(discGrant.grant_id), false, `${label} leaked disclosure grant_id`);
      assert.equal(payload.includes(readGrant.grant_id), false, `${label} leaked read grant_id`);
    }
    assert.equal(payload.includes(secretDoc), false, `${label} leaked secret document content`);
  }

  console.log(JSON.stringify({
    suite: "browser-in-flight-revocation",
    status: "PASS",
    physicalRequests: srv.received.length,
    drafts: 0,
    revocationNoticeDistinct: true,
    modals: 0,
    freshTurnAfterRegrant: true,
    sseAndAuditClean: true,
  }));
} finally {
  await browser?.close();
  await web.close();
  await host.close();
  await srv.close();
  await rmDirWithRetry(root);
}
