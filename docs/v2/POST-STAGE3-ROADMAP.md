# AegisPi v2 后续演进路线与待做清单（Post-Stage-3 Roadmap）

> **基线状态**：2026-11-30，GitHub 默认分支已切换为 `v2`，阶段一至阶段三本地替身、本机 Docker 与 Edge 全部门禁已签收（见 [阶段三统一验收总清单](stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) 与 [ADR-0004](../adr/0004-stage3-workspace-and-boundaries.md)）。
>
> 本文汇总阶段三收官后已确认的后续演进项、优先级排序与**可直接进入开发的落地级技术方案**，同时明确永久不触碰的安全红线。后续实施每项均须继续遵守 [AGENTS.md](../../AGENTS.md) 的四层单向依赖、双库物理分权、单点 Pi SDK 导入与零接触凭据铁律。

---

## 一、优先级总览

| 编号 | 优先级 | 事项 | 当前状态 | 说明 |
| --- | --- | --- | --- | --- |
| `R-00` | **P0** | GitHub 默认分支切换至 `v2` | **已完成** | 2026-11-30 已切换 `NorthAdb/AegisPi` 默认分支为 `v2` 并同步本地 `origin/HEAD` |
| `R-01` | **P0** | 任务书 3 第十节真实外部服务联调 | **进行中（1/4 已签收）** | **DeepSeek 阶段三全链已完成**（见 [R-01 DeepSeek 报告](stage3-audit/R01-DEEPSEEK-LIVE-REPORT.md)）；Gmail、GitHub MCP v2.1.0、可选手机 HTTPS 待逐项授权 |
| `R-01B` | **P1** | 常用 Agent 形态易用性与一键授权升级 | **已完成** | 2026-12-01 已落地（`eec61ec`）并完成真机核验：`scripts/start-local.ps1`、端口冲突报 PID、DPAPI 固定口令、界面选工作区/预算、L1/L2 与工作区版本化送模授权 |
| `R-02` | **P1** | Pi 原生 `thinkingLevel` 思考档位与流式思考面板 | **已完成** | 2026-12-01 已落地（`d57c111`）并完成真实 DeepSeek `low`/`high` 多轮思考流、工具调用与重连快照真机核验 |
| `R-03` | **P1** | `router/worker` 双槽位无重启纯内存热切 | **已完成** | 2026-12-01 已落地（`d57c111`）并通过飞行中 Worker 隔离回归与真机 `model_slots_hot_swapped` 核验 |
| `R-04` | **P1** | 个人待办主动到期提醒（控制台在线态） | **已完成** | 2026-12-01 通过 30 秒轮询、主体与作用域隔离、SSE 快照与增量验收，以及 R-05B 双库备份、迁移 11 → 12 与还原冷启动演练 |
| `R-05` | **P1** | `web/` PWA 安装形态与实体手机 HTTPS 真机验证 | **静态壳与本地 HTTPS 自动化已通过，待实体手机真机验证** | 2026-12-01 通过 Edge 390×844 安装条件、静态缓存清单、离线提示、`__Host-` Cookie、登出撤 SSE 与口令轮换；浏览器使用临时 SPKI、Node 使用请求级 `ca` |
| `R-05B` | **P1** | 双库一键还原与升级前迁移/回滚演练 | **已完成** | 2026-12-01 已落地（`33b7e3d`）：`--restore-paired-backup` 停机独占锁、二次哈希防篡改、中断哨兵与回滚演练全部通过 |
| `R-06` | **P2** | Watchdog 三层增强（滑窗/结构指纹/进展信号/低频裁判） | **已完成** | 2026-12-01 已落地（`b493a8a`）并通过全量验收 `stage3_70da87e1`：默认零额外模型调用（附加延迟 p95 `10.5 ms`），显式启用后经 `summary` 池在 Pi 事务外最多裁判一次 |
| `R-07` | **P2** | L0–L3 Dreaming 三层增强（中文跨标题/受控 LLM 提案/L0 预算化） | **已完成** | 2026-12-01 已落地（`1dfdd2a`）并通过全量验收 `stage3_70da87e1`：中文跨标题匹配、可恢复归档、L0 硬预算与增量巡检通过，默认摘要请求 `0`，迁移 `12 → 13 → 12` 回滚演练通过 |
| `R-08` | **P2** | 受控自进化 C1/C2/C3 加厚（人工触发起草 + 多会话 A/B 影子回放） | **已完成** | 2026-12-01 已落地（`e762be6`）并通过全量验收 `stage3_70da87e1`：手动起草白名单、3 组配对 A/B 回放并发峰值 2 且生产副作用全 `0`，迁移 `12 → 14 → 12` 回滚演练通过 |
| `R-08B` | **P2** | Web 控制台向 Pi 官方原生 Elanor UI 过渡（方案 A） | **已完成** | 2026-12-02 已落地（`e15ed74` / `25ee20d` / `9409281`，见 [ADR-0005](../adr/0005-web-elanor-native-ui.md)）并通过全量验收 `stage3_e9ff434b`：仅解冻并双锁 `web/` 引入锁定版 `@earendil-works/elanor-*` 与 React `19.3.0`（零 Chord、零外链 CDN），交付三态主题、可折叠拖宽侧栏、Activity 时间线、内联治理卡、四视图统一与 `Ctrl/Cmd+K` 命令面板，桌面 `1280×800` 与窄屏 `390×844` 浅/深色 49 张 Edge 实测零报错、零 `ResizeObserver` 告警、零 CSP 违规、零横向溢出 |
| `R-08C` | **P1** | 日常可用性补齐（第 1 批）：安全联网抓取/搜索 + 对话体验与会话检索 + 运维容错 | **已完成** | 2026-12-03 已落地（`2c8dc66` / `5d29fc0` / `6a6cea8`）并通过全量验收 `stage3_e4e349d2`：宿主防 SSRF `web_fetch`（拦截 22 项）与可选只读 `web_search`；安全 Markdown 表格/外链/引用/斜体、整条复制、Pi 原生 `fork()` 重生成/编辑重发、手动压缩、会话命名/归档删除/FTS5 中英文检索（撤权清零）与导出；失效工作区启动降级、备份自动 checkpoint、`scripts/manage-local.ps1` 命名管道优雅停机与 `14 → 15 → 14` 回滚演练全部通过 |
| `R-08D` | **P1** | 日常可用性补齐（第 2 批）：多模态聊天附件 + 工作区在线交互 + 通用受控 MCP | **已完成** | 2026-12-03 已落地（`d74ec1a` / `72bc4eb` / `50aabdc`）并完成全量验收 `stage3_e4e349d2` 与 DeepSeek V4.1 Flash 真实看图探针核验（`1` 次物理请求、`199` in / `1` out、`upperMu 300020`，已解锁 `verifiedLiveWire: true`）：支持 PNG/JPEG/WebP 贴图与 `.txt/.md/.docx/.pdf` 文档附件（`15 → 16 → 15` 回滚与跨主体 `403` 通过）、工作台在线预览/下载/拖拽上传与目录点选、通用 C4 Pin 受控 stdio MCP（零凭据泄漏、漂移隔离与审批写生效） |
| `R-08E` | **P1** | 借鉴 Pots（第 1 批）：Prompt Cache 分级与观测 + 流式跨分片脱敏 + 记忆新鲜度与 L0 预算状态 | **已签收（dd1188d），全量验收通过** | 零新依赖优先落地：分级 `cacheRetention`、`fork()` 同前缀 `ProviderDoc.sessionId` 受控复用、视图④与回执缓存命中率观测；流式边界跨 chunk 密钥脱敏；`memory_recall` 年龄提示与 L0 预算状态行 |
| `R-08F` | **P2** | 借鉴 Pots（第 2 批）：零噪音例程（失败去重 + 受控只读预检）+ 后台 Worker 活态观测与软中断 | **已签收（4e4cc2c），全量验收通过** | 例程连续失败只告警一次直到恢复、宿主内置只读预检无变化 0 Token 跳过；后台 Worker 展示当前工具/耗时/最近脱敏输出，并支持仅中断卡住工具调用的 `interrupt` |
| `R-09` | **P2** | 借鉴 Pots（第 3 批）：受控 QuickJS Code Mode 与零前缀抖动 MCP 编排 | **已签收（ab54bdf），全量验收通过** | 复用 `@earendil-works/pi-durable@1.6.0/codemode` 确定性重放沙箱，将已 Pin 的只读 MCP 工具通过 `callers: ["tools"], deferred: true` 收口至命名空间，保住 Prompt Cache 且严守只读白名单与零凭据边界 |
| `R-09B` | **P2** | 借鉴 Pots（第 4 批）：Elanor 前端排版、表单防丢草稿与零依赖表格/图表打磨 | **已签收（67d8f99），全量验收通过** | 纯前端 `web/` 零新依赖体验升级：中英文标点与行高排版细化、审批改稿/业务选择卡安全草稿保护（登出/提交即清、零密钥落盘）、表格本地化排序/筛选与纯内联 SVG 成本/缓存图表（严守严格 CSP） |
| `R-14A` | **P0** | 实机体验走查修复（Batch A）：核心交互 Bug、工作区目录白名单与草稿/运维闭环 | **已签收（f38a44d / 92df93d）** | 修复实机浏览器走查暴露的 7 项 P0 缺陷（侧栏独立滚动、工作区未授权友好降级与一键授权、回执展开防遮挡与工具计数、`操作记录` `runId` 过滤、设置页粘性生效条、记忆 FTS5/`MEMORY.md` 预览、例程与记忆草稿保留）+ 工作区目录前缀 `readPaths`（UX-2）+ `manage-local.ps1 -Action copy-token`（UX-0）+ 小图预览修复 |
| `R-14B` | **P1** | 日常顺手度打磨（Batch B）：预算人民币/美元展示、附件减负、代码阅读与成本图表重构 | **已签收（84fc7d2 / 92df93d）** | 底层整数 `μUSD` 不变，前端统一支持 `¥`/`$` 展示输入与临时预留分离（UX-1）；附件确认文案、禁用提示与同会话免重复勾选（UX-3）；代码块高亮与单块复制、新建对话空态与快捷键提示；重排「记忆与成本」双栏布局与按预算上限绘图的 SVG 图表、修复多处 `<select>` 错行与黑话降噪 |
| `R-14C` | **P2** | 借鉴 Pots 二期收口（Batch C）：Path Jail 加固、中文上下文翻页、工具图片边界与诊断纪律 | **已签收（1f1549f / ADR-0007）** | 吸收 `pi-durable-bot` 剩余 5 项高价值特性：Windows Path Jail 上标设备名/ADS/`bigint` 句柄加固、中文校准上下文水位线与一键翻页交接、SDK `images/fit` 工具图片防污染边界、单轮只读耗时树与低缓存成本占比汇总、Dreaming 事实优先纪律 |
| `R-10` | **P3** | Telegram 双向通道 | 低优先级 | 独立重新接入，强制作用域降级、CONNECT 代理与宿主不可伪造审批挑战（吸收 Pots 实踩坑：无历史反查/24h 窗口、崩溃窗口防重发、群升超级群地址迁移、五词抽象与防抖合批） |
| `R-11` | **P3** | CalDAV 日历只读与草稿适配 | 低优先级 | 只读优先，写入走 Tier 1/2 审批 |
| `R-12` | **P3** | 第二家真实模型供应商接入与对账 | 低优先级 | 新增 `VerifiedModelBoundContract` 并跑实测计费对账 |
| `R-13` | **P3** | 核心治理状态机属性测试（`fast-check`）与可选 TLA+ 规约 | **暂缓（低优先级）** | 借鉴 Pots 方法论：针对两次 CAS 审批/`UNKNOWN` 恢复、三池微美元并发预留与例程防重补充随机故障序列属性测试；按需实施 |

---

## 二、P0：上线自用前置闭环

### `R-00` GitHub 默认分支切换至 `v2`（已完成）

