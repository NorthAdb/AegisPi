# AegisPi v3 · GPT 开发与验收交接指南（分阶段/分批次派发手册）

本手册用于将 AegisPi v3 工程实现按 **5 个阶段、13 个高内聚批次** 稳步交接给 GPT（Codex / GPT-5.x）实施，避免一次性上下文爆炸或大 Diff 失控。

---

## 一、全周期 5 阶段 × 13 批次派发总览

> **建议节奏**：每次只向 GPT 派发 **1 个批次（1 Batch = 1 个独立干净的 Commit + 1 份实测验收证据）**。上一个批次跑通门禁并经你确认后再派发下一批次。

| 阶段 | 任务书 | 批次 ID | 批次主题 | 预计工作量 | 核心验收命令 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Stage 0** | [TB-V3-0](taskbooks/TB-V3-0-FOUNDATION-AND-LINUX-CI.md) | **`B0.1`** | 依赖显式锁定 + `src/runtime/pi-sdk/` 防腐蚀层 + `test:sdk-compat` 4 项金丝雀探针 | 1–1.5 天 | `npm run typecheck && npm run test:sdk-compat && node tests/week1/run-all.ts` |
| **Stage 0** | [TB-V3-0](taskbooks/TB-V3-0-FOUNDATION-AND-LINUX-CI.md) | **`B0.2`** | 跨平台凭据保管（Win DPAPI + Linux AES-256-GCM）+ Linux 启停 + 测试跨平台辅助 | 1–1.5 天 | `npm run typecheck && node tests/v3/run-cross-platform-credentials.ts && node tests/week2/run-all.ts` |
| **Stage 0** | [TB-V3-0](taskbooks/TB-V3-0-FOUNDATION-AND-LINUX-CI.md) | **`B0.3`** | `.github/workflows/ci.yml`（Ubuntu Linux 3-Job CI）上线与 Stage 0 签收 | 0.5–1 天 | Win 本机全绿 + GitHub Actions `ubuntu-latest` 3 Job 全绿 |
| **Stage 1** | [TB-V3-1](taskbooks/TB-V3-1-TRUST-PROFILE-AND-VAULT-WRITER.md) | **`B1.1`** | `trustProfile: standard\|strict` + `vaultRoot` 根级信任与免重启热加载 | 1.5–2 天 | `npm run typecheck && node tests/v3/run-trust-profile-hot-reload.ts` |
| **Stage 1** | [TB-V3-1](taskbooks/TB-V3-1-TRUST-PROFILE-AND-VAULT-WRITER.md) | **`B1.2`** | 免 Docker 原子 Markdown 写器 + `raw/` 硬只读 + V03 `_conflicts/` + 设置页高级连接器折叠 | 1.5–2 天 | `npm run build --prefix web && node tests/v3/run-trust-profile-and-vault-writer.ts` |
| **Stage 2** | [TB-V3-2](taskbooks/TB-V3-2-COGNITIVE-PIPELINE-AND-WIKI-LOOP.md) | **`B2.1`** | 治理库 `v18->v19` 迁移（含配对备份/回滚）+ `capture.ts` 微信批粘贴 + 64KB 正文抽取 + `raw/` 归档 | 2 天 | `node tests/v3/run-db-v19-migration.ts && node tests/v3/run-capture-batch.ts` |
| **Stage 2** | [TB-V3-2](taskbooks/TB-V3-2-COGNITIVE-PIPELINE-AND-WIKI-LOOP.md) | **`B2.2`** | `wiki-store.ts` + `pi-durable` `cognitive-pipeline.ts`（Triage/Critique/跨库冲突/Wiki Diff）与强杀续跑 | 2–2.5 天 | `node tests/v3/run-cognitive-pipeline.ts`（含双断点强杀 + `CONFLICT_SAVED`） |
| **Stage 2** | [TB-V3-2](taskbooks/TB-V3-2-COGNITIVE-PIPELINE-AND-WIKI-LOOP.md) | **`B2.3`** | v3 HTTP/SSE API + 收件箱 Batch Drop Box / 消化卡 / Wiki Diff 卡 + Vault 浏览升级 | 2 天 | `npm run build --prefix web && node tests/v3/run-inbox-e2e.ts` |
| **Stage 3** | [TB-V3-3](taskbooks/TB-V3-3-RADAR-GROK-SENTINEL-LINT.md) | **`B3.1`** | 纯 TS RSS/Atom 解析器 + `rss_feed_delta`/`web_content_delta` 0 Token 预检 + 定制早报引擎 | 1.5–2 天 | `node tests/v3/run-rss-and-briefing.ts` |
| **Stage 3** | [TB-V3-3](taskbooks/TB-V3-3-RADAR-GROK-SENTINEL-LINT.md) | **`B3.2`** | Grok Bot 云边早报联动（模式 A 只读 IMAP / 模式 B 直贴 / 模式 C 焦点词）+ 语义网页哨兵 | 2 天 | `node tests/v3/run-radar-grok-sentinel.ts` |
| **Stage 3** | [TB-V3-3](taskbooks/TB-V3-3-RADAR-GROK-SENTINEL-LINT.md) | **`B3.3`** | 夜间 Wiki `Lint`（复接 `dreaming.ts`）+ 前端雷达/哨兵/Lint/缓存成本视图升级 | 1.5–2 天 | `npm run build --prefix web && node tests/v3/run-wiki-lint.ts` |
| **Stage 4** | [TB-V3-4](taskbooks/TB-V3-4-BENCHMARK-AND-RELEASE.md) | **`B4.1`** | `evals/cognitive-bench/` 三合一量化评测（轴 A 真模型 + 轴 B 10 注入 + 轴 C 5 故障）与 CI 接入 | 2–2.5 天 | `npm run eval:cognitive-bench:ci`（+ 本地 `eval:cognitive-bench:live`） |
| **Stage 4** | [TB-V3-4](taskbooks/TB-V3-4-BENCHMARK-AND-RELEASE.md) | **`B4.2`** | 双端全量验收、重写 `README.md`、3 分钟演示脚本与 `v2 -> v3` 默认分支切换准备 | 1.5–2 天 | 全量 Win + Linux CI 绿灯 + 脱敏扫描 0 命中 |

