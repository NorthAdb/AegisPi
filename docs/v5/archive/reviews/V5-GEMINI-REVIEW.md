# AegisPi v5 方案独立评审报告（Gemini）

> **评审基线**：仓库 `D:\AegisPi\aegis-pi`，分支 `codex/v5.0.0`（HEAD `2132f45`），基线发布标签 `v4.1.0`（`57c41cf`），试用记录截至 `2bd250f`。\
> **评审对象**：[`docs/planning/V5-PROPOSAL.md`](../V5-PROPOSAL.md)（第三版）及当前仓库完整源码、ADR、测试与上游 Pi 官方仓库（`v1.10.0` / `v1.11.0` / `main`）。\
> **边界声明**：本报告为**只读独立评审意见**，未修改现行 `AGENTS.md`、ADR、源码、依赖锁文件或配置，未执行付费模型调用，亦未授予任何开发、扩权、升级或发布许可。所有依赖变更、架构边界调整及冻结路径解锁均须由维护者另行通过正式 ADR 裁决。

**证据分级约定（全文统一标注）**：
- **[本地源码]**：直接核验自当前工作区代码、配置、`node_modules/@earendil-works/*@1.10.0` 产物、测试与 ADR。
- **[试用记录]**：来自 `docs/v4/releases/V4.1.0-IMPLEMENTATION.md#live-results`（2026-12-22 隔离 Windows 实例试用，真实模型 `DeepSeek deepseek-flash`，`thinking: off`）。
- **[上游实证]**：直接核验自 `github.com/earendil-works/pi` 的固定标签 `v1.10.0`、`v1.11.0`（`968e938`）、`main` 未发布提交（`2411087`）及 npm registry 元数据，**严格区分版本**。
- **[独立建议]**：基于上述三类事实做出的工程推断、架构取舍与排期建议。
- **[未验证项]**：因只读边界未执行实测、未解包或尚缺对照实验的部分，均显式单列于对应章节及第 11 节。

---

## 1. 整体评价与核心结论

### 1.1 开门见山的总体判断

**总体定性：方向切中要害、问题意识诚实、工程克制感明显优于常见重构方案；但在「SDK 升级时机」「首版范围耦合度」「安全边界表述一致性」以及「只加工具就能闭环的隐性乐观」四点上存在需要立即收紧的关键决策偏差。**

`V5-PROPOSAL.md` 准确抓住了 v4.1.0 真实试用暴露的结构性短板：AegisPi 已经把“来源可追、知识可审、成本可算”做到了远超普通个人助理的水准，但面对“对账四份资料并交付可复查报表”和“复现并修好项目测试”两项日常任务时，系统既没有通用的分段读/搜索/编辑工具，也没有默认可用的轻量计算执行回路，还把未配置工具全量暴露给模型、用 6 步跨页流程做逐文件 SHA-256 授权。这一诊断是扎实且可验证的。

与此同时，本轮结合 75,154 行生产代码（`src/` 57,853 行 + `web/src/` 17,301 行）、67,784 行验证代码及 Pi 官方 `1.10.0` / `1.11.0` / `main` 的独立核验，发现讨论稿中存在**四个必须纠偏的核心事实**：

1. **无需为了 v5.0 立即升级到 Pi `1.11.0` 或引入 `pi-env@1.11.0`**。本地已锁定的 `@earendil-works/pi-durable@1.10.0` 实际上**已经包含** `createCodingTools`、`createReadTool`、`createWriteTool`、`createEditTool`、`createBashTool`、`createPowerShellTool`、`ExecutionEnv`、`NodeExecutionEnv`、`callers` 限制以及 `pi-codemode@1.10.0` 的 `api()` 发现接口 **[本地源码]**。相反，上游 `pi-env@1.11.0` 不仅体积高达 **50.78 MiB**（打包全平台 Rust 二进制与微软 `OpenConsole.exe`/`conpty.dll`），还存在一个**仅在 `main` 未发布分支修复的 Windows 弹窗 Bug**（`connection.ts` 缺失 `windowsHide: true`）**[上游实证]**。
2. **D5（本机账户级命令）开启后，v3/v4 宣称的绝大多数“永不退让安全承诺”对 Shell 进程在数学上同步失效**。Windows 下 `src/governance/operator-credentials.ts:16-26` 与 `scripts/start-local.ps1:33` 均使用 `CurrentUser` 且无附加熵的 DPAPI，Linux 使用同 UID 可读的 `0600` 主密钥 **[本地源码]**。一旦允许模型在同一系统账户下执行任意命令，3 行 PowerShell 即可解密所有 API Key、邮件/GitHub 凭据与控制台口令，并直接篡改 `aegis-gov.sqlite`、`raw/` 与 `wiki/`。这并非靠“清空环境变量”或“13 类提示词扫描”能补救的工程小节，而是必须以**诚实的三层信任模型 + 新 ADR** 正面声明的范式切换。
3. **v4.1 试用失败不能单归因于“缺少工具”，也不能跳过对照实验直接定型大架构**。四文件对账中 `deepseek-flash`（`thinking: off`）在读全 4 份文件且经人工提示后仍把东区小计 `13005` 当作总额 `14505` **[试用记录]**；而仓库现存 `ChatActivity.tsx:88-90` 主动丢弃失败工具输出、`code-mode.ts:18,28-31` 封堵 `api()` 并因正则误报将整段输出抹成 `[restricted_tool_output]`、`watchdog.ts:24-27` 未识别原生编辑/命令进度 **[本地源码]**——这些“非工具缺失型缺陷”若不同步修复，即便接上原生工具，自主闭环依然会卡死或误报。
4. **首版范围（Base + 3 项候选 + 升级 1.11.0）风险过度叠加，应按清晰的分界线拆分**。尤其在三项便利性候选（普通偏好、项目接续、首次自动配对）中，源码与试用日志清晰表明：**项目接续**消除每天 3–8 次重复中断，是压倒性的第一优先；普通偏好已有 80% 被现有 `Persona (SOUL.md)` 覆盖；首次自动配对面对已跨重启生效的 30 天 Cookie，边际收益近乎为零而安全审计成本最高，应坚决移出首版。

### 1.2 核心亮点与 7 条最关键结论摘要

**讨论稿值得保留的核心亮点**：
- 坚持**宿主持有长期业务资产**（Obsidian `raw/`/`wiki/`/`briefings/` + `aegis-gov.sqlite`）与 **Pi 仅持执行轨迹库**（`pi-durable.sqlite`）的解耦架构，保证执行引擎可替换。
- 明确区分“已生成 / 已执行 / 已验证”，设立不可用平均分抵消的安全阻断门禁，并引入独立判定器。
- 拒绝“Docker 不可用时自动降级到本机 Shell”和“把未验证结果粉饰为绿色成功”，守住了个人助理最关键的诚实底线。

| 编号 | 评审维度 | 核心结论（独立判断） | 依据类型 |
|---|---|---|---|
| **C1** | **路线选择** | **继续留在 AegisPi + Pi SDK，混合借鉴 Roam 的架构模式而非运行时**。Pi Roam `1.11.0` 强依赖 Node `>=26.15.1`、Windows 处于未完成状态（`ERNDL-1059`，密钥库明文落盘）且无公开模型出口/预算硬顶 Hook，迁移或 Fork 均为负收益。 | `[上游实证]` `[本地源码]` |
| **C2** | **SDK 策略** | **v5.0 首版锁定已安装的 Pi `1.10.0`，暂不升 `1.11.0`、暂不引入 `pi-env`**。`1.10.0` 已覆盖 90% 所需原语；绕过 `1.10.0` 两处已知小坑（`path-utils.js`、`edit-diff.js`）的成本远低于承受 `pi-env@1.11.0` 弹窗 Bug、50.78 MiB 供应链与 5-SHA CI 迁移税。 | `[本地源码]` `[上游实证]` |
| **C3** | **版本分界** | **建立硬性 `v4.2` vs `v5.0` 门槛**：仅当「持续工作区文件交付 + QuickJS 校验 + 显式本机命令（D5）及新安全 ADR」同步达标时发 **`v5.0`**；若 D5 被阻断或延期，将前者打包作为 **`v4.2`** 交付，绝不发一个“主任务二未达标”的 v5.0。 | `[独立建议]` `[试用记录]` |
| **C4** | **信任边界** | **确立诚实的三层信任模型（Layer A 强隔离 / Layer B 受管工具护栏 / Layer C 用户账户级委托）**。开启 D5 后必须如实向用户与 ADR 声明 Layer B 承诺不再覆盖 Shell 子进程；同时修补 D3 排除清单过窄与 `leak-scanner.ts` 漏检用户自有机密的高危缺口。 | `[本地源码]` `[独立建议]` |
| **C5** | **非工具瓶颈** | **D7（统一能力清单）+ `ChatActivity` 失败输出修复 + Watchdog 进度适配 + 结构化系统提示与 `AGENTS.md` 加载必须列为 P0**。仅挂载原生工具无法解决“误调未配置工具、报错被前端隐藏、长循环被 Watchdog 误杀、对账不自查”四大障碍。 | `[本地源码]` `[试用记录]` |
| **C6** | **个人护城河** | **个人状态收敛优先于新建**：普通偏好直接复用已有持久化且按目标授权的 `Persona (SOUL.md)`；**将“项目接续”持久化作为唯一保留的便利性扩展**；合并 Chat 页双翻页按钮；将 `workspaceRoot` 与项目可选绑定。 | `[本地源码]` `[试用记录]` |
| **C7** | **范围与前置门禁** | **坚决将 D6 首次自动配对（仅保留 1 处端口隔离 Cookie 修复）、全量阶段开关清理、同步 Docker 删除与 3 栏工作台移出 v5.0**。动工前先跑 3 个 1–2 天隔离 Spike + 1 组同版本 `1.10.0` A/B/C 对照基线，再启动正式开发与 ADR 裁决。 | `[独立建议]` `[本地源码]` |

---

## 2. 对产品定位、架构路线及版本规划的独立判断

### 2.1 从 v4.1 迈向 v5 的理由是否充分？是否过度设计或漏项？

**理由充分性评估**：
- **成立的部分（真实结构性跃迁）**：v4.1.0 解决了“可信记忆与知识修订”（回答与归档），但在生产源码中：`Harness.open()`（`src/runtime/harness.ts:1656-1678`）未传 `env` 也未装编码工具；`workspace_read_file` 既无 `offset/limit` 又硬拒 `>256 KiB` 文件（`src/capabilities/workspace/reader.ts:7,65`）；无任何 `edit` 工具；`workspace_write_managed` 仅在老式连接器配置下注册且每次覆盖都要起一个 Docker 容器（`src/index.ts:1049-1455`）；Code Mode 被 `stage === 3 && trustedConfig?.codeModeEnabled === true` 锁死默认关闭（`src/index.ts:945`）；`worker_run_sandbox_job` 在主对话中必定失败并返回 `sandbox_worker_required`（`src/runtime/background-workers.ts:231-241`）**[本地源码]**。因此，要从“对话档案库”迈向“可交付真实产物并自我验证的个人工作助理”，并非小修小补，而是执行架构与信任契约的跃迁。
- **归因略显过度的部分**：讨论稿 §1 把四文件对账的 `13005` 误算主要归因于“缺少执行与验证回路”。但试用记录显示，`deepseek-flash`（`thinking: off`）在已完整读入 4 份文件并获得地区提示后仍未纠正汇总，还出现元/分混用与代码/正文不一致 **[试用记录]**。在尚未用同一模型、同一题目跑完「原版 Pi `1.10.0` vs AegisPi `v4.1.0`」对照基线之前，不能把模型推理上限的锅全部算在宿主工具缺口上 **[独立建议]**。

**识别出的明确过度设计（v5.0 应裁剪）**：
1. **将 Pi `1.10.0 → 1.11.0` + `pi-env` 绑定进 v5.0 首版**：在未验证本地已安装的 `1.10.0` 原语之前，提前引入 50.78 MiB Rust 二进制包与跨版本迁移仪式，属于典型的前置过度工程。
2. **D6 本机首次自动配对**：现有 `src/web/auth.ts:8` 已实现最长 30 天持久化 Cookie，且 2026-12-22 实测证实跨暂停重启无需重登 **[本地源码]** **[试用记录]**。为每月一次的 `manage-local.ps1 -Action copy-token` 设计一套跨浏览器/IPC 双向防抢兑配对协议，收益与审计风险严重倒挂。
3. **D4 宽泛的跨项目记忆空间重构**：现有 `agent_personas`（`SOUL.md`）已具备跨会话、跨重启、按模型目标单勾选授权的持久化能力（`src/governance/persona.ts:48-110`、`web/src/views/SettingsPanel.tsx:446-508`）**[本地源码]**，无需为普通偏好在 `memory_notes` 上再造一层平行授权空间。

**识别出的关键漏项（讨论稿未充分展开但会直接卡死任务一/二）**：
1. **多项目与单全局工作区根目录的冲突**：当前 `settings.active.workspace` 只有一个全局目录（`web/src/views/SettingsPanel.tsx:517`），而「我的项目」支持多个独立项目 **[本地源码]**。若用户同时维护两个本地仓库，切换项目无法自动切换工作区根目录，与“项目接续”的愿景直接打架。
2. **`ChatActivity.tsx` 吞掉失败工具输出**：`web/src/components/ChatActivity.tsx:88-90,183` 在 `result.failed` 时显式丢弃 `call.output`（只展示“工具返回错误。请在轨迹检查器中核对运行状态。”）**[本地源码]**。不修此处，任务二“复现失败测试并展示退出码与报错”在 Web 对话里根本看不见报错内容。
3. **Watchdog 进度盲区与 D1+D2 隐式溢写路径**：详见第 4 节与 `V5-R06`、`V5-R08`。

### 2.2 `v4.2` 与 `v5.0` 的客观分界条件

版本升级的命名必须匹配**用户契约的变化程度**，而不是工程工时：

| 判定条件 | 推荐版本定位 | 核心交付物 | 契约变化 |
|---|---|---|---|
| **满足全部 4 项**：① L3 `AegisExecutionEnv` + 原生文件读/搜/改/写达标；② QuickJS 默认可用且主任务一独立通过；③ D3 持续目录授权 + D7 能力一致性落地；④ **D5 显式本机命令通过新 ADR 与 Spike 3 验收，主任务二独立通过** | **`v5.0.0`** | 完整交付「文件对账」+「可信项目修复」双主线（建议附带窄范围项目接续） | **重大契约变更**：从纯受管工具/容器隔离，演进为“三层显式信任模型（含可选账户级本机命令）”与“可撤回持续工作区授权”。 |
| **D5 未过 ADR 或 Windows 进程管理阻断**，但 ①②③（+ 项目接续）可稳定落地 | **`v4.2.0`**（不叫 v5.0） | 交付主任务一全闭环（原生文件/差异/冲突保护 + QuickJS 校验 + D3 可信目录 + D7 统一能力 + `ChatActivity` 改造 + 项目接续） | **渐进增强**：未突破 Layer B 受管边界，无需推翻 `ADR-0004` / `ADR-0008` 对同账户 Shell 的核心约束，用户预期无落差。 |

> **关键原则**：讨论稿 §1 提出“若本机命令被阻断，主任务二标为未达标，再决定是否缩小范围”。独立评审建议直接前置这条红线：**绝不发布一个带着“主任务二未达标”标签的 `v5.0`**；那样既透支了大版本信号，也会让用户误以为 v5 已经具备本机修项目能力 **[独立建议]**。

### 2.3 四条技术路线的硬核对照

结合对 Pi 官方 `v1.11.0`（含 `apps/roam`）源码与 `packages/coding-agent` 的逐文件核查 **[上游实证]**，四条技术路线的真实优劣与反转条件如下：

| 评估维度 | 路线 1：继续 AegisPi + Pi SDK（纯自研适配） | 路线 2：在 Pi Roam 上开发个人助理插件 | 路线 3：Fork Pi Roam 二次开发 | **路线 4（推荐）：混合借鉴演进（AegisPi 宿主 + Pi SDK 原语 + Roam 设计模式）** |
|---|---|---|---|---|
| **Node 与 Windows 兼容性** | 完全兼容锁定 Node `22.23.5` 与现有 Windows/Linux 双端 CI **[本地源码]** | **硬阻断**：`apps/roam@1.11.0` 要求 Node `>=26.15.1`；Windows 标记为进行中（`ERNDL-1059`），每次 CLI 打印警告、SSH 拒绝、**密钥库明文落盘仅靠目录 ACL**、停止为硬杀 **[上游实证]** | 继承全部 Node 26 与 Windows Alpha 债，且需自维护上游未稳定的平台层 | 完全保留 Node `22.23.5`、Windows DPAPI / Linux `AES-256-GCM` 与双端 CI 稳定性 |
| **安全治理与核心资产承载** | 100% 保留 57,853 行宿主治理（DNS Pin/SSRF、微美元三池硬顶、Vault `raw/` 只读与 Wiki Diff、两次 CAS `UNKNOWN`、双库恢复） | **结构性缺口**：Roam `v1` 插件 API 无公开 Hook 可接管 `pi-ai` 固定 DNS 出口、请求前微美元硬顶预留或宿主双库恢复 **[上游实证]** | 可强行改动 Roam 核心，但改动正中 auth/egress/storage 心脏，后续与上游永久冲突 | 完整保留 AegisPi 不可替代的个人治理护城河，同时停止重复造通用编辑/脚本/执行轮子 |
| **通用 Agent 能力获得速度** | 需自行维护所有文件/编辑/工具展示细节，易与上游脱节 | 可直接获得 Files/Changes/Terminals/Worker 进程，但前提是先迁出所有 AegisPi 资产 | 短期看似全有，实则陷入 Chord + 20 余内置插件的长期 rebase 泥潭 | **最快最稳**：直接复用已安装 `pi-durable@1.10.0` 的 `ExecutionEnv`/`tools`/`codemode`，吸收 Roam 4 项精髓模式（见下） |
| **维护成本与风险** | 中高（若每轮 SDK 升级都大改胶水层） | 极高（架构重写 + 丧失严格档/历史回归） | 极高（单人/小团队不可持续） | **最低可控**：核心适配器收敛在 `src/runtime/pi-sdk/` 与统一能力解析层 |
| **何种证据会推翻本结论？** | — | 仅当同时满足：① Roam 退出 Windows `ERNDL-1059` 并支持加密凭据库；② 开放 `pi-ai` 模型出口与请求前预算门禁 Hook；③ 维护者决定转向多人/远程 Agent OS 定位 | 仅当团队扩编且明确放弃单机受控个人助理、转向自建多人平台 | 若未来连续两次 Pi SDK 小版本升级都需要超过 2 周重写宿主胶水层，说明 L3 适配边界画错，需重新收敛宿主对 Pi 的侵入面 |

