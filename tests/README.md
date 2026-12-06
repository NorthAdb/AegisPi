# AegisPi v2 测试目录说明（`tests/`）

本目录覆盖 AegisPi v2 全部三个阶段（阶段一、阶段二、UX-Next 与阶段三）的自动化验收、契约探针、浏览器端到端（Edge CDP）、真实 Docker 沙箱流水线、崩溃强杀恢复与同机性能对照。

> **核心原则**：宿主进程、双 SQLite WAL 数据库、React 四视图、Microsoft Edge 浏览器与本机 Docker Desktop 均为**真实组件**；凡涉及外部计费或真实写入的远端服务（模型 API、SMTP、IMAP、GitHub MCP、外网下载源）一律由本机环回假替身（`tests/fakes/`）与私有隔离网络承载，并按替身独立落盘计数核验，避免误发真邮件或产生真实模型费用。

---

## 一、目录结构总览

```text
tests/
├── fakes/          # 本机环回测试替身（假模型、假 SMTP、假 IMAP、假 GitHub MCP、CONNECT 代理、自签 TLS）
├── stage3/         # 阶段三核心套件、十分钟端到端演示、同机性能对照与全局统一验收入口（run-all.ts）
├── stage2/         # 阶段二 P0 核心治理与四视图/窄屏浏览器 E2E 回归
├── ux-next/        # 流式体验、断线重同步、宿主并发与崩溃恢复回归
├── week1/          # [阶段三冻结] 阶段一第 1 周：Pi SDK S1–S5 契约、单次授权矩阵、预算与双库恢复
└── week2/          # [阶段三冻结] 阶段一第 2 周：只读连接器、V01–V06、S6 凭据零泄漏与 Edge/CLI 工具封装
```

> **历史回归边界**：v3 中 Week 1 和 Week 2 的安全与恢复断言沿用历史基线。[ADR-0008](../docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md) 授权跨平台测试辅助适配，[ADR-0009](../docs/adr/0009-week2-docker-test-lifecycle.md) 授权 Week 2 入口统一回收 Docker 资源。

---

## 二、各目录测试内容清单

### 1. `tests/fakes/`（本机可控替身与客户端）

| 文件 | 作用 |
| --- | --- |
| `client.ts` | 锁定工具链路径常量（`D:\AegisPi\tools\node-v22.23.5\node.exe`）与各假服务的启动/停止/统计客户端 |
| `fake-model-server.ts` | 本机 OpenAI/Pi 兼容假模型服务，支持脚本化流式分块、HTTP 503 注入、工具调用、屏障阻塞（`hold_then_text`）及物理请求持久计数 |
| `fake-smtp-server.ts` | 本机假 SMTP 服务，支持正常发送与 `hold_after_receive`（已物理落盘接收但故意不回 250 OK，用于测试强杀恢复出 `结果待核对`） |
| `fake-imap-server.ts` | 本机假 TLS IMAP 服务，统计 `EXAMINE`、`BODY.PEEK` 与非 PEEK 拉取，验证只读不改 `\Seen` 标志 |
| `fake-github-mcp-server.ts` | 本机假 GitHub MCP stdio 服务，支持工具列表漂移与调用次数落盘计数（C4 Pin 校验） |
| `fake-connect-proxy.ts` / `tls-cert.ts` | 假 HTTP CONNECT 代理与本机合成 TLS 证书生成 |

### 2. `tests/stage3/`（阶段三套件与总验收入口）

