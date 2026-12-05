# AegisPi

> [!NOTE]
> **当前处于 `v3` 认知工作台演进分支（规划与实施中）**：本分支已精简归档历史过程审计文件并切换为 v3 工程约束，详细规划见 [v3 全局架构总蓝图](docs/v3/AEGISPI-V3-MASTER-BLUEPRINT.md) 与 [v3 方向调研报告](docs/v3/DIRECTION-RESEARCH-REPORT.md)。完整的 v2 稳定基线与全部审计证据请查看分支 `v2` 或只读 Tag [`v2-zero-trust-runtime-baseline`](https://github.com/NorthAdb/AegisPi/tree/v2-zero-trust-runtime-baseline)；本 README 将于 `TB-V3-4` 全部验收完成后统一重写。

**开源自托管、零信任、可崩溃恢复的常驻个人智能体（Self-Hosted Zero-Trust Durable Personal Agent）**

![Node](https://img.shields.io/badge/Node-22.23.5%20Native%20TS-339933)
![SQLite](https://img.shields.io/badge/SQLite-3.54.1%20Dual--DB-003B57)
![Pi SDK](https://img.shields.io/badge/Pi%20SDK-1.6.0%20Locked-1f2937)
![Web](https://img.shields.io/badge/Web-Vite%206%20%2B%20React%2019-2563eb)
![Gates](https://img.shields.io/badge/v2%20Local%20%26%20Docker%20Gates-Stage%201--3%20PASS-0e7490)

AegisPi v2 面向单机自托管场景，以开源可控的形态结合 **Meta Muse 级零信任运行时边界** 与 **xAI Grok Bot 级多步对话与例程体验**。系统以 `@earendil-works/pi-durable@1.6.0` 为持久化状态机内核，将凭据保管、预算硬闸、不可变审批、唯一外发提交、容器隔离、MCP 指纹校验、影子回放与审计恢复全部收口在宿主机可控代码内。模型输出、工具返回值、Signal 载荷与会话检查点均不具备授权效力。

> **快速导航**：[一分钟看懂能做什么](#一分钟看懂典型使用场景与交互闭环) · [背景与行业横评](#一为什么做-aegispi问题背景与行业横评) · [参照物吸收矩阵](#二五大参照物与一取一舍吸收矩阵) · [双图总体架构与铁律](#三总体架构与工程铁律) · [核心安全机制](#四核心安全与运行时机制深度拆解) · [Web 四视图与人机协作](#五web-四视图控制台与人机协作体验) · [演进与验收台账](#六v1-到-v2-的演进与可核验验收台账) · [快速开始与参数速查](#七环境要求快速复跑与自用部署备注) · [仓库结构与参考资料](#八仓库结构文档索引与参考资料)

---

## 一分钟看懂：典型使用场景与交互闭环

如果这是你第一次打开本仓库，下面四个已完整落地的端到端闭环可以直观说明 AegisPi 在日常自托管中如何工作：

1. **邮件只读分诊、改稿与防重发外发**：宿主通过隔离子进程以只读 `EXAMINE + BODY.PEEK` 读取收件箱，确保邮件 `\Seen` 已读状态不被改动；需要回复时在对话里呈递内联审批卡，你修改草稿会即时铸造不可变新版本并作废旧审批；批准后由唯一宿主提交器发信，即使发信瞬间进程强杀，重启也只标为“结果待核对（`UNKNOWN`）”并禁止自动重发。
2. **聊天多轮打磨周期例程 + 业务选择卡原地续跑**：在聊天中用自然语言提出“每周五下午生成周报”，随后多轮修订时间或动作，确认版本化例程草稿卡后交由独立的 30 秒宿主轮询器接管；例程执行遇到缺信息时自动持久挂起，生成单选与补充说明业务选择卡，你在对话或“待处理”收件箱作答后原任务原地续跑。
3. **本地受管工作区分析 + 外部仓库两阶段无网沙箱**：模型只见受管工作区的相对路径，所有本地脚本放进逐作业一次性零凭据 `--network none` Docker 容器执行，产出经 V03 冲突保护导回；外部归档先经受限联网 `acquisition` 验签下载，再移交完全断网 `execution` 与宿主 Oracle 独立裁决，后台异步跑完强制零残留回收，前台对话全程不卡顿。
4. **零副作用 `fork()` 影子回放 + 夜间确定性记忆整理**：同类任务多次失败后，系统只从宿主治理事实提取脱敏结构化技能候选（C1），利用 `conv.fork()` 在录制件与独立 `shadow` 预算池中完成零生产副作用影子回放（C2），审阅确认后经单事务 CAS 人工晋升或一键防复活回滚（C3）；夜间静默窗口内运行零模型调用的纯确定性 L3 Dreaming，复检 13 类提示注入并产出人工审阅建议。

---

## 一、为什么做 AegisPi：问题背景与行业横评

个人常驻智能体从“单次问答脚本”迈向“7×24 接入邮箱、代码仓库与本地工作区”后，真正致命的短板往往不在模型推理能力，而在运行时承载层缺少硬边界。公开事故与工业界工程实践反复暴露出五类结构性风险：

1. **凭据暴露与越权执行**：把 API Key、PAT 或密码放进工具子进程环境变量或容器内，一旦遭遇提示词注入即可被横向窃取或借壳执行。
2. **崩溃重放导致重复外发**：进程在 SMTP 或远端写入发出后、回执落库前强杀，重启若简单重跑工具调用，就会把同一封邮件或写请求发出去两次。
3. **账单与循环失控**：缺少事务级预算预留、放任 SDK 内部重试或后台任务陷入工具死循环，会在无人值守时快速烧光额度。
4. **MCP 工具投毒与自进化自污染**：AISec '26 横评论文实测 12 个主流 Agent 框架全部将 MCP `tools/list` 描述字段零校验直通模型（公开披露的跨语种诱导攻击成功率显著）；而缺乏门禁的自主改写技能与记忆，还会把单次注入或偶发异常固化进长期行为。
5. **单循环阻塞与黑盒状态**：长耗时沙箱任务卡死前台对话，或界面把“已点批准”“正在提交”“远端确认”“结果不明”混为一谈，导致人机协作失信。

### 行业格局与差异化定位

参考 Ngram 提出的现代个人智能体六平面模型（`Cognition` / `Orchestration` / `Execution` / `State` / `Identity` / `Control`），当前代表系统可分为商业闭源托管与开源自托管两类：

| 代表系统 | 核心形态与强项 | 已知局限或公开披露的边界缺口 | AegisPi v2 的定位与回应 |
| --- | --- | --- | --- |
| **Meta Muse** | 强零信任安全模型，不可信运行时单元配合宿主机 `authd` 凭据代填与 `Sentinel` 出站仲裁 | 闭源云托管黑盒，无法挂载本地私密代码库，所有者无法定制预算硬闸与私有审计规则 | 吸收其零信任控制面思路，以开源单机双库 + 宿主内存注入 + 唯一提交器完全自托管落地 |
| **xAI Grok Bot** | 持久云电脑、多步流畅轨迹、自然语言沉淀周期例程与分级规则确认 | 闭源托管形态，底层状态机、出站审计与模型目的端披露策略不可由本地所有者接管 | 吸收其多步交互、例程与分级规则形态，全部状态与授权在本地 `aegis-gov.sqlite` 落盘可审计 |
| **OpenAI Dots / Claude Duet** | 托管云环境与数千个官方 SaaS 连接器，开箱即用跨应用办公 | 闭源托管黑盒，无法对本地受管工作区、前缀缓存纪律与离线回归门禁做细粒度治理 | 主动放弃堆叠数千 SaaS OAuth，聚焦邮件、GitHub、本地受管工作区与容器沙箱四个高价值闭环 |
| **DeepSeek `dsh-superagent-prototype`** | 简洁优雅的 `Router + Worker` 双层异步解耦、订阅直投、观察模式与后台任务机制 | 官方设计文档 §8.4 坦承跨设备安全与零接触凭据注入尚未闭环，命令名黑名单可被绝对路径绕过 | 吸收其前台快响应与后台重活解耦理念，用无网 Docker 沙箱、宿主 Path Jail 与内存凭据注入补齐安全边界 |
| **Nous Hermes Agent** | 开创冻结快照记忆、FTS5 会话检索与自主技能演进范式 | 外部安全审计（Safeguard）指出其默认关闭写入审批，公开披露的 `CVE-2026-71963` 与 `CVE-2026-85105` 暴露出不可信仓库执行与鉴权边界风险 | 吸收其冻结快照与 FTS5 思路，叠加 13 类注入扫描、容器强隔离，以及“结构化候选 + `fork()` 影子回放 + 人工 CAS 晋升”的受控演进门禁 |
| **PiBot（Apache-2.0）** | 以防腐蚀层把 Pi 关进笼子，`ToolLoadout` 保持工具前缀只增不删以护住 Prompt Cache | 58 个包构成的 Electron 与移动端桌面全家桶，部署与维护体量偏重 | 完整吸收单点导入防腐蚀层与 `ToolLoadout` 缓存纪律，保持单进程 Node 22 + 轻量化独立 Web 控制台 |
| **Rakazo / OpenClaw** | 广覆盖的全栈个人助理形态，探索多通道集成与技能生态 | 缺少针对 MCP Schema 漂移的哈希锁、两阶段外发防重发协议与零副作用影子验证门禁 | 以安全内核与确定性恢复为第一优先级，在控制面固化 C4 MCP Pin、两次 CAS 与影子隔离 |

> **口径说明**：上表引用的 Ngram、AISec '26、DeepSeek §8.4、Safeguard 审计及公开 CVE 均属于外部行业研究与威胁模型背景，用于说明 AegisPi v2 的设计动因，不构成 AegisPi 自身的测试指标；AegisPi 的实测结果见[第六节验收台账](#六v1-到-v2-的演进与可核验验收台账)。

---

## 二、五大参照物与“一取一舍”吸收矩阵

AegisPi v2 的每一层都对应明确的工业界或开源工程参照，只吸收经源码核验的机制，同时明确舍弃超出单机自托管定位的复杂包袱：

| 参照对象 | 核心吸收并落地至 v2 的机制 | 明确舍弃的内容（拒绝过度设计） |
| --- | --- | --- |
| **[Pi Durable](https://github.com/earendil-works/pi/blob/main/packages/durable/README.md)**（`@earendil-works/pi-durable@1.6.0` + `pi-mcp@1.6.0` + `pi-ai@1.6.0`） | 轨迹库原子提交线 `commit(tx)` 与步级状态机；工具默认不可重放的崩溃恢复边界；`beforeTool` + `Park/Signal` 挂起门；`steer`/`follow-up`/`abort`；`pi.live` 流式增量；内置 `tool_search`（BM25）；`conv.fork()` 原子初始化与 `{ background: true }` 后台锚点任务；`afterTools` 钩子。 | 不启用 Cloudflare DO 边缘多租户与 IndexedDB 后端；不用其默认宿主机裸跑的 `NodeExecutionEnv` 执行任意 Shell；QuickJS Code Mode 默认关闭，显式启用后限于已授权的只读工具。 |
| **[DeepSeek Super-Agent](https://offloop.org/learn/exploring-deepseek-super-agent-design)** | `Router` 轻量流式前台对话与 `Worker` 后台隔离重活的职责分离；异步后台任务不阻塞前台聊天与纠偏；精简前缀与按需召回的上下文组织思路；独立看门狗拦截死循环 Worker（v2 阶段三落地为确定性 `afterTools` Watchdog）。 | 不照搬开源原型在宿主机高权限直跑且缺少凭据隔离的做法；不引入会额外烧预算的独立 LLM 语义巡检会话。 |
| **[Anthropic Always-On Agents](https://claude.com/resources/articles/building-always-on-agents)、[Agent Memory](https://www.anthropic.com/research/components-of-agent-memory) 与 [Manus Context Engineering](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)** | 五大永续原语闭环（Inbox / Timers / Memory / Permissions / Outbox）；四层记忆层次（原始记录 -> L1/L2 笔记 -> 引用图 -> 冻结 L0 顶层索引）与夜间静默 L3 Dreaming；延迟工具发现与宿主外部凭据注入；面向高输入/输出比的前缀缓存保护纪律。 | 不依赖闭源托管云黑盒；不把权限与安全边界寄托在纯提示词软约束；不让后台 Dreaming 未经人工审阅自动改写长期记忆。 |
| **[PiBot](https://github.com/w01fb0ss/PiBot)**（Apache-2.0） | “把 Pi 关进笼子”的防腐蚀层纪律（全仓仅 `src/runtime/` 单点导入 Pi SDK，启动硬断言关键钩子生效）；`ToolLoadout` 只增不删的工具声明策略以保护前缀缓存；分级信任与本地受管工作区理念。 | 不构建 58 个包的 Electron 桌面客户端与跨端原生壳，保持零跨语言胶水的单进程纯 TypeScript 架构。 |
| **[Meta Muse & xAI Grok Bot](https://www.ngram.com/blog/anatomy-of-a-modern-ai-agent)** | 融合 Muse 的“默认运行时不可信 + 宿主凭据代填 + 出站强制仲裁”与 Grok Bot 的“流畅多步轨迹 + 自然语言例程 + 分级审批规则”。 | 不硬拼 4,000+ SaaS OAuth 连接器；不做高脆弱性的桌面截图点击式 GUI Computer Use。 |
| **工作流与审计产品标杆**（[GitHub Actions](https://docs.github.com/en/actions/how-tos/monitor-workflows) / [GitHub Audit Log](https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/reviewing-the-audit-log-for-your-organization) / [n8n Wait](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait) / [Windows Task Scheduler](https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-startwhenavailable)） | 对话内可展开的本轮运行进度与紧凑工作回执；顶栏全局操作记录抽屉支持按时间与对象跳回原任务；独立持久化等待态承载业务选择卡与跨会话“等你处理”收件箱；例程同时展示计划时刻、实际触发时刻与漏期合并语义。 | 不把前端静态模拟状态当作后端真值；不在缺少宿主持久依据时虚构运行计划或电源唤醒时间轴。 |

### 永久非目标与低优先级后续演进

- **永久红线（绝不打破）**：不把密钥交由容器、MCP 公共环境、双库/WAL 或模型检查点处理；不做无人值守的自主脚本生成、自动技能晋升或自动覆写长期记忆；不堆叠 4,000+ SaaS OAuth、不做桌面 GUI Computer Use 或重型 Electron 壳。
- **后续演进路线**：阶段三后的 P1/P2 核心增强（`R-01B`–`R-08D`）、借鉴 `pi-durable-bot` 的 `R-08E`–`R-09B`（`stage3_281caa3b`，含缓存账本、跨分片脱敏、记忆新鲜度、例程只读预检与失败去重、Worker 工具级中断、只读 QuickJS Code Mode、标签页草稿保护与表格/SVG 成本图表），以及实机体验走查修复与二期收口 `R-14A`–`R-14C`（`stage3_1fa14ed6` + 收尾补丁 `92df93d`，含工作区目录前缀放行与未授权友好降级、操作记录 `runId` 深链、前端人民币/美元预算折算与流式预留分离、代码块高亮与单块复制、中文校准上下文水位与受控翻页交接、工具图片持久化前校验 `ADR-0007` 与只读 `src/cli/trace.ts` 诊断）均已落地并签收。完整清单与外部真机联调状态见 [后续演进路线与待做清单](docs/v2/POST-STAGE3-ROADMAP.md)。

---

## 三、总体架构与工程铁律

以下两张架构图从互补视角完整呈现 AegisPi v2：图一展示**四层模块全景、防腐蚀边界与双库表所有权**，图二展示**严格遵循单向依赖铁律的运行时控制流与治理回路**。

### 图一：四层分层架构与双库物理分权全景

![AegisPi v2 四层分层架构图](docs/assets/aegispi-v2-architecture.svg)

### 图二：运行时控制流与零信任治理边界

> 读图提示：上方为两个入口（Web 四视图经 Hono 进入，后台例程 / Worker / Dreaming 直接回流至 Runtime）。核心控制权严格停留在 `Pi Runtime (L3)`，由它向下驱动 `工作区与两阶段沙箱`、`Models 统一出口` 与 `唯一宿主提交器`，再由各出口向 `宿主治理内核 (L1)` 申请预留、注密与 CAS #2 领取，`L1` 绝不反向调用上层模块。

![AegisPi v2 运行时控制流与安全边界图](docs/assets/aegispi-v2-runtime-flow.svg)

> **后台与 Web 解耦**：30 秒幂等例程轮询器、`signal_outbox` 投递器、夜间 L3 Dreaming 与后台 `{ background: true }` Worker 均直接经由宿主 `src/runtime/` 驱动与回流。即使关闭 Hono HTTP 监听，后台已受理任务与恢复对账仍可独立推进。

### 四条架构铁律

1. **四层单向依赖与单点防腐蚀层**
   严格遵守 `src/web/ (L4)` -> `src/runtime/ (L3)` -> `src/capabilities/ (L2)` -> `src/governance/ (L1)` 的单向依赖。全仓业务源码中，只有 `src/runtime/` 允许 `import @earendil-works/pi-*`（exact 锁定 `1.6.0`），由静态边界守卫在每次验收强制检查，隔离上游实验性 API 变动风险。
2. **双库物理分权、单实例锁与配对恢复**
   Pi 独占轨迹库 `pi-durable.sqlite`（`WAL + NORMAL`），宿主治理内核独占 `aegis-gov.sqlite`（`WAL + FULL + foreign_keys=ON`），双方绝不越权写对方表。启动前先持进程独占 OS 文件锁（`src/governance/lock.ts`）防双开脑裂；存在未决阶段三沙箱、Worker 或影子作业时硬阻止以 `--stage 1/2` 降级启动；启动恢复依据 `paired_manifest`、全分页会话水位与 SQLite `change_counter` 检测轨迹库回退或替换，发现异常立即递增 `runtime_epoch` 隔离历史未决操作，并提供离线配对备份与防篡改恢复校验 CLI（详见 [ADR-0003](docs/adr/0003-week1-budget-attribution-and-paired-recovery.md)、[ADR-0004](docs/adr/0004-stage3-workspace-and-boundaries.md)）。
3. **零接触凭据与双门出站披露**
   密钥仅驻留本机 `.env` 或经 Windows DPAPI `CurrentUser` 加密的凭据存储，由宿主内存按目的端动态注入，严禁进入双库、WAL、日志、SSE、URL、容器环境或会话检查点，并内置 `leak-scanner.ts` 校验。邮件、仓库或记忆内容送往外部模型前，必须同时通过预算账本门禁与来源/目的端披露授权，预算通过本身绝不授予数据出站权限。
4. **缓存友好与确定性护栏**
   L0 顶层记忆在会话启动时冻结为只读快照，会话内修改记忆不中途改写系统提示词；延迟工具经 `tool_search` 按需引入并遵守只增不删的 `ToolLoadout` 纪律，避免击穿模型前缀缓存；所有权限判定、预算扣减、防重放与循环熔断均由宿主机确定性代码执行，而非依赖模型提示词自律。

---

## 四、核心安全与运行时机制深度拆解

### 4.1 默认拒绝与三级授权矩阵（Tier 0 / Tier 1 / Tier 2）

系统以默认拒绝为基线，先校验高危动作与作用域，再应用规则匹配。自有仓库名称前缀、前端界面开关与 MCP 工具可见性均不能扩大权限。跨主体访问与越权取消一律返回 `403`。

| 风险层级 | 授权语义 | 覆盖范围与硬约束 |
| --- | --- | --- |
| **Tier 0（正向白名单自动放行）** | 免弹窗直通，仅在宿主已配置的正向白名单内生效 | 已授权范围的只读操作（记忆召回、只读 IMAP `EXAMINE` + `BODY.PEEK`、已核准只读 GitHub 工具、受管工作区读）；阶段二起经显式配置核准 `repo ID`、操作、分支 `ref` 与 `path` 的自有公开仓常规写入。 |
| **Tier 1（首次确认 + 可撤销规则）** | 首次动作须确认，可选“记住规则”，规则强制绑定作用域与有效期且可随时撤销 | 常规受管工作区本地写入、草稿保存、自然语言例程启用；撤销规则后旧会话与新任务即时失效。 |
| **Tier 2（不可绕过的逐次确认）** | 禁止“记住规则”豁免，每次动作必须核对最终不可变快照并逐次批准 | 全部真实邮件外发、外部仓库写入；以及受保护分支、`.github/workflows/*` 工作流、标签/发布、`force-push`、删除等高危操作（硬排除在 Tier 0 之外）。 |

### 4.2 两阶段 CAS 不可变审批、唯一提交器与 `UNKNOWN` 防重发

AegisPi 将“人类批准决定”与“外部副作用提交”彻底拆成两次独立 CAS 事务，消除并发双击、陈旧标签页误批、改稿偷梁换柱与崩溃重放四类经典漏洞：

- **不可变草稿快照与单次挑战**：每次编辑草稿都生成新的不可变 `revision`、RFC 8785 规范化 `actionHash` 与新 `nonce`，旧版本及其未决决定立即作废。明文 `nonce` 仅保存在 `approval_challenges` 表且在审批离开 `PENDING` 时立即清除，严禁出现在快照、SSE、URL 或历史日志中。
- **批准事务（CAS #1）**：Web 调用 `POST /api/approvals/decide` 提交决定、`decisionKey`、预期 `revision/actionHash` 与 `nonce`。宿主校验身份后以条件 CAS 消费审批，在同一治理事务内将唯一 `effectId` 置为 `READY` 并登记 `signal_outbox`。同一 `decisionKey` 重试幂等返回原回执，陈旧修订返回 `409`，过期返回 `410`。
- **领取与提交（CAS #2）**：工具被 Signal 唤醒重入后，只读取治理库中的已批准快照并向唯一宿主提交器递交 `effectId`。提交器二次复核最终参数、作用域 `epoch`、取消状态与实时权限，通过第二次 CAS 将效应原子推进为 `READY -> SUBMITTING` 且落盘后，才调用真实连接器。
- **崩溃不重发（`UNKNOWN`）与人工核对**：若进程在 `SUBMITTING` 发出后、远端回执写库前强杀，重启恢复发现悬挂的 `SUBMITTING` 行，将其标为 `UNKNOWN`（前端清晰显示“结果待核对”），禁止自动重发；所有者核对远端后可在控制台将其显式核销为 `CONFIRMED_SUCCEEDED`、`CONFIRMED_NOT_SENT` 或保持 `REMAINS_UNKNOWN` 并留存审计证据。

```mermaid
sequenceDiagram
  autonumber
  actor Owner as 所有者 (Web 控制台)
  participant Pi as Pi Runtime (src/runtime/)
  participant Gov as 宿主治理库 (aegis-gov.sqlite)
  participant Sub as 唯一宿主提交器
  participant Ext as 远端出口 (SMTP / GitHub MCP)

  Pi->>Gov: beforeTool 建单 (draft rev1, RFC 8785 actionHash, nonce)
  Pi-->>Pi: Park 挂起等待 Signal (仅存关联键, 无密钥)
  Owner->>Gov: 编辑草稿 -> 铸造不可变 rev2 + 新 actionHash/nonce (rev1 失效)
  Owner->>Gov: POST /api/approvals/decide (rev2, nonce, decisionKey)
  Gov-->>Gov: CAS #1: 消费审批 + effect=READY + 写入 signal_outbox (单事务)
  Gov-->>Pi: signal_outbox 投递唤醒 (重启/早于挂起均自动对账)
  Pi->>Gov: 重入仅读取已批准快照 (rev2)
  Pi->>Sub: 传入 effectId 请求执行
  Sub->>Gov: 复核快照/epoch/权限 -> CAS #2: READY -> SUBMITTING
  Sub->>Ext: 宿主内存注入凭据并发起真实外发
  Note over Sub,Ext: 异常场景: 远端已收到请求, 宿主在回执写库前强杀 (Stop-Process -Force)
  Pi->>Gov: 重启独占锁恢复扫描发现悬挂 SUBMITTING
  Gov-->>Gov: 标记 effect = UNKNOWN (禁止自动重发)
  Gov-->>Owner: 控制台展示 "结果待核对" 与独立审计证据
```

### 4.3 统一 `Models` 出口与三池整数微美元预算账本

- **唯一计费出口**：普通流式生成走 `streamSimple()`，压缩与摘要走 `completeSimple()`，全仓统一收口在 `src/runtime/models.ts`；显式关闭 provider 内部隐式重试（`maxRetries: 0`），避免一次调用背后触发不可见重发。
- **三池隔离与双账户原子预留**：治理库按整数 microUSD 维护 `prod`、`shadow`、`summary` 三个独立预算池，每次发送前在同一事务内原子冻结任务级账户与当日账户（归属日与时区在预留瞬间固定，跨日结算归原账户），并发抢占最后余额不会超扣。
- **确定性归属与保守结算**：通过 `HostPhaseTelemetry`（`WeakMap`）与 `budget_task_bindings` 精确归属每次模型调用（含 `router`、`worker`、`compaction`），杜绝跨任务串账（[ADR-0003](docs/adr/0003-week1-budget-attribution-and-paired-recovery.md)）。断流、超时或缺失可信用量时保持 `HELD` 并按保守上界 `CHARGED_BOUND` 收口，绝不把缺用量当作免费。`UsageDoc` 仅作会话累计辅助对账，账务唯一事实源始终是 `aegis-gov.sqlite`。

### 4.4 双层隔离执行、邮件安全适配器与 C4 MCP Pin 防投毒

- **受管工作区 Path Jail**：模型全程只见相对路径。宿主 `src/capabilities/workspace/reader.ts` 独占权威 `data/workspace/`，逐路径组件拒绝目录穿越、`symlink`、`junction`、`hardlink`、Windows 设备名与 NTFS ADS；单用户同进程信任边界清晰记录于 [ADR-0004](docs/adr/0004-stage3-workspace-and-boundaries.md)。
- **逐作业一次性无网容器与 V03 导入**：任意本地脚本只在零凭据、`--network none` 的逐作业一次性 Docker 容器中运行，挂载只读工作区快照与独立输出卷，权威目录永不以可写方式挂给容器。作业退出并确认零写者后，导出器校验相对路径、文件类型、数量与大小限制，经宿主受管写导入；若目标文件在快照后已被所有者修改，则保留双方版本并报告冲突（`CONFLICT_SAVED`）。
- **两阶段外部归档沙箱与 Host Oracle**：针对外部仓库分析与不可信归档执行，物理拆分为两个不可变镜像阶段：
  1. `acquisition`：仅连接 `--internal` 隔离网与受控宿主代理白名单（正式入口硬拒绝测试网关与私网/回环地址），校验归档摘要与结构安全（防 Zip Slip、超限与非法链接）。
  2. `execution`：完全断网（`--network none`），施加 CPU/内存/PID/墙钟时间/日志体积硬限；容器内产出的 `result.json` 一律视为不可信输入，由宿主机 `src/capabilities/sandbox/oracle.ts` 独立裁决，结束或强杀重启后强制执行容器、卷与网络的零残留清理。
- **隔离邮件适配器（IMAP 只读 + TLS/CONNECT SMTP）**：Gmail 适配器运行在宿主隔离子进程内，通过 `stdin` 注入凭据不落地；读取强制使用 `EXAMINE` 与 `BODY.PEEK`，保障邮件 `\Seen` 已读状态前后完全一致；发送支持直连 TLS / STARTTLS 与 HTTP `CONNECT` 代理隧道（隧道内独立校验目标服务器 TLS 证书），发信后在内存擦除 `AUTH PLAIN` 缓冲，且通过审批快照严格绑定发件账号与非通配符收件人白名单。
- **C4 MCP Pin 防投毒**：针对 AISec '26 揭示的 MCP `tools/list` 描述投毒与 Rug-Pull，宿主对本地 `github-mcp-server.exe`（验证官方 v2.1.0 SHA-256）强制以 `StdioTransport({ inheritEnv: false })` 启动，仅注入选定仓库细粒度 PAT 与最小 Windows 启动环境。首次注册计算规范化工具名、描述与 `inputSchema` 的 SHA-256 指纹锁定入库；重连或刷新前先暂停执行准入，发现定义漂移或工具缺失立即隔离等待人工复核，杜绝暗改工具描述绕过审计。

### 4.5 基于 `fork()` 的零副作用影子回放与受控技能演进（C1 / C2 / C3）

针对开源自进化智能体易发“单次幻觉或二阶注入污染全局技能库”的风险，阶段三落地了完全受门禁保护的轻量演进闭环：

1. **C1 结构化脱敏候选提取与人工辅助起草**：默认仅从宿主治理事实（失败类型、工具名、错误码等结构化字段）提取技能修订候选；显式启用 `skillDrafting` 后可在视图②手动触发 LLM 辅助起草修订，输入严格限定四类洁净白名单（现行 Skill 正文、结构化步骤、Watchdog 停滞枚举与单行人工提示，绝不拼接原始邮件/仓库/沙箱输出），过 13 类与凭据扫描后重置为 `DRAFT` 待重验，零自动生成可执行脚本。
2. **C2 基于 `conv.fork()` 的零副作用单会话与多会话 A/B 影子回放**：利用 `pi-durable` 原生 `conv.fork()` 在创建提交内原子写入 `ShadowMetaDoc`，启动期通过公开存储接口与治理库执行双向对账。影子会话叠加三层失败关闭隔离（策略层禁用真实副作用与 `tool_search`、提交器与工作区写入拒绝影子主体、仅允许脱敏录制件与独立 `shadow` 预算池），同时支持 3–5 条同类历史会话的配对 `control` vs `treatment` A/B 影子对照（并发峰值 2、启动前整批预算预检），确保影子分支对生产外发、生产工作区、记忆与生产预算的修改恒为 `0`。
3. **C3 单事务 CAS 人工晋升与防复活回滚**：所有者在控制台审阅候选差异与影子回放结果后，单事务 CAS 晋升为带版本链的新版 Skill（已有会话经 `skill_set_hash` 锁定版本，新版本仅对新任务生效，撤权即时生效）；一键回滚保留撤销记录，防止旧版本在重放或重启中复活。

### 4.6 L0–L3 分层记忆、30 秒幂等例程、待办提醒与三层 Watchdog（G-A4）

- **分层记忆、L0 硬预算与安全召回**：L0 冻结快照施加每作用域硬上限（`<= 2,200` 字符、`<= 12` 条）并随系统上下文稳定注入；L1/L2 记忆存入 SQLite FTS5 虚表（`memory_notes_fts`）与引用图（`memory_refs`），支持有界 2 跳扩展召回与热度统计，每一跳均强制校验主体、作用域、有效期、归档位、墓碑（`memory_tombstones`）与 13 类提示词注入扫描结果，支持一键生成 `MEMORY.md` 预览与导出。
- **夜间 L3 Dreaming 三层整理**：在配置的静默时间窗口内由宿主独立调度，默认零模型请求，结合精确标题分组与中文友好 bigram/trigram 跨标题相似度检测重复与冲突，并对长期未命中笔记生成可一键还原的 `STALE_ARCHIVE`（绝不自动写入不可逆墓碑）以及 L0/L2 升降级建议；显式配置 `dreamingSummary` 后可基于 `memory_dirty_queue` 增量触发受控 `summary` 摘要提案（强制经来源披露核验与落库/采纳双次 13 类扫描），全部建议仍须所有者在视图④人工“采纳 / 忽略”。
- **30 秒幂等例程、多轮草稿与到期提醒**：独立于 Hono 的宿主轮询器每 30 秒扫描到期例程与已设 `remindAt` 的个人待办，例程以 `(routineId, scheduledInstantUtc)` 唯一登记触发并按时区计算计划、停机漏期自动合并为最近一期；待办到期经 CAS 防重后通过 SSE 推送顶栏红点与收件箱置顶提醒。
- **后台 Worker 与三层 Watchdog（G-A4）**：耗时任务走 `{ background: true }` 独立锚点与 `SubmissionSettled` 跨强杀幂等回流，前台可随时继续聊天、切换原生 `thinkingLevel` 思考档位、停止（`abort`）、插话纠偏（`steer`）或失败续跑（`continue`）。挂接在 `afterTools` 上的 Watchdog 内置滑动窗口（6 轮）、保目标结构指纹、连错 3 轮熔断、双源进展信号（含 64 条 LRU 只读探索记录）与 60% 预算/轮次无进展收敛闸门，默认零额外模型请求；显式启用 `watchdogClassifier` 后，仅在二次停滞时于 SQLite 事务外通过 `summary` 池做最多 1 次失败关闭裁判。

---

## 五、Web 四视图控制台与人机协作体验

独立前端工程 `web/`（Vite 6 + React 19 + 官方 `@earendil-works/elanor-*` 暖石设计系统与自托管 `Mallos Serif` / `Commit Mono` 字体 + Tailwind 3.4，零 Chord、零外链 CDN，详见 [ADR-0005](docs/adr/0005-web-elanor-native-ui.md)）由 Hono 本地托管并启用严格 CSP，支持浅色 / 深色 / 跟随系统无闪烁三态主题、可折叠拖宽侧栏与 `Ctrl/Cmd+K` 全局命令面板，同时适配桌面（`1280x800`）与窄屏移动视口（`390x844`），以受权后端快照和版本化 SSE 为唯一事实源（慢客户端自动触发快照重同步，聊天提交携带客户端幂等键防止重复发送）。

### 四视图与全局入口

| 视图 / 入口 | 核心功能与真实状态绑定 |
| --- | --- |
| **① 对话与轨迹（ChatView）** | 多步流式回复与安全 Markdown（表格、外链、引用、零依赖代码语法高亮与单块复制）、整条复制与基于 `conv.fork()` 的重新生成/编辑重发（含附件轮次）、手动上下文压缩（展示精确失败原因）、中文校准上下文水位线与受控一键「翻页到新对话」交接、多模态图片粘贴（PNG/JPEG/WebP，原尺寸预览）与文档附件（`.txt/.md/.docx/.pdf`，外发确认提示与同会话延续）、原生 `thinkingLevel` 思考档位切换、Activity 单行状态滚轮与桌面右侧 / 手机底部拖拽时间线抽屉；前台停止 / 插话纠偏 / 失败续跑；三种独立 Elanor 内联人机协作卡片；后台 Worker 活态观测/工具级中断与轨迹检查器。 |
| **② 能力与例程（WorkspaceView）** | 受管工作区文件在线只读预览、下载与拖拽上传（`409` 覆盖确认与持久路径反馈）；Gmail 宿主适配器、GitHub MCP 与通用自定义受控 stdio MCP 分别展示连通性、C4 Pin 指纹核准/漂移隔离、只读与可写范围及来源送模授权；Skills 三级渐进披露、候选审阅、人工辅助起草、单会话与配对 A/B `fork()` 影子回放与版本晋升/回滚；例程启停、只读预检、失败去重、草稿防丢保护、下次计划时刻、最近触发历史与原对话回跳。 |
| **③ 审批与待处理（ApprovalsView）** | 跨对话聚合待审批外发、待回答业务选择卡与个人待办（含到期主动提醒高亮与完成/延后 1 小时/交给 Pi 处理）；Tier 1 规则管理与即时撤销；审批改稿与选择卡草稿防丢及远端修订冲突提示；与对话内联卡共享同一宿主记录与 `decisionKey` 幂等语义，多标签页并发决定由服务端 CAS 仲裁。 |
| **④ 记忆与成本（MemoryView）** | L0–L2 记忆条目管理（新建/编辑草稿防丢）、L0/L1/L2 逐条与版本化送模授权、13 类隔离标记、归档一键还原、墓碑遗忘进度与 `MEMORY.md` 预览导出；夜间 L3 Dreaming 建议审阅台（事实优先纪律 + 提案 Diff）；`prod` / `shadow` / `summary` 三池整数微美元账本（前端支持人民币 `¥` / 美元 `$` 参考折算与精确 `μUSD` 悬停、区分已结算/临时冻结/保守计费 `CHARGED_BOUND` 与可用额度）、内联 SVG 成本/缓存图表、`<50%` 低命中花费占比与可排序筛选明细表。 |
| **全局侧栏、命令面板与设置（ConsoleShell / CommandPalette / AuditLogDrawer / SettingsPanel）** | 可折叠与拖宽侧栏（顶底固定、中间「最近会话」独立滚动）直达四视图、会话重命名/归档/删除/Markdown 导出、今日预算条（分离已结算与临时预留）、三态主题与操作记录抽屉（支持按日及 `runId` 深链筛选并跳回原任务）；`Ctrl/Cmd+K` 命令面板支持 FTS5 会话全文检索及快速切换会话、视图、思考档位、新对话模型与主题；设置面板提供 `SOUL.md` 人设维护、`router/worker` 无重启纯内存热切、受控工作区目录点选（支持过滤与目录前缀 `readPaths`）与多币种预算调整、网络检索（Brave/Tavily/SearXNG）与自定义 stdio MCP 配置、Windows DPAPI 加密凭据接入、来源与工作区送模授权开关、粘性「应用配置」同端口热重启与一键连通性自检。 |

### 三类人机协作卡片与工作回执（职责绝不混用）

- **内联外发审批卡（`InlineApprovalCard`）**：面向高风险外部副作用，绑定不可变草稿 `revision + actionHash + nonce` 与独立有效期，明确区分“已批准 / 正在提交 / 远端已确认 / 结果待核对”。
- **业务选择卡（`InlineDecisionCard`）**：面向任务缺信息时的业务决策，支持单选与文字补充，默认等待 7 天（例程可带独立截止时间），通过 `Park/Signal` 唤醒原任务原地续跑，不授予外发权限。
- **版本化例程草稿卡（`InlineRoutineDraftCard`）**：面向聊天多轮打磨周期任务，允许反复改时间/动作并刷新下次计划预览，显式确认最新版本后才落盘启用；另设独立**个人待办**（支持到期日与 30 秒主动 SSE 提醒、完成/延后/重开、关联原对话及交给 Pi 执行或沉淀为例程）。
- **紧凑工作回执（`runs.ts`）**：多步任务结束或进入待核对时展示结果、产物、等待项与账本实结/冻结费用，普通纯聊天保持简洁阅读体验。

**鉴权与部署档**：本机默认绑定 `127.0.0.1:4310`，登录口令签发独立随机会话（服务端仅存哈希，最长 30 天，`HttpOnly` + `SameSite=Strict` + 精确 `Host/Origin` 校验），支持口令轮换一键撤销全部存量会话与 SSE 流；手机远程接入提供可选受信 HTTPS 同源档（强制 `__Host-` Cookie 前缀、`Secure`、`Path=/`、省略 `Domain`，未满足 HTTPS 前提拒绝监听外网）与极简安全 PWA 静态壳（`sw.js` 仅缓存带显式静态头的构建资源与离线提示页，严禁缓存 `/`、`/api/*` 或 SSE）。

---

## 六、v1 到 v2 的演进与可核验验收台账

### 6.1 为什么封存 v1、纯 TS 重建 v2

v1（历史归档于 Tag [`v1-zero-trust-baseline`](https://github.com/NorthAdb/AegisPi/tree/v1-zero-trust-baseline) / `3a88b68`）在 26,532 行 `.mjs` 代码中验证了零信任治理内核的正确性，但当年缺少成熟持久状态机，被迫从零手搓单轮文件提案调度器与原生 DOM 控制台。v2 在 [ADR-0002](docs/adr/0002-v2-pi-durable-migration.md) 中决定彻底退役旧手搓调度器与字符串 UI，**抽离并硬化 6 组经审计验证的核心资产**，在 Node 22 原生可擦除 TypeScript 与 `pi-durable@1.6.0` 上轻装重建：

| 复用资产块 | v2 目标位置 | 核心升级 |
| --- | --- | --- |
| 不可变审批与唯一外发效应 | `src/governance/{canonical,approvals,effects,rules}.ts` | 保留 RFC 8785 哈希与单次 CAS，分离批准 CAS 与提交器领取 CAS，补齐 Tier 0/1/2 与 `UNKNOWN` 对账 |
| 整数微美元预算与墓碑清单 | `src/governance/{budget,scanner}.ts` | 扩展 `prod/shadow/summary` 三池，收口至 `Models` 唯一出口，强化 13 类扫描与墓碑不可复活 |
| 宿主凭据托管与脱敏 | `src/governance/{credentials,operator-credentials,leak-scanner}.ts` | 保留 `.env` 内存注入并新增 Windows DPAPI `CurrentUser` 加密与明文泄漏扫描器 |
| 记忆、技能与例程 | `src/capabilities/{memory,skills,timers}/` | 升级为 `aegis-context` 冻结注入、FTS5 + 2 跳召回、确定性 L3 Dreaming、三级 Skills 与 30 秒幂等例程 |
| 邮件适配器与 CONNECT 隧道 | `src/capabilities/mail/` | 保留隔离子进程与 `EXAMINE`/`BODY.PEEK` 只读不变性，支持直连 TLS 与 HTTP CONNECT 隧道内证书校验 |
| 双阶段容器沙箱与 Host Oracle | `docker/`、`src/capabilities/{sandbox,workspace}/` | 保留 `acquisition -> execution` + Host Oracle，新增 Path Jail 与逐作业零凭据无网 Docker 工作区 |

### 6.2 分阶段验收状态总览

本项目严格分列 v2 本地替身与本机 Docker 实测、已执行的有限真实探测、待独立授权的完整真实服务联调，以及已封存的 v1 历史基线，绝不混写。

| 阶段 / 类别 | 状态 | 实测摘要与脱敏证据入口 |
| --- | --- | --- |
| **v2 阶段一（第 1–2 周）** | 已签收（本地替身 + Docker + Edge） | 候选 `8b3aad9`：S1–S5 SDK 契约、W1-A (9/9)、W1-B (`UNKNOWN`)、25/25 矩阵、S6 (0 泄漏)、V01–V06 全通过。[第 1 周审计](docs/v2/week1-audit/WEEK1-AUDIT-REPORT.md) · [第 2 周验收](docs/v2/week2-audit/WEEK2-ACCEPTANCE-REPORT.md) |
| **v2 阶段二（第 3–4 周）与 UX-Next** | 已签收（本地替身 + Edge 双视口） | 候选 `a10500d` + `dd62e1e` / `9515438`：五类 P0 闭环、C4 MCP Pin、TLS/CONNECT SMTP、四视图桌面与窄屏、业务选择卡、版本化例程草稿、个人待办、`SOUL.md` 人设与顶栏操作记录抽屉全通过。[阶段二审计](docs/v2/stage2-audit/STAGE2-AUDIT-REPORT.md) · [UX-Next 交接](docs/v2/ux-next-audit/IMPLEMENTATION-HANDOFF.md) |
| **v2 阶段三（第 5–6 周收官）** | 已签收（本地替身 + 本机 Docker + Edge） | 候选 `72a9142`：静态门 8/8、阶段三套件 8/8、十分钟实机 Edge 演示（`84.9 s`）、历史回归 8/8（week1 / week2 / stage2 / 5 个 ux-next）全部退出码 `0`；两份锁文件零变更、冻结路径零改动、五类红线全通过。[阶段三总清单](docs/v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) · [任务书 3](docs/v2/TASKBOOK-3-STAGE3.md) |
| **v2 阶段三后 P1/P2 演进（`R-01B`–`R-08D`）** | 已签收（本地替身 + 本机 Docker + Edge，`R-05` 待实体手机真机签收） | 全量验收 `stage3_e4e349d2`（含 `R-08C` `2c8dc66`–`6a6cea8` 与 `R-08D` `d74ec1a`–`50aabdc`）：8 项静态门、22 项阶段三套件、十分钟实机演示与 8 项历史回归全部退出码 `0`；覆盖一键启动/后台优雅停机、思考档位与热切、待办提醒、PWA 安全壳、双库配对还原与全链迁移回滚（`11→12` / `12→16` / `14→15` / `15→16`）、Watchdog / Dreaming / 自进化三层增强、Pi 官方原生 Elanor Web UI（`ADR-0005`）、宿主防 SSRF `web_fetch`/`web_search`、安全 Markdown 与 FTS5 会话检索、多模态贴图与文档附件、工作区在线预览上传、通用 C4 Pin 受控 stdio MCP（84 张 Edge 桌面与窄屏浅/深色截图零报错零溢出）以及 DeepSeek V4.1 Flash 真实看图探针核验（`1` 次请求、`199` in / `1` out，已解锁），Docker 残留全 `0`。[后续演进路线](docs/v2/POST-STAGE3-ROADMAP.md) |
| **v2 阶段三后 Pots 借鉴（`R-08E`–`R-09B`）** | 已签收（本地替身 + 本机 Docker + Edge） | 全量验收 `stage3_281caa3b`（`dd1188d`–`67d8f99`）：8 项静态门、29 项阶段三套件、十分钟演示与 8 项历史回归全通过；覆盖缓存分级与命中率落账、流式跨分片脱敏、例程只读预检与失败去重、Worker 活态观测/工具软中断、只读 QuickJS Code Mode（`ADR-0006`）、标签页防丢草稿与 SVG 成本图表，`16→17→16` 与 `17→18→17` 迁移回滚全通过。[后续演进路线](docs/v2/POST-STAGE3-ROADMAP.md) |
| **v2 实机体验修复与二期收口（`R-14A`–`R-14C`）** | 已签收（环回替身 + 本机 Docker + Edge） | 全量验收 `stage3_1fa14ed6`（`f38a44d`–`6c50caf` + 收尾补丁 `92df93d`）：8 项静态门、33 项阶段三套件、十分钟演示与 8 项历史回归全通过；修复工作区授权与目录前缀、回执/审计 `runId` 深链与记忆检索，新增人民币/美元预算展示、附件确认延续与重发、代码高亮、中文校准上下文翻页交接、工具图片持久化边界（`ADR-0007`）、Path Jail 加固、`manage-local.ps1 -Action copy-token` 与只读 `src/cli/trace.ts` 诊断。[R-14 验收报告](docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) |
| **真实外部服务联调（`R-01`）** | 进行中（1/4 已签收，其余按需逐项授权） | **真实 DeepSeek 阶段三全链已于 2026-11-30 签收**（流式、思考档位与 wire 硬核对、审批与送模拦截、后台 Worker + Docker 两阶段沙箱、`17` 笔账本实结 `$0.004469` 与官方对账，见 [R-01 DeepSeek 报告](docs/v2/stage3-audit/R01-DEEPSEEK-LIVE-REPORT.md)）；真实 Gmail 只读与单封发信、真实 `github-mcp-server.exe` v2.1.0 及可选实体手机 HTTPS 保持默认关闭，留待逐项显式授权。 |
| **v1 历史零信任基线** | 已封存（独立历史档案） | Tag [`v1-zero-trust-baseline`](https://github.com/NorthAdb/AegisPi/tree/v1-zero-trust-baseline)（`3a88b68`）：自动化 `327/327 PASS`、selfuse `31/31 PASS`（历史成绩，不计入 v2 统计）。[v1 封存与迁移说明](docs/V1-CLOSURE-AND-V2-MIGRATION.md) |

### 6.3 五类核心红线验证覆盖

1. **凭据与能力隔离**：多槽位合成凭据穿越流式生成、压缩、强杀重启与 MCP 启动，扫描双库、WAL、配置文件、SSE、日志与子进程环境，明文命中恒为 `0`。
2. **单次授权与防重发**：覆盖批准早于挂起、陈旧修订（`409`）、重复 Signal、取消、领取前终止、发送中途 `Stop-Process -Force` 强杀，假 SMTP 独立收件计数严格为 `1`，界面恢复为“结果待核对”。
3. **预算与计费闭环**：覆盖并发抢占最后 1 microUSD、压缩归属、跨日结算、缺失用量保守收口、三池隔离与重复回执增量归零。
4. **执行隔离与连接器防投毒**：覆盖 Path Jail 拒绝穿越/symlink/junction/hardlink/ADS、V03 冲突保护、两阶段沙箱错误摘要/伪造 `result.json`/超时/日志截断/私网阻断、IMAP `BODY.PEEK` 不改 `\Seen`、C4 MCP Pin 漂移与丢工具隔离。
5. **可恢复体验与影子零副作用**：覆盖慢客户端重同步、登出与口令轮换即时断流、例程漏期合并与跨强杀唯一触发、影子回放生产副作用全项为 `0`、Watchdog `0` 额外模型请求熔断死循环。

### 6.4 同机实测性能基线（阶段三相对主干 `d159900`）

数据摘自 [stage3-perf-comparison.json](docs/v2/stage3-audit/evidence/stage3-perf-comparison.json) 与 [stage3-demo-10min-evidence.json](docs/v2/stage3-audit/evidence/stage3-demo-10min-evidence.json)（Windows x64、Node `22.23.5`、SQLite `3.54.1`、Docker `29.9.2`、Edge Headless CDP、本机假模型替身）：

| 实测项 | 阶段三实测值 | 基线 / 门槛与结论 |
| --- | --- | --- |
| 治理库暖打开（30 次样本） | p50 `4 ms` / p95 `5 ms` | 相对基线 `5 ms` 增量为 `0 ms`（门槛增量 `<= 15 ms`），PASS |
| 50 条历史裸 `conv.fork()` | p50 `2 ms` / p95 `3 ms` | 门槛 `<= 50 ms`，PASS |
| 完整影子编排（含 `ShadowMetaDoc` 与治理登记） | p95 `18 ms` | 门槛 `<= 150 ms`，PASS |
| 确定性 Watchdog 附加开销（30 次样本） | p95 增量 `15.5 ms`，额外模型请求 `0` | 门槛 `<= 20 ms` 且额外请求 `0`，PASS |
| 500 条笔记夜间 L3 Dreaming（30 次样本） | 冷启动 `124.4 ms` / p95 `230.9 ms` / max `266.7 ms` | 门槛冷启动与最大值 `<= 500 ms` 且 `summary` 模型请求 `0`，PASS |
| 后台 Docker 负载下前台首 token 延迟 | 负载 p95 `188 ms`（空闲 p95 `192 ms`） | 门槛 `<= 2x 空闲 + 50 ms`，前台无卡顿，PASS |
| Edge 真实浏览器端到端首 token | `58 ms` | 相对基线 `92 ms` 比值 `0.63x`，PASS |
| 十分钟全链路实机演示（Edge 桌面 + 窄屏 + 强杀 + Docker） | 总耗时 `84.9 s` | 目标 `<= 120 s` / 硬限 `600 s`，全程零残留，PASS |
| Windows Docker 两阶段暖启动（5 次重复） | `45.0–52.0 s`（p50 `49.2 s`），残留 `0` | 高于首轮理想目标 `15 s`；经 [ADR-0004](docs/adr/0004-stage3-workspace-and-boundaries.md) 评估接受为 Windows Docker Desktop 固有开销，由后台 Worker 异步执行不阻塞前台 |

---

## 七、环境要求、快速复跑与自用部署备注

### 锁定工具链

- **操作系统**：Windows x64
- **Node.js / SQLite**：`Node v22.23.5`（内置 `node:sqlite` `3.54.1`）与 `npm 10.9.9`
- **Pi 核心依赖**：`@earendil-works/pi-durable@1.6.0`、`@earendil-works/pi-codemode@1.6.0`、`@earendil-works/pi-mcp@1.6.0`、`@earendil-works/pi-ai@1.6.0`（精确版本锁定，禁止 `^`/`~`）
- **容器与浏览器**（完整沙箱与端到端验收需要）：Docker Desktop（实测 `29.9.2`）与 Microsoft Edge

### 离线/锁定安装与一键全量验收（PowerShell）

以下命令全部使用本机替身、合成凭据与系统临时目录，不产生真实模型计费或外部账号写入：

```powershell
# 指向锁定版本 Node 22.23.5（请替换为本机路径，或确保 PATH 首项即为 Node v22.23.5）
$node = 'node'
$npm  = 'npm'

# 1. 按真实锁文件安装后端与独立前端依赖，并构建前端静态产物
& $npm ci
& $npm --prefix web ci
& $npm --prefix web run build

# 2. 运行阶段三统一总验收（静态门 + 33 个阶段三套件 + 十分钟 Edge/Docker 演示 + 全部历史回归）
& $node tests/stage3/run-all.ts --evidence-dir (Join-Path $env:TEMP 'aegispi-stage3-verify')
```

### 启动本地控制台、网页首次接入与配对备份

无模型配置冷启动时，四视图仍可正常打开并引导所有者进入「设置」面板；通过网页填写的 API Key、Gmail 应用专用密码与 GitHub 细粒度 PAT 均经 **Windows DPAPI `CurrentUser`** 加密存储，配置 JSON 只保留凭据引用，点击「应用配置」可在同端口完成优雅重启生效。

```powershell
# 首次启动时将口令复制到剪贴板，供浏览器登录
.\scripts\start-local.ps1 -OpenBrowser -CopyConsoleToken

# 后续启动复用本机 DPAPI 口令
.\scripts\start-local.ps1 -OpenBrowser

# 停机后执行双库配对备份与恢复前防篡改校验
& $node src/index.ts --data-dir "$env:LOCALAPPDATA\AegisPi" --paired-backup C:\AegisPiBackup\snap-01
& $node src/index.ts --verify-paired-backup C:\AegisPiBackup\snap-01
# 保持停机并还原已核验的快照
& $node src/index.ts --data-dir "$env:LOCALAPPDATA\AegisPi" --restore-paired-backup C:\AegisPiBackup\snap-01
```

启动器支持 `-DataDir`、`-Port` 和 `-NodeExe`，另提供 `.\scripts\manage-local.ps1 -Action start|status|stop|open|copy-token|backup|install-autostart|autostart-status|uninstall-autostart` 支持 Windows 后台常驻、经命名管道鉴权的优雅停机（自动合并 WAL）、免管理员权限登录自启，以及停机配对备份校验与最近 N 份自动轮转。在宿主停机时使用 `-RotateConsoleToken -CopyConsoleToken` 轮换口令，随后凭新口令登录。还原前的双库与 SQLite 旁车文件保存在命令回执给出的 `rollbackDirectory`。工作区路径和预算可从顶栏「工作区设置」修改，点击「应用配置」后生效。

后台运行时可用 `.\scripts\manage-local.ps1 -Action copy-token` 将当前用户的控制台口令复制到剪贴板。将数据目录和运行 ID 分别赋给 `$dataDir` 和 `$runId` 后，用 `& $node src/cli/trace.ts --data-dir $dataDir --run-id $runId` 只读查看脱敏的单轮耗时与低缓存命中花费。

### 常用启动参数与环境变量速查

| 参数 / 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `--stage 1\|2\|3` / `AEGISPI_STAGE` | `1` | 运行档位：`1` 仅环回最小底座，`2` 开启四视图/例程/Skills/C4 Pin，`3` 开启全部两阶段沙箱、后台 Worker、影子回放、Watchdog 与 Dreaming |
| `--data-dir <dir>` / `AEGISPI_DATA_DIR` | Windows 为 `%LOCALAPPDATA%\AegisPi`，其他平台为 `data` | 双库和本机运行配置所在目录 |
| `--bind-host` / `--port` (`AEGISPI_PORT`) | `127.0.0.1` / `4310` | 控制台监听地址与端口；未配置受信 HTTPS 入口时拒绝外网监听 |
| `--mobile-https-origin` / `AEGISPI_MOBILE_HTTPS_ORIGIN` | 未启用 | 开启手机同源 HTTPS 接入档（强制 `__Host-` + `Secure` + `SameSite=Strict`） |
| `AEGISPI_CONSOLE_TOKEN` | 必填 | 本机控制台登录口令；轮换该口令重启后自动撤销旧会话与存量 SSE 连接 |
| `--paired-backup <dir>` / `--verify-paired-backup <dir>` / `--restore-paired-backup <dir>` | 离线维护 | 停机配对备份、验证快照、停机还原双库 |

### Windows 自用部署运行环境备注

1. **数据目录磁盘介质（SSD 建议）**：治理库 `aegis-gov.sqlite` 强制启用 `WAL + PRAGMA synchronous = FULL`。同机基准显示 NVMe SSD（`C:`）单事务刷盘 p50 约 `0.56 ms`，7200 RPM SATA 机械硬盘（`D:`）约 `41.9 ms`（相差 75×）。早期 `D:` 盘演示不稳经受控实验已定位为机械盘慢写暴露的前端选中态回滚竞态（`web/src/App.tsx`）与测试 `150 ms` 硬等待，而非 Docker 跨盘挂载故障；修复后 `D:` 机械盘仓库根与 `C:` NVMe 均稳定通过（见 [阶段三验收总清单第六节](docs/v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md#六复跑记录按规保留) 与 [ADR-0004](docs/adr/0004-stage3-workspace-and-boundaries.md)）。日常自用仍建议将 `--data-dir` 放在 SSD 以降低落盘延迟。
2. **两阶段 Docker 沙箱耗时**：Windows Docker Desktop 上单次完整 `acquisition -> execution` 两阶段作业含全量资源回收的暖启动中位数约 `49.2 s`，属于多容器隔离固有开销，由后台 Worker 异步执行且不阻塞前台对话（前台首 token p95 保持约 `188 ms`）。
3. **单用户信任边界**：本机自托管部署默认宿主同用户的其他程序受信；若需对抗同机其他进程并发篡改工作区，应迁移至独立低权限 Windows 服务账户与专用 NTFS ACL（详见 [ADR-0004](docs/adr/0004-stage3-workspace-and-boundaries.md)）。

---

## 八、仓库结构、文档索引与参考资料

### 仓库目录结构

```text
aegis-pi/ (branch: v2)
├── src/
│   ├── index.ts                      # 单进程宿主入口（--stage 1|2|3、配对备份/校验/还原、优雅关闭）
│   ├── cli/                          # 只读命令行诊断工具（trace.ts：脱敏单轮耗时树与低缓存命中花费占比）
│   ├── governance/                   # L1 零信任内核：双库迁移、独占锁、两次 CAS、效应、预算三池、凭据/DPAPI、策略、恢复、MCP Pin、13 类扫描、待办与工作回执
│   ├── capabilities/                 # L2 能力层：Path Jail 读写、Docker 工作区与两阶段沙箱、Host Oracle、IMAP/SMTP、记忆/Dreaming、Skills、30s 例程与受控联网
│   ├── runtime/                      # L3 防腐蚀层（全仓唯一 import @earendil-works/pi-*）：Harness、Models、MCP 桥、只读 Code Mode、工具图片边界、唯一提交器、后台 Worker、Shadow Fork、Watchdog
│   └── web/                          # L4 网关：Hono 路由、随机哈希 Cookie/Origin/HTTPS 鉴权、SSE 实时投影、静态产物托管
├── scripts/                          # Windows 前台启动器（start-local.ps1）与后台常驻/停机/复制口令/自启/备份脚本（manage-local.ps1）
├── web/                              # 独立前端工程（Vite 6 + React 19 + Elanor + Tailwind 3.4：四视图 + 操作记录抽屉 + 三类交互卡 + 设置面板）
├── docker/
│   ├── acquisition/                  # 受限联网获取不可变镜像（内网代理与摘要校验）
│   └── execution/                    # 零网络一次性执行不可变镜像
├── tests/                            # 独立假服务与 week1 / week2 / stage2 / ux-next / stage3 验收套件
├── docs/
│   ├── assets/                       # 静态架构矢量图（分层全景 SVG 与运行时控制流 SVG）
│   ├── adr/                          # ADR-0001 至 ADR-0007 架构决议
│   └── v2/                           # 任务书、体验调研、各阶段审计报告与脱敏证据 JSON
├── AGENTS.md                         # 仓库工程红线与分层纪律
└── package.json / package-lock.json  # exact 锁定依赖与完整性记录
```

### 仓库内文档索引

- [文档总索引](docs/README.md)：全部 ADR、任务书、体验调研与各阶段审计报告导航。
- [工程约束（AGENTS.md）](AGENTS.md)：锁定工具链、四层单向依赖、双库分权与阶段边界。
- 架构决议：[ADR-0001](docs/adr/0001-model-path-pi-host-execution.md) · [ADR-0002（v2 迁移与锁版本）](docs/adr/0002-v2-pi-durable-migration.md) · [ADR-0003（预算归属与配对恢复）](docs/adr/0003-week1-budget-attribution-and-paired-recovery.md) · [ADR-0004（阶段三工作区与边界）](docs/adr/0004-stage3-workspace-and-boundaries.md) · [ADR-0005（Elanor 原生前端）](docs/adr/0005-web-elanor-native-ui.md) · [ADR-0006（只读 Code Mode）](docs/adr/0006-read-only-code-mode.md) · [ADR-0007（工具图片持久化边界）](docs/adr/0007-tool-image-persistence-boundary.md)。
- 交付与审计：[阶段三任务书](docs/v2/TASKBOOK-3-STAGE3.md) · [阶段三验收总清单](docs/v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) · [R-14 验收报告](docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) · [后续演进路线与待做清单](docs/v2/POST-STAGE3-ROADMAP.md) · [自用目录结构与工作区指南](docs/v2/SELFUSE-DIRECTORY-AND-WORKSPACE-GUIDE.md) · [阶段二审计报告](docs/v2/stage2-audit/STAGE2-AUDIT-REPORT.md) · [UX-Next 实施方案](docs/v2/UX-NEXT-IMPLEMENTATION-PLAN.md) · [体验参考调研](docs/v2/UX-REFERENCE-RESEARCH.md) · [v1 封存与迁移说明](docs/V1-CLOSURE-AND-V2-MIGRATION.md)。

### 参考资料与设计致谢

以下外部资料为 AegisPi v1/v2 调研与架构选型的重要参考来源（仅作设计启发与威胁模型依据）：

- **运行时与持久状态机**：[Earendil Works: `@earendil-works/pi-durable`](https://github.com/earendil-works/pi/blob/main/packages/durable/README.md)、[How Pi Durable Recovers After a Crash](https://pidurable.com/learn/what-survives-a-crash)、[Node.js Native TypeScript](https://nodejs.org/learn/typescript/run-natively)
- **常驻智能体架构与上下文工程**：[DeepSeek Harness Team: Exploring Super-agent Design](https://offloop.org/learn/exploring-deepseek-super-agent-design) 与 [`dsh-superagent-prototype`](https://github.com/deepseek-ai/dsh-superagent-prototype)、[Anthropic: Building always-on agents](https://claude.com/resources/articles/building-always-on-agents)、[Anthropic: The components of agent memory](https://www.anthropic.com/research/components-of-agent-memory)、[Manus: Context Engineering for AI Agents](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- **行业对比与防腐蚀层实践**：[Ngram: Anatomy of a Modern AI Agent: Muse vs Grok Bot in 2026](https://www.ngram.com/blog/anatomy-of-a-modern-ai-agent)、[xAI Grok Bot](https://x.ai/bot)、[PiBot (Apache-2.0)](https://github.com/w01fb0ss/PiBot)、[GitHub Official `github-mcp-server` v2.1.0](https://github.com/github/github-mcp-server/releases/tag/v2.1.0)
- **安全威胁模型与受控自进化**：[AISec '26: MCP Tool Poisoning in Agentic AI Frameworks (`arXiv:2611.03555v1`)](https://arxiv.org/html/2611.03555v1)、[Safeguard: Hermes Agent Security Analysis](https://safeguard.sh/resources/blog/what-is-hermes-agent-nous-research-self-improving-agent-explained)、[Agentic AI System Course Ch. 21: Self-Evolving Agents](https://github.com/bryanyzhu/agentic-ai-system-course/blob/main/course/zh/21-self-evolving-agents.md)、[MemSkill](https://github.com/ViktorAxelsen/MemSkill)、[CoEvoSkills](https://github.com/Zhang-Henry/CoEvoSkills)
- **工作流与审计体验参照**：[GitHub Actions Monitor Workflows](https://docs.github.com/en/actions/how-tos/monitor-workflows)、[GitHub Organization Audit Log](https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/reviewing-the-audit-log-for-your-organization)、[n8n Execution List & Wait Node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait)、[Windows Task Scheduler `StartWhenAvailable`](https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-startwhenavailable)
