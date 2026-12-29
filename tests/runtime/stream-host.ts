import { parseTestArgs } from "../support/cli-helpers.ts";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { upsertMemoryNote, deleteMemoryNoteWithTombstone } from "../../src/capabilities/memory/store.ts";
import { ensureScope, registerConversationScope } from "../../src/governance/approvals.ts";
import { ensureBudgetAccount } from "../../src/governance/budget.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { grantSourceRead, revokeSourceReadGrant } from "../../src/governance/policy.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { ConversationProjectionHub } from "../../src/web/projection.ts";
import { startWebServer } from "../../src/web/server.ts";
import { startFakeModelServer, startFakeSmtpServer } from "../fakes/client.ts";

import { setTimeout as sleep } from "node:timers/promises";
import { streamIdleGuard } from "../../src/runtime/pi-sdk/stream-idle.ts";

// Initialization owns the observer until a live projection takes it over.
for (const cut of ["first", "second", "unstable", "closed", "ended", "buffered", "epoch", "revoked", "attach", "ok"]) {
  const id = { principalId:"fixture", runtimeEpoch:"e", conversationId:"1" };
  let attached = 0, detached = 0, reads = 0, revision = 0;
  const hub = new ConversationProjectionHub<{ value:number }>({
    getRevocationWatermark: () => String(revision),
    async attachPiObserver({onUpdate,onEnd}) {
      attached++;
      if (cut === "attach") hub.closeAll();
      if (cut === "ended") onEnd("fixture");
      if (cut === "buffered") onUpdate("pi_view");
      return { detach() { detached++; } };
    },
    async buildSnapshot() {
      assert.equal(attached, 1, "attach before first read");
      reads++;
      if (cut === "epoch") hub.invalidateEpoch("e");
      if (cut === "revoked") hub.invalidateConversation(id);
      if (cut === "closed") hub.closeAll();
      if (cut === "unstable" || (cut === "second" && reads === 1)) revision++;
      if (cut === "first" || (["second","buffered"].includes(cut) && reads === 2)) throw Error("snapshot_cut");
      return { value: reads };
    },
  });
  const pair = Promise.all([hub.getSnapshotAndCursor(id),hub.getSnapshotAndCursor(id)]);
  if (["first","second","buffered"].includes(cut)) {
    await assert.rejects(pair,/snapshot_cut/);
  } else if (cut === "ok") {
    const [a,b] = await pair;
    assert(a && b && a.streamInstanceId === b.streamInstanceId);
    assert.equal(detached,0);
  } else {
    assert.deepEqual(await pair,[null,null],cut);
  }
  assert.equal(attached,1);
  assert.equal(detached,cut === "ok" ? 0 : 1,cut);
  hub.closeAll();
  assert.equal(detached,1,cut);
}

{
  const id = { principalId:"fixture", runtimeEpoch:"e", conversationId:"1" };
  let reads = 0, detached = 0, fail = false;
  let trigger!: () => void;
  const hub = new ConversationProjectionHub({
    async attachPiObserver({onUpdate}) {
      trigger = () => onUpdate("pi_task_graph");
      return { detach() { detached++; } };
    },
    async buildSnapshot() {
      if (fail) throw Error("refresh_cut");
      return {value: ++reads};
    },
  });
  const snap = await hub.getSnapshotAndCursor(id);
  assert(snap);
  const baseline = reads;
  await hub.notifyAllActive();
  assert.equal(reads,baseline);
  assert.equal(detached,1);
  const old = await hub.openSubscription({...id,tokenDigest:"a",cursorRaw:snap.cursor});
  assert(!old.ok);
  const open = (tokenDigest:string) => hub.openSubscription({...id,tokenDigest});
  const a = await open("a"), b = await open("b");
  assert(a.ok && b.ok);
  const active = reads;
  await hub.notifyAllActive();
  assert.equal(reads,active+1);
  a.unsubscribe();
  fail = true;
  trigger();
  await sleep(0);
  assert.equal(detached,2);
  assert(b.subscriber.closed);
  assert.deepEqual(b.subscriber.queue.map(frame => frame.event),["resync"]);
  fail = false;
  assert(await hub.getSnapshotAndCursor(id));
  fail = true;
  await assert.rejects(hub.getSnapshotAndCursor(id),/refresh_cut/);
  assert.equal(detached,3);
  hub.closeAll();
  assert.equal(await hub.getSnapshotAndCursor(id),null);
}

{
  let revoked = false;
  const hub = new ConversationProjectionHub({
    getRevocationWatermark: ({conversationId}) => String(revoked && conversationId === "2"),
    async buildSnapshot({conversationId}) {
      if (revoked && conversationId === "1") throw Error("first_failed");
      return {conversationId};
    },
  });
  const open = (conversationId: string) => hub.openSubscription({
    principalId: "fixture", runtimeEpoch: "e", conversationId, tokenDigest: "a",
  });
  const a = await open("1"), b = await open("2");
  assert(a.ok && b.ok);
  revoked = true;
  await assert.rejects(hub.notifyAllActive(), AggregateError);
  for (const { subscriber } of [a,b]) {
    assert(subscriber.closed);
    assert.deepEqual(subscriber.queue.map(frame => frame.event), ["resync"]);
  }
  hub.closeAll();
}

{
  let trigger!: () => void;
  let builds = 0;
  let detached = false;
  const hub = new ConversationProjectionHub({
    async buildSnapshot() { return { value: ++builds }; },
    async attachPiObserver({ onUpdate }) {
      trigger = () => onUpdate("pi_view", { streaming: true });
      return { detach() { detached = true; } };
    },
  });
  await hub.getSnapshotAndCursor({ principalId: "fixture", runtimeEpoch: "e", conversationId: "1" });
  const baseline = builds;
  trigger();
  trigger();
  await sleep(80);
  assert.equal(builds, baseline + 1);
  trigger();
  hub.closeAll();
  await sleep(80);
  assert.ok(detached);
  assert.equal(builds, baseline + 1, "no delayed access after host shutdown");
}

{
  const idle = streamIdleGuard(undefined, 10);
  await sleep(40);
  assert.equal(idle.signal.aborted, true);
  assert.equal(idle.timedOut(), true);
  idle.close();
  const parent = new AbortController();
  const manual = streamIdleGuard(parent.signal, 10);
  parent.abort();
  manual.close();
  await sleep(40);
  assert.equal(manual.signal.aborted, true);
  assert.equal(manual.timedOut(), false);
}