| 文件 | 测试内容 |
| --- | --- |
| `run-all.ts` | **全局统一验收入口**：串联静态门、阶段三套件、十分钟演示与历史回归，输出 `stage3-summary.json`。Week 2 子进程异常退出或未报告成功清理时，按本轮标签兜底回收 |
| `run-sdk-s3-probes.ts` | Pi Durable 1.6.0 阶段三 SDK 行为探针（强开重入、子会话归属、原子 fork、工具后终止） |
| `run-stage3-foundation.ts` | 阶段三底座：数据库迁移回滚、`prod`/`shadow`/`summary` 三预算池、控制台口令轮换撤销旧 Cookie/SSE、配对快照备份与防篡改核验 |
| `run-native-thinking.ts` | `R-02` / `R-03` 原生 `thinkingLevel` wire 校验、压缩/摘要强制 `off` 与双槽位无重启热切隔离 |
| `run-operator-workspace.ts` | `R-01B` 工作区配置、预算持久化、L1/L2 与工作区版本化送模授权及 Edge `390×844` 窄屏验收 |
| `run-todo-reminders.ts` | `R-04` 个人待办 30 秒到期主动提醒、CAS 防重、主体隔离、SSE 快照/增量与 `11 → 14 → 11` 配对回滚演练 |
| `run-pwa-https.ts` | `R-05` 本机 HTTPS 同源 PWA 静态壳（Edge 临时 SPKI + Node 请求级 `ca`）、`__Host-` Cookie、离线提示与仅静态缓存校验 |
| `run-post-stage3-migration.ts` | `R-05B` 通用配对备份迁移回滚脚本（覆盖 `12 → 14`、`14 → 15`、`15 → 16`、`16 → 17`、`17 → 18` 停机配对备份、向前迁移、`--restore-paired-backup` 逐字节还原与旧版冷启动演练） |
| `run-r08c-web.ts` / `run-r08c-chat.ts` / `run-r08c-conversations.ts` / `run-r08c-operations.ts` | `R-08C` 防 SSRF 联网抓取/搜索、安全 Markdown/重生成/压缩、会话命名/FTS5/导出、失效工作区降级与 `manage-local.ps1` 命名管道优雅停机/自启/轮转备份 |
| `run-r08d-attachments.ts` / `run-r08d-workspace.ts` / `run-r08d-mcp.ts` | `R-08D` 多模态图片与文档附件、工作台在线预览/下载/上传与目录点选、通用 C4 Pin 受控 stdio MCP（含 `fixtures/r08d-stdio.cjs`） |
| `run-r08e-cache-memory.ts` / `run-r08f-routines-worker.ts` | `R-08E` 缓存分级与命中率落账、流式跨分片脱敏、记忆新鲜度与 L0 状态；`R-08F` 例程失败去重与只读预检、后台 Worker 活态观测与工具级软中断 |
| `run-r09-code-mode.ts` / `run-r09-sdk-replay.ts` / `run-r09b-console.ts` | `R-09` 只读 QuickJS Code Mode 与零前缀抖动 MCP 编排、SDK 重放探针；`R-09B` 标签页安全草稿、修订冲突、表格排序筛选与内联 SVG 成本/缓存图表（Edge 桌面/窄屏浅深色） |
| `run-r14a.ts` / `run-r14b.ts` / `run-r14c.ts` / `run-r14c-tool-images.ts` | `R-14A` 工作区目录前缀与未授权降级、审计 `runId` 深链、记忆检索、侧栏与小图预览、`copy-token`；`R-14B` 人民币/美元预算、流式预留分离、附件延续重发与成本页图表；`R-14C` Windows Path Jail 加固、中文校准水位与翻页交接、只读 `trace.ts`、Dreaming 事实纪律与工具图片持久化前校验 |
| `elanor-browser-evidence.ts` / `probe-deepseek-image-live.ts` | 共用 Edge 浅/深色桌面与窄屏截图/零报错审计助手；DeepSeek V4.1 Flash 实图 wire 显式授权探针 |
| `run-sandbox-pipeline.ts` | 真实 Docker 两阶段沙箱（`acquisition -> execution`）：私有目的拦截、归档越界/软硬链/gzip 炸弹 6 项校验、无网执行、Host Oracle 拒伪造 `result.json`、超限硬杀、双断点 `Stop-Process -Force` 孤儿回收与 `0/0/0` 零残留 |
| `run-bg-worker.ts` | 后台 Worker 异步委派、真实 Docker 沙箱作业、三断点强杀幂等回流、受管文件导入（V03 冲突保护）与跨主体取消鉴权 |
| `run-shadow-replay.ts` | 影子分支回放与三断点强杀 `QUARANTINED`，验证九表生产增量、父会话、外部替身与预算全部零副作用 |
| `run-skill-candidates.ts` | `R-08` 技能候选提案、手动辅助起草与失效重验、3 组配对 A/B 影子回放（并发峰值 2）、并发晋升 `[200, 409]` CAS、人工晋升/回滚、来源撤权隐藏正文及 Edge `390×844` 窄屏验收 |
| `run-watchdog.ts` | `R-06` 滑窗/保目标结构指纹/连错熔断/双源进展与预算收敛校验，验证默认额外物理模型请求恒为 `0` 及可选事务外裁判与失败回退 |
| `run-dreaming.ts` | `R-07` 静默时段（含跨午夜与 DST）记忆整理、中文跨标题相似度、可恢复归档、L0 预算、增量巡检、默认零摘要与显式授权摘要提案、13 类隐私扫描、视图④新建与来源撤销联动（Edge `390×844`） |
| `run-demo-10min.ts` | **十分钟全链路演示**（真实 Edge `1280×800` + `390×844` + 真实 Docker）：A 前台流式/停止/纠偏/续跑 → B 后台沙箱 Worker + 工作区 + 邮件 → C 改稿保存 409 + 批准后 `Stop-Process -Force` 强杀重启展示 `结果待核对` → D 影子回放晋升/回滚 → E Watchdog → F 视图④记忆与失效刷新 |
| `demo-host-launcher.ts` | 演示与性能脚本共用的正式宿主子进程启动器（`AegisHostRuntime` + `startWebServer`） |
| `run-perf-compare.ts` | 同机性能对照脚本（对比基线 `d159900` 与当前候选：SQLite 冷暖打开、50 条历史裸 `fork`、后台负载首 token、两阶段沙箱暖启动 5 轮、Stage 2 浏览器核心指标） |
| `docker-test-cleanup.ts` | 按 `io.aegispi.stage3.installation` 标签清理阶段三残留资源 |

