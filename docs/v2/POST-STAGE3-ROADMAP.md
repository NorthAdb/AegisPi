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
| `R-09` | **P3** | QuickJS Code Mode 批量工具编排 | 低优先级 | 复用 Pi 原生能力，施加内存/超时硬限与零凭据边界 |
| `R-10` | **P3** | Telegram 双向通道 | 低优先级 | 独立重新接入，强制作用域降级、CONNECT 代理与宿主不可伪造审批挑战 |
| `R-11` | **P3** | CalDAV 日历只读与草稿适配 | 低优先级 | 只读优先，写入走 Tier 1/2 审批 |
| `R-12` | **P3** | 第二家真实模型供应商接入与对账 | 低优先级 | 新增 `VerifiedModelBoundContract` 并跑实测计费对账 |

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

## 五、P3：低优先级生态拓展

| 编号 | 事项 | 后续接入核心约束 |
| --- | --- | --- |
| `R-09` | **QuickJS Code Mode** | 复用 `@earendil-works/pi-durable` 原生能力；**首版硬限仅开放纯只读工具白名单**（禁止在易失的 QuickJS 内存栈循环内调用写工具或触发 `Park` 审批挂起，因为进程重启无法恢复 QuickJS 执行栈；任何写操作与审批必须退出 Code Mode 后返回主 Agent 走标准 `beforeTool` / 两次 CAS 链路）；施加内存与执行时间硬顶、禁止暴露宿主凭据，并对返回摘要执行长度与泄漏扫描。 |
| `R-10` | **Telegram 双向通道** | 不直接复活旧 v1 耦合代码；作为独立适配器接入 `src/runtime/`，保留 `HTTP CONNECT` 代理，对群聊/外部消息强制作用域降级，审批回调必须核对不可伪造挑战且不通过消息体传密钥。 |
| `R-11` | **CalDAV 日历适配** | 首版仅开放只读日程查询（Tier 0）；创建/修改日程须经 Tier 1/2 审批与独立唯一提交器。 |
| `R-12` | **第二家模型供应商实测** | 在 `src/governance/credentials.ts` 新增经官方文档核验的 `VerifiedModelBoundContract`，实测流式、缓存读与思考档位计费并和供应商账单对账。 |

---

## 六、永久不做与已知边界（长期维持）

1. **安全红线永不放宽**：绝不向容器环境变量、MCP 公共环境、双库/WAL、日志、SSE 或检查点写入明文密钥；绝不开启无人值守的 Skill 脚本生成、自动晋升或自动覆写长期记忆；绝不以合并 `acquisition`/`execution` 容器或改回常驻共享容器换取速度。
2. **产品形态长期舍弃**：不堆叠 4,000+ SaaS OAuth 连接器、不做脆弱的桌面截图点击式 GUI Computer Use、不做重型 Electron 壳。
3. **已知部署边界（见 [ADR-0004](../adr/0004-stage3-workspace-and-boundaries.md)）**：单用户自托管保持 Windows 同用户 TCB 前提（路线 A）；接受本机 Windows Docker Desktop 两阶段沙箱约 `49.2 s` 中位暖启动开销；早期机械硬盘（`D:`）演示不稳已于 `e7e456e` 定位并修复（`web/src/App.tsx` 选中态竞态与测试硬等待），现 HDD 与 SSD 均稳定通过，但因治理库开启 `WAL + FULL` 同步刷盘，日常自用仍建议将 `--data-dir` 置于 SSD（如 `C:\AegisPiData`）。
