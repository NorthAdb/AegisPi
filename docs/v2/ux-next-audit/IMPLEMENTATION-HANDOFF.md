# AegisPi v2 工作流体验改造（UX-Next）开发交接与审计报告

**日期**：2026-11-28（香港时间）  
**基线分支与提交**：`v2` / `24a4bbb11a96197f1895101e5ac2383d0953eace`  
**候选分支**：`v2-ux-next`  
**代码候选提交 SHA**：`dd62e1eb2ef4ee80d9e40efe63b6b4fd85954ece`（25 files changed, +7134 / -34；随后仅追加本交接报告与脱敏证据 JSON）  
**历史基线说明**：v1 零信任基线历史成绩（`327/327`、`selfuse 31/31`，封存于 tag `v1-zero-trust-baseline`）仅作历史记录单列，不计入本次 v2 实测结果。

---

## 1. 锁定环境与依赖完整性

| 项目 | 实测值 |
| --- | --- |
| 操作系统与架构 | Windows (`win32`, `x64`) |
| 锁定 Node / 内置 SQLite | `D:\AegisPi\tools\node-v22.23.5\node.exe`（`v22.23.5`）/ `node:sqlite`（`3.54.1`） |
| 锁定 npm | `10.9.9` |
| 锁定 Pi 三包 | `@earendil-works/pi-durable@1.6.0`、`@earendil-works/pi-mcp@1.6.0`、`@earendil-works/pi-ai@1.6.0` |
| 根 `package-lock.json` SHA-256 | `795485bdfbf93215f07ba67e2185bc513cca3f39879cebff6830b79d0cd8d291`（与基线完全一致） |
| 前端 `web/package-lock.json` SHA-256 | `3661add865032c97d52fd73626aa3ef7404df72883cd7a5d6eceecf34b8234e3`（与基线完全一致） |
| 分层守卫与单点导入 | 全仓仅 `src/runtime/` 导入 `@earendil-works/pi-*`，`layerBoundary.violations = []` |
| 冻结底座零修改 | `src/governance/approvals.ts`、`effects.ts`、`budget.ts`、`src/capabilities/workspace/importer.ts`、`package-lock.json` 零改动 |

---

## 2. 变更文件清单（`24a4bbb..dd62e1e`）