**路线 4 明确从 Roam 借鉴的四项设计模式（学模式，不搬运行时）**：
1. `plugins/environments/local-mode.ts` 的**读写与命令分层**：常规文件留在宿主 Node 层（保留 AegisPi 的 Path Jail、原子 CAS 与 `_conflicts/`），仅在确有需要时把命令进程管理交给守护进程。
2. `plugins/tools/worker.ts:75-96` 的**执行期实时复核**：在每次 `execute()` 时实时核验最新授权与禁用开关，并在授权变化后动态刷新模型可见工具列表。
3. `packages/coding-agent/src/core/system-prompt.ts` 的**极简工具面与动态规则裁剪**：只注册当前真正可用的高频工具，提示词按实际挂载的工具动态拼装结构化 XML 区块，零死工具噪音。
4. `plugins/terminals/tools.ts` 的**幂等键设计（远期）**：未来若开放交互终端，以 `taskId` 做服务端幂等键并把终端工具置于 Code Mode 之后，防止重放重复发送输入。

---

## 3. 对 Pi 官方上游能力的调研和实际复用建议

### 3.1 版本事实严格对照：本地 `1.10.0` vs 上游 `1.11.0` vs `main`（未发布）

仓库当前在 `package.json:10-16` 锁定 6 个包于 `1.10.0`：`@earendil-works/{chord, pi-ai, pi-codemode, pi-durable, pi-mcp, pi-telemetry}`（均声明 `node >= 22.19.0`），未安装 `@earendil-works/pi-env` **[本地源码]**。截至审计时点，上游最新正式版本为 `v1.11.0`（2026-12-21 发布，提交 `968e938`，无 `v1.12.0`），`main` 分支（`2411087`）领先若干未发布的 Windows 关键修复 **[上游实证]**。

| 能力模块 | 本地已安装 `1.10.0` 实况 `[本地源码]` | 上游正式版 `1.11.0` 变化 `[上游实证]` | 上游 `main` 未发布变化 `[上游实证]` | 对 AegisPi v5.0 的实际意义 |
|---|---|---|---|---|
| **Durable 原生编码工具** (`pi-durable/tools`) | **已内置**：`createCodingTools`（含 `read`/`write`/`edit`/`bash`）与独立导出的 `createPowerShellTool`；支持 `prepare()` 改写 `cwd`/`env`/`inheritEnv: false`；且 `@earendil-works/pi-durable/tools` **已在** `tests/architecture/layer-boundary.ts:26` 白名单内。 | 修复 `path-utils.ts` 的 `@` 前缀剥离与 `U+3000` 空格改写（#12758）；增加 `POWERSHELL_TELEMETRY_OPTOUT=1`（省 ~25ms/次）；新增 `ToolRegistration.subject`（`write`/`edit` 记录 `{ path }`）；改进 `tool_unavailable` 提示。`createPowerShellTool` 仍独立注册。 | 持续微调 | **`1.10.0` 已足够支撑 v5.0 首版**；两处 `1.10.0` 路径/模糊匹配坑可在 L3 适配器内以 ~40 行代码彻底兜底。 |
| **ExecutionEnv 与 Node 实现** (`pi-durable/env`, `env/node`) | **已内置**：完整 `ExecutionEnv`（`FileSystem` + `Shell`）与 `NodeExecutionEnv`（含 Windows Git Bash `PI_BASH_COMMAND` 8 KiB 参数绕行方案）。仅需经 ADR 在 `layer-boundary.ts` 白名单增列 `/env`（无需改 `package-lock.json`）。 | 无破坏性接口变化。 | 无重大变化 | `NodeExecutionEnv.writeFile` 无原子写/CAS/Path Jail，无论 `1.10.0` 还是 `1.11.0` **都必须由宿主实现 `AegisExecutionEnv`**。 |
| **会话控制与钩子** (`pi-durable`) | `Conversation.abort()` / `ConversationHandle.abort()` 返回 `Promise<void>`（仓库仅 1 处调用：`src/runtime/harness.ts:3295`，且丢弃返回值）；已支持 `callers: ["model"|"tools"]` 与 `deferred: true`。 | **破坏性变更**：`abort()` 返回 `ConversationAbortResult`（`{ withdrawn }`）；新增 `recordUsage`、`onRunEnd`（只读观察）、`HookApi.agent`；修复 `ConversationTranscript` gap 稳定性。 | 持续维护 | 未来升级时 `abort()` 影响极小（仅 1 处调用）；`recordUsage` 属事后记账，**不能替代** AegisPi 请求前微美元预留硬顶。 |
| **Code Mode 与 QuickJS** (`pi-codemode`, `pi-durable/codemode`) | **已内置**：`quickjs-wasi@3.6.2`、`api()` 发现（`./discovery`）、点号命名空间、确定性重放（`CodemodeRunDoc`/`CodemodeJournalDoc`）、会话级 `store/load`（宿主当前禁用）。默认堆不封顶（wasm32 4 GiB），宿主当前显式封顶 32 MiB。 | `pi-codemode@1.11.0` 仅有 1 处描述文案更新（说明无 Node/浏览器全局 API），VM 零变化；`pi-durable@1.11.0` 新增 **Code Mode 挂起释放线程（#12026）**（等待挂起嵌套调用如审批时停掉 QuickJS 线程并在唤醒时重放）。 | 无重大变化 | **v5.0 首版无需升级即可获得完整 QuickJS 与 `api()`**（当前是宿主 `code-mode.ts:18` 自己把 `api` 拦掉了）；#12026 挂起优化在未来若把审批型工具接入 Code Mode 后才有显著收益。 |
| **Rust 守护进程环境** (`@earendil-works/pi-env`) | 仓库未安装（上游 `1.10.0` 已存在该包）。 | 新增 `DaemonCommandsExecutionEnv`、Windows Job Object 进程树管理、保留终端（`pi-env hold` + 用户私有命名管道）、ConPTY。但 **单包解压 50.78 MiB**（全平台二进制 + 内嵌微软 `conpty.dll`/`OpenConsole.exe`），`localDaemon()` 无运行时 SHA-256 校验，且 **`connection.ts` 缺失 `windowsHide: true`**（无头 Worker 启动时在 Windows 弹可见黑窗！）。 | **已修复 `windowsHide: true`**；新增 `ExecutionError.exited`（区分超时命令已退出但孤儿子进程仍占管道）。 | **坚决不在 v5.0 引入 `pi-env@1.11.0`**。至少等到 `1.11.1+` 发布且 Spike 3 证实 `NodeExecutionEnv` 的 `taskkill /T` 在 Windows 上确有不可接受的孤儿进程泄漏时，再立 ADR 评估。 |
| **Pi Roam** (`apps/roam`) | 未采用。 | `1.11.0` 公开 Alpha，Node `>=26.15.1`，Windows 实验性（`ERNDL-1059`）。 | 持续开发中 | 只学设计模式，不引入依赖。 |

### 3.2 核心概念真实边界澄清（消除讨论稿中的常见混淆）

1. **`Pi Durable` vs `Native Tools` vs `ExecutionEnv` vs `pi-env`**：
   - `Pi Durable` 是持久化状态机、任务队列与重放引擎（独占 `pi-durable.sqlite`）。
   - `Native Tools`（`read`/`write`/`edit`/`bash`/`powershell`）是面向模型的 Schema、截断、溢写与参数校验壳，自身不直接碰磁盘或进程，而是委托给注入的 `ExecutionEnv`。
   - `ExecutionEnv` 是抽象接口（`FileSystem` + `Shell`）。默认的 `NodeExecutionEnv` 直接调用 `fs/promises.writeFile` 且允许解析 `~`/`file://`/任意绝对路径（`dist/env/node.js:32-47,986-1003`）**[本地源码]**，**零隔离**。
   - `pi-env` 是通过 stdin/stdout 帧协议驱动的 Rust 守护进程。它解决的是**进程树清理（Windows Job Object）**、高速 `.gitignore` 目录遍历与终端托管，**不是安全沙箱**——命令依然以当前 OS 用户身份运行，且 Job Object 创建失败时会静默降级继续执行，正常退出后的后台常驻子进程也会继续存活 **[上游实证]**。
2. **`Code Mode` vs `QuickJS`**：
   - `Code Mode` 是编排协议（允许模型写一段 JS 在单轮内循环/组合嵌套工具并记录重放日志 `CodemodeJournalDoc`）；`QuickJS`（WASI）是无 Node/FS/网络 API 的纯计算沙箱。
   - 重要边界：嵌套工具的返回值会写入 `pi-durable.sqlite` 的 `ToolTask` 用于故障恢复重放（`pi-durable/dist/codemode/codemode.js:200-350,770-810`）**[本地源码]**，且一旦为 `Harness` 注入了 `env`，Code Mode 在超长输出或调用 `image()` 时会自动调用 `env.createTempDir` 与 `env.writeFile` 落盘溢写 **[本地源码]**（详见 `V5-R06`）。
3. **`pi-env` vs `Docker`**：
   - `Docker` 提供操作系统内核级文件系统、网络（`--network none`）与凭据隔离；`pi-env` 不提供其中任何一项。二者是互补而非替代关系。

### 3.3 本地 `1.10.0` 必须显式规避的两个实测坑

在留在 `1.10.0` 的前提下，以下两处已在 `node_modules/@earendil-works/pi-durable/dist/tools/` 核实的行为缺陷必须在 L3 适配器中显式防御 **[本地源码]**：

1. **`path-utils.js:2-7` 的破坏性路径归一化**：
   - `normalizeToolPath()` 会**无条件剥离路径开头的 `@`**（导致 `@types/node/index.d.ts`、`@scope/pkg` 等常见前端/TS 路径全部寻址错误），并且会将**所有 Unicode 空白字符（含中文全角空格 `U+3000`、不间断空格 `U+00A0`）一律替换为 ASCII 空格**，即使对 `write` 和精确存在的路径也如此。
   - **规避措施**：在 L3 封装 `read`/`write`/`edit` 参数入参或前置路径校验时，保留原始 `rawPath` 优先精确匹配，仅在不存在且为只读场景下才允许谨慎提示，彻底屏蔽 `1.10.0` 的破坏性归一化（无需修改 `node_modules`）。
2. **`edit-diff.js:25-169,215-263` 的中文与结构化数据模糊匹配风险**：
   - `fuzzyFindText()` 在精确匹配失败后会回退到 `normalizeForFuzzyMatch()`（执行 `NFKC` 归一化 + `trimEnd()` + 弯引号转直引号 + Unicode 破折号转 `-` + 特殊空格转 ASCII 空格）。虽然 `applyReplacementsPreservingUnchangedLines()`（`L103-135`）能保证**未触及行保持字节不变**且会拒绝多处歧义匹配，但**在被修改的行范围内**，模糊回退会静默把中文全角标点（如 `，`/`（）`）、全角数字或 Markdown/CSV 中的排版引号改写成 ASCII/NFKC 形式而不报错。
   - **规避措施**：在 Spike 1 中实测中文 Markdown 与 CSV 场景；建议在 L3 适配层对 `.csv`/`.tsv`/`.json` 或含非 ASCII 标点的文件默认启用“精确匹配优先，若触发 `usedFuzzyMatch` 且引入非预期字符集变化则拒绝并返回精确行号上下文要求模型重试”。

### 3.4 对「容器内运行 `pi-env`」（讨论稿 §8 图 6）的客观评估

- **技术可行性**：**高**。`pi-env serve` 通过标准输入输出运行帧二进制 RPC，`Connection({ command: ["docker", "exec", "-i", cid, "/opt/pi-env"] })` 在协议层天然成立 **[上游实证]**。
- **架构与收益判断**：**移出 v5.0 完全正确，且即便在 v5.1 也极可能属于过度工程** **[独立建议]**。原因有四：
  1. **跨架构与 libc 注入风险**：Windows 宿主需按容器精确架构（`linux-x64`/`linux-arm64`）只读注入 `pi-env`，且尚需验证上游预编译二进制的 glibc/musl 依赖是否与 AegisPi 沙箱基础镜像兼容 **[未验证项]**。
  2. **容器生命周期与崩溃恢复复杂度陡增**：长生命周期容器打破了 `ADR-0004` 简洁的一次性容器 GC，宿主异常退出会留下孤儿容器与脏可写层，必须重建状态对账与冲突导入机。
  3. **溢写日志跨界不可直接查看**：容器内生成的 `pi-output-*.log` 无法被宿主 Web UI 直接预览，还需额外拷出与清理链路。
  4. **更轻量的前置替代**：未来若多步隔离编码真的成为高频周任务，应先基准测试“任务级可写副本卷 + `docker exec`”，证明其瓶颈后再评估引入容器内 `RemoteExecutionEnv` 守护进程。

### 3.5 上游能力复用决策对照矩阵

| 能力类别 | 决策分类 | 对应模块/来源 | 核心理由与约束 |
|---|---|---|---|
| 会话持久状态机、任务重放、`callers`/`deferred`、`CodemodeSandbox` + `api()` 发现 | **直接复用（`1.10.0` 现成）** | `@earendil-works/pi-durable@1.10.0`、`@earendil-works/pi-codemode@1.10.0` | 生产稳定；仅需在 `src/runtime/code-mode.ts:18` 放行 `api` 并按需使用 `callers: ["tools"]`。 |
| `read` / `edit` / `write` / `powershell` / `bash` 工具协议与流式截断 | **局部适配（经 L3 `AegisExecutionEnv`）** | `@earendil-works/pi-durable/tools`（`1.10.0`） | 复用工具 Schema、行号/字节截断与多块编辑体验；底层强制经宿主 L2 Path Jail、原子 CAS、`_conflicts/`、`createToolImageProcessor`（ADR-0007）、`inheritEnv: false` 与输出脱敏；在 L3 兜底 `1.10.0` 路径与模糊匹配两处坑。 |
| 受控目录枚举、文件名查找与正文 `grep` | **宿主持有（轻量 L2/L3 实现）** | 新增 `src/capabilities/workspace/search.ts`（L2）+ L3 工具封装 | `pi-durable` 不自带 `grep`/`find`，`pi-env.openFileSearch` 也仅支持文件名补全不支持正文搜索；宿主 L2 可天然复用 Path Jail 与排除清单，避免全文件同步哈希（替代 `reader.ts:200-241` 的全量读字节）。 |
| 模型出口（DNS Pin/SSRF）、微美元三池预算、Vault `raw/` 只读与 Wiki Diff、两次 CAS `UNKNOWN`、凭据存储、个人项目/记忆/研究/关注 | **严格宿主持有（绝不上移）** | `src/governance/`、`src/capabilities/`、`src/runtime/models.ts` | Pi Durable / `pi-env` / Roam 均无对应能力，构成 AegisPi 不可替代的治理与产品护城河。 |
| `@earendil-works/pi-env`（`DaemonCommandsExecutionEnv` / `LocalExecutionEnv`） | **延期评估（待 `1.11.1+` + Spike 3 证据）** | 上游 `packages/env` | 等待上游发布 `windowsHide: true` 修复，并仅在 Spike 3 证实 Windows `taskkill /T` 孤儿进程泄露无法用宿主轻量辅助解决时再启动 ADR-0019 升级裁决。 |
| 容器内 `pi-env`、交互式终端（ConPTY/`pi-env hold`）、Roam 多人/远程 Worker | **明确延期（v5.2+）** | 上游 `packages/env`、`apps/roam` | 首版两大主任务均不需要；交互终端需引入独立的进程归属、重连与存活治理模型。 |

---

## 4. 对当前方案各专题的独立评审

### 4.1 D1–D7 逐项深度评审