### 3. `tests/stage2/`（阶段二回归）

| 文件 | 测试内容 |
| --- | --- |
| `run-all.ts` | 阶段二汇总入口（锁校验、边界检查、`run-p0-core.ts`、`run-browser-e2e.ts`） |
| `run-p0-core.ts` | 阶段二 P0 核心治理：预算预留/结算、技能三级披露、30 秒幂等例程、C4 MCP Pin 校验、模型披露与撤权 |
| `run-browser-e2e.ts` | 真实 Edge 四视图交互、桌面/窄屏抽屉、审批改稿与草稿脏态拦截、首次引导配置、凭证轮换与记忆遗忘墓碑 |

### 4. `tests/ux-next/`（流式与崩溃体验回归）

| 文件 | 测试内容 |
| --- | --- |
| `run-sdk-ux-probes.ts` | SDK 流式与续跑探针 |
| `run-ux-host-suite.ts` | 宿主侧流式、工作回执、个人待办、SSE 断线重同步与代际轮换 |
| `run-ux-browser-e2e.ts` | 真实 Edge 桌面/窄屏审计抽屉、决策卡恢复、待办、人设保存与 `结果待核对` 恢复 |
| `run-ux-crash-e2e.ts` | 三处断点强杀（`before-signal` / `before-ack` / `before-tool-commit`）后的幂等恢复校验 |
| `run-audit-regressions.ts` | UX 审计缺陷定向治理回归 |

### 5. `tests/week1/` 与 `tests/week2/`（历史基线回归，阶段三冻结）

- **`tests/week1/`**：`run-sdk-contracts.ts`（S1–S5 契约）、`run-w1-a.ts` / `run-w1-b.ts`（审批/效应两次 CAS 与崩溃恢复）、`run-matrix.ts`（零信任权限矩阵）、`audit-regressions.ts`、`run-all.ts`。
- **`tests/week2/`**：`run-v02.ts`（只读连接器与脱敏）、`run-v03.ts`（受管工作区 Docker 导入与冲突保护）、`run-v04-v05.ts`（幂等入队与预算）、`run-v01-v06-browser.ts`（视图①与强杀恢复）、`run-s6.ts`（全库/WAL/日志/容器环境凭据零泄漏扫描）、`cli-helpers.ts`（无头 Edge CDP 启动器、端口分配与带重试目录清理）、`run-all.ts`。

---

## 三、Docker 镜像与临时容器机制

### 1. 依赖的 3 个本机镜像（均按 SHA-256 钉死，运行期 `--pull never`）

| 镜像 | 来源 | 用途 |
| --- | --- | --- |
| `node:22.23.5-bookworm-slim` | 官方基础镜像（`sha256:e9f565d3...`） | 基础镜像、只读导出器 `exporter`、演示/沙箱私有网假下载源 `fixtureServer` |
| `aegispi-stage3-acquisition:local` | [docker/acquisition/Dockerfile](../docker/acquisition/Dockerfile) | 受限获取镜像（低权限 `uid 999`，含 `downloader.mjs` 与 `proxy.mjs`，只下不执行） |
| `aegispi-stage3-execution:local` | [docker/execution/Dockerfile](../docker/execution/Dockerfile) | 无网执行镜像（低权限 `uid 999`，含 `runner.mjs`，`--network none` 运行） |

