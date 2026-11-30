# AegisPi v2 任务书 3 · 阶段三与 v2 收官（第 5 至 6 周）

终审定稿 · 2026-11-29 · 实现基线 `v2@d1599008b153e0f9e271463c43413eea989256cf`

## 一、交付范围、已定夺裁决与共同约束

阶段三完成 v2.3 第 6 节目标，收口 v1 遗留的 4 项精简能力（`G-A4`、`C1`、`C2`、`C3`），并一并补齐对照 v2.3 总览排查出的前两阶段遗漏项（口令轮换撤会话、双库配对备份与恢复校验、工作区只读访问、邮件只读近期列表、对话中断/纠偏/续跑、记忆新建入口、例程启动归属与历史记忆来源复核）。十分钟演示覆盖前台流式、中断与纠偏、后台沙箱 Worker、改稿批准、强杀恢复、结果待核对、影子回放、人工晋升回滚、确定性 Watchdog 与夜间 Dreaming。

### 已定夺的 3 项架构裁决

1. **逐作业 Workspace 定案**：维持并正式确立现有 [docker-sandbox.ts](../../src/capabilities/workspace/docker-sandbox.ts) 的“逐作业一次性零凭据无网容器 + 只读输入快照 + 独立可写卷 + V03 受管导入”形态，替代 v2.3 第 67 行的“常驻 Workspace 容器”表述。逐作业容器无跨任务残留进程与脏文件，隔离强于常驻容器，由 `S3-PR1` 同步写入工程决议记录。
2. **Watchdog 与 Dreaming 本轮不建未启用的模型发包支路**：`S3-PR5`（G-A4 Watchdog）本轮只交付确定性循环检测、单次 `steer` 纠偏、`{ terminate: true }` 终止与原生 `maxTurns`/`restartLimit`，不实现默认关闭的 `classify` 模型调用与传输恢复代码，仅在 `src/runtime/watchdog.ts` 保留纯接口位；`S3-PR6`（夜间 L3 Dreaming）默认采用纯确定性巡检（过期归档、重复与冲突建议），本轮不启用自动模型摘要调用，仍严格执行静默时段门禁与独立 `summary` 预算池预留。
3. **PR5 与 PR6 按排期完整交付**：在纯确定性收口口径下，PR5 与 PR6 均纳入本轮完整交付，并严格排在 PR1 至 PR4 核心红线通过之后。若工期收紧，仍保留依次延期 PR5、PR6 的兜底条款，PR7 在关闭对应入口的配置下验收其余能力并明确标注。

### 全项目遗漏补齐与显式边界台账（对照 v2.3 总览排查）