| 分层 | 文件 | 职责 |
| --- | --- | --- |
| L1 治理内核 | `src/governance/db.ts` | Migration 10 向前幂等迁移：`business_decisions`、`decision_signal_outbox`、`routine_drafts`、`personal_todos`、`conversation_runs`、`agent_personas` 及 `routine_triggers` 按触发追踪列（`run_number`、`actual_fired_at`、`result_summary`、`completed_at`） |
| L1 治理内核 | `src/governance/decisions.ts` | 业务选择卡状态机（默认 7 天期限、CAS 版本答复、幂等键重放、过期/取消、outbox 投递与 `consumed_count` 消费依据、权限过滤） |
| L1 治理内核 | `src/governance/todos.ts` | 个人待办 CRUD、版本冲突校验、幂等完成/重开、来源会话权限校验 |
| L1 治理内核 | `src/governance/runs.ts` | 会话运行摘要与账本费用拆分（已结算/冻结/保守）；顶栏「操作记录」受权投影（按日期分组、类别筛选、稳定游标分页、严格主/域/代际过滤与受控原因白名单） |
| L1 治理内核 | `src/governance/persona.ts` | 单个人智能体人设（`SOUL.md` 纯文本）、版本管理、内容摘要及模型目的端出站授权核验 |
| L2 能力层 | `src/capabilities/timers/routines.ts` | 例程持久化草稿（版本、缺失字段/默认值标识、`previewHash` 校验、确认幂等）、触发期序号与独立结果留存（兼容 Stage 2 P0-5 归属不变量） |
| L2 能力层 | `src/capabilities/memory/store.ts` | `exportAuthorizedMemoryMarkdown` 按当前主体/作用域与实时 `source_read_grants`、墓碑过滤生成 `MEMORY.md` |
| L3 运行时 | `src/runtime/console-facade.ts` | 导出新增 L2 门面方法，保持 L4 不直连 L2 |
| L3 运行时 | `src/runtime/extensions/aegis-policy.ts` | `AegisDecisionSignal`、`ask_user_decision`（持久 `ToolPark` 挂起与续跑读取权威答复）、`routine_draft_propose`、`todo_create`、`todo_complete` |
| L3 运行时 | `src/runtime/extensions/aegis-context.ts` | `section("aegis-persona")`（按运行绑定版本、下一次请求生效、按业务数据走目的端披露授权与 `recordConversationSource`）及 `GenerationTask` `afterRun` 运行边界收口 |
| L3 运行时 | `src/runtime/harness.ts` | `deliverPendingOutbox` 统一投递 `decision_signal_outbox`（含 duplicate memo 核验、closed 消费依据核验与 `onAfterDecisionSignalBeforeAck` 断点 2 测试钩子）、维护循环过期扫描、聊天命令创建运行记录、例程触发带入运行号 |
| L4 Web 网关 | `src/web/server.ts` | 快照扩展（`businessDecisions`、`routineDrafts`、`runs`）；聊天定向答复 `targetDecisionId`；新增 `/api/decisions*`、`/api/routine-drafts*`、`/api/todos*`、`/api/audit-log`、`/api/persona`、`/api/memory/export` |
| 独立前端 | `web/src/client/api.ts`, `App.tsx`, `components/InlineDecisionCard.tsx`, `components/InlineRoutineDraftCard.tsx`, `components/AuditLogDrawer.tsx`, `views/ChatView.tsx`, `ApprovalsView.tsx`, `WorkspaceView.tsx`, `MemoryView.tsx`, `SettingsPanel.tsx` | 顶栏「操作记录」抽屉、聊天内业务选择卡/例程草稿卡/工作回执、审批视图待回答与个人待办分区、工作台按期触发历史、记忆 `MEMORY.md` 预览导出、设置内「人设」编辑与授权 |
| 新增测试套件 | `tests/ux-next/run-sdk-ux-probes.ts`, `tests/ux-next/run-ux-host-suite.ts`, `tests/ux-next/run-ux-browser-e2e.ts` | §3.1 SDK 契约探针、§3.2–§3.6 + §4 宿主与恢复集成套件、§5.1 Edge 桌面（1280×800）+ 窄屏（390×844）正式入口纵切 |

---

## 3. 按任务书 §3 与 §4 逐项核对结果