- 已于 2026-11-30 通过 `gh repo edit NorthAdb/AegisPi --default-branch v2` 完成切换，仓库首页默认展示 `v2` 分支与新版 [README.md](../../README.md)；历史 v1 完整快照继续封存于 `main` 与 Tag `v1-zero-trust-baseline`（`3a88b68`）。

### `R-01` 任务书 3 第十节真实外部服务联调

严格按 [TASKBOOK-3-STAGE3.md 第十节](TASKBOOK-3-STAGE3.md#十合并后真实服务联调与总签收独立执行) 逐项显式授权后执行，每项独立登记证据与供应商对账，互不打包放行：

1. **真实 DeepSeek 阶段三全链（已完成 · 2026-11-30 签收）**：已完成逐 token 流式对话、工具调用与 `disclosure_denied` 双门硬拦截、前台停止/纠偏、后台 Worker + 两阶段 Docker 沙箱（Host Oracle 通过、0 残留、前台并发不阻塞）、17 笔宿主微美元账本（16 笔实结 `$0.004469`、86.2% 缓存命中率）与 DeepSeek 官方账单对账，以及 `R-02` 前置 wire/usage 硬核对，详见 [R01-DEEPSEEK-LIVE-REPORT.md](stage3-audit/R01-DEEPSEEK-LIVE-REPORT.md)。
2. **真实 Gmail 只读与单封测试发信**：先验 `EXAMINE + BODY.PEEK` 不改 `\Seen`，再在明确授权的发件账号与收件人白名单内验证改稿 -> 两次 CAS -> 单封发信与脱敏审计。
3. **真实 `github-mcp-server.exe`（v2.1.0 SHA-256）**：核对官方二进制 SHA-256、只读工具核准与选定测试仓白名单写入（验证受保护分支与 `.github/workflows/*` 仍硬拒）。
4. **可选实体手机 HTTPS**：配合 `R-05` 完成真实 HTTPS 同源入口联调。

---

## 三、P1：核心交互流畅度与日常自用体验升级

### `R-01B` 常用 Agent 形态易用性与一键授权升级

**目标**：解决 `R-01` 真机自用暴露的启动繁琐与网页端授权入口缺口，在不削弱任何零信任边界（Path Jail、登录态防本地跨站、双门送模授权）的前提下，达到主流本地 Agent 开箱即用的顺手体验。

**落地改动清单**：

1. **默认 SSD 用户数据目录与一键启动脚本（`src/index.ts`、`scripts/start-local.ps1`）**：
   - 未显式传 `--data-dir` 时，在 Windows 上默认落至本机 SSD 用户目录（如 `%LOCALAPPDATA%\AegisPi`），不再默认写入仓库目录；
   - 提供一键启动脚本：自动使用锁定 Node `22.23.5`、启动前检测监听端口是否被残留进程占用并给出明确 PID 提示、首次启动自动生成固定本机口令存盘/DPAPI 复用（重启保持浏览器 Cookie 登录态，仅手动轮换时全端踢出），并支持自动打开浏览器。
2. **控制台界面选择与显式授权工作区（`src/web/server.ts`、`src/governance/operator-settings.ts`、`web/src/views/SettingsPanel.tsx`）**：
   - 在设置页与顶栏提供人类操作员专属的「工作区文件夹」选择与只读/受管写入白名单确认交互，由宿主校验并写入受管配置与 `source_read_grants`（模型无权修改该接口，且继续严格受 `path-jail` 约束）；同步支持在设置页调整本机预算上限并持久化。
3. **补齐 `L1/L2` 笔记与受管工作区一键送模按钮（`src/web/server.ts`、`web/src/views/MemoryView.tsx`、`web/src/views/SettingsPanel.tsx`）**：
   - 补齐目前仅 `L0` 冻结快照有「授权发送给模型」按钮的缺口，支持所有者在界面按需对指定 `L1/L2` 笔记或工作区已授读路径显式签发/撤销 `model_disclosure_grants`。

**验收标准**：新终端一行脚本或双击即可启动并保持登录态；端口冲突时直接报占用 PID 而非静默连到旧实例；在界面切换工作区与授权送模后立即生效且仍严格阻断越界路径与未授权外发。

---

### `R-02` Pi 原生 `thinkingLevel` 思考档位与流式思考面板

**目标**：还原 Pi 原生流畅的思考档位切换与流式思考过程展示，同时完整保住 `S2-P0-2` 预算上界守恒契约。

**前置硬核对（已于 2026-11-30 实测通过，正式解锁）**：已在 `R-01` 真实 DeepSeek 联调中完成线上 `deepseek-flash` 的 wire 请求与原始 `usage` 硬核对（详见 [R01-DEEPSEEK-LIVE-REPORT.md](stage3-audit/R01-DEEPSEEK-LIVE-REPORT.md)）：确证 `maxTokensIncludesReasoning === true`（`max_tokens = 64` 触顶时 `completion_tokens = 64`、`reasoning_tokens = 64`），`pi-ai@1.6.0` 按 `usage.output = completion_tokens` 归一化且不重计；同时发现非 `off` 档位下 `pi-ai@1.6.0` 会一并发送 `reasoning_effort` 字段（见下方第 2 条修订）。

**SDK 与模型真值（已核验 `@earendil-works/pi-ai@1.6.0`）**：

- `pi-ai` 原生定义 `MODEL_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"]`，并提供 `getSupportedThinkingLevels(model)` 与 `clampThinkingLevel(model, level)`。
- `deepseek-flash` 在内置目录中 `reasoning: true`、`supportedLevels = ["off", "low", "high", "max"]`、`compat.thinkingFormat = "deepseek"`、`compat.requiresReasoningContentOnAssistantMessages = true`，且已线上确证 `maxTokensIncludesReasoning: true`（即单次请求 `max_tokens` 硬顶同时覆盖思考 token 与最终回复 token，无需额外拆分独立推理计费行）。

**落地改动清单**：

1. **契约升级（`src/governance/credentials.ts`）**：
   - 将 `VerifiedModelBoundContract.requiredWireThinkingMode` 从 `"disabled" | "none"` 扩展为 `"disabled" | "allowed" | "none"`，并增加 `allowedThinkingLevels?: ReadonlyArray<ModelThinkingLevel>`。
   - `deepseek-flash` 升级为 `requiredWireThinkingMode: "allowed"`、`allowedThinkingLevels: ["off", "low", "high", "max"]`。
2. **出站校验与流式透传（`src/runtime/models.ts`）**：
   - `estimateUpperBoundMu` 仅在 `contract.maxTokensIncludesReasoning === true` 且请求档位命中 `allowedThinkingLevels`（经 `clampThinkingLevel` 收敛）时放行非 `off` 档位；其他未核验模型继续 fail-closed。
   - `validateOutgoingWireRequestForContract` 按目标档位严格校验请求体：`off` 强制 `thinking.type === "disabled"` 且禁止 `reasoning_effort`；非 `off` 强制 `thinking.type === "enabled"`、`reasoning_effort === expectedLevel` 且 `max_tokens <= contract.maxTokensHardCeiling`。
   - **强制例外**：`compaction`、`summary`（Watchdog/Dreaming/C1）内部调用一律强制覆写为 `thinkingLevel: "off"`，避免后台摘要消耗推理额度。
   - 在流式监听钩子中新增 `thinking_delta` 节流透传，推送到前端 SSE 增量，并确认多轮工具调用历史保留 `thinking` 块满足 `requiresReasoningContentOnAssistantMessages: true`。
3. **运行时与 Web 接口（`src/runtime/harness.ts`、`src/web/server.ts`、`src/governance/operator-settings.ts`）**：
   - 设置项新增 `routerThinkingLevel`（默认 `"off"` 或 `"low"`）与 `workerThinkingLevel`（默认 `"high"`），均按当前模型目录做 `clampThinkingLevel` 校验。
   - 会话级透传至 `pi-durable` 原生 `thinkingLevel`，新增 `PATCH /api/conversations/:id/thinking-level` 接口支持单会话随时切换，从下一轮新消息生效且不丢历史。
4. **前端交互（`web/src/views/ChatView.tsx`、`SettingsPanel.tsx`）**：
   - 对话输入框旁增加 Pi 风格的思考档位胶囊（仅渲染当前模型支持的档位）；消息气泡内将 `thinking_delta` 渲染为默认折叠/流式期可展开的“思考过程”区域，完成后自动收起保持主回答清爽。

**验收标准**：切档位后 `wire` 请求体与期望档位一致（含 `thinking.type` 与 `reasoning_effort`）；`estimateUpperBoundMu` 预算预留仍严格覆盖 `input + output(含 reasoning)`；压缩与后台摘要恒为 `off`；断线重连后权威快照完整保留思考与正文分离。

---

### `R-03` `router/worker` 双槽位无重启纯内存热切

**目标**：在设置页切换 `routerModelId` / `workerModelId`（或默认 `thinkingLevel`）时，免重启即时对**下一条新请求**生效。

**落地改动清单**：

1. **`src/runtime/models.ts`**：将内部 `slots` 封装为不可变快照引用 `activeSlotMapRef`（Map 按 `slotName` 索引），提供 `swapModelSlots(nextSlots)` 方法，校验每个新槽位的 `assertModelUrlForStage`、价格契约与内存凭据槽位均有效后才原子替换引用。
2. **飞行中请求隔离**：每次 `guardedStreamSimple` 入口捕获当次 `const slot = activeSlotMapRef.get(...)` 局部常量；热切只影响后续新请求，已发出的请求仍沿用原槽位与原 `priceVersion` 结算。
3. **边界划分（`src/web/server.ts`、`src/index.ts`）**：纯模型/档位切换走无重启热切并写 `model_slots_hot_swapped` 审计；涉及新增/删除 DPAPI 凭据、更改监听地址/端口或开启 HTTPS 档仍走「应用配置」同端口优雅重启。

**验收标准**：后台 Worker 运行期间热切 `routerModelId`，飞行中 Worker 按原槽位结算完毕，前台新发消息立即命中新模型，且零并发竞态或漏记账。

---

### `R-04` 个人待办主动到期提醒（控制台在线态）

**目标**：为已有个人待办（`src/governance/todos.ts`）补齐到期主动提醒，不触碰外部写权限。

**边界说明（方案 A）**：本项仅在控制台在线/打开时通过 SSE 呈现顶栏红点与收件箱置顶提醒，**不含手机锁屏或后台离线系统推送**（`R-05` 极简 SW 不接 Web Push / VAPID）；离线锁屏提醒留待后续实施 `R-10`（Telegram）时统一承接。

**落地改动清单**：

1. **向前迁移（`src/governance/db.ts`）**：`personal_todos` 增加 `remind_at INTEGER`、`reminded_at INTEGER` 两列。
2. **轮询与幂等触发（`src/capabilities/timers/routines.ts` 或独立 `TodoReminderPoller`）**：复用宿主 30 秒独立定时周期，单事务扫描 `status = 'OPEN' AND remind_at IS NOT NULL AND remind_at <= now AND reminded_at IS NULL`，CAS 更新 `reminded_at = now` 并写 `todo_reminder_fired` 审计事件。
3. **前端呈现（`src/web/server.ts`、`web/src/views/ApprovalsView.tsx`）**：经现有 SSE 推送提醒事件，在顶栏红点与视图③“等你处理 -> 个人待办”顶部高亮“已到期提醒”，支持一键“已完成 / 延后 1 小时 / 交给 Pi 处理”。

---

### `R-05` `web/` PWA 安装形态与实体手机 HTTPS 真机验证

**目标**：让手机浏览器可“添加到主屏幕”全屏使用，并完成真机同源 HTTPS 验收。

**落地改动清单**：

1. **静态清单与图标（`web/public/manifest.json`、`web/index.html`、`src/web/static.ts`）**：
   - 增加 `manifest.json`（`display: "standalone"`、本地 SVG/PNG 图标，零外链 CDN），`src/web/static.ts` 白名单放行 `/manifest.json`、`/sw.js` 与图标文件，保持原有严格 CSP。
2. **极简安全 Service Worker（`web/public/sw.js`）**：
   - **硬安全约束**：仅缓存静态构建产物 `/assets/*` 与离线提示页；**严禁缓存任何 `/api/*`、`/api/events`（SSE）或认证响应**，登出或口令轮换不留任何敏感缓存。
3. **实体手机真机验证**：在本地反代（如 Tailscale Serve 或 Caddy 本机 HTTPS）前启用 `--mobile-https-origin https://<host>`，真机实测登录 `__Host-` Cookie（`Secure` + `HttpOnly` + `SameSite=Strict`）、`390x844` 窄屏四视图、审批改稿与锁屏切后台后的 SSE 自动重连。

---

### `R-05B` 双库一键还原与升级前迁移/回滚演练

**目标**：在 `R-02`、`R-04`、`R-07`、`R-08` 等新增数据表与列的迁移开工前，补齐现有 `--paired-backup` / `--verify-paired-backup` 的后半截还原闭环，让每次自用升级都具备可验证的 100% 跨库一致后悔药。

**为什么禁止无静默屏障的在线跨库热备（`VACUUM INTO`）**：SQLite 的 `VACUUM INTO` 或 online backup API 仅能保证单个数据库内部一致，无法保证 `pi-durable.sqlite` 与 `aegis-gov.sqlite` 两个独立文件之间的跨库原子切点一致。宿主运行中直接对双库分别做热备极易拍出水位错位、丢账或恢复报错的脏快照。单机自用场景坚持“停机 2 秒 -> 配对备份 -> 校验 -> 升级”即可拿到严格跨库一致性。

**落地改动清单**：

1. **新增 `--restore-paired-backup <备份目录>` CLI 命令（`src/index.ts`、`src/governance/recovery.ts`）**：
   - 启动前先获取 `--data-dir` 的进程独占 OS 文件锁（确保宿主已停机），调用 `verifyPairedBackupManifest()` 全量核验备份摘要、治理水位、代际与 Pi 轨迹身份。
   - 核验通过后先将当前 `--data-dir` 的现有双库移至带时间戳的回滚暂存目录，再拷贝验证后的双库与清零残留 `-wal`/`-shm`，确保失败可原样回退且绝不含明文凭据。
2. **升级前迁移与回滚演练脚本（`tests/` 维护脚本）**：
   - 在临时副本上自动化执行“旧版数据 `--paired-backup` -> `--verify-paired-backup` -> 启动新版执行向前迁移 -> 校验旧会话与账本完整 -> `--restore-paired-backup` 回退旧快照冷启动验证”，作为后续所有涉及 schema 迁移 PR 的前置检查项。

---

## 四、P2：三大智能承载层加厚方案（源码审校优化版）

> 以下三项均在现有阶段三底座之上按**向后兼容、零破坏冻结路径、分层不越界**原则设计，已对照 `watchdog.ts`、`dreaming.ts`、`candidates.ts`、`shadow-replay.ts` 源码提前排除了迁移、误杀、分词、锁表、披露越权与二阶注入隐患。

### `R-06` Watchdog 三层增强（`src/runtime/watchdog.ts`）

**现有底座**：`WatchdogDoc`（`version: 1`）仅保存相邻一轮精确指纹，`progress` 仅统计 `managed_file_imports (INSTALLED)` 与 `sandbox_jobs (COMPLETED)`，连续 3 轮相同则先发 1 次 `WATCHDOG_STEER`，再停滞则终止。

**分三层加厚与关键纠偏**：

1. **第一层（零模型费用）：滑动窗口 + 保目标结构指纹 + 连续报错熔断**
   - **向后兼容扩展 `WatchdogDoc`**：在 `State` 中新增可选字段并带运行期默认值（`window?: Array<{ exact: string; struct: string; isAllError: boolean }>`、`consecutiveErrors?: number`、`seenReads?: string[]`、`classified?: boolean`），避免升级破坏旧 `pi-durable.sqlite` 会话。
   - **滑动窗口（长度 6）**：窗口内同一 `exact` 或同一 `struct` 累计出现 `>= 3` 次即判停滞，直接捕获 `A -> B -> A -> B -> A` 震荡循环。
   - **保目标结构指纹（修正“误杀多文件读取”隐患）**：不能粗暴只取 `toolName + argKeys`（否则连续读 `a.ts`、`b.ts`、`c.ts` 会被误判为重复）。正确做法为哈希 `(toolName, canonicalTargetKeys, sortedArgKeys, isError, errorCode)`，其中**保留核心资源定位键**（`path`、`filePath`、`uid`、`url`、`noteId`、`repo`、`query`），仅剥离抖动键（空白字符、`timestamp`、`cursor`、`offset`、`page`、`limit`、`nonce`）。
   - **连续报错熔断**：无论参数如何变化，只要连续 3 轮所有工具调用均满足 `isError === true` 且无新进展，立刻触发首次 `WATCHDOG_STEER`。
2. **第二层（零模型费用）：双源进展信号 + 无进展资源闸门**
   - **持久进展信号**：扩展 `progress` 查询覆盖 `aegis-gov.sqlite` 中所有已落盘的有效产出：`managed_file_imports (INSTALLED)`、`sandbox_jobs (COMPLETED)`、`proposals`（新修订）、`personal_todos`（新建）、`routine_drafts`（新建/修订）、`memory_notes`（新写入）。
   - **探索进展信号（零新表）**：在 `WatchdogDoc.seenReads` 维护上限 64 条且采用 **LRU 淘汰** 的已见集合；计算 `outputHash` 前先对含动态时间戳、随机请求 ID 或易变元数据的只读输出做规范化（或仅提取稳定实体 ID 与内容摘要），避免动态列表每次轮询都被误判为“有新进展”。仅当 `!isError` 的只读调用产出未见过的 `(toolName, targetHash, outputHash)` 时记为有效探索进展并清空停滞计数。
   - **无进展预算闸门**：读取当前子任务在 `budget_accounts` 中的 `spent_mu / limit_mu`；当已消耗 `>= 60%` 任务预算（或达到 `maxTurns` 的 `60%`）且仍为 0 有效产出时，提前注入一次收敛提示 `steer` 要求总结现有发现并收尾。
3. **第三层（按需可选、默认关闭）：低频升级裁判 `WatchdogClassifier`**
   - **触发条件**：仅对后台 Worker 生效；仅在 L1/L2 已发过一次 `steer` 且再次停滞时触发，每次运行最多调用 **1 次**（`doc.classified === true` 硬闸）。
   - **严禁在 `runtime.commit(tx)` 内发起网络调用（关键纠偏）**：将 `inspect` 拆为三阶段持久任务 `inspect -> classify -> apply`。`classify` 阶段在 SQLite 事务外异步调用宿主 `Models.completeSimple`（`pool: "summary"`、`thinkingLevel: "off"`、超时硬限 `5 s`），输入前**必过 `checkConversationModelDisclosure`**，仅传入最近 4–6 轮脱敏后的 `(toolName, status, reducedErrorCode, <= 200字截断摘要)`，限制输出严格 JSON `{ action: "continue" | "steer" | "terminate", hint?: string }`。
   - **Fail-safe 兜底**：若披露被拒、`summary` 预算不足、超时或 JSON 校验失败，零重试直接回退确定性规则终止任务。

---

### `R-07` L0–L3 Dreaming 三层增强（`src/capabilities/memory/dreaming.ts` + `src/runtime/harness.ts`）

可信连接器配置中的 `summaryModelSlot` 显式选用已授权的 `router` 或 `worker` 目的端作为 `summary` 槽位。Watchdog 使用 `watchdogClassifier: true` 启用，Dreaming 使用 `dreamingSummary: { nightlyLimitMu: 100 }` 启用，数值单位为微美元。各来源需要独立的 `summary` 目的端披露授权。归档天数可通过 `dreamingStaleDays` 设置，默认 60 天。

**现有底座**：夜间静默窗口内按精确规范化标题分组检测 `DUPLICATE` / `CONFLICT`，零模型调用，建议存在 `audit_events` 中；采纳时写入新 `L2` 笔记并挂 `memory_refs`。

**分三层加厚与关键纠偏**：

1. **第一层（零模型费用）：中文友好跨标题召回 + 热度衰减 `STALE_ARCHIVE`**
   - **跨标题初筛（修正 SQLite `unicode61` 不分词中文的盲区）**：在 `inspectNotes` 保留精确标题分组的同时，在同 `(principal_id, scope_id, domain)` 内叠加**内存级 CJK 兼容字符 bigram/trigram Jaccard 相似度 + 英文词项重叠**（500 条笔记全量计算 `< 15 ms`，零原生分词扩展，无需额外向量库），把标题不同但正文重叠度高于阈值（如 `>= 0.55`）的笔记对拉入 `DUPLICATE` / `CONFLICT` 候选池（每域按相似度取 Top-K 防止候选爆炸）。
   - **热度与衰减**：`memory_notes` 向前迁移增加 `recall_count INTEGER DEFAULT 0`、`last_recalled_at INTEGER`、`archived_at INTEGER`。每次成功召回命中后轻量更新热度；夜间巡检对超过阈值（如 60 天未命中且非 L0）的笔记产出 `STALE_ARCHIVE` 建议。
   - **安全语义区分**：采纳 `STALE_ARCHIVE` 仅写入可恢复的 `archived_at`（移出默认召回，控制台可一键还原），**绝不自动写入不可逆的 `memory_tombstones`（遗忘）**。
2. **第二层（默认关闭、显式 opt-in）：受控 LLM 离线提案 + 证据绑定**
   - **严格保持 L2/L3 单向依赖（关键纠偏）**：`src/capabilities/memory/dreaming.ts`（L2）**绝不直接导入 `src/runtime/models.ts`（L3）**；由 `src/runtime/harness.ts` 向 `DreamingPoller` 注入可选回调 `summarize?: (req) => Promise<DreamingProposal | null>`，内部经 `Models.completeSimple`（`pool: "summary"`、`thinkingLevel: "off"`）执行，并设独立夜间日预算硬顶。
   - **严格披露与泄漏门禁（关键纠偏）**：喂给模型的每一条候选笔记与纠偏摘要片段，必须**全部通过目标 `summary` 模型目的端的 `checkConversationModelDisclosure()`**，且发送前经 `scanBufferInMemory(payload, slotMarkers)` 扫描 0 命中；任意一条未获披露授权则跳过该簇并记审计。
   - **专用建议表、历史兼容与双次扫描**：新增 `dreaming_suggestions` 独立表（替代在 `audit_events` 上做 `json_extract` 扫描），持久化 `kind`（`DUPLICATE` / `CONFLICT` / `STALE_ARCHIVE` / `PROMOTE_TO_L0` / `DEMOTE_TO_L2`）、`proposed_title`、`proposed_body`、`evidence_refs_json` 与 `proposal_sha256`。向前迁移时**一次性将既有 `audit_events` 中的历史 `dreaming_suggestion` 记录回填至新表（或保留只读兼容双查）**，并同步更新视图④查询接口与 `tests/stage3/run-dreaming.ts`。模型产出的提案**落库前过一次 13 类扫描 + 凭据扫描，人工点击采纳写入新版本前再复检一次**，模型全程无 `memory_notes` 写权限；视图④展示原笔记与提案 Diff。
3. **第三层：L0 顶层索引预算化 + Dirty 队列按需触发**
   - **L0 硬预算**：给每个作用域的 L0 层设定硬上限（例如总计 `<= 2,200` 字符或 `<= 12` 条），保障系统提示词前缀精简与缓存命中。
   - **升降级建议**：高频验证的 L2 规则产出 `PROMOTE_TO_L0`（提炼为单行索引 + 引用原 L2 ID）；超长 L0 笔记产出 `DEMOTE_TO_L2`（正文下沉 L2、L0 只留一行索引指针）。
   - **Dirty 队列**：在 `memory_dirty_queue` 记录刚发生过新建、编辑、用户纠偏或高召回热度的笔记/域，夜间 LLM 核验仅扫描 dirty 簇，未变动稳定记忆不反复送模避免幻觉漂移。

---

### `R-08` 受控自进化 C1 / C2 / C3 加厚（`src/capabilities/skills/candidates.ts` + `src/runtime/shadow-replay.ts`）

可信连接器配置中的 `skillDrafting: true` 与 `summaryModelSlot` 配合启用手动起草。实模配对回放由 `shadowModelSlot` 显式选用已获授权的 `router` 或 `worker` 目的端，模型必须具备可验证计费上界。选中历史运行须具有相同的只读工具集合。批次只有在包含候选原始运行且所有候选分支验证通过时才提供人工晋升凭据。

**现有底座**：C1 从 `conversation_runs.summary_json` 提取纯枚举步骤草稿；C2 经 `conv.fork()` + `ShadowMetaDoc` + 合成回放验证零生产副作用；C3 单事务 CAS 人工晋升与防复活回滚。

**两项加厚与关键纠偏**：

1. **加厚 ①（C1）：人工触发的 LLM 辅助起草**
   - 在视图②候选编辑页新增手动按钮「AI 辅助起草修订」（绝不自动后台触发），走 `summary` 预算池与 `thinkingLevel: "off"`。
   - **防二阶提示注入输入白名单（关键纠偏）**：起草提示词**仅允许**包含四类洁净输入：(a) 当前生效 Skill 的 Markdown 正文、(b) 结构化步骤序列 `(step, toolClass, status, reducedHostErrorCode)`、(c) Watchdog 停滞类型（若有）、(d) 所有者在输入框手写的一句改进提示；**严禁拼接任何未经脱敏的原始邮件正文、GitHub 文件内容或沙箱 stdout**。
   - 返回文本强制通过既有 `checkDraft()`（`<= 12 KB`、禁止 ``` 代码块、13 类注入扫描 0 命中、凭据扫描 0 命中），并以新 `DRAFT` revision 落库（清空旧 `matched_shadow_run_id`，必须重跑 C2 验证后才能晋升）。
2. **加厚 ②（C2）：多会话真实低成本模型只读 A/B 影子对比**
   - **持久化脱敏只读快照（新增 `shadow_recordings` 表）**：在生产运行结束且用户发起影子评测时，只抽取只读工具（`workspace_read_file`、`workspace_list_files`、`mail_list_recent`、`mail_read_latest`、`github_read_file`、`memory_recall`）经 `scanBufferInMemory` 扫描且单步截断 `<= 4 KB` 的脱敏输出快照落库并算 `recording_sha256`；回放全程读本地录制件，**绝不二次实时联网**。
   - **放开真实低成本 `shadow` 模型槽位的前置门禁**：放宽 `shadow-replay.ts:48` 的 `syntheticSlot` 限制时，必须同时满足：(1) 槽位标记 `pool === "shadow"` 且 `outboundAuthorized === true`、(2) 通过 `VerifiedModelBoundContract`（`S2-P0-2`）、(3) 全部所选历史会话的来源均通过针对该 `shadow` 目的端的 `checkConversationModelDisclosure()`、(4) 三层生产隔离墙（`ShadowMetaDoc`、`scanConversations()` 双向对账、禁用 `tool_search`/压缩/提交器/写工具）100% 保持不变。
   - **配对 A/B 对比（新增 `shadow_batch_runs` 表，关键纠偏）**：一次允许选择 `3–5` 条同类历史会话（并发上限 `2`，启动前做整批 `shadow` 预算上界预检），每条会话在**同一 `shadow` 模型与同一 `recording_sha256`** 下并行分叉两条影子：`control`（当前生效 Skill 版本）vs `treatment`（候选修订版），在视图②输出步数、工具失败率、耗时与 `shadow` 微美元花费对照表，辅助人工在 C3 决策。保持既有单会话 `shadow_runs` 与阶段三全部测试 100% 向后兼容。
3. **永久禁区**：**永不恢复**自动生成可执行脚本、无人值守自动晋升或自动补偿删除。

---

### `R-08B` Web 控制台向 Pi 官方原生 Elanor UI 过渡（方案 A，`web/`）

**调研前提与架构边界（已核验官方 `earendil-works/pi` `main` 仓库）**：

- 官方仓库 `packages/coding-agent` 不含 Web UI；`apps/` 下的 `p2`、`p3`、`p4` 及原生壳（`p2-mac`、`p3-mac`、`p3-windows`）均面向 `@earendil-works/pi-durable` + `@earendil-works/chord` 构建。其中 `p3` 已冻结、`p4` 尚无完整页面 chrome，且两者均强制要求 Node `>= 26.3.1` 与 POSIX Socket（拒绝在 Windows 启动）；`p2` 为官方标记即将淘汰的原型，且本身不含权限与审批边界。
- 但三代官方界面共享同一套**已公开发布在 npm、零 Chord 耦合、许可宽松的 Elanor 设计系统**（`@earendil-works/design-tokens`、`@earendil-works/elanor-fonts`、`@earendil-works/elanor-icons-react`、`@earendil-works/elanor-react`），且 `apps/p3/plugins/max-roam/ui/`（91 个文件）已将新版 p2 Elanor 对话界面解耦为纯展示 React 组件（`Message`、`ToolCall`、`Timeline`、`Ticker`、`StepLabel`、`Composer`、`SidePanel`、`Sheet` 等），对 `p3` 的唯一依赖仅为图标 re-export。
- **方案 A 核心原则**：不引入 `@earendil-works/chord`，不改动后端 `src/web/server.ts` 的 HTTP + SSE + `__Host-` Cookie + 严格 CSP（`script-src 'self'`、零外链 CDN）与全部零信任治理语义；仅在独立前端 `web/` 中接入锁定版官方 Elanor 底座与移植后的 `max-roam` 展示原语，实现原生 Pi 暖石编辑风视觉与流畅交互，同时无损承接 AegisPi 全部治理能力（内联审批/决策/例程草稿卡、微美元预算条、记忆 L0–L3 与 Dreaming 提案、工作区授权与受控自进化、审计抽屉）。

**前置 ADR 与依赖门禁（强制要求）**：

1. **新增 [ADR-0005](../adr/0005-web-elanor-native-ui.md)**：仅授权解冻并更新独立前端 `web/package.json` 与 `web/package-lock.json`；**根目录 `package.json`、`package-lock.json`、`@earendil-works/pi-*@1.6.0`、`src/governance/approvals.ts`、`src/governance/effects.ts`、`tests/week1/`、`tests/week2/` 继续 100% 冻结**。
2. **精确锁版（零 `^`/`~`，使用锁定 Node `22.23.5` + npm `10.9.9` 执行 `npm --prefix web install --ignore-scripts`）**：
   - 新增 `@earendil-works/design-tokens` (`0.1.1`)、`@earendil-works/elanor-fonts` (`0.1.0`)、`@earendil-works/elanor-icons-react` (`0.1.0`)、`@earendil-works/elanor-react` (`0.1.2`)；若移植 `max-roam/ui/` 直接导入 `@base-ui/react`，显式声明 `@base-ui/react` (`1.8.0`) 避免隐式传递依赖。
   - 同步将 `web/` 的 `react` / `react-dom` 从 `19.0.0` 升级至 `19.3.0`（`@types/react` `19.2.14`、`@types/react-dom` `19.2.3`）以满足 `@earendil-works/elanor-react` 的 `peerDependencies: "^19.2.0"`。
   - 同步刷新 `docs/v2/web-dependency-integrity.json` 与 `tests/stage3/run-all.ts` 中的 `EXPECTED_WEB_LOCK_SHA256` 及 `web` 锁文件冻结基线校验。
3. **严格 CSP 与 PWA 安全不降级**：自托管字体（`.woff2`）经 Vite 打包至 `web/dist/assets/`（`src/web/static.ts` 已支持 `font/woff2` 与 `font-src 'self' data:`）；浅/深/跟随系统无闪烁主题初始化**禁止**在 `index.html` 中写内联 `<script>`（严禁放宽 `script-src 'self'`），应使用静态外链脚本（如 allowlist 的 `/theme-init.js` 或同步入口模块）；`web/public/sw.js` 仍仅缓存带 `x-aegispi-static: 1` 的静态资产与离线页，绝不缓存 `/` 或 `/api/*`。

**分三波落地清单**：

1. **Wave U1（底座、主题与外壳）**：
   - 落地 ADR-0005 与锁定依赖；建立 `@layer reset, elanor;` 样式层（加载 `pi.css`、`mallos-serif.css`、`commit-mono.css`、`elanor.min.css` 并做好中英文混排字体回退）；实现 `system / light / dark` 三态主题切换（同步写 `<html data-color-scheme>` 与 `<meta name="theme-color">`）。
   - 用 Elanor `Layout` + `Sidebar` + `SideNavigation` 重构主外壳：左侧可折叠/拖拽宽度的侧边栏承接「+ 新建对话」、会话列表、带红点计数的「等你处理」、以及「工作台」「记忆与成本」入口，底部固定「设置」、三态主题切换与今日微美元预算摘要；`390×844` 窄屏自动切换为抽屉导航。
2. **Wave U2（原生对话流、活动时间线与内联治理卡）**：
   - 移植 `max-roam` 纯展示原语重构 `web/src/views/ChatView.tsx`：用户消息采用右对齐暖底气泡，助手回答采用左对齐无框 `Prose` + `CodeSnippet`（含复制按钮与安全 Markdown 渲染，严禁放开原始 HTML）。
   - 将当前折叠式思考与工具状态升级为原生 **Activity 滚轮（单行状态 + 步数 + 耗时）+ 桌面右侧 `SidePanel` / 手机全宽底部拖拽 `Sheet` 时间线**，按时间顺序展开流式 `thinking_delta`、工具调用 `Input/Output` 与脱敏错误；保留前台停止（Abort）、纠偏（Steer）与后台 Worker 进度呈现。
   - 升级底部 `Composer`（自动增高、键盘不失焦、思考档位与模型选择器、缓存命中率/微美元花费与上下文进度条），并将 `InlineApprovalCard`、`InlineDecisionCard`、`InlineRoutineDraftCard` 统一重塑为 Elanor 暖石风格卡片。
3. **Wave U3（治理视图统一与 `Ctrl+K` 命令面板）**：
   - 将 `ApprovalsView`、`WorkspaceView`（含 Skill 候选与 A/B 影子对比）、`MemoryView`（含 L0–L3 与 Dreaming Diff 提案）、`SettingsPanel`（分节钻取式 Sheet/Modal）、`AuditLogDrawer` 统一迁至 Elanor 组件与语义 token，清理冗余手写样式。
   - 接入 Elanor `SearchDialog` 实现全局 `Ctrl+K` 命令面板（快速切换会话/视图、切换模型与思考档位、打开设置与审计抽屉、触发主题切换）。

**验收标准**：前后端 `typecheck`、`web` 构建、全量 `tests/stage3/run-all.ts`（含全部既有 Edge 桌面与 `390×844` 窄屏验收、PWA 静态壳、锁文件摘要与分层门禁）全部退出码 `0`；浅/深色切换无闪烁、零 `ResizeObserver` 控制台报错、零 CSP 违规、零外部网络请求；桌面与 `390×844` 窄屏人工走查通过。

---

### `R-08C` 日常可用性补齐（第 1 批）：安全联网、对话顺手度与运维容错

**目标**：在不触碰任何零信任与冻结红线的前提下，优先补齐日常作为个人主力助理最高频的“查网页资料、顺畅阅读与管理对话、稳定启动与备份”三大短板。本批不引入新模型供应商，不改变 `R-01` / `R-10` / `R-11` 的搁置状态。

**落地改动清单**：

1. **宿主受控只读联网工具（`web_fetch` + `web_search`）**：
   - **`web_fetch`（Tier 0 只读，无需第三方 Key）**：由宿主 `src/capabilities/web/`（L2）提供受控 HTTP(S) 抓取并经 `src/runtime/extensions/aegis-policy.ts`（L3）注册；硬约束包括：仅允许 `http:` / `https:`、DNS 解析后阻断全部私网/回环/链路本地/云元数据 IP（含重定向每一跳复核防 SSRF）、超时（`<= 15 s`）与原始响应体积（`<= 1 MB`）硬限、仅接受 `text/*` 与 `application/json`、零宿主机 Cookie/凭据透传、剥离 `<script>/<style>` 转干净纯文本/Markdown（截断上限 `<= 16 KB`），返回值显式标记为不可信外部内容并过 13 类注入提示隔离。
   - **`web_search`（Tier 0 只读，默认关闭、按需配置）**：支持在设置页经 DPAPI 加密配置只读搜索服务（如 Brave Search / Tavily / 自建 SearXNG 端点），仅返回标题、URL 与摘要片段；同样施加长度上限、私网 SSRF 校验（自建本地地址须显式配置白名单）与不可信来源隔离。
2. **对话阅读、消息操作与会话全生命周期管理**：
   - **安全 Markdown 升级（`web/src/components/ChatMarkdown.tsx`）**：继续 100% 纯 React 受控节点渲染（严禁 `dangerouslySetInnerHTML`、原始 HTML 或自动加载外链图片），补齐 **Markdown 表格**、**可点击安全外链**（仅允许 `http:` / `https:` 协议，`target="_blank" rel="noopener noreferrer"`）、引用块 `>`、斜体 `*...*`、删除线 `~~...~~` 与水平分割线 `---`。
   - **消息与上下文操作**：每条助手回复增加「复制 Markdown」按钮；支持「重新生成」与「编辑上一条用户消息重发」；在对话界面透出「手动压缩上下文（Compact）」按钮（复用现有 `POST /api/conversations/:id/compact`）；在默认系统提示词与 `SOUL.md` 模板中补充明确的默认回复语言约束，减少中英混杂。
   - **会话命名、归档删除、导出与 FTS5 全文检索**：`aegis-gov.sqlite` 向前迁移（`user_version 14 → 15`，按 `R-05B` 同步补 `14 → 15 → 14` 配对备份回滚演练）新增会话元数据（标题、归档/软删标记）与受 `principal_id` 隔离的会话消息 FTS5 索引（来源撤权时同步清空对应索引防侧信道泄漏）；侧栏支持首轮自动拟题、手动重命名、归档/删除与导出单条会话 Markdown，`Ctrl/Cmd+K` 命令面板支持按标题与正文关键词全文检索。
3. **自托管运维与容错加固（修复真机实测暴露的 3 项痛点）**：
   - **失效工作区启动优雅降级（`src/governance/operator-settings.ts`、`src/index.ts`、`web/`）**：启动校验发现已保存的工作区目录被删除或改名时，不再抛 `WorkspaceReadError` 崩溃退出，而是安全降级为“工作区未绑定”、记录审计事件，并在控制台顶部展示横幅引导重新选择。
   - **配对备份 CLI 防呆（`src/governance/recovery.ts`）**：`--paired-backup` 持独占锁后若检测到非空 WAL，先安全执行 `PRAGMA wal_checkpoint(TRUNCATE)` 再算哈希，并自动创建目标备份的父目录（仍严禁覆盖已存在的目标快照目录）。
   - **Windows 后台常驻与优雅停机（`scripts/`）**：提供轻量后台启动、状态查看与优雅停机脚本（向宿主发送优雅关闭信号确保落盘与 WAL 合并，避免直接关闭终端窗口导致非优雅强退）。

**验收标准**：前后端 `typecheck`、`web` 构建与 `tests/stage3/run-all.ts` 全部通过；假本机 HTTP/搜索替身实测 `web_fetch` / `web_search`（含私网 SSRF 与重定向拦截、超大体截断、零凭据透传）；Edge 实测表格/安全链接（`javascript:` 协议拒绝）、复制/重生成/压缩、会话命名/FTS5 搜索/撤权不泄漏；实测失效工作区冷启动不崩溃、非空 WAL 自动 checkpoint 备份与 `14 → 15 → 14` 回滚演练；根/前端锁文件与冻结路径零越界改动。

---

### `R-08D` 日常可用性补齐（第 2 批）：多模态聊天附件、工作区在线交互与通用受控 MCP

**目标**：在不引入第二家模型供应商的前提下，直接复用 DeepSeek V4.1 Flash 的原生多模态能力补齐聊天传图与文档附件，打通网页工作区文件交互，并将现成的 C4 MCP Pin 防投毒底座泛化开放给任意自定义受控 MCP 服务器。

**前置硬核对（图片多模态 · 已于 2026-12-03 实测通过，正式解锁）**：

- 已核验 `@earendil-works/pi-ai@1.6.0` 的 `deepseek-flash` 内置定义声明 `input: ["text", "image"]` 与 `inputLimits.images`（`maxWidth: 2000`、`maxHeight: 2000`、`maxBytes: 4,718,592`）。
- 2026-12-03 在所有者显式授权下运行 `tests/stage3/probe-deepseek-image-live.ts --authorize-live-probe --max-microusd 300020` 完成 1×1 合成红点 PNG 的真实线上 wire/usage 硬核对：物理请求 `1` 次，正确识别颜色并正常收束，`usage: { input: 199, output: 1, cacheRead: 0, cacheWrite: 0 }`（严格落在 `1,000,000` 窗口与 `300020` μUSD 保守上界内，实耗约 `$0.00006`），已正式在 `src/governance/credentials.ts` 解锁 `deepseek-flash` 的 `allowedImageInput.verifiedLiveWire = true`（未核验模型与 `stage < 3` 继续 fail-closed）。

**落地改动清单**：

1. **聊天附件上传与多模态贴图（文本/文档 + 图片双通道）**：
   - 聊天输入框支持按钮选择、拖拽与 `Ctrl+V` 剪贴板粘贴附件，发送前显示附件卡片与一键移除。
   - **图片附件（PNG / JPEG / WebP）**：宿主校验真实文件头魔数与体积上限，剥离 EXIF 并按 `<= 2000px` 缩放压缩后存入受管附件目录（独立文件落盘、不写入 `aegis-gov.sqlite` BLOB，支持随会话删除/撤权联动清理），经同源鉴权接口（严格 `Content-Security-Policy` / `nosniff`）展示缩略图，并按受控多模态契约随消息送入 `deepseek-flash`。
   - **文本与文档附件（`.txt` / `.md` / `.json` / `.csv` / 常见代码文件，以及纯文本抽取的 `.pdf` / `.docx`）**：宿主在大小与页数/字符硬限内安全解析纯文本（若涉及新增解析依赖须先立 ADR 审批，优先零重依赖纯 TS/内置 zlib 方案或受控沙箱抽取），过 13 类与凭据扫描并走明确送模授权边界后附入当前对话。
2. **工作区网页文件管理与路径选择辅助**：
   - 在视图②「工作台」补齐受管工作区文件树的**在线只读预览**（纯文本/代码截断展示、零原始 HTML 执行）、**单文件下载**、以及**网页拖拽上传到受管工作区**（全部经 `path-jail` + 类型/体积校验 + 冲突保护，不静默覆盖）。
   - 设置页增加仅限本机操作员鉴权的**受控目录浏览辅助**（支持按盘符/子目录逐级点选，跳过隐藏系统/符号链接越界路径，替代纯手贴绝对路径）。
3. **通用受控 MCP 服务器接入（泛化 C4 MCP Pin 防投毒底座）**：
   - 将 `src/runtime/mcp-bridge.ts` 从 GitHub 单一实现泛化为通用受控 MCP 管理器，支持在设置页增删启停多个 `stdio` MCP 服务器（配置持久化、各服务器独立 DPAPI 凭据环境变量白名单）。
   - **全量继承 C4 安全铁律**：所有自定义 MCP 强制 `StdioTransport({ inheritEnv: false })`、工具默认按只读（Tier 0）与写入（Tier 1/2，需审批）显式声明、首次连接全量计算 `tools/list` SHA-256 指纹 Pin 锁定入库、重连或刷新前暂停执行准入并检测漂移/缺工具自动隔离、保留逐工具人工核准与撤销；原有 GitHub MCP 与全部阶段二/三回归 100% 向后兼容。

**验收标准**：前后端 `typecheck`、`web` 构建与 `tests/stage3/run-all.ts` 全部通过；假模型替身验证图片魔数/超限拦截、EXIF 剥离、多模态 wire 载荷与预算上界守恒、文本/文档抽取与撤权清理；Edge 桌面与 `390×844` 窄屏实测拖拽/粘贴附件、工作区预览与上传、以及自定义假 MCP 服务器的注册、Pin 锁定、漂移隔离与隔离环境验证（`inheritEnv: false` 零宿主密钥泄漏）；涉及 `deepseek-flash` 真图 wire 核对须在用户单独授权与微额预算封顶下执行并留存脱敏报告。

---

## 四之二、借鉴 `pi-durable-bot`（Pots）的分批演进方案（Batch 1 – Batch 4）

> **调研背景**：2026-12-03 对同基于 `@earendil-works/pi-durable` 的开源项目 `Crokily/pi-durable-bot`（Pots `v0.8.17`）完成源码走读与本机实测。严格遵循“一取一舍”：舍弃其单库混表、宿主机无审批裸跑 Shell / Computer Use、后台 LLM 自动覆写记忆与无鉴权公网隧道，仅吸收与 AegisPi 零信任边界 100% 兼容的工程与前端细节，按工作量与风险拆分为 **4 个独立可验收批次**（Batch 1 → Batch 2 → Batch 3 → Batch 4）；属性测试与多渠道避坑（`R-13` / `R-10`）归入第五节 P3 暂缓。
>
> **前置已核验事实（`aegis-pi` 锁定依赖 `1.6.0`）**：
> - `aegis-gov.sqlite` 实施前 schema 版本为 `PRAGMA user_version = 16`（`src/governance/db.ts`）。
> - `@earendil-works/pi-durable@1.6.0` 已原生导出 `ProviderDoc`（`dist/index.d.ts`）与 `./codemode`（`createCodemodeExtension`，含 `pi.codemode.run` / `pi.codemode.journal` 确定性重放），且传递依赖 `@earendil-works/pi-codemode@1.6.0`。
> - `@earendil-works/pi-ai@1.6.0` 已原生定义 `SimpleStreamOptions.cacheRetention?: CacheRetention` 与 `Model.promptCache?: ModelPromptCache`；实施前 `src/runtime/models.ts` 尚未传递 `cacheRetention`，`evidenceRef` 已记录 `in/out/cacheRead/cacheWrite` 但 `budget_reservations` 尚未结构化落列或汇总展示缓存命中率。

最终验收运行 `stage3_281caa3b` 在 Windows、Node 22.23.5、npm 10.9.9 与 SQLite 3.54.1 下通过。前后端类型检查、Web 构建、阶段三套件及历史回归均通过。16 → 17 → 16、17 → 18 → 17 两次回滚均逐字节恢复双库配对备份。Edge 1280×800 与 390×844 的浅色和深色测试均为零控制台错误、零 CSP 违规、零页面横向溢出。验收使用本机替身与合成数据。

### Batch 1 · `R-08E`（P1）：Prompt Cache 分级与观测 + 流式跨分片脱敏 + 记忆新鲜度与 L0 预算状态

**目标**：在不引入任何新 npm 依赖、不触碰冻结路径的前提下，一次性补齐“省钱可见性（缓存治理与观测）、流式边界防泄漏、记忆防陈旧幻觉”三项高性价比底座能力。

**落地改动清单**：

1. **Prompt Cache 分级治理、`fork()` 缓存复用与命中率观测**：
   - **分级 `cacheRetention`（`src/runtime/models.ts`）**：
     - 在统一 `Models` 出口按调用归属显式决定 `cacheRetention`：`worker`、`compaction`、`summary`（Watchdog/Dreaming/C1）与 `shadow` 一律显式传入 `"short"`，防止环境变量或默认值触发高价长缓存写；
     - 前台主对话（`router`）仅在模型目录声明 `model.promptCache?.long !== undefined` 且 `model.compat?.supportsLongCacheRetention !== false`、同时不触发目标端点 wire 拒绝（须先在 `validateOutgoingWireRequestForContract` 与真实/假端点契约中核验 `deepseek-flash` 对 `cacheRetention` 的实际 wire 表现）时按配置申请 `"long"`，否则保持缺省或 `"short"`（fail-closed，不向不支持字段的 OpenAI-compatible 端点盲发未知参数）。
   - **受控 `fork()` 缓存前缀复用（`src/runtime/harness.ts`、`src/runtime/shadow-replay.ts`）**：
     - 对同模型目的端且系统段/工具前缀一致的 `conv.fork()`（`R-08C` 的重生成/编辑重发、以及 `R-08` 影子回放的同前缀分支），在创建提交的原子事务内受控复制父会话 `ProviderDoc.sessionId`（可配置开关，默认仅在前缀与目的端匹配时启用）；严格保持三层影子隔离墙、`shadow` 独立预算池与披露授权门禁不变。
   - **缓存命中率结构化落账与 UI 展示（`src/governance/db.ts`、`src/governance/budget.ts`、`src/governance/runs.ts`、`src/web/server.ts`、`web/src/views/MemoryView.tsx`、`web/src/views/ChatView.tsx`）**：
     - `aegis-gov.sqlite` 向前迁移（`user_version 16 → 17`，配套 `R-05B` `16 → 17 → 16` 配对备份回滚演练）为 `budget_reservations` 新增 4 个整数可空列（`input_tokens`、`output_tokens`、`cache_read_tokens`、`cache_write_tokens`，默认 `NULL` 兼容历史行，绝不落盘明文内容）。
     - 在结算（`SETTLED`）时写入真实 token 统计，并在视图④「记忆与成本」及工作回执中汇总展示：**总输入 token、缓存读占比（`% cached`）、低命中请求（`<50% cached`）笔数与微美元花费**。
2. **流式跨分片凭据脱敏（强化 `src/governance/leak-scanner.ts`）**：
   - 新增纯内存有状态流式扫描/打码器 `createStreamingSecretScanner(markers, opts)`（借鉴 Pots `KnownSecrets.stream()` 思路）：每次 `write(chunk)` 合并上次末尾暂存的 `held` 窗口进行匹配替换，仅将“可能是任意已知密钥前缀但尚未完整”的最短尾部留在 `held`，结束时 `flush()` 输出剩余安全片段。
   - 接入 `src/runtime/models.ts` 流式输出/日志脱敏及工具/MCP 输出边界，确保被分片切断的密钥同样 100% 检出/拦截且不引入明文落盘；保持性能 `< 5 ms / 50 KB`、跳过图片 base64 二进制字段。
3. **记忆新鲜度提示（`ageNote`）与 L0 预算状态行（`src/capabilities/memory/store.ts`、`src/runtime/extensions/aegis-policy.ts`、`web/src/views/MemoryView.tsx`）**：
   - `recallMemory()` 为每条返回结果补充 `ageDays`（基于 `updated_at` 与 `now` 计算）；在工具返回给模型的文本块中，对 `ageDays >= 2` 的记忆条目附带明确的新鲜度提醒（如“该记忆更新于 N 天前，属于历史观察而非实时状态，请先核实当前事实再断言”），不改变任何权限/墓碑/13 类扫描逻辑。
   - `freezeDomainL0Snapshot()` 与 `exportAuthorizedMemoryMarkdown()` 计算并输出标准化状态行（例如 `L0 预算：X/12 条，Y/2200 字符；已过期 Z 条`），视图④顶部同步展示 L0 容量余量与过期数。

**验收标准**：前后端 `typecheck`、`web` 构建与 `tests/stage3/run-all.ts` 全部通过；新增单测与集成测试覆盖：(a) 主会话 vs worker/compaction/summary/shadow 的 `cacheRetention` 分流与 wire 契约守恒；(b) `fork()` 复用 `ProviderDoc.sessionId` 且影子零副作用不变；(c) `16 → 17 → 16` 配对备份迁移回滚及视图④/回执缓存命中率展示；(d) 密钥跨 2–3 个分片切分的流式 100% 检出/打码与性能基准；(e) `memory_recall` `ageDays >= 2` 提醒与 L0 预算状态行；冻结路径与两份锁文件零越界改动。

---

### Batch 2 · `R-08F`（P2）：零噪音例程（连续失败去重 + 受控只读预检）与后台 Worker 活态观测/软中断

**目标**：让常驻例程在远端故障时不刷屏、在无新事件时不白烧模型预算；让长时间运行的后台 Worker 状态透明，且卡死在单个工具调用时可以“温和打断当前工具、保留上下文继续”。

**落地改动清单**：

1. **例程连续失败静默去重（`src/governance/db.ts`、`src/capabilities/timers/routines.ts`、`src/web/server.ts`、`web/src/views/WorkspaceView.tsx`）**：
   - `aegis-gov.sqlite` 向前迁移（`user_version 17 → 18`，配套 `17 → 18 → 17` 配对备份回滚演练）为 `routines` 新增 `consecutive_failures INTEGER NOT NULL DEFAULT 0`、`failure_notified INTEGER NOT NULL DEFAULT 0` 与可选 `precheck_spec_json TEXT`。
   - 例程单次运行失败时递增 `consecutive_failures`：仅当 `failure_notified === 0` 时发送一次 SSE / 收件箱告警并将 `failure_notified` 置为 `1`；后续连续失败仅落盘 `routine_triggers` 历史与递增计数不再重复弹窗告警；直到任意一次运行 `SUCCEEDED` 才将两者清零复位。视图②例程列表展示连续失败次数与最近错误摘要。
2. **受控只读预检门禁（零 Token Skip Gate）**：
   - 保持 L2/L3 单向依赖与永久红线（**严禁引入任意 Shell 命令例程**）：`RoutinePoller` 仅支持注册制、宿主内置的**纯只读确定性预检器**（首版覆盖三类安全场景：`imap_unread_delta` 只读 `EXAMINE` 检查新 UID、`workspace_mtime_delta` 只读检查受管工作区目标路径变化、`github_readonly_delta` 只读检查指定只读查询摘要变化，所有预检均复用既有 `source_read_grants` 与 `Path Jail`）。
   - 到点触发前先执行预检（硬超时 `<= 10 s`，零模型调用、零预算预留）：若判定“无变化”，直接将本次 `(routineId, scheduledInstantUtc)` 记录为 `SKIPPED`（`reason = 'precheck_no_change'`）并推进 `next_run_utc_ms`；若预检自身失败，按策略保守记录故障不静默吞错。
3. **后台 Worker 活态观测与工具级软中断 `interrupt`（`src/runtime/background-workers.ts`、`src/runtime/harness.ts`、`src/web/server.ts`、`web/src/views/ChatView.tsx`）**：
   - **细粒度活态读模型**：扩展 `BackgroundWorkers.list()`，除 `status/phase` 外，从 `pi-durable` 活态状态与受控内存追踪表聚合**当前进行中的工具名、已运行秒数、最近一条经脱敏/截断的输出或阶段摘要、以及排队待处理的纠偏消息数**；通过现有版本化 SSE 推送至前端 `ChatView` 的 Worker 卡片与 Activity 时间线。
   - **工具级软中断 `interrupt`**：新增 `POST /api/workers/:taskId/interrupt`（同源鉴权 + `principalId` 与 `runtimeEpoch` 校验 + 审计事件 `worker_tool_interrupted`）。区别于终止整个 Worker 的 `cancel`，`interrupt` 仅中止该 Worker 子会话当前卡住的活跃 `ToolTask`（实施前须先写探针核验 `pi-durable@1.6.0` 中 `harness.abortTask(toolTaskId)` 后的子会话续跑与 `afterTools` Watchdog 行为），让模型收到明确的工具中止结果并携带上下文继续或响应新的 `steer` 指令。

**验收标准**：前后端 `typecheck`、`web` 构建与 `tests/stage3/run-all.ts` 全部通过；覆盖例程连错 3 次仅告警 1 次且成功后复位的测试、只读预检无变化 0 模型请求 / 有变化正常触发的测试（含越权预检拒绝与 `17 → 18 → 17` 回滚演练）、以及假慢工具下验证 Worker 活态读模型、软中断保留上下文续跑、跨主体 `403` 与优雅取消零残留。

---

### Batch 3 · `R-09`（P2）：受控 QuickJS Code Mode 与零前缀抖动 MCP 编排

**目标**：在不削弱任何零信任边界的前提下，引入 `@earendil-works/pi-durable@1.6.0/codemode` 进行多步只读数据聚合与工具编排，同时把已 Pin 的自定义只读 MCP 工具收敛进 Code Mode 命名空间，彻底消除增删 MCP 工具导致的前缀缓存击穿。

**前置探针与依赖门禁（实施前必做）**：
- 核验 `@earendil-works/pi-durable@1.6.0/codemode` 在 Node `22.23.5`（Windows）下是否可直接实例化 `CodemodeSandbox`，以及是否因直接导入 `@earendil-works/pi-codemode@1.6.0` 需要新增一篇小 ADR 显式将其锁定声明到根目录 `package.json`（禁止擅自变更 `1.6.0` 版本号或放开 `^`/`~`）。
- 实测探针验证：`codemode` 脚本内部调用一个已注册工具时，**是否 100% 经过 `ToolTask.beforeTool`（权限/白名单门禁）与 `ToolTask.afterTool`（流式脱敏与长度截断）**，以及脚本崩溃/重启后 `pi.codemode.journal` 的确定性重放边界。

**核心架构与不可妥协的红线**：
1. **首版硬限纯只读工具白名单（Tier 0 Only）**：仅向 `codemode` 暴露宿主明确白名单核准的 Tier 0 只读工具（如 `workspace_read_file`、`workspace_list_files`、`memory_recall`、`web_fetch` 及已通过 C4 Pin 核准的只读 MCP 工具）；**严禁在易失 QuickJS 栈内调用任何写工具或触发 `Park` 审批挂起**（任何写操作与外发必须退出 Code Mode，交回主 Agent 走标准 `beforeTool` / 两次 CAS 审批链路）。
2. **零前缀抖动 MCP 收口（`src/runtime/mcp-bridge.ts`、`src/runtime/custom-mcp-registry.ts`、`src/runtime/extensions/aegis-policy.ts`）**：
   - 将启用了 Code Mode 的受控只读 MCP 工具按 `callers: ["tools"], deferred: true` 挂载到 `mcp__<server>` 命名空间，顶层传给模型的工具列表恒定不变，动态启停/新增 MCP 不再击穿 Prompt Cache；
   - **100% 继承 C4 MCP Pin**：首次连接仍全量计算 `tools/list` SHA-256 指纹锁库，重连发现漂移或工具缺失立即从命名空间隔离并阻塞调用，等待人工复核。
3. **资源硬顶与零凭据边界**：QuickJS 沙箱配置严格内存上限（如 `<= 128 MB`）与单次脚本超时上限（如 `<= 30 s`），禁止访问宿主机文件系统/网络/环境变量（只能通过受门禁保护的注册工具桥接），脚本返回值与 console 输出强制过 `createStreamingSecretScanner` 脱敏、13 类提示注入标记与单次体积截断（超限落盘至受管工作区或截断摘要）。
4. **显式开关与向后兼容**：默认可由操作员设置显式开启（`codeModeEnabled`），关闭时完全回退既有 `tool_search` / `ToolLoadout` 行为，所有阶段一至阶段三既有回归 100% 保持通过。

**验收标准**：通过前置 `pi-durable@1.6.0` 探针验证（含 `beforeTool`/`afterTool` 全链路拦截证明）；覆盖假只读 MCP + `codemode` 脚本多步聚合、增删 MCP 后顶层工具声明不变（零缓存击穿）、尝试在脚本内调用写工具/未 Pin 工具/漂移工具全部 fail-closed 拦截、内存与超时硬顶熔断、以及零凭据泄漏与零残留回归。

---

### Batch 4 · `R-09B`（P2）：Elanor 前端排版、表单防丢草稿与零依赖表格/图表打磨

**目标**：在不引入任何新前端依赖、不改动后端数据库 Schema、不放宽严格 CSP（`script-src 'self'`、零外链 CDN、零 `dangerouslySetInnerHTML`）的前提下，吸收 Pots `kit/` 在中文阅读排版、防丢草稿与语义化表格交互上的细节打磨，进一步提升 Elanor 四视图日常自用质感。

**落地改动清单**：

1. **中英文混排字体与正文阅读排版细化（`web/src/index.css`）**：
   - 参考 Pots `kit/pots.css` 的西文字体 `unicode-range` 思路，检查并优化 `Mallos Serif` / `Commit Mono` 与中文字体栈（`PingFang SC` / `Microsoft YaHei UI` / `Noto Sans CJK SC`）混排时的标点呈现，避免西文字体抢占全角弯引号 `“”` 与省略号 `…`；
   - 对对话长正文与预览区适当优化中文行高（约 `1.75–1.85`）、段落间距与阅读舒适行宽，保持浅/深/跟随系统三态无闪烁切换与 `390×844` 窄屏零横向溢出。
2. **审批改稿与业务选择卡安全草稿保护（`web/src/components/InlineApprovalCard.tsx`、`InlineDecisionCard.tsx`、`web/src/views/ChatView.tsx`）**：
   - 为审批改稿（未保存的 `subject`/`body` 修订）、业务选择卡补充说明及聊天输入框未发送长文本提供**标签页级防丢暂存**（优先纯内存 + 同会话受控 `sessionStorage`，**严禁**写入跨会话 `localStorage`，**严禁**暂存口令/密钥/凭据表单，且在提交成功、撤销、登出或口令轮换时立即清空）。
   - 当本地存在未保存审批改稿且后端通过 SSE 推来更新的 `proposal.revision` 时，保持不静默覆盖并在卡片顶部给出清晰的版本冲突提示与“采用远端最新版 / 继续编辑”显式选择，与后端乐观锁 `expectedHeadRev` 闭环配合。
3. **语义化表格排序/筛选与零依赖受控 SVG 图表（`web/src/components/ChatMarkdown.tsx`、`web/src/views/MemoryView.tsx`、`web/src/views/WorkspaceView.tsx`）**：
   - 在现有 `.chat-table-scroll` 局部横向滚动基础上，为 Markdown 表格（超过一定行数时）及视图④记忆/账本表格补齐**点击表头排序**（支持纯 TS 本地化数字解析，兼容千分位、货币/微美元与常见单位后缀）与轻量关键字筛选，保持纯 React 受控渲染与键盘/ARIA 可访问性（`aria-sort`）。
   - 在视图④「记忆与成本」为三池花费与缓存命中率趋势增加**纯零依赖受控内联 SVG 柱状/堆叠图**（由同一份表格数据渲染，支持一键切换“图表视图 / 数据明细”），零第三方图表库、零外链资源、桌面与 `390×844` 窄屏自适应。

**验收标准**：`npm --prefix web run typecheck`、`npm --prefix web run build` 与全量 `tests/stage3/run-all.ts` 通过；Edge 桌面（`1280×800`）与窄屏（`390×844`）浅/深色实测零控制台错误、零 CSP 违规、零横向溢出；验证刷新保留与登出/提交即清草稿（确保 `localStorage` 不留敏感正文）、远端修订冲突不静默覆写、表格本地化数字排序与纯 SVG 图表/明细切换正常；两份锁文件零改动。

---

## 四之三、实机控制台体验走查修复与 Pots 二期收口（Batch A – Batch C）

> **调研背景**：2026-12-04 在本机真实控制台（`http://127.0.0.1:4310/`，Stage 3 + 真实 DeepSeek `deepseek-flash` + 工作区 `D:\aegispi_test`）完成三阶段端到端真实点击走查（桌面 `1280×800` 与窄屏、浅/深色全视图），全程 0 条浏览器 JS 报错，但暴露出 7 项明确的 P0 功能/交互缺陷与多项日常高频卡点；同时完成对 `Crokily/pi-durable-bot` 剩余源码的二次挖掘。以下按“先修坏的 → 再磨顺手 → 再补二期底座”的顺序拆分为 **3 个顺序批次**（`R-14A` → `R-14B` → `R-14C`），全程严守 [AGENTS.md](../../AGENTS.md) 四层单向依赖、双库分离、冻结路径与零新增不必要依赖约束（若确需变更任一 `package.json` 必须先立 ADR）。

已签收并推送至 `origin/v2`（提交 `f38a44d` → `84fc7d2` → `1f1549f` → `6c50caf` + 实机复测收尾补丁 `92df93d`，含 [ADR-0007](../adr/0007-tool-image-persistence-boundary.md)）。Windows 锁定工具链运行 `stage3_1fa14ed6` 通过全量验收，治理库保持 `user_version = 18`。[脱敏签收报告](stage3-audit/R14-ACCEPTANCE-REPORT.md)

### Batch A · `R-14A`（P0）：核心交互缺陷修复、工作区目录白名单与草稿/运维闭环

**目标**：彻底修掉实机走查发现的 7 项 P0 缺陷，并补齐工作区目录前缀放行（UX-2）、后台复制口令（UX-0）与小图预览弹窗，让聊天与工作区核心主链路无死胡同。

**落地改动清单**：

1. **侧栏独立滚动、工作回执展开/计数与操作记录 `runId` 关联修复**：
   - **侧栏布局（`web/src/components/ConsoleShell.tsx`、`web/src/index.css`）**：固定侧栏顶部（`搜索 Ctrl K`、`新建对话`、四视图导航）与底部（今日预算、主题、设置工具栏），仅中间「最近会话」列表区独立滚动（`flex-1 min-h-0 overflow-y-auto`），消除滚动互相挤出屏幕问题。
   - **工作回执与工具计数（`src/governance/runs.ts`、`src/runtime/harness.ts`、`web/src/views/ChatView.tsx`）**：修复工具执行中途失败/因披露被拒而中断的运行中 `tool_calls_count` 错误记为 `0` 的问题（`工作回执`与`轨迹检查器`统一与实际执行工具数一致）；展开 `工作回执` 时自动滚动使其完整可见，不被底部粘性输入框遮挡。
   - **操作记录 `runId` 深链修复（`src/governance/runs.ts`、`src/web/server.ts`）**：定位并修复 `listAuthorizedAuditLog()` 在传入 `runId`（含 `includeAll=1`）时始终返回空的根因，确保从 `工作回执` 点击「在操作记录中核对」能准确展示该轮模型/工具/拦截记录（仍严守 `principalId` / `scopeId` / `runtimeEpoch` fail-closed 隔离）。
   - **小图附件预览弹窗（`web/src/views/ChatView.tsx`、`web/src/index.css`）**：限制预览图 `max-width: 100%; max-height: 70vh; width: auto; height: auto; object-fit: contain`，不再强行放大 `64×64` 等小图导致底部 `关闭` 按钮被挤出屏幕。
2. **工作区未授权友好降级、目录前缀白名单（UX-2）与设置页粘性生效条**：
   - **止住未授权文件整轮雪崩（`src/runtime/extensions/aegis-policy.ts`、`src/runtime/harness.ts`、`web/src/views/ChatView.tsx`、`web/src/components/ChatWorkspaceBridge.tsx`）**：
     - 核查并修正 `workspace_list_files` 对未获送模授权的文件顺带写入 `recordConversationSource(workspace_read)` 污染整条对话的问题（仅列表元数据不应提前把未读取文件标成正文披露污染源，或仅返回状态标签）；
     - `workspace_read_file` 在当前目标模型未获该文件送模授权时，不静默污染上下文后再把整轮炸成 `FAILED`，而是返回清晰结构化受控错误（如 `workspace_disclosure_required` + 文件路径），让模型可继续回答已授权部分并明确提示用户去授权；
     - 拦截卡片贴近失败轮次底部展示人话提示，并补齐 `sourceType === "workspace_read"` / `"workspace"` 的「前往工作区授权」快捷按钮；输入框 `引用工作区文件` 弹窗明确区分「已授权可送模」与「仅本机可读（需先授权）」。
   - **UX-2 工作区目录前缀白名单与设置引导（`src/index.ts`、`src/governance/policy.ts`、`src/runtime/workspace-console.ts`、`src/runtime/extensions/aegis-policy.ts`、`web/src/views/SettingsPanel.tsx`、`web/src/views/WorkspaceView.tsx`）**：
     - `readPaths` 参照 `writePaths` 支持以 `/` 结尾的目录前缀规则（如 `docs/`，匹配其下全部受 Path Jail 保护的常规文件，继续硬拒 `.env*`、符号链接、硬链接、数据目录重叠与越界路径；送模授权仍按文件版本摘要或显式受控目录策略隔离，绝不默认静默送模）；
     - 两个白名单输入框补充清晰格式示例 placeholder；将「工作区送模授权」放到更易发现的位置（紧贴读取白名单或在工作台就地可操作）；网页上传到 `uploads/` 成功后展示清晰持久路径确认；
     - 设置弹窗顶部的「有修改已保存，点击应用配置重启生效」与保存/授权反馈条改为固定粘性条（`sticky`）或操作后自动滚入视野。
3. **记忆 FTS5 / `MEMORY.md` 预览修复、草稿防丢补齐与 `copy-token`（UX-0）**：
   - **记忆检索与预览（`src/capabilities/memory/store.ts`、`src/web/server.ts`）**：核查并修复新建 `[L1]` 记忆后在「记忆与成本」页搜中/英文关键词返回空，以及授权该笔记送模后 `预览 MEMORY.md` 仍显示 `Authorized notes: 0` 的根因（核查默认域 `memory:default` 的 `source_read_grants` 初始化/授予与 FTS5 中文回退分支），确保不削弱跨主体/撤权隔离。
   - **草稿防丢补齐（`web/src/views/WorkspaceView.tsx`、`web/src/views/MemoryView.tsx`）**：将 `自然语言例程` 与 `新建/编辑记忆` 表单接入既有 `tab-drafts`（继续严守零 `localStorage`、登出/提交即清）。
   - **运维补缺 UX-0（`scripts/manage-local.ps1`）**：新增 `-Action copy-token`，在后台宿主运行中也能安全解密当前用户的 `console-token.dpapi` 并写入剪贴板（不回显明文、用完清零内存缓冲）。

**验收标准**：前后端 `typecheck`、`web` 构建、全量 `tests/stage3/run-all.ts` 与新增回归测试全部通过；覆盖 `audit-log?runId=` 非空与跨主体隔离、失败运行 `toolCallsCount > 0`、目录前缀 `readPaths`（含 `.env`/越界拦截）、混合已授权/未授权工作区读不炸整轮、记忆新建后中英文搜索与 `MEMORY.md` 预览、例程/记忆切标签草稿保留、`manage-local.ps1 -Action copy-token`，以及 Edge 桌面/窄屏验证侧栏独立滚动与小图预览不遮挡关闭按钮。

---

### Batch B · `R-14B`（P1）：预算直观显示（UX-1）、附件减负（UX-3）、对话阅读与成本页精修

**目标**：在不触碰后端整数微美元账本与零信任门禁的前提下，全面打磨日常高频阅读、花费感知、附件确认、成本图表与界面视觉细节。

**落地改动清单**：

1. **UX-1：预算与花费统一前端人民币/美元展示 + 流式预留分离（`web/src/client/`、`web/src/components/ConsoleShell.tsx`、`BudgetCharts.tsx`、`web/src/views/ChatView.tsx`、`MemoryView.tsx`、`SettingsPanel.tsx`）**：
   - **后端双库、T6 预算预留/结算与计费契约 100% 保持整数 `μUSD` 不变**。
   - 前端提供统一货币格式化与显示偏好（支持 `CNY ¥` / `USD $` 切换与可配置参考汇率，默认 `CNY` 参考汇率 `7.2` 并清晰标注“参考折算”，悬停或展开详情保留精确 `$` 与整数 `μUSD`）；彻底消除同屏混用 `μUSD` / `μ$` / `$` 的割裂感；预算设置页支持按当前显示币种输入并换算为整数 `μUSD` 提交。
   - 侧栏与成本页将「已结算花费」与流式进行中的「临时冻结预留」分开展示，避免流式期间数字瞬间飙升造成误解。
2. **UX-3：聊天附件确认体验与消息操作补齐（`web/src/views/ChatView.tsx`、`src/runtime/harness.ts`）**：
   - 将复选框文案改为直白的外发确认提示（如「确认将上述附件外发给当前模型 `xxx`」）；未勾选时给禁用的 `发送` 按钮补充行内/tooltip 说明原因。
   - 在前端会话内增加“同对话 + 同模型目的端”确认态延续选项（切换模型、新建对话、登出或目的端变化自动失效重置，后端仍校验 `authorizeAttachments === true` 与目的端绑定不降级）；为含附件轮次补齐 `重新生成` / `编辑重发`。
3. **对话阅读体验与高频打磨（`web/src/components/ChatMarkdown.tsx`、`web/src/views/ChatView.tsx`、`SettingsPanel.tsx`）**：
   - Fenced 代码块增加**零依赖纯前端轻量语法着色**（纯 React token 节点，严禁 `dangerouslySetInnerHTML`）与单块「复制代码」按钮；
   - 新建对话补充简洁欢迎引导与快捷提示，输入框下方补充 `Enter 发送 · Shift+Enter 换行` 提示；首轮自动标题按词/字符边界优雅截断并带 `…`；
   - 修正 `设置 > 模型` 中「新对话使用所选模型」与控件不匹配的文案（若有多模型槽位则展示切换，单模型时明确当前生效模型）。
4. **「记忆与成本」布局重构、图表修复与全站视觉/黑话清理（`web/src/views/MemoryView.tsx`、`BudgetCharts.tsx`、`SortableTable.tsx`、`WorkspaceView.tsx`、`ApprovalsView.tsx`、`TraceInspector`、`web/src/index.css`）**：
   - 重排 `记忆与成本` 桌面布局（合理分配宽度或上下分段，消除左侧大面积空白与右侧 280px 表格挤爆）；拆解记忆卡片与表格的重复列与双搜索框，点击 `编辑` 时自动滚动定位到编辑框；
   - 修复 `BudgetCharts` `三池当日花费` 按真实预算上限比例绘制（避免 `0.18%` 画成 100% 满宽），为柱状图补齐数值标签/悬停提示；`保守计费 (BOUND)` 为 `0` 时改用中性色不再标红；`SortableTable` 搜索同时匹配格式化展示文本（如 `96.9%`）；
   - 修复多处 `<select>` 下拉箭头 `▼` 错行/错位（聊天 `思考` 档位、工作台 `上传位置`/`选择已结束运行`/`选择技能`），统一无边框按钮层级（`压缩上下文`、`浏览文件夹`、`预览 MEMORY.md`、禁用 `生成草稿`），为 `轨迹检查器` 抽屉补 `×` 关闭按钮，目录选择器增加过滤框并隐藏 `$RECYCLE.BIN` 等系统回收目录，为待办日期框补齐可访问标签，并将高频界面黑话（`送模目的端`、`业务数据出站治理`、`已归属结算`、`DONE`/`FAILED`、`C4 Pin`、`L1 索引注入`、`SSE 游标`、原始 `run:ep_...`）转为面向用户的直白中文（技术 ID 收进折叠详情/tooltip）。

**验收标准**：前后端 `typecheck`、`web` 构建与 `tests/stage3/run-all.ts` 全部通过；Edge `1280×800` 与 `390×844` 浅/深色实测零报错、零 CSP 违规、零横向溢出；实测 `¥`/`$` 切换与预算换算、流式预留与实结分离、代码块高亮与单块复制、附件未勾选原因提示与同对话确认延续、记忆与成本宽表无截断及图表真实占比；两份依赖清单与锁文件零改动。

---

### Batch C · `R-14C`（P2）：借鉴 `pi-durable-bot` 二期收口（文件安全、中文上下文翻页、工具图片边界与诊断纪律）

**目标**：在不削弱任何零信任红线的前提下，将 `pi-durable-bot` 二次源码挖掘出的 5 项高价值底层特性收口入库，提升 Windows 文件安全、长对话中文可用性、工具图片鲁棒性、缓存成本排障力与 Dreaming 记忆洁净度。

**前置探针（实施前必做）**：
- 核验 `@earendil-works/pi-durable@1.6.0/images/fit`（`createFitImagesExtension` / `fitImages`）接口契约与自定义纯 TS `ImageProcessor` 适配边界（根 `package.json` 不含 `@silvia-odwyer/photon`；优先零新依赖接入，复用 `src/capabilities/attachments/images.ts` 校验与超限/损坏降级文字说明；若确需引入外部像素缩放依赖须先立 ADR 审批）。
- 核验 `@earendil-works/pi-ai@1.6.0` 消息 token 估算接口（或本地估算函数）与 `pi-durable` 最近一次真实 `usage` 在长中文对话中的偏差，确认上下文翻页交接创建的受管新会话完整继承主体/作用域/模型槽位且不污染原会话。

**落地改动清单**：

1. **Windows Path Jail 与文件安全再加固（`src/capabilities/workspace/path-jail.ts`、`reader.ts`、`console-files.ts`）**：
   - 补齐 Windows 保留设备名上标变体正则（`COM[0-9¹²³]`、`LPT[0-9¹²³]`）与 `:`（NTFS ADS）显式拦截；
   - 目录与打开句柄校验升级为 `bigint` `stat`（核对 `dev:ino:birthtimeNs` 与 `nlink === 1n`）并做打开后 `realpath` 复核；网页上传写入采用流式字节计数的 `.part` 原子替换与异常必清理。
2. **中文校准上下文水位线 + 一键「翻页交接」新会话（`src/runtime/harness.ts`、`src/web/server.ts`、`web/src/views/ChatView.tsx`）**：
   - 按 `last provider usage + 2 × estimateMessageTokens(newer messages)` 估算中文友好上下文占用并在对话底栏/顶栏展示水位线（含百分比与建议翻页提示）；
   - 提供手动「翻页到新对话」动作：经受控摘要（`pool: "summary"`、`thinkingLevel: "off"`，必过披露检查与流式凭据脱敏）将当前任务目标、已完成进展、未决事项与引用指针打包为结构化交接前言，自动创建并跳转到一条干净的新受管会话（原会话完整只读保留）。
3. **工具返回图片防污染边界（`src/runtime/extensions/`、`src/capabilities/attachments/images.ts`）**：
   - 通过 `@earendil-works/pi-durable@1.6.0/images/fit`（零新依赖 `ImageProcessor` 包装）在 `afterTool` 拦截 MCP / Code Mode 工具返回的图片块：校验魔数与当前模型 `inputLimits.images`，损坏或超限图片安全降级为清晰文字说明而不落入 `pi-durable.sqlite` 导致整条会话后续请求全挂。
4. **单轮只读诊断树与「低缓存命中成本占比」汇总（`src/cli/trace.ts`、`src/governance/runs.ts`、`web/src/views/MemoryView.tsx`）**：
   - 新增只读命令行诊断脚本（仅以只读方式查询 `aegis-gov.sqlite` / `pi-durable.sqlite`，零明文凭据/正文输出），打印单次运行的相对耗时 ASCII 树、工具步骤耗时与「`<50%` 低缓存命中请求占总花费的百分比」；
   - 在视图④「记忆与成本」缓存概览中同步展示「低命中花费占比」，一眼定位缓存击穿来源。
5. **Dreaming / 记忆提炼事实优先纪律（`src/capabilities/memory/dreaming.ts`、`src/runtime/harness.ts`）**：
   - 在 Dreaming 提案系统提示词与校验逻辑中明确硬纪律：记忆仅记录客观事实、实体状态与指针，**严禁将用户的偶发/随口一句自动归纳为长期行为准则**；凡涉及偏好或行为规则的建议，必须附带原文引用并标记为需人工显式确认。

**验收标准**：前后端 `typecheck`、`web` 构建、全量 `tests/stage3/run-all.ts` 与全部新增单测/集成测试通过；覆盖 Windows 上标设备名/ADS/硬链接/目录替换拦截、中文校准上下文估算与翻页交接（含披露拒绝对照与脱敏校验）、损坏/超限工具图片降级不炸后续轮次、只读 `trace.ts` 输出脱敏耗时树与低命中花费占比、以及 Dreaming 事实优先纪律校验；如涉及 `aegis-gov.sqlite` 向前迁移必须同步补齐配对备份回滚演练，冻结路径零改动。

---

## 五、P3：低优先级生态拓展（暂缓，按需排期）

| 编号 | 事项 | 后续接入核心约束 |
| --- | --- | --- |
| `R-10` | **Telegram 双向通道** | 不直接复活旧 v1 耦合代码；作为独立适配器接入 `src/runtime/`，保留 `HTTP CONNECT` 代理，对群聊/外部消息强制作用域降级，审批回调必须核对不可伪造挑战且不通过消息体传密钥。**吸收 Pots 实战避坑**：采用 `channel/place/thread/message/person` 抽象与按会话防抖合批；注意 Telegram Bot API 无法反查已发消息且仅保留 24h 更新，崩溃窗口必须结合我方唯一提交器 `UNKNOWN` 人工核对（禁止盲目重发），并显式处理群聊升级超级群（`migrate_to_chat_id`）的地址迁移。 |
| `R-11` | **CalDAV 日历适配** | 首版仅开放只读日程查询（Tier 0）；创建/修改日程须经 Tier 1/2 审批与独立唯一提交器。 |
| `R-12` | **第二家模型供应商实测** | 在 `src/governance/credentials.ts` 新增经官方文档核验的 `VerifiedModelBoundContract`，实测流式、缓存读与思考档位计费并和供应商账单对账。 |
| `R-13` | **核心状态机属性测试（`fast-check`）与可选 TLA+ 规约** | **暂缓实施（低优先级）**。参考 Pots 的 `test/properties.test.ts` 与 `spec/*.tla`，后续为 **两次 CAS 不可变审批与 `UNKNOWN` 崩溃恢复**、**三池整数微美元并发预留/保守结算**、**例程防重与漏期合并** 补齐基于 `fast-check` 的随机故障序列属性测试（若引入 `fast-check` 进 `devDependencies` 须先立 ADR 并更新根锁文件完整性记录）；必要时补充轻量 TLA+ 模型用于关键不变量校验。 |

---

## 六、永久不做与已知边界（长期维持）

1. **安全红线永不放宽**：绝不向容器环境变量、MCP 公共环境、双库/WAL、日志、SSE 或检查点写入明文密钥；绝不开启无人值守的 Skill 脚本生成、自动晋升或自动覆写长期记忆；绝不以合并 `acquisition`/`execution` 容器或改回常驻共享容器换取速度。
2. **产品形态长期舍弃**：不堆叠 4,000+ SaaS OAuth 连接器、不做脆弱的桌面截图点击式 GUI Computer Use、不做重型 Electron 壳。
3. **已知部署边界（见 [ADR-0004](../adr/0004-stage3-workspace-and-boundaries.md)）**：单用户自托管保持 Windows 同用户 TCB 前提（路线 A）；接受本机 Windows Docker Desktop 两阶段沙箱约 `49.2 s` 中位暖启动开销；早期机械硬盘（`D:`）演示不稳已于 `e7e456e` 定位并修复（`web/src/App.tsx` 选中态竞态与测试硬等待），现 HDD 与 SSD 均稳定通过，但因治理库开启 `WAL + FULL` 同步刷盘，日常自用仍建议将 `--data-dir` 置于 SSD（如 `C:\AegisPiData`）。
