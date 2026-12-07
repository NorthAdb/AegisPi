# AegisPi v3 · GPT 开发与验收交接指南（5 批次派发手册）

> [!NOTE]
> **历史归档文档**：Batch 1–5（`TB-V3-0` 至 `TB-V3-4`）已全部实施签收并发布 `v3.0.0`（`73477cd`），后续 `v3.1` / `v3.1.1` 也已完成交付。本文件仅保留作为工程追溯档案，切勿按下方历史提示词重复从头实施。最新状态请见 [v3.0 收官验收表](audit/V3-FINAL-ACCEPTANCE.md) 与 [v3.1 验收报告](audit/V3.1-ACCEPTANCE.md)。

本手册将 AegisPi v3 工程实现收敛为 **5 个独立可验收的完整批次（1 份任务书 = 1 个实施批次）**。你只需按顺序向 GPT（Codex / GPT-5.x）发送 **5 次任务派发**，每批跑通验收并签收后再进入下一批。

---

## 一、5 批次实施总览（1 任务书 = 1 批次）

| 批次 | 对应任务书 | 交付目标 | 预计周期 | 核心签收门禁 |
| :--- | :--- | :--- | :--- | :--- |
| **Batch 1** | [TB-V3-0 · 防腐蚀加固与 Linux CI 底座](taskbooks/TB-V3-0-FOUNDATION-AND-LINUX-CI.md) | 显式锁定 `chord`/`pi-telemetry@1.6.0`、`src/runtime/pi-sdk/` 防腐蚀层与单层流管道、`test:sdk-compat` 4 项金丝雀探针、跨平台凭据库（Win DPAPI + Linux AES-256-GCM）、Linux 启停/测试辅助与 `.github/workflows/ci.yml` | 3–4 天 | `typecheck` + `web build` + `test:sdk-compat` + `run-cross-platform-credentials` + `week1/week2` 全绿 + Linux CI 3 Job 全绿 |
| **Batch 2** | [TB-V3-1 · 非对称边界松绑与 Obsidian 原子写器](taskbooks/TB-V3-1-TRUST-PROFILE-AND-VAULT-WRITER.md) | `trustProfile: standard\|strict`、`vaultRoot`（`<Vault>/AegisWiki/`）根级信任与免重启热加载、免 Docker 原子 Markdown 写器（`raw/` 硬只读 + V03 `_conflicts/` 冲突保留）、设置页折叠高级连接器 | 4–5 天 | `strict` 历史回归 100% 绿；`standard` 无 Docker、改笔记 0 弹窗、Path Jail 与 `_conflicts/` 双端全通 |
| **Batch 3** | [TB-V3-2 · 批投递 + 三段式消化 + LLM Wiki 闭环](taskbooks/TB-V3-2-COGNITIVE-PIPELINE-AND-WIKI-LOOP.md) | 治理库 `v18->v19` 迁移（配对备份/回滚）、`capture.ts` 微信批粘贴 + 64KB 正文抽取 + `raw/` 归档、`pi-durable` `cognitive-pipeline.ts`（Triage/Critique/跨库冲突/Wiki Diff 与双断点强杀续跑）、收件箱与 Vault 前端升级 | 6–7 天 | `v19` 迁移/回滚 + 批粘贴 + 双断点强杀 0 卡死 + `CONFLICT_SAVED` + 收件箱 E2E 全绿 |
| **Batch 4** | [TB-V3-3 · 定制早报 + Grok 联动 + 哨兵 + 夜间 Lint](taskbooks/TB-V3-3-RADAR-GROK-SENTINEL-LINT.md) | 纯 TS RSS/Atom 解析器、`rss_feed_delta`/`web_content_delta` 0 Token 预检、定制早报、Grok Bot 云边联动（模式 A 只读 IMAP / 模式 B 直贴 / 模式 C 焦点词）、语义网页哨兵、夜间 Wiki `Lint` 与前端雷达/Lint/成本视图 | 5–6 天 | 无变化源 0 Token 跳过 + Grok 双路径融合 + 哨兵告警联动待办 + 夜间 Lint 4 类问题全检出 |
| **Batch 5** | [TB-V3-4 · 三合一量化评测与春招对外收口](taskbooks/TB-V3-4-BENCHMARK-AND-RELEASE.md) | `evals/cognitive-bench/`（轴 A 真模型与 `conv.fork()` A/B、轴 B 10 注入攻防、轴 C 5 故障注入并接入 CI）、脱敏基准报告、重写 `README.md`（挂 Linux CI 绿徽章）、3 分钟演示脚本与 `v2 -> v3` 切换准备 | 4–5 天 | `eval:cognitive-bench:ci` 全绿 + 轴 A 真实跑分落库 + Win/Linux CI 全绿 + 零敏感信息 |

