// CI and local selections share the same commands.
import { publishCommandSummary, type Row } from "./support/ci-summary.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const v41Access = ["tests/runtime/v41-probe-a.ts", "tests/runtime/project-disclosure.ts",
  "tests/runtime/project-quote.ts", "tests/runtime/source-replay.ts",
  "tests/runtime/in-flight-revocation-batch1.ts",
  "tests/runtime/in-flight-revocation-batch2.ts",
  "tests/runtime/in-flight-revocation-batch3.ts"];
const v41Inbox = ["tests/inbox/material-search.ts", "tests/governance/project-store.ts", "tests/governance/project-http.ts",
  "tests/governance/project-sources.ts", "tests/inbox/project-events.ts", "tests/governance/project-match.ts",
  "tests/follow/project-watch.ts"];
const v41Search = ["tests/memory/v41-recall.ts", "tests/memory/v41-resident.ts"];
const v41Review = ["tests/governance/usage.ts", "tests/governance/usage-performance.ts",
  "tests/runtime/v41-probe-b.ts", "tests/runtime/first-chat-recovery.ts"];
const v41Browser = ["tests/browser/usage.ts", "tests/browser/manual-stop.ts", "tests/browser/projects.ts",
  "tests/browser/project-fallback.ts", "tests/inbox/supplement.ts", "tests/browser/settings-refresh.ts",
  "tests/browser/in-flight-revocation.ts"];

const storage = ["tests/governance/project-schema.ts", "tests/governance/installation.ts"];

const m6 = ["evals/v5-m6/files.ts","evals/v5-m6/repair.ts","evals/v5-m6/host.ts","evals/v5-m6/projects.ts"];
const m7 = ["evals/v5-m6/host.ts --long","evals/v5-m7/compact.ts","evals/v5-m7/compact-recovery.ts","evals/v5-m7/background.ts",
  "evals/v5-m7/host-recovery.ts","evals/v5-m7/joint-recovery.ts","evals/v5-m7/continuation.ts"];