| 章节 | 范围与核心验证 | 状态 | 实测关键依据与独立计数 | 脱敏证据 |
| --- | --- | --- | --- | --- |
| **§3.1 SDK 运行关联与等待** | `observeConversation`、`observeTaskGraph`（仅活跃任务，终结后移除）、`afterRun` `RunSummary`（仅回答/继续触发，失败/取消不触发）、忙队列排队、压缩、Worker、两次连续等待不同 Signal key、过期 `closed`、duplicate memo 核验、双跨库断点 | **PASS** | `afterRunCount=6`、`continueRunFirstMatchesFailureFirst=true`、`afterRunFiredOnFailure=false`、`activeTasksAfterIdle=0`、`twoStepResumptionCount=1`、`duplicateMemoVerified=true`、`bp1ConsumedCount=1`、`bp2ConsumedCount=1`、`fakeModelTotalPhysicalRequests=10+9` | [ux-sdk-probes-evidence.json](evidence/ux-sdk-probes-evidence.json) |
| **§3.2 业务选择卡与恢复** | 双标签并发答复竞态、跨主体 403、定向聊天答复、断点 1（落盘未投递重启补发）与断点 2（Pi 已受理未 ACK 重启核验） | **PASS** | `dualTabStatuses=[200,409]`、`resumedConsumedCount=1`、`bp1ConsumedCount=1`、`bp2Final={consumed_count:1,outbox_state:"ACKED"}`、`fakeSmtpTotalReceived=0` | [ux-host-suite-evidence.json](evidence/ux-host-suite-evidence.json) |
| **§3.3 例程草稿与多期独立触发** | 草稿 v1→v2→v3 改稿、旧版本 409、双击并发确认幂等仅 1 个例程、可控时钟触发两期并共存待回答、先答第 2 期再答第 1 期且各自保留独立会话与结果 | **PASS** | `routineCount=1`、`trigger1ConvId="14"`、`trigger2ConvId="26"`、`independentTriggerSummariesPreserved=true`、`fakeSmtpTotalReceived=0` | [ux-host-suite-evidence.json](evidence/ux-host-suite-evidence.json) |
| **§3.4 个人待办** | 创建、编辑版本递增、完成与幂等重试、重开、从待办起草例程保持源待办独立、UI 添加与切换 | **PASS** | `personalTodoCreatedAndCompleted=true`（宿主套件与浏览器 E2E 均过） | [ux-host-suite-evidence.json](evidence/ux-host-suite-evidence.json) · [ux-browser-e2e-evidence.json](evidence/ux-browser-e2e-evidence.json) |
| **§3.5 运行摘要、回执与顶栏操作记录** | 运行摘要含账本费用、多步工作回执、顶栏操作记录按日期分组与主/域权限过滤、敏感值零泄露、桌面与窄屏可达 | **PASS** | `ownerAuditCount=14`、`otherAuditCount=0`、`workReceiptRendered=true`、`auditLogDrawerDesktopAndMobile=true` | [ux-host-suite-evidence.json](evidence/ux-host-suite-evidence.json) · [ux-browser-e2e-evidence.json](evidence/ux-browser-e2e-evidence.json) |
| **§3.6 人设与 `MEMORY.md`** | 双版本人设（v1→v2 生效）、撤销目的端授权后既有受污染会话出站硬拦截（物理请求增量 0）且新会话不带人设、`MEMORY.md` 预览/导出排除已遗忘与撤权/跨主体条目 | **PASS** | `personaRevokedHits=0`、`memoryExportKeptCount=1`、`memoryExportAfterRevokeCount=0`、`personaSavedInSettings=true`、`memoryMarkdownPreviewRendered=true` | [ux-host-suite-evidence.json](evidence/ux-host-suite-evidence.json) · [ux-browser-e2e-evidence.json](evidence/ux-browser-e2e-evidence.json) |
| **§4 升级夹具与旧库兼容** | 模拟基线 `24a4bbb`（无 Migration 10 表）配对库，验证首次打开向前迁移与二次打开幂等，保留原 `runtime_epoch` 与会话作用域 | **PASS** | `epochBefore` 与 `preservedConversationId="8"` 完好保留，二次 reopen 幂等 | [ux-host-suite-evidence.json](evidence/ux-host-suite-evidence.json) |

### §3.1 实测确认的 SDK 行为与降级说明

1. **`observeTaskGraph()` 仅呈现活跃任务**：任务进入 terminal 状态后即从图谱移除（实测 `activeTasksAfterIdle = 0`），因此已完成步骤、工作回执与历史归属统一由已提交 entries 与宿主 `conversation_runs` / 账本表提供。
2. **`afterRun` 仅在回答或 `terminate` 边界触发**：实测 `model_error` 与 `aborted` 均不触发 `afterRun`（`afterRunFiredOnFailure = false`）；`continue` 续跑成功后 `afterRun` 会携带原失败运行的 `first` 边界（`continueRunFirstMatchesFailureFirst = true`）。
3. **无需要新增上游 ADR**：`@earendil-works/pi-durable@1.6.0` 在 Windows + Node `22.23.5` + SQLite `3.54.1` 下对 `ToolPark`、多 key 连续等待、memo 复核与双断点恢复全部符合预期，未出现推翻前提的 SDK 缺陷。

---

## 4. 全量复跑命令与实测结果（§5.2）

以下命令均在 `D:\AegisPi\aegis-pi` 使用锁定工具链与隔离临时目录执行（无真实模型计费、无真实邮件/GitHub 外部写入）：

