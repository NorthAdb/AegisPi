import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LOCKED_NODE_EXE, startFakeModelServer, startFakeSmtpServer } from "../fakes/client.ts";
import { launchReliableHeadlessBrowser, parseTestArgs, rmDirWithRetry } from "../support/cli-helpers.ts";

async function spawnStage2Formal(opts: {
  dataDir: string;
  modelBaseUrl: string;
  smtpPort: number;
  consoleToken: string;
  port?: number;
}): Promise<{ pid: number; baseUrl: string; runtimeEpoch: string; stop: () => Promise<void>; forceStop: () => Promise<void> }> {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith("AEGISPI_")) delete env[k];
  }
  const child = spawn(
    LOCKED_NODE_EXE,
    [
      path.resolve("src/index.ts"),
      "--stage",
      "2",
      "--ui-mode",
      "stage2",
      "--data-dir",
      opts.dataDir,
      "--port",
      String(opts.port ?? 0),
      "--model-base-url",
      opts.modelBaseUrl,
      "--allow-synthetic-fake-model",
      "--smtp-host",
      "127.0.0.1",
      "--smtp-port",
      String(opts.smtpPort),
      "--console-token",
      opts.consoleToken,
    ],
    {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...env, AEGISPI_MODEL_API_KEY: "SYNTHETIC_UX_BROWSER_MODEL_KEY" },
      windowsHide: true,
    },
  );
  let stdout = "";
  let stderr = "";
  const ready = await new Promise<{ pid: number; baseUrl: string; runtimeEpoch: string }>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Stage 2 start timeout. stderr=${stderr}`)), 25_000);
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    const onOut = (d: Buffer) => {
      stdout += d.toString("utf8");
      for (const line of stdout.split(/\r?\n/)) {
        const tr = line.trim();
        if (!tr.startsWith("{")) continue;
        try {
          const p = JSON.parse(tr) as { ready?: boolean; pid: number; baseUrl: string; runtimeEpoch: string };
          if (p.ready) {
            clearTimeout(t);
            child.stdout.off("data", onOut);
            resolve(p);
            return;
          }
        } catch {
          // ignore non-json
        }
      }
    };
    child.stdout.on("data", onOut);
    child.once("exit", (c) => {
      clearTimeout(t);
      reject(new Error(`Stage 2 exited early code=${String(c)} stderr=${stderr}`));
    });
  });

  return {
    pid: ready.pid,
    baseUrl: ready.baseUrl,
    runtimeEpoch: ready.runtimeEpoch,
    forceStop: async () => {
      const exited = once(child, "exit");
      assert.ok(child.kill("SIGKILL"));
      await exited;
    },
    stop: async () => {
      if (child.exitCode === null) {
        child.kill();
        await new Promise((r) => setTimeout(r, 300));
      }
    },
  };
}

async function waitForExpr(
  evalJs: <T>(expr: string) => Promise<T>,
  expr: string,
  timeoutMs = 12_000,
  label = "expr",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await evalJs<boolean>(`Boolean(${expr})`);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for browser ${label} (${expr})`);
}