const groups = {
  "v5-m7": ["项目长循环、停滞、轮次、压缩、后台隔离与失败恢复",...m7],
  "v5-m6": ["可信项目原生读改、命令回执与隔离前台",...m6],
  "v5-ci": ["v5 自足增量",
    "tests/runtime/work-baseline.ts", "tests/browser/launch-boundary.ts",
    "tests/browser/todo-draft.ts",
    "tests/browser/local-review.ts","tests/runtime/git-scale.ts","tests/runtime/writeback-races.ts",
    "tests/governance/file-history.ts","tests/governance/task-facts.ts","tests/runtime/unsent-recovery.ts","tests/runtime/text-continuation.ts","tests/governance/learning-note.ts","tests/browser/learning-note.ts","tests/governance/desktop-device.ts","tests/governance/desktop-shortcut.ts","tests/browser/desktop.ts",
    "evals/v5-m1/catalog.ts", "evals/v5-m1/open.ts", "evals/v5-m1/missing-price.ts","evals/v5-m1/wire.ts",
    "evals/v5-m2/admission.ts","evals/v5-m2/check.ts","evals/v5-m3/choices.ts",
    "evals/v5-m5/files.ts","evals/v5-m5/report.ts",...m6,...m7,
    "tests/runtime/pinned-cancellation.ts","tests/runtime/stream-recovery.ts","tests/runtime/mcp.ts",
    "tests/runtime/code-mode.ts","tests/security/tool-image-validation.ts","tests/governance/late-usage.ts",
    "tests/runtime/routines-worker.ts","tests/runtime/operator-workspace.ts"],
  "v5-m5": ["受管文件、对账和脚本隔离","evals/v5-m5/files.ts","evals/v5-m5/report.ts",
    "tests/runtime/code-mode.ts","tests/security/tool-image-validation.ts"],
  "v5-m3": ["治理结构、独立选择与原授权复核（隔离合成数据）",
    "tests/governance/project-schema.ts", "evals/v5-m3/choices.ts", "tests/runtime/in-flight-revocation-batch1.ts",
    "tests/runtime/in-flight-revocation-batch2.ts", "tests/runtime/in-flight-revocation-batch3.ts"],
  "v5-m2": ["前台单命令保护（隔离夹具，无模型或用户入口）",
    "evals/v5-m2/admission.ts", "evals/v5-m2/check.ts"],
  "v5-m1": ["v5 SDK 打开边界、计费与撤权",
    "evals/v5-m1/catalog.ts", "evals/v5-m1/open.ts", "evals/v5-m1/missing-price.ts", "evals/v5-m1/wire.ts",
    "tests/runtime/sdk-compat.ts", "tests/runtime/pinned-cancellation.ts",
    "tests/runtime/stream-recovery.ts", "tests/runtime/model-reload.ts",
    "tests/runtime/in-flight-revocation-batch1.ts", "tests/runtime/in-flight-revocation-batch2.ts",
    "tests/runtime/in-flight-revocation-batch3.ts", "tests/governance/storage-and-budget.ts"],
  "v5-m0": ["H1 合成任务及独立判题",
    "evals/v5-m0/tasks.ts"],
  v41: ["项目、授权与安装回归（完整 Git 历史，先构建 web，汇总所有失败）",
    ...v41Access, ...v41Inbox, ...v41Search, ...v41Review,
    ...storage,
    ...v41Browser],
  quick: ["基础检查 · 分层、命令行、测试报告与数据披露边界",
    "tests/check-infrastructure.ts",
    "tests/architecture/cli-boundary.ts", "tests/vault/privacy.ts"],
  access: ["权限 · SDK、工具、Vault 授权和模型披露",
    ...v41Access,
    "tests/runtime/sdk-compat.ts", "tests/security/trust-profile-and-vault-writer.ts",
    "tests/vault/ledger.ts", "tests/vault/cognitive-disclosure.ts"],
  inbox: ["收件箱 · 批量投递、归档与崩溃恢复",
    ...v41Inbox,
    "tests/inbox/capture-batch.ts", "evals/inbox/intake.ts", "tests/inbox/cognitive-pipeline.ts"],
  search: ["检索 · 分词、搜索窗口、索引和引用",
    ...v41Search,
    "tests/search/wiki-terms.ts", "tests/search/wiki-window.ts", "tests/search/archive-window.ts",
    "tests/search/wiki-index.ts", "tests/search/wiki-refresh.ts", "tests/search/wiki-references.ts"],
  wiki: ["知识库 · 提案、证据、审阅和写入恢复",
    "evals/wiki/proposal-core.ts", "tests/wiki/evidence.ts", "tests/wiki/approval.ts",
    "tests/wiki/publish-recovery.ts", "tests/wiki/compile-recovery.ts"],
  research: ["研究 · 引用、隔离、运行与恢复",
    "tests/research/storage.ts",
    "tests/research/evidence.ts", "tests/research/citations-and-sources.ts", "tests/research/isolation.ts", "tests/research/runtime.ts",
    "tests/research/recovery.ts"],
  follow: ["关注 · 复查证据、投影、调度和恢复",
    "tests/follow/paired.ts", "tests/follow/evidence.ts", "tests/follow/conditions.ts", "tests/follow/projection.ts", "tests/follow/runtime.ts",
    "tests/follow/recovery.ts"],
  review: ["跨功能回归 · 文档、重试、引用与预算（含浏览器）",
    ...v41Review,
    "tests/follow/document-and-watch.ts", "tests/inbox/long-text-retry.ts", "tests/security/document-scan.ts", "tests/research/citations-and-sources.ts", "tests/follow/conditions.ts", "tests/governance/dispatch-denial.ts",
    "tests/inbox/capture-batch.ts", "tests/wiki/evidence.ts", "tests/runtime/conversations.ts"],
  compatibility: ["跨平台兼容 · 存储、权限、检索与知识库（完整 Git 历史，汇总所有失败）",
    "tests/architecture/cli-boundary.ts",
    "tests/runtime/sdk-compat.ts",
    "tests/governance/cognitive-store.ts",
    ...storage,
    "tests/vault/ledger.ts",
    "tests/wiki/index-storage.ts",
    "tests/wiki/revisions.ts",
    "tests/wiki/revisions.ts --paired",
    "tests/vault/cognitive-disclosure.ts",
    "tests/inbox/capture-batch.ts",
    "tests/follow/radar-grok-sentinel.ts",
    "tests/suites/permissions.ts",
    "evals/retrieval/full.ts --full",
    "evals/wiki/proposal-review.ts",
    "tests/wiki/evidence.ts",
    "tests/wiki/proposal-http.ts",
    "tests/wiki/approval.ts",
    "tests/wiki/publish-recovery.ts",
    "tests/wiki/compile-recovery.ts",
    "tests/wiki/provenance.ts",
    "tests/wiki/lint-pagination.ts",
  ],
  browser: ["浏览器 · 检索与跨阶段交互（先构建 web）",
    ...v41Browser,
    "tests/browser/search-interactions.ts", "tests/research/comparison-browser.ts", "tests/suites/knowledge-workflows.ts --views"],
  docker: ["容器 · 两套资源回收与隔离（需 Docker 和本机基础镜像）",
    "tests/sandbox/lifecycle.ts", "tests/sandbox/cleanup-isolation.ts"],
  load: ["当前构建负载、取消、清理与长会话（需 Docker）", "tests/performance/stream-projection.ts", "tests/performance/session-audit.ts", "tests/performance/compare.ts"],
  watchdog: ["循环熔断 · 全部功能与配对性能（空闲时单独执行）", "tests/performance/watchdog.ts"],
} as const;

