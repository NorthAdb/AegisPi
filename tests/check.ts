// Short local selections. Full acceptance stays with the stage and CI controllers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

export const checks = {
  quick: ["基础检查 · 分层、命令行、测试报告与数据披露边界",
    "tests/check-infrastructure.ts",
    "tests/v4/run-g04-cli-boundary.ts", "tests/v4/run-vault-privacy.ts"],
  access: ["权限 · SDK、信任档、Vault 授权和模型披露",
    "tests/v3/run-sdk-compat.ts", "tests/v3/run-trust-profile-and-vault-writer.ts",
    "tests/v4/run-vault-ledger.ts", "tests/v4/run-cognitive-disclosure.ts"],
  inbox: ["收件箱 · 批量投递、归档与崩溃恢复",
    "tests/v3/run-capture-batch.ts", "evals/v4-m2/run-e01-intake.ts", "tests/v3/run-cognitive-pipeline.ts"],
  search: ["检索 · 分词、搜索窗口、索引和引用",
    "tests/v4/run-wiki-terms.ts", "tests/v4/run-wiki-window.ts", "tests/v4/run-archive-window.ts",
    "tests/v4/run-wiki-index.ts", "tests/v4/run-wiki-refresh.ts", "tests/v4/run-wiki-references.ts"],
  wiki: ["知识库 · 提案、证据、审阅和写入恢复",
    "evals/v4-m2/run-b03-core.ts", "tests/v4/run-m2-evidence.ts", "tests/v4/run-m2-decisions.ts",
    "tests/v4/run-m2-recovery.ts", "tests/v4/run-m2-compile-recovery.ts"],
  research: ["研究 · 引用、隔离、运行与恢复",
    "tests/v4/run-m3-evidence.ts", "tests/v4/run-m3-isolation.ts", "tests/v4/run-m3-runtime.ts",
    "tests/v4/run-m3-recovery.ts"],
  follow: ["关注 · 复查证据、投影、调度和恢复",
    "tests/v4/run-m4-evidence.ts", "tests/v4/run-m4-projection.ts", "tests/v4/run-m4-runtime.ts",
    "tests/v4/run-m4-recovery.ts"],
  review: ["终审回归 · 文档、重试、多源引用和预算",
    "tests/v4/run-pilot.ts", "tests/v4/run-rc3.ts", "tests/v4/run-rc4.ts", "tests/v4/run-rc5.ts", "tests/v4/run-rc6.ts"],
  browser: ["浏览器 · 检索与跨阶段交互（先构建 web）",
    "tests/v4/run-g05-browser-e2e.ts", "tests/v4/run-v4-integration.ts --views"],
  docker: ["容器 · 两套资源回收与隔离（需 Docker 和本机基础镜像）",
    "tests/week2/run-docker-lifecycle.ts", "tests/stage3/run-docker-cleanup.ts"],
  watchdog: ["循环熔断 · 全部功能与配对性能（空闲时单独执行）", "tests/stage3/run-watchdog.ts"],
} as const;

if (import.meta.main) {
  const [key, flag, ...extra] = process.argv.slice(2);
  if (!key) {
    console.log("node tests/check.ts <组名> 查看命令，追加 --run 串行执行。");
    for (const [name, [label]] of Object.entries(checks)) console.log(name.padEnd(12), label);
  } else {
    assert(Object.hasOwn(checks, key) && (!flag || flag === "--run") && !extra.length, "请运行 node tests/check.ts 查看用法");
    const [label, ...commands] = checks[key as keyof typeof checks];
    console.log(label);
    if (flag) assert.equal(process.version, "v22.23.5");
    for (const command of commands) {
      console.log("node " + command);
      if (!flag) continue;
      const args = command.split(" ");
      assert(existsSync(args[0]!), "请从仓库根目录执行");
      const start = performance.now();
      const result = spawnSync(process.execPath, args, { stdio: "inherit", windowsHide: true });
      if (result.error) throw result.error;
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      if (result.status !== 0) {
        console.error(`失败 · ${command} · ${seconds}s · ${result.signal ?? result.status}`);
        process.exitCode = result.status ?? 1;
        break;
      }
      console.log(`通过 · ${command} · ${seconds}s`);
    }
  }
}