async function main(): Promise<void> {
  const args = parseTestArgs(process.argv.slice(2));
  const workDir = args.dataDir
    ? path.resolve(args.dataDir)
    : path.join(os.tmpdir(), `aegispi-ux-browser-${Date.now()}`);
  const evidenceDir = args.evidenceDir ? path.resolve(args.evidenceDir) : workDir;
  mkdirSync(workDir, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });

  const fakeModel = await startFakeModelServer(path.join(workDir, "fake-model"));
  const fakeSmtp = await startFakeSmtpServer(path.join(workDir, "fake-smtp"), { mode: "hold_after_receive" });
  const hostDataDir = path.join(workDir, "host-data");
  mkdirSync(hostDataDir, { recursive: true });
  const consoleToken = "ux-browser-e2e-tok-001";

  let host = await spawnStage2Formal({
    dataDir: hostDataDir,
    modelBaseUrl: fakeModel.baseUrl,
    smtpPort: fakeSmtp.smtpPort,
    consoleToken,
  });
  const browser = await launchReliableHeadlessBrowser();

  try {
    const cdp = browser.cdp;
    await cdp.send("Page.enable");
    await cdp.send("Page.navigate", { url: host.baseUrl });
    const evalJs = async <T = unknown>(expression: string): Promise<T> => {
      const res = (await cdp.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })) as { result?: { value?: T }; exceptionDetails?: { text?: string } };
      if (res.exceptionDetails) {
        throw new Error(`Browser JS exception: ${res.exceptionDetails.text ?? "unknown"}`);
      }
      return res.result?.value as T;
    };

    // 1. Desktop 1280x800 login
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpr(evalJs, `document.querySelector('[data-login-token]')`, 10_000, "login input");
    await evalJs(`(() => {
      const inp = document.querySelector('[data-login-token]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, ${JSON.stringify(consoleToken)});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-action="login"]').click();
    })()`);
    await waitForExpr(evalJs, `document.querySelector('[data-action="open-audit-log"]')`, 10_000, "topbar audit button");

    // 2. Open Topbar 操作记录 drawer on desktop
    await evalJs(`document.querySelector('[data-action="open-audit-log"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-audit-log-drawer]')`, 5_000, "audit log drawer");
    await evalJs(`document.querySelector('[data-action="close-audit-log"]').click()`);

    // 3. Create conversation & trigger ask_user_decision -> answer from Chat card -> observe RESUMED + Work Receipt
    await fakeModel.queue({
      clear: true,
      scripts: [
        {
          kind: "tool_call",
          toolCall: {
            id: "ui_dec_1",
            name: "ask_user_decision",
            arguments: {
              question: "Browser E2E: pick summary style?",
              options: [
                { id: "short", label: "Short Bullet List" },
                { id: "full", label: "Full Paragraph" },
              ],
              waitKey: "ui-e2e-1",
            },
          },
        },
        { kind: "tool_call", toolCall: { id: "ui_mail", name: "send_email", arguments: {
          to: ["reviewer@local.test"], subject: "Synthetic UX review", body: "Initial draft for the decision flow.",
        } } },
        { kind: "text", text: "Synthetic workflow result." },
      ],
    });

    // Click New Conversation if needed, or send chat directly
    await evalJs(`(() => {
      const btn = document.querySelector('[data-action="new-conversation"]');
      if (btn) btn.click();
    })()`);
    await waitForExpr(evalJs, `document.querySelector('[data-chat-input]') && !document.querySelector('[data-chat-input]').disabled`, 8_000, "chat composer enabled");
    await evalJs(`(() => {
      const ta = document.querySelector('[data-chat-input]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, 'Run decision E2E task');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForExpr(evalJs, `!document.querySelector('[data-action="send-chat"]').disabled`, 4_000, "send button enabled");
    await evalJs(`document.querySelector('[data-action="send-chat"]').click()`);

    await waitForExpr(evalJs, `document.querySelector('[data-decision-card]')`, 12_000, "inline decision card");
    await evalJs(`(() => {
      const radio = document.querySelector('[data-decision-card] input[type="radio"]');
      if (radio) radio.click();
      document.querySelector('[data-decision-card] [data-action="submit-decision"]').click();
    })()`);
    await waitForExpr(
      evalJs,
      `document.querySelector('[data-decision-delivery="RESUMED"]')`,
      12_000,
      "decision card RESUMED",
    );
    await waitForExpr(evalJs, `document.querySelector('[data-work-receipt]')`, 10_000, "work receipt");
    await waitForExpr(evalJs, `document.querySelector('[data-approval-card] [data-field="draft-body"]')`, 10_000, "mail approval after decision");
    const smtpBeforeApproval = (await fakeSmtp.stats()).totalReceived;
    assert.equal(smtpBeforeApproval, 0);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const finalDraft = "Browser-approved final draft for the synthetic workflow.";
    await evalJs(`(() => {
      const ta = document.querySelector('[data-field="draft-body"]');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(finalDraft)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForExpr(evalJs, `document.querySelector('[data-action="approve"]')?.disabled`, 5_000, "unsaved approval blocked");
    await evalJs(`document.querySelector('[data-action="save-draft"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-action="approve"]:not(:disabled)')`, 10_000, "saved revision can be approved");
    await evalJs(`document.querySelector('[data-action="approve"]').click()`);
    const received = await fakeSmtp.waitArrival(1, 15_000);
    assert.equal(received.totalReceived, 1);
    assert.ok(received.record?.rawData.includes(finalDraft));
    const restartPort = Number(new URL(host.baseUrl).port);
    const priorEpoch = host.runtimeEpoch;
    await host.forceStop();
    host = await spawnStage2Formal({ dataDir: hostDataDir, modelBaseUrl: fakeModel.baseUrl,
      smtpPort: fakeSmtp.smtpPort, consoleToken, port: restartPort });
    assert.equal(host.runtimeEpoch, priorEpoch);
    await cdp.send("Page.navigate", { url: host.baseUrl });
    await waitForExpr(evalJs, `Array.from(document.querySelectorAll('[data-ui-status-label]')).some(el => el.textContent === '结果待核对')`, 15_000, "SMTP outcome remains uncertain after force kill");
    assert.equal((await fakeSmtp.stats()).totalReceived, 1);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

    // 4. Switch to Approvals view -> verify Personal To-Dos add + complete
    await evalJs(`document.querySelector('[data-nav-view="approvals"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-todos-section]')`, 5_000, "todos section");
    await evalJs(`(() => {
      const inp = document.querySelector('[data-todo-title-input]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'Browser E2E Personal Todo');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-action="add-todo"]').click();
    })()`);
    await waitForExpr(evalJs, `document.querySelector('[data-todo-status="OPEN"]')`, 6_000, "todo created OPEN");
    await evalJs(`document.querySelector('[data-todo-status="OPEN"] [data-action="toggle-todo"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-todo-status="DONE"]')`, 6_000, "todo toggled DONE");

    // 5. Switch to Memory view -> preview MEMORY.md
    await evalJs(`document.querySelector('[data-nav-view="memory"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-action="preview-memory-md"]')`, 5_000, "memory preview btn");
    await evalJs(`document.querySelector('[data-action="preview-memory-md"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-memory-md-preview]')`, 5_000, "MEMORY.md preview");

    // 6. Open Settings -> Persona tab -> save persona
    await evalJs(`document.querySelector('[data-action="open-settings"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-settings-section="persona"]')`, 5_000, "persona tab");
    await evalJs(`document.querySelector('[data-settings-section="persona"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-persona-textarea]')`, 5_000, "persona textarea");
    await evalJs(`(() => {
      const ta = document.querySelector('[data-persona-textarea]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, 'Browser E2E Persona Style');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-action="save-persona"]').click();
    })()`);
    await waitForExpr(
      evalJs,
      `document.body.innerText.includes('人设已保存至 v1')`,
      6_000,
      "persona saved notice",
    );
    assert.equal(await evalJs(`document.body.innerText.includes("尚未保存 · 预算")`), false);
    await evalJs(`document.querySelector('button[aria-label="关闭设置"]').click()`);

    // 7. Narrow screen 390x844: verify topbar 操作记录 & chat drawers work cleanly
    await evalJs(`document.querySelector('[data-nav-view="chat"]').click()`);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await waitForExpr(evalJs, `document.querySelector('[data-open-drawer="threads"]')`, 5_000, "mobile threads drawer btn");
    await evalJs(`document.querySelector('[data-open-drawer="threads"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-mobile-drawer="threads"]')`, 5_000, "mobile threads drawer open");
    await evalJs(`document.querySelector('[data-close-drawer="threads"]').click()`);

    await evalJs(`document.querySelector('[data-action="open-audit-log"]').click()`);
    await waitForExpr(evalJs, `document.querySelector('[data-audit-log-drawer]')`, 5_000, "mobile audit drawer open");
    await evalJs(`document.querySelector('[data-action="close-audit-log"]').click()`);

    const smtpStats = await fakeSmtp.stats();
    const modelStats = await fakeModel.stats();
    assert.equal(smtpStats.totalReceived, 1);

    const report = {
      suite: "ux-next-browser-e2e",
      executedAt: new Date().toISOString(),
      nodeVersion: process.version,
      status: "PASS",
      evidence: {
        desktopViewport: "1280x800",
        mobileViewport: "390x844",
        auditLogDrawerDesktopAndMobile: true,
        decisionCardResumedInUi: true,
        workReceiptRendered: true,
        personalTodoCreatedAndCompleted: true,
        memoryMarkdownPreviewRendered: true,
        personaSavedInSettings: true,
        fakeModelTotalPhysicalRequests: modelStats.totalPhysicalRequests,
        fakeSmtpTotalReceived: smtpStats.totalReceived,
        fakeSmtpBeforeApproval: smtpBeforeApproval,
        editedDraftReceived: true,
        receiptLossRecoveredAsUnknown: true,
      },
    };
    const outPath = path.join(evidenceDir, "streaming-evidence.json");
    writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
    console.log(JSON.stringify({ status: "PASS", outPath, evidence: report.evidence }, null, 2));
  } finally {
    await browser.close().catch(() => {});
    await host.stop().catch(() => {});
    await fakeModel.stop().catch(() => {});
    await fakeSmtp.stop().catch(() => {});
    if (!args.dataDir) {
      await rmDirWithRetry(workDir).catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
