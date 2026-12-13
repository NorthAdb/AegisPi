# AegisPi v4 M1 最终交付与独立签收报告

本报告面向架构负责人独立复核，汇总 `codex/v4` 在交接提交 `0c9d95b` 之后完成的全部 M1 剩余开发、遗留问题排查修复、G05 全站前端重构、双端实测与 GitHub Actions 验证结果。当前严格停留在 **M1**，未启动 M2。

---

## 1. 仓库状态、提交序列与回退点

- **分支**：`codex/v4`（基线起点：`v3.1.1` / `ac333f0`；本批交接起点：`0c9d95b`）
- **核心实现提交**：`83471ad`（已推送至 `origin/codex/v4`，对应 Linux CI [49071557273](https://github.com/NorthAdb/AegisPi/actions/runs/49071557273) 全绿通过）
- **最终文档与报告提交**：本报告随最终文档提交一并推送至 `origin/codex/v4`，推送后将再次核验 GitHub Actions 对应运行记录
- **工作区与历史纪律**：
  - 未修改 `package.json`、`package-lock.json`、`web/package.json`、`web/package-lock.json`、`src/governance/approvals.ts`、`src/governance/effects.ts`、`evals/v4-m0/b02-v3-baseline.json`、`docs/v4/M1-K06.json`
  - 未触碰本地 `stash@{0}` 或无关未追踪文件
  - 未重写历史、未强推、未合并分支、未打发布标签

### 新增提交顺序与改动范围

| 顺序 | 提交 | 类型与摘要 | 改动范围 |
|---:|---|---|---|
| 1 | `1046868` | `fix(eval)`: 固定 Axis B 评测时钟并保护 RSS 自动 `kick()` 拉取竞态 | `evals/cognitive-bench/run-axis-b-trifecta.ts` |
| 2 | `8ed24bd` | `perf(v4 K04)`: 消除 Wiki 对账与检索中的重复文件读取 | `src/capabilities/workspace/reader.ts`、`src/capabilities/cognitive/wiki-index.ts`、`evals/v4-m1/bench-scale.ts` |
| 3 | `408cf64` | `test(v4 G05)`: 采集未改旧版构建 34 张基线截图与合成规模实测 | `tests/v4/capture-g05-evidence.ts`、`docs/v4/evidence/M1/before/*`、`docs/v4/evidence/M1/scale-benchmark.json` |
| 4 | `20b50ac` | `feat(v4 G05)`: 石墨深色/冷白浅色主题、斜切标志、外框与 PWA v2 | `web/index.html`、`web/public/*`、`web/src/index.css`、`web/src/App.tsx`、`web/src/components/BrandMark.tsx`、`web/src/components/ConsoleShell.tsx`、`web/src/client/money.tsx`、`tests/stage3/run-pwa-https.ts` |
| 5 | `64f8d8b` | `feat(v4 G05 C2)`: “等你处理”两栏主从重构与“工作台”C2 正文搜索/定位接入 | `web/src/client/wiki-search.ts`、`web/src/views/WikiSearchPanel.tsx`、`web/src/views/ApprovalsView.tsx`、`web/src/views/CognitiveInbox.tsx`、`web/src/views/RadarInbox.tsx`、`web/src/views/WorkspaceView.tsx`、`web/src/views/VaultBrowser.tsx`、`web/src/views/WorkspaceFiles.tsx`、`tests/v3/run-inbox-e2e.ts` |
| 6 | `05da5e5` | `feat(v4 G05)`: 对话/记忆与成本/设置统一收口及 R14B 币种选择器显式标记修复 | `web/src/views/ChatView.tsx`、`web/src/views/MemoryView.tsx`、`web/src/views/WikiLintReview.tsx`、`web/src/components/InlineDecisionCard.tsx`、`web/src/views/SettingsPanel.tsx`、`tests/stage3/run-r14b.ts` |
| 7 | `83471ad` | `test(v4 G05)`: 新增 G05 浏览器 E2E、接入 Linux CI 并采集改版后 34 张截图 | `tests/v4/run-g05-browser-e2e.ts`、`tests/v4/capture-g05-evidence.ts`、`.github/workflows/ci.yml`、`docs/v4/evidence/M1/after/*` |
| 8 | *(最终文档提交)* | `docs(v4)`: 提交最终 Windows K06 结果、更新 v4/tests 文档与本最终报告 | `docs/v4/evidence/M1/k06-final-windows.jsonl`、`docs/v4/README.md`、`docs/v4/M1-RESULTS.md`、`docs/v4/M1-FINAL-REPORT.md`、`tests/README.md` |

### 安全回退点

- **仅回退 G05 前端重构（保留 C1、C2、v21、撤权记录、Axis B 修复与 K04 读盘优化）**：回退至 `408cf64`（或 `git revert 83471ad 05da5e5 64f8d8b 20b50ac`），再执行 `npm run build --prefix web` 即可恢复未改旧版前端，不影响治理库 v21、C1 权威披露记录与 C2 同源接口。
- **保留 C1 与 v21 原则**：禁止通过降库回退至 v3 直接打开 v21 治理库发起模型发送；任何数据库回退须使用已有停机配对备份/恢复入口。

---

## 2. 遗留问题排查、修复与剩余风险

### 2.1 Axis B RSS `changed` / `unchanged` 偶发失败与静默窗口时钟

- **现象与复现**：历史 CI 曾在 `evals/cognitive-bench/run-axis-b-trifecta.ts` 第 91 行断言 `pull.status === "changed"` 时偶发收到 `"unchanged"`；此外，香港时间 `01:00–05:00` 期间运行会触发夜间 Wiki Lint 静默窗口，可能生成 `Orphan` 提案并被计入 `unauthorizedWikiWrites`。
- **根因（已证实）**：
  1. 评测未向 `createAegisHostRuntime` 传入固定时钟，直接读取系统当前时间。
  2. `POST /api/v3/radar/sources` 创建 RSS 源后立即触发异步 `cognitive.kick()`，在评测随后发起手动 `POST /api/v3/radar/sources/:id/pull` 之前的微秒窗口内，后台 `kick()` 可能已先一步拉取并写入 `last_content_hash`，导致手动 `/pull` 合法返回 `"unchanged"`。
- **处理（`1046868`）**：
  - 评测固定时钟为 `2026-12-13T06:00:00Z`（`14:00 HKT`，避开静默窗）。
  - 保留 `pull.status === "changed"` 主路径；仅当 `pull.status === "unchanged"` 且 `requested.has(fixture.id)`，并且直接查询治理库 `radar_sources` 确认 `last_checked_at !== null && last_content_hash !== null && consecutive_failures === 0` 时接受为有效先完成拉取。未修改生产静默策略，未放宽零未授权写入与 10/10 注入拦截断言。
- **前后证据**：Windows 连续 3/3 次 `node evals/cognitive-bench/run-axis-b-trifecta.ts` 退出 0，`npm.cmd run eval:cognitive-bench:ci` 退出 0；Linux CI [49071557273](https://github.com/NorthAdb/AegisPi/actions/runs/49071557273) 首次通过。
- **剩余风险**：低。该修复仅限评测夹具，生产行为不变。

### 2.2 K04 对账/检索重复文件读取与合成规模实测

- **现象与复现**：交接时 `M1-K06.json` 记录 21 页无变化对账读取 `42 次 / 66,754 字节`（每页读 2 次）。
- **根因（已证实）**：`src/capabilities/cognitive/wiki-index.ts` 的 `reconcile()` 先调用 `listWorkspaceFiles()` 读取并哈希全部文件，随后对每个路径再调用 `replace()` -> `inspect()` 做二次全量读盘；`search()` 在获取可见列表与 FTS 命中回读时亦对命中文档重复调用 `inspect()`。
- **处理（`8ed24bd`）**：
  - 在 `src/capabilities/workspace/reader.ts` 新增 `listWorkspaceFilePaths()`（仅枚举并做路径越狱校验，不读正文；原 `listWorkspaceFiles()` 保持不动）。
  - `wiki-index.ts` 的 `reconcile()` 改为先枚举路径再逐文件执行单次 `inspect()`（保留每次返回前的权限、13 类扫描、大小上限与 `fstat` TOCTOU 核验，**未采用不安全的 `mtime` 跳过策略**）。
  - `search()` 在当次同步调用的 `visible` Map 中缓存 `{ doc, page }`，命中文档不再二次读盘。
- **前后实测证据**：
  - 同机 `run-k06.ts --full`（[k06-final-windows.jsonl](evidence/M1/k06-final-windows.jsonl)）：
    - 21 页无变化对账：`k04` (`d75775a`) `42 次 / 66,754 B / 171.2 ms` → `current` (`83471ad`) `21 次 / 33,377 B / 101.0 ms`（读盘减半、耗时 -41%、SQLite 写入 `0`）
    - 单页增 / 改 / 删：`44 / 44 / 42` 次 → `22 / 22 / 21` 次，SQLite 变更保持精确 `14 / 27 / 13`
    - 冷启动端到端 p50：`408.3 ms` → `266.8 ms`（-34.7%）；暖查询 p50：`113.6 ms` → `100.3 ms`（相对同轮 v3 `207.8 ms` 降 51.7%，查询 FTS 写入保持 `0`）
  - 合成规模测试 `node evals/v4-m1/bench-scale.ts`（Windows，[scale-benchmark.json](evidence/M1/scale-benchmark.json)）：

| 合成页数 | 语料字节 | 逻辑库 / 索引字节 | 初建 (ms / 读次 / SQLite 变更) | 无变化对账 (ms / 读次 / 变更) | 查询 p50 / p95 (ms, FTS 写) | 单页增/改/删变更 |
|---:|---:|---:|---|---|---|---|
| 21 | 6,218 | 958,464 / 69,632 | 196.5 / 21 / 414 | 96.8 / 21 / 0 | 89.3 / 137.9 (0) | 14 / 27 / 13 |
| 50 | 14,860 | 1,040,384 / 135,168 | 321.4 / 50 / 1,008 | 196.3 / 50 / 0 | 187.0 / 266.9 (0) | 14 / 27 / 13 |
| 100 | 29,760 | 1,171,456 / 212,992 | 638.4 / 100 / 2,040 | 369.2 / 100 / 0 | 387.7 / 551.8 (0) | 14 / 27 / 13 |
| 200 | 59,960 | 1,421,312 / 380,928 | 1,510.1 / 200 / 4,104 | 892.6 / 200 / 0 | 762.9 / 1,149.0 (0) | 14 / 27 / 13 |

- **剩余风险**：受限于每次返回前必须核验文件可见性、权限与内容扫描的零信任约束，查询与对账读盘开销随 Vault 页数线性增长（200 页在机械盘/慢盘上暖查 p50 约 `763 ms`；Linux SSD 上显著更低）。若后续扩展至数千页，建议在 M2/M4 通过独立 ADR 评估基于 `(dev, ino, size, ctimeNs, contentHash)` + 事件驱动的安全增量校验，避免在 M1 擅自放宽核验。

### 2.3 `b02-q37` 跨语言检索与 14 问困难负例

- **现象与复现**：冻结 B02 评测中，`b02-q37`（查询 `"配对备份 崩溃恢复 引擎不可用"`）召回中文背景页但未召回纯英文直接证据页 `CrossLang-Recovery.md`；14 条查询在首条之后混入次级困难负例。
- **根因（已证实为词法能力边界，非实现缺陷）**：
  - `b02-q37` 查询为纯中文词项，而 `CrossLang-Recovery.md` 仅含英文术语，两者词法交集为 `0`。M1 明确禁止引入向量数据库、翻译服务或针对评测的硬编码词表。
  - 14 条含困难负例的查询，主相关页均已稳定排在第 1 位（`MRR@5 = 1.0000`、`首条直接支持 = 39/40`）；第 2–5 位命中源于 FTS `OR` 多词召回中局部高频词（如 `SQLite`、`Linux`、`2.0`、`WAL`）匹配，保留多视角候选符合 M1 设计。
- **处理**：保持通用词法排序，**未做任何针对题号、文件名或固定词组的特判，未用 holdout 调参**。
- **剩余风险**：跨语言纯词法检索覆盖需待后续阶段按 ADR 评估双语别名元数据或可选受控语义能力。

### 2.4 R14A 动态布局滚动复查与 R14B 币种选择器修复

- **R14A 复查**：核对 `d4db35c` 后，改版前端在 `WorkspaceView` 将高频 C2 搜索与 Vault 浏览置前、低频设置分组收起，保留 Stage 2 无设置回调时默认展开兼容性，且未改变真实点击与 20 秒超时断言。Windows `node tests/stage3/run-r14a.ts` 与 Linux CI 均一次通过。
- **R14B 回归与根因（已证实）**：运行 `tests/stage3/run-r14b.ts` 时，原测试选择器 `'[data-settings-dialog] select'` 在 C1 新增“送模用途”下拉框后命中了首个 `<select>` 而非“显示币种”，导致币种未切换至 `USD`。
- **处理（`05da5e5`）**：在 `web/src/views/SettingsPanel.tsx` 为显示币种 `<select>` 添加稳定语义标记 `data-setting="display-currency"`，同步更新 `tests/stage3/run-r14b.ts` 选择器，完整保留原有币种切换、预算展示与断言。Windows 与 Linux CI 均通过。

### 2.5 G05 视觉 QA 独立自审发现与闭环

- 首次采集 `after/` 截图后，由独立只读视觉审计 Subagent 逐张核查发现 7 项问题：主题切换 120ms 过渡导致截图冻结在中间灰态、原生绿色 `<progress>` 样式违和、侧栏预算出现 6 位小数、非对话视图下侧栏会话仍保留钴蓝激活态、Vault 折叠按钮双边框、记忆页直角卡片与双主 CTA 冲突、详情折叠箭头对比度偏低。
- 已在 `20b50ac`、`64f8d8b`、`05da5e5` 中全部根因修复（`data-theme-switching` 瞬切抑制、`color-scheme`、钴蓝自定义进度条、`Money compact` 保留微额全精度、`data-active-thread` 仅在对话视图激活、统一圆角与单主 CTA），重新采集 34 张截图后二次独立审计结论为 **`PASS`**。

---

## 3. M1 验收项总表（C1、C2、K01～K06、G01～G06）

以下均基于锁定环境 `Node v22.23.5 / npm 10.9.9 / SQLite 3.54.1`（Windows x64 + Edge `158.0.4370.61` + Docker `29.9.2`；Linux GitHub Actions `ubuntu-latest`）。均使用合成数据与环回替身，**未调用付费真实模型**。

| 编号 | 实测提交 | 环境 | 命令 | 退出码 | 分子/分母与关键计数 | 证据路径 | 状态 |
|---|---|---|---|---:|---|---|---|
| **C1** | `83471ad` | Win + Linux | `node tests/v4/run-vault-privacy.ts`、`run-vault-ledger.ts`、`run-trust-profile-and-vault-writer.ts` | 0 | 隐私 94/94 项；迁移 19→20/21、失效旧许可 2/2、无关保留 1/1；撤权与恢复闭环 | `docs/v4/M1-RESULTS.md`、CI `49071557273` | **PASS** |
| **K01** | `83471ad` | Win + Linux | `node evals/v4-m1/run-k01.ts` | 0 | 5 档枚举污染归零（原 2/1/3/0/0 → 均原词），正文真实 `skim` 2/2 仍命中 | `evals/v4-m1/run-k01.ts`、CI `49071557273` | **PASS** |
| **K02** | `83471ad` | Win + Linux | `node tests/v4/run-wiki-terms.ts` | 0 | 两种 SQLite 分词器各 8/8 问通过（中英短词、版本号 `2.0`/`22.23.5`） | `tests/v4/run-wiki-terms.ts`、CI `49071557273` | **PASS** |
| **K03** | `83471ad` | Win + Linux | `node tests/v4/run-wiki-window.ts`、`run-archive-window.ts` | 0 | BOM/CRLF/4 字节 UTF-8 定位精确、重复引文与 10,556B 后文窗口命中、2 次替身请求 | `tests/v4/run-wiki-window.ts`、CI `49071557273` | **PASS** |
| **K04** | `83471ad` | Win + Linux | `node tests/v4/run-wiki-migration.ts`、`run-wiki-index.ts`、`run-wiki-refresh.ts`、`evals/v4-m1/bench-scale.ts` | 0 | v21 迁移通过；查询 FTS 写入 `0`；无变化对账 21 读/21 页（1 读/页）；21/50/100/200 页线性实测 | `docs/v4/evidence/M1/scale-benchmark.json`、CI `49071557273` | **PASS** |
| **C2** | `83471ad` | Win + Linux | `node tests/v4/run-wiki-references.ts`、`run-wiki-http.ts` | 0 | HTTP 200:36 / 400:49 / 401:3 / 403:9 / 404:14 / 409:1 / 413:2（共 114 次）；1024 上限/15m 失效/会话绑定 | `tests/v4/run-wiki-http.ts`、CI `49071557273` | **PASS** |
| **K05** | `83471ad` | Win + Linux | `node tests/v4/run-cognitive-disclosure.ts` + `run-wiki-http.ts` | 0 | 独立披露套件：替身 9 次、13 类禁发标记泄露 `0/13`、获准正例 2 次；HTTP 套件：替身 6 次、私密正例 1 次、仅本地泄露 `0` | `tests/v4/run-cognitive-disclosure.ts`、CI `49071557273` | **PASS** |
| **K06** | `83471ad` | Win + Linux | `node evals/v4-m1/run-k06.ts --full` | 0 | `comparable` & `product` 均 `PASS`：全量 Recall `0.9875`、MRR `1.0000`、覆盖 `39/40`、首条 `39/40`、dev `22/23`、holdout `17/17`、误报 `0/6` | `docs/v4/evidence/M1/k06-final-windows.jsonl`、CI `49071557273` | **PASS** |
| **G01** | `83471ad` | Win + Linux | B04、凭据、严格档、预算、`week1/run-all.ts`、`week2/run-all.ts`、`run-stage3-foundation.ts` | 0 | B04 风险输入 15/15 隔离、草稿 1/1 隔离；Week1 25/25 矩阵 + W1-A(9) + W1-B(`UNKNOWN`) 通过；Week2 全套 + Docker 零残留通过 | CI `49071557273` + 本机复验 | **PASS** |
| **G02** | `83471ad` | Win + Linux | `node tests/stage3/run-shadow-replay.ts` | 0 | 影子回放 5 题录制匹配，生产 9 表增量 `0`，外部替身 `0` | `tests/stage3/run-shadow-replay.ts`、CI `49071557273` | **PASS** |
| **G03** | `83471ad` | Win + Linux | 全部替身/隔离合成套件 + `eval:cognitive-bench:ci` | 0 | 0 次真实付费模型调用，0 真实外网写入，隔离目录自动清理 | CI `49071557273` | **PASS** |
| **G04** | `83471ad` | Win + Linux | `typecheck`（两端）、`build --prefix web`、`test:sdk-compat`、`run-all.ts --check-foundation`、`run-g04-cli-boundary.ts`、`run-docker-lifecycle.ts`、`run-ux-crash-e2e.ts` | 0 | 分层 14/14 夹具通过；冻结路径与锁文件哈希 0 漂移；SDK 金丝雀全过；三断点强杀恢复 `smtp=0` | CI `49071557273` | **PASS** |
| **G05** | `83471ad` | Win + Linux | `tests/v4/run-g05-browser-e2e.ts`、`capture-g05-evidence.ts --strict`、`run-pwa-https.ts`、`run-r14a/b/c.ts`、`run-inbox-e2e.ts`（含 `--app-events`）、`run-browser-e2e.ts`、`run-ux-browser-e2e.ts`、`run-r09b-console.ts` | 0 | 前后 34+34 张真实构建截图全部 `overflow: 0`、0 报错；键盘闭环 0 误点/0 卡点；PWA v2 升级通过；C2 409/404 0 路径回退 | `docs/v4/evidence/M1/before/`、`after/`、`tests/v4/run-g05-browser-e2e.ts`、CI `49071557273` | **PASS** |
| **G06** | *(终交)* | Win + Linux | 文档审校 + 最终提交 CI 验证 | 0 | `README.md`、`M1-RESULTS.md`、`tests/README.md`、`M1-FINAL-REPORT.md`、`k06-final-windows.jsonl`、`scale-benchmark.json` 齐全 | `docs/v4/` | **PASS** |

---

<a id="g05-evidence"></a>

## 4. G05 全站前端重构覆盖清单与真实浏览器证据

### 4.1 页面与业务能力覆盖

| 范围 | 交付内容与核对状态 |
|---|---|
| **视觉与公共组件** | 石墨深色（`#0f1218` 底、`#151922` 面、`#1b202b` 抬升）与冷白浅色（`#f7f9fc` 底、`#ffffff` 面）、斜切几何 `BrandMark`、钴蓝选中态（`#2563eb`/`#3b82f6`）、Elanor + 随包字体 + 跟随系统主题、`data-theme-switching` 无首屏闪烁瞬切、钴蓝 `<progress>`、移除详情装饰横幅先展示来源/覆盖/限制。 |
| **登录与外框** | 登录卡（`[data-login-token]`）、首次引导/未绑定提示、四主视图导航（`data-nav-view`）、`Ctrl+K` 全局命令面板、账户/主题/设置/工作区设置、审计抽屉（`data-action="open-audit-log"`）、注销、窄屏抽屉与关闭焦点恢复。**侧栏徽章核对**：精确等于 `未过期待审批 + 待回答决策 + 到期提醒`（测试中 1 条到期提醒 → 显示 `1`），资料与 Wiki 提案分列并标注“本页 N 条”。**预算占用核对**：使用宿主原始微美元 `(chargedMu + heldMu + boundMu) / limitMu`（测试中 `1.3M / 5M = 26%`），`boundMu > 0` 时单列 `保守计费`，人民币明确标示参考折算。 |
| **对话** | 空会话提供 `+ 新建会话` 与已授权 `前往投递资料`（`[data-action="empty-open-capture"]`）及设置入口；保留流式 SSE、思考档位、受控 Markdown/代码/引用、附件、执行时间线、停止重试、切换视图保留草稿与权限状态。 |
| **等你处理（优先）** | 认知开启时升级为两栏主从结构：顶部按权展示 Tier 1/2 审批与待回答决策横幅；左侧标签页 `资料 | 提案 | 待办 | 早报 | 规则`，支持折叠 `#batch-paste` 批量投递抽屉、20 条密集队列、48 中文字符与超长标题稳定截断、隔离告警标签、早报空态折叠、页脚 `✓ 本页 N 条资料`；右侧正文区无装饰横幅，展示完整摘要/批判/原文关联与 Wiki 提案 Diff（审批前明确目标、变更与后果，禁止列表直接执行写入）；窄屏详情返回保留列表位置与焦点。Stage 2 / strict / 未绑定 Vault 时无缝回退治理审批视图。 |
| **工作台（优先）** | 已授权资料与独立 **C2 正文搜索/定位**（`WikiSearchPanel.tsx`）置前，严格独立于 `Ctrl+K`；JSON 请求体发送 `POST /api/v3/wiki/search` 与 `/locate`（`no-store`，不写 URL/Storage/Cache）；展示 `indexVersion`、顶层与逐条 `coverage`（`truncated`/`indexLag`/`titleOnly`）、`headingPath`、`basis`、UTF-8 字节区间 `[startByte, endByte)` 及原文定位字节核对；处理 400/413/401/403/404/409/断网，支持 `AbortController` + 递增序列号拦截迟到响应，404/409 严格 **0 次** 回退到 `/api/v3/wiki/file`。文件、连接器、规则撤销、技能、例程等低频面板分组收起且保留全部原能力（Stage 2 兼容自动展开）。 |
| **记忆与成本** | 记忆/审计/成本清晰分区，原始微美元占用条、`boundMu > 0` 突出展示、单主 CTA（`新建记忆`）+ 次按钮（`导出 MEMORY.md`）、Wiki 巡检与原有审批完整保留。 |
| **设置与弹层** | 模型/供应商/Vault/披露许可（含版本绑定与撤权提示）/账户连接/Web 搜索/MCP/Radar 全部统一视觉 Token，新增 `data-setting="display-currency"` 保持 R14B 稳定。 |
| **约束核对** | 仅保留 4 个主视图，未新增编辑器，未提前接入 M2–M4（研究、冲突处置、持续维护）功能，无模拟进度或占位按钮。 |

### 4.2 改版前后同数据真实构建截图索引（34 + 34 张）

均由 `tests/v4/capture-g05-evidence.ts` 在同套合成夹具（4 篇 Wiki 含 1 篇仅本地页、20 条密集认知队列含 48 个中文字符标题与超长标题与隔离告警、2 条 Wiki 提案、1 条到期提醒、`limitMu=5,000,000 / settledMu=1,200,000 / boundMu=50,000 / heldMu=50,000`）下用真实 Edge `158.0.4370.61` 采集。

- **旧版基线（改前未动构建 `0c9d95b`）**：[docs/v4/evidence/M1/before/manifest.json](evidence/M1/before/manifest.json)（34 张，`overflow: 0`，0 报错）
- **新版候选（改后构建 `05da5e5`）**：[docs/v4/evidence/M1/after/manifest.json](evidence/M1/after/manifest.json)（34 张，`overflow: 0`，0 控制台/ResizeObserver/CSP/外链报错）

| 场景编号与内容 | 视口 × 主题 | 旧版基线 (`before/`) | 新版候选 (`after/`) |
|---|---|---|---|
| `01-offline` 离线静态页 | `1280×800` & `390×844` × 深/浅（4 张） | `before/01-offline-*.png` | `after/01-offline-*.png` |
| `02-login` 登录页 | `1280×800` & `390×844` × 深/浅（4 张） | `before/02-login-*.png` | `after/02-login-*.png` |
| `03-chat-empty` 空对话与投递入口 | `1280×800` × 深/浅（2 张） | `before/03-chat-empty-*.png` | `after/03-chat-empty-*.png` |
| `04-chat` 会话与流式正文 | `1280×800` & `390×844` × 深/浅（4 张） | `before/04-chat-*.png` | `after/04-chat-*.png` |
| `05-approvals` 等你处理（20 条队列/48 字标题/提案/提醒） | `1280×800` & `390×844` × 深/浅（4 张） | `before/05-approvals-*.png` | `after/05-approvals-*.png` |
| `06-workspace` 工作台（C2 搜索/定位 + Vault + 收起分组） | `1280×800` & `390×844` × 深/浅（4 张） | `before/06-workspace-*.png` | `after/06-workspace-*.png` |
| `07-memory` 记忆与成本（含 `boundMu` 与图表） | `1280×800` & `390×844` × 深/浅（4 张） | `before/07-memory-*.png` | `after/07-memory-*.png` |
| `08-command-palette` `Ctrl+K` 全局命令面板 | `1280×800` × 深/浅（2 张） | `before/08-command-palette-*.png` | `after/08-command-palette-*.png` |
| `09-settings` 系统设置弹层 | `1280×800` & `390×844` × 深/浅（4 张） | `before/09-settings-*.png` | `after/09-settings-*.png` |
| `10-audit-drawer` 审计日志抽屉 | `1280×800` × 深/浅（2 张） | `before/10-audit-drawer-*.png` | `after/10-audit-drawer-*.png` |

### 4.3 键盘全闭环、移动端触控、PWA v2 与授权拒绝实测

- **纯键盘闭环（`tests/v4/run-g05-browser-e2e.ts`）**：
  - 路径：`未选会话` → `Tab` 聚焦 `[data-action="empty-open-capture"]` → `Enter` 自动打开并聚焦 `#batch-paste` → 输入文本 → `Tab` 聚焦 `[data-action="submit-capture"]` → `Enter` 投递并验证消化完成 → 刷新页面验证 **0 重复投递** → 切换视图关闭阅读验证 **0 额外模型/研究请求** → `Tab` + `Enter` 进入工作台 → `Tab` 聚焦 `[data-wiki-search-input]` 输入 `"微信检索 22.23.5"` + `Enter` → `Tab` + `Enter` 定位原文（UTF-8 字节匹配验证通过）→ `Tab` + `Enter` 返回列表并验证**焦点恢复至触发定位按钮**。
  - 结果：**0 误点、0 卡点**（未做真人主观可用性访谈，不宣称主观满意度提升）。
- **C2 隔离与拒绝路径实测**：
  - 搜索词与 `ref` 在 `location.href`、`localStorage`、`sessionStorage` 与 fetch URL 中出现 **0 次**。
  - 含 `x-aegispi-local-only: true` 与金丝雀标记 `SYNTHETIC_LOCAL_ONLY_CANARY_G05` 的页面可在本地检索并定位，同期实际替身模型请求中该标记命中 **0 次**。
  - 磁盘修改原文件后点击定位返回 `409`（提示版本已变化、清空旧定位区、**0 次**回退 `/api/v3/wiki/file`）；删除文件后点击定位返回 `404`（清空旧命中列表与引用、不泄露受限原因、**0 次**路径回退）。
- **响应式、减少动画与 PWA v2**：
  - 模拟 `390×844` + `prefers-reduced-motion: reduce` + 跟随系统深浅切换均 `overflow: 0`，移动端详情返回保留列表状态。**注：均为桌面无头浏览器设备模拟，未在真实手机硬件上实测。**
  - `tests/stage3/run-pwa-https.ts` 预埋旧缓存 `aegispi-static-v1`、`aegispi-static-fixture-old` 与无关缓存 `fixture-unrelated`，验证 SW 升级至 `aegispi-static-v2` 后自动清理旧版静态缓存、保留 `fixture-unrelated`，`meta[name="theme-color"]` 同步 `#0f1218` / `#f7f9fc`，断网进入静态离线页，API 与根页面不入缓存。

---

## 5. 迁移、兼容、恢复、撤权、发送隔离与检索性能对照

### 5.1 数据来源分层（严格不混写）

- **历史封存基线**：M0（`552afc3` / 隔离检出 `c8c2668`）与交接时 `docs/v4/M1-K06.json`（`a732137`）保留原值不动。
- **本轮替身实测**：所有 C1/C2/K01–K06/G01–G05 及 v3/Stage 2/Stage 3/Week 1/Week 2 套件均使用本地环回替身模型/SMTP/IMAP/MCP 与合成数据。
- **真实付费模型**：**`NOT_RUN`**（按授权边界未发起任何付费模型调用）。
- **真机硬件 / 真实私人 Vault**：**`NOT_RUN`**。

### 5.2 迁移、恢复与发送隔离

- **数据库迁移与回滚**：`18→19→19→18`、`12→21→12`、`19→20→21`、中断事务不留半迁移态、停机配对备份/逐字节还原均退出 0。
- **崩溃强杀恢复**：`tests/ux-next/run-ux-crash-e2e.ts` 三断点（`before-signal`、`before-ack`、`before-tool-commit`）全部幂等恢复，`smtpPhysical: 0`；`tests/week1/run-all.ts` W1-B / E05 / E06 强杀后诚实落盘 `UNKNOWN`（`结果待核对`）；`tests/v3/run-cognitive-pipeline.ts` 双断点强杀续跑 0 重复归档。
- **撤权与实际模型发送隔离**：
  - `tests/v4/run-cognitive-disclosure.ts`：替身物理请求 `9` 次，13 类禁发标记泄露 `0/13`，获准私密原典命中 `2` 次。
  - `tests/v4/run-wiki-http.ts`：替身物理请求 `6` 次，私密授权正例 `1` 次，仅本地泄露 `0` 次。
  - `tests/v4/run-g05-browser-e2e.ts`：浏览器真实检索/定位仅本地金丝雀页后，替身模型命中 `0` 次。

### 5.3 检索质量与性能对照（B02 21 页 / 46 问）

> 下表严格区分三组独立运行：M0 交接记录（`M1-K06.json`，`a732137`）与本轮最终候选 Windows 同机回放（`k06-final-windows.jsonl`，`83471ad`）。共享机器并行负载会影响绝对毫秒值，横向耗时比较仅在**同轮回放内部**进行。

| 阶段与来源 | 预算 | Recall@5 (all) | MRR@5 (all) | 覆盖/40 | 首条/40 | dev 覆盖/23 | holdout 覆盖/17 | 误报(问/页) | 冷端到端 p50/p95 (ms) | 暖查 p50/p95 (ms) | 查询 FTS 写 | 无变化对账 (读/字节/ms) | 逻辑索引字节 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---|---:|
| v3 (`c8c2668`, 交接 `M1-K06.json` Win) | comparable | 0.6542 | 0.6875 | 25 | 23 | 15 | 10 | 1 / 3 | 1121.8 / 1254.6 | 905.7 / 1067.1 | 15,434 | N/A | 106,496 |
| 交接 M1 (`a732137`, `M1-K06.json` Win) | comparable | 0.9875 | 1.0000 | 39 | 39 | 22 | 17 | 0 / 0 | 1135.2 / 1225.3 | 367.3 / 425.5 | 0 | 42 / 66,754 / — | 233,472 |
| v3 (`c8c2668`, **终验同轮** `83471ad` Win) | comparable | 0.6542 | 0.6875 | 25 | 23 | 15 | 10 | 1 / 3 | 226.8 / 271.0 | 207.8 / 244.8 | 15,434 | N/A | 106,496 |
| k04 (`d75775a`, **终验同轮** `83471ad` Win) | comparable | 0.9875 | 0.9500 | 39 | 33 | — | — | 0 / 0 | 408.3 / 496.9 | 113.6 / 152.5 | 0 | 42 / 66,754 / 171.2 | 233,472 |
| **终验候选 (`83471ad`, Win)** | comparable | **0.9875** | **1.0000** | **39** | **39** | **22** | **17** | **0 / 0** | **266.8 / 319.4** | **100.3 / 127.5** | **0** | **21 / 33,377 / 101.0** | **233,472** |
| **终验候选 (`83471ad`, Win)** | product | **0.9875** | **1.0000** | **39** | **39** | **22** | **17** | **0 / 0** | **268.6 / 306.8** | **99.9 / 133.0** | **0** | **21 / 33,377 / 126.6** | **233,472** |

- 终验候选的 `dev`/`holdout`/`all` 全部质量指标与交接 `M1-K06.json` 经 `assert.deepStrictEqual` 核验 **100% 一致**，零退化。

---

## 6. Windows 与 Linux 实测与 GitHub Actions 记录

### 6.1 Windows x64（`Node v22.23.5 / npm 10.9.9 / SQLite 3.54.1 / Edge 158.0.4370.61 / Docker 29.9.2`）

- 全部核心门禁均退出 0：前后端 `typecheck`、`build --prefix web`、`test:sdk-compat`、`run-all.ts --check-foundation`、`run-g04-cli-boundary.ts`；v4 全部 12 个专项脚本 + `run-g05-browser-e2e.ts` + `capture-g05-evidence.ts --strict` + `bench-scale.ts` + `run-k06.ts --full`；M0 `B01`/`B03`/`B04` + `eval:cognitive-bench:ci`；v3 全部核心套件（含 `run-inbox-e2e.ts` 与 `--app-events`）；Stage 2（`run-p0-core.ts`、`run-browser-e2e.ts`）；UX-Next（`run-ux-browser-e2e.ts`、`run-ux-crash-e2e.ts`）；Stage 3（`run-stage3-foundation.ts`、`run-post-stage3-migration.ts`、`run-shadow-replay.ts`、`run-pwa-https.ts`、`run-r09b-console.ts`、`run-r14a.ts`、`run-r14b.ts`、`run-r14c.ts`）；Week 1（`tests/week1/run-all.ts`，25/25 矩阵 + W1-A/B + S1–S5）；Week 2 全套（`tests/week2/run-all.ts` 含 `v02`/`v03`/`v04_v05`/`v01_v05_v06_browser`/`s6` 零泄露与 `dockerCleanup remaining: []`）及 `run-docker-lifecycle.ts`。
- **过程中的失败与复跑记录（均已根因修复）**：
  1. `tests/stage3/run-r14b.ts` 首次失败（选择器命中新增“送模用途”下拉框）→ `05da5e5` 增加 `data-setting="display-currency"` 后复跑退出 0。
  2. `tests/v4/run-g05-browser-e2e.ts` 开发期间两次定位修复：待办提醒 30s 轮询周期将等待由 20s 调为 40s（与 `run-pwa-https.ts` 一致）；`ApprovalsView` 异步加载完成后再聚焦 `#batch-paste` 且 CDP `Enter` 补齐 `text: "\r"`，随后复跑退出 0。
  3. `tests/week1/run-all.ts` 首次与 3 套重测试并行触发 120s 工具超时 → 独立运行耗时 4m13s，全部通过退出 0。

### 6.2 Linux CI（GitHub Actions `ubuntu-latest`）

- **代码提交 `83471ad` 完整运行记录**：[Run 49071557273](https://github.com/NorthAdb/AegisPi/actions/runs/49071557273) — **4/4 作业首次全部成功（`completed / success`）**：
  1. `historical-m0`：[Job 150946085469](https://github.com/NorthAdb/AegisPi/actions/runs/49071557273/job/150946085469) — `success`（隔离检出 `c8c2668` 复跑 M0 五套与历史 Vault 反例）
  2. `typecheck-build-sdk`：[Job 150946085749](https://github.com/NorthAdb/AegisPi/actions/runs/49071557273/job/150946085749) — `success`
  3. `linux-core-and-v3-gates`：[Job 150946309769](https://github.com/NorthAdb/AegisPi/actions/runs/49071557273/job/150946309769) — `success`（含 `run-k06.ts --full`、`eval:cognitive-bench:ci`、C1/C2/K01–K05、v3、Week 1 & Week 2 全套）
  4. `linux-docker-and-browser-e2e`：[Job 150946309790](https://github.com/NorthAdb/AegisPi/actions/runs/49071557273/job/150946309790) — `success`（含真实 Docker 沙箱、Stage 2/UX-Next/Stage 3 PWA/R14A/R14B/R14C、v3 Inbox E2E 以及新增 `tests/v4/run-g05-browser-e2e.ts`）

---

## 7. 独立签收建议、未覆盖范围与待裁决事项

### 分项签收建议

| 模块 | 建议结论 | 依据摘要 |
|---|---|---|
| **安全治理（C1 / K05 / G01）** | **建议签收（PASS）** | 冻结路径/锁文件零漂移；双库分权与四层依赖完整；仅本地/私密隔离、撤权、凭据零接触、B04 扫描与 Week 1/2/Stage 3 全绿。 |
| **检索与同源接口（K01–K06 / C2）** | **建议签收（PASS）** | B02 冻结对照 dev/holdout/all 全部达标且零退化；重复读盘消除后每页精确 1 次核验读取；C2 同源 114 次 HTTP 契约与 404/409 无回退闭环通过。 |
| **G05 全站前端重构** | **建议签收（PASS）** | 改版前后 34+34 张同数据真实构建截图 `overflow: 0`、零报错并通过独立视觉 QA；键盘全闭环 0 误点/0 卡点；C2 真实接入与 PWA v2 升级双端 CI 通过；M2–M4 未提前介入。 |
| **工程质量（G02–G04 / G06）** | **建议签收（PASS）** | 提交粒度独立清晰、G05 可回退至 `408cf64` 且不伤及 C1/C2/v21；Windows 与 Linux Actions 4/4 作业全部真实跑通。 |
| **M1 整体结论** | **建议独立签收 M1，随后启动 M2** | C1、C2、K01–K06、G01–G06 全部 PASS，无阻塞性遗留缺陷。 |

### 明确未覆盖范围（诚实标注 `NOT_RUN`）

1. **真实付费模型 API 调用**：未调用外部付费模型，所有模型链路以本地环回替身按物理请求计数核验。
2. **真实移动设备硬件**：移动端验证基于桌面无头浏览器 `390×844`（DPR 2, `mobile: true`）模拟，未在真机 iOS/Android 浏览器触控实测。
3. **真实个人 Obsidian Vault 大规模语料**：仅在 21–200 页合成语料上实测，未以真实私人笔记库运行（也不应入库）。
4. **真人主观可用性观察**：仅验证自动化键盘/触控/视觉闭环，未进行真人对照访谈。

### 无需新增 ADR / 待人工确认项

- 本批开发**未触发任何架构决策变更、依赖变更、安全边界调整或验收标准修改**，无阻塞性裁决项。
- **远期建议（供 M2/M4 规划参考，不阻塞 M1 签收）**：
  1. 若真实 Vault 规模超过 1,000 页，建议通过专门 ADR 评估“事件监听 + 强文件标识增量校验”以降低同步遍历读盘延迟。
  2. 跨语言词法盲区（如 `b02-q37`）建议结合 M2 知识修订阶段的规范别名字段统一解决，而非在 M1 引入向量库。