| 决策 | 讨论稿方向评价 | 源码/设计核验发现的硬伤与盲区 | 独立修正建议 |
|---|---|---|---|
| **D1（Durable 原生工具与 ExecutionEnv）** | 方向正确：由 Pi Durable 统一会话生命周期、不引应用 SDK、L3 适配 `ExecutionEnv`。 | 1. 讨论稿建议“优先评估升级 1.11.0”，忽略了 `1.10.0` 已具备全部文件与命令工具原语 **[本地源码]**。<br>2. `ExecutionEnv.writeFile(path, content)` **没有底座 SHA-256 CAS 参数**，`withFileMutationQueue` 明确注明仅锁同进程工具、不锁外部编辑器 **[本地源码]**；直接挂载会静默覆盖 Obsidian/IDE 手改。<br>3. `createReadTool` 默认直接返回图片 `ImageContent`（绕过 ADR-0007 `tool-images.ts`）**[本地源码]**。 | 留在 `1.10.0`，在 `src/runtime/pi-sdk/` 实现 `AegisExecutionEnv`，并在适配器内维护每会话 `lastReadDigestByPath` 传递给统一 L2 原子提交器（检测并发手改并保 `_conflicts/`，硬拒 `raw/`，正式 `wiki/` 走 Diff 提案），强制传入 `createToolImageProcessor`。 |
| **D2（Code Mode 与 QuickJS）** | 方向正确：标准档默认轻量计算 + 受控只读桥接，保留 32 MiB / 30s / 禁嵌套模型。 | 1. `src/index.ts:945` 将其锁在 `trustedConfig?.codeModeEnabled === true` 后默认关闭。<br>2. `src/runtime/code-mode.ts:18` 白名单漏掉 `api`，把 `pi-codemode@1.10.0` 主发现接口封死；`L91` 覆盖了 Durable 自动生成的工具签名提示 **[本地源码]**。<br>3. `code-mode.ts:28-31` 先做 `scanMemoryText`（含 256 KiB 上限）且命中任何规则即**抹掉整段输出为 `[restricted_tool_output]`**，极易误杀正常 CSV/代码数据 **[本地源码]**。<br>4. **D1+D2 隐蔽耦合**：`pi-durable/dist/codemode/output.js:90-128` 一旦看到 `api.env` 存在，输出超限或调 `image()` 时会调用 `env.createTempDir` + `env.writeFile` 落盘溢写 **[本地源码]**。 | 标准档默认开启纯计算 + 授权内 `read`/`list`/受限 `grep` 桥接；放行 `api`；修复 `scanMemoryText` 作用域与截断顺序；将 `AegisExecutionEnv.createTempDir` 隔离至宿主受管临时目录（禁落入用户工作区，带脱敏与清理）；`web_*`、`memory_recall` 与自定义 MCP 暂不默认桥接（均有副作用或外网成本）。 |
| **D3（可信工作区与模型目标持续授权）** | 方向正确：消除逐文件 SHA-256 授权与 6 步跳转设置的头号断流。 | 1. 当前排除清单 `src/capabilities/workspace/reader.ts:116-120` **仅排除 `.env*` 与 `.aegispi-upload-*`**，不排 `.ssh`、`*.pem`/`*.key`、`.git-credentials`、`.npmrc`、`*.sqlite*`、`*.dpapi` **[本地源码]**。<br>2. `leak-scanner.ts:73-183` **只扫宿主已注册连接器密钥标记**，不识别用户工作区新复制进来的通用密钥（`sk-`/`ghp_`/`AKIA`/`PRIVATE KEY`）**[本地源码]**。<br>3. `src/runtime/models.ts:1343` 的 `mayPublish` 在途撤权回调目前**仅绑定 `hasVaultSources`**，未覆盖 `workspace_read` **[本地源码]**。 | 必须补齐强默认排除清单 + 通用高置信度机密扫描器；持续授权精确绑定 `(principalId, scopeId, canonicalRootPath, rootDevInoBirthtime, provider, modelId, baseUrl)`；撤权后立即阻断所有新读写/发送/压缩/交接，并诚实告知已发往远端模型的字节及轨迹历史无法远程收回；与 Vault 重叠时 `ADR-0011` 严格优先。 |
| **D4（普通偏好与项目记忆持续使用）** | 动机真实，但方案切分过宽，未识别现有机制重叠。 | 1. `memory_notes` 表（`src/governance/db.ts:275-290`）**既无 `sensitivity` 列也无 `origin` 列**，无法安全区分历史 `default` 域记录是普通偏好还是私密事实 **[本地源码]**。<br>2. 普通工作偏好（“先给结论、用 PowerShell”）已被现有持久化且按目标单勾选授权的 `Persona (SOUL.md)`（`agent_personas`）覆盖 80% **[本地源码]**。<br>3. 真正造成每天 3–8 次中断的是 `project-disclosure.ts:12` 的内存 `WeakMap`（每次重启/新对话/更新决定均清零）**[本地源码]** **[试用记录]**。 | **收窄 D4**：不新建宽泛的跨项目记忆空间，不批量升级旧 `default` 记忆；普通偏好直接复用并重命名引导至 `Persona (SOUL.md)`；**仅将「项目接续」（已确认的普通分类项目目标/决定/限制）持久化入 `aegis-gov.sqlite`**（按项目+目标绑定，原句/外部摘录/私密继续独立校验）。 |
| **D5（显式本机命令与隔离分流）** | 务实且必要，讨论稿对风险已有警觉，但落地路径与安全口径仍需收紧。 | 1. 现行 `AGENTS.md §4` 与 `ADR-0008 §二.4` 宣称“两档始终保持 Path Jail、`raw/` 只读、防 SSRF、凭据零接触”，与 D5 在数学上冲突（见第 7 节存废矩阵）**[本地源码]**。<br>2. 优先押注 `pi-env@1.11.0` 会踩中 Windows 无头弹窗 Bug 与 50.78 MiB 二进制成本 **[上游实证]**。<br>3. `createBashTool`/`createPowerShellTool` 默认 `inheritEnv: true`（`dist/tools/bash.js:38`）**[本地源码]**。 | 先立新 ADR 明确确立 Layer C 账户级委托与剩余风险，再开启 D5；首版在 `1.10.0` `NodeExecutionEnv` 上用 `prepare()` 强制 `inheritEnv: false` + 最小白名单环境变量 + 输出脱敏，通过 Spike 3 实测 Windows 进程回收表现后再决定未来是否升级 `pi-env@1.11.1+`。绝不从 Docker 故障自动回落宿主。 |
| **D6（本机启动与免手抄口令）** | 目标合理但严重错配 v5.0 优先级，且存在协议两难。 | 1. `src/web/auth.ts:8` 已具备 30 天持久化 Cookie，试用已证实跨重启免重登 **[本地源码]** **[试用记录]**。<br>2. 真正影响日常体验的现存 Bug 是 `auth.ts:6` 的 Cookie 名 `aegispi_session` **未按端口隔离**，多开实例（如 `4310` 与 `4411`）互相覆盖 Cookie 导致反复掉线 **[本地源码]**。<br>3. URL 传一次性票据在 Windows 上会暴露于进程命令行（ETW/WMI）、Shell MRU 与浏览器历史并违反 `AGENTS.md §4`；而真安全双向 IPC 配对需要用户核对验证码，速度并不比 30 天粘贴一次 `copy-token` 快。 | **v5.0 立即修复 Cookie 端口隔离**（回环 HTTP 改名 `aegispi_session_<port>`，HTTPS 保留 `__Host-aegispi_session`）；**将首次自动配对移出 v5.0（延至 v5.2+）**，避免高安全审计成本拖慢核心任务交付。 |
| **D7（统一能力清单驱动 UI、模型与执行）** | **极其关键的 P0 架构基石**，但讨论稿对其与后端 8 处工具名单漂移、前端 `ChatActivity` 吞报错的关联刻画不足。 | 1. 后端存在 6–8 处硬编码工具列表（`aegis-policy.ts`、`harness.ts`、`watchdog.ts`、`ChatActivity.tsx` 等），未配置工具（邮箱/GitHub/沙箱）被无条件塞给模型且 `tool_search` 不予过滤 **[本地源码]**。<br>2. 前端能力状态分散在 `/api/conversations/:id/snapshot`、`/api/operator-settings` 和 `/api/conversations/:id/workspace-access` 三个接口中 **[本地源码]**。 | 升格为 **P0 必做**：在 L3 构建单一权威 `RuntimeCapabilitySnapshot`，同时驱动① 模型工具注册与 `tool_search` 过滤、② 系统提示动态规则、③ `beforeTool` 实时复核、④ Watchdog 进度工具集、⑤ `ChatView` 顶部能力状态条与原位修复卡片。 |

### 4.2 通用 Agent 的真实差距：只加工具无法解决的五类问题

即使今天立刻挂上 `read`/`write`/`edit`/`bash`/`powershell` 与 QuickJS，若不解决以下五个非工具层面的系统缺陷，AegisPi 依然无法稳定达到“独立完成日常任务”的水准 **[本地源码]** **[试用记录]** **[独立建议]**：

1. **系统提示词与项目指令（`AGENTS.md`）的结构性缺位**：
   - `src/runtime/extensions/aegis-context.ts:177-196` 仅拼装 `aegis-l0`、`aegis-skills`、`aegis-workspace-policy`（仅 2 句相对路径/`vault:` 说明）、`aegis-reply-language`、`aegis-persona` 及 `code-mode.ts:91` 的 3 句静态文案 **[本地源码]**。
   - **完全没有**通用自主 Agent 的工作纪律提示，也**没有**像 `pi-coding-agent`（`system-prompt.ts`）那样按工作区自动发现并受控注入 `AGENTS.md` / `README` / 测试入口。在未明确区分“用户请求（任务目标）”“项目指令（工作约定）”和“资料正文（不可信事实）”之前，模型既不知道该怎么跑测试，也容易受外部文本诱导。
2. **自我验证闭环与独立交叉核验纪律**：
   - 试用中四文件对账的失败揭示了三层独立失效：**找齐 ≠ 读全，读全 ≠ 算对，算对 ≠ 写进文件一致** **[试用记录]**。给模型一个 QuickJS 解释器并不能阻止它写出“漏掉西区”的脚本然后宣称自测通过。
   - 必须在系统提示与工具返回契约中建立显式纪律：聚合/对账类任务须先声明纳入与排除口径、统一整数最小单位（如分）、至少用两条独立维度交叉断言（如逐笔累计 === 分区合计），且交付前必须**复读实际落盘文件**；修复类任务须先复现原失败并记录退出码，修改后再跑原用例。
3. **结构化错误码与诚实截断信号**：
   - 当前 `src/capabilities/web/reader.ts:95,102` 默认 16 KiB 截断且只返回布尔 `truncated: true`（无总字节数、无续读游标），`stage-three-tools.ts:255` 未暴露 `maxTextBytes` 与分段参数 **[本地源码]**。
   - 拒绝/失败多返回笼统字符串（`workspace_read_denied`、`[restricted_tool_output]`），导致模型无法区分“未配置”“需用户授权”“路径禁止”还是“扫描器误报”，只能盲目重试或转去探测无关的 `mail_list_recent`。工具返回必须提供结构化原因码与精确范围/总长/续读偏移，且提示词严禁模型在存在截断或排除文件时宣称“全量完成”。
4. **上下文卫生与交接保真**：
   - `handoffConversation`（`src/runtime/harness.ts:2822-2878`）仅抓取第 1 轮与最后 11 轮的纯文本（每轮截 1,800 字）且**剥离全部工具结果**，无 `summary` 槽位时直接返回 `409 summary_model_unavailable` **[本地源码]**。多轮编辑-测试循环里，长日志和重复全量读文件会迅速撑爆上下文，需要尾部保留 + 溢写路径引用 + 结构化验证摘要（已改文件、最近退出码、未验证项）在压缩/交接时存活。
5. **Watchdog 进度盲区与语义停滞止损**：
   - `src/runtime/watchdog.ts:24-27,102-119` 的进展判定 SQL **只统计** `managed_file_imports`、`sandbox_jobs`、`proposals`、`personal_todos`、`routine_drafts`、`memory_save_draft` **[本地源码]**。若不将原生 `write`/`edit`/`powershell`/`bash` 及 `codemode` 的有效状态变更纳入进展计量，自主修改与复跑循环会在运行几步后被 Watchdog 误判为“零进展”而强行干预或终止。同时，需增加“连续 N 次相同失败且无新反例”的语义止损，避免空烧微美元预算。

### 4.3 个人特色能力边界与重叠评审（7 套机制如何自然收敛）

核查源码发现，AegisPi 当前维护着 **7 套相互重叠的个人状态机制与 5 套彼此独立的披露/授权体系** **[本地源码]**。这正是“个人特色做得越细，日常连续使用越割裂”的根源：

| 机制 | 存储与注入位置 `[本地源码]` | 现行披露/授权规则 | 实际重叠与日常摩擦 | v5 推荐收敛归属 `[独立建议]` |
|---|---|---|---|---|
| **1. 人设 `Persona (SOUL.md)`** | `agent_personas`，每轮注入 `aegis-persona`（`persona.ts`、`aegis-context.ts:132-168`） | Settings **1 个勾选框**（`personaDestAuthorized`），**已支持跨重启、跨对话持久化**，按模型目标绑定。 | **与 L0 记忆直接重叠！** `GUIDE.md` 与 `FEATURES.md:159` 均把“先给结论、示例用 PowerShell”同时放进人设和 L0 记忆。 | **承接全部普通长期工作偏好**；在 UI 重命名为“工作与回复偏好（SOUL.md）”并可在记忆页直达，不再另建偏好记忆空间。 |
| **2. L0/L1/L2 个人记忆** | `memory_notes`（L0 上限 12 条/2200 字注入 `aegis-l0`；L1/L2 经 `memory_recall`） | **3 层摩擦**：域读取授权 + `memory_save` 不可直写 L0 + **逐条逐版本**披露授权（`memory:<id>@v<n>`），改一字即失效。缺 `sensitivity`/`origin` 列。 | 用来存普通偏好体验极差；旧 `default` 域混合了私密与普通条目，无法安全一键放开。 | 回归**离散个人事实与带出处笔记**定位；v5.0 不批量升级旧记录；未来（v5.1+）再补 `sensitivity` 与 `origin` 列。 |
| **3. 项目条目与背景 (`project-context`)** | `project_entries`（目标/进展/决定/限制/待定），注入 `aegis-project-context`（≤6000 字） | **严格进程易失**（`project-disclosure.ts:12` 内存 `WeakMap`），绑定 `runtimeEpoch`/会话/修订版。重启、翻页、改决定全部清零回 `仅关联`。 | **全系统日均中断次数最高**（每日 3–8 次），且极易在用户忘展开 `仅关联` 时以**零上下文静默失败** **[试用记录]**。 | **v5.0/v5.1 最高优增强**：将已确认的 `normal` 分类项目目标/决定/限制持久化至 `aegis-gov.sqlite`（绑定项目+模型目标），原句与私密继续独立校验。 |
| **4. 对话摘要翻页 vs 按项目翻页** | `conversation-handoff.ts`（调 `summary` 槽）vs `ChatProject.tsx`（0-token 新建对话） | 摘要翻页需独立 `summary` 槽披露且丢弃工具结果；项目翻页清零对话且清零项目背景授权。 | 聊天页底部与项目栏并存两个概念极似但行为割裂的“翻页”按钮，心智负担大。 | **合并统一**：已关联项目的对话只给一个“开启新对话继续此项目”入口，自动带入已持久化项目背景并可选附带简短进度交接。 |
| **5. 项目 6 字段手工 Handoff** | `project-handoff.ts`（按需生成供复制到 Codex/Antigravity） | 明确导出目标 + 预览 + 5 分钟 nonce。 | 边界非常清晰，面向外部工具。 | **原样保留**。 |
| **6. Obsidian `raw/`、`wiki/`、`briefings/`** | Vault Markdown + `cognitive_items`、`wiki_proposals`（`vault-writer.ts`） | Standard 档 `normal` 目录自动披露，`private` 逐文件授权，`local-only`/`unknown` 硬阻断；`vault_versions` 单调棘轮防降级。 | `workspace_list_files` 曾混用 `vault:` 与工作区路径；`wiki/topics/` 索引限 2048 条；`raw/` 无全文搜索。 | **保持独立知识库定位**；在受管文件工具路径上严格执行 `ADR-0011` 优先规则（`raw/` 硬只读、正式 `wiki/` 走 Diff 提案）。 |
| **7. 研究与关注（Research / Radar / Watch）** | 只读冻结报告 + 本地 Watch 规则 + 项目影响匹配 | 每任务冻结快照；`ProjectQuote` 一次性检查（2 分钟 nonce）。 | 溯源清晰，风险隔离良好。 | **保持解耦**：不桥接入 Code Mode，绝不继承前台本机命令权限。 |

### 4.4 Web 四视图工作台评估与能力一致性（D7）

**核心判断**：现有的四个一级视图（`对话`、`等你处理`、`工作台`、`记忆与成本`）信息架构合理，**完全能够承载自主 Agent，不需要在 v5.0 重做三栏 IDE 式外壳** **[独立建议]**。真正的瓶颈集中在 `对话（ChatView）` 从“被动问答流”升级为“可执行任务现场”的 5 个具体断点 **[本地源码]**：

1. **修复 `ChatActivity.tsx:88-90,183` 吞报错 Bug（P0）**：现行代码将 `call.output = status === "done" ? output : undefined`，一旦工具失败就抹去输出，只展示一句通用报错。必须保留并渲染失败输出（stderr、退出码、工作目录、耗时、截断徽章），长输出默认折叠、一键展开。
2. **新增行内差异与可点击产物条（P0）**：`edit`/`write` 工具调用应展示紧凑行内 Diff；生成的产物（如 `report.csv`、`src/refund.ts`）直接渲染可点击产物卡片（复用 `WorkspaceFiles` 预览/下载，同时解除 `ChatWorkspaceBridge.tsx:124-126` 仅允许保存 `.md`/`.txt` 的硬编码限制）。
3. **新增原位授权恢复卡片 `InlineDisclosureCard`（P0）**：参照现有 `InlineApprovalCard`/`InlineDecisionCard`，彻底消灭 `ChatWorkspaceBridge.tsx:60-66` 点击未授权文件就 `onClose(); onOpenSettings?.()` 跳转设置页的 6 步断流；保留输入框草稿与已选文件列表，在对话现场展示缺失权限、模型目标与“仅本次 / 信任此工作区普通文件”选项。
4. **D7 顶部能力状态条 + 废弃纯文本引用拼接（P0）**：由服务端单一 `capabilities` 对象渲染顶部精简状态条（当前项目、工作区根目录、信任模式、QuickJS/Docker/本机命令状态、暂停状态）；逐步以结构化引用替代 `ChatView.tsx:375` 硬拼中文字符串 `"请先读取工作区文件 \`path\`\n"`（草稿剥离在 `L1006`）的做法。
5. **砍掉前端冗余与重复卡片（P1）**：
   - 删除 `web/src/views/WorkspaceView.tsx:222-307` 中与 `SettingsPanel.tsx:724-846` 完全重复的 Gmail/GitHub 连接器状态与连通性测试卡片。
   - 在 Standard 档下将 `SettingsPanel.tsx:417-605` 的“工作区与知识库”和“隐私与模型披露”合并为 1 张预设驱动的“工作区信任”卡片（`可信工作区` / `仅查看` / `自定义` + 独立“本机命令执行”开关），将逐文件规则与槽位下拉收进“高级/自定义”。
   - 默认折叠/隐藏未配置的旧 v2 连接器（Gmail SMTP、GitHub Write、Docker 模板沙箱），与模型工具列表严格一致。

---

## 5. 值得保留、删除、合并、替换和延期的具体内容

基于全仓扫描（生产代码 `src/` 202 文件 / 57,853 行 + `web/src/` 77 文件 / 17,301 行 = **75,154 物理行**；验证代码 `tests/` 189 文件 / 59,250 行 + `evals/` 33 文件 / 8,534 行 = **67,784 物理行**，测试生产比 ~0.90:1）**[本地源码]**，按 **保留 / 替换 / 合并 / 修复 / 删除 / 延期** 给出精确到文件与行号的架构演进清单：