---

## 二、通用 GPT 派发提示词模板（每批只需替换 `{{BATCH_NO}}` 和 `{{TASKBOOK_PATH}}`）

```markdown
你正在接手开源项目 AegisPi（`v3` 分支）的工程开发与验收工作。请严格按以下规范执行，严禁缩减范围、跳过测试、弱化安全校验或绕过架构约束。

### 1. 动手前必读文件
请先完整阅读以下 4 份仓库内文件：
1. `AGENTS.md`（最高优先级工程铁律）
2. `docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md`（v3 架构裁决）
3. `docs/v3/AEGISPI-V3-MASTER-BLUEPRINT.md`（全局架构总蓝图）
4. 本次指定任务书：`{{TASKBOOK_PATH}}`

### 2. 本次开发任务
- **完整实施 Batch {{BATCH_NO}}**（即 `{{TASKBOOK_PATH}}` 中的全部工作项、新增测试与静态门禁）；
- 严禁跨阶段提前做后续任务书的功能，也不要顺手重构无关历史代码。

### 3. 绝对不可违背的工程红线
1. **工具链与 TypeScript**：锁定 Node `22.23.5`（Windows 本机若存在 `D:\AegisPi\tools\node-v22.23.5\node.exe` 优先显式使用）与 npm `10.9.9`；所有直接依赖禁止 `^`/`~`，严禁升级 `@earendil-works/pi-*@1.6.0` 或引入 `@earendil-works/chord` 应用层；后端遵守 Node 22 原生可擦除 TypeScript（相对导入必须带 `.ts` 扩展名）。
2. **四层单向依赖与单点 Pi SDK 边界**：严格保持 `src/web/` (L4) -> `src/runtime/` (L3) -> `src/capabilities/` (L2) -> `src/governance/` (L1)；全仓仅 `src/runtime/` 允许导入 `@earendil-works/*`；v3 新运行期编排须经 `src/runtime/pi-sdk/` 与独立模块，**严禁继续往 `src/runtime/harness.ts` 或 `src/runtime/extensions/aegis-policy.ts` 堆业务胶水**；严禁修改冻结文件 `src/governance/approvals.ts` 与 `src/governance/effects.ts`。
3. **业务数据 100% 宿主自持**：全部 v3 长期业务资产（Obsidian Markdown 与 `aegis-gov.sqlite`）100% 归宿主持有，严禁写入 `pi-durable.sqlite` 私有文档。
4. **安全、跨平台与公开仓库底线**：保持 Windows + Linux 双端兼容；严禁削弱 Path Jail、防 SSRF、13 类提示词注入扫描、微美元三池预算、Watchdog 或 `strict` 档历史 66 套回归套件；严禁在任何代码、测试夹具、文档或提交信息中写入 `.env`、真实密钥、个人隐私或本机绝对路径。

### 4. 开发节奏与验收交付要求
1. **先报实施计划再编码**：先简洁列出本次要新建/修改的文件清单、核心接口设计与验收路径，随后按任务书中的工作项顺序连续完成实施（可在本地按工作项节奏分 1–3 个干净提交，或合并为本批次清晰提交）。
2. **亲自跑通全部验收命令**：必须真实执行 `{{TASKBOOK_PATH}}` 底部「统一验收命令与签收标准」列出的每一条命令。遇失败必须定位根因修复，严禁注释/跳过断言。
3. **结构化诚实汇报**（未执行的项必须标 `NOT_RUN`）：
   - 改动文件清单（每文件一句话职责）；
   - 工程红线自检（四层依赖、`pi-sdk` 边界、冻结文件未改、跨平台兼容、零敏感信息）；
   - 实测验收证据表（精确命令、Node/SQLite 版本、退出码与脱敏摘要）；
   - `git status --short`、`git diff --stat` 与建议提交信息（除非我明确要求，不要主动 `git push`）。
```

---

## 三、第 1 批（Batch 1 · `TB-V3-0`）即用启动提示词

直接复制发给 GPT 即可一口气完成整个 Stage 0：

```markdown
你正在接手 AegisPi（`v3` 分支）的工程实施。请先完整阅读 `AGENTS.md`、`docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md`、`docs/v3/AEGISPI-V3-MASTER-BLUEPRINT.md` 以及 `docs/v3/taskbooks/TB-V3-0-FOUNDATION-AND-LINUX-CI.md`。

本次任务：**完整实施 Batch 1（`TB-V3-0` 全量工作项 1–3：依赖锁定与 `src/runtime/pi-sdk/` 防腐蚀层 + `test:sdk-compat` 4 项金丝雀探针 + 跨平台凭据库/Linux 启停/测试辅助 + `.github/workflows/ci.yml`）**，不要跨做 `TB-V3-1` 及后续功能。

核心红线：
1. 使用锁定 Node `22.23.5`（Windows 若存在 `D:\AegisPi\tools\node-v22.23.5\node.exe` 优先显式使用）与 npm `10.9.9`；显式锁定 `@earendil-works/chord` 与 `@earendil-works/pi-telemetry` 为 `"1.6.0"`（无 `^`/`~`），同步刷新 `package-lock.json`、`docs/v2/dependency-integrity.json` 及 `tests/stage3/run-all.ts` 中的根锁/清单哈希与 Linux `npmCli` 路径兼容。
2. 保持四层单向依赖（L1 `src/governance/` 严禁向上 import `src/runtime/`），扩展 `checkLayerBoundary()` 拦截 `src/runtime/` 外一切 `@earendil-works/*` 导入；收敛 `models.ts` 与 `model-stream-secrets.ts` 双重 `stream.push`/`stream.end` monkey-patch 至 `src/runtime/pi-sdk/stream-pipeline.ts`；严禁修改 `src/governance/approvals.ts`、`src/governance/effects.ts`，严禁向 `harness.ts` 堆业务逻辑。
3. 跨平台凭据库保留 Windows DPAPI 零退化，Linux 采用 Node 原生 `AES-256-GCM`（`0o600` 权限，支持 `AEGISPI_MASTER_KEY` / `$XDG_CONFIG_HOME/aegis-pi/master.key` / `.env` 注入）；测试套件抽离 `tests/fakes/platform-helpers.ts` 替换裸 `Stop-Process`/`msedge` 且不改任何安全/恢复语义断言。
4. 按 `TB-V3-0` 要求上线 `.github/workflows/ci.yml`（`ubuntu-latest` 锁定 Node `22.23.5` 的 3-Job CI）并输出脱敏验收记录 `docs/v3/audit/TB-V3-0-ACCEPTANCE.md`。

完成后必须亲自执行 `TB-V3-0` 底部全部验收命令（`npm run typecheck`、web `tsc` + `build`、`npm run test:sdk-compat`、`node tests/v3/run-cross-platform-credentials.ts`、`node tests/week1/run-all.ts`、`node tests/week2/run-all.ts`），附真实命令、Node/SQLite 版本、退出码与脱敏输出摘要；不要主动 `git push`，等我验收签收。
```