```powershell
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
$node = 'D:\AegisPi\tools\node-v22.23.5\node.exe'
$env:PATH = 'D:\AegisPi\tools\node-v22.23.5;' + $env:PATH
$base = Join-Path $env:TEMP "aegispi-ux-final-$ts"

& 'D:\AegisPi\tools\node-v22.23.5\npm.cmd' --prefix web run build
& $node tests/week1/run-all.ts --data-dir "$base\w1-d" --evidence-dir "$base\w1-e"
& $node tests/week2/run-all.ts --data-dir "$base\w2-d" --evidence-dir "$base\w2-e"
& $node tests/stage2/run-all.ts --data-dir "$base\s2-d" --evidence-dir "$base\s2-e"
& $node tests/ux-next/run-sdk-ux-probes.ts --data-dir "$base\ux1-d" --evidence-dir docs/v2/ux-next-audit/evidence
& $node tests/ux-next/run-ux-host-suite.ts --data-dir "$base\ux2-d" --evidence-dir docs/v2/ux-next-audit/evidence
& $node tests/ux-next/run-ux-browser-e2e.ts --data-dir "$base\ux3-d" --evidence-dir docs/v2/ux-next-audit/evidence
```

| 套件 | `runId` / 产物 | 退出码 | 状态 | 核心计数与结论 |
| --- | --- | --- | --- | --- |
| 前端类型检查与构建 (`npm --prefix web run build`) | `web/dist` | `0` | **PASS** | `tsc --noEmit && vite build` 成功（18.96s） |
| 第一周全量回归 (`tests/week1/run-all.ts`) | `week1_2e1e6de4` | `0` | **PASS** | `typecheck=0`、`S1-S5`、`W1-A (9/9)`、`W1-B (smtp=1, UNKNOWN)`、矩阵 `25/25` 全过 |
| 第二周全量回归 (`tests/week2/run-all.ts`) | `week2_d8051494` | `0` | **PASS** | `typecheck=0`、`layerBoundary=[]`、`V01-V06` 全过、`S6 (totalForbiddenHits=0)` |
| 阶段二全量回归 (`tests/stage2/run-all.ts`) | `stage2_04a8f1a0` | `0` | **PASS** | 锁文件校验、`tsc`、分层守卫、`p0Core` (`s2_p0_28b7c978`)、桌面/窄屏 E2E (`s2_browser_e76c2011`) 全过 |
| UX-Next SDK 探针 (`tests/ux-next/run-sdk-ux-probes.ts`) | [ux-sdk-probes-evidence.json](evidence/ux-sdk-probes-evidence.json) | `0` | **PASS** | `UX-P1`、`UX-P2` 全过 |
| UX-Next 宿主与升级套件 (`tests/ux-next/run-ux-host-suite.ts`) | [ux-host-suite-evidence.json](evidence/ux-host-suite-evidence.json) | `0` | **PASS** | `§3.2`、`§3.3–§3.6`、`§4` 升级夹具全过，`fakeSmtpTotalReceived=0` |
| UX-Next 浏览器纵切 (`tests/ux-next/run-ux-browser-e2e.ts`) | [ux-browser-e2e-evidence.json](evidence/ux-browser-e2e-evidence.json) | `0` | **PASS** | Edge `1280x800` + `390x844`，`src/index.ts --stage 2`，`fakeModelTotalPhysicalRequests=2`，`fakeSmtpTotalReceived=0` |

---

## 5. 未完成项与审计注意事项

1. **真实外部账号联调（未执行，按约束默认关闭）**：真实模型计费、真实 Gmail 读/发与真实 GitHub MCP 写入按 `AGENTS.md` 第 3 条在本轮保持关闭，全部验证均使用合成数据与本机独立假服务。
2. **保留工作树原有未跟踪规划文档**：基线工作树中已有的 3 个未跟踪规划文档（`docs/v2/UX-NEXT-HANDOFF-DRAFT.md`、`docs/v2/UX-NEXT-IMPLEMENTATION-PLAN.md`、`docs/v2/UX-REFERENCE-RESEARCH.md`）按交接要求完整保留于工作树，未做覆盖或删除。
3. **最终验收口径**：本报告为开发自测与交接记录，最终验收以 Codex 针对候选分支 `v2-ux-next` 的独立审计结果为准。