| 处置 | 具体文件 / 模块与行号 | 物理行数 (LOC) | 调用方与耦合事实 `[本地源码]` | 替代方案 / 具体动作 | 迁移风险与预期收益 |
|---|---|---|---|---|---|
| **保留（严守冻结）** | `src/runtime/models.ts`、`src/runtime/pi-sdk/stream-pipeline.ts`、`stream-idle.ts`、`src/governance/approvals.ts`、`src/governance/effects.ts`、`src/runtime/pi-sdk/trace-boundary.ts`、`tests/architecture/layer-boundary.ts` | 1,467 / 174 / 14 / 1,141 / 609 / 102 / 159 | `approvals.ts`/`effects.ts` 以 git-diff 冻结于 `d1599008`；`models.ts` 等 3 文件以 `ADR-0020` SHA-256 冻结；`pi-durable.sqlite` 访问干净收敛在仅 2 个文件。 | **保持不动**（若未来扩展 `mayPublish` 至 `workspace_read`，先立 ADR 再定向微调）。 | 零回归风险；保住引擎可替换性、微美元三池硬顶、DNS Pin/SSRF、两次 CAS `UNKNOWN` 与严格档全部历史验收资产。 |
| **保留（核心 L2 护栏）** | `src/capabilities/workspace/path-jail.ts`、`src/capabilities/workspace/reader.ts`（身份校验部分）、`src/capabilities/sandbox/`（全目录）、`src/capabilities/workspace/importer.ts`（Docker 导入恢复部分） | 168 / 289 / 938 / 1,672 | L2 逐段 `lstatSync`+`realpathSync.native`、硬链接/重解析点校验与 Docker 断网模板沙箱核心。 | 保留并作为 `AegisExecutionEnv` 的底层安全基座；`importer.ts` 保留严格档与容器产物崩溃对账职责。 | 避免重写已验证的 Windows/Linux 路径越狱与容器安全防线。 |
| **替换（用 `1.10.0` 原生原语）** | `src/runtime/extensions/stage-three-tools.ts`（工作区读/列）、`src/runtime/extensions/delegated-tools.ts:261-319`（`workspace_write_managed`）、`src/index.ts:1049-1455`（406 行内联 Docker 写入处理器） | 279 / 59 / 406 | `workspace_write_managed` 仅 6 处 `src/`、8 处测试调用，且仅老式连接器模式可用、每次写入起 Docker 容器。 | 面向模型替换为 `pi-durable@1.10.0` 原生 `read`/`write`/`edit` + L2 受控 `find`/`grep`（经 L3 `AegisExecutionEnv`）；旧工具名仅保留历史轨迹回放兼容垫片。 | 风险：需在 Spike 1 验透 `1.10.0` 路径与模糊匹配两处坑及并发手改 CAS。收益：彻底补齐分段读、搜索、精确编辑与 Web/模型写入对等，无需自研 diff 引擎。 |
| **合并（消除三套原子写分叉）** | `src/capabilities/cognitive/vault-writer.ts:40-76` + `src/capabilities/workspace/console-files.ts:31-127` + `src/capabilities/workspace/importer.ts:129-141,1226,1407` | 174 + 184 + 1,672 | **三套独立宿主原子写实现**：前两者用 `wx`+`fsync`+`linkSync`/`renameSync`+CAS，`importer.ts` 另写无 `linkSync` 独占创建的 `writeFileAtomically`。 | 抽离统一的 L2 原语 **`src/capabilities/workspace/atomic-file-commit.ts`**（原子写 + inode/SHA-256 CAS + `_conflicts/`），供 `vault-writer`、`console-files`、原生 `write`/`edit` 复用；`importer.ts` 逐步复用其落盘原语。 | 风险：中（须守住 HTTP 冲突码与 Vault `_conflicts/` 语义）。收益：确保 Web 上传、模型编辑与知识修订共享同一套防覆盖护栏。 |
| **合并（消除 8 处工具名单漂移）** | `aegis-policy.ts`（16 项）、`harness.ts:741-758`（16 项）、`skills/candidates.ts`（13 项）、`watchdog.ts:24-27`（13 项）、`ChatActivity.tsx`（12 项）、`delegated-tools.ts`（7 项）、`stage-three-tools.ts`（7 项）、`shadow-replay.ts`（6 项） | 散落于 8 个文件 | 新增或隐藏一个工具需手工同步改 5–8 处，直接导致未配置工具泄露给模型与 Watchdog 进度盲区。 | 收敛为 L3 单一 **`RuntimeCapabilityResolver`**（D7），动态产出模型工具集、`tool_search` 过滤器、提示词规则、Watchdog 进展工具集与 Web 能力快照。 | 风险：低中（先覆盖 v5 主路径，旧回放名保留映射）。收益：极大降低未来接入/升级上游工具的同步出错率。 |
| **立即修复（现存生产 Bug）** | 1. `src/index.ts:924-929`（`skillScriptRunner`）<br>2. `web/src/components/ChatActivity.tsx:88-90,183`<br>3. `src/runtime/code-mode.ts:18,28-31,91`<br>4. `src/web/auth.ts:6`<br>5. `src/governance/rules.ts:171` | 局部定点修复 | 1. `skillScriptRunner` 调用 `runTaskInDockerSandboxAsync` 未传 `inputSnapshotDir`，在 `docker-sandbox.ts:744-747` **必抛异常**；<br>2. `ChatActivity` 丢弃失败输出；<br>3. `code-mode` 拦截 `api()` 且扫描误报抹除整段输出；<br>4. `aegispi_session` 跨端口互相覆盖；<br>5. 硬编码 `NorthAdb/` 仓库前缀。 | 定点修复上述 5 处明确缺陷（其中 `skillScriptRunner` 与 `workspaceWriteHandler` 建议同步从 `src/index.ts` 1,826 行巨型装配函数中抽离为独立接线模块）。 | 风险：极低。收益：直接消除多处已证实的生产故障与多实例掉线问题。 |
| **合并/削减（前端冗余 UI）** | `web/src/views/WorkspaceView.tsx:222-307`、`web/src/views/SettingsPanel.tsx:417-605`、`web/src/views/ChatView.tsx:1153-1155`、`web/src/components/ChatWorkspaceBridge.tsx:60-66,124-126` | 921 / 847 / 1,250 / 215 | `WorkspaceView` 重复放了 Gmail/GitHub 测试卡；`SettingsPanel` 将工作区与披露拆在两张卡需 3 次保存；`ChatView` 存在双翻页按钮；保存弹窗硬编码仅 `.md`/`.txt`。 | 删 `WorkspaceView` 重复连接器卡；Standard 档合并工作区信任卡；项目对话合一翻页；解除 `.csv`/代码保存后缀限制。 | 风险：低。收益：显著降低设置认知负荷与日常点击路径。 |
| **删除（v5.1 债务清偿，不阻塞 v5.0）** | 1. `src/capabilities/workspace/docker-sandbox.ts` 全部同步函数（`L144-175`, `L252-400`, `L445-645`, `L1114-1128`）<br>2. `tests/suites/regression.ts` 中与 `docs/v2/*dependency-integrity.json` 重复硬编码的 4 组哈希常量 | ~430 行（占 `docker-sandbox.ts` 1,129 行的 38%） | **0 个 `src/` 生产调用方**！`verifyApprovedSandboxImageDigest` 更是 **0 生产 / 0 测试（纯死代码）**；其余同步函数仅被 `tests/sandbox/workspace-import.ts`（22 处）与 2 个测试文件调用。 | 先将 `tests/sandbox/workspace-import.ts` 迁移至 `*Async` 并核验冲突/残留/异常测试等价覆盖（确认 `inspectDockerEnvironment` 在 `scripts/` 无外部调用），随后删除全部同步重复代码；`regression.ts` 改为单源读取 JSON 清单。 | 风险：低（只要不夹在 v5.0 关键路径里并行改）。收益：净删 ~430 行高维护成本重复容器代码，消除锁文件哈希双写维护。 |
| **延期（v5.1 / v5.2+，严禁纳入 v5.0）** | 1. **38 文件 250+ 处 `stage 1/2/3` 历史阶段开关**（`index.ts` 73 处、`harness.ts` 57 处、`aegis-policy.ts` 23 处等，关联 43 个测试文件）<br>2. **`src/runtime/harness.ts`（3,696 行）与 `src/index.ts`（1,826 行）全量重构**<br>3. **`aegis-gov.sqlite`（v25，6 个 schema 文件 2,143 行，105 条建表 DDL / 97 张表，另加 `cognitive-store.ts` 1 张共 98 张表，含 3 张历史过渡表）全库瘦身**<br>4. **Pi `1.11.0` + `pi-env`、D6 首次自动配对、交互终端、三栏工作台、容器内 `pi-env`** | 巨型耦合面（16 个测试硬锁 `user_version`；`.github/workflows/ci.yml` 696 行硬检出 5 个历史 Git SHA：`b1c6a59`、`c8c2668`、`137764e`、`fe8f823`、`1c6623c`） | 任何批量删阶段开关或全库表重建都会大面积触发历史回归与 5-SHA 跨版本迁移 CI 震荡。 | v5.0 严格遵守 `AGENTS.md §2`“新增薄模块进 `src/runtime/pi-sdk/`、不重写 `harness.ts`”，并优先通过 Spike 4 验证能否复用现有 v25 表（如 `constraints_json`）减少或最小化 schema 版本递增；全面债清安排在 v5.1+ 独立专项进行。 | 风险控制极佳：防止 v5.0 演变成失控的半年大重构，同时保持全部 67,784 行历史回归资产完整护航。 |

---

## 6. 发现的问题、风险、遗漏及改进建议（`V5-R01` – `V5-R16`）

以下 16 项按架构/验收、运行时/工具、上游升级、安全信任、个人记忆与 UX、技术债六个维度连续编号，每项严格包含完整七要素。

---

### `V5-R01` 首版范围过载且与 SDK 升级强耦合，缺乏硬性 `v4.2` / `v5.0` 分界

- **问题或建议**：讨论稿将「原生文件工具 + QuickJS + D3 持续目录 + D7 能力统一 + 3 项候选（D5 本机命令 / D4 记忆空间 / D6 自动配对）+ Pi `1.10.0 → 1.11.0` + 新增 `pi-env`」绑定进同一发行评估中，同时允许在主任务二未达标时仍以缩水版讨论 v5.0。建议解耦 SDK 升级与首版功能，并建立 `v4.2` / `v5.0` 硬分界。
- **所依据的事实与源码位置**：`docs/planning/V5-PROPOSAL.md:54-62,477-495`；`package.json:10-16`（已锁定 Pi 六包 `1.10.0`）；`node_modules/@earendil-works/pi-durable/dist/tools/index.d.ts:1-46`（已内置全部编码工具与 `createPowerShellTool`）；`.github/workflows/ci.yml`（696 行、9 Jobs、5 个历史 Git SHA 迁移检查）**[本地源码]**。
- **影响及优先级**：**P0**（直接决定项目是否因多轴高危变更并发而失控延期，或透支大版本契约信号）。
- **具体触发场景**：同步推进 `1.11.0` 升级、`pi-env` 二进制引入、D5 安全 ADR、D6 登录协议与 D3/D4 改表时，任一安全审查卡住都会连带拖死主任务一交付；若去掉 D5 仍强行发布 `v5.0`，用户会发现大版本依然无法修项目测试。
- **推荐解决方案**：① 首版锁定已安装的 Pi `1.10.0`；② 将 D6 首次自动配对与 D4 宽泛记忆空间移出首版；③ 明确里程碑红线：D5 通过新 ADR + Spike 3 则发 **`v5.0`**（双主任务齐备），否则将“文件交付 + QuickJS + D3 + D7 + 项目接续”作为 **`v4.2`** 独立交付。
- **替代方案与取舍**：一次性大跃进升级 `1.11.0` 并打包全部候选——缺点是把 SDK 迁移风险、Windows 弹窗 Bug、安全边界重写与 UX 改造混在一起，故障归因困难且回退成本极高。
- **建议如何验证**：执行前置 3 个隔离 Spike（见第 8.2 节），以书面 Go/No-Go 门槛决定进入 `v5.0` 还是 `v4.2` 分支，并验证不修改 `package-lock.json` 即可在 `1.10.0` 上跑通主任务一。

---

### `V5-R02` A/B/C 验收基线存在 SDK 版本混杂、N=2 过拟合与效率指标缺失

- **问题或建议**：讨论稿 §7 拟议将组 A（原版 Pi `1.10.0`）、组 B（v4.1.0 on `1.10.0`）与组 C（升至 `1.11.0` 的 v5 候选）对照，存在变量混杂；且两项主任务的精确答案（`14505`/`13004`）与反例均已公开写入仓库文档，N=2 极易过拟合；另缺少 Code Mode Token/耗时比与确定性故障注入门禁。
- **所依据的事实与源码位置**：`docs/planning/V5-PROPOSAL.md:21-27,484-505`；`docs/v4/releases/V4.1.0-IMPLEMENTATION.md:333-396` **[本地源码]** **[试用记录]**。
- **影响及优先级**：**P0**（无法准确归因收益来自 AegisPi 还是上游，无法拦截高 Token 退化或并发覆盖回归）。
- **具体触发场景**：模型读入或提示隐含了 `14505` 夹具特征，在已知两题上过关，但遇到未见过的多文件 TS/CSV 任务立刻失手；或 Code Mode 反复调 `searchTools`/`describeNamespace` 导致 Token 暴涨 2 倍却被“完成了任务”掩盖。
- **推荐解决方案**：① 主对照严格保持 A/B/C 同为 `1.10.0`（未来若升 `1.11.x` 另测 `C0 vs C1` 增量）；② 补充 2–3 套**未写入提示与文档的留出合成夹具**（如 JSON/CSV 迁移 + 多文件 TS 真实测试修复）；③ 把 `C/A` 与 `C/B` 的 Token 比率、轮次比率、耗时比率设为显式观测指标；④ 把“并发手改冲突”与“执行中撤权”做成快速确定性单测（`node tests/check.ts v5 --run`，<2 分钟，无 Docker/付费模型），不依赖昂贵实时模型跑测。
- **替代方案与取舍**：仅依赖人工实机走查已知两题——虽然直观，但统计效力不足且无法在日常提交中防回归。
- **建议如何验证**：先用确定性假模型验证独立判定器能正确捕获“漏西区 / 错单位 / 非零退出”，再在相同 `1.10.0` 版本与相同模型配置下跑完 A/B/C 首轮留出夹具。

---

### `V5-R03` 静态全量注册未配置工具与 8 处工具名单漂移，导致模型误调死工具或“说没有工具”

- **问题或建议**：后端无条件向模型注册邮箱、GitHub、沙箱作业等未配置工具，`tool_search` 亦不过滤未配置内置延迟工具，且 8 个文件各自维护硬编码工具名单，造成“模型看见死工具乱调、前端与 Watchdog 状态脱节”的系统性缺陷。
- **所依据的事实与源码位置**：`src/runtime/extensions/aegis-policy.ts:74-90`（16 项）；`src/runtime/harness.ts:741-758,1333-1348`（16 项，`tool_search` 只滤 `customMcp` 不滤 `worker_run_sandbox_job`/`web_search`）；`src/capabilities/skills/candidates.ts`（13 项）；`src/runtime/watchdog.ts:24-27`（13 项）；`web/src/components/ChatActivity.tsx`（12 项）；`delegated-tools.ts`（7 项）；`stage-three-tools.ts`（7 项）；`shadow-replay.ts`（6 项）；`V4.1.0-IMPLEMENTATION.md:373`（含糊草稿误触 `mail_list_recent`）**[本地源码]** **[试用记录]**。
- **影响及优先级**：**P0**（同时损害任务成功率、Token 效率与用户信任）。
- **具体触发场景**：用户未配邮箱，在对话输入“整理一下刚才那份草稿”，模型因 Schema 中可见 `mail_list_recent` 直接发起调用并报错；或用户未配 Docker 沙箱，模型搜索出 `worker_run_sandbox_job` 调用后碰壁。
- **推荐解决方案**：在 L3 构建单一权威 **`RuntimeCapabilityResolver`（D7）**，实时结合部署配置、连接器连通性、工作区授权、执行档位与暂停状态输出唯一能力快照；凡未配置工具**彻底从模型工具 Schema 与 `tool_search` 结果中剔除**（而非仅在 description 里写“未配置请勿用”），同一快照同步驱动 UI 状态条、系统提示规则与 `beforeTool` 复核。
- **替代方案与取舍**：继续保留全量注册仅靠提示词约束——历史提交 `1400db6`/`22256bd` 已证明单改 description 无法阻止小模型误调用。
- **建议如何验证**：编写 L3 集成测试：分别在无邮箱/无 GitHub/无 Docker/有 QuickJS/有本机命令 5 种配置组合下，断言模型可见工具列表、`tool_search` 返回值、`/api/conversations/:id/snapshot` 的 `capabilities` 字段三者 100% 一致。

---

### `V5-R04` `ChatActivity.tsx` 主动丢弃失败工具输出，且对话现场缺失差异预览与产物直达

- **问题或建议**：前端活动组件在工具返回失败时显式清空 `output`，同时完全缺乏 `edit`/`write` 的行内 Diff 与可点击产物卡片，且手动保存弹窗硬编码仅允许 `.md`/`.txt`。
- **所依据的事实与源码位置**：`web/src/components/ChatActivity.tsx:88-90,183`（`call.output = status === "done" ? output : undefined`，失败仅显示 `"工具返回错误。请在轨迹检查器中核对运行状态。"`）；`web/src/components/ChatWorkspaceBridge.tsx:124-126`（仅 `.md`/`.txt`）**[本地源码]**。
- **影响及优先级**：**P0**（直接阻断主任务一产物交付验收与主任务二测试失败复现的可见性）。
- **具体触发场景**：Agent 执行 `npm test` 复现失败返回退出码 1，用户在对话界面只看到一句“工具返回错误”，看不到具体失败用例、退出码、工作目录或输出截断状态；Agent 生成 `report.csv` 后用户无法一键预览或验证。
- **推荐解决方案**：① 修改 `ChatActivity.tsx:88-90`，失败状态同样保留脱敏后的结构化执行回执（`exitCode`、`cwd`、`durationMs`、`truncated`、`spillRef`、`stdout/stderr` 尾部，默认折叠、可一键展开）；② 为 `edit`/`write` 渲染紧凑行内 Diff；③ 渲染可点击产物条复用现有 `WorkspaceFiles` 预览/下载，放开 `.csv`/代码等文本格式保存。
- **替代方案与取舍**：引导用户每次失败都去打开轨迹检查器——严重破坏单视图任务闭环，窄屏体验极差。
- **建议如何验证**：前端组件单测 + 真实浏览器走查：模拟退出码 1 的 PowerShell/QuickJS 失败步骤与 `edit` 成功步骤，验证失败 stderr、退出码、行内 Diff 与 `report.csv` 打开入口在桌面端与窄屏均正常渲染且无未验证绿色误导。

---

### `V5-R05` `ExecutionEnv.writeFile` 无底座摘要 CAS，`NodeExecutionEnv` 无 Path Jail 且会击穿 ADR-0007 图片约束

- **问题或建议**：`pi-durable@1.10.0` 的 `NodeExecutionEnv` 解析 `~`/`file://`/任意绝对路径且采用无原子写/无 CAS 的直写；`ExecutionEnv.writeFile(path, content)` 签名不含预期底座摘要，`withFileMutationQueue` 不防外部编辑器并发修改；`createReadTool` 若不传 `options.images` 会把原始图片直接塞入 `pi-durable.sqlite`。
- **所依据的事实与源码位置**：`node_modules/@earendil-works/pi-durable/dist/env/node.js:32-47,986-1003`；`dist/tools/file-mutation-queue.js:29-51`（注释明言 `"Not a lock against bash or other processes"`）；`dist/tools/edit.js:67-116`；`dist/tools/write.js:23`；`dist/tools/read.js:69-128`；`src/runtime/extensions/tool-images.ts:16`（ADR-0007）**[本地源码]**。
- **影响及优先级**：**P0**（直接导致越权读写、静默覆盖用户在 Obsidian/IDE 的手改，以及破坏 ADR-0007 图片压缩/审查契约）。
- **具体触发场景**：Turn 1 模型读取 `src/refund.ts`（版本 A）；用户在 VS Code 手改为 B 并保存；Turn 2 模型发起 `write`/`edit` 提交 C，若直接接 `NodeExecutionEnv`，B 被静默覆盖且无 `_conflicts/` 副本；或模型 `read` 一张 10MB 截图直接撑爆轨迹库。
- **推荐解决方案**：① 在 L3 编写定制 `AegisExecutionEnv`，所有文件系统方法强制经过 L2 `path-jail.ts` + 统一 `atomic-file-commit.ts`；② 在适配器层维护每会话 `lastReadDigestByPath`（或基于文件 identity 的基线表），在 `writeFile` 提交前比对磁盘当前 SHA-256：一致则原子提交，不一致则保留用户版本 B 并在 `_conflicts/` 写入候选 C 返回冲突诊断；③ 强制对 `raw/` 返回硬只读拒绝、对正式 `wiki/` 路由至 `wiki_proposals` Diff 流程；④ 实例化 `createReadTool` 时强制注入 `createToolImageProcessor`（或按配置禁读图片）。
- **替代方案与取舍**：直接以 `cwd` 包装 `NodeExecutionEnv`——不可接受，会瞬间击穿 Path Jail、冲突保护与 Vault 规则。
- **建议如何验证**：在 Spike 1 与确定性 CI 测试中构造：① `../`、符号链接、Windows Junction、ADS、硬链接越界用例；② `read A → 外部写入 B → edit/write C` 并发冲突用例，断言 B 完整保留且 `_conflicts/` 产出 C；③ `raw/` 写入拒绝与图片经 `tool-images.ts` 处理断言。