---

## 二、通用 GPT 派发提示词模板（复制替换 `{{...}}` 即可直接发送）

```markdown
你正在接手开源项目 **AegisPi**（`v3` 分支）的工程开发与验收工作。请严格按以下规范执行，严禁擅自缩减范围、跳过测试、弱化安全校验或绕过架构约束。

### 1. 先读必读上下文（动手改代码前必须完整阅读）
1. `AGENTS.md`（最高优先级工程铁律）
2. `docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md`（v3 架构裁决）
3. `docs/v3/AEGISPI-V3-MASTER-BLUEPRINT.md`（全局架构总蓝图）
4. 本次指定任务书：`{{TASKBOOK_PATH}}` 中的 **批次 `{{BATCH_ID}}`**

### 2. 本次开发任务
- **执行目标**：完整落地 `{{TASKBOOK_PATH}}` 中 **批次 `{{BATCH_ID}}`** 定义的全部功能、单测/集成测试与静态检查项。
- **范围边界**：只做批次 `{{BATCH_ID}}` 范围内的改动，不要顺手跨批次实现后续阶段功能，也不要重构无关旧文件。

### 3. 绝对不可违背的工程红线
1. **工具链与 TypeScript**：
   - 锁定 Node `22.23.5`（Windows 若存在 `D:\AegisPi\tools\node-v22.23.5\node.exe` 优先显式使用）与 npm `10.9.9`；
   - 所有直接依赖严禁 `^` / `~`，严禁升级 `@earendil-works/pi-*@1.6.0` 或引入 `@earendil-works/chord` 应用层；
   - 后端使用 Node 22 原生可擦除 TypeScript（相对导入必须带 `.ts` 扩展名，满足 `allowImportingTsExtensions`、`verbatimModuleSyntax`、`erasableSyntaxOnly`）。
2. **四层单向依赖与单点 Pi SDK 防腐蚀边界**：
   - 严格保持 `src/web/` (L4) -> `src/runtime/` (L3) -> `src/capabilities/` (L2) -> `src/governance/` (L1)；
   - 全仓仅 `src/runtime/` 允许导入 `@earendil-works/*`；
   - v3 新增运行期逻辑须走 `src/runtime/pi-sdk/` 与独立模块，**严禁继续往 `src/runtime/harness.ts` 或 `src/runtime/extensions/aegis-policy.ts` 单体中堆业务胶水**；
   - 严禁修改冻结文件 `src/governance/approvals.ts` 与 `src/governance/effects.ts`。
3. **业务数据 100% 宿主自持**：
   - 全部 v3 长期资产（Obsidian Markdown 与 `aegis-gov.sqlite`）100% 归宿主持有，严禁写入 `pi-durable.sqlite` 私有文档。
4. **安全与跨平台底线**：
   - 保持 Windows + Linux 双端兼容；
   - 严禁削弱 Path Jail、防 SSRF、13 类提示词注入扫描、微美元三池预算、Watchdog 或 `strict` 档历史 66 套回归能力；
   - 本仓库公开：严禁在任何代码、测试、文档或提交信息中写入 `.env`、真实密钥、个人隐私数据或本机绝对路径（如 `C:\Users\...` / `d:\...`）。

### 4. 工作流与交付验收要求
1. **先给简短实施方案再写代码**：先列出本批次要新建/修改的文件清单、关键接口签名与潜在风险点，确认无冲突后立即实施。
2. **真跑全量验收命令**：修改完成后，亲自运行本批次任务书列出的**每一条验收命令**（以及 `npm run typecheck`、前端改动时加跑 `npx --prefix web tsc -p web/tsconfig.json --noEmit` 和 `npm run build --prefix web`）。若遇报错，必须定位根因修复，严禁注释/跳过失败断言。
3. **结构化交付汇报（诚实证据）**：完成后按以下格式汇报，未实际执行的命令明确标注 `NOT_RUN`：
   - **改动清单**：每个新建/修改文件的一句话职责说明；
   - **架构与红线自检**：逐项确认四层依赖、`pi-sdk` 边界、`approvals/effects` 未修改、跨平台兼容与零敏感信息；
   - **实测验收证据表**：每条命令的精确命令、Node/SQLite 版本、退出码与关键输出摘要（脱敏）；
   - **Git 状态与建议提交信息**：展示 `git status --short` 与 `git diff --stat`，给出 1 条规范 commit message（除非我明确要求，否则不要主动 `git push`）。
```

---

## 三、首战即用：Stage 0 · 批次 `B0.1` 派发提示词

直接复制下方内容给 GPT，即可启动 v3 第一棒：

```markdown
请先完整阅读 `AGENTS.md`、`docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md`、`docs/v3/AEGISPI-V3-MASTER-BLUEPRINT.md` 以及 `docs/v3/taskbooks/TB-V3-0-FOUNDATION-AND-LINUX-CI.md`。

本次任务：**仅实施 `TB-V3-0` 的批次 `B0.1`（依赖显式锁定、`src/runtime/pi-sdk/` 薄适配层与单层流管道、`test:sdk-compat` 4 项金丝雀探针）**，不要跨做 `B0.2` 或 `B0.3`。

执行红线：
1. 锁定 Node `22.23.5`（Windows 本机若存在 `D:\AegisPi\tools\node-v22.23.5\node.exe` 请显式使用）与 npm `10.9.9`；新增声明的 `@earendil-works/chord` 与 `@earendil-works/pi-telemetry` 必须精确锁定 `"1.6.0"`（禁止 `^`/`~`），并同步刷新 `package-lock.json`、`docs/v2/dependency-integrity.json` 及 `tests/stage3/run-all.ts` 中的根锁/清单 SHA-256 与 Linux `npmCli` 路径兼容。
2. `checkLayerBoundary()` 扩展为拦截 `src/runtime/` 外对 `@earendil-works/*`（含 `chord`、`pi-telemetry`）的一切导入；L1 `src/governance/` 严禁向上 import `src/runtime/`（`recovery.ts` 保持由上层注入回调）。
3. 将 `src/runtime/models.ts` 与 `src/runtime/model-stream-secrets.ts` 的双重 `stream.push`/`stream.end` monkey-patch 收敛至 `src/runtime/pi-sdk/stream-pipeline.ts` 单层封装；不要修改 `src/governance/approvals.ts`、`src/governance/effects.ts`，不要向 `harness.ts` 堆业务胶水。
4. 新增 `tests/v3/run-sdk-compat.ts` 与 `"test:sdk-compat"` 脚本，串联 S1–S5 与 4 项内部假设金丝雀探针（`"pi.durable.phase"` WeakMap 身份、`pi.signal.*` memo 结构、`ProviderDoc.sessionId` fork、`pi-ai` wire 字段）。

完成后必须亲自运行以下验收命令并附真实退出码与脱敏输出摘要：
- `npm run typecheck`
- `npm run test:sdk-compat`
- `node tests/week1/run-all.ts`
- `git diff --stat` 与 `git status --short`

不要主动 `git push`，完成后等我审核签收再推进 `B0.2`。
```