### 2. 两阶段沙箱容器生命周期（零常驻、零残留）

每次阶段三沙箱作业均按「**能联网的不能跑代码，能跑代码的不能联网**」拆为两个隔离阶段：
1. **Acquisition（获取阶段）**：创建内部隔离网 `internal` + 出口网 + `16 MB` `tmpfs` 内存卷 `output` → 启动保活容器 `holder`（`sleep 300`，防止 `tmpfs` 在写者退出瞬间被内核卸载）→ 启动唯一跨网白名单代理 `proxy` → 启动内网下载器 `worker` → 写者退出后用 `exporter` 只读导出并验签 → 立即销毁本阶段所有容器、卷与网络。
2. **Execution（执行阶段）**：宿主冻结只读输入目录 → 新建 `tmpfs` 内存卷 + `holder` + 完全断网容器 `worker`（`--network none`、只读根文件系统、`1 CPU / 192 MB / 48 PID`）→ `exporter` 只读导出 → 宿主机 Host Oracle 独立裁决哈希与退出码 → 按 `io.aegispi.stage3.installation` 标签清零全部资源（硬红线 `0/0/0`）。

### 3. Week 2 强杀测试后的资源回收

`npm run test:week2`、`node tests/week2/run-all.ts`、单独运行 V03 或 V01/V06 浏览器用例，以及 Stage 3 和 Linux CI，均使用同一个回收逻辑。每轮给作业容器、只读导出器和输出卷加上唯一的 `io.aegispi.test.week2-run` 标签。恢复断言与证据采集结束后，按该标签先删容器，再删卷，再复查。查询失败或复查仍有资源会使入口以非零状态退出。Week 2 总入口将结果写入 `week2-summary.json` 的 `dockerCleanup` 字段。

用 `node tests/week2/run-docker-lifecycle.ts` 验证资源归属、删除失败和重试。此前无标签的残留需要按确认过的容器 ID 和卷名定向回收。Docker 镜像可继续用于后续测试。

---

## 四、临时数据目录与磁盘介质约定

- **默认落盘位置**：阶段二/三全部非冻结测试入口在不传 `--data-dir` 时，默认通过 `mkdtempSync(path.join(tmpdir(), ...))` 在系统临时目录创建一次性沙箱数据目录，运行结束后自动清理，**不在仓库根目录留存 `.tmp-*` 文件**。
- **自定义目录**：所有 `run-*.ts` 入口均支持显式 `--data-dir <路径>`（例如指定到 `D:` 盘验证慢盘兼容性）与 `--evidence-dir <路径>`；传 `--keep-data` 可在结束后保留现场数据目录用于排障。
- **性能差异提示**：治理库 `aegis-gov.sqlite` 强制启用 `WAL + PRAGMA synchronous = FULL`。在 NVMe SSD 上单事务刷盘约 `0.5–1 ms`，在机械硬盘（HDD）上约 `40 ms`；测试默认使用系统盘临时目录可显著缩短全量回归耗时，而真实自用通过 `src/index.ts --data-dir` 可自由放置于任意盘符。

---

## 五、常用运行命令（Windows 锁定工具链）

所有命令均在仓库根目录使用锁定 Node `D:\AegisPi\tools\node-v22.23.5\node.exe` 执行：

```powershell
$NODE = "D:\AegisPi\tools\node-v22.23.5\node.exe"

# 1. 全量阶段三统一验收（8 静态门 + 33 阶段三套件 + 十分钟演示 + 8 历史回归）
& $NODE tests/stage3/run-all.ts --evidence-dir docs/v2/stage3-audit/evidence

# 2. 单独运行十分钟端到端演示（真实 Edge + 真实 Docker，约 75–95 秒）
& $NODE tests/stage3/run-demo-10min.ts

# 3. 单独运行某项阶段三套件（示例：沙箱流水线 / 后台 Worker / Dreaming）
& $NODE tests/stage3/run-sandbox-pipeline.ts
& $NODE tests/stage3/run-bg-worker.ts
& $NODE tests/stage3/run-dreaming.ts

# 4. 单独运行阶段二 / UX 浏览器回归
& $NODE tests/stage2/run-browser-e2e.ts
& $NODE tests/ux-next/run-ux-browser-e2e.ts

# 5. 同机性能基线对照（需已有 d159900 worktree）
& $NODE tests/stage3/run-perf-compare.ts --baseline-dir D:\AegisPi\aegis-pi-perf-baseline --evidence-dir docs/v2/stage3-audit/evidence
```