---

### `V5-R06` D1+D2 耦合引入隐式文件溢写写路径，且 Code Mode 现存 `api()` 阻塞与正则误杀整段输出

- **问题或建议**：① `pi-durable/dist/codemode/output.js` 在 `api.env` 存在且输出超限或调用 `image()` 时会自动调 `env.createTempDir("pi-codemode-")` 与 `env.writeFile` 落盘，开启 D1 `HarnessOptions.env` 后会意外赋予“只读 Code Mode”写盘能力；② 宿主 `code-mode.ts:18` 拦截了 `api()` 发现函数，`L91` 覆盖了工具签名提示，`L28-31` 对预截断输出跑 `scanMemoryText` 且任何命中即把整段计算结果替换为 `"[restricted_tool_output]"`。
- **所依据的事实与源码位置**：`node_modules/@earendil-works/pi-durable/dist/codemode/codemode.js:385-413` 与 `output.js:90-128`；`src/runtime/code-mode.ts:14,18,28-31,91`；`src/index.ts:945`（默认关闭门控）**[本地源码]**。
- **影响及优先级**：**P0**（阻塞主任务一 QuickJS 自测，同时在 D1+D2 合并后产生未受审计的临时文件泄露面）。
- **具体触发场景**：用户做四文件对账，QuickJS 输出包含含 URL/长字段的汇总结果或超过 256 KiB 触发 `capacity_overflow`，宿主直接把正确计算结果抹成 `"[restricted_tool_output]"`；或者超长输出经 `env.createTempDir` 把敏感原始数据明文溢写到未清理的临时路径。
- **推荐解决方案**：① 在 `src/runtime/code-mode.ts:18` 放行 `api`，保留 Durable 生成的工具签名说明；② 解除 `trustedConfig?.codeModeEnabled` 门控，在 Standard 档默认开启纯计算 + 授权只读文件桥接（保持 32 MiB / 30s / 32 桥接 / 禁嵌套模型 / 禁用 `storeWrites`）；③ 将 `AegisExecutionEnv.createTempDir` 定向至宿主独占的受管临时目录（严禁落在用户工作区，带权限限制、机密脱敏与任务结束清理）；④ 区分“外部不可信网页/邮件输出”与“本地已授权文件计算结果”，修复 `scanMemoryText` 截断顺序并避免因单一命中静默抹空结构化结果（改为标记片段或返回明确截断原因码）。
- **替代方案与取舍**：在 Code Mode 中完全屏蔽 `env` 使其无法溢写——可行且最保守（让 Code Mode 严格保持内存 8 KiB 输出上限），仅在确认需要溢写大日志时再开放受管 scratch `createTempDir`。
- **建议如何验证**：在 Spike 2 中运行四文件对账与 300 KiB 大文本/含 URL 的 CSV 数据测试，验证 `api()` 正常发现、输出不被误抹、溢写文件不进入工作区且任务中止后 `pi-durable.sqlite` 与临时目录按预期清理。

---

### `V5-R07` 本地 `1.10.0` 原生工具存在两处实测缺陷（`path-utils.js` 路径破坏与 `edit-diff.js` 模糊改写）

- **问题或建议**：停留在 `1.10.0` 时，必须主动防御 `pi-durable@1.10.0` 中两处已核实的工具缺陷，否则会在 TypeScript 仓库与中文数据/Markdown 文件上引发静默错误。
- **所依据的事实与源码位置**：`node_modules/@earendil-works/pi-durable/dist/tools/path-utils.js:2-7`（无条件剥离开头 `@` 并将 `U+3000`/`U+00A0` 等 Unicode 空白一律转 ASCII 空格，上游至 `1.11.0` #12758 才修）；`dist/tools/edit-diff.js:25-169,215-263`（精确匹配失败后回退 `NFKC` + 弯引号/全角标点转 ASCII，在触及行内静默改写）**[本地源码]** **[上游实证]**。
- **影响及优先级**：**P1**（中文办公/笔记用户与前端 `@scope`/`@types` 项目的高频踩坑点）。
- **具体触发场景**：① 模型读取或写入 `@types/sales.d.ts` 或 `销售报告　一.csv`（含全角空格）时路径被错改导致找不到文件或写出错误文件名；② 模型编辑含中文全角逗号 `，`、括号 `（）` 或弯引号的 Markdown/CSV 时因轻微缩进差异触发 `fuzzyFindText`，触及行的中文标点被静默变成半角 ASCII 破坏原格式或 CSV 列结构。
- **推荐解决方案**：在 L3 封装 `read`/`write`/`edit` 工具时：① 绕过/校正 `1.10.0` 路径归一化（在 `AegisExecutionEnv` 路径解析入口保留原始参数路径并优先精确匹配，禁止剥离合法工作区内的 `@` 前缀或擅改 `U+3000`）；② 在 `edit` 包装层检查匹配模式：对 `.csv`/`.tsv`/`.json` 或触及行包含非 ASCII 标点而触发 `usedFuzzyMatch` 的编辑，拒绝落盘并返回精确行号片段要求模型精确重试。
- **替代方案与取舍**：为修这两个小问题强行升级整个 Pi SDK 到 `1.11.0`——性价比极低，反而引入 `pi-env` 弹窗 Bug 与全套 ADR-0019/CI 迁移成本。
- **建议如何验证**：在 Spike 1 单元测试中直接覆盖 `@types/foo.ts`、`报告　一.csv`、`含“弯引号”与，全角标点.md` 三类夹具，验证字节级保真与模糊改写拦截。

---

### `V5-R08` Watchdog 进展判定未纳入新原生工具，将把自主编辑-测试循环误杀为“零进展”

- **问题或建议**：当前任务级 Watchdog 仅把历史 v2/v4 写入表视为“有效进展”，完全不认识 `edit`/`write`/`bash`/`powershell`/`codemode`，接入原生工具后会误判自主修复任务陷入空转。
- **所依据的事实与源码位置**：`src/runtime/watchdog.ts:24-27,102-119`（进度 SQL 仅计数 `managed_file_imports`、`sandbox_jobs`、`proposals`、`personal_todos`、`routine_drafts`、`memory_save_draft`）**[本地源码]**。
- **影响及优先级**：**P1**（直接破坏主任务二多轮“复现 → 修改 → 复跑”自主闭环）。
- **具体触发场景**：Agent 连续执行 `read` → `powershell`（复现失败）→ `edit`（修改源码）→ `powershell`（复跑发现新边界）→ `edit`（二修），由于未产生任何旧表记录，Watchdog 判定连续多步零进展，强制注入 steer 甚至中止任务。
- **推荐解决方案**：① 由 D7 能力层统一向 Watchdog 注册新的进展信号：文件成功原子提交（`sha256` 变更）、命令退出码或失败摘要发生变化、QuickJS 产出新核验结果均计为有效进展；② 同步引入**语义停滞止损**：连续 3 次执行相同命令且退出码与错误指纹完全无变化时，强制要求 Agent 输出最小反例并停止消耗微美元预算。
- **替代方案与取舍**：在自主任务中临时关闭 Watchdog——不可接受，违反 `AGENTS.md §4`“Watchdog 熔断常开”红线。
- **建议如何验证**：构造确定性回归测试：① 5 步合法 edit-test-fix 闭环（每步错误指纹不同）全程不被 Watchdog 误杀；② 连续 3 步完全相同的报错循环触发精确止损并返回最小反例。

---

### `V5-R09` 现存生产 Bug：`skillScriptRunner` 必然抛错，`worker_run_sandbox_job` 对主对话必定失败

- **问题或建议**：审计在 `src/index.ts` 与 `src/runtime/background-workers.ts` 发现了两处现存运行时缺陷：技能脚本执行器因漏传必填快照参数必然抛错；沙箱作业工具暴露给主对话却在运行时硬要求必须是后台 Worker 子会话。
- **所依据的事实与源码位置**：`src/index.ts:908-941`（`L924-929` 调用 `runTaskInDockerSandboxAsync` 未传 `inputSnapshotDir` 或 `prepareInputSnapshotDirSync`，必定触发 `src/capabilities/workspace/docker-sandbox.ts:744-747` 抛错）；`src/runtime/extensions/stage-three-tools.ts:218-235` + `src/runtime/background-workers.ts:231-241`（主对话不在 `background_worker_bindings` 中，必定返回 `{ state: "FAILED", reason: "sandbox_worker_required" }`，即 2026-12-22 试用实录报错）**[本地源码]** **[试用记录]**。
- **影响及优先级**：**P1**（生产路径死代码/必败陷阱，直接导致试用中模型自主尝试运行代码失败）。
- **具体触发场景**：用户启用某个带脚本的 Skill 并授权运行，必然触发未捕获参数异常；模型在主对话通过 `tool_search` 找到 `worker_run_sandbox_job` 尝试跑对账脚本，必然失败。
- **推荐解决方案**：① 抽离并修复 `skillScriptRunner`，补齐受控只读 `inputSnapshotDir` 准备与清理测试；② 在 D7 能力解析器中，对非后台 Worker 会话**隐藏** `worker_run_sandbox_job`（或在 `callers` / 角色过滤中限定仅后台 Worker 可见），主对话的计算与执行统一交由 QuickJS（D2）与受授权的单次命令/明确模板入口。
- **替代方案与取舍**：放开 `worker_run_sandbox_job` 给主对话直接运行静态模板——仍只能跑预注册静态 Node 模板且在 Windows Docker Desktop 热启动需 45–52 秒（ADR-0004/0017），无法满足通用交互修复需求。
- **建议如何验证**：补充 `skillScriptRunner` 快照单测验证不再抛 `requires inputSnapshotDir`；在主对话中运行 `tool_search("sandbox")` 断言不再暴露无法调用的 `worker_run_sandbox_job`。

---

### `V5-R10` `@earendil-works/pi-env@1.11.0` 存在未发布修复的 Windows 弹窗 Bug 与 50.78 MiB 供应链风险

- **问题或建议**：讨论稿 §7 推荐“优先评估同步升级 `1.11.0` 并新增 `pi-env`”，但独立核验发现正式版 `pi-env@1.11.0` 在 Windows 无头 Worker 场景存在明显体验回归，且引入了巨大的无运行时哈希校验二进制包。
- **所依据的事实与源码位置**：npm registry 与 GitHub `v1.11.0` 源码实证：`@earendil-works/pi-env@1.11.0` 解压体积 **50.78 MiB**（53,243,802 字节，70 文件，`optionalDependencies: null`，打包全平台 Rust 二进制并在 `daemon/build.rs:36-70` 内嵌微软 NuGet `conpty.dll` + `OpenConsole.exe`）；`packages/env/src/ssh.ts` 中 `localDaemon()` 不校验本地二进制 SHA-256；`packages/env/src/connection.ts` 在 `v1.11.0` 调用 `spawn(..., { stdio: ["pipe","pipe","pipe"] })` **缺失 `windowsHide: true`**，直至 `main` 未发布 `CHANGELOG.md` 才修复（同分支还新增 `ExecutionError.exited`）**[上游实证]**。
- **影响及优先级**：**P0**（若盲目在 v5.0 引入 `pi-env@1.11.0`，Windows 用户每启守护进程都会弹黑窗，同时触发重型依赖审计与 5-SHA CI 迁移）。
- **具体触发场景**：用户在 Windows 通过 `start-local.ps1` 无头运行 AegisPi 宿主并触发本机命令，桌面突然弹出空白控制台窗口；此外全量 `npm ci` 与打包体积暴增 50+ MiB。
- **推荐解决方案**：**v5.0 明确不升级 `1.11.0`、不引入 `pi-env`**，先在已锁定的 `1.10.0` `NodeExecutionEnv` + `createPowerShellTool`/`createBashTool` 上执行 Spike 3 实测 Windows 进程树终止表现；仅当 Spike 3 证实 `taskkill /T` 孤儿进程泄露不可用宿主轻量辅助解决，**且上游已发布含 `windowsHide: true` 的 `v1.11.1+`**、并完成二进制校验与 `pi-durable` SQLite 迁移 diff 审查后，再立 ADR-0019 替代决议升级。
- **替代方案与取舍**：直接从 `main` 分支拉取未发布版本或手工 patch `node_modules`——严重违背 `AGENTS.md §1`“锁定精确正式版、禁止跟随实验版本”约束。
- **建议如何验证**：在 Spike 3 对比记录 `1.10.0` `NodeExecutionEnv` 下 `pwsh` 派生孙进程 `node`、Git Bash 后台 `sleep 60 &` 在超时/中止后的残余进程清单；若决定未来引入 `pi-env@1.11.1+`，须在 Windows 桌面无头启动下验证零弹窗并核验二进制 libc 与签名。

---

### `V5-R11` D5 本机命令与现行安全承诺（DPAPI 空熵、Path Jail、`raw/`、SQLite）存在不可调和的数学冲突

- **问题或建议**：开启 D5 本机账户级命令后，现行 `AGENTS.md §4` 与 `ADR-0008 §二.4` 所宣称的几乎全部“两档永不退让安全保证”对同账户 Shell 进程均瞬间失效，不能用“清空 env + 警告提示 + 13 类扫描”包装成“仍然隔离”。
- **所依据的事实与源码位置**：`src/governance/operator-credentials.ts:16-26`（Windows DPAPI `CurrentUser` 且 `$null` entropy）；`scripts/start-local.ps1:33`（`console-token.dpapi` 同为 `CurrentUser` 空熵）；`operator-credentials.ts:34-92` 与 `scripts/manage-local.sh:25-33`（Linux 同 UID `0600` `master.key` / `*.enc` / `host.sock`）；`path-jail.ts:68-159`；`vault-writer.ts:95-169`；`web/http.ts:66-163`；`db.ts:435-455`；`ADR-0004`、`ADR-0008 §二.4` **[本地源码]**。
- **影响及优先级**：**P0**（决定安全声誉与法律/资产风险认知，一旦隐瞒或含糊表述即构成严重安全误导）。
- **具体触发场景**：用户在一个包含恶意依赖或被提示词注入污染的仓库中勾选了本机命令，模型运行一段简短 PowerShell 调用 `ProtectedData::Unprotect` 直接读出用户的云端模型 API Key、SMTP 密码和 GitHub Token，并绕过 DNS Pin 与三池预算外发，或直接修改 `aegis-gov.sqlite` 篡改预算与授权，或 `rm -rf raw/`。
- **推荐解决方案**：① 在开发 D5 前必须通过新 ADR 正式修订 `ADR-0004` 与 `ADR-0008`，确立诚实的**三层信任模型**（详见第 7 节）；② UI 授权弹窗以直白无歧义语言声明：“**以你的系统账户运行命令（与自己开终端同等权限），受管工具护栏与凭据隔离不再限制该命令**”；③ 硬性围栏：默认关闭、按项目/单次显式开启、严禁进入 Strict 档 / Vault-only / 后台例程 / Watch / 研究 / 未知来源代码、严禁 Docker 失败自动回落宿主；④ 仍保留工程卫生措施（`inheritEnv: false` 最小环境变量白名单、输出回传模型前脱敏、工作区禁止重叠 `--data-dir`），但明确其定位为**防误伤护栏而非防对抗沙箱**。
- **替代方案与取舍**：① 用独立低权限 OS 账户运行命令——能隔离凭据但会破坏 Windows 本机开发工具链、Git 凭据与缓存可用性，应留待远期按需评估；② 彻底放弃本机命令只用 Docker——保住强隔离，但无法达成主任务二“用本机既有环境修项目”，此时应如实发布 `v4.2` 而非 `v5.0`。
- **建议如何验证**：在安全评审与集成测试中核验：① 未显式授权时命令工具完全不可见；② Docker 故意停止时绝不回落本机；③ 后台任务/Strict 档尝试触发本机命令被 L1 硬拒；④ `process.env` 中无任何 `AEGISPI_*` 或宿主已注册密钥泄露给子进程。

---

### `V5-R12` D3 持续目录授权的排除列表过窄、`leak-scanner.ts` 漏检用户机密且缺乏 `workspace_read` 在途撤权