// Keep local compatibility intact. CI runs storage checks in both v41 jobs.
export const checks = {
  ...groups,
  "compatibility-ci": ["Windows CI 兼容检查（安装和项目结构由双端任务执行）",
    ...groups.compatibility.slice(1).filter(command => !storage.includes(command))],
} as const;

if (import.meta.main) {
  const [key, flag, ...extra] = process.argv.slice(2);
  if (!key) {
    console.log("node tests/check.ts <组名> 查看命令，追加 --run 串行执行。");
    for (const [name, [label]] of Object.entries(checks)) console.log(name.padEnd(12), label);
  } else {
    assert(Object.hasOwn(checks, key) && (!flag || flag === "--run") && !extra.length, "请运行 node tests/check.ts 查看用法");
    const [label, ...commands] = checks[key as keyof typeof checks];
    console.log(label, process.platform, `共 ${commands.length} 项`);
    assert.equal(new Set(commands).size, commands.length, "重复命令");
    if (flag) assert.equal(process.version, "v22.23.5");
    const results: Row[] = [];
    for (const command of commands) {
      console.log("node " + command);
      if (!flag) continue;
      const args = command.split(" ");
      const start = performance.now();
      const result = spawnSync(process.execPath, args, { stdio: "inherit", windowsHide: true });
      if (result.error) console.error(result.error.message);
      const durationMs = Math.round(performance.now() - start);
      const seconds = (durationMs / 1000).toFixed(1);
      results.push({ command, durationMs, status: result.status === 0 ? "PASS" : "FAIL" });
      if (result.status !== 0) {
        console.error(`失败 · ${command} · ${seconds}s · ${result.signal ?? result.status}`);
        process.exitCode = result.status ?? 1;
        if (key === "compatibility" || key === "compatibility-ci" || key === "v41") continue;
        break;
      }
      console.log(`通过 · ${command} · ${seconds}s`);
    }
    if (flag) {
      const passed = results.filter(row => row.status === "PASS").length;
      console.log(`通过 ${passed}/${commands.length}，失败 ${results.length - passed}，未运行 ${commands.length - results.length}`);
      for (const command of commands.slice(results.length))
        results.push({command,status:"NOT_RUN",durationMs:0});
      publishCommandSummary(results);
    }
  }
}
