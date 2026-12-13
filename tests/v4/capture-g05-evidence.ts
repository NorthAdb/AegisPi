import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { dayAccountIdFor, ensureBudgetAccount, formatChargeDay, taskAccountIdFor } from "../../src/governance/budget.ts";
import { createPersonalTodo } from "../../src/governance/todos.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { clickConsole, watchConsole } from "../stage3/elanor-browser-evidence.ts";
import { openCognitiveFixture, owner, router, tokens } from "../v3/cognitive-fixture.ts";
import { launchReliableHeadlessBrowser, rmDirWithRetry } from "../week2/cli-helpers.ts";

function parseArgs(argv: string[]) {
  let outDir = "";
  let label = "before";
  let strict = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) outDir = path.resolve(argv[++i]!);
    else if (arg === "--label" && argv[i + 1]) label = argv[++i]!;
    else if (arg === "--strict") strict = true;
  }
  if (!outDir) throw new Error("Usage: node tests/v4/capture-g05-evidence.ts --out <dir> [--label before|after] [--strict]");
  return { outDir, label, strict };
}

const { outDir, label, strict } = parseArgs(process.argv.slice(2));
const headSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const title48Cjk = "在个人认知工作台中验证四十八个汉字长标题的折行排版与摘要展示效果以及窄屏无横滚表现的合成测试条目";
assert.equal(Array.from(title48Cjk).length, 48, "48-CJK title must be exact 48 characters");
const titleLong = "超长截断标题测试样例：关于分布式本地优先知识库在高并发写入场景下的原子替换与索引对账机制深度解析_v2026.12.13_LongTitleOverflowCheck_End";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-g05-ev-")));
const dataDir = path.join(root, "data");
const vaultRoot = path.join(root, "Vault");
mkdirSync(path.join(vaultRoot, "wiki/topics"), { recursive: true });
mkdirSync(path.join(vaultRoot, "raw/2026-12/quartz-2"), { recursive: true });
mkdirSync(path.join(vaultRoot, "_conflicts"), { recursive: true });
mkdirSync(path.join(vaultRoot, "briefings"), { recursive: true });

writeFileSync(path.join(vaultRoot, "wiki/index.md"), "# Wiki 索引\n\n- [[Quartz]] — Quartz 版本与 Linux 兼容性笔记\n- [[SQLiteFTS]] — SQLite 中文全文检索实践\n- [[WeChatRetrieval]] — 微信收藏检索与投递流程\n");
writeFileSync(path.join(vaultRoot, "wiki/topics/Quartz.md"), [
  "---",
  "type: topic",
  "aliases:",
  "  - Quartz 兼容",
  "---",
  "# Quartz · Linux 兼容性",
  "",
  "## 1.0 基线记录",
  "在项目的 Linux 测试环境中，Quartz 1.0 通过了兼容性测试。",
  "",
  "## 待核对事项",
  "Quartz 2.0 公告声明支持 Linux，仍需在同环境复验。",
  "",
].join("\n"));
writeFileSync(path.join(vaultRoot, "wiki/topics/SQLiteFTS.md"), [
  "# SQLite 的全文检索实践",
  "",
  "## 双语短词与版本号",
  "使用双字切片与精确版本号 token，可在普通查询零 FTS 写入的前提下命中 22.23.5 与中文短词。",
  "",
].join("\n"));
writeFileSync(path.join(vaultRoot, "wiki/topics/WeChatRetrieval.md"), [
  "# 微信检索与资料投递",
  "",
  "## 电脑端手动粘贴",
  "从微信文件传输助手复制内容并批量投递至 AegisPi，不接入个人微信账号。",
  "",
].join("\n"));
writeFileSync(path.join(vaultRoot, "wiki/topics/LocalOnlyNotes.md"), [
  "---",
  "x-aegispi-local-only: true",
  "---",
  "# 仅本地参考笔记",
  "",
  "此页标记为仅本地，包含合成标记 SYNTHETIC_LOCAL_ONLY_EVIDENCE，允许本地检索但禁止外发给模型。",
  "",
].join("\n"));
writeFileSync(path.join(vaultRoot, "raw/2026-12/quartz-2/source.md"), [
  "---",
  "title: Quartz 2.0 发布说明",
  "---",
  "# Quartz 2.0 发布说明",
  "",
  "Quartz 2.0 supports Linux.",
  "升级前还需核对当前项目的测试记录，确认使用的版本和运行环境。",
  "",
].join("\n"));
writeFileSync(path.join(vaultRoot, "raw/2026-12/quartz-2/critique.json"), JSON.stringify({
  assumptions: ["公告声明默认覆盖常见 Linux 发行版"],
  biases: ["发布说明未披露具体内核与 GLIBC 限制"],
  verifyPoints: ["在当前项目 CI 环境复验 Quartz 2.0 烟雾测试"],
}, null, 2));
writeFileSync(path.join(vaultRoot, "_conflicts/Quartz-conflict.md"), [
  "---",
  'targetRelPath: "wiki/topics/Quartz.md"',
  "---",
  "# Quartz · Linux 兼容性（冲突副本）",
  "",
  "检测到原页已被手改，保留此提案副本待人工核对。",
  "",
].join("\n"));