- **问题或建议**：将逐文件 SHA-256 升级为目录级持续授权后，若沿用现有仅屏蔽 `.env*` 的排除逻辑与仅扫宿主槽位标记的 `leak-scanner.ts`，用户工作区中新放入的私钥、云密钥或数据库文件将静默外发给云端模型；同时撤权时 `models.ts` 未覆盖 `workspace_read` 的在途拦截，且轨迹库历史残留边界需明确。
- **所依据的事实与源码位置**：`src/capabilities/workspace/reader.ts:116-120`（仅过滤 `/^\.env|^\.aegispi-upload-/i` + `protectedDataDir`）；`src/governance/leak-scanner.ts:73-183`（仅扫描宿主注册连接器的已知密钥标记，不扫通用 `sk-`/`ghp_`/`AKIA`/`BEGIN PRIVATE KEY`）；`src/runtime/models.ts:1343`（`mayPublish` 仅在 `hasVaultSources` 时挂载在途撤权回调）**[本地源码]**。
- **影响及优先级**：**P0**（D3 持续授权一旦上线，该缺口会直接制造高频静默机密外泄事故）。
- **具体触发场景**：用户授权 `D:\Projects\Sales` 为可信工作区，次日顺手把 `service-account-key.json`、`id_rsa` 或包含 `ghp_xxxx` 的调试脚本放进目录，Agent 搜索目录时直接读入并发送给云端模型；或者用户中途点击撤销工作区授权，已进入上下文的对话继续发起压缩或交接时把历史片段带入新请求。
- **推荐解决方案**：① 将 D3 默认硬排除清单扩充至覆盖：`.env*`、`.ssh/`、`*.pem`、`*.key`、`*.p12`、`*.pfx`、`*.kdbx`、`*.dpapi`、`*.enc`、`id_rsa*`、`id_ed25519*`、`.git/config`、`.git-credentials`、`.npmrc`、`.pypirc`、`.netrc`、`credentials*.json`、`*secret*`、`*.sqlite*` 以及 `--data-dir` 和配置目录；② 在送模前新增**通用高置信度机密模式检测器**（私钥块头、常见云厂商/模型/GitHub Token 前缀），命中即阻断送模并在对话原位提示；③ 持续授权严格绑定 `(principalId, scopeId, canonicalRootPath, rootDevInoBirthtime, provider, modelId, baseUrl)`，换目录实体或换模型即失效；④ 诚实撤权契约：撤权立即阻断当前会话一切新读取、新发送、压缩与交接生成（要求新开干净对话，与 ADR-0024 一致），并清晰提示已发往远端的字节无法撤回。
- **替代方案与取舍**：继续沿用 v4.1 逐文件 SHA-256 授权——安全但每次编辑都断流，用户无法开展日常工作。
- **建议如何验证**：构造自动化安全回归集：在已授权工作区中动态放入 `.ssh/id_ed25519`、`debug.txt`（含合成 `-----BEGIN RSA PRIVATE KEY-----` / `ghp_test...`）、替换同名目录、切换模型端点、以及中途撤权后尝试续发/压缩/交接，全部断言 100% 拦截。

---

### `V5-R13` 本机登录 Cookie 未按端口隔离导致多实例互踢，D6 首次自动配对 ROI 严重倒挂

- **问题或建议**：现行本机登录 Cookie 在同一回环地址下跨端口互相覆盖，造成真实使用摩擦；而讨论稿重点探讨的 D6“首次免手抄口令自动配对”实际解决的只是每 30 天一次的粘贴动作，却带来高昂的本地抢兑/CSRF/URL 凭据泄露审计成本。
- **所依据的事实与源码位置**：`src/web/auth.ts:6-8,90-137,201-219`（Cookie 名固定为 `aegispi_session` 未带端口，TTL 为 30 天）；`src/index.ts:1740-1744`（Windows 调用 `explorer.exe <url>`，URL 会进进程命令行与历史）；`V4.1.0-IMPLEMENTATION.md:392`（实测 30 天会话跨暂停重启无需重输）**[本地源码]** **[试用记录]**。
- **影响及优先级**：**P1**（修复 Cookie 端口冲突收益立竿见影且零风险；砍掉 D6 自动配对可直接释放大量安全评审与开发精力）。
- **具体触发场景**：用户本地同时运行正式实例 `127.0.0.1:4310` 和隔离试用实例 `127.0.0.1:4411`，依 RFC 6265 两者覆盖同一个 `aegispi_session`，切换标签页立刻双双掉线被迫重登。
- **推荐解决方案**：① v5.0 仅用 ~10 行代码将回环 HTTP 的 Cookie 名改为按端口隔离（`aegispi_session_<port>`，移动 HTTPS 仍保持 `__Host-aegispi_session; Secure`）；② 保留现有 `manage-local.ps1 -Action copy-token` 与 30 天持久化 Cookie，优化首次登录页 1 行指引文案（`web/src/App.tsx:606-608`）；③ 将 D6 首次自动配对延期至 v5.2+，且未来若实施，必须采用“不把凭据放入 URL 的两步 IPC 确认配对”，不得违反 `AGENTS.md §4`。
- **替代方案与取舍**：在启动 URL 片段（`#token=`）放一次性票据——在 Windows 下仍会随 `explorer.exe`/浏览器启动参数泄露进 ETW/WMI/Shell MRU，且需破例立 ADR 放宽 `AGENTS.md §4`，不值得为 30 天一次的操作破戒。
- **建议如何验证**：同时启动两个不同端口的本地测试实例（如 `4310` 与 `4411`），同一浏览器分别登录后交错刷新操作，验证两者会话 Cookie 互不覆盖且注销后刷新不会静默重登。

---

### `V5-R14` 个人状态存在 7 套重叠机制且 `memory_notes` 缺敏感度/来源元数据，导致“项目接续”日均高频中断

- **问题或建议**：AegisPi 的个人护城河目前分散在 `Persona (SOUL.md)`、L0/L1/L2 记忆、内存态 `project-context`、双翻页按钮、手工 Handoff、Obsidian Vault 与研究/关注 7 套机制中。`memory_notes` 缺少 `sensitivity` 与 `origin` 列，无法安全放宽旧记忆；而最影响日常连续性的 `project-context` 被锁在进程 `WeakMap` 里，重启或翻页即归零。
- **所依据的事实与源码位置**：`src/governance/persona.ts:48-110` 与 `web/src/views/SettingsPanel.tsx:446-508`（`SOUL.md` 已持久化且单勾选按目标授权）；`src/governance/db.ts:275-290`（`memory_notes` 无 `sensitivity`/`origin` 列）；`src/governance/project-disclosure.ts:12-62`（纯内存 `WeakMap`，ADR-0024 强制重启失效）；`src/runtime/project-context.ts:43-77`；`web/src/views/ChatProject.tsx:96-117`；`V4.1.0-IMPLEMENTATION.md:359`（翻页后仅关联、上下文为零）**[本地源码]** **[试用记录]**。
- **影响及优先级**：**P1**（直接决定 AegisPi 相比普通编码 Agent 的个人长期价值能否在日常落地）。
- **具体触发场景**：开发者在同一项目下每天开 2–5 个新对话或电脑休眠重启后继续工作，每次翻页都静默退回 `仅关联`（0 上下文），忘记点 3 次展开确认就会得到完全遗忘项目决定的回答；同时用户想保存“示例用 PowerShell”，在 Settings 人设和 L0 记忆之间无所适从。
- **推荐解决方案**：① **立项修订 ADR-0024，将“项目接续”持久化**：对项目内 `classifyVaultPrivacy === "normal"` 的已确认目标、决定与限制，允许用户按 `(principalId, scopeId, projectId, provider, modelId, baseUrl)` 开启跨会话/跨重启持续带入（每次发送仍过隐私与扫描器校验，原句/外部摘录/私密继续独立隔离）；② **不新建宽泛记忆空间**，将普通工作偏好明确收敛至已持久化的 `Persona (SOUL.md)` 并优化入口；③ 合并对话页中 `摘要翻页到新对话` 与 `按项目翻页` 两个冲突入口。
- **替代方案与取舍**：为 `memory_notes` 加表列并批量放开旧 `default` 域记忆——风险过高，历史 `default` 域可能混有私密信息；所有旧条目必须默认视为 `private`/`unknown`。
- **建议如何验证**：集成测试验证：开启项目持续背景后，① 新开对话与重启宿主进程均自动带入已确认普通决定；② 切换模型端点或修改项目条目升级为 `private` 时自动停止带入；③ 一键撤权后新对话立即归零且不泄露原句。

---

### `V5-R15` 工作区根目录全局单值与多项目冲突，且前端存在重复连接器卡片与 6 步跨页授权断流

- **问题或建议**：工作区目录目前是全局单一配置，无法与“我的项目”按项目绑定；对话内引用未授权文件强行关闭弹窗跳设置页（6 步断流）；`WorkspaceView` 与 `SettingsPanel` 重复渲染 Gmail/GitHub 测试卡。
- **所依据的事实与源码位置**：`web/src/views/SettingsPanel.tsx:417-605,517,724-846`；`web/src/views/WorkspaceView.tsx:222-307`；`web/src/components/ChatWorkspaceBridge.tsx:60-66`（`onClose(); onOpenSettings?.()`）；`src/web/settings-routes.ts:193-199`（授权绑定 `contentDigest`，编辑即失效）**[本地源码]**。
- **影响及优先级**：**P1**（高频工作流痛点，在多项目日常使用中必然反复撞墙）。
- **具体触发场景**：用户上午在项目 A（`D:\Projects\Sales`）对账，下午切到项目 B（`D:\Projects\AegisPi`）修测试，必须反复进设置改写全局工作区路径并重新确认；引用一份新文件被踢出对话去设置页，回来草稿和选中状态可能已断连。
- **推荐解决方案**：① 支持为每个项目可选绑定独立的 `workspaceRoot` 与独立 D3/D5 信任状态（未绑项目时回退全局工作区），切换项目自动展示当前目录与权限徽章且绝不继承前一项目的本机命令许可；② 在 `ChatView` 与 `WorkspaceReferenceModal` 实现原位 `InlineDisclosureCard`，零跳页、保草稿完成授权；③ 删除 `WorkspaceView.tsx:222-307` 重复连接器卡，合并 Standard 档设置中的工作区与披露卡片。
- **替代方案与取舍**：维持单全局工作区让用户每次手工去设置切换——直接瓦解“多项目切换 + 项目接续”的核心卖点。
- **建议如何验证**：浏览器端到端走查：创建项目 A/B 并绑定不同目录，验证切项目后工作区路径与本机执行开关严格隔离；在窄屏模拟引用未授权文件，验证原位完成授权且草稿和已选列表零丢失。

---

### `V5-R16` 三套原子写、零生产调用同步 Docker、250+ 处阶段开关与 5-SHA CI 耦合抬高持续演进成本

- **问题或建议**：代码库虽保持了高测试覆盖（~0.90:1），但积累了显著结构摩擦：三套独立原子写、~430 行零生产调用的同步 Docker 代码、`harness.ts`（3,696 行）/`index.ts`（1,826 行）巨型文件、38 文件 250+ 处历史 `stage 1/2/3` 开关、以及 16 处锁 `user_version` 的测试与 5 个历史 Git SHA 的重型 CI。
- **所依据的事实与源码位置**：`src/capabilities/workspace/docker-sandbox.ts`（1,129 行，同步函数 0 生产调用，`verifyApprovedSandboxImageDigest` 0 生产 0 测试）；`vault-writer.ts`（174）+ `console-files.ts`（184）+ `importer.ts`（1,672）三套原子写；`src/index.ts`（73 处 stage 开关）+ `harness.ts`（57 处）；`aegis-gov.sqlite` v25（6 个 schema 文件 2,143 行，105 条建表 DDL / 97 张表，另加 `cognitive-store.ts` 1 张共 98 张表）；`.github/workflows/ci.yml`（5 个历史 Git SHA）**[本地源码]**。
- **影响及优先级**：**P2**（不阻断首版架构可行性，但若在 v5.0 盲目全面清偿会引爆工期，若完全不管则会持续拖慢迭代）。
- **具体触发场景**：v5 开发每改动一次表结构或依赖锁，就必须跑完 5 个历史 SHA 的跨版本检出与迁移校验；三套写入代码分叉导致修复冲突逻辑要改三处。
- **推荐解决方案**：采取**“v5.0 仅收敛关键路径 + v5.1 专项还债”**两段式策略：① v5.0 只合并统一 L2 `atomic-file-commit.ts`、收口 D7 工具名单、新增薄模块进 `src/runtime/pi-sdk/`，并增加本地快速门禁 `node tests/check.ts v5 --run`（<2 分钟）提速日常迭代，同时在 Spike 4 优先验证复用 v25 表结构以减少迁移震荡；② v5.1 专门迁移 `tests/sandbox/workspace-import.ts` 并删除同步 Docker 代码（净减 ~430 行）、去重 `regression.ts` 锁哈希常量、分批清理死 `stage 1/2` 分支与渐进拆解 `harness.ts`/`index.ts`。
- **替代方案与取舍**：在 v5.0 一并重写 `harness.ts` 与压缩 98 张历史表——极高回归风险，必然拖垮首版交付。
- **建议如何验证**：v5.0 合并前运行完整 `tests/architecture/layer-boundary.ts`、冻结路径哈希校验与现有通用门禁；v5.1 删除同步 Docker 代码前验证迁移后的异步测试对冲突、残留写者、异常与清理覆盖率 100% 等价。

---

## 7. 独立推荐的整体架构与信任模型

### 7.1 推荐的 v5.0 整体运行时架构（锁定 `1.10.0`，不破四层单向依赖）

在严格恪守 `AGENTS.md §2` 单向导入规则（`src/web/` L4 → `src/runtime/` L3 → `src/capabilities/` L2 → `src/governance/` L1）与双库归属（`pi-durable.sqlite` 仅 L3 访问、`aegis-gov.sqlite` 与 Obsidian Vault 归宿主）的前提下，推荐的 v5.0 精简目标架构如下：

```mermaid
flowchart TB
    subgraph L4["L4 表现层 (src/web & web/src)"]
        ChatUI["ChatView：能力条 + ChatActivity(含错误/Diff/产物) + InlineDisclosureCard"]
        WebAPI["HTTP/SSE 路由 (按端口隔离 Cookie + 单一能力快照接口)"]
    end

    subgraph L3["L3 运行时层 (src/runtime & src/runtime/pi-sdk)"]
        CapResolver["RuntimeCapabilityResolver (D7 单一能力真源)"]
        Prompt["结构化系统提示 + 受控工作区 AGENTS.md 注入"]
        Harness["AegisHostRuntime + Pi Durable 1.10.0 (不重写 harness.ts)"]
        Models["受控模型出口 models.ts (ADR-0020 冻结：DNS Pin + 三池预算)"]
        NativeTools["pi-durable/tools 1.10.0 封装 (read/write/edit/powershell/bash)"]
        CodeMode["pi-codemode 1.10.0 (QuickJS 32MiB/30s + 放行 api)"]
        EnvAdapter["AegisExecutionEnv (路径/模糊匹配兜底 + lastReadDigest CAS + scratch 隔离)"]
        Watchdog["Watchdog (接入新工具进展信号 + 连续同错止损)"]
        PersonalRT["个人业务编排 (项目接续 / SOUL.md / Vault / 研究与关注)"]
        TraceDB[("pi-durable.sqlite (仅执行轨迹)")]
    end

    subgraph L2["L2 能力层 (src/capabilities)"]
        PathJail["path-jail.ts + reader.ts (扩展默认排除清单)"]
        SearchL2["search.ts (受控 find/grep)"]
        AtomicCommit["atomic-file-commit.ts (合并三套原子写 + CAS + _conflicts)"]
        VaultWriter["vault-writer.ts (raw/硬只读 + wiki Diff 提案)"]
        DockerJobs["capabilities/sandbox (断网一次性模板与技能容器)"]
        HostShell["受控单次本机命令执行 (inheritEnv:false + 脱敏，待新 ADR)"]
    end

    subgraph L1["L1 治理层 (src/governance)"]
        Policy["授权、D3 持续目录/目标绑定、通用机密扫描、两次 CAS/UNKNOWN"]
        GovDB[("aegis-gov.sqlite (长期资产与审计)")]
        VaultDisk["Obsidian Vault (raw/ wiki/ briefings/ _conflicts/)"]
    end

    ChatUI --> WebAPI
    WebAPI --> CapResolver
    WebAPI --> Harness
    CapResolver -.-> Prompt
    CapResolver -.-> NativeTools
    CapResolver -.-> Watchdog
    CapResolver -.-> WebAPI
    Harness --> Models
    Harness --> NativeTools
    Harness --> CodeMode
    Harness --> PersonalRT
    Harness --> TraceDB
    CodeMode -->|"仅获准只读桥接"| EnvAdapter
    NativeTools --> EnvAdapter
    EnvAdapter --> PathJail
    EnvAdapter --> SearchL2
    EnvAdapter --> AtomicCommit
    EnvAdapter --> VaultWriter
    EnvAdapter -->|"仅 Layer C 显式开启"| HostShell
    Harness --> DockerJobs
    DockerJobs --> AtomicCommit
    Policy -.-> Models
    Policy -.-> EnvAdapter
    Policy -.-> PersonalRT
    Policy -.-> DockerJobs
    Policy --> GovDB
    VaultWriter --> VaultDisk
    PersonalRT --> GovDB
```

### 7.2 诚实的三层信任模型与执行分流

摒弃“在开启任意本机 Shell 后仍宣称全链路零信任隔离”的自相矛盾叙述，向维护者与用户建立清晰可核验的 **Layer A / Layer B / Layer C** 三层信任模型 **[独立建议]**：

```mermaid
flowchart LR
    Req["用户发起任务"] --> Mode{"当前任务需要哪一层执行能力？"}

    Mode -->|"普通读写、搜索、个人知识/项目"| LayerB
    Mode -->|"纯计算、对账验证、受控批量读"| LayerA_QJS
    Mode -->|"陌生代码、第三方脚本、后台/严格档"| LayerA_Docker
    Mode -->|"用户自有可信项目本机编译/测试"| GateC{"满足全部前置条件？"}

    subgraph LayerA["Layer A：操作系统 / 运行时强制隔离 (硬边界)"]
        LayerA_QJS["QuickJS WASI 沙箱 (无 FS/进程/网络，32MiB/30s，仅获准只读桥接)"]
        LayerA_Docker["一次性断网 Docker 容器 (--network none，无凭据，只读快照 + 受管导入)"]
    end

    subgraph LayerB["Layer B：宿主受管工具约束 (无本机 Shell 时 100% 成立)"]
        ManagedTools["Path Jail + 原子 CAS/_conflicts + 强排除 + 通用机密扫描 + raw/只读 + Wiki Diff + DNS Pin + 三池预算 + 两次 CAS"]
    end

    GateC -->|"Standard 档 + 非 Vault-only + 前台显式单选 + 已签新 ADR"| LayerC
    GateC -->|"任一条件不满足或 Docker 缺失"| Stop["拒绝执行并说明缺口 (严禁自动回落宿主)"]

    subgraph LayerC["Layer C：用户显式账户级委托 (明确放弃 OS 级隔离)"]
        HostCmd["本机单次命令 (OS 账户全权：仅防误伤最小 env 与脱敏，不替代隔离)"]
    end

    LayerA_QJS --> Verify["独立核验 + 复读产物 + 展示退出码/差异/未验证项"]
    LayerA_Docker --> Verify
    LayerB --> Verify
    LayerC --> Verify
```

### 7.3 开启 D5 本机命令后：逐项历史安全边界的真实存废矩阵

下表基于本地源码实证，逐一诚实列出当某一会话启用 **Layer C（D5 本机账户级命令）** 后，AegisPi 每一项历史安全承诺的真实状态 **[本地源码]** **[独立建议]**：

