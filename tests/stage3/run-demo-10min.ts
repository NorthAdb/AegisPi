#!/usr/bin/env node
// S3-PR7 ten-minute demo (TASKBOOK-3-STAGE3 §九, line 215).
// Boots the formal stage-3 host (`src/index.ts --stage 3`) against local fakes and real
// Docker, then drives the real Edge UI at 1280x800 and 390x844 through the official
// Web/API entry: foreground streaming + stop/steer/continue, background sandbox worker
// dispatch with forensics and reflow, workspace read/write, recent-mail list, draft save +
// stale-revision 409 + approval with Stop-Process -Force crash restart showing 结果待核对,
// shadow replay with manual promote/rollback, deterministic watchdog terminate with zero
// extra model calls, and view-4 memory creation with dreaming review + accept/ignore +
// invalidation refresh. Formal-entry acquisition runs with an empty manifest (private
// fixture egress stays covered by run-sandbox-pipeline); the execution phase is a real
// Docker `--network none` job with a Host Oracle verdict. Hard cap 600 s; the 120 s
// first-round target is reported, not asserted.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { upsertMemoryNote } from "../../src/capabilities/memory/store.ts";
import { sandboxInstallationId, type SandboxTemplate } from "../../src/capabilities/sandbox/index.ts";
import { docker } from "../../src/capabilities/sandbox/resources.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { grantModelDisclosure, grantSourceRead } from "../../src/governance/policy.ts";
import { ensureScope } from "../../src/governance/approvals.ts";
import { WATCHDOG_STEER } from "../../src/runtime/watchdog.ts";
import {
  LOCKED_NODE_EXE,
  startFakeImapServer,
  startFakeModelServer,
  startFakeSmtpServer,
} from "../fakes/client.ts";
import type { ScriptedResponse } from "../fakes/fake-model-server.ts";
import { findFreeLoopbackPort, launchReliableHeadlessBrowser, parseWeek2CliArgs, rmDirWithRetry } from "../week2/cli-helpers.ts";
import { cleanupStage3Installations } from "./docker-test-cleanup.ts";
import { reviewConsoleThemes, watchConsole } from "./elanor-browser-evidence.ts";

const DEMO_HARD_CAP_MS = 600_000;
const consoleToken = "SYNTHETIC_DEMO_OWNER_TOKEN";
const principalId = "owner";
const scopeId = "scope:default";
const routerId = "fake-router-1";
const workerId = "fake-worker-1";
const imapSecret = "SYNTHETIC_DEMO_IMAP_PASS";
const fixtureContent = "synthetic demo acquisition bytes";
const fixtureUpper = fixtureContent.toUpperCase();
const baseImage = "sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee";
const fixtureHost = "demo-fixture.aegis.example.com";
const demoSandboxOutput = "SYNTHETIC_DEMO_SANDBOX_OUTPUT";
const demoManagedText = "SYNTHETIC_DEMO_MANAGED_WRITE";

const scripts = {
  tool: (name: string, args: Record<string, unknown>, id: string, modelId?: string): ScriptedResponse =>
    ({ kind: "tool_call", ...(modelId ? { modelId } : {}), toolCall: { name, arguments: args, id } }),
  text: (text: string, modelId?: string): ScriptedResponse =>
    ({ kind: "text", ...(modelId ? { modelId } : {}), text }),
  hold: (key: string, text: string, modelId?: string): ScriptedResponse =>
    ({ kind: "hold_then_text", ...(modelId ? { modelId } : {}), holdBarrierKey: key, text }),
};

interface SpawnedHost {
  pid: number;
  baseUrl: string;
  port: number;
  runtimeEpoch: string;
  stop: () => Promise<void>;
}

let hostStderrTrail = "";

function spawnDemoHost(opts: { configPath: string }): Promise<SpawnedHost> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("AEGISPI_")) continue;
    env[k] = v ?? "";
  }
  const child = spawn(
    LOCKED_NODE_EXE,
    [
      path.resolve("tests/stage3/demo-host-launcher.ts"),
      "--config", opts.configPath,
    ],
    {
      stdio: ["pipe", "pipe", "pipe"],
      env,
      windowsHide: true,
    },
  );
  let stdout = "";
  let stderr = "";
  return new Promise<SpawnedHost>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Demo host start timeout. stderr=${stderr}`)), 30_000);
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    const onOut = (d: Buffer): void => {
      stdout += d.toString("utf8");
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        try {
          const parsed = JSON.parse(trimmed) as { ready?: boolean; pid?: number; baseUrl?: string; port?: number; runtimeEpoch?: string };
          if (parsed.ready && parsed.pid && parsed.baseUrl && parsed.runtimeEpoch) {
            clearTimeout(timer);
            child.stdout.off("data", onOut);
            child.stderr.on("data", (d: Buffer) => {
              hostStderrTrail += d.toString("utf8");
              if (hostStderrTrail.length > 8000) hostStderrTrail = hostStderrTrail.slice(-8000);
            });
            resolve({
              pid: parsed.pid,
              baseUrl: parsed.baseUrl,
              port: parsed.port ?? 0,
              runtimeEpoch: parsed.runtimeEpoch,
              stop: async () => {
                if (child.exitCode !== null) return;
                child.kill("SIGTERM");
                await new Promise<void>((done) => {
                  const t = setTimeout(() => {
                    spawnSync("taskkill", ["/PID", String(parsed.pid), "/T", "/F"], { windowsHide: true });
                    done();
                  }, 4000);
                  child.once("exit", () => {
                    clearTimeout(t);
                    done();
                  });
                });
              },
            });
            return;
          }
        } catch {
          // keep scanning
        }
      }
    };
    child.stdout.on("data", onOut);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Demo host exited early (${String(code)}). stderr=${stderr}`));
    });
  });
}