| 类别 | 项目 | 核实依据（`v2@d159900`） | 本轮处理 |
| --- | --- | --- | --- |
| 必补安全 | 控制台口令轮换批量撤销存量会话 | v2.3 裁决 7 要求；[auth.ts](../../src/web/auth.ts) 仅在注销时撤单条会话，换 `AEGISPI_CONSOLE_TOKEN` 重启后旧 Cookie 仍有效 | 归 `S3-PR1`：治理库存口令不可逆摘要，启动发现变化立即批量撤销该主体存量会话并断 SSE |
| 必补安全 | 历史记忆来源过期/墓碑/隔离复核 | [policy.ts](../../src/governance/policy.ts#L436-L453) 仅查 `source_read_grants`，未核对笔记过期、墓碑与隔离 | 归 `S3-PR1`：统一补齐历史记忆来源实时复核，覆盖出站、压缩、委派与投影 |
| 必补安全 | 例程启动对账触发 ID 同步 | [routines.ts](../../src/capabilities/timers/routines.ts#L725-L729) 更新 `last_result_summary` 时未同步 `last_result_trigger_id` | 归 `S3-PR3`：修补启动对账两处回写并补倒序恢复与撤权回归 |
| 必补功能 | 前台对话中断（Stop）、中途纠偏（Steer）与失败续跑（Continue） | v2.3 开头与 §2 承诺；[server.ts](../../src/web/server.ts#L878-L1005) 缺 `/abort`、`/continue` 与 `whenBusy: "steer"`；[ChatView.tsx](../../web/src/views/ChatView.tsx) 无对应按钮 | 归 `S3-PR3`：直接复用 `pi-durable` 原生 `conv.abort()`、`whenBusy: "steer"` 与 `type: "continue"`，不造轮子 |
| 必补功能 | 工作区只读访问（`workspace_read_file`、`workspace_list_files`） | v2.3 裁决 4 与 §5.2 要求读写闭环；[aegis-policy.ts](../../src/runtime/extensions/aegis-policy.ts#L594) 仅有 `workspace_write_managed`，只写不读 | 归 `S3-PR2`（L2 只读器）+ `S3-PR3`（Tier 0 工具与来源污点登记），复用 [path-jail.ts](../../src/capabilities/workspace/path-jail.ts) |
| 必补功能 | 记忆新建入口（视图④新建 + 受控 `memory_save` 工具） | [server.ts](../../src/web/server.ts#L2774-L2955) 仅有查/导出/遗忘，除测试外用户和模型均无法新建记忆 | 归 `S3-PR6`：补 `POST /api/memory` 与视图④表单，补仅写 L1/L2 且走 Tier 1 门禁的 `memory_save`，全过 13 类扫描 |
| 必补运维 | 双库配对备份与恢复完整性工具 | v2.3 裁决 2 要求；[recovery.ts](../../src/governance/recovery.ts) 仅有校验与轮换，缺配对备份清单生成与离线恢复校验入口 | 归 `S3-PR1`：补停机/只读配对备份清单（双库 SHA-256、epoch、`trace_identity`）及恢复核验 |
| 显式留白 | `thinkingLevel` 热切开关 | [operator-settings.ts](../../src/governance/operator-settings.ts) 未含该项；阶段二 `S2-P0-2` 锁定 `deepseek-flash` 为 `thinking.type === "disabled"` 以确保可证计费上界 | 本轮显式保持 `off`，避免破坏 `S2-P0-2`；待接入已验推理计费契约的模型后开放 |
| 必补功能 | 邮件只读近期列表（`mail_list_recent`） | 现有 `mail_read_latest` 一次只能读单封；[imap-child.ts](../../src/capabilities/mail/imap-child.ts) 已有 `EXAMINE` + `BODY.PEEK` 隔离协议 | 归 `S3-PR3`：扩充隔离 IMAP 子进程支持有界列表（`limit 1..20`，仅拉 `UID/FLAGS/FROM/TO/SUBJECT/DATE/MESSAGE-ID` 信头，不改 `\Seen`），记 `conversation_sources` 污点并在 `S3-PR4` 影子内默认拒绝/替身 |

### 共同工程约束

- 权威依据为 `D:\AegisPi\aegis-pi-v2-planning\baseline-v2.3\aegispi_v2_overview.md`（v2.3）、`D:\AegisPi\aegis-pi-v2-planning\taskbook-2.md`、[AGENTS.md](../../AGENTS.md) 与 [v2 迁移 ADR](../adr/0002-v2-pi-durable-migration.md)。涉及 v1 移植时对照 tag `v1-zero-trust-baseline` 与 [迁移归档](../V1-CLOSURE-AND-V2-MIGRATION.md)。
- 后端保持原生可擦除 TypeScript 和显式 `.ts` 相对导入。显式使用 `D:\AegisPi\tools\node-v22.23.5\node.exe`（Node 22.23.5、SQLite 3.54.1）和同目录 npm 10.9.9。三个 `@earendil-works/pi-*` 依赖锁定 exact `1.6.0`。阶段三新增 npm 依赖为 `0`。逐字节校验根 `package-lock.json` SHA-256（`795485bdfbf93215f07ba67e2185bc513cca3f39879cebff6830b79d0cd8d291`）与 `web/package-lock.json` SHA-256（`3661add865032c97d52fd73626aa3ef7404df72883cd7a5d6eceecf34b8234e3`）。
- 严格遵守 `web -> runtime -> capabilities -> governance` 单向依赖。业务代码仅 `src/runtime/` 导入 Pi SDK，直连 SDK 的探针仅限明确针对 runtime 的测试。Pi 独占 `pi-durable.sqlite`（`WAL + NORMAL`），宿主独占 `aegis-gov.sqlite`（`WAL + FULL + foreign_keys=ON`）。审批、效应、凭据、预算、来源授权、取消栅栏及执行资格归宿主。模型文本、工具结果、Signal 和检查点不授予权限。
- 全部七个 PR 均用本地替身、合成凭据与本机 Docker 验收。真实 DeepSeek、Gmail、GitHub MCP 与可选实体手机 HTTPS 统一留在七个 PR 全部验收后，在取得逐项显式独立授权后实测。默认阶段为 `1`，各真实出口默认关闭。
- 保留两次审批 CAS、不可变 revision/hash/nonce、唯一提交器、S6、V03、MCP Pin、例程 30 秒去重、断线快照与权限投影。外发结果不明保持 `UNKNOWN` 并等待人工核对。未闭合的 P0 出现时关闭受影响入口并记录阻断。
- Code Mode、PWA、双 Holdout、补偿删除流水线、v1 重型 `feature list`、Telegram、CalDAV、Cloudflare DO 与桌面 GUI 操作继续后置。

### SDK 复用与实测输入

| 能力 | 直接复用锁定版 `pi-durable@1.6.0`（禁止重写） | 宿主负责 |
| --- | --- | --- |
| 前台与后台 Worker | 会话拥有的 `tx.createTask(..., { background: true })` 锚点、`tx.createConversation({ ownership: { kind: "task", taskId } })` 子会话、`configure(tx, childId, ...)`、`SubmissionDraft.notify` / `SubmissionSettled`、`parent.submit(tx, draft)`、`observeTaskGraph()`、`abortTask(id, ctx)`、`conv.abort(ctx)`、`whenBusy: "steer"`、`type: "continue"` | 归属、能力、来源、预算、回执、取消栅栏与 Docker 清理 |
| 影子回放 | `conv.fork(at, { ownership, agent, init }, ctx)`、`defineDoc({ fork: "initial" })`、`agent.tools`、`ToolTask.beforeTool`、`CompactionTask.beforeCompact`、公开 storage 的 `scanConversations(query, limit, cursor, ctx)` 与 `harness.snapshot(doc, id, ctx)` | 双库对账、录制件与源数据核验、独立 `shadow` 预算池及全生产入口拦截 |
| Watchdog | `GenerationTask.afterTools` 返回 `{ tasks: [hookTask(...)] }`、任务返回 `{ terminate: true }`、`whenBusy: "steer"` / `whenIdle: "reject"`、原生 `maxTurns` 与 `settings.restartLimit` | 确定性重复与连错检测、进展计数、唯一干预键幂等与治理回执 |
| 延迟工具发现与上下文 | `@earendil-works/pi-durable/tool-search`（`createToolSearchExtension()` + `deferred: true` + `control.addTools` 只增不删）、`section()` 静态前缀 | 仅在阶段三启用并标注低频/重型工具延迟加载；影子会话不装配 `tool_search`；`aegis-context` 补充恒定相对路径规范段 |
| 宿主既有资产 | 现有 Models、预算账本、来源校验、Docker CLI 最小环境与受控导出器、`path-jail.ts`、Skills、记忆与宿主轮询器；Oracle 移植自 `v1-zero-trust-baseline:apps/daemon/src/job-oracle.mjs` | 阶段三仅补增量治理、容器编排、遗漏项与对应 UI |

临时行为探针（`MemoryStorage` 与文件型 SQLite）已预先验证 fork 原子初始化、同名工具覆盖、后台三阶段 `spawn -> dispatch -> report` 回流与 `afterTools` 终止。`S3-PR1` 将用 `openNodeSqliteStorage()` 提交受版本控制的正式探针和脱敏输出；如锁定 Windows/SQLite 实测推翻任何前提，保存最小复现与原始输出并走 ADR。

---

## 二、PR 顺序、依赖与文件所有权

落地顺序：`S3-PR1` -> `S3-PR2` -> `S3-PR3` -> `S3-PR4` -> `S3-PR5` -> `S3-PR6` -> `S3-PR7`。为减少 7 轮串行交付往返，执行时合并为 **3 个交付批次（Wave 1 / Wave 2 / Wave 3）**，但 Git 历史内仍按 7 个逻辑提交顺序落盘，每个逻辑提交自证通过：

- **Wave 1（底座 + 沙箱 + 后台 Worker 与前台可控交互）**：合并实施 `S3-PR1` + `S3-PR2` + `S3-PR3`（3 个按序提交）。本批结束即得到可运行 `--stage 3` 入口、完整 Docker 沙箱流水线、非阻塞后台 Worker、前台停止/纠偏/续跑、工作区读写与邮件列表能力，验收并审阅视图①后再进入 Wave 2。
- **Wave 2（影子回放与技能晋升/回滚）**：单独实施 `S3-PR4`（内含提交组 A：C2 影子身份/双向对账/隔离；提交组 B：C1 脱敏候选 + C3 单事务晋升/回滚与视图②）。由于在 Wave 1 之后执行，可一次性覆盖全部新增工具的影子默认拒绝与替身，无变基冲突；提交组 A 通过隔离门槛后再做提交组 B，验收并审阅视图②后进入 Wave 3。
- **Wave 3（Watchdog + Dreaming/记忆新建 + 总验收与十分钟演示）**：合并实施 `S3-PR5` + `S3-PR6` + `S3-PR7`（3 个按序提交）。`S3-PR5` 与 `S3-PR6` 均采用纯确定性实现、体量轻量且互不耦合（`S3-PR6` 新增 `memory_save` 后同步补一条影子默认拒绝断言），随后由 `S3-PR7` 完成十分钟实机 Edge 演示、五类红线与全部历史套件总收口。

| PR | 核心职责与文件所有权 | 合并门槛与交互审阅 |
| --- | --- | --- |
| `S3-PR1` | `--stage 3` 档位与降档门禁、Migration 11、`prod/shadow/summary` 预算池、历史记忆来源复核、口令轮换撤会话、双库配对备份校验、逐作业 Workspace 决议、SQLite SDK 探针。改动：`AGENTS.md`、`docs/adr/0004-stage3-workspace-and-boundaries.md`、`src/index.ts`、`src/governance/{credentials,db,budget,policy,recovery}.ts`、`src/web/auth.ts`、受档位影响的 runtime/web 接线、`tests/stage3/{run-sdk-s3-probes,run-stage3-foundation}.ts` | 核对 1/2/3 档、Migration 10 升级、预算池、口令轮换、配对备份恢复与 Windows SDK 契约（Wave 1 第 1 提交） |
| `S3-PR2` | `docker/{acquisition,execution}/`、`src/capabilities/sandbox/{oracle,acquisition,execution,index}.ts`、`src/capabilities/workspace/reader.ts`、现有 Docker 帮助器标签/资源与受控导出扩展、`tests/stage3/run-sandbox-pipeline.ts` | 本机 Docker 通过获取、移交、Oracle、资源回收、拒绝测试与只读工作区 Path Jail 单元测试（Wave 1 第 2 提交） |
| `S3-PR3` | 持久后台 Worker 锚点与沙箱工具、`workspace_read_file`/`workspace_list_files`、`mail_list_recent`（含 `src/capabilities/mail/{imap-child,imap-client}.ts` 与 `tests/fakes/fake-imap-server.ts`）、`@earendil-works/pi-durable/tool-search` 延迟加载接线与 `aegis-context` 静态相对路径规范段、前台 `abort`/`steer`/`continue` 路由与视图①交互、Worker API/SSE、例程启动对账修复。改动：`src/runtime/{harness,console-facade}.ts`、`src/runtime/extensions/{aegis-policy,aegis-context}.ts`、`src/capabilities/timers/routines.ts`、`src/capabilities/mail/{imap-child,imap-client}.ts`、`src/index.ts`、`src/web/server.ts`、`web/src/{client/api.ts,views/ChatView.tsx}`、`tests/fakes/fake-imap-server.ts`、`tests/stage3/run-bg-worker.ts` | 正式阶段三入口验证并发、中断、纠偏、续跑、取消、工作区与邮件列表、`tool_search` 单调装载、强杀回流与例程修复（**Wave 1 终点，合并前人工审阅视图①**） |
| `S3-PR4` | 同一 PR 内保留两道独立评审提交：**提交组 A**（影子身份、启动 `scanConversations` 双向对账、隔离、禁用压缩与 C2 回放）先审过，再合 **提交组 B**（C1 脱敏候选、C3 单事务晋升/回滚与视图②）。改动：`src/capabilities/skills/{candidates,store}.ts`、`src/runtime/{shadow-replay,models,submitter,harness,console-facade}.ts`、`src/runtime/extensions/{aegis-policy,aegis-context}.ts`、`src/governance/policy.ts`、`src/capabilities/workspace/importer.ts`、`src/capabilities/memory/store.ts`、`src/web/server.ts`、`web/src/{client/api.ts,views/WorkspaceView.tsx}`、`tests/stage3/{run-shadow-replay,run-skill-candidates}.ts` | C2 独立通过零副作用与强杀门槛后方可合 C1/C3（**合并前需人工审阅视图②晋升与回滚**） |
| `S3-PR5` | 纯确定性 Watchdog（`src/runtime/watchdog.ts`）、后台 Worker `afterTools` 钩子与回执、`src/runtime/extensions/aegis-context.ts`、`src/runtime/harness.ts`、`tests/stage3/run-watchdog.ts` | 正常工作流零误杀、循环受控纠偏与终止、强杀重复干预为 `0`（无需人工 UI 审阅） |
| `S3-PR6` | 纯确定性夜间 L3 Dreaming（`src/capabilities/memory/dreaming.ts`）、记忆新建入口（`POST /api/memory` + 受控 `memory_save`）、`src/capabilities/memory/store.ts`、`src/runtime/{console-facade,harness,extensions/aegis-policy}.ts`、`src/web/server.ts`、`web/src/{client/api.ts,views/MemoryView.tsx}`、`tests/stage3/run-dreaming.ts` | 跨午夜/DST 窗口、独立 `summary` 池、撤权失效、手动新建与人工决定通过（**合并前需人工审阅视图④交互**） |
| `S3-PR7` | `tests/stage3/{run-all,run-demo-10min}.ts`、`docs/v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md` 与脱敏证据归档 | 全套历史回归（week1、week2、stage2、5 个 ux-next 套件）、五类红线、十分钟 Edge 桌面与窄屏演示（**合并前需人工审阅总验收**） |

集中修改规则：`db.ts` 与 `budget.ts` 的结构变更集中在 `S3-PR1`，避免并行迁移冲突。冻结底座 `src/governance/approvals.ts`、`src/governance/effects.ts`、两份 `package.json`、两份 `package-lock.json` 以及 `tests/week1/*`、`tests/week2/*` 全程保持零修改。

---

## 三、S3-PR1 · 档位、底座迁移、预算池、口令轮换与配对备份

### 档位、启动顺序与工程决议

- [x] 实现 `--stage 3` / `AEGISPI_STAGE=3`，用集中档位能力判定替代分散的 `stage === 2` 分支。阶段三继承阶段二全部保护与显式配置能力（四视图、纯文本邮件、端点凭据、模型披露与 L0、MCP Pin、Skills、例程、工作流、Origin/Host/TLS/SSE）。默认档位保持 `1`，非法值拒绝启动；尚未验收的阶段三能力入口保持关闭。
- [x] 启动降档检查：若以低档位启动但治理库或 Pi 轨迹中存在可运行的阶段三任务、未决沙箱作业或待清理容器/卷，拒绝静默降档并提示使用支持恢复的档位完成对账；无未决项时允许正常降档，并保留历史回执只读查询。
- [x] 启动严格顺序：先取独占实例锁 -> 校验口令指纹并在口令轮换时撤销旧会话 -> 安装策略与 Models -> 完成治理侧既有恢复 -> 以暂停模式打开 Pi -> 读取 SDK 状态做跨库核验 -> 最后开放调度、轮询、投递与 Web 接单。显式检查 `submit`、`signal`、`wait`、`abort` 等可触发 SDK 调度的调用点。关机先停入口与轮询、收束在途，再依次关闭 Harness、治理库并核验本实例容器。
- [x] 新增 [docs/adr/0004-stage3-workspace-and-boundaries.md](../adr/0004-stage3-workspace-and-boundaries.md) 与 `AGENTS.md` 阶段三条款，正式记录：逐作业一次性无网容器替代常驻 Workspace 容器；Watchdog/Dreaming 本轮纯确定性交付；`thinkingLevel` 维持 `off` 对齐 `S2-P0-2`。

### 口令轮换撤会话与双库配对备份校验

- [x] **口令轮换撤会话（v2.3 裁决 7）**：治理库新增 `auth_token_fingerprints(principal_id PK, token_fingerprint_sha256, updated_at)`，使用不可逆加盐/域分离哈希（绝不存明文口令）。宿主启动加载各主体控制台口令时比对已存指纹；若发生变更，在同一治理事务内 `UPDATE sessions SET revoked_at = ? WHERE principal_id = ? AND revoked_at IS NULL`、更新指纹并写 `console_token_rotated_sessions_revoked` 审计事件，确保旧 30 天 Cookie 与存量 SSE 立即失效。
- [x] **双库配对备份与恢复校验（v2.3 裁决 2）**：在 `src/governance/recovery.ts` 增加 `createPairedBackupSnapshot()`（要求宿主停调度或离线静默状态下生成双库一致性副本与 `paired-backup-manifest.json`，含 `runtime_epoch`、`trace_identity`、双库文件 SHA-256、治理库水位与创建时间）及 `verifyPairedBackupManifest()`（恢复前校验双库哈希、代际和 `trace_identity` 匹配，错配即 fail-closed 拒绝加载）。

### Migration 11 最小持久契约

所有阶段三业务状态、来源、回执与归属留在 `aegis-gov.sqlite`，大字段均设长度/字节上限，迁移在同一事务内原子完成。

| 表名 | 必须持久绑定的核心字段与约束 |
| --- | --- |
| `auth_token_fingerprints` | `principal_id PK`、`token_fingerprint_sha256`、`updated_at`，用于口令轮换自动撤销旧会话 |
| `sandbox_jobs` | `(job_id, phase, attempt)` 唯一标识阶段执行；逻辑去重键绑定 epoch、Worker、调用与计划身份。记录主体、scope、安装实例、计划/Oracle/镜像/输入摘要、前阶段回执、预定资源名与标签、Docker 实际 ID、执行状态（`PREPARED/RUNNING/COMPLETED/FAILED/TIMED_OUT/CANCELLED/PENDING_RECONCILE`）、独立清理状态、截止时间与取消栅栏；Oracle 规范字节与受控证据可按 job 核验 |
| `shadow_runs` | `shadow_run_id PK`；预登记允许 `shadow_conversation_id` 为空，绑定后 `UNIQUE(runtime_epoch, shadow_conversation_id)`。记录父会话、fork entry、主体、scope、候选版本摘要、来源快照引用、夹具摘要、预算归属、输入关联键与状态（`PREPARED/BOUND/RUNNING/COMPLETED/FAILED/ABORTED/QUARANTINED`） |
| `skill_candidates` | `candidate_id PK`、主体、scope、目标技能、来源运行引用、修订号与 `candidate_sha256`、状态（`DRAFT/SHADOW_VERIFIED/PROMOTED/REJECTED/ROLLED_BACK`）、匹配影子结果、晋升与上一版本。按来源运行与提取版本去重；人工操作幂等键绑定主体、动作、键与载荷摘要 |
| `dreaming_runs` | `UNIQUE(window_key, principal_id, scope_id, domain)`，绑定 UTC 窗口、时区、尝试/领取状态、预算预留 ID 与状态（待处理/已领取/预算暂缓/完成/待核对/窗口已过） |
| `memory_dreaming_suggestions` | 绑定运行、主体、scope、domain、类型（`DUPLICATE_MERGE/CONFLICT_ALERT`）、版本/摘要、来源 note ID/版本/摘要与传递引用、稳定去重键与状态（`PENDING/ACCEPTED/DISMISSED/INVALIDATED`） |

复用 `worker_execution_roots`、`conversation_run_workers`、`budget_task_bindings`；如现表不足以唯一区分后台派发锚点、子会话输入与回流受理三种业务键，在 Migration 11 同步补齐列或绑定表。

### Models、预算池与历史记忆来源复核修补

- [x] 预算池由宿主持久归属决定，取值为 `prod`、`shadow`、`summary`。用途保持 `router/worker/compaction/summary/classify`，影子标记独立绑定。生产账户保留兼容 ID；隔离池使用不相交命名空间（`acct:pool:<pool>:task:...` 与 `acct:pool:<pool>:day:...`）。沿用同一账本及原子双账户预留/结算，升级前的在途预留继续按原账户结清；配置、API、MCP、模型与 Signal 均不可自选池。
- [x] 新模式与新用途须具备显式宿主模型绑定（校验身份、pool、用途、slot、目的端、计费契约与来源），禁止按模型 ID 回退到生产 slot；视图④按查询主体分池投影冻结/结算/保守计费与余额。
- [x] 修补 [policy.ts](../../src/governance/policy.ts#L436-L453) 历史记忆来源复核：同时核验当前 `source_read_grants`、主体、scope、笔记存活状态、有效期（`expires_at`）、隔离标记（`quarantined`）、墓碑（`memory_tombstones`）及所需版本/摘要，覆盖既有上下文、缓存、压缩、委派、重试与受限投影。
- [x] `tests/stage3/run-sdk-s3-probes.ts` 与 `tests/stage3/run-stage3-foundation.ts` 验收：档位矩阵与降档拦截、Migration 10 存量双开与模拟失败回滚、原样跑 W1-A + 池间双向耗尽/并发/跨日/迟到回执、口令轮换后旧 Cookie 401 且旧 SSE 断开、双库配对备份生成与篡改拒载、历史过期/墓碑/撤权记忆物理发送与投影增量均为 `0`、真实 SQLite 下三大 SDK 契约（含 `Stop-Process -Force` 强杀重开）。

---

## 四、S3-PR2 · 获取、移交、无网执行、Host Oracle 与工作区只读器

### 执行计划、网络边界与去测试例外

- [x] 宿主按当前主体、scope 与获准能力生成不可变作业计划，固定获取源 URL、允许目的端、预期 SHA-256、路径、字节上限、镜像摘要、执行模板与 Host Oracle；模型仅能引用宿主已登记的计划模板。
- [x] 修改 `docker/acquisition/src/downloader.mjs`，从正式镜像和正式入口移除 `isLocalGatewayHttpTarget`（禁止环回、宿主名与私网例外）。测试优先使用专用 Docker 内部网络与假服务；确需测试网关时仅经隔离测试启动器注入精确地址与端口并带明确测试标记，且验证正式入口拒绝同样配置。
- [x] **Windows Docker Desktop 正式出网边界**：`acquisition` 使用 `--internal` 隔离网络并仅连接宿主侧受控白名单代理出口（由宿主代理与下载器双层校验方案、主机、端口、实际公网地址，禁内网/保留地址/协议降级/含凭据 URL）。当运行环境未配置可观测的受控出网代理时，正式获取默认 fail-closed 关闭。每镜像记录完整 `sha256:` 摘要、基础镜像、构建命令与实测 Docker 版本，禁止自动拉取未核准镜像。

### 两阶段安全移交、无网执行与 Host Oracle

1. **获取完成核验**：经 Docker 核验资源归属与全部写者退出，确认源卷只读后，由无网受控导出器复制经验证的普通文件字节。拒绝路径穿越、软链、硬链、设备、FIFO、socket、未知类型与路径碰撞；限制解压大小、目录深度、条目数与总字节；校验归档预期摘要并重算逐文件 SHA-256。任一项无法证明即中止。
2. **冻结输入与无网执行**：宿主在全新只读快照中写入执行 manifest 与已校验字节并冻结快照摘要。`execution` 强制 `--network none`、只读 `/job/input`、独立输出卷、非特权非 root 进程、最小环境、`--read-only` 根文件系统、CPU/RAM/pids/可写空间/输出/墙钟硬限，无宿主 socket、权威工作区与任何凭据。需要把产物落入 `data/workspace/` 时另走既有受管导入与 V03。
3. **Host Oracle 裁决**：移植 v1 `job-oracle.mjs`，小型不可变 Oracle 规范与摘要存治理库并绑定计划和 attempt，仅宿主读取裁决。机器可检断言基于 Docker 真实退出码与经核验输出字节；退出 0 或自报 `result.json` 单独不构成通过（`result.json` 仅作有界限诊断信息）。宿主流式读取并边读边哈希 stdout/stderr 与日志，超限或截断时终止并记 `INFRA_ERROR` 或 `UNKNOWN`。

### L2 工作区只读器与资源清理验收

- [x] 新增 `src/capabilities/workspace/reader.ts`：复用 [path-jail.ts](../../src/capabilities/workspace/path-jail.ts) 实现只读 `readWorkspaceFile()`（拒绝越界/软硬链/重解析点/设备名/ADS、强制 UTF-8 与字节上限、返回内容与 `contentDigest`）和 `listWorkspaceFiles()`（有界深度与条目上限，只返回相对路径、大小与摘要，绝不暴露宿主机绝对路径）。注：按 [ADR-0004](../adr/0004-stage3-workspace-and-boundaries.md) 路线 A 定案，沿用 v2.3 裁决 4/5 同用户本机受信前提与纯 Node 边界闭环，Wave 1 验收正式关闭。
- [x] Docker 资源防泄漏：创建任何网络/卷/容器前落盘 `PREPARED` 与预定资源名和标签（安装实例、epoch、job、phase、attempt、角色），记录引擎上下文身份；重启双向枚举核对并清理明确归属的旧资源，冲突或引擎不可达记 `PENDING_RECONCILE`，禁止广域 `prune` 与复用旧卷。取消先写持久栅栏再停容器，各关键步骤前复核栅栏。
- [x] `tests/stage3/run-sandbox-pipeline.ts` 在本机 Docker 验收：两阶段成功、正式入口拒绝测试网关与未配代理的正式获取、非允许出网被挡、执行无网、摘要/软链/穿越被拒、伪造 `result.json` 被拒、超限与死循环墙钟硬杀、多屏障强杀与资源归零清理，以及 `reader.ts` 全部 Path Jail 负例。

---

## 五、S3-PR3 · 持久后台 Worker、前台可控交互与工作区只读工具

- [x] **持久后台 Worker 锚点**：阶段一/二保留同步 `run_worker` 零退化；阶段三后台派发使用会话拥有的 `{ background: true }` 锚点任务（`spawn -> dispatch -> report`），拥有隔离子会话（配置 Worker 模型与 `maxTurns`），接入 `worker_run_sandbox_job`。后台锚点撑过普通父会话 `abort()` 与 Hono 停机；显式取消或作用域失效会中止受影响后台作业；每主体与每安装实例设置后台并发硬上限。
- [x] **先归属再派发与预算**：在 Pi 提交内建子会话、配 agent、记锚点状态；在治理库持久写入 `worker_execution_roots`、`budget_task_bindings`、`conversation_run_workers` 及父到子 `conversation_sources` 后，才准子会话提交稳定 `requestId` 输入或启动容器。Worker 与其压缩继续计入父任务额度；跨日新请求走新日账户，已存预留按原日结算。
- [x] **幂等回流**：`SubmissionSettled` 唤醒锚点核对子提交/作业终态；宿主先持久回传可回流结果的来源并复核父会话权限与取消栅栏，再在 Pi 提交内以稳定回流 `requestId` 原子受理 `whenBusy: "followUp"` 与锚点终态（禁止按末条文本推断）。父权限失效或预算不足时只按实时权限投影治理回执。
- [x] **前台对话可控性（复用 `pi-durable` 原生能力）**：
  1. 新增 `POST /api/conversations/:id/abort`（校验主体/作用域/epoch，调用 `conv.abort(ctx)` 仅停止前台当前生成与撤回排队输入，不误杀 `{ background: true }` 后台 Worker）。
  2. 扩展 `POST /api/conversations/:id/chat` 支持可选 `whenBusy: "followUp" | "steer"`（透传至 `pi-durable` `submit()`，运行中允许用户插话纠偏）。
  3. 新增 `POST /api/conversations/:id/continue`（校验主体/作用域/epoch，调用 `conv.submit({ type: "continue" })` 在 `runFailure` 后一键续跑，无需重打消息）。
  4. 视图①（[ChatView.tsx](../../web/src/views/ChatView.tsx)）补齐：运行中「停止」按钮、运行中「插话纠偏（Steer）」发送切换、`runFailure` 时的「继续运行」按钮，以及基于 `observeTaskGraph()` + 治理终态的后台 Worker 实时进度与「取消」按钮（`POST /api/workers/:taskId/cancel` 写栅栏后调 `harness.abortTask`，跨主体 403，重复取消幂等）。
- [x] **工作区、邮件只读工具、延迟发现与相对路径规范段**：
  1. 在 [aegis-policy.ts](../../src/runtime/extensions/aegis-policy.ts) 新增 Tier 0 `workspace_read_file` 与 `workspace_list_files`（调用 PR2 `reader.ts`，强制校验 `source_read_grants` 的 `workspace` 读权并调用 `recordConversationSource` 记录污点，确保工作区文件送模同样受披露授权约束）。
  2. 扩展 [imap-child.ts](../../src/capabilities/mail/imap-child.ts) 与 [imap-client.ts](../../src/capabilities/mail/imap-client.ts) 增加有界只读列表模式（`EXAMINE` + `BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)]`，`limit` 限 `1..20`，不拉正文、不改变 `\Seen` 标记、凭据继续仅走 stdin 注入并脱敏），在 `aegis-policy.ts` 暴露 Tier 0 `mail_list_recent` 工具（校验 `imap` 读权与连接约束、记录 `conversation_sources` 污点），并同步扩展 `tests/fakes/fake-imap-server.ts` 验收已读标记不变与撤权拦截。
  3. 在 [aegis-context.ts](../../src/runtime/extensions/aegis-context.ts) 增补恒定静态文本 `section("aegis-workspace-policy", ...)`（在非模型探针作用域且启用工作区时提醒模型仅使用相对路径，内容恒定不击穿 Prompt Cache）。
  4. 在 [harness.ts](../../src/runtime/harness.ts) 仅于阶段三注册 SDK 原生 `createToolSearchExtension()`（来自 `@earendil-works/pi-durable/tool-search`，严禁手写 BM25），将新增的低频重型工具（如 `worker_run_sandbox_job`）标为 `deferred: true`，保持阶段一/二既有工具常驻以确保历史回归零退化；验证 `tool_search` 通过 `control.addTools` 单调追加至 `modelTools`（只增不删，跨压缩保留，且执行资格仍受宿主实时授权约束）。
- [x] **定向修补例程启动对账**：修复 [routines.ts](../../src/capabilities/timers/routines.ts#L692) 两处更新 `last_result_summary` 却漏更新 `last_result_trigger_id` 的路径，确保旧触发晚恢复不覆盖新一期结果，补倒序恢复、受理不明与撤权投影用例。
- [x] `tests/stage3/run-bg-worker.ts` 验收：前台流式早于后台完成、前台「停止」不中断后台 Worker、运行中 `steer` 生效、`runFailure` 后 `continue` 恢复、工作区读写与 `mail_list_recent`（含 `\Seen` 不变与撤权拦截）、`tool_search` 发现并单调装载延迟工具且撤权即时失效、多断点 `Stop-Process -Force` 强杀单次幂等回流、显式取消零容器残留、Hono 停机存活、例程启动回归，以及既有同步 W1-A / V02 / V03 回归。

---

## 六、S3-PR4 · C2 影子回放、C1 脱敏候选与 C3 人工晋升/回滚

### 提交组 A（独立先审）· 影子身份、双向对账与严格隔离

- [x] **登记 -> fork -> 绑定 -> 派发**：治理库先写 `PREPARED` 签发 `shadowRunId`（绑定 epoch、父会话、fork entry、主体、scope、候选修订与夹具摘要）；`conv.fork(at, { ownership, agent, init })` 的 `init` 在 Pi 创建提交内原子写入匹配的 `ShadowMetaDoc`（`fork: "initial"`）；双侧校验一致后再在治理事务绑定 `shadow_conversation_id`、独立 `shadow` 预算归属与已知来源（粒度不足时保守纳入父会话全部已知来源），核验通过才提交稳定输入 ID。
- [x] **启动双向对账**：持独占锁并在 `harness.resume()` 前，用公开 storage 的 `scanConversations()` 分页遍历 Pi 会话与 `ShadowMetaDoc`，逐条核对治理表 `shadow_runs`。任一侧标记影子即永久剥夺生产资格；双侧完全一致才允许影子运行；单侧缺失、重复或 epoch/归属冲突一律隔离。生产资格须同时满足肯定的宿主生产登记且排除影子/未知/旧 epoch。
- [x] **执行隔离与禁压缩**：影子会话仅加载影子扩展与显式 `agent.tools` 替身白名单，不装配 `tool_search` 扩展以杜绝经 `control.addTools` 动态引入生产工具；清单外一切工具默认拒绝（覆盖新增的后台沙箱、工作区只读/写、`mail_list_recent`、MCP、例程、待办、业务选择、真实邮件与记忆写）。`beforeTool`、提交器、导入器、记忆写入与运行时生产入口全部复核同一宿主归属，缺上下文 fail-closed。影子配置 `compaction: { enabled: false }`，拒绝手动 `/compact`，`beforeCompact` 返回 `{ decline: true }`，Models 出口亦拒影子压缩。
- [x] **录制回放与比较**：使用合成或脱敏录制件回放，替身按工具与请求范围匹配，缺输入记未验证。视图的原轨迹、差异与送模均实时复核来源与披露。默认使用假模型；任何真实影子送模仅允许最终联调单独授权后走独立 `shadow` 预算池。影子完成绝不写父会话。
- [x] `tests/stage3/run-shadow-replay.ts` 验收：Pi 提交后治理绑定前、治理绑定后输入前、归约回执前等强杀点；两侧标记缺失/错配/旧 epoch/撤权/未知与嵌套工具；断言假 SMTP、假 GitHub、Docker、生产工作区、生产记忆/审批/例程/待办/预算及父会话条目的变更增量全为 `0`。

### 提交组 B（A 审过后合并）· C1 候选生成与 C3 人工晋升/回滚

- [x] **C1 零原文拼接候选**：仅基于宿主认可的结构化字段（工具类别、步骤、受控错误码、频次与运行引用）构造待编辑草稿；严禁把邮件、仓库正文、工具输出、异常原文、原始入参、模型回答或附件拼接进技能正文或脚本。按主体/scope/来源运行去重，保留 13 类扫描与泄漏扫描为纵深校验，正文由人工编辑，草稿永不自动改变技能状态。
- [x] **C3 单事务晋升与防复活回滚**：在单次治理事务内（复用事务内辅助函数，避免嵌套 `BEGIN IMMEDIATE`）核验人工身份与权限、候选摘要、匹配且通过的影子结果、目标技能及预期 `active_version`，再写新版本、CAS 切换、记幂等回执与审计。同键同载荷重放原回执，同键异载荷或旧版本返回 `409`。回滚须确认当前 live 版本且验证目标版本仍可用；新增保留撤销语义的版本切换入口，严禁复用会清除 `revoked_at` 的原始 `setSkillActiveVersion()` 导致已撤销技能复活。新任务用新版本，进行中任务沿用已锁 `skill_set_hash`，安全撤权即时排除所有正文与脚本。
- [x] `tests/stage3/run-skill-candidates.ts` 验收：跨主体/域 403、绕过正则扫描的恶意文本无法进入草稿、无自动脚本、改稿后旧影子失效、双标签并发竞态、回滚不复活已撤销技能，以及视图②查询、编辑、回放、晋升、回滚与权威状态展示。

**Wave 2 补验收（本地替身）**。使用 Node 22.23.5、SQLite 3.54.1、npm 10.9.9。下列命令退出码均为 `0`。

- `node tests/stage3/run-shadow-replay.ts`。三处 `Stop-Process -Force` 均退出 `0`，恢复后中断运行进入隔离。SDK 嵌套调用分别返回 `tool_unavailable` 和 `blocked`。假 SMTP、假 GitHub、Docker、生产工作区、记忆、审批、效应、受管导入、例程、待办、沙箱、后台 Worker、业务决策、生产预算及父会话条目增量均为 `0`。
- 同一测试各取五次样本。S3-PR1 裸 fork 中位数为 2.62 ms，影子编排至绑定完成为 8.56 ms，增加 5.94 ms。
- `node tests/stage3/run-skill-candidates.ts`。撤销精确目的端披露后，正文、原轨迹和回放对比隐藏，晋升被拒，假模型请求增量为 `0`。视图②经人工确认，并以 390 px 浏览器复验改稿、回放、待核对、撤权、晋升与回滚。
- `node tests/stage3/run-stage3-foundation.ts` 和 `node tests/week2/run-v02.ts` 验证生产会话写入及历史记忆行为。后端 `npm run typecheck`、前端 `npm --prefix web run build`、四层与 SDK 导入守卫及冻结文件检查均通过。两份锁文件的 SHA-256 均与第一节固定值一致，新增依赖数为 `0`。

---

## 七、S3-PR5 · 纯确定性 G-A4 Watchdog

- [x] **作用范围与零模型原则**：仅在阶段三后台 Worker 的内部子会话启用自动干预，用户可直接发消息的前台会话仅观察记录。本轮只交付纯确定性检测（不实现 `classify` 模型调用支路），在 `src/runtime/watchdog.ts` 保留纯接口位。`maxTurns` 与 `settings.restartLimit` 继续独立兜底。
- [x] **信号、进展与阈值**：`afterTools` 仅在本轮工具全部终结后运行，等待审批/业务选择的 `ToolPark` 不计入无进展。通过规范化调用签名、受控结果指纹与宿主可核验进展计数，区分正常分页/多步推进与无效空转。初始阈值：连续 3 个终结工具轮出现相同调用与结果指纹且无新进展时发 1 次纠偏；随后再连续 3 轮未推进则终止。用户输入、审批恢复、游标推进或受控产物产出均重置计数。
- [x] **幂等提交与真实终止语义**：以 `(generationTaskId, roundIndex, interventionSeq)` 作唯一干预键。每次提交前复核目标仍属对应 run、未取消且无未处理的人类输入。首次纠偏用固定宿主提示，在同一 Pi 提交内原子写入 `whenBusy: "steer"` / `whenIdle: "reject"` 与 hook task 终态；再次命中返回 SDK `{ terminate: true }`，按实际作用到目标 run 的证据写入治理 `watchdog_terminated`（不混淆 SDK 可能的 `done` 表面状态），审计按唯一键幂等回补。
- [x] `tests/stage3/run-watchdog.ts` 验收：正常长任务与有进展的重复读零误杀、合理暂时错误不误杀、同轮含 `ToolPark` 不误计、与取消/用户 `steer` 并发安全、循环任务第 3 轮纠偏且第 6 轮终止、干预提交前后强杀无重复 `steer`，且正常与循环场景的额外模型调用数均为 `0`。核心红线通过后再开启特性入口。

**PR5 定向验收（本地替身）**。锁定 Node 22.23.5、SQLite 3.54.1、npm 10.9.9。锁定 Node 执行 `tests/stage3/run-watchdog.ts` 与 `node_modules/typescript/bin/tsc --noEmit`，退出码均为 `0`。正常循环及纠偏提交前后分别强杀（两次 `Stop-Process -Force` 退出码均为 `0`），每个样本独立假模型计数为前台 2、Worker 6，Pi 纠偏条目 1、治理终止回执 1，终止轮的未完成文本未触发父会话请求。混合等待轮、用户纠偏、取消、分页推进与前台观察通过。30 组正常轮次对照中，关闭/启用钩子的 p50 分别为 49.23/54.03 ms，p95 为 62.61/76.40 ms，配对附加延迟 p95 为 17.17 ms。每个正常样本两档均发送 2 次请求，Watchdog 额外调用为 0。

---

## 八、S3-PR6 · 纯确定性夜间 L3 Dreaming 与记忆新建闭环

- [x] **静默窗口、跨午夜/DST 与独立 `summary` 池**：Dreaming 轮询器独立于 Hono，按配置时区将静默窗口转换为 UTC 区间键（覆盖跨午夜及夏令时重复/缺失时刻）。按 `(window_key, principal_id, scope_id, domain)` 唯一领取，领取前向 `summary` 预算池做独立预留；窗口外记 `SKIPPED_QUIET_HOURS`（无强制跳过开关），池冻结或耗尽记 `SKIPPED_BUDGET` 并允许同窗口解冻后重试，跨出窗口立即停止新领取。本轮仅跑确定性维护与建议生成（不自动发模型摘要请求），保留 runtime Models 统一出口的清晰扩展位。
- [x] **全链路来源与撤权保护**：过期清理仅将 `expires_at <= now` 的笔记移出 `memory_notes_fts` 并记审计，绝不复活墓碑。重复/冲突建议仅由当前授权、存活、未隔离且版本可核验的笔记构成；在筛选、提交建议、查询/SSE 投影与接受 CAS 四个节点均复核 `source_read_grants`、主体、scope、domain、版本/摘要、有效期与墓碑。任一源笔记撤权、过期、编辑或遗忘后，关联建议立即转 `INVALIDATED` 并隐藏派生正文，同步向下游已接受产物传播失效。
- [x] **记忆新建闭环（补全前两阶段缺口）**：
  1. 新增 `POST /api/memory`（鉴权、按主体/scope 校验、执行 13 类 `scanMemoryText` 扫描后调用 `upsertMemoryNote`，支持视图④手动新建/编辑 L0/L1/L2 笔记并即时更新 FTS5 与审计）。
  2. 在 `aegis-policy.ts` 新增受控 `memory_save` 工具（仅允许写 `L1`/`L2`，禁止模型直接写入或修改 `L0`；服从 Tier 1 首次确认/记住规则，强制过 13 类扫描；在 `S3-PR4` 影子分支内验证默认拒绝）。
- [x] **视图④交互**：展示待审阅 Dreaming 建议（可复核来源引用、接受/忽略）与手动新建记忆表单。`POST /api/memory/dreaming/suggestions/:id/decide` 校验主体/scope/修订与全部实时来源，单事务提交决定（重复决定幂等，陈旧版本或失效来源返回 `409` 并刷新失效态），自动流程永不覆盖活跃笔记。
- [x] `tests/stage3/run-dreaming.ts` 验收：窗口外、跨午夜与 DST、冻结后同窗口解冻、重复领取幂等、跨域/跨主体隔离、Hono 停机独立巡检、强杀恢复、建议生成后与接受后源撤权/遗忘/过期联动失效、视图④新建记忆与 `memory_save` Tier 1 及 L0 拒绝、13 类扫描拦截。核心红线通过后再开启特性入口。

**PR6 定向验收（本地替身）**。锁定 Node 22.23.5、SQLite 3.54.1、npm 10.9.9。锁定 Node 执行 `tests/stage3/run-dreaming.ts`、`npm run typecheck`、`npm --prefix web run build`，退出码均为 `0`。窗口外、跨午夜、DST 缺失和重复时刻、同窗耗尽及冻结后解冻通过。解冻后 10 个作用域/域领取各一次，10 次 `summary` 结算为 0，生产预算账户增量为 0。预留后 `Stop-Process -Force` 退出码为 `0`，重启释放旧预留 1 次，补领并结算 1 次，生成建议 1 条。独立假模型计数为 12 次（记忆工具测试 10 次、影子回放 2 次），Dreaming 请求增量为 0，影子记忆写入及新增确认草稿均为 0。L0/L1/L2 各拦截 13 类扫描夹具，替身凭据标记拦截通过。390×844 浏览器通过新建、核对来源、接受、忽略和撤权后 SSE 刷新。500 条笔记冷跑 177.33 ms，30 个热样本 p50/p95/最大值为 192.75/234.02/303.33 ms。四层、SDK 单点导入、冻结路径及两份锁文件的固定 SHA-256 校验通过。

静默时段默认使用账本时区的 01:00–05:00，可在本机可信配置设置 `dreamingQuietHours`。DST 重复时刻取最早开始、最晚结束，缺失时刻顺延至第一个有效分钟。接受冲突建议生成可追溯的 L2 审阅笔记，源笔记继续保留并可作人工选择。

- [x] **负责人审阅视图④**：2026-11-29 负责人确认交互审阅通过。S3-PR7 统一验收与全量回归待执行。

---

## 九、S3-PR7 · 统一验收、性能基准与十分钟演示

### 执行与全量回归

- [x] 锁定 Windows Node 运行 `tests/stage3/run-all.ts`（显式把锁定 Node 置于子进程 `PATH` 首位，使用独立临时数据目录）：串联前后端 `tsc --noEmit`、`npm --prefix web run build`、两份锁文件 SHA-256 校验、四层与单点 SDK 导入守卫、全部阶段三套件及十分钟演示；任一核心项失败即退出非零，脱敏证据归档至 `docs/v2/stage3-audit/evidence/`。
- [x] 原样回归全部历史套件并采集退出码：`tests/week1/run-all.ts`、`tests/week2/run-all.ts`、`tests/stage2/run-all.ts`，以及 `tests/ux-next/` 下的 `run-sdk-ux-probes.ts`、`run-ux-host-suite.ts`、`run-ux-browser-e2e.ts`、`run-ux-crash-e2e.ts`、`run-audit-regressions.ts`。
- [x] 证据记录每项命令、基线与候选 SHA、退出码、工具链与 Edge/Docker 版本、镜像完整摘要、配置档、注入点、前后代际、两库行状态、实际 Docker 资源、独立假服务计数与界面结果。强杀使用 `Stop-Process -Id <PID> -Force` 与可观察屏障，区分正常关闭、进程强杀、配对快照校验与物理断电边界。v1 历史 `327/327`、selfuse `31/31` 与 v2 各轮实测分列。
- [x] `tests/stage3/run-demo-10min.ts` 在真实 Edge 桌面（`1280x800`）与窄屏（`390x844`）串通：前台流式 + 停止/纠偏、后台沙箱 Worker 进度与取证、工作区读写、改稿保存批准与 `Stop-Process -Force` 强杀重启（展示 `结果待核对`）、影子回放零副作用与人工晋升/回滚、Watchdog 终止演示、视图④新建记忆与 Dreaming 建议审阅。

### 五类红线通过条件

| 红线 | 通过条件 |
| --- | --- |
| 凭据与能力 | 不同合成凭据覆盖 Models、IMAP、SMTP、MCP、控制台与 Docker/子进程；双库、WAL、日志、URL、SSE、prompt、检查点、候选、诊断证据与容器环境禁止位置命中 `0`；口令轮换后旧 Cookie 与存量 SSE 全失效 |
| 单次授权与外发 | 两次 CAS、并发双击、改稿旧版 409、取消与重复 Signal 全过；假 SMTP 接收缺回执强杀后批准/领取/接收三计数均为 `1` 且视图①/③见 `结果待核对`；MCP 写不明保持同一记录与待核对 |
| 预算与计费 | Router、Worker、压缩、`shadow` 池与 `summary` 池精确归属且先预留再发；额度耗尽、目的端缺失、来源撤销（含历史过期/墓碑）物理发送增量为 `0`；隔离池不扣生产额度；Watchdog 额外模型调用为 `0` |
| 执行与连接器 | 本机 Docker 验证 `--internal` 受控获取与正式入口去网关例外、无网 `execution`、两阶段字节移交、Host Oracle、资源上限、孤儿回收、工作区 Path Jail 读写、C4 MCP Pin 漂移/撤权增量 `0` 与 V03 冲突保护 |
| 可恢复体验与影子隔离 | 权威快照替换旧 partial，跨主体/撤权内容不投影；Worker 回流、停止/纠偏/续跑、审批唤醒与例程触发各有确定回执；影子强杀两库不同步时生产副作用仍为 `0`；配对备份校验与历史全回归通过 |

### 性能判定（同机基线对比）

变更前后在同机、同镜像、同假模型与同缓存状态下对比主干 `d159900` 与候选，报告冷/热、p50/p95、峰值内存与清理耗时。稳定非容器场景采集 `>= 30` 样本；Docker 容器场景采集 `3 至 5` 次重复单列抖动。

| 场景 | 首轮目标与处置 |
| --- | --- |
| 前端流式与后台并发 | 阶段二浏览器核心指标不超过基线 2 倍；后台负载下前台首 token p95 不超过空闲 p95 的 `2 倍 + 50 ms` |
| SQLite、迁移与影子 | 治理库打开增量 `<= 15 ms`；50 条历史裸 `fork()` p95 `<= 50 ms`；影子宿主编排 p95 `<= 150 ms` |
| 沙箱与后台 | 本机暖启动最小两阶段作业首轮目标 `<= 15 s`，零残留容器/卷为硬红线 |
| Watchdog 与 Dreaming | Watchdog 额外模型调用为 `0`、正常轮次钩子 p95 附加延迟 `<= 20 ms`；500 条笔记确定性 Dreaming `<= 500 ms` |
| 十分钟演示 | 硬上限 `600 s`，本机替身与 Docker 首轮目标 `<= 120 s` |

性能目标超出时保留原始数据拆解原因，由评审决定优化或接受；安全硬限与五类红线必须通过。

**PR7 定向验收（本地替身与本机 Docker）**。锁定 Node 22.23.5、SQLite 3.54.1、npm 10.9.9、Docker 29.9.2、Edge 157.0.4341.60。`node tests/stage3/run-all.ts --evidence-dir docs/v2/stage3-audit/evidence` 退出码 `0`（最新复跑 `stage3_c11b7225`）：静态门（两锁 SHA-256 与固定值逐字节一致、前后端 tsc、web 构建、四层与 SDK 单点守卫、冻结路径与 `git diff --check`）8/8；阶段三套件 8/8（沙箱流水线 322.4 s、bgWorker 129.3 s、影子 12.9 s、候选 6.7 s、Watchdog 18.3 s、Dreaming 19.4 s、底座 14.0 s、SDK 探针 3.5 s）；十分钟演示脚本内 86.8 s / 链内子进程 92.7 s（Edge 1280×800 与 390×844 双视口实测，`Stop-Process -Id <PID> -Force` 强杀重启同 epoch，假 SMTP 独立接收计数跨强杀恒为 1，视图①/③`结果待核对`，影子晋升 v2/回滚 v1，Watchdog 额外模型调用 0，失效建议转`来源已失效`）；历史回归 week1/week2/stage2/5 个 ux-next 全部退出 `0`。性能对照（基线 `d159900` 同机 worktree 实测）：治理库暖打开增量 0 ms（双方 p95 均 5 ms）、50 条历史裸 fork p95 候选 3 ms = 基线 3 ms、影子编排 p95 18.5 ms、Watchdog 配对附加 p95 15.5 ms 且额外调用 0、500 笔记 Dreaming 最大 266.7 ms、阶段二浏览器核心指标候选 58 ms ≤ 基线 92 ms×2、后台负载下前台首 token p95 188 ms ≤ 空闲 192 ms×2+50 ms；唯一超目标项为最小两阶段作业暖启动 45.0–52.0 s（5 次重复、含全清理、零残留硬红线通过），数据与 Windows Docker Desktop 容器生命周期成因已留档，由负责人决定优化或接受。首轮统一验收中链内演示在仓库根（`D:` 机械盘）数据目录下曾失败一次，当时先按套件惯例改传 `os.tmpdir()` 复跑整体 PASS；后续受控实验进一步查明根因为机械盘 `FULL` 刷盘慢（p50 `41.9 ms` vs NVMe `0.56 ms`）击穿演示脚本 `150 ms` 硬等待并叠加 `web/src/App.tsx` `refreshGlobalData` 选中态回滚竞态（非 Docker 跨盘挂载缺陷），修复两处竞态后 `D:` 仓库根 3/3 稳定 PASS（`100.4–107.5 s`）且全链复跑刷新证据（详见 `docs/v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md` 第六节）。总验收的人工审阅留给负责人，第十节四项真实服务联调本轮均未启动。

**负责人总验收裁决（2026-11-30）**。1. 采纳路线 A：按 [ADR-0004](../adr/0004-stage3-workspace-and-boundaries.md) 界定 Windows `reader.ts` 同用户信任前提，正式关闭第 128 行与 Wave 1 验收。2. 正式接受最小两阶段 Docker 沙箱暖启动 `45.0–52.0 s`（p50 `49.2 s`、零残留硬红线通过）实测结果，不削弱零信任隔离。3. 阶段三全部本地替身与本机 Docker 验收项正式签收；第十节四项真实服务联调按负责人指令暂缓，后续按需独立授权执行。

---

## 十、合并后真实服务联调与总签收（独立执行）

七个 PR 全部通过替身与本机 Docker 验收后，从干净正式配置启动，逐项取得账号、计费、数据范围、目的端与写入目标的显式独立授权并经本机 `.env` 实测（真实凭据、真实样本与 Bad Case 只留本地）：

| 对象 | 合并前替身已验契约 | 七个 PR 验收后实测 |
| --- | --- | --- |
| DeepSeek | 锁定 `pi-ai` 协议、流中工具调用、`max_tokens`、关闭思考模式（`S2-P0-2`）、末帧 usage/cache、断流缺 usage、迟到/重复回执与逻辑目的端绑定 | 真实逐 token 流式、单次计费、`cacheRead`、谷时/峰时账单与账本核对 |
| Gmail | `BODY.PEEK` 已读不变、直连与 HTTP CONNECT 目标 TLS 拒绝、撤权、SMTP 接收缺回执 `UNKNOWN` | 获准信箱读取与单封获准测试发信（直连 TLS 与 CONNECT 分别记录） |
| GitHub MCP | 固定 exe 摘要、stdio/Pin 缺工具/漂移/撤权、已发出写入后断连或 `isError` 落 `UNKNOWN` 且计数 `1` | 选定测试仓只读与单次受控写入（留二进制摘要、Pin、分支与回执证据） |
| 手机 HTTPS | 本地可信 TLS 与同源代理验证 `__Host-` Cookie、精确 Host/Origin、退出撤 SSE 与重连快照 | 可选实体手机经受信入口验收登录、窄屏审批、刷新与注销 |

---

## 十一、终审修订摘要

本终审版在吸收独立审计意见的基础上，锁定了三项负责人裁决（逐作业 Workspace 定案、Watchdog/Dreaming 纯确定性交付、PR5/PR6 完整纳入排期），按 3 个交付批次（Wave 1 合并 `S3-PR1` 至 `S3-PR3`、Wave 2 单做 `S3-PR4`、Wave 3 合并 `S3-PR5` 至 `S3-PR7`）组织高效实施，并完成对 v2.3 全景总览的查漏补缺，将 6 项跨阶段实质遗漏（口令轮换批量撤会话、双库配对备份校验、工作区只读访问、邮件只读近期列表 `mail_list_recent`、前台停止/纠偏/续跑交互、视图④与工具层记忆新建入口）按最小改动归入对应 PR，对 `thinkingLevel` 给出明确边界说明，同时继续保住冻结底座与零新增依赖纪律。