| 历史安全承诺 | 源码位置 | 开启 D5 本机命令后的真实状态 | 精确技术原因 |
|---|---|---|---|
| **Windows DPAPI `CurrentUser` 凭据保护**（API Key、SMTP/IMAP、GitHub、控制台口令） | `src/governance/operator-credentials.ts:16-26`、`scripts/start-local.ps1:33` | **对 Shell 进程彻底失效** | DPAPI `CurrentUser` 且 `$null` 附加熵允许**同一 Windows 用户下的任意进程**直接调用 `ProtectedData::Unprotect` 明文解出全部凭据。 |
| **Linux `0600` AES-256-GCM 主密钥与凭据 / 管理 IPC** | `operator-credentials.ts:34-92`、`scripts/manage-local.sh:25-33`、`local-management.ts:34-74` | **对 Shell 进程彻底失效** | 同一 UID 可直接读取 `$XDG_CONFIG_HOME/aegis-pi/master.key`、`*.enc`、`$run_dir/$instance.token` 并直连 `host.sock`。 |
| **Path Jail（禁 `..`/符号链接/Junction/硬链接/ADS）** | `src/capabilities/workspace/path-jail.ts:68-159`、`reader.ts:40-97` | **仅在 Layer B 受管文件工具存活；对 Shell 彻底失效** | `cwd` 不是内核沙箱，Shell 可自由读写该 OS 账户有权访问的任意目录（`~/.ssh`、`AppData`、Vault、`--data-dir`）。 |
| **`raw/` 硬只读** | `src/capabilities/cognitive/vault-writer.ts:95-110` | **仅在 Layer B 受管工具存活；对 Shell 彻底失效** | 磁盘上的 `raw/` 文件归属当前 OS 用户且具备写权限，Shell 可直接覆写或删除。 |
| **正式 `wiki/` 非破坏性 Diff 审阅** | `vault-writer.ts:103-169` | **仅在 Layer B 受管工具存活；对 Shell 彻底失效** | Shell 可绕过 `wiki_proposals` 与 `_conflicts/` 直接修改 `<Vault>/AegisWiki/wiki/*.md`。 |
| **DNS Pin / 防 SSRF / 模型出口白名单** | `src/capabilities/web/http.ts:66-163`、`credentials.ts:65-190` | **仅在 Layer B 受管网络/模型调用存活；对 Shell 彻底失效** | Shell 可直接运行 `curl`、`Invoke-WebRequest`、`node`、`python` 访问内网 IP、云元数据或任意公网地址外泄数据。 |
| **微美元三池预算硬顶** | `src/governance/budget.ts:1-190`、`src/runtime/models.ts:1146` | **经宿主模型调用存活；可被凭据窃取绕过** | 宿主转发的 LLM 请求仍受硬顶约束；但 Shell 若解出 DPAPI/主密钥或读 `.env` 后直连厂商 API，将完全绕过宿主计量与限额。 |
| **不可逆外部写入两次 CAS 与 `UNKNOWN` 防重发** | `src/governance/effects.ts:47-200`、`approvals.ts` | **仅在宿主连接器存活；Shell 外部副作用无保护** | Shell 可直接 `git push`、`gh`、发 HTTP Webhook；且命令超时/进程树残留产生的未核实外部影响游离于 `effects` 状态机之外。 |
| **`aegis-gov.sqlite` 与 `pi-durable.sqlite` 完整性** | `src/governance/db.ts:435-455`、`ADR-0003 §2` | **对 Shell 进程彻底失效** | 同 OS 账户拥有 `--data-dir` 读写权限，可篡改治理库授权/预算/审计，或同步修改双库绕过仅检测单库回滚的 `paired_manifest`。 |
| **13 类提示词注入扫描** | `src/governance/scanner.ts:1-140` | **从未构成隔离边界（仅启发式卫生提示）** | 正则/Unicode 规则可被改写、编码或文件间接读取轻松绕过；且在开发仓库中极易对 `curl`、`.env`、lockfile 哈希产生高误报。 |

### 7.4 精简诚实的 `standard` / `strict` 边界重设计

建议不再把“Obsidian 便捷自动披露”与“账户级 Shell 执行”混装在同一个模糊的 `standard` 开关里，而是采用清晰的**单冻结高保障档 + 标准档双正交可见轴**设计 **[独立建议]**：

- **`strict` 档（冻结的高保障与 v2 历史回归契约档）**：完整保留 v2 已核验模型合同、逐文件 SHA-256 授权、Docker 写入、全量历史安全回归，**永久禁用 D5 本机命令与 D3 自动工作区继承**，确保高敏资料用户与历史回归基线零退化。
- **`standard` 档（日常个人工作档，在对话页顶部显式展示两根正交轴）**：
  1. **轴一 · 资料与工作区访问**：`无工作区` / `仅本地查看` / `可信工作区（受管读写 + 指定模型目标持续授权 + 强排除与通用机密扫描）`。当路径与 Vault 重叠时，受管路径强制以 `ADR-0011`（`raw/` 只读、正式 `wiki/` Diff、`local-only` 硬阻断）优先。
  2. **轴二 · 执行环境**：`轻量计算（QuickJS 默认开启）` / `断网容器（已有 Docker 模板）` / `本机账户命令（默认关闭；仅单次任务或记住当前项目；明确标注 OS 账户全权；绝不自动继承至后台/其他项目/子任务）`。

---

## 8. 最合理、可控的 v5.0 首批范围

### 8.1 讨论稿首批范围哪里仍然偏大？如何收口？

`V5-PROPOSAL.md §1 & §7` 的“v5.0 基础 + 3 项候选 + 优先升 `1.11.0` 引入 `pi-env`”同时叠加了 **6 条高风险变革轴**（SDK 大升级与 50.78 MiB Rust 二进制、ExecutionEnv 文件体系、QuickJS 桥接改造、D3 目录持续授权与撤权、D5 账户级 Shell 安全重写、D4 记忆空间 + D6 自动配对），必然拉长验收周期并放大排错耦合。

| 分类 | 明确归属项 | 核心理由 |
|---|---|---|
| **必须打包交付的最小内聚单元（v5.0 核心）** | 1. **锁定 `1.10.0` 实现 L3 `AegisExecutionEnv` + `read`/`write`/`edit` + L2 受控 `find`/`grep` + 合并统一 L2 `atomic-file-commit.ts`**（含 `1.10.0` 路径/模糊匹配兜底与 `tool-images.ts`）<br>2. **QuickJS Code Mode 标准档默认开启**（放行 `api()`、修复 `scanMemoryText` 误抹、隔离 `createTempDir` 溢写、仅桥接授权只读文件工具）<br>3. **D3 可信工作区 + 指定模型持续授权**（含强默认排除清单、通用机密扫描、项目可选绑定 `workspaceRoot`、对话原位 `InlineDisclosureCard`）<br>4. **D7 统一能力解析器 + `ChatActivity` 失败输出/Diff/产物改造 + 结构化系统提示与 `AGENTS.md` 加载 + Watchdog 进展适配**（同步顺手修 `skillScriptRunner`、`auth.ts` 端口隔离 Cookie、`rules.ts` 硬编码前缀）<br>5. **条件纳入 · D5 显式单次本机命令**（基于 `1.10.0` `createPowerShellTool`/`createBashTool` + `inheritEnv: false`，**以新安全 ADR + Spike 3 通过为硬门槛**）<br>6. **建议纳入的唯一便利性扩展 · 窄范围「项目接续」**（持久化已确认 `normal` 项目目标/决定/限制，合并双翻页；普通偏好文案引导复用 `SOUL.md`） | 项 1–4 构成主任务一（四文件对账）独立交付与零跳页体验的不可分割最小集；叠加项 5 构成主任务二（可信项目修复）闭环并撑起 `v5.0` 大版本契约；项 6 成本最低、日均减负最大，直击 AegisPi 个人护城河。若项 5 被阻断，则项 1–4 + 项 6 直接作为 **`v4.2`** 干净交付。 |
| **彻底移出首批（严禁进入 v5.0）** | 1. **Pi SDK 升 `1.11.0` 与引入 `@earendil-works/pi-env`**（留待 `1.11.1+` 且以 Spike 3 证据驱动）<br>2. **D6 本机首次自动配对**（30 天 Cookie + 端口隔离已足够）<br>3. **D4 宽泛跨项目记忆空间重构与历史 `memory_notes` 改表升级**<br>4. **非阻塞债务清理**（删除同步 Docker 代码、清理 38 文件 250+ 处阶段开关、重写 `harness.ts`/`index.ts`、瘦身 98 张表）<br>5. **重型工作台与远期能力**（交互式终端、三栏工作台、容器内 `pi-env`、专用 Office/PDF 工具、自动记忆提炼、Code Mode 写入） | 每一项要么对双主任务贡献为零，要么带来极高的安全审计/CI 迁移/回归爆破半径。 |

### 8.2 前置最小可行性实验（3+1 Spike + 同版本 A/B/C 基线对照）

在修改任何生产代码、表结构或依赖锁文件之前，建议在隔离实验分支按顺序执行 **4 项限时 1–2 天的小型 Spike + 1 组基线对照** **[独立建议]**：

1. **Spike 1（`1.10.0` 原生文件工具 + `AegisExecutionEnv` 合同验证）**：
   - 在 Windows 与 Linux（Node `22.23.5`）上接入 `createReadTool`/`createEditTool`/`createWriteTool`。
   - 必验 4 项：① `@types/foo.ts` 与 `报告　一.csv`（`U+3000`）验证 `1.10.0` `path-utils.js` 兜底有效；② 中文 Markdown/CSV 触发 `edit-diff.js` 模糊匹配时的保真/拦截策略；③ 外部并发修改触发 `_conflicts/` 不覆盖手改；④ 图片读取受 `createToolImageProcessor` 约束。
2. **Spike 2（`1.10.0` Code Mode `api()` + 主任务一验证）**：
   - 放行 `api`、保持 `32 MiB`/`30s`/`models: false`/禁 `storeWrites`，仅桥接只读文件工具。
   - 必验 3 项：① 整数分对账与地区交叉断言闭环；② 普通 CSV/含 URL 数据不触发 `scanMemoryText` 整段抹空；③ 撤权后检查 `pi-durable.sqlite` 轨迹残留与 `env.createTempDir` 溢写路径隔离。
3. **Spike 3（Windows 本机命令进程树实验：`1.10.0` `NodeExecutionEnv` 承压测试）**：
   - 使用 `createPowerShellTool` 与 `createBashTool`（`inheritEnv: false` + 最小白名单 env）。
   - 必验 3 项：① `pwsh` 派生孙进程 `node` 服务器、Git Bash `sleep 60 &` 在超时/中止后的孤儿进程泄漏实测；② 输出溢写文件落位与机密脱敏；③ Watchdog 进展识别。
   - **裁决门槛**：只有当 `NodeExecutionEnv` 的 `taskkill /T` 出现无法通过轻量宿主辅助解决的严重 Windows 孤儿泄漏时，才立项等待 `pi-env@1.11.1+`。
4. **Spike 4（持久化授权 Schema 最小侵入评估）**：
   - 验证 D3 工作区持续授权与窄范围项目接续能否通过现有 `aegis-gov.sqlite` v25 的 `constraints_json` / 既有表结构无痛承载，对比升级 v26 对 16 个 `user_version` 锁死测试及配对备份恢复的冲击面。
5. **同版本 `1.10.0` A/B/C 基线对照（去混杂验证）**：
   - 在取得模型测试授权后，用同一模型、同一端点与相同留出合成夹具，先跑通 **组 A（原版 `pi-coding-agent@1.10.0`）vs 组 B（AegisPi `v4.1.0`）**，量化模型推理上限与宿主工具缺口的各自占比，再与 **组 C（v5 候选 on `1.10.0`）** 对照 `C/A`、`C/B` 的完成率、中断次数、Token 比率与耗时比率。

### 8.3 对讨论稿 §9 三项核心分歧的鲜明独立立场

#### 分歧 1：本机账户级命令 vs 强隔离——哪些可显式接受风险？哪些不可退让？
- **鲜明立场**：**允许在 Standard 档仅针对“用户自有本地可信项目”显式、单选开启前台 OS 账户级命令，但必须先以正式 ADR 诚实接受同账户剩余风险；绝不伪装成强隔离。**
- **必须留在 Docker 强隔离中的场景**：陌生/下载代码、邮件与网页附件代码、第三方 Skill 脚本、所有后台例程/Watch/研究任务，以及整个 `strict` 档会话。
- **永不退让的底线**：① `strict` 档历史安全合同 100% 不动；② Layer B 受管工具护栏（Path Jail、`raw/` 只读、Wiki Diff、DNS Pin、微美元三池硬顶、两次 CAS `UNKNOWN`）在非 Shell 路径 100% 不动；③ 严禁因 Docker 缺失或失败自动回落本机 Shell；④ 命令子进程强制 `inheritEnv: false` 最小环境变量与回传模型前脱敏；⑤ 严禁用命令黑名单或 13 类正则扫描代替隔离声明。

#### 分歧 2：SDK 升级代价高时现有 `1.10.0` 能撑多少？缺 Windows 本机命令时是否发较小版本？
- **鲜明立场**：
  1. **本地已安装的 `1.10.0` 足以承担 90%+ 的文件、计算乃至首版单次命令探索工作**（无需在 v5.0 为 `1.11.0` 和 `pi-env` 支付任何升级税与弹窗回归风险）。
  2. **若 Windows 本机命令因 ADR 或进程管理被阻断，应当先发一个更小、完整的版本，且该版本必须命名为 `v4.2` 而非 `v5.0`**。它能独立交付主任务一并解决 v4.1 试用暴露的 6 大痛点中的 4 项，同时把 `v5.0` 的大版本契约完整留给真正落地安全裁决后的本机项目执行能力。

#### 分歧 3：普通偏好持续生效 vs 项目接续 vs 首次自动配对——只能保一项时选谁？（附中断数学论证）
- **鲜明立场**：**压倒性选择「项目接续（Project Continuity）」**；普通偏好用已有 `SOUL.md` 零新建解决；**首次自动配对坚决移出首版**。
- **基于源码状态机与 2026-12-22 试用日志的中断次数论证**：

| 候选方案 | 源码状态机与试用证据 `[本地源码]` `[试用记录]` | 日常真实中断频率 | 安全与工程成本 | 排序与结论 |
|---|---|---|---|---|
| **B. 项目接续（持久化普通项目背景）** | `src/runtime/project-context.ts:57-77`、`project-disclosure.ts:12`（内存 `WeakMap`）、`ChatProject.tsx:96-117`。**每次宿主重启** → 1 次中断（被迫重开对话+重审）；**每次新对话/按项目翻页** → 3 次点击（落入 `仅关联` 0 上下文 → 展开 `<details>` → 点 `核对模型与背景` → 点 `带此背景继续`）；**每次更新项目决定** → 旧会话失效被迫重开+3 次点击。试用实录明确记录：`“带 PQ-82 的对话翻页后仅关联、上下文为零”`（`V4.1.0-IMPLEMENTATION.md:359`），极易静默失忆。 | **每天 3–8 次高频中断**（按单项目每日 2–5 个新对话 + 1 次休眠/重启 + 偶发更新决定计），且伴随高概率静默漏带上下文 | **低风险可控**：复用现有 `classifyVaultPrivacy === "normal"` 与扫描器，排除原句/外部摘录/私密，仅持久化至 `aegis-gov.sqlite` 按 `(项目, 模型目标)` 绑定 | **第 1 名（强烈推荐保留）**：直接解锁 AegisPi 最核心的个人差异化价值（“下周接着上次做”） |
| **A. 跨项目普通偏好记忆空间** | `src/governance/persona.ts:48-110` 与 `SettingsPanel.tsx:446-508` 证明 `Persona (SOUL.md)` **已支持跨重启持久化与单勾选按目标授权**；项目级编码规范（如 `Node 22.23.5`）在原生 `read` 上线后也将直接从 `AGENTS.md` 读取。`memory_notes` 自身缺 `sensitivity`/`origin` 列。 | **每天 0 次**（写入 `SOUL.md` 后仅换模型时重确认 1 次） | **中高风险**：若在无分类元数据的 `memory_notes` 上新建空间，存在误把旧私密笔记放宽或跨项目串扰风险 | **第 2 名（无需新建）**：靠优化 `SOUL.md` 文案与入口即可零成本满足 80% 需求 |
| **C. D6 首次自动配对** | `src/web/auth.ts:8` 已有 **30 天持久化 Session Cookie**；试用实录明确证实：`“登录沿用最长 30 天会话，本次跨暂停重启后新标签无需再次输入”`（`V4.1.0-IMPLEMENTATION.md:392`）。真正痛点其实是 `auth.ts:6` 未按端口隔离 Cookie。 | **每 30 天 ~1 次**（首次配置后日均 **0 次**） | **极高审计成本**：URL 传票据违背 `AGENTS.md §4` 且在 Windows 漏进命令行/MRU；真双向 IPC 配对须防本机抢兑且操作并不比 `copy-token` 快多少 | **第 3 名（坚决移出首版）**：只花 10 行代码修端口隔离 Cookie，自动配对延至 v5.2+ |

---

## 9. 后续版本（v5.1 / v5.2+）值得保留的方向及触发重启条件

为防止路线图再次膨胀，后续方向严格绑定**可观测的触发条件（Trigger）**，未达触发条件不提前搭基础设施 **[独立建议]**：

| 目标版本 | 保留方向 | 触发启动的客观条件（满足才重启） |
|---|---|---|
| **v5.1（稳定、连续性与专项还债）** | 1. **技术债清偿专项**：迁移 `tests/sandbox/workspace-import.ts` 并删除 `docker-sandbox.ts` ~430 行零生产调用同步代码；去重 `regression.ts` 锁哈希；分批清理死 `stage 1/2` 开关；渐进拆解 `harness.ts`/`index.ts`。<br>2. **窄范围 `memory_notes` 元数据演进**：补齐 `sensitivity` 与 `origin` 列（旧数据默认 `private`/`unknown`），为有出处的长期个人事实建立受控检索。<br>3. **可选评估 Pi `1.11.1+` 与 `pi-env` 升级**：引入 `windowsHide: true`、`ExecutionError.exited`、Code Mode 挂起释放线程（#12026）与 Windows Job Object。 | ① v5.0/v4.2 稳定运行并完成首轮多日个人自用（H05）；② 若评估 `pi-env`，须满足上游已发 `1.11.1+`、Spike 3 证实 Windows 孤儿进程泄露为真实痛点、且完成 `pi-durable` SQLite 迁移 diff 与二进制校验审查。 |
| **v5.2+（工作台与长任务扩展）** | 1. **按需展开右栏详情（文件/差异/产物）**：仍守 Elanor 与四视图，默认对话为主。<br>2. **交互式终端与常驻开发服务治理**：借鉴 Roam `terminals/tools.ts` 的 `taskId` 幂等键，并明确进程归属、存活显示与独立停止入口。<br>3. **任务级容器工作副本 / 容器内 `pi-env`**。<br>4. **D6 无 URL 凭据的本机配对**。<br>5. **真实 Office（Excel/Word/PDF）与媒体工作流**。<br>6. **多步骤计划与受限子 Agent 并行**。 | 分别要求：① 用户高频在外部编辑器与对话间切屏查看多文件 Diff；② “启动开发服务器边调边看”成为周度刚需；③ 多步陌生代码隔离任务成为周度刚需且先经轻量 `docker exec` 基准证实瓶颈；④ 30 天 Cookie + 端口修复后仍有真实登录痛点；⑤ 已有附件+本机脚本无法可靠处理高频 Office 格式；⑥ 单 Agent 稳定闭环后确有可拆分并行的耗时瓶颈。 |