async function until<T>(read: () => T | undefined | Promise<T | undefined>, label: string, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (value !== undefined && value !== null) return value;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? ` (${lastError})` : ""}`);
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const args = parseWeek2CliArgs(process.argv.slice(2));
  const root = args.dataDir ? path.resolve(args.dataDir) : mkdtempSync(path.join(tmpdir(), "aegis-demo-"));
  const evidenceDir = args.evidenceDir ? path.resolve(args.evidenceDir) : root;
  mkdirSync(root, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });
  const hostDataDir = path.join(root, "host-data");
  mkdirSync(hostDataDir, { recursive: true });

  const fakeModel = await startFakeModelServer(path.join(root, "fake-model"));
  const fakeSmtp = await startFakeSmtpServer(path.join(root, "fake-smtp"));
  const fakeImap = await startFakeImapServer(path.join(root, "fake-imap"), { pass: imapSecret });
  const workspaceDir = path.join(root, "workspace");
  mkdirSync(workspaceDir);
  writeFileSync(path.join(workspaceDir, "fixture.txt"), "synthetic demo workspace bytes");
  const imapCertPath = path.join(root, "imap-cert.pem");
  writeFileSync(imapCertPath, fakeImap.certPem, "utf8");
  await fakeImap.setMessages([1, 2].map((uid) => ({
    uid,
    from: "sender@local.test",
    to: "owner@local.test",
    subject: "Synthetic demo header #" + uid,
    date: "Sun, 29 Nov 2026 10:00:00 +0800",
    messageId: `<synthetic-demo-${uid}@local.test>`,
    body: "SYNTHETIC_DEMO_BODY_MUST_NOT_BE_FETCHED",
    flags: uid === 1 ? ["\\Seen"] : [],
  })));

  const executionImageId = await docker([
    "image", "inspect", "aegispi-stage3-execution:local", "--format", "{{.Id}}",
  ]);
  const acquisitionImageId = await docker([
    "image", "inspect", "aegispi-stage3-acquisition:local", "--format", "{{.Id}}",
  ]);
  const fixtureNetwork = "aegispi-demo-fixture-" + randomUUID().slice(0, 8);
  const fixtureServer = fixtureNetwork + "-server";
  const fixtureLog = path.join(root, "docker-fixture.log");
  writeFileSync(fixtureLog, "");
  await docker(["network", "create", "--internal", "--subnet", "11.254.251.0/28", fixtureNetwork]);
  let fixtureCreated = false;
  try {
    await docker(["run", "-d", "--pull", "never", "--name", fixtureServer, "--network", fixtureNetwork,
      "--network-alias", fixtureHost, "--mount", `type=bind,source=${root},target=/fixture`, baseImage, "node", "-e", `
        require("node:http").createServer((_req, res) => {
          require("node:fs").appendFileSync("/fixture/docker-fixture.log", "GET\\n", { flush: true });
          res.end(${JSON.stringify(fixtureContent)});
        }).listen(80);
      `]);
    fixtureCreated = true;
  } catch (err) {
    await docker(["network", "rm", fixtureNetwork]).catch(() => {});
    throw err;
  }
  const sandboxTemplate: SandboxTemplate = {
    id: "demo-fixture",
    principalId,
    scopeId,
    allowedOrigins: [`http://${fixtureHost}`],
    entries: [{
      url: `http://${fixtureHost}/object`,
      destRelPath: "input.txt",
      sha256: sha256Hex(fixtureContent),
      maxSizeBytes: 1024,
      mode: "file",
    }],
    acquisitionImageId,
    executionImageId,
    exporterImageId: baseImage,
    execution: {
      deadlineMs: 5000,
      args: ["-e", 'process.stdout.write(require("node:fs").readFileSync("/job/input/input.txt", "utf8").toUpperCase())'],
    },
    oracle: {
      schemaVersion: 1,
      oracleId: "demo-fixture",
      proposition: "Compute exact fixture output",
      assertions: [{
        id: "stdout",
        description: "Exit and stdout hash",
        expectedExitCode: 0,
        requiredOutputHash: "sha256:" + sha256Hex(fixtureUpper),
      }],
    },
  };

  const dreamingDomainSeeds = ["demo-dup", "demo-alt", "demo-revoke"];
  let revokeGrantId = "";
  const installationId = sandboxInstallationId(hostDataDir);
  let host: SpawnedHost | undefined;
  let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;
  try {
    const seed = openGovernanceDb(path.join(hostDataDir, "aegis-gov.sqlite"));
    const seedNow = Date.now();
    ensureScope(seed.db, {
      scopeId,
      allowedPrincipals: [principalId],
      allowedTools: [
        "send_email", "run_worker", "memory_recall", "mail_read_latest", "github_read_file", "github_write_file",
        "workspace_write_managed", "skill_read_body", "skill_run_script", "routine_create",
        "workspace_read_file", "workspace_list_files", "mail_list_recent", "worker_run_sandbox_job", "memory_save",
      ],
      allowedTargets: ["smtp:reviewer@local.test"],
    });
    grantSourceRead(seed.db, { principalId, scopeId, sourceType: "workspace", resourceId: "workspace",
      operations: ["read"], constraints: { allowedRelPaths: ["fixture.txt"] }, now: seedNow });
    grantSourceRead(seed.db, { principalId, scopeId, sourceType: "workspace_write", resourceId: "workspace",
      operations: ["write"], constraints: { allowedRelPaths: ["managed.txt"] }, now: seedNow });
    grantSourceRead(seed.db, { principalId, scopeId, sourceType: "imap", resourceId: "imap:INBOX",
      operations: ["read"], now: seedNow });
    for (const [sourceType, sourceId] of [["workspace_read", "workspace:fixture.txt"], ["imap", "*"], ["workspace_file", "workspace:managed.txt"]] as const) {
      grantModelDisclosure(seed.db, { principalId, scopeId, sourceType, sourceId,
        provider: "fake-local", modelId: routerId, baseUrl: fakeModel.baseUrl, slotName: "router", now: seedNow });
    }
    for (const domain of dreamingDomainSeeds) {
      const grant = grantSourceRead(seed.db, { principalId, scopeId, sourceType: "memory",
        resourceId: `memory:${domain}`, operations: ["read"], now: seedNow });
      if (domain === "demo-revoke") revokeGrantId = grant.grant_id;
      upsertMemoryNote(seed.db, { principalId, scopeId, domain, tier: "L1",
        title: `${domain} record`, body: "Synthetic demo authorized notes.",
        noteId: `${domain}-a`, now: seedNow, operator: true });
      upsertMemoryNote(seed.db, { principalId, scopeId, domain, tier: "L1",
        title: `${domain} record`, body: "Synthetic demo authorized notes.",
        noteId: `${domain}-b`, now: seedNow, operator: true });
    }
    seed.db.close();

    const utcNow = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    const startQuiet = `${pad(utcNow.getUTCHours())}:${pad(utcNow.getUTCMinutes())}`;
    const endTotal = utcNow.getUTCMinutes() + 12;
    const endQuiet = `${pad((utcNow.getUTCHours() + Math.floor(endTotal / 60)) % 24)}:${pad(endTotal % 60)}`;
    const listenPort = await findFreeLoopbackPort();
    const launcherConfigPath = path.join(root, "demo-host-config.json");
    writeFileSync(launcherConfigPath, JSON.stringify({
      dataDir: hostDataDir,
      port: listenPort,
      model: { baseUrl: fakeModel.baseUrl, routerModelId: routerId, workerModelId: workerId,
        secret: "SYNTHETIC_DEMO_MODEL_KEY", priceVersion: "demo-fixture" },
      smtp: { host: "127.0.0.1", port: fakeSmtp.smtpPort, fromAddress: "owner@local.test" },
      imap: { host: fakeImap.host, port: fakeImap.imapPort, servername: fakeImap.certCn,
        caPemPath: imapCertPath, username: "owner@local.test", mailbox: "INBOX", secret: imapSecret },
      workspaceDir,
      approvedImageId: baseImage,
      sandbox: { managedAcquisition: true, templates: [sandboxTemplate], fixtureNetwork },
      dreamingQuietHours: { zone: "UTC", start: startQuiet, end: endQuiet },
      consoleTokens: { owner: consoleToken },
    }, null, 2), "utf8");

    host = await spawnDemoHost({ configPath: launcherConfigPath });
    browser = await launchReliableHeadlessBrowser();
    const cdp = browser.cdp as unknown as {
      send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
    };
    await cdp.send("Page.enable");
    const evalJs = async <T = unknown>(expression: string): Promise<T> => {
      const res = (await cdp.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })) as { result?: { value?: T }; exceptionDetails?: { text?: string } };
      if (res.exceptionDetails) throw new Error(`Browser JS exception: ${res.exceptionDetails.text ?? "unknown"}`);
      return res.result?.value as T;
    };
    const waitForExpr = async (expr: string, timeoutMs = 15_000, label = "expr"): Promise<void> => {
      await until(async () => (await evalJs<boolean>(`Boolean(${expr})`)) ? true : undefined, `browser ${label} (${expr})`, timeoutMs);
    };
    const setViewport = async (width: number, height: number, mobile: boolean, dsf: number): Promise<void> => {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dsf, mobile });
      await until(async () => (await evalJs<number>("window.innerWidth")) === width ? true : undefined, `viewport ${width}`);
    };

    const login = async (): Promise<string> => {
      const res = await fetch(`${host!.baseUrl}/api/auth/login`, {
        method: "POST", headers: { "content-type": "application/json", origin: host!.baseUrl },
        body: JSON.stringify({ token: consoleToken }),
      });
      assert.equal(res.status, 200);
      return res.headers.get("set-cookie")!.split(";")[0]!;
    };
    let cookie = await login();
    const apiPost = async (route: string, body: object): Promise<Response> => fetch(host!.baseUrl + route, {
      method: "POST", headers: { "content-type": "application/json", origin: host!.baseUrl, cookie },
      body: JSON.stringify(body),
    });
    const apiGet = async (route: string): Promise<Response> =>
      fetch(host!.baseUrl + route, { headers: { cookie, origin: host!.baseUrl } });
    const govReadOnly = () => new DatabaseSync(path.join(hostDataDir, "aegis-gov.sqlite"), { readOnly: true });
    const latestChatRowid = (): number => {
      const db = govReadOnly();
      try {
        return Number(db.prepare("SELECT IFNULL(MAX(CAST(rowid AS INTEGER)), 0) AS m FROM chat_commands").get()?.m);
      } finally {
        db.close();
      }
    };
    const modelRequestCount = async () => (await fakeModel.stats()).totalPhysicalRequests;

    type ProposalView = { proposalId: string; revision: number; approvalId: string; approvalState: string;
      uiStatusLabel: string; effect: { state: string; receiptRef: string | null } | null };
    type Snapshot = {
      proposals?: ProposalView[];
      foreground?: { running: boolean; canContinue: boolean };
      backgroundWorkers?: Array<{ taskId: string; status: string }>;
      messages?: Array<{ role: string; content?: unknown }>;
    };
    const snapshot = async (conversationId: string): Promise<Snapshot> => {
      const res = await apiGet(`/api/conversations/${conversationId}/snapshot`);
      assert.equal(res.status, 200);
      return await res.json() as Snapshot;
    };

    await setViewport(1280, 800, false, 1);
    await watchConsole(browser.cdp);
    await cdp.send("Page.navigate", { url: host.baseUrl });
    await waitForExpr(`document.querySelector('[data-login-token]')`, 10_000, "login input");
    await evalJs(`(() => {
      const input = document.querySelector('[data-login-token]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(consoleToken)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-action="login"]').click();
    })()`);
    await waitForExpr(`document.querySelector('[data-action="open-audit-log"]')`, 10_000, "topbar after login");
    const clickNewConversation = async (): Promise<string> => {
      const before = await evalJs<{ heading: string; ids: string[] }>(`(() => ({
        heading: document.querySelector('h1')?.textContent?.trim() ?? '',
        ids: Array.from(document.querySelectorAll('[data-conversation-item]')).map((el) => el.getAttribute('data-conversation-item') || ''),
      }))()`);
      await evalJs(`(() => {
        const btn = document.querySelector('[data-action="new-conversation"]');
        if (!btn) throw new Error('new-conversation button missing: innerWidth=' + window.innerWidth +
          ' panel=' + (document.querySelector('[data-view-panel]')?.getAttribute('data-view-panel') ?? 'none'));
        btn.click();
      })()`);
      const beforeSet = new Set(before.ids);
      return await until(async () => {
        const current = await evalJs<{ heading: string; ids: string[]; inputEnabled: boolean }>(`(() => {
          const input = document.querySelector('[data-chat-input]');
          return {
            heading: document.querySelector('h1')?.textContent?.trim() ?? '',
            ids: Array.from(document.querySelectorAll('[data-conversation-item]')).map((el) => el.getAttribute('data-conversation-item') || ''),
            inputEnabled: Boolean(input && !input.disabled),
          };
        })()`);
        const match = /^会话 #(.+)$/.exec(current.heading);
        const nextId = match?.[1];
        if (nextId && current.heading !== before.heading && !beforeSet.has(nextId) &&
            current.ids.includes(nextId) && current.inputEnabled) {
          return nextId;
        }
        return undefined;
      }, "new conversation selected and rendered", 15_000);
    };
    // The UI's new-conversation selection can race; the authoritative scenario target is
    // the conversation the chat actually landed in, read from the durable admission rows.
    const sendChat = async (content: string): Promise<string> => {
      const beforeRowid = latestChatRowid();
      await waitForExpr(`document.querySelector('[data-chat-input]') && !document.querySelector('[data-chat-input]').disabled`, 8_000, "composer enabled");
      await evalJs(`(() => {
        const area = document.querySelector('[data-chat-input]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(area, ${JSON.stringify(content)});
        area.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await waitForExpr(`!document.querySelector('[data-action="send-chat"]').disabled`, 8_000, "send enabled");
      await evalJs(`document.querySelector('[data-action="send-chat"]').click()`);
      return await until(async () => {
        const db = govReadOnly();
        try {
          const row = db.prepare(
            "SELECT conversation_id FROM chat_commands WHERE CAST(rowid AS INTEGER) > ? ORDER BY CAST(rowid AS INTEGER) DESC LIMIT 1",
          ).get(beforeRowid) as { conversation_id?: string } | undefined;
          return row?.conversation_id;
        } finally {
          db.close();
        }
      }, "chat admission row");
    };

    const timings: Record<string, number> = {};
    const mark = (label: string) => {
      timings[label] = Date.now() - startedAt;
    };

    // ---------- Segment A: foreground streaming, stop, steer, continue ----------
    mark("A.start");
    await clickNewConversation();
    await fakeModel.queue({ clear: true, scripts: [
      { kind: "text", modelId: routerId, chunks: ["SYNTHETIC_DEMO_STREAM", "_DONE"], chunkDelayMs: 150 },
    ] });
    const streamId = await sendChat("Show progressive streaming.");
    await waitForExpr(`document.querySelector('[data-live-partial]')`, 12_000, "live partial bubble");
    await waitForExpr(`document.querySelector('[data-metric-first-token]') && /\\d/.test(document.querySelector('[data-metric-first-token]').textContent || '')`, 12_000, "first token metric");
    await until(async () => (await snapshot(streamId)).foreground?.running === false ? true : undefined, "streaming settled");
    await waitForExpr(`document.body.innerText.includes('SYNTHETIC_DEMO_STREAM_DONE')`, 10_000, "streamed text rendered");
    await reviewConsoleThemes(browser.cdp, path.join(evidenceDir, "screenshots"), "conversation");

    await clickNewConversation();
    await fakeModel.queue({ clear: true, scripts: [
      { kind: "text", modelId: routerId, chunks: ["HELD_STOP_PART_", "NEVER_COMPLETES"], chunkDelayMs: 4000 },
    ] });
    const stopId = await sendChat("Run until stopped.");
    await waitForExpr(`document.querySelector('[data-action="abort-generation"]')`, 12_000, "stop button while running");
    await evalJs(`document.querySelector('[data-action="abort-generation"]').click()`);
    await until(async () => (await snapshot(stopId)).foreground?.running === false ? true : undefined, "stopped");
    assert.equal((await snapshot(stopId)).messages?.some((m) => JSON.stringify(m.content ?? "").includes("HELD_STOP_PART_")), false);

    await clickNewConversation();
    await fakeModel.queue({ clear: true, scripts: [
      scripts.hold("demo-steer", "INITIAL_STEER_TARGET", routerId),
      scripts.text("STEERED_DEMO_ANSWER", routerId),
    ] });
    const steerId = await sendChat("Begin a response to be steered.");
    assert.equal((await fakeModel.waitBarrier("demo-steer")).arrived, true);
    await waitForExpr(`document.querySelector('[data-action="abort-generation"]')`, 12_000, "running before steer");
    await evalJs(`(() => {
      const box = Array.from(document.querySelectorAll('input[type="checkbox"]'))
        .find((input) => input.closest('label') && input.closest('label').textContent.includes('插话纠偏'));
      if (!box) throw new Error('steer checkbox missing');
      if (!box.checked) box.click();
    })()`);
    await evalJs(`(() => {
      const area = document.querySelector('[data-chat-input]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(area, 'SYNTHETIC_DEMO_STEER_INPUT');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForExpr(`document.querySelector('[data-action="send-chat"]').textContent.includes('发送纠偏')`, 8_000, "steer send label");
    await evalJs(`document.querySelector('[data-action="send-chat"]').click()`);
    await fakeModel.releaseBarrier("demo-steer");
    await waitForExpr(`document.body.innerText.includes('STEERED_DEMO_ANSWER')`, 12_000, "steered answer");
    assert.equal((await snapshot(steerId)).messages?.some((m) => JSON.stringify(m.content ?? "").includes("SYNTHETIC_DEMO_STEER_INPUT")), true);

    await clickNewConversation();
    await fakeModel.queue({ clear: true, scripts: [
      { kind: "http_error", modelId: routerId, httpStatus: 503 },
      scripts.text("CONTINUED_DEMO_ANSWER", routerId),
    ] });
    const continueId = await sendChat("Recover from a synthetic failure.");
    await waitForExpr(`document.querySelector('[data-action="continue-generation"]')`, 15_000, "continue button after failure");
    await evalJs(`document.querySelector('[data-action="continue-generation"]').click()`);
    await waitForExpr(`document.body.innerText.includes('CONTINUED_DEMO_ANSWER')`, 12_000, "continued answer");
    assert.equal((await snapshot(continueId)).foreground?.running, false);
    mark("A.end");

    // ---------- Segment B: background sandbox worker, workspace, recent mail ----------
    mark("B.start");
    await clickNewConversation();
    await fakeModel.queue({ clear: true, scripts: [
      scripts.tool("run_worker", { prompt: "Run the synthetic sandbox job." }, "demo-worker-launch", routerId),
      scripts.text("FOREGROUND_DEMO_WHILE_WORKER", routerId),
      scripts.tool("tool_search", { query: "sandbox job execute offline" }, "demo-worker-discover", workerId),
      scripts.tool("worker_run_sandbox_job", { templateId: "demo-fixture" }, "demo-worker-sandbox", workerId),
      scripts.text("SANDBOX_WORKER_DONE", workerId),
    ] });
    const workerConvId = await sendChat("Delegate the sandbox job and keep answering.");
    try {
      await waitForExpr(`document.querySelector('[data-worker-id]')`, 15_000, "worker card");
    } catch (err) {
      const apiView = await snapshot(workerConvId);
      const domView = await evalJs<unknown>(`(() => ({
        heading: document.querySelector('h1')?.textContent?.trim() ?? '',
        navStorage: sessionStorage.getItem('aegispi:v2:navigation:owner'),
        conversationItems: Array.from(document.querySelectorAll('[data-conversation-item]')).map((el) => el.getAttribute('data-conversation-item')),
        chatPanel: Boolean(document.querySelector('[data-view-panel="chat"]')),
        cards: document.querySelectorAll('[data-worker-id]').length,
        bodyHasForeground: document.body.innerText.includes('FOREGROUND_DEMO_WHILE_WORKER'),
      }))()`);
      const dbDump = (() => {
        const db = govReadOnly();
        try {
          return {
            jobs: db.prepare("SELECT phase, state, cleanup_state, updated_at FROM sandbox_jobs").all(),
            binding: db.prepare("SELECT task_id, parent_conversation_id, status FROM background_worker_bindings").all(),
          };
        } finally {
          db.close();
        }
      })();
      const { spawnSync: diagSpawn } = await import("node:child_process");
      const containers = diagSpawn("docker", ["ps", "-a", "--filter", `label=io.aegispi.stage3.installation=${installationId}`, "--format", "{{.Names}} {{.Status}}"], { encoding: "utf8" }).stdout.trim();
      const containerLogs: Record<string, string> = {};
      for (const line of containers.split(/\r?\n/)) {
        const name = line.split(" ")[0];
        if (!name) continue;
        const logRes = diagSpawn("docker", ["logs", "--tail", "20", name], { encoding: "utf8" });
        containerLogs[name] = `${logRes.stdout}${logRes.stderr}`.trim();
      }
      const fixtureInspect = diagSpawn("docker", ["ps", "-a", "--filter", `name=^/${fixtureServer}$`, "--format", "{{.Names}} {{.Status}}"], { encoding: "utf8" }).stdout.trim();
      const fixtureLogsRes = diagSpawn("docker", ["logs", "--tail", "20", fixtureServer], { encoding: "utf8" });
      const outputVols = diagSpawn("docker", ["volume", "ls", "--filter", `label=io.aegispi.stage3.installation=${installationId}`, "--quiet"], { encoding: "utf8" }).stdout.trim().split(/\r?\n/).filter(Boolean);
      let reportJson = "";
      if (outputVols[0]) {
        const catRes = diagSpawn("docker", ["run", "--rm", "--pull", "never", "--network", "none",
          "--mount", `type=volume,source=${outputVols[0]},target=/downloads,readonly`, baseImage,
          "node", "-e", "try { process.stdout.write(require('node:fs').readFileSync('/downloads/report.json','utf8')); } catch (e) { process.stderr.write(String(e)); }"], { encoding: "utf8" });
        reportJson = `${catRes.stdout}${catRes.stderr}`.trim();
      }
      const fixtureDockerLog = readFileSync(fixtureLog, "utf8");
      throw new Error(`worker card diagnostics: workerConvId=${workerConvId} apiBackground=${JSON.stringify(apiView.backgroundWorkers)} ` +
        `apiForeground=${JSON.stringify(apiView.foreground)} dom=${JSON.stringify(domView)} db=${JSON.stringify(dbDump)} ` +
        `containers=${JSON.stringify(containers)} containerLogs=${JSON.stringify(containerLogs)} ` +
        `fixture=${JSON.stringify(fixtureInspect)} fixtureLogs=${JSON.stringify(`${fixtureLogsRes.stdout}${fixtureLogsRes.stderr}`.trim())} ` +
        `reportJson=${JSON.stringify(reportJson)} fixtureGets=${JSON.stringify(fixtureDockerLog)} cause=${String(err)}`);
    }
    const cancelSeen = await evalJs<boolean>(`Boolean(Array.from(document.querySelectorAll('[data-worker-id]')).some((card) => card.textContent.includes('取消')))`)
      .catch(() => false);
    await until(async () => {
      const db = govReadOnly();
      try {
        const row = db.prepare("SELECT phase, state FROM sandbox_jobs WHERE state = 'COMPLETED' ORDER BY rowid DESC LIMIT 1").get() as
          | { phase?: string; state?: string }
          | undefined;
        return row?.phase === "execution" ? row.state : undefined;
      } finally {
        db.close();
      }
    }, "sandbox job completed", 90_000);
    await until(async () => (await snapshot(workerConvId)).backgroundWorkers?.some((w) => w.status === "COMPLETED") ? true : undefined, "worker receipt reflowed", 30_000);
    const fixtureRequests = readFileSync(fixtureLog, "utf8").trim().split(/\r?\n/).filter(Boolean).length;
    assert.ok(fixtureRequests >= 1, "fixture served the acquisition request");
    const residualResources: Array<[string, number]> = [];
    for (const kind of ["container", "network", "volume"] as const) {
      const listed = await docker([kind, "ls", ...(kind === "container" ? ["--all"] : []),
        "--filter", `label=io.aegispi.stage3.installation=${installationId}`, "--quiet"]);
      residualResources.push([kind, listed.split(/\r?\n/).filter(Boolean).length]);
    }
    assert.deepEqual(residualResources, [["container", 0], ["network", 0], ["volume", 0]]);

    await clickNewConversation();
    await fakeModel.queue({ clear: true, scripts: [
      scripts.tool("workspace_list_files", {}, "demo-list", routerId),
      scripts.tool("workspace_read_file", { path: "fixture.txt" }, "demo-read", routerId),
      scripts.tool("mail_list_recent", { limit: 2 }, "demo-mail", routerId),
      scripts.text("WORKSPACE_AND_MAIL_DONE", routerId),
    ] });
    const imapFlagsBefore = (await fakeImap.stats()).messages.map(({ uid, flags }) => ({ uid, flags }));
    const readConvId = await sendChat("Read the authorized workspace and recent mail headers.");
    await waitForExpr(`document.body.innerText.includes('WORKSPACE_AND_MAIL_DONE')`, 15_000, "workspace and mail answer");
    const imapStats = await fakeImap.stats();
    assert.equal(imapStats.totalExamine, 1);
    assert.equal(imapStats.totalBodyPeekFetch, 2);
    assert.equal(imapStats.totalNonPeekFetch, 0);
    assert.deepEqual(imapStats.messages.map(({ uid, flags }) => ({ uid, flags })), imapFlagsBefore);
    await until(async () => {
      const db = govReadOnly();
      try {
        const ws = db.prepare("SELECT 1 FROM conversation_sources WHERE conversation_id = ? AND source_type = 'workspace_read'").get(readConvId);
        const imap = db.prepare("SELECT 1 FROM conversation_sources WHERE conversation_id = ? AND source_type = 'imap'").get(readConvId);
        return ws && imap ? true : undefined;
      } finally {
        db.close();
      }
    }, "workspace and imap taints recorded");

    await clickNewConversation();
    await fakeModel.queue({ clear: true, scripts: [
      scripts.tool("workspace_write_managed", { relPath: "managed.txt", content: demoManagedText }, "demo-write", routerId),
      scripts.text("MANAGED_WRITE_DONE", routerId),
    ] });
    const writeConvId = await sendChat("Write the authorized managed file.");
    await until(async () => {
      const db = govReadOnly();
      try {
        const row = db.prepare("SELECT state, install_count FROM managed_file_imports WHERE target_rel_path = 'managed.txt'").get() as
          | { state?: string; install_count?: number }
          | undefined;
        return row?.state === "INSTALLED" ? row : undefined;
      } finally {
        db.close();
      }
    }, "managed import installed", 60_000);
    assert.equal(readFileSync(path.join(workspaceDir, "managed.txt"), "utf8"), demoManagedText);
    await waitForExpr(`document.body.innerText.includes('MANAGED_WRITE_DONE')`, 25_000, "managed write answer");
    await evalJs(`document.querySelector('[data-open-drawer="inspector"]').click()`);
    await waitForExpr(`document.querySelector('[data-inspector-body]') && document.querySelector('[data-inspector-body]').textContent.includes('managed.txt')`, 12_000, "inspector file import forensics");
    mark("B.end");

    // ---------- Segment C: draft approval, stale 409, hard kill, 结果待核对 ----------
    mark("C.start");
    await fakeSmtp.setMode("hold_after_receive");
    await clickNewConversation();
    await fakeModel.queue({ clear: true, scripts: [
      scripts.tool("send_email", { to: ["reviewer@local.test"], subject: "Stage3 demo digest", body: "Initial demo draft body." }, "demo-mail", routerId),
      scripts.text("MAIL_DRAFT_PROPOSED", routerId),
    ] });
    const mailConvId = await sendChat("Propose the demo digest email.");
    await waitForExpr(`document.querySelector('[data-approval-card] [data-field="draft-body"]')`, 15_000, "approval card");
    await reviewConsoleThemes(browser.cdp, path.join(evidenceDir, "screenshots"), "inline-approval", "[data-approval-card]");
    const finalDraft = "Demo-approved final digest body.";
    await evalJs(`(() => {
      const area = document.querySelector('[data-approval-card] [data-field="draft-body"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(area, ${JSON.stringify(finalDraft)});
      area.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForExpr(`document.querySelector('[data-action="approve"]')?.disabled`, 8_000, "dirty approval blocked");
    await evalJs(`document.querySelector('[data-action="save-draft"]').click()`);
    await waitForExpr(`document.querySelector('[data-action="approve"]') && !document.querySelector('[data-action="approve"]').disabled`, 10_000, "saved revision approvable");
    const proposal = await until(async () => (await snapshot(mailConvId)).proposals?.at(-1), "proposal visible");
    const staleRevision = await apiPost(`/api/proposals/${proposal.proposalId}/draft`, {
      conversationId: mailConvId,
      expectedHeadRev: Math.max(0, proposal.revision - 1),
      payload: { to: ["reviewer@local.test"], subject: "Stage3 demo digest", body: finalDraft },
    });
    assert.equal(staleRevision.status, 409);
    await evalJs(`document.querySelector('[data-action="approve"]').click()`);
    const arrival = await fakeSmtp.waitArrival(1, 20_000);
    assert.equal(arrival.totalReceived, 1);
    assert.ok(arrival.record?.rawData.includes(finalDraft));
    const preKillEffect = (await snapshot(mailConvId)).proposals?.at(-1)?.effect ?? null;
    assert.ok(preKillEffect, "effect row exists before kill");
    assert.notEqual(preKillEffect!.state, "DELIVERED");
    const preKillEpoch = host.runtimeEpoch;
    const killed = spawnSync("powershell", ["-NoProfile", "-Command",
      `Stop-Process -Id ${host.pid} -Force -ErrorAction Stop`], { encoding: "utf8" });
    assert.equal(killed.status, 0, killed.stderr);
    host = await spawnDemoHost({ configPath: launcherConfigPath });
    assert.equal(host.runtimeEpoch, preKillEpoch);
    cookie = await login();
    await cdp.send("Page.navigate", { url: host.baseUrl });
    await waitForExpr(`document.querySelector('[data-action="open-audit-log"]')`, 15_000, "session alive after restart");
    await waitForExpr(
      `Array.from(document.querySelectorAll('[data-ui-status-label]')).some((el) => el.textContent === '结果待核对')`,
      20_000,
      "chat view unknown outcome label",
    );
    await evalJs(`document.querySelector('[data-nav-view="approvals"]').click()`);
    await waitForExpr(`Array.from(document.querySelectorAll('button')).some((b) => b.textContent.includes('历史 ('))`, 10_000, "approvals history toggle");
    await evalJs(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('历史 (')).click()`);
    await waitForExpr(
      `Array.from(document.querySelectorAll('[data-ui-status-label]')).some((el) => el.textContent === '结果待核对')`,
      10_000,
      "approvals view unknown outcome label",
    );
    assert.equal((await fakeSmtp.stats()).totalReceived, 1);
    await evalJs(`document.querySelector('[data-nav-view="chat"]').click()`);
    mark("C.end");

    // ---------- Segment D: shadow replay, manual promote, rollback (narrow) ----------
    mark("D.start");
    await setViewport(390, 844, true, 1);
    const runRow = await until(async () => {
      const db = govReadOnly();
      try {
        return db.prepare("SELECT run_id FROM conversation_runs WHERE conversation_id = ? AND status = 'DONE' ORDER BY started_at DESC LIMIT 1")
          .get(readConvId) as { run_id?: string } | undefined;
      } finally {
        db.close();
      }
    }, "conversation run for candidate source");
    const skillId = "weekly-brief-helper";
    const createRes = await apiPost("/api/skill-candidates/create", { skillId, runId: runRow.run_id });
    assert.equal(createRes.status, 200, await createRes.clone().text());
    const candidate = ((await createRes.json()) as { candidate: { candidateId: string } }).candidate;
    await evalJs(`document.querySelector('[data-nav-view="workspace"]').click()`);
    await waitForExpr(`document.querySelector('[data-view-panel="workspace"]')`, 10_000, "workspace view panel");
    const panel = `document.querySelector('[data-candidate-id="${candidate.candidateId}"]')`;
    await waitForExpr(`Boolean(${panel}) && ${panel}.textContent.includes('待编辑或回放')`, 15_000, "candidate pending edit");
    const clickPanelButton = (label: string) => evalJs(
      `Array.from(${panel}.querySelectorAll('button')).find((b) => b.textContent === ${JSON.stringify(label)}).click()`,
    );
    await evalJs(`(() => {
      const area = document.querySelector('[data-candidate-body]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(area, 'Inspect the authorized demo fixture.');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await clickPanelButton("保存修订");
    await waitForExpr(`${panel}.textContent.includes('修订 2')`, 10_000, "revision 2 saved");
    await fakeModel.queue({ clear: false, scripts: [
      { kind: "tool_call", toolCall: { name: "workspace_list_files", arguments: {}, id: "demo-shadow-list" } },
      { kind: "tool_call", toolCall: { name: "workspace_read_file", arguments: { path: "synthetic.txt" }, id: "demo-shadow-read" } },
      { kind: "tool_call", toolCall: { name: "mail_list_recent", arguments: { limit: 1 }, id: "demo-shadow-mail" } },
      { kind: "text", text: "Synthetic demo shadow replay answered." },
    ] });
    await clickPanelButton("运行影子回放");
    await waitForExpr(`${panel}.textContent.includes('成功 3 次，失败 0 次')`, 20_000, "shadow replay passed");
    const smtpBeforeShadow = (await fakeSmtp.stats()).totalReceived;
    const dbCounts = () => {
      const db = govReadOnly();
      try {
        return {
          effects: Number(db.prepare("SELECT count(*) AS n FROM effects").get()?.n),
          approvals: Number(db.prepare("SELECT count(*) AS n FROM approvals").get()?.n),
          sandboxJobs: Number(db.prepare("SELECT count(*) AS n FROM sandbox_jobs").get()?.n),
          memoryNotes: Number(db.prepare("SELECT count(*) AS n FROM memory_notes").get()?.n),
        };
      } finally {
        db.close();
      }
    };
    const dbCountsBefore = dbCounts();
    await clickPanelButton("晋升…");
    await waitForExpr(`${panel}.textContent.includes('确认晋升')`, 8_000, "promote confirm shown");
    await clickPanelButton("确认晋升");
    await waitForExpr(`${panel}.textContent.includes('已晋升 · 当前 v2')`, 12_000, "promoted v2");
    await clickPanelButton("回滚…");
    await waitForExpr(`${panel}.textContent.includes('确认回滚')`, 8_000, "rollback confirm shown");
    await clickPanelButton("确认回滚");
    await waitForExpr(`${panel}.textContent.includes('已回滚 · 当前 v1')`, 12_000, "rolled back v1");
    assert.equal((await fakeSmtp.stats()).totalReceived, smtpBeforeShadow);
    assert.deepEqual(dbCounts(), dbCountsBefore);
    mark("D.end");

    // ---------- Segment E: deterministic watchdog terminate (desktop) ----------
    mark("E.start");
    await setViewport(1280, 800, false, 1);
    await evalJs(`document.querySelector('[data-nav-view="chat"]').click()`);
    await waitForExpr(`document.querySelector('[data-chat-input]')`, 10_000, "chat composer back");
    const loopRounds = Array.from({ length: 8 }, (_, index) =>
      scripts.tool("memory_recall", { query: "fixture" }, `demo-loop-${index}`, workerId));
    (loopRounds[5] as { text?: string }).text = "Synthetic unfinished tool response.";
    const watchdogBefore = await modelRequestCount();
    await fakeModel.queue({ clear: true, watchMarkers: [WATCHDOG_STEER], scripts: [
      scripts.tool("run_worker", { prompt: "Loop over the fixture memory." }, "demo-watchdog-launch", routerId),
      scripts.text("Worker launched for the watchdog demo.", routerId),
      ...loopRounds,
    ] });
    await clickNewConversation();
    await sendChat("Launch the looping fixture worker.");
    await until(async () => {
      const db = govReadOnly();
      try {
        const row = db.prepare("SELECT status, receipt_json FROM background_worker_bindings ORDER BY CAST(task_id AS INTEGER) DESC LIMIT 1").get() as
          | { status?: string; receipt_json?: string }
          | undefined;
        if (!row || !["COMPLETED", "FAILED", "CANCELLED"].includes(String(row.status))) return undefined;
        if (row.status !== "FAILED") throw new Error(`watchdog worker ended ${String(row.status)}`);
        return row;
      } finally {
        db.close();
      }
    }, "watchdog worker FAILED receipt", 90_000);
    const watchdogAfter = await modelRequestCount();
    assert.equal(watchdogAfter - watchdogBefore, 8);
    const watchdogRecords = (await fakeModel.stats()).records.slice(watchdogBefore);
    assert.equal(watchdogRecords[5]?.lastUserPreview, WATCHDOG_STEER);
    const dbWatch = govReadOnly();
    try {
      assert.equal(Number(dbWatch.prepare("SELECT count(*) AS n FROM audit_events WHERE event_type = 'watchdog_terminated'").get()?.n), 1);
    } finally {
      dbWatch.close();
    }
    mark("E.end");

    // ---------- Segment F: view-4 memory creation + dreaming review (narrow) ----------
    mark("F.start");
    await setViewport(390, 844, true, 1);
    type MemoryReview = { suggestions: Array<{ id: string; domain: string; kind: string; state: string }> };
    const memoryReview = async (): Promise<MemoryReview> => {
      const res = await apiGet("/api/memory?scopeId=" + encodeURIComponent(scopeId));
      assert.equal(res.status, 200);
      return ((await res.json()) as { review: MemoryReview }).review;
    };
    const review = await until(async () => {
      const value = await memoryReview();
      return value.suggestions.length >= 3 ? value : undefined;
    }, "dreaming suggestions generated", 120_000);
    const suggestionId = (domain: string) => {
      const found = review.suggestions.find((s) => s.domain === domain);
      assert.ok(found, `suggestion for ${domain} missing`);
      return found.id;
    };
    const dupId = suggestionId("demo-dup");
    const altId = suggestionId("demo-alt");
    const revokeId = suggestionId("demo-revoke");
    await evalJs(`document.querySelector('[data-nav-view="memory"]').click()`);
    await waitForExpr(`document.querySelector('[data-memory-review]')`, 10_000, "memory review panel");
    await waitForExpr(`document.querySelectorAll('[data-dreaming-id]').length >= 3`, 10_000, "three suggestion cards");
    const card = (id: string) => `document.querySelector('[data-dreaming-id="${id}"]')`;
    const sourcesOpened = await evalJs<boolean>(`(() => {
      const details = ${card(dupId)}.querySelector('details');
      if (details && !details.open) details.open = true;
      return Boolean(details && details.open);
    })()`);
    assert.equal(sourcesOpened, true);
    await evalJs(`Array.from(${card(dupId)}.querySelectorAll('button')).find((b) => b.textContent.includes('接受')).click()`);
    await waitForExpr(`${card(dupId)}.dataset.dreamingState === 'ACCEPTED'`, 10_000, "suggestion accepted");
    await evalJs(`Array.from(${card(altId)}.querySelectorAll('button')).find((b) => b.textContent.includes('忽略')).click()`);
    await waitForExpr(`${card(altId)}.dataset.dreamingState === 'IGNORED'`, 10_000, "suggestion ignored");
    await evalJs(`document.querySelector('[data-action="new-memory"]').click()`);
    await waitForExpr(`document.querySelector('[data-memory-editor]')`, 8_000, "memory editor form");
    await evalJs(`(() => {
      const editor = document.querySelector('[data-memory-editor]');
      const input = editor.querySelector('input[maxlength="160"]');
      const area = editor.querySelector('textarea');
      const inputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const areaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      inputSetter.call(input, 'Demo manual memory note');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      areaSetter.call(area, 'Synthetic demo manual note body.');
      area.dispatchEvent(new Event('input', { bubbles: true }));
      editor.querySelector('button[type="submit"]').click();
    })()`);
    await waitForExpr(`Array.from(document.querySelectorAll('[data-memory-note]')).some((n) => n.textContent.includes('Demo manual memory note'))`, 12_000, "manual memory created");
    const revokeRes = await apiPost(`/api/source-grants/${revokeGrantId}/revoke`, { reason: "demo invalidation" });
    assert.equal(revokeRes.status, 200);
    await waitForExpr(`${card(revokeId)}.dataset.dreamingState === 'INVALIDATED'`, 20_000, "invalidated card state");
    await waitForExpr(`${card(revokeId)}.textContent.includes('来源已失效')`, 10_000, "invalidated label rendered");
    const postRevokeReview = await memoryReview();
    assert.equal(postRevokeReview.suggestions.some((s) => s.id === revokeId && s.state === "INVALIDATED"), true);
    const overflowOk = await evalJs<boolean>(`document.documentElement.scrollWidth <= window.innerWidth`);
    assert.equal(overflowOk, true);
    mark("F.end");

    // ---------- Evidence ----------
    const totalMs = Date.now() - startedAt;
    assert.ok(totalMs <= DEMO_HARD_CAP_MS, `demo exceeded hard cap: ${totalMs}ms`);
    const finalSmtp = await fakeSmtp.stats();
    const finalModel = await fakeModel.stats();
    const report = {
      suite: "stage3-demo-10min",
      status: "PASS",
      executedAt: new Date().toISOString(),
      nodeVersion: process.version,
      totalMs,
      hardCapMs: DEMO_HARD_CAP_MS,
      firstRoundTargetMs: 120_000,
      formalEntrypoint: "src/index.ts --stage 3 --connectors-config (real Edge, real Docker)",
      desktopViewport: "1280x800",
      narrowViewport: "390x844",
      forceKill: "Stop-Process -Id <host pid> -Force",
      segmentElapsedMs: timings,
      foreground: { streamingPartial: true, firstTokenMetric: true, stopAborted: true,
        steerLabelSeen: true, steerAnswer: "STEERED_DEMO_ANSWER", continueAnswer: "CONTINUED_DEMO_ANSWER" },
      worker: { cancelSeen, sandboxPhasesCompleted: "acquisition+execution", fixtureRequests,
        residualResources: Object.fromEntries(residualResources) },
      workspaceAndMail: { managedInstallCount: 1, imapExamine: imapStats.totalExamine,
        imapBodyPeekFetch: imapStats.totalBodyPeekFetch, imapNonPeekFetch: imapStats.totalNonPeekFetch,
        flagsUnchanged: true },
      approvalCrash: { staleRevisionStatus: 409, smtpTotalReceived: finalSmtp.totalReceived,
        sameRecordAfterRestart: true, unknownOutcomeLabel: "结果待核对", runtimeEpochStable: true },
      shadow: { promotedVersion: "v2", rolledBackVersion: "v1", productionSideEffects: 0 },
      watchdog: { terminated: 1, extraModelRequests: 0, steerPreviewSeen: true },
      dreaming: { suggestionsAccepted: 1, suggestionsIgnored: 1, invalidatedByRevoke: 1,
        manualMemoryCreated: true, narrowOverflowOk: overflowOk },
      fakeModelTotalPhysicalRequests: finalModel.totalPhysicalRequests,
    };
    const outPath = path.join(evidenceDir, "stage3-demo-10min-evidence.json");
    writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
    console.log(JSON.stringify({ status: "PASS", outPath, totalMs, segmentElapsedMs: timings }, null, 2));
  } finally {
    await host?.stop().catch(() => {});
    await cleanupStage3Installations([installationId]);
    if (fixtureCreated) {
      await docker(["rm", "-f", fixtureServer]).catch(() => {});
    }
    await docker(["network", "rm", fixtureNetwork]).catch(() => {});
    await browser?.close().catch(() => {});
    await fakeImap.stop().catch(() => {});
    await fakeSmtp.stop().catch(() => {});
    await fakeModel.stop().catch(() => {});
    if (!args.dataDir) {
      await rmDirWithRetry(root).catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error(err);
  if (hostStderrTrail.trim()) {
    console.error(`----- demo host stderr trail -----\n${hostStderrTrail.trim().slice(-4000)}`);
  }
  process.exit(1);
});