interface SuiteResult {
  id: string;
  status: "PASS" | "FAIL";
  summary: string;
  evidence: Record<string, unknown>;
}


async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs = 15_000,
  intervalMs = 50,
  label = "condition",
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`);
}

function buildVault(modelBaseUrl: string): HostCredentialVault {
  const vault = new HostCredentialVault();
  vault.registerSlot(
    {
      slotId: "model:router",
      provider: "fake-local",
      allowedBaseUrls: [modelBaseUrl],
      allowedModelIds: ["fake-ux-model"],
      priceVersion: "ux-test-v1",
    },
    "SYNTHETIC_UX_MODEL_SECRET_001",
    {},
  );
  return vault;
}

async function loginSession(baseUrl: string, token: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ token }),
  });
  assert.equal(res.status, 200, "login must succeed");
  const cookie = res.headers.get("set-cookie");
  assert.ok(cookie, "login must return set-cookie");
  return cookie.split(";")[0]!;
}

async function apiJson<T = Record<string, unknown>>(
  baseUrl: string,
  cookie: string,
  method: string,
  urlPath: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      Cookie: cookie,
      Origin: baseUrl,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // keep raw text
  }
  return { status: res.status, data: data as T };
}

function createHostConfig(params: {
  dataDir: string;
  modelBaseUrl: string;
  smtpPort: number;
  now?: () => number;
  pauseOutboxDelivery?: boolean;
  onAfterDecisionSignalBeforeAck?: AegisHostConfig["onAfterDecisionSignalBeforeAck"];
}): AegisHostConfig {
  return {
    dataDir: params.dataDir,

    vault: buildVault(params.modelBaseUrl),
    routinesEnabled: true,
    routinePollIntervalMs: 60_000, // manual pollOnce() in tests for deterministic clock control
    skillsEnabled: true,
    defaultScopeId: "scope:default",
    defaultMemoryDomain: "default",
    modelSlots: [
      {
        slotName: "router",
        provider: "fake-local",
        modelId: "fake-ux-model",
        baseUrl: params.modelBaseUrl,
        credentialSlotId: "model:router",
        outboundAuthorized: true,
        contextWindow: 128_000,
        maxTokens: 1024,
        priceSchedule: {
          priceVersion: "ux-test-v1",
          inputPerMTokMu: 300_000,
          outputPerMTokMu: 1_200_000,
          cacheReadPerMTokMu: 0,
          cacheWritePerMTokMu: 0,
          syntheticFixedUpperMu: 5_000,
        },
      },
    ],
    smtpConfig: {
      host: "127.0.0.1",
      port: params.smtpPort,
      fromAddress: "agent@example.test",
      tlsMode: "none",
    },
    ...(params.now ? { now: params.now } : {}),
    ...(params.pauseOutboxDelivery ? { pauseOutboxDelivery: true } : {}),
    ...(params.onAfterDecisionSignalBeforeAck
      ? { onAfterDecisionSignalBeforeAck: params.onAfterDecisionSignalBeforeAck }
      : {}),
  };
}

async function runSuite(workDir: string): Promise<SuiteResult[]> {
  const results: SuiteResult[] = [];
  const fakeModel = await startFakeModelServer(path.join(workDir, "fake-model"));
  const fakeSmtp = await startFakeSmtpServer(path.join(workDir, "fake-smtp"));

  try {
    // =========================================================================
    // 1. §3.2 Business Decision Cards: dual-tab race, targeted chat, expiry,
    //    and both cross-DB crash breakpoints (BP1 & BP2)
    // =========================================================================
    {
      const dir = path.join(workDir, "s32-decisions");
      mkdirSync(dir, { recursive: true });
      let fakeNow = Date.now();
      const nowFn = () => fakeNow;

      const host1 = await AegisHostRuntime.start(
        createHostConfig({
          dataDir: dir,
          modelBaseUrl: fakeModel.baseUrl,
          smtpPort: fakeSmtp.smtpPort,
          now: nowFn,
        }),
      );
      ensureBudgetAccount(host1.govDb, { accountId: "acct:day:2026-11-28", kind: "DAY", limitMu: 50_000_000 });
      const web1 = await startWebServer({
        host: host1,
        port: 0,
        now: nowFn,
        consoleTokens: {
          owner: "owner-tok-ux",
          guest: "guest-tok-ux",
        },
      });
      const ownerCookie = await loginSession(web1.baseUrl, "owner-tok-ux");
      const guestCookie = await loginSession(web1.baseUrl, "guest-tok-ux");

      // Create conversation & trigger ask_user_decision
      const convRes = await apiJson<{ conversationId: string }>(web1.baseUrl, ownerCookie, "POST", "/api/conversations", {});
      assert.equal(convRes.status, 200);
      const convId = convRes.data.conversationId;

      await fakeModel.queue({
        clear: true,
        scripts: [
          {
            kind: "tool_call",
            toolCall: {
              id: "call_dec_race",
              name: "ask_user_decision",
              arguments: {
                question: "Which report format do you want?",
                options: [
                  { id: "brief", label: "Executive Brief" },
                  { id: "detailed", label: "Detailed Table" },
                ],
                waitKey: "fmt-1",
              },
            },
          },
          { kind: "text", text: "Generated report in chosen format." },
        ],
      });

      const chat1 = await apiJson(web1.baseUrl, ownerCookie, "POST", `/api/conversations/${convId}/chat`, {
        content: "Prepare weekly report",
        chatKey: "s32-chat-1",
        runtimeEpoch: host1.runtimeEpoch,
      });
      assert.equal(chat1.status, 200);

      // Wait for pending business decision card
      const pendingDec = await waitFor(async () => {
        const list = await apiJson<{ decisions: Array<{ decisionId: string; version: number; state: string }> }>(
          web1.baseUrl,
          ownerCookie,
          "GET",
          `/api/decisions?conversationId=${convId}&onlyPending=1`,
        );
        return list.data.decisions[0];
      }, 10_000, 50, "pending decision card");

      // Guest cannot see or answer owner's decision
      const guestList = await apiJson<{ decisions: unknown[] }>(web1.baseUrl, guestCookie, "GET", "/api/decisions");
      assert.equal(guestList.data.decisions.length, 0, "guest must not see owner's decisions");
      const guestAns = await apiJson(web1.baseUrl, guestCookie, "POST", `/api/decisions/${pendingDec.decisionId}/answer`, {
        expectedVersion: pendingDec.version,
        selectedOption: "brief",
      });
      assert.equal(guestAns.status, 403, "guest answer must be rejected 403");

      // Dual-tab concurrent answer race: only ONE succeeds, second gets 409
      const [tabA, tabB] = await Promise.all([
        apiJson(web1.baseUrl, ownerCookie, "POST", `/api/decisions/${pendingDec.decisionId}/answer`, {
          expectedVersion: pendingDec.version,
          selectedOption: "brief",
          answerSource: "card",
          idempotencyKey: "tab-a-key",
        }),
        apiJson(web1.baseUrl, ownerCookie, "POST", `/api/decisions/${pendingDec.decisionId}/answer`, {
          expectedVersion: pendingDec.version,
          selectedOption: "detailed",
          answerSource: "inbox",
          idempotencyKey: "tab-b-key",
        }),
      ]);
      const statuses = [tabA.status, tabB.status].sort();
      assert.deepEqual(statuses, [200, 409], "Exactly one concurrent tab answer must win (200) and the other fail (409)");

      // Wait for Pi to resume and consume exactly once
      const resumedDec = await waitFor(async () => {
        const list = await apiJson<{
          decisions: Array<{ decisionId: string; deliveryStatus: string; consumedCount: number }>;
        }>(web1.baseUrl, ownerCookie, "GET", `/api/decisions?conversationId=${convId}`);
        const d = list.data.decisions.find((x) => x.decisionId === pendingDec.decisionId);
        return d && d.deliveryStatus === "RESUMED" ? d : null;
      }, 10_000, 50, "decision resumed");
      assert.equal(resumedDec.consumedCount, 1, "Pi must resume and consume decision exactly once");

      // Breakpoint 1: pause outbox, answer decision, close & reopen -> outbox delivers & resumes once
      host1.setOutboxDeliveryPaused(true);
      await fakeModel.queue({
        clear: true,
        scripts: [
          {
            kind: "tool_call",
            toolCall: {
              id: "call_dec_bp1",
              name: "ask_user_decision",
              arguments: { question: "Confirm BP1 target?", allowFreeText: true, waitKey: "bp1-key" },
            },
          },
          { kind: "text", text: "BP1 completed after reopen." },
        ],
      });
      await apiJson(web1.baseUrl, ownerCookie, "POST", `/api/conversations/${convId}/chat`, {
        content: "Run BP1 task",
        chatKey: "s32-chat-bp1",
        runtimeEpoch: host1.runtimeEpoch,
      });
      const bp1Dec = await waitFor(async () => {
        const list = await apiJson<{ decisions: Array<{ decisionId: string; version: number; state: string }> }>(
          web1.baseUrl,
          ownerCookie,
          "GET",
          `/api/decisions?conversationId=${convId}&onlyPending=1`,
        );
        return list.data.decisions[0];
      }, 10_000, 50, "bp1 pending decision");

      // Targeted chat answer while outbox is paused -> state ANSWERED, deliveryStatus RECORDED
      const bp1Ans = await apiJson<{ decision: { deliveryStatus: string } }>(
        web1.baseUrl,
        ownerCookie,
        "POST",
        `/api/conversations/${convId}/chat`,
        {
          targetDecisionId: bp1Dec.decisionId,
          expectedVersion: bp1Dec.version,
          content: "Proceed with BP1",
          chatKey: "s32-bp1-answer",
          runtimeEpoch: host1.runtimeEpoch,
        },
      );
      assert.equal(bp1Ans.status, 200);
      assert.equal(bp1Ans.data.decision.deliveryStatus, "RECORDED");

      await web1.close();
      await host1.close();

      // A failed first drain must stop scheduling and release the paired databases for retry.
      const failedHosts: AegisHostRuntime[] = [];
      await assert.rejects(AegisHostRuntime.start({
        ...createHostConfig({ dataDir: dir, modelBaseUrl: fakeModel.baseUrl, smtpPort: fakeSmtp.smtpPort, now: nowFn }),
        beforeResume(host) {
          failedHosts.push(host);
          host.deliverPendingOutbox = async () => {
            assert.equal(host.isAcceptingCommands, true);
            throw new Error("FIRST_DRAIN_FAILED");
          };
        },
      }), /FIRST_DRAIN_FAILED/);
      assert.equal(failedHosts[0]?.health, "STOPPED");
      assert.equal(failedHosts[0]?.isAcceptingCommands, false);

      // Reopen host2 (unpaused): must automatically deliver PENDING decision outbox and resume once!
      const host2 = await AegisHostRuntime.start(
        createHostConfig({
          dataDir: dir,
          modelBaseUrl: fakeModel.baseUrl,
          smtpPort: fakeSmtp.smtpPort,
          now: nowFn,
        }),
      );
      const bp1Consumed = await waitFor(async () => {
        const row = host2.govDb
          .prepare("SELECT consumed_count FROM business_decisions WHERE decision_id = ?")
          .get(bp1Dec.decisionId) as { consumed_count: number } | undefined;
        return row && row.consumed_count >= 1 ? row.consumed_count : null;
      }, 10_000, 50, "bp1 resumed after reopen");
      assert.equal(bp1Consumed, 1, "BP1 decision must be consumed exactly once after reopen");

      // Breakpoint 2: Pi accepts signal, crash BEFORE outbox ACK -> reopen reconciles to ACKED with consumed_count = 1
      let bp2Signals = 0;
      let releaseAck!: () => void;
      const beforeAck = new Promise<void>((resolve) => { releaseAck = resolve; });
      const web2 = await startWebServer({
        host: host2,
        port: 0,
        now: nowFn,
        consoleTokens: { owner: "owner-tok-ux" },
      });
      const ownerCookie2 = await loginSession(web2.baseUrl, "owner-tok-ux");

      // Reconfigure seam on host2 config directly for Breakpoint 2
      host2.config.onAfterDecisionSignalBeforeAck = async () => {
        bp2Signals++;
        await beforeAck;
        throw new Error("SIMULATED_CRASH_BEFORE_DECISION_OUTBOX_ACK");
      };
      await fakeModel.queue({
        clear: true,
        scripts: [
          {
            kind: "tool_call",
            toolCall: {
              id: "call_dec_bp2",
              name: "ask_user_decision",
              arguments: { question: "Confirm BP2?", allowFreeText: true, waitKey: "bp2-key" },
            },
          },
          { kind: "text", text: "BP2 done." },
        ],
      });
      await apiJson(web2.baseUrl, ownerCookie2, "POST", `/api/conversations/${convId}/chat`, {
        content: "Run BP2 task",
        chatKey: "s32-chat-bp2",
        runtimeEpoch: host2.runtimeEpoch,
      });
      const bp2Dec = await waitFor(async () => {
        const list = await apiJson<{ decisions: Array<{ decisionId: string; version: number }> }>(
          web2.baseUrl,
          ownerCookie2,
          "GET",
          `/api/decisions?conversationId=${convId}&onlyPending=1`,
        );
        return list.data.decisions[0];
      }, 10_000, 50, "bp2 pending decision");

      await apiJson(web2.baseUrl, ownerCookie2, "POST", `/api/decisions/${bp2Dec.decisionId}/answer`, {
        expectedVersion: bp2Dec.version,
        answerText: "Proceed BP2",
      });

      await waitFor(async () => {
        const row = host2.govDb
          .prepare("SELECT consumed_count FROM business_decisions WHERE decision_id = ?")
          .get(bp2Dec.decisionId) as { consumed_count: number } | undefined;
        return bp2Signals > 0 && row && row.consumed_count >= 1 ? true : null;
      }, 10_000, 50, "bp2 seam triggered and consumed");

      await web2.close();
      const concurrent = host2.deliverPendingOutbox();
      const closing = host2.close();
      try {
        assert.deepEqual(await concurrent, []);
        assert.equal(host2.close(), closing);
        assert.equal(host2.isAcceptingCommands, false);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(bp2Signals, 1);
        assert.equal(host2.govDb.prepare("SELECT consumed_count FROM business_decisions WHERE decision_id = ?")
          .get(bp2Dec.decisionId)?.consumed_count, 1);
      } finally {
        releaseAck();
        await closing;
      }

      // Reopen host3 without crash seam: outbox reconciles cleanly and consumed_count stays 1
      const host3 = await AegisHostRuntime.start(
        createHostConfig({
          dataDir: dir,
          modelBaseUrl: fakeModel.baseUrl,
          smtpPort: fakeSmtp.smtpPort,
          now: nowFn,
        }),
      );
      const bp2Final = host3.govDb
        .prepare(
          `SELECT d.consumed_count, o.state AS outbox_state
             FROM business_decisions d
             JOIN decision_signal_outbox o ON o.decision_id = d.decision_id
            WHERE d.decision_id = ?`,
        )
        .get(bp2Dec.decisionId) as { consumed_count: number; outbox_state: string };
      assert.equal(bp2Final.consumed_count, 1);
      assert.equal(bp2Final.outbox_state, "ACKED");
      const smtpAfterDecisions = await fakeSmtp.stats();
      assert.equal(smtpAfterDecisions.totalReceived, 0, "Business decisions must never trigger external SMTP");
      await host3.close();

      results.push({
        id: "UX-3.2-DECISIONS-AND-RECOVERY",
        status: "PASS",
        summary: "Verified dual-tab race (200 vs 409), guest isolation (403), targeted chat answer, BP1 & BP2 cross-DB crash recovery with consumed_count=1 and smtp=0.",
        evidence: {
          dualTabStatuses: statuses,
          resumedConsumedCount: resumedDec.consumedCount,
          bp1ConsumedCount: bp1Consumed,
          bp2Final,
          fakeSmtpTotalReceived: smtpAfterDecisions.totalReceived,
        },
      });
    }

    // =========================================================================
    // 2. §3.3 Routine Drafts + 2 Independent Concurrent Triggers + Out-of-Order Answer
    //    + §3.4 To-Dos + §3.5 Run Summaries & Audit Log + §3.6 Persona & MEMORY.md
    // =========================================================================
    {
      const dir = path.join(workDir, "s33-to-s36-mainline");
      mkdirSync(dir, { recursive: true });
      let fakeNow = Date.UTC(2026, 10, 28, 1, 0, 0); // 2026-11-28 09:00 Asia/Hong_Kong
      const nowFn = () => fakeNow;

      const host = await AegisHostRuntime.start(
        createHostConfig({
          dataDir: dir,
          modelBaseUrl: fakeModel.baseUrl,
          smtpPort: fakeSmtp.smtpPort,
          now: nowFn,
        }),
      );
      const web = await startWebServer({
        host,
        port: 0,
        now: nowFn,
        consoleTokens: {
          owner: "owner-main",
          "other-user": "other-main",
        },
      });
      const ownerCookie = await loginSession(web.baseUrl, "owner-main");
      const otherCookie = await loginSession(web.baseUrl, "other-main");

      // --- §3.3 Routine draft: create -> edit twice -> confirm once -> stale & double-click idempotent ---
      const chatConv = await apiJson<{ conversationId: string }>(web.baseUrl, ownerCookie, "POST", "/api/conversations", {});
      const mainConvId = chatConv.data.conversationId;

      const d1 = await apiJson<{ draft: { draftId: string; version: number; previewHash: string } }>(
        web.baseUrl,
        ownerCookie,
        "POST",
        "/api/routine-drafts",
        {
          conversationId: mainConvId,
          text: "每天 09:05 生成研发简报",
          timezone: "Asia/Hong_Kong",
        },
      );
      assert.equal(d1.status, 200);
      assert.equal(d1.data.draft.version, 1);

      const d2 = await apiJson<{ draft: { draftId: string; version: number; previewHash: string } }>(
        web.baseUrl,
        ownerCookie,
        "POST",
        "/api/routine-drafts",
        {
          draftId: d1.data.draft.draftId,
          expectedVersion: 1,
          conversationId: mainConvId,
          name: "研发每日简报 v2",
          prompt: "整理昨日合成进度并询问重点",
          scheduleSpec: { kind: "daily", hour: 9, minute: 10 },
          timezone: "Asia/Hong_Kong",
        },
      );
      assert.equal(d2.status, 200);
      assert.equal(d2.data.draft.version, 2);

      const d3 = await apiJson<{ draft: { draftId: string; version: number; previewHash: string } }>(
        web.baseUrl,
        ownerCookie,
        "POST",
        "/api/routine-drafts",
        {
          draftId: d1.data.draft.draftId,
          expectedVersion: 2,
          conversationId: mainConvId,
          name: "研发每日简报最终版",
          prompt: "整理昨日合成进度并询问重点",
          scheduleSpec: { kind: "daily", hour: 9, minute: 15 },
          timezone: "Asia/Hong_Kong",
        },
      );
      assert.equal(d3.status, 200);
      assert.equal(d3.data.draft.version, 3);

      // Stale v1 confirm must fail 409
      const staleConfirm = await apiJson(
        web.baseUrl,
        ownerCookie,
        "POST",
        `/api/routine-drafts/${d1.data.draft.draftId}/confirm`,
        { expectedVersion: 1 },
      );
      assert.equal(staleConfirm.status, 409);

      // Confirm v3 + double-click retry -> only ONE routine created!
      const [c1, c2] = await Promise.all([
        apiJson<{ routineId: string; idempotentReplay: boolean }>(
          web.baseUrl,
          ownerCookie,
          "POST",
          `/api/routine-drafts/${d1.data.draft.draftId}/confirm`,
          { expectedVersion: 3, expectedPreviewHash: d3.data.draft.previewHash, confirmIdempotencyKey: "cfm-1" },
        ),
        apiJson<{ routineId: string; idempotentReplay: boolean }>(
          web.baseUrl,
          ownerCookie,
          "POST",
          `/api/routine-drafts/${d1.data.draft.draftId}/confirm`,
          { expectedVersion: 3, expectedPreviewHash: d3.data.draft.previewHash, confirmIdempotencyKey: "cfm-1" },
        ),
      ]);
      assert.equal(c1.status, 200);
      assert.equal(c2.status, 200);
      assert.equal(c1.data.routineId, c2.data.routineId, "Double-click confirm must yield exactly one routine");
      const routineId = c1.data.routineId;
      const routineCount = (host.govDb.prepare("SELECT count(*) AS n FROM routines").get() as { n: number }).n;
      assert.equal(routineCount, 1);

      // Trigger TWO independent periods with controllable clock; both park on ask_user_decision!
      await fakeModel.queue({
        clear: true,
        scripts: [
          {
            kind: "tool_call",
            toolCall: {
              id: "rt_p1_dec",
              name: "ask_user_decision",
              arguments: { question: "Period 1 focus?", options: [{ id: "p1-a", label: "P1-A" }], waitKey: "p1" },
            },
          },
          {
            kind: "tool_call",
            toolCall: {
              id: "rt_p2_dec",
              name: "ask_user_decision",
              arguments: { question: "Period 2 focus?", options: [{ id: "p2-a", label: "P2-A" }], waitKey: "p2" },
            },
          },
          { kind: "text", text: "Period 2 brief ready" },
          { kind: "text", text: "Period 1 brief ready (finished late)" },
        ],
      });

      // Fire period 1 (2026-11-28 09:15 HKT)
      fakeNow = Date.UTC(2026, 10, 28, 1, 15, 1);
      const poll1 = await host.routinePoller!.pollOnce();
      assert.equal(poll1.admittedCount, 1);
      const decP1 = await waitFor(async () => {
        const r = await apiJson<{ decisions: Array<{ decisionId: string; version: number; conversationId: string; triggerId: string }> }>(
          web.baseUrl,
          ownerCookie,
          "GET",
          "/api/decisions?onlyPending=1",
        );
        return r.data.decisions.find((d) => d.triggerId !== null);
      }, 10_000, 50, "period 1 pending decision");

      // Fire period 2 (2026-11-29 09:15 HKT) while period 1 is STILL waiting!
      fakeNow = Date.UTC(2026, 10, 29, 1, 15, 1);
      const poll2 = await host.routinePoller!.pollOnce();
      assert.equal(poll2.admittedCount, 1);
      const decBoth = await waitFor(async () => {
        const r = await apiJson<{ decisions: Array<{ decisionId: string; version: number; conversationId: string; triggerId: string }> }>(
          web.baseUrl,
          ownerCookie,
          "GET",
          "/api/decisions?onlyPending=1",
        );
        return r.data.decisions.length === 2 ? r.data.decisions : null;
      }, 10_000, 50, "both period decisions coexisting");

      const decP2 = decBoth.find((d) => d.decisionId !== decP1.decisionId)!;
      assert.notEqual(decP1.conversationId, decP2.conversationId, "Two triggers must have independent conversations");

      // Answer Period 2 FIRST, then Period 1 SECOND
      const ansP2 = await apiJson(web.baseUrl, ownerCookie, "POST", `/api/decisions/${decP2.decisionId}/answer`, {
        expectedVersion: decP2.version,
        selectedOption: "p2-a",
        answerSource: "inbox",
      });
      assert.equal(ansP2.status, 200);
      await waitFor(async () => {
        const r = host.govDb
          .prepare("SELECT state FROM routine_triggers WHERE trigger_id = ?")
          .get(decP2.triggerId) as { state: string } | undefined;
        return r?.state === "SUCCEEDED" ? true : null;
      }, 10_000, 50, "period 2 completed first");

      const ansP1 = await apiJson(web.baseUrl, ownerCookie, "POST", `/api/decisions/${decP1.decisionId}/answer`, {
        expectedVersion: decP1.version,
        selectedOption: "p1-a",
        answerSource: "card",
      });
      assert.equal(ansP1.status, 200);
      await waitFor(async () => {
        const r = host.govDb
          .prepare("SELECT state FROM routine_triggers WHERE trigger_id = ?")
          .get(decP1.triggerId) as { state: string } | undefined;
        return r?.state === "SUCCEEDED" ? true : null;
      }, 10_000, 50, "period 1 completed second");

      // Verify both triggers independently retain their own result_summary and conversation attribution
      const t1Row = host.govDb
        .prepare("SELECT conversation_id, result_summary, state FROM routine_triggers WHERE trigger_id = ?")
        .get(decP1.triggerId) as { conversation_id: string; result_summary: string; state: string };
      const t2Row = host.govDb
        .prepare("SELECT conversation_id, result_summary, state FROM routine_triggers WHERE trigger_id = ?")
        .get(decP2.triggerId) as { conversation_id: string; result_summary: string; state: string };
      assert.equal(t1Row.state, "SUCCEEDED");
      assert.equal(t2Row.state, "SUCCEEDED");
      assert.ok(t1Row.result_summary.includes(`#${decP1.conversationId}`), "Trigger 1 result must stay attributed to Trigger 1");
      assert.ok(t2Row.result_summary.includes(`#${decP2.conversationId}`), "Trigger 2 result must stay attributed to Trigger 2");

      // --- §3.4 Personal To-Dos ---
      const todoCreate = await apiJson<{ todo: { todoId: string; version: number; status: string } }>(
        web.baseUrl,
        ownerCookie,
        "POST",
        "/api/todos",
        {
          title: "整理 Q4 复盘材料",
          notes: "包含合成指标",
          dueAt: fakeNow + 86_400_000,
          sourceConversationId: mainConvId,
          sourceLabel: `对话 #${mainConvId}`,
        },
      );
      assert.equal(todoCreate.status, 200);
      const todoId = todoCreate.data.todo.todoId;

      const todoEdit = await apiJson<{ todo: { version: number; title: string } }>(
        web.baseUrl,
        ownerCookie,
        "PATCH",
        `/api/todos/${todoId}`,
        { expectedVersion: 1, title: "整理 Q4 复盘材料（已更新）" },
      );
      assert.equal(todoEdit.status, 200);
      assert.equal(todoEdit.data.todo.version, 2);

      // Complete + idempotent retry + reopen
      const todoDone1 = await apiJson<{ idempotentReplay: boolean; todo: { status: string; version: number } }>(
        web.baseUrl,
        ownerCookie,
        "POST",
        `/api/todos/${todoId}/status`,
        { status: "DONE", expectedVersion: 2 },
      );
      assert.equal(todoDone1.status, 200);
      assert.equal(todoDone1.data.idempotentReplay, false);

      const todoDone2 = await apiJson<{ idempotentReplay: boolean; todo: { status: string } }>(
        web.baseUrl,
        ownerCookie,
        "POST",
        `/api/todos/${todoId}/status`,
        { status: "DONE" },
      );
      assert.equal(todoDone2.status, 200);
      assert.equal(todoDone2.data.idempotentReplay, true);

      const todoReopen = await apiJson<{ todo: { status: string } }>(
        web.baseUrl,
        ownerCookie,
        "POST",
        `/api/todos/${todoId}/status`,
        { status: "OPEN" },
      );
      assert.equal(todoReopen.status, 200);
      assert.equal(todoReopen.data.todo.status, "OPEN");

      // Draft a routine from the to-do: source to-do stays independent!
      const todoDraft = await apiJson<{ draft: { sourceTodoId: string; sourceKind: string } }>(
        web.baseUrl,
        ownerCookie,
        "POST",
        "/api/routine-drafts",
        {
          conversationId: mainConvId,
          text: "每周五 17:00 整理 Q4 复盘材料",
          sourceKind: "todo",
          sourceTodoId: todoId,
        },
      );
      assert.equal(todoDraft.status, 200);
      assert.equal(todoDraft.data.draft.sourceTodoId, todoId);

      // --- §3.5 Run Summaries & Authorized Audit Log ---
      const snapP2 = await apiJson<{ runs: Array<{ runId: string; status: string; cost: { requestCount: number } }> }>(
        web.baseUrl,
        ownerCookie,
        "GET",
        `/api/conversations/${decP2.conversationId}/snapshot`,
      );
      assert.equal(snapP2.status, 200);
      assert.ok(snapP2.data.runs.length >= 1, "Snapshot must include run summary");
      assert.equal(snapP2.data.runs[0]?.cost.requestCount, 2, "Routine receipt must include both physical model requests");

      const beforeQueued = (await fakeModel.stats()).totalPhysicalRequests;
      await fakeModel.queue({ clear: true, scripts: [
        { kind: "hold_then_text", holdBarrierKey: "ux-first-run", text: "First queued result" },
        { kind: "hold_then_text", holdBarrierKey: "ux-next-run", text: "Second queued result" },
      ] });
      const queuedConv = await apiJson<{ conversationId: string }>(web.baseUrl, ownerCookie, "POST", "/api/conversations", {});
      assert.equal(queuedConv.status, 200);
      const chatPath = `/api/conversations/${queuedConv.data.conversationId}/chat`;
      const submitQueued = (key: string) => apiJson(web.baseUrl, ownerCookie, "POST", chatPath, {
        runtimeEpoch: host.runtimeEpoch, chatKey: key, content: key,
      });
      assert.equal((await submitQueued("ux-first")).status, 200);
      assert.equal((await fakeModel.waitBarrier("ux-first-run")).arrived, true);
      assert.equal((await submitQueued("ux-second")).status, 200);
      await fakeModel.releaseBarrier("ux-first-run");
      assert.equal((await fakeModel.waitBarrier("ux-next-run")).arrived, true);
      const readRuns = () => apiJson<{ runs: Array<{ status: string; cost: { requestCount: number } }> }>(
        web.baseUrl, ownerCookie, "GET", `/api/conversations/${queuedConv.data.conversationId}/snapshot`,
      );
      const duringSecond = await waitFor(async () => {
        const read = await readRuns();
        return read.data.runs.length === 2 ? read.data.runs : null;
      });
      assert.deepEqual(duringSecond.map((r) => [r.status, r.cost.requestCount]), [["RUNNING", 1], ["DONE", 1]]);
      await fakeModel.releaseBarrier("ux-next-run");
      const completedRuns = await waitFor(async () => {
        const read = await readRuns();
        return read.data.runs.length === 2 && read.data.runs.every((r) => r.status === "DONE") ? read.data.runs : null;
      });
      const receiptRequests = completedRuns.reduce((sum, r) => sum + r.cost.requestCount, 0);
      assert.equal(receiptRequests, 2);
      assert.equal((await fakeModel.stats()).totalPhysicalRequests - beforeQueued, receiptRequests);

      const ownerAudit = await apiJson<{ items: Array<{ seq: number; eventType: string; canViewRun: boolean }> }>(
        web.baseUrl,
        ownerCookie,
        "GET",
        "/api/audit-log?limit=50",
      );
      assert.equal(ownerAudit.status, 200);
      assert.ok(ownerAudit.data.items.length > 0, "Owner must see authorized audit log items");
      const auditSerialized = JSON.stringify(ownerAudit.data);
      assert.ok(!auditSerialized.includes("SYNTHETIC_UX_MODEL_SECRET_001"), "Audit log must never leak secrets");

      const otherAudit = await apiJson<{ items: unknown[] }>(web.baseUrl, otherCookie, "GET", "/api/audit-log?limit=50");
      assert.equal(otherAudit.status, 200);
      assert.equal(otherAudit.data.items.length, 0, "Unauthorized principal must see 0 owner audit items");

      // --- §3.6 Persona (dual-version + destination revoke) & MEMORY.md Export ---
      await fakeModel.queue({
        clear: true,
        watchMarkers: ["PERSONA_MARKER_V1", "PERSONA_MARKER_V2"],
        scripts: [
          { kind: "text", text: "Reply under persona v1" },
          { kind: "text", text: "Reply under persona v2" },
          { kind: "text", text: "Reply after persona revoked" },
        ],
      });

      const p1Put = await apiJson<{ destinationAuthorized: boolean; willSendOnNextRequest: boolean }>(
        web.baseUrl,
        ownerCookie,
        "PUT",
        "/api/persona",
        { contentText: "Call me Captain. PERSONA_MARKER_V1", authorizeDestination: true },
      );
      assert.equal(p1Put.status, 200);
      assert.equal(p1Put.data.willSendOnNextRequest, true);

      const personaConv = await apiJson<{ conversationId: string }>(web.baseUrl, ownerCookie, "POST", "/api/conversations", {});
      const pConvId = personaConv.data.conversationId;

      await apiJson(web.baseUrl, ownerCookie, "POST", `/api/conversations/${pConvId}/chat`, {
        content: "Hello v1",
        chatKey: "persona-chat-1",
        runtimeEpoch: host.runtimeEpoch,
      });
      await waitFor(async () => {
        const s = await fakeModel.stats();
        return s.records.some((r) => (r.markerHits?.["PERSONA_MARKER_V1"] ?? 0) > 0) ? true : null;
      }, 10_000, 50, "persona v1 observed by model");

      // Update to v2
      await apiJson(web.baseUrl, ownerCookie, "PUT", "/api/persona", {
        contentText: "Call me Admiral. PERSONA_MARKER_V2",
        authorizeDestination: true,
      });
      await apiJson(web.baseUrl, ownerCookie, "POST", `/api/conversations/${pConvId}/chat`, {
        content: "Hello v2",
        chatKey: "persona-chat-2",
        runtimeEpoch: host.runtimeEpoch,
      });
      await waitFor(async () => {
        const s = await fakeModel.stats();
        return s.records.some((r) => (r.markerHits?.["PERSONA_MARKER_V2"] ?? 0) > 0) ? true : null;
      }, 10_000, 50, "persona v2 observed by model");

      // Revoke destination authorization:
      // (a) existing conversation that already ingested persona is hard-blocked at egress (model_disclosure_denied, physical delta = 0)
      // (b) new conversation sends cleanly WITHOUT persona marker (markerHits["PERSONA_MARKER_V2"] === 0)!
      const pRevoke = await apiJson<{ destinationAuthorized: boolean; willSendOnNextRequest: boolean }>(
        web.baseUrl,
        ownerCookie,
        "PUT",
        "/api/persona",
        { contentText: "Call me Admiral. PERSONA_MARKER_V2", authorizeDestination: false },
      );
      assert.equal(pRevoke.data.destinationAuthorized, false);
      const countBeforeRevokedReq = (await fakeModel.stats()).totalPhysicalRequests;
      await apiJson(web.baseUrl, ownerCookie, "POST", `/api/conversations/${pConvId}/chat`, {
        content: "Hello after revoke on tainted conv",
        chatKey: "persona-chat-3-tainted",
        runtimeEpoch: host.runtimeEpoch,
      });
      await waitFor(async () => {
        const denial = host.govDb
          .prepare("SELECT 1 AS d FROM audit_events WHERE event_type = 'model_disclosure_denied' LIMIT 1")
          .get();
        return denial ? true : null;
      }, 5_000, 40, "model_disclosure_denied on tainted conv after persona revoke");
      assert.equal((await fakeModel.stats()).totalPhysicalRequests, countBeforeRevokedReq, "Tainted conv must have 0 physical send delta after revoke");

      const freshConvRes = await apiJson<{ conversationId: string }>(web.baseUrl, ownerCookie, "POST", "/api/conversations", {});
      await apiJson(web.baseUrl, ownerCookie, "POST", `/api/conversations/${freshConvRes.data.conversationId}/chat`, {
        content: "Hello after revoke on fresh conv",
        chatKey: "persona-chat-4-fresh",
        runtimeEpoch: host.runtimeEpoch,
      });
      const statsAfterRevoke = await waitFor(async () => {
        const s = await fakeModel.stats();
        return s.totalPhysicalRequests > countBeforeRevokedReq ? s : null;
      }, 10_000, 50, "fresh conv request after persona revoke");
      const lastRec = statsAfterRevoke.records[statsAfterRevoke.records.length - 1]!;
      assert.equal(lastRec.markerHits?.["PERSONA_MARKER_V2"] ?? 0, 0, "Revoked persona must not be sent on fresh conv");

      // MEMORY.md export: authorized note included, forgotten note & revoked domain excluded!
      const initial = host.govDb.prepare(`SELECT grant_id FROM source_read_grants
        WHERE principal_id='owner' AND scope_id='scope:default' AND source_type='memory'
        AND resource_id='memory:default' AND revoked_at IS NULL`).all();
      assert.equal(initial.length, 1);
      const grantMem = grantSourceRead(host.govDb, {
        principalId: "owner",
        scopeId: "scope:default",
        sourceType: "memory",
        resourceId: "memory:default",
        operations: ["read"],
        now: fakeNow,
      });
      const nKeep = upsertMemoryNote(host.govDb, { operator: true,
        noteId: "ux_note_keep_1",
        principalId: "owner",
        scopeId: "scope:default",
        domain: "default",
        tier: "L0",
        title: "Keep Note",
        body: "VISIBLE_MEMORY_FACT_1",
        now: fakeNow,
      });
      const nForget = upsertMemoryNote(host.govDb, { operator: true,
        noteId: "ux_note_forget_2",
        principalId: "owner",
        scopeId: "scope:default",
        domain: "default",
        tier: "L1",
        title: "Forgotten Note",
        body: "FORGOTTEN_MEMORY_SECRET_2",
        now: fakeNow,
      });
      deleteMemoryNoteWithTombstone(host.govDb, {
        noteId: nForget.note.note_id,
        reason: "user_forgot",
        now: fakeNow + 1,
      });

      const memExport1 = await apiJson<{ markdown: string; noteCount: number }>(
        web.baseUrl,
        ownerCookie,
        "GET",
        "/api/memory/export",
      );
      assert.equal(memExport1.status, 200);
      assert.ok(memExport1.data.markdown.includes("VISIBLE_MEMORY_FACT_1"));
      assert.ok(!memExport1.data.markdown.includes("FORGOTTEN_MEMORY_SECRET_2"));

      // Cross-principal export must NOT contain owner's memory
      const otherMemExport = await apiJson<{ markdown: string; noteCount: number }>(
        web.baseUrl,
        otherCookie,
        "GET",
        "/api/memory/export",
      );
      assert.equal(otherMemExport.data.noteCount, 0);
      assert.ok(!otherMemExport.data.markdown.includes("VISIBLE_MEMORY_FACT_1"));

      // The independent installation grant survives withdrawal of the extra grant.
      assert.ok(revokeSourceReadGrant(host.govDb, { grantId: grantMem.grant_id, now: fakeNow + 2, reason: "test_revoke" }));
      const remaining = await apiJson<{ markdown: string; noteCount: number }>(
        web.baseUrl, ownerCookie, "GET", "/api/memory/export",
      );
      assert.equal(remaining.data.noteCount, 1);
      assert.ok(remaining.data.markdown.includes("VISIBLE_MEMORY_FACT_1"));
      assert.ok(revokeSourceReadGrant(host.govDb, { grantId: String(initial[0]!.grant_id), now: fakeNow + 3, reason: "withdraw_last" }));
      const memExportAfterRevoke = await apiJson<{ markdown: string; noteCount: number }>(
        web.baseUrl,
        ownerCookie,
        "GET",
        "/api/memory/export",
      );
      assert.equal(memExportAfterRevoke.data.noteCount, 0);
      assert.ok(!memExportAfterRevoke.data.markdown.includes("VISIBLE_MEMORY_FACT_1"));

      // Verify fake SMTP is still 0 before explicit email approval
      const smtpFinal = await fakeSmtp.stats();
      assert.equal(smtpFinal.totalReceived, 0);

      await web.close();
      await host.close();

      results.push({
        id: "UX-3.3-TO-3.6-MAINLINE",
        status: "PASS",
        summary:
          "Verified routine draft v1->v2->v3 edit/confirm idempotency, 2 coexisting routine triggers with out-of-order answers, to-dos CRUD/idempotency/routine-drafting, run summaries + authorized audit log, dual-version persona + revoke, and MEMORY.md authorized export.",
        evidence: {
          routineId,
          routineCount,
          trigger1ConvId: decP1.conversationId,
          trigger2ConvId: decP2.conversationId,
          independentTriggerSummariesPreserved: true,
          ownerAuditCount: ownerAudit.data.items.length,
          otherAuditCount: otherAudit.data.items.length,
          personaRevokedHits: lastRec.markerHits?.["PERSONA_MARKER_V2"] ?? 0,
          memoryExportKeptCount: memExport1.data.noteCount,
          memoryExportAfterRevokeCount: memExportAfterRevoke.data.noteCount,
          fakeSmtpTotalReceived: smtpFinal.totalReceived,
          keptNoteId: nKeep.note.note_id,
        },
      });
    }

    // =========================================================================
    // ADR-0033: preserve valid same-build state, reject incomplete schema without repair.
    {
      const dir = path.join(workDir, "s4-reopen-fixture");
      mkdirSync(dir, { recursive: true });
      const hostInit = await AegisHostRuntime.start(
        createHostConfig({ dataDir: dir, modelBaseUrl: fakeModel.baseUrl, smtpPort: fakeSmtp.smtpPort }),
      );
      const conv = await hostInit.createManagedConversation({
        principalId: "owner",
        scopeId: "scope:default",
        slotName: "router",
      });
      const convId = String(conv.id);
      const epochBefore = hostInit.runtimeEpoch;
      await hostInit.close();

      for (let round = 0; round < 2; round++) {
        const reopened = await AegisHostRuntime.start(
          createHostConfig({ dataDir: dir, modelBaseUrl: fakeModel.baseUrl, smtpPort: fakeSmtp.smtpPort }),
        );
        try {
          assert.equal(reopened.health, "READY");
          assert.equal(reopened.runtimeEpoch, epochBefore);
          const scope = reopened.govDb
            .prepare("SELECT scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?")
            .get(epochBefore, convId);
          assert.equal(scope?.scope_id, "scope:default");
        } finally { await reopened.close(); }
      }

      const file = path.join(dir, "aegis-gov.sqlite");
      const rawDb = new DatabaseSync(file);
      try {
        rawDb.exec(`
          DROP TABLE decision_signal_outbox;
          DROP TABLE business_decisions;
          DROP TABLE routine_drafts;
          DROP TABLE personal_todos;
          DROP TABLE conversation_runs;
          DROP TABLE agent_personas;
        `);
      } finally { rawDb.close(); }
      const damaged = readFileSync(file);
      await assert.rejects(AegisHostRuntime.start(
        createHostConfig({ dataDir: dir, modelBaseUrl: fakeModel.baseUrl, smtpPort: fakeSmtp.smtpPort }),
      ), /Unsupported governance schema/);
      assert.deepEqual(readFileSync(file), damaged);
      results.push({
        id: "UX-4-SAME-BUILD-REOPEN",
        status: "PASS",
        summary: "Scope and epoch preserved across two reopens. Incomplete schema rejected without repair.",
        evidence: { epochBefore, preservedConversationId: convId },
      });
    }
  } finally {
    await fakeModel.stop();
    await fakeSmtp.stop();
  }

  return results;
}

async function main(): Promise<void> {
  const args = parseTestArgs(process.argv.slice(2));
  const workDir = args.dataDir
    ? path.resolve(args.dataDir)
    : path.join(os.tmpdir(), `aegispi-ux-host-suite-${Date.now()}`);
  const evidenceDir = args.evidenceDir ? path.resolve(args.evidenceDir) : workDir;
  mkdirSync(workDir, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });

  const results = await runSuite(workDir);
  const allPassed = results.every((r) => r.status === "PASS");
  const report = {
    suite: "ux-next-host-suite",
    executedAt: new Date().toISOString(),
    nodeVersion: process.version,
    status: allPassed ? "PASS" : "FAIL",
    results,
  };
  const outPath = path.join(evidenceDir, "stream-host-evidence.json");
  writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify({ status: report.status, outPath, results: results.map((r) => ({ id: r.id, status: r.status })) }, null, 2));
  if (!args.dataDir) {
    rmSync(workDir, { recursive: true, force: true });
  }
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