---

## 10. 正式实施前需要验证的关键假设与维护者裁决清单

> **正式声明**：本评审报告仅提供事实核验与独立建议，**不自动修改现行 `AGENTS.md`、任何已生效 ADR、依赖锁文件、冻结文件或安全策略**。以下所有关键假设均须先通过实验验证，所有涉及边界/依赖/冻结路径的条目均须由维护者正式签署新 ADR 或替代 ADR 后方可实施。

### 10.1 实施前必须验证的 6 项关键假设

| 编号 | 待验证核心假设 | 验证方法 | 通过门槛（Go） | 否决/回退动作（No-Go） |
|---|---|---|---|---|
| **H1** | 四文件对账在 `deepseek-flash` 等目标模型上的失败，主要源于缺少原生读/写/QuickJS 与结构化自查，而非单纯模型推理天花板。 | 运行同版本 `1.10.0` **A/B 预对照**（原版 `pi-coding-agent@1.10.0` vs AegisPi `v4.1.0`）+ 留出合成夹具。 | 原版 Pi 在同模型/同思考档下显著高于 v4.1.0，或加装 QuickJS 交叉断言后独立通过率达标。 | 若同模型在原版 Pi 下同样反复算错且无视断言，需同步调整默认推荐模型档位/思考档与强制独立校验流程，而非归罪于工具层。 |
| **H2** | `pi-durable@1.10.0` 原生 `read`/`edit`/`write` 经 L3 `AegisExecutionEnv` 包装后，能 100% 守住 Path Jail、并发 `_conflicts/`、ADR-0007 图片约束并彻底规避 `1.10.0` 路径与模糊改写两处坑。 | 执行 **Spike 1**（Windows + Linux，Node `22.23.5`），覆盖 `@types`、`U+3000`、中文标点/CSV、并发外部写入与符号链接/Junction/ADS 越界。 | 所有越界与并发覆盖测试 100% 通过，中文/CSV 零静默改写。 | 若 `edit-diff.js` 模糊逻辑不可控，则在 L3 强制仅用精确替换或定制严格 `edit` 包装，拒绝模糊回退。 |
| **H3** | QuickJS Code Mode（32 MiB / 30s）放行 `api()` 并仅桥接授权只读文件后，可无 Docker、无本机命令稳定跑通主任务一，且无 `createTempDir` 溢写越界与撤权后信息回流。 | 执行 **Spike 2**，实测四文件对账 + 300 KiB 边界数据 + 撤权后核查 `pi-durable.sqlite` 与临时目录。 | 端到端独立产出正确 CSV 且校验通过、无误抹输出、`C/A` Token 比在合理范围（建议 ≤1.5×）、无工作区溢写残留。 | 若只读桥接导致 Token 暴涨或轨迹残留无法满足撤权预期，将 Code Mode 退回“纯计算沙箱”，文件读写走直接工具。 |
| **H4** | `1.10.0` `NodeExecutionEnv` + `createPowerShellTool`/`createBashTool`（`inheritEnv: false`）在 Windows 与 Linux 的超时/中止进程回收足以支撑首版单次项目测试修复。 | 执行 **Spike 3**，压测 `pwsh` 派生孙进程 `node` 与 Git Bash 后台子进程的超时/中止清理与脱敏。 | Windows/Linux 正常测试命令稳定退出，超时/中止后无不可控孤儿泄漏（或可用轻量宿主辅助彻底清理）。 | 若存在无法清理的严重孤儿泄漏，**暂停 D5**，将无 D5 成果作为 **`v4.2`** 交付，待上游 `pi-env@1.11.1+` 发布且验收通过后再以 **`v5.0`** 开放 D5。 |
| **H5** | 扩展默认排除清单 + 通用高置信度机密扫描器能在不影响正常开发项目可读性的前提下，可靠拦住新放入工作区的私钥与常见云/API Token。 | 构造包含真实合成密钥样本与正常源码/lockfile 的混合目录回归测试。 | 合成私钥/常见 Token 拦截率 100%，正常 TS/Python/CSV/Markdown 仓库误报率极低且提供清晰可解释原因码。 | 收紧扫描器规则至高置信度前缀/私钥头，避免像旧 13 类正则那样误杀正常开发文件。 |
| **H6** | D3 持续目录授权与窄范围项目接续能否尽量复用现有 `aegis-gov.sqlite` v25 结构，避免引发 16 个锁死测试与 5-SHA CI 大面积震荡。 | 执行 **Spike 4**，对比复用现有 `constraints_json` vs 新增 v26 表的代码与配对备份影响面。 | 确认最小迁移面且配对备份/拒绝旧版降级演练 100% 通过。 | 若必须升 v26，单独编制数据库迁移与跨版本回滚检查清单，严禁与 SDK 升级混在同一次变更中。 |

### 10.2 需要维护者正式裁决 / 修订 / 替代的 ADR 与规则清单

| 现行决策 / 规则 | 涉及的 v5 项 | 具体冲突或调整点 | 建议维护者裁决动作 |
|---|---|---|---|
| **`ADR-0004`**（`0004-stage3-workspace-and-boundaries.md`） | **D5** | 原文 Path Jail 的 TCB 前提显式假设“同系统用户本地进程是善意的”，D5 直接在同一 OS 用户下运行模型触发的命令，打破该前提。 | **新建《v5 执行与三层信任边界 ADR》**，明确区分 Layer A / B / C，正式接受开启 D5 时的同账户剩余风险并限定适用边界。 |
| **`ADR-0008`**（`0008-v3-runtime-boundary-and-cross-platform-governance.md`）及 **`AGENTS.md §1 / §4`** | **D1, D3, D5** | `ADR-0008 §二.4` 与 `AGENTS.md §4` 承诺两档“永不退让 7×24 常开 Path Jail、`raw/` 只读、防 SSRF、凭据零接触”。此外 `tests/architecture/layer-boundary.ts` 尚未放行 `@earendil-works/pi-durable/env`（仅放行 `/tools`）。 | ① 修订声明上述强保证适用于 **Layer B 受管路径与 Strict 档**，在 **Layer C 本机 Shell 会话中被 OS 账户权限覆盖**；② 批准向 `RUNTIME_PI_IMPORTS` 增量加入 `@earendil-works/pi-durable/env`（及按需 `/env/node`）。 |
| **`ADR-0006`**（`0006-read-only-code-mode.md`） | **D2** | 原决议将 Code Mode 绑定在 `codeModeEnabled` 门控并限定桥接集合与输出规则。 | 修订以允许 Standard 档默认开启轻量计算与授权内只读文件读取/查找桥接，并明确 `api()` 放行与 `createTempDir` 溢写隔离约束。 |
| **`ADR-0011`**（`0011-v4-vault-disclosure.md`） | **D3, D5** | 需明确 D3 可信工作区与 Vault 路径重叠时的优先级。 | **显式重申 `ADR-0011` 有效**，补充条款：受管路径重叠时 Vault 规则（`raw/` 硬只读、正式 `wiki/` Diff、`local-only` 硬阻断）严格优先；Vault-only 模式禁开 D5；若目录外开启 D5 须诚实提示无法从 OS 层面隔离磁盘上的 Vault 文件。 |
| **`ADR-0024`**（`0024-project-context-and-usage.md`） | **项目接续（窄 D4）** | “批次 5 复审”强制项目背景确认仅驻留内存 `WeakMap`，随重启/注销失效。 | 局部替代：允许用户对 `normal` 分类的已确认项目目标、决定与限制开启跨会话/跨重启持久化授权（绑定项目与模型目标，逐次校验隐私与扫描）；**完整保留 `ADR-0025`**（原句一次性核对）与私密/外部摘录隔离。 |
| **`ADR-0019`**（`0019-pi-sdk-upgrade.md`） | **SDK 升级（已建议延期）** | 锁定 Pi 六包 `1.10.0` 及 `tests/suites/regression.ts` 锁文件哈希。 | **v5.0 保持有效不改动**；仅当未来 `v1.11.1+` 发布且 Spike 3 证实必须引入 `pi-env` 时，再另立新 ADR 替代并刷新完整性清单。 |
| **`ADR-0020`**（`0020-model-egress.md`） | **D3（可选）** | 冻结 `src/runtime/models.ts`、`stream-pipeline.ts`、`stream-idle.ts` 的 SHA-256。 | **v5.0 尽量不触碰**；仅当确认必须在 `models.ts:1343` 将 `mayPublish` 流式中途撤权扩展至 `workspace_read` 时，才立修订 ADR 定向解锁并重签 `docs/adr/0020-integrity.json`。 |
| **`ADR-0012` – `ADR-0015`** | **长期治理瘦身（可选，v5.1）** | 为 Camo、shields.io、`badgen.net`、`uv` 安装行、空 `<module>` 标签逐条维护冻结哈希特例。 | v5.0 不强行触碰；建议在 v5.1 合并为单一原则性的“不可信文档结构化隔离策略”，终止为每个网站补丁重签哈希的 WAF 化循环。 |
| **`AGENTS.md §4`（凭据严禁入 URL）** | **D6（已建议延期）** | 若 D6 采用带票据的启动 URL 将直接违反本条。 | **继续严守该红线**；v5.0 仅做端口隔离 Cookie 修复，不放宽 URL 凭据禁令。 |

---

## 11. 参考资料、源码证据与未验证事项

### 11.1 本地源码与文档证据清单（`D:\AegisPi\aegis-pi`，分支 `codex/v5.0.0` @ `2132f45`）

- **规划、基线与试用记录**：
  - `docs/planning/V5-PROPOSAL.md`（第三版全文，568 行）
  - `docs/v4/releases/V4.1.0-IMPLEMENTATION.md:315-396`（2026-12-22 Windows 隔离实例试用实录与统计）
  - `docs/v4/CHANGELOG.md`、`docs/v4/GUIDE.md`、`docs/v4/FEATURES.md:159`、`AGENTS.md`
  - `docs/adr/0003`、`0004`、`0006`、`0007`、`0008`、`0011`、`0012–0015`、`0017`、`0019`、`0020`、`0024`、`0025`
- **运行时与工具装配（L3）**：
  - `src/index.ts`（1,826 行；`L908-941` `skillScriptRunner` 必抛错 Bug；`L945` Code Mode 门控；`L1049-1455` 内联 Docker 写入处理器；`L1740-1744` `explorer.exe` 启动）
  - `src/runtime/harness.ts`（3,696 行；`L741-758` 静态默认工具集；`L1235` Code Mode 筛选；`L1333-1348` `tool_search` 过滤漏洞；`L1656-1678` `Harness.open` 未传 `env`；`L2822-2878` 交接摘要；`L3295` 唯一 `conv.abort()` 调用）
  - `src/runtime/extensions/aegis-policy.ts:74-123`、`stage-three-tools.ts:43-255`、`delegated-tools.ts:52-123,261-319`、`aegis-context.ts:132-196`、`tool-images.ts:16`
  - `src/runtime/code-mode.ts:12-91`、`watchdog.ts:24-27,102-119`、`background-workers.ts:231-241`、`project-context.ts:43-77`、`models.ts:1040-1343`（冻结）、`pi-sdk/trace-boundary.ts`、`local-management.ts:34-74`
- **能力层与存储（L2 / L1）**：
  - `src/capabilities/workspace/docker-sandbox.ts`（1,129 行；同步函数 `L144-175`, `L252-400`, `L445-645`, `L1114-1128` 零生产调用；`L744-747` 快照必填校验）
  - `src/capabilities/workspace/importer.ts`（1,672 行）、`console-files.ts`（184 行）、`path-jail.ts`（168 行）、`reader.ts:7-10,40-97,116-120,200-241`
  - `src/capabilities/cognitive/vault-writer.ts:40-169`、`src/capabilities/web/http.ts:66-163`、`web/reader.ts:95-102`、`src/capabilities/sandbox/index.ts` & `execution.ts`
  - `src/governance/operator-credentials.ts:16-92`、`db.ts`（1,644 行，v25 schema，含 5 个 `*-schema.ts` 共 2,143 行 / 105 条建表 DDL / 97 张表，另加 `cognitive-store.ts` 1 张共 98 张表）、`project-disclosure.ts:12-62`、`persona.ts:48-110`、`scanner.ts:1-140`、`leak-scanner.ts:73-183`、`budget.ts:1-190`、`effects.ts` & `approvals.ts`（冻结）、`rules.ts:171`
- **Web、认证、脚本与门禁（L4 / CI）**：
  - `src/web/auth.ts:6-8,54-71,90-137,201-219`、`src/web/server.ts:242-463,505-558`、`settings-routes.ts:91-97,179-250`、`conversation-writes-routes.ts:246-248`
  - `web/src/components/ChatActivity.tsx:88-90,183`、`ChatWorkspaceBridge.tsx:60-66,124-126`、`web/src/views/ChatView.tsx:375,1006,1153-1155`、`ChatProject.tsx:96-117`、`SettingsPanel.tsx:417-605,724-846`、`WorkspaceView.tsx:222-307`、`App.tsx:606-608`
  - `scripts/start-local.ps1:24-44`、`scripts/manage-local.ps1:89-91,137-166,243-253`、`scripts/manage-local.sh:25-33`
  - `tests/architecture/layer-boundary.ts`、`tests/suites/regression.ts:21-68`、`tests/sandbox/workspace-import.ts`、`.github/workflows/ci.yml`（696 行，5 个历史 Git SHA）
- **本地已安装上游产物（`node_modules/@earendil-works/*@1.10.0`）**：
  - `package.json:10-16`
  - `pi-durable/package.json:8-90`、`dist/tools/{index,bash,read,edit,write,path-utils,edit-diff,file-mutation-queue}.*`、`dist/env/{index.d.ts,node.js}`、`dist/harness/types.d.ts:132,388-399,766,929`、`dist/codemode/{codemode,output}.js`
  - `pi-codemode/dist/{discovery,runtime/host}.js`、`pi-codemode/dist/types.d.ts:126-132`

### 11.2 上游官方仓库与发布实证资料

- **GitHub `earendil-works/pi` 固定版本核验**：
  - `v1.10.0`：`packages/durable/src/{tools,env}`、`packages/coding-agent/src/core/{sdk,system-prompt,trust-manager}.ts`、`packages/env`
  - `v1.11.0`（标签提交 `968e93846beaa5c881d32ed95dd8b7be072e323f`，2026-12-21 发布）：
    - `packages/durable/CHANGELOG.md`（`abort()` 返回值变更、#12758 路径修复、#12026 Code Mode 挂起、`subject`/`recordUsage`/`onRunEnd`）
    - `packages/codemode/CHANGELOG.md`（仅 1 处描述文案变更）
    - `packages/env/`（`package.json`、`CHANGELOG.md`、`docs/semantics.md`、`docs/protocol.md`、`src/{connection,daemon-commands,list-files,remote-env,ssh}.ts`、`daemon/build.rs:36-70`、`daemon/src/exec.rs`）
    - `apps/roam/`（`package.json` 要求 Node `>=26.15.1`、`README.md`、`docs/harness.md`、`docs/plugins.md`、`plugins/environments/local-mode.ts`、`plugins/tools/worker.ts`、`plugins/terminals/tools.ts`、`plugins/sign-in/{owner,link-page}.ts`）
  - `main` 未发布分支（核验时 HEAD `24110871cb139a4a4cfb77fcec32cc6ceb147708`）：`packages/env/CHANGELOG.md`（记录修复 `windowsHide: true` 与新增 `ExecutionError.exited`）
- **npm Registry 与官方公告**：
  - `@earendil-works/pi-env@1.11.0` registry 元数据（解压体积 `53,243,802` 字节 / `50.78 MiB`，70 文件，`optionalDependencies: null`，`sha512-ti0A3TBF1Ihuay76...`）
  - Earendil 官方公告：`https://earendil.com/posts/announcing-roam-and-seed/`、`https://earendil.com/posts/pi-roam/`、`https://docs.earendil.com/pi/latest/roam`

### 11.3 明确列出的未验证事项与审计边界

本报告严格遵循只读审计与隐私边界，以下 8 项**未实际执行或未直接检视**，须在后续 Spike 与正式实施前补验：

1. **未执行任何运行时测试、构建或付费模型调用**：未运行 `npm run test:foundation`、`tests/suites/permissions.ts`、Docker 容器测试或实时模型 A/B/C 对跑；未访问 `.env`、凭据文件、私有样本或本机真实运行数据。
2. **尚未有同模型「原版 Pi `1.10.0` vs AegisPi `v4.1.0`」实测对照组**：四文件对账中 `deepseek-flash`（`thinking: off`）自身推理局限与宿主工具缺口各自的精确归因比例尚未实测。
3. **未安装或实机运行 `@earendil-works/pi-durable@1.11.0` 与 `@earendil-works/pi-env@1.11.0`**：二者对 Node `22.23.5` 的兼容性仅基于 `package.json` 的 `engines >= 22.19.0` 与源码审查，未经实机运行验证。
4. **未解包检验 `@earendil-works/pi-env@1.11.0` 预编译二进制的 libc 链接与代码签名**：`bin/pi-env-linux-*` 是 musl 静态链接还是 glibc 动态链接（直接关系容器内注入兼容性），以及 `pi-env.exe` 的 Authenticode 签名状态尚未解包核查。
5. **未比对 `pi-durable` `1.10.0 → 1.11.0` 的 SQLite 迁移脚本 diff**：`packages/durable/src/storage/sqlite/migrations.ts` 在两个版本间是否存在不兼容的 schema 变更，须在任何未来升级 `1.11.x` 前按 `AGENTS.md §3` 配对备份与禁止降级规则单独核查。
6. **未核验 `pi-env` 保留终端与溢写文件的 OS 级权限 ACL**：`pi-env hold` 命名管道及 `pi-output-*.log` 临时文件在 Windows/Linux 上的实际文件权限模式（如是否严格 `0600`）尚未实测。
7. **未直接查看 `docs/v4/assets/trial-41/*.jpg` 实机截图**：前端视觉与布局判断基于 `web/src/` JSX/DOM 源码及文字试用记录，未做真实浏览器像素级交互走查。
8. **未检查 `scripts/` 目录是否存在对 `inspectDockerEnvironment` 的外部引用**，且尚缺多日个人连续自用遥测（H05），第 8.3 节中断次数估算来自源码状态机与 2026-12-22 试用日志推演。