const fake = await startFakeModelServer(path.join(root, "fake"));
let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
let browser: Awaited<ReturnType<typeof launchReliableHeadlessBrowser>> | undefined;

type ShotRecord = {
  name: string;
  viewport: [number, number];
  theme: "dark" | "light";
  overflow: number;
  overflowingElements: unknown[];
  issues: Record<string, string[]>;
};
const shots: ShotRecord[] = [];

try {
  fixture = await openCognitiveFixture(dataDir, vaultRoot, fake.baseUrl);
  const { host, cognitive, origin } = fixture;
  const govDb = host.govDb;
  const cogOwner = cognitive.console(owner.principalId, owner.scopeId).owner;
  const store = createCognitiveStore(govDb);
  const now = Date.now();

  // Seed 20 synthetic cognitive items (dense queue + 48-CJK + ultra-long + quarantined)
  const seedItems: Array<{
    title: string; status: "READY" | "FAILED"; verdict: "worth_reading" | "skim" | "summary_only" | "skip" | null;
    rawPath?: string; takeaways?: string[]; critique?: { assumptions: string[]; biases: string[]; verifyPoints: string[] };
    connections?: Array<{ path: string; relation: string; evidence: string }>;
    warnings?: string[]; errorCode?: string; text: string; offsetMs: number;
  }> = [
    {
      title: "Quartz 2.0 发布说明",
      status: "READY",
      verdict: "worth_reading",
      rawPath: "raw/2026-12/quartz-2",
      takeaways: ["Quartz 2.0 的公告确认支持 Linux。", "升级前还需核对当前项目的测试记录，确认使用的版本和运行环境。"],
      critique: {
        assumptions: ["公告未区分 x64 与 ARM64 环境"],
        biases: ["官方发布说明偏重正向特性"],
        verifyPoints: ["核对原项目 Quartz 1.0 测试基线"],
      },
      connections: [{ path: "wiki/topics/Quartz.md", relation: "supports", evidence: "在项目的 Linux 测试环境中，Quartz 1.0 通过了兼容性测试。" }],
      text: "Quartz 2.0 supports Linux. 新版本支持 Linux，项目兼容性仍待复验。",
      offsetMs: 60_000,
    },
    {
      title: title48Cjk,
      status: "READY",
      verdict: "worth_reading",
      takeaways: ["验证精确 48 个中文字符标题在列表与详情区的折行表现。"],
      text: "合成长标题条目正文：用于检查桌面与移动端无意外裁切和横向滚动。",
      offsetMs: 120_000,
    },
    {
      title: titleLong,
      status: "READY",
      verdict: "skim",
      takeaways: ["超长混合字符标题应优雅截断或折行，不得撑破卡片宽度。"],
      text: "合成超长截断标题条目：检查中英文及下划线连续字符串的断词与布局边界。",
      offsetMs: 180_000,
    },
    {
      title: "外部网页摘录（注入扫描隔离样例）",
      status: "FAILED",
      verdict: null,
      warnings: ["prompt_injection", "hidden_html_or_comment"],
      errorCode: "cognitive_injection_quarantined",
      text: "合成隔离材料正文：命中可疑提示词注入模式，已被本地拦截。",
      offsetMs: 240_000,
    },
  ];
  const extraTitles = [
    ["SQLite 的全文检索实践", "worth_reading", "如何改善中英文混排时的短词召回。"],
    ["给知识库做一次减法", "skim", "从定期回顾开始，减少重复整理。"],
    ["社区实测对照表", "summary_only", "暂未取得原文，可手动粘贴正文。"],
    ["研究笔记的三种写法", "summary_only", "区分原始摘录、判断和项目实测。"],
    ["本地优先架构的冲突处理模式", "worth_reading", "并发手改时保留原页并将候选另存冲突副本。"],
    ["Node 22 内置 SQLite 事务与 WAL 观察", "skim", "分析 FULL 同步模式在本地磁盘上的刷盘特征。"],
    ["零信任凭据隔离清单", "worth_reading", "密钥仅驻留宿主内存，严禁写入数据库与日志。"],
    ["增量索引与查询零写入设计", "worth_reading", "将索引维护移出热查询路径以消除写锁竞争。"],
    ["跨平台路径安全边界核对", "skim", "防范 Windows 备用数据流与符号链接逃逸。"],
    ["PWA 静态缓存白名单与离线回退", "summary_only", "根页面与接口走网络，敏感正文绝不入离线缓存。"],
    ["UTF-8 字节区间定位与多字节安全", "worth_reading", "避免将 UTF-16 下标误用为原文磁盘字节偏移。"],
    ["三池预算与保守计费状态机", "worth_reading", "区分生产、影子与摘要池，异常断开计入保守计费。"],
    ["早报汇总与噪声过滤策略", "skip", "重复转发的资讯链接自动标记跳过以降低干扰。"],
    ["可访问键盘导航与焦点恢复要点", "skim", "关闭弹层和抽屉后将焦点精确交还触发控件。"],
    ["单向四层依赖的静态门禁", "worth_reading", "确保表现层与运行层不越界直连底层治理表。"],
    ["合成基准数据集的分组与防泄露纪律", "worth_reading", "开发集与保留集严格隔离，禁止按题号特判。"],
  ] as const;

  for (const [idx, [title, verdict, body]] of extraTitles.entries()) {
    seedItems.push({
      title,
      status: "READY",
      verdict,
      takeaways: [body],
      text: body,
      offsetMs: (idx + 5) * 60_000,
    });
  }

  let firstItemId = "";
  for (let i = seedItems.length - 1; i >= 0; i--) {
    const entry = seedItems[i]!;
    const created = store.enqueue(cogOwner, {
      url: null,
      hash: `g05-fixture-hash-${i}`,
      title: entry.title,
      text: entry.text,
      kind: "batch_paste",
      warnings: entry.warnings,
      now: now - entry.offsetMs,
    });
    if (i === 0) firstItemId = created.item.item_id;
    if (entry.status === "READY") {
      store.updateItem(cogOwner, created.item.item_id, "QUEUED", "FETCHING", {
        raw_rel_path: entry.rawPath ?? null,
        fetched_at: now - entry.offsetMs,
      });
      store.updateItem(cogOwner, created.item.item_id, "FETCHING", "TRIAGING", {});
      store.updateItem(cogOwner, created.item.item_id, "TRIAGING", "LINKING", {
        verdict: entry.verdict,
        triage_json: JSON.stringify({
          readMinutes: 4 + (i % 5),
          densityScore: 7 + (i % 3),
          originalityScore: 6 + (i % 4),
          takeaways: entry.takeaways ?? [entry.text],
        }),
        critique_json: entry.critique ? JSON.stringify(entry.critique) : null,
      });
      store.updateItem(cogOwner, created.item.item_id, "LINKING", "READY", {
        connections_json: JSON.stringify(entry.connections ?? []),
      });
    } else {
      store.updateItem(cogOwner, created.item.item_id, "QUEUED", "FAILED", {
        error_code: entry.errorCode ?? "cognitive_injection_quarantined",
        injection_warnings_json: JSON.stringify(entry.warnings ?? []),
      });
    }
  }

  // Seed Wiki proposals (1 PENDING + 1 CONFLICT_SAVED)
  store.putProposal(cogOwner, {
    origin_kind: "ingest",
    origin_id: firstItemId,
    target_rel_path: "wiki/topics/Quartz.md",
    base_content_sha256: "synthetic-base-sha",
    proposed_content: "# Quartz · Linux 兼容性\n\n## 1.0 基线记录\n在项目的 Linux 测试环境中，Quartz 1.0 通过了兼容性测试。\n\n## 2.0 外部公告\nQuartz 2.0 公告声明支持 Linux（项目复验待补）。\n",
    unified_diff: [
      "--- a/wiki/topics/Quartz.md",
      "+++ b/wiki/topics/Quartz.md",
      "@@ -6,3 +6,5 @@",
      " ## 1.0 基线记录",
      " 在项目的 Linux 测试环境中，Quartz 1.0 通过了兼容性测试。",
      "+",
      "+## 2.0 外部公告",
      "+Quartz 2.0 公告声明支持 Linux（项目复验待补）。",
    ].join("\n"),
    wikilinks_json: JSON.stringify(["[[Quartz]]"]),
    index_summary: "补充 Quartz 2.0 公告中关于 Linux 支持的外部声明",
  });
  const conflictProp = store.putProposal(cogOwner, {
    origin_kind: "lint",
    origin_id: "lint-conflict-demo",
    target_rel_path: "wiki/topics/Quartz.md",
    base_content_sha256: "synthetic-old-sha",
    proposed_content: "# Quartz 冲突候选\n",
    unified_diff: "--- a/wiki/topics/Quartz.md\n+++ b/wiki/topics/Quartz.md\n@@ -1 +1,2 @@\n # Quartz · Linux 兼容性\n+冲突副本示例行\n",
    wikilinks_json: "[]",
    index_summary: "并发手改检测示例",
  });
  if (conflictProp) {
    govDb.prepare("UPDATE wiki_proposals SET status = 'CONFLICT_SAVED', conflict_rel_path = '_conflicts/Quartz-conflict.md' WHERE proposal_id = ?")
      .run(conflictProp.proposal_id);
  }

  // Seed Personal Todos (1 due reminder so sidebar badge = 1, 1 open normal todo)
  createPersonalTodo(govDb, {
    ...owner,
    title: "复验 Quartz 2.0 在 Linux CI 环境的兼容性测试",
    notes: "核对原项目 Quartz 1.0 基线命令与退出码",
    remindAt: now - 60_000,
    now: now - 120_000,
    sourceLabel: "知识收件箱",
  });
  createPersonalTodo(govDb, {
    ...owner,
    title: "整理本周检索回归样本清单",
    notes: "核对双语短词与版本号用例",
    dueAt: now + 86_400_000,
    now: now - 60_000,
  });

  // Seed Non-zero Conservative Billing (boundMu > 0) + Settled + Held in prod pool
  const zone = "Asia/Hong_Kong";
  const chargeDay = formatChargeDay(now, zone);
  const dayAcctId = dayAccountIdFor(chargeDay, zone, "prod");
  const taskAcctId = taskAccountIdFor("g05-fixture-task", "prod");
  ensureBudgetAccount(govDb, { accountId: dayAcctId, kind: "DAY", limitMu: 5_000_000 });
  ensureBudgetAccount(govDb, { accountId: taskAcctId, kind: "TASK", limitMu: 2_000_000 });
  govDb.prepare("UPDATE budget_accounts SET charged_mu = ?, held_mu = ? WHERE account_id = ?")
    .run(1_250_000, 50_000, dayAcctId);
  govDb.prepare("UPDATE budget_accounts SET charged_mu = ?, held_mu = ? WHERE account_id = ?")
    .run(1_250_000, 50_000, taskAcctId);
  const insRes = govDb.prepare(`
    INSERT INTO budget_reservations (
      request_id, runtime_epoch, conversation_id, owner_task_id, purpose,
      task_account, day_account, charge_day, zone, binding_json,
      upper_mu, actual_mu, reserved_at, settle_due_at,
      input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, state
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insPool = govDb.prepare(`
    INSERT OR IGNORE INTO budget_pool_bindings (runtime_epoch, owner_task_id, principal_id, scope_id, pool)
    VALUES (?, ?, ?, ?, 'prod')
  `);
  insPool.run(host.runtimeEpoch, "g05-fixture-task", owner.principalId, owner.scopeId);
  insRes.run("g05-res-settled", host.runtimeEpoch, "g05-conv", "g05-fixture-task", "router",
    taskAcctId, dayAcctId, chargeDay, zone, 1_300_000, 1_200_000, now - 300_000, now, 12000, 1800, 9000, 1000, "SETTLED");
  insRes.run("g05-res-bound", host.runtimeEpoch, "g05-conv", "g05-fixture-task", "worker",
    taskAcctId, dayAcctId, chargeDay, zone, 50_000, null, now - 180_000, now, null, null, null, null, "CHARGED_BOUND");
  insRes.run("g05-res-held", host.runtimeEpoch, "g05-conv", "g05-fixture-task", "router",
    taskAcctId, dayAcctId, chargeDay, zone, 50_000, null, now - 30_000, now + 300_000, null, null, null, null, "HELD");

  // Reconcile wiki index so C2 search has live indexed data
  cognitive.kick();

  // Authenticate via API to seed Memory notes
  const loginRes = await fetch(origin + "/api/auth/login", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ token: tokens.owner }),
  });
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.get("set-cookie")!.split(";")[0]!;
  const apiPost = (route: string, body: unknown) => fetch(origin + route, {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal((await apiPost("/api/memory", {
    scopeId: owner.scopeId, title: "工程约束摘要", body: "保持四层单向依赖，所有业务资产自持于宿主 Markdown 与治理库。", tier: "L0", domain: "default",
  })).status, 200);
  assert.equal((await apiPost("/api/memory", {
    scopeId: owner.scopeId, title: "检索预算约定", body: "单次搜索最多返回 5 页，每页 1 窗最多 3600 UTF-8 字节。", tier: "L1", domain: "default",
  })).status, 200);

  // Launch headless Edge via CDP
  browser = await launchReliableHeadlessBrowser();
  const { cdp } = browser;
  const browserVersion = await cdp.send<{ product: string }>("Browser.getVersion");
  await watchConsole(cdp);

  mkdirSync(outDir, { recursive: true });

  async function snap(name: string, viewports: Array<[number, number]> = [[1280, 800], [390, 844]]) {
    for (const [width, height] of viewports) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
      for (const theme of ["dark", "light"] as const) {
        await cdp.evalJs(`window.aegisTheme?.set(${JSON.stringify(theme)})`);
        const state = await cdp.evalJs<{
          viewport: [number, number]; overflow: number; overflowingElements: unknown[]; issues: Record<string, string[]>;
        }>(`(async () => {
          await document.fonts.ready;
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          await Promise.race([
            Promise.allSettled(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished)),
            new Promise(r => setTimeout(r, 250)),
          ]);
          const viewport = [innerWidth, innerHeight];
          const panels = document.querySelectorAll('[data-view-panel], .chat-heading, [data-command-panel], [data-settings-dialog], [data-audit-log-drawer]');
          const overflow = Math.max(document.documentElement.scrollWidth - innerWidth,
            ...Array.from(panels, p => p.scrollWidth - p.clientWidth));
          const overflowingElements = overflow > 0 ? Array.from(document.querySelectorAll('body *'))
            .filter(el => el.getBoundingClientRect().right > innerWidth + 1)
            .slice(0, 8).map(el => ({ tag: el.tagName, cls: el.getAttribute('class'), right: Math.round(el.getBoundingClientRect().right) })) : [];
          return { viewport, overflow, overflowingElements, issues: window.aegisUiIssues || {} };
        })()`);
        const fileName = `${name}-${width}x${height}-${theme}.png`;
        const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
        writeFileSync(path.join(outDir, fileName), Buffer.from(shot.data, "base64"));
        shots.push({ name: fileName, viewport: state.viewport, theme, overflow: state.overflow, overflowingElements: state.overflowingElements, issues: state.issues });
        if (strict) {
          assert.equal(state.overflow, 0, `Overflow in ${fileName}: ${JSON.stringify(state.overflowingElements)}`);
          assert.deepEqual(state.issues, { consoleErrors: [], resizeObserver: [], csp: [], external: [] }, `Issues in ${fileName}: ${JSON.stringify(state.issues)}`);
        }
      }
    }
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  }

  // 1. Offline page
  await cdp.send("Page.navigate", { url: origin + "/offline.html" });
  await cdp.waitFor("document.body?.innerText.includes('本机 AegisPi 服务离线')");
  await snap("01-offline");

  // 2. Login screen
  await cdp.send("Page.navigate", { url: origin + "/" });
  await cdp.waitFor("!!document.querySelector('[data-login-token]')");
  await snap("02-login");

  // Log in
  await cdp.evalJs(`(() => {
    const input = document.querySelector('[data-login-token]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(tokens.owner)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action=login]').click();
  })()`);
  await cdp.waitFor("!!document.querySelector('[data-view-panel=\"chat\"]')");

  // 3. Chat empty state (before creating conversation)
  await snap("03-chat-empty", [[1280, 800]]);

  // Create a conversation and send 1 synthetic message via fake model
  await fake.queue({
    scripts: [{
      modelId: router,
      kind: "text",
      text: "已收到你的核对请求。以下是本次合成验证要点：\n\n1. Quartz 1.0 在项目 Linux 环境有实测记录。\n2. Quartz 2.0 公告声明支持 Linux，仍需在同环境复验。\n\n```ts\nconst budget = { settledMu: 1_200_000, boundMu: 50_000, heldMu: 50_000 };\n```",
    }],
  });
  await clickConsole(cdp, '[data-action="new-conversation"]');
  await cdp.waitFor("document.querySelector('[data-chat-input]') && !document.querySelector('[data-chat-input]').disabled");
  await cdp.evalJs(`(() => {
    const ta = document.querySelector('[data-chat-input]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, '请总结 Quartz 2.0 发布说明与当前项目兼容性核对要点');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await clickConsole(cdp, '[data-action="send-chat"]');
  await cdp.waitFor("Array.from(document.querySelectorAll('[data-message-role=\"assistant\"]')).some(e => (e.textContent || '').includes('已收到你的核对请求'))");
  await snap("04-chat");

  // 4. Approvals / Knowledge Inbox (20-item dense queue, 48-CJK title, long title, quarantine, boundMu)
  await clickConsole(cdp, '[data-nav-view="approvals"]');
  await cdp.waitFor("!!document.querySelector('[data-view-panel=\"approvals\"]') && document.querySelectorAll('[data-cognitive-item]').length >= 4");
  await snap("05-approvals");

  if (process.env.AEGIS_VISUAL_REVIEW) {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const metrics = await cdp.evalJs(`(() => {
      const body = document.querySelector('.inbox-detail-article li');
      const probe = body.cloneNode(false);
      probe.id = 'type-probe';
      for (const fallback of [false,true]) for (const text of ['发布说明','Linux','22.23.5','¥8.64 / ¥36.00']) {
        const span = document.createElement('span');
        span.textContent = text;
        if (fallback) span.style.fontFamily = '"PingFang SC","Microsoft YaHei UI",system-ui,sans-serif';
        probe.append(span);
      }
      body.after(probe);
      return [document.querySelector('.inbox-detail-title'), body].map(el => {
        const {fontSize,lineHeight,fontWeight} = getComputedStyle(el);
        return {fontSize,lineHeight,fontWeight};
      });
    })()`);
    const { root } = await cdp.send<{root:{nodeId:number}}>("DOM.getDocument");
    const { nodeIds } = await cdp.send<{nodeIds:number[]}>("DOM.querySelectorAll", {nodeId:root.nodeId, selector:"#type-probe span"});
    assert.equal(nodeIds.length, 8);
    const fonts = [];
    for (const nodeId of nodeIds) fonts.push(await cdp.send("CSS.getPlatformFontsForNode", {nodeId}));
    writeFileSync(path.join(outDir, "fonts.json"), JSON.stringify({metrics,fonts}, null, 2));
    await cdp.evalJs("document.querySelector('#type-probe').remove()");
    await snap("11-reading", [[1024,800],[1536,960],[640,400]]);
    await cdp.send("Emulation.setDeviceMetricsOverride", {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await clickConsole(cdp, "[data-cognitive-item]");
    await snap("12-mobile", [[390,844]]);
    await clickConsole(cdp, ".reading-analysis summary");
    await cdp.evalJs("document.querySelector('.reading-analysis').scrollIntoView({block:'center'})");
    await snap("16-analysis", [[1280,800]]);
    await clickConsole(cdp, "[data-cognitive-item]:nth-of-type(2)");
    await snap("17-title", [[1280,800]]);
    await clickConsole(cdp, "[data-quarantined=true]");
    await snap("13-warning", [[1280,800]]);
    await clickConsole(cdp, "[data-inbox-tab=proposals]");
    await cdp.waitFor("!!document.querySelector('[data-proposal-detail]')");
    await snap("14-review", [[1280,800]]);
  }

  // 5. Workspace
  await clickConsole(cdp, '[data-nav-view="workspace"]');
  await cdp.waitFor("!!document.querySelector('[data-view-panel=\"workspace\"]')");
  await snap("06-workspace");

  if (process.env.AEGIS_VISUAL_REVIEW) {
    await cdp.evalJs(`(() => {
      const field = document.querySelector('[data-wiki-search-input]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Quartz');
      field.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
    await clickConsole(cdp, "[data-action=wiki-search-submit]");
    await cdp.waitFor("!!document.querySelector('[data-wiki-hit]')");
    await clickConsole(cdp, "[data-action=wiki-locate]");
    await cdp.waitFor("!!document.querySelector('[data-wiki-located-text]')");
    await snap("15-source");
    await clickConsole(cdp, "[data-action=wiki-locate-back]");
  }

  // 6. Memory & Budget (with non-zero boundMu)
  await clickConsole(cdp, '[data-nav-view="memory"]');
  await cdp.waitFor("!!document.querySelector('[data-view-panel=\"memory\"]') && !!document.querySelector('[data-budget-ledger]')");
  await snap("07-memory");

  if (process.env.AEGIS_VISUAL_REVIEW) {
    await cdp.evalJs("document.querySelector('[data-budget-ledger]').scrollIntoView({block:'center'})");
    await snap("18-budget");
    await cdp.evalJs("document.querySelector('[data-view-panel=memory]').scrollTop = 0");
  }

  // 7. Command palette
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK", modifiers: 2, windowsVirtualKeyCode: 75 });
  await cdp.waitFor("!!document.querySelector('[data-command-panel]')");
  await snap("08-command-palette", [[1280, 800]]);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.waitFor("!document.querySelector('[data-command-panel]')");

  // 8. Settings modal
  await clickConsole(cdp, '[data-action="open-settings"]');
  await cdp.waitFor("!!document.querySelector('[data-settings-dialog]')");
  await snap("09-settings");
  await cdp.evalJs("document.querySelector('[aria-label=\"关闭设置\"]')?.click()");
  await cdp.waitFor("!document.querySelector('[data-settings-dialog]')");

  // 9. Audit log drawer
  await clickConsole(cdp, '[data-action="open-audit-log"]');
  await cdp.waitFor("!!document.querySelector('[data-audit-log-drawer]')");
  await snap("10-audit-drawer", [[1280, 800]]);
  await cdp.evalJs("document.querySelector('[data-action=\"close-audit-log\"]')?.click()");
  await cdp.waitFor("!document.querySelector('[data-audit-log-drawer]')");

  const manifest = {
    label,
    commit: headSha,
    capturedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      sqlite: process.versions.sqlite,
      browser: browserVersion.product,
    },
    syntheticFixture: {
      wikiPages: 4,
      localOnlyPages: 1,
      cognitiveItems: seedItems.length,
      title48CjkLength: Array.from(title48Cjk).length,
      wikiProposals: 2,
      dueReminders: 1,
      budgetMu: { limitMu: 5_000_000, settledMu: 1_200_000, boundMu: 50_000, heldMu: 50_000 },
    },
    shotCount: shots.length,
    shots,
  };
  writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ status: "PASS", label, commit: headSha, shotCount: shots.length, outDir,
    overflows: shots.filter((s) => s.overflow > 0).map((s) => ({ name: s.name, overflow: s.overflow })) }));
} finally {
  await browser?.close();
  await fixture?.close();
  await fake.stop();
  await rmDirWithRetry(root);
}
