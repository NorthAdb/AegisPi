# AegisPi v5 宿主路线独立评审

终评：以精简后的 AegisPi 作为唯一主应用与日常维护主体（路线 A）。从零与带现有资产两种情况均选 A；情景一与情景二同向。置信度约 73%。加深调研未改推荐，但修正了插件扩展能力的表述。

## 来源

- [https://github.com/NorthAdb/AegisPi/tree/5318c4136f1f5e25889cb20676c161edd94779f3](https://github.com/NorthAdb/AegisPi/tree/5318c4136f1f5e25889cb20676c161edd94779f3)
- [https://github.com/earendil-works/pi/tree/v1.11.0/apps/roam](https://github.com/earendil-works/pi/tree/v1.11.0/apps/roam)
- [https://github.com/earendil-works/pi/tree/v1.12.0/apps/roam](https://github.com/earendil-works/pi/tree/v1.12.0/apps/roam)
- [https://github.com/earendil-works/pi/releases/tag/v1.12.0](https://github.com/earendil-works/pi/releases/tag/v1.12.0)
- [https://earendil.com/posts/pi-roam/](https://earendil.com/posts/pi-roam/)
- [https://news.ycombinator.com/item?id=50993391](https://news.ycombinator.com/item?id=50993391)
- 附件 AegisPi-v5-route-review-35dc5e6.md

## 目录

- 1. 最终推荐与置信度
- 2. Pi Roam 能力与成熟度
- 3. 两条路线架构对比
- 4. 资产保留 / 迁移 / 重写 / 删除
- 5. 过度设计裁决
- 6. 若选路线 B：可行架构
- 7. 投入与两年维护（定性）
- 8. ADR-0027～0030 逐项裁决
- 9. 最易被忽视的风险
- 10. 若由我长期维护
- 11. 会改变结论的证据
- 12. 最多三项补充验证
- 13. 留给维护者的问题
- 14. 加深调研附录
- 证据边界

## 1. 最终推荐与置信度

> **GROK-ROUTE-001 · 推荐路线 A**
>
> 唯一主应用与日常维护主体：精简后的 AegisPi。大量采用上游 Pi SDK（Durable、AI、Codemode、Chord、MCP），删除不再需要的自研通用层与治理剧场；保留记忆、知识库/Wiki、项目接续、研究、主动关注、后台工作与费用硬顶。不把 Pi Roam 作为日常主应用，也不 Fork Roam。置信度约 73%。

GROK-ROUTE-002：谁拥有主应用？AegisPi 宿主拥有会话运行、工作台、长期个人资产与费用/撤权闸门。Pi 上游只作为库被消费。Pi Roam 可作为观察对象与可选参考实现，不承担你的日常维护责任。

GROK-ROUTE-003：为什么另一条更差？路线 B 把日常维护责任交给公开 Alpha 的应用平台。官方原文写明 Windows 构建 experimental、备份与 schedule tasks 仍在 Alpha 缺失清单；而你的主环境是 Windows，并明确需要研究、主动关注与后台工作。同时，固定提交上已有可继续使用的记忆、项目、研究、关注、预算与 Durable hook 级撤权实现；迁到 Roam 要把这些按 Chord facet / HarnessPlugins 合同重接，并长期跟随 target-api 演进。对单人维护者，这是把特色能力变成插件适配税，而不是减少两年维护压力。

| 情景 | 今天从零开始 | 带现有代码和数据 |
| --- | --- | --- |
| 情景一：双方保持同等核心能力与保护结果 | 路线 A 的形态：自建精简 Durable 宿主（不必从 Roam 起步）。理由：个人接续、费用闸与后台工作要由宿主拥有；Roam 当前不能证明同等交付 | 路线 A。已有 request-guard、budget、project-store、memory、research/watch/timers 能减少重建；不能把未验收的 v5 行为算成已交付 |
| 情景二：双方同等舍弃不必要设计，只保留精简个人产品 | 仍选 A 的形态。双方都可放弃多人协作、插件花园、Docker 默认路径与多层审批；剩下的记忆、接续、研究、关注、后台与费用硬顶仍更适合自有宿主 | 路线 A，并同等允许删减。不能只给 A 减负，也不能把研究、主动关注和后台工作从需求里拿掉 |

- **决策对象**：未来两年由谁承担日常主应用、会话运行和升级维护
- **业务代码基准**：5318c4136f1f5e25889cb20676c161edd94779f3；package.json 4.1.0；六包锁 1.10.0；Node 22.23.5
- **上游对照**：v1.11.0（2026-12-22 06:24 HKT）与最新正式版 v1.12.0（2026-12-26 02:51 HKT）
- **沉没成本**：已投入月份不计分。只计未来可复用的行为、数据与迁移损失
- **相对初稿**：推荐不变（仍为 A）。置信度约 70%→约 73%。加深调研修正：第三方插件可通过 HarnessPlugins / thingHarness 挂 Durable beforeTool（有官方 recipe）；beforeProviderRequest 在 apps/roam 无命中，公开 writing-plugins 未教费用闸
- **命名澄清**：附件 ADR-0027 的“路线 B”=升级六包到 1.11.0、单一 Durable、不接 pi-env、不分叉 Roam。不是本页用户路线 B

最强反对意见：Roam 已提供 Web 工作台、会话 Worker、文件/终端/MCP/Markdown，插件生态在 Alpha 首周就很活跃；独立开发者继续维护自有宿主，可能是在追通用平台。这个反对成立于通用会话与工具层——A 应删自研平行工具、改接上游。它不成立于个人知识、项目事实、研究关注与费用边界：这些在固定提交里已有实现，在 Roam 公开产品里没有同等行为证据，而用户明确要它们。

## 2. Pi Roam 最新实际能力与成熟度

官方定位是公开 Alpha 的 agent platform，建在 Pi Durable 与 Chord 上，与 Pi CLI 是不同产品。博文写明：“Roam does not replace the Pi CLI.” 数据留在自己控制的机器上。多人、角色、远程机器与 Radius 是其产品重点，不是本需求的必要条件。来源：Earendil《Pi Goes Roaming》（2026-12-21）。

| 能力 | 口径 | 证据 |
| --- | --- | --- |
| 发布状态 | 公开 Alpha | 博文：“releasing Pi Roam as a public alpha.” |
| 会话 / Worker / Durable 恢复 | 产品内已有 | plugins/runner：每会话一进程；空闲约 5 分钟停；崩溃退避恢复。harness/runtime.ts：Worker 上跑 Durable |
| 内置插件集 | v1.11.0 与 v1.12.0 同套目录 | 含 coding、files、terminals、mcp、markdown-documents、secrets、sessions、backup、preferences、environments 等约 40+ 插件名 |
| 第三方插件 | 有编写/安装/热更新路径；生态已起步但不稳定 | writing-plugins.md；X 上有人报告 18 个插件、awesome-pi-roam 扫描。target-api.md 写明部分内容“is to be built or changed” |
| Durable Extension 接入 | 机制存在；文档深度有限 | HarnessPlugins 聚合 Extension[]（compose.ts）。官方 recipe rc-approvals 用 thingHarness + beforeTool 做 bash 审批。apps/roam 内 beforeProviderRequest 代码搜索 0 命中 |
| 备份 | 代码在库，用户尚不能打开 | backup README：coming soon / 关闭时开关只读。博文列 store backups 为 Alpha 待补 |
| 定时任务 | 官方列为 Alpha 缺失 | 博文：“sandboxes, the ability to store backups, schedule tasks” |
| 沙箱 | 尚未交付 | 博文：Agents full access；Roles 只管 Roam things，不管 shell。无沙箱不构成对你的否决（你接受账户级执行），只在与仍要保留的费用/资料保护冲突时计入 |
| Windows | 官方 experimental | 博文原文。用户主环境是 Windows——这是路线 B 的硬摩擦，不是风格偏好 |
| Linux | 无桌面应用，可用 Web | 博文。AegisPi 验证记录以 WSL 为主，原生 Linux 放行仍开放 |
| Node | Roam engines ≥ 26.15.1（v1.12.0 package.json） | AegisPi 锁 Node 22.23.5。迁移要单独处理运行时 |
| v1.12.0 相对 v1.11.0 | 正式版，以修复为主 | Radius MCP 文案、登录错误文案、semver ReDoS、bash 超时计时。未见改变宿主选择的新平台能力 |
| 发布节奏 | 近两月正式版约每周一级 | v1.2.0（10-12）…v1.12.0（12-25）。Roam 随 monorepo 发布，平台面仍 Alpha |
| pi-env | 远程 ExecutionEnv（多经 SSH） | packages/env/README：工具在远端跑，Durable/存储/凭据留本地。不是费用闸，也不是派发前 Job 证明。AegisPi 固定提交未直接依赖 pi-env；ADR-0027 也不引入 |
| pi-codemode | 脚本沙箱执行库 | QuickJS/worker 级脚本隔离，不是宿主机沙箱。AegisPi 已依赖 pi-codemode 1.10.0 |

> **对个人独立开发者**
>
> Roam 适合观察 Web 工作台、会话进程与插件拆分。当作 Windows 主用的日常宿主，当前摩擦来自 Alpha、Windows experimental、备份未开放、定时任务缺失，以及插件合同仍在演进。社区插件热度（主题、Kanban、system map、marketplace）证明扩展故事成立，但不替代上述官方缺口。

社区一手：HN 帖（约 911 分 / 263 评）中维护者强调 sandboxing 对多人必要、计划中；CLI 与 Roam 配置尚不兼容。X 上 @mitsuhiko 称 Roam 更像 agent 的操作系统、原生多人；@badlogicgames 与社区演示插件自举。Discord 本轮未能读取。

## 3. 两条路线架构对比

共同任务仍是附件第 01 部分三项：四文件对账、修复自己的项目、一周后再继续。用户另外明确要研究、主动关注、后台工作，以及本地 Markdown / Obsidian / 知识库。AegisPi 实验通过 ≠ Roam 做不到；Roam 有插件名 ≠ 行为等价。

| 维度 | 路线 A · AegisPi 宿主 | 路线 B · Roam 宿主 | 判断 |
| --- | --- | --- | --- |
| 主应用归属 | 自有 Web/CLI + Durable 会话 | pi-roam 日常会话与工作台；个人能力走插件 | 必须二选一。推荐 A |
| 通用 Agent 能力 | Harness 已用 Durable；固定源码未见接入原生 read/edit/bash 工厂作产品默认 | 内置 coding/files/terminals/mcp | 通用层 B 更完整。A 应改用上游工具 |
| 费用与在途撤权 | request-guard.ts + budget.ts + Durable Generation/Tool hooks 已接线 | 可用 HarnessPlugins/beforeTool（有 recipe）。beforeProviderRequest 费用闸未在 Roam 层实证 | A 已有宿主级实现。B 需重做并证明发送前能拦住 |
| 项目接续 | project-store 有 progress/pending/next；project-context 当前只带入已确认 constraint/decision | 无同等项目事实模型的产品证据 | 设计与数据在 A；两边都未完成“一周后再继续”产品验收 |
| 记忆 / Wiki / Obsidian | memory/store、wiki-*、vault 相关模块存在 | markdown-documents 等；无同等个人记忆治理证据 | 差异化在 A |
| 研究 / 关注 / 后台 | research-runtime、watch-runtime、background-workers、timers/routines 存在 | 官方 schedule tasks 仍缺 | 用户硬需求。B 在官方缺口上更痛 |
| Windows / Linux | 已有 Windows+WSL 验证记录；原生 Linux 仍开放 | Windows experimental；Linux Web-only 桌面 | 对你，A 摩擦更小 |
| 安全模型 | 可大胆删零信任剧场；保留费用硬顶与资料出口控制 | 账户级 yolo + Roam 内 RBAC；宿主机无沙箱 | 与你的信任声明兼容；不等于可以不要费用闸 |

## 4. 资产保留 / 迁移 / 重写 / 删除

| 处置 | 对象 | 理由 |
| --- | --- | --- |
| 保留（宿主拥有） | governance/project-store、memory/store、research/*、watch/*、budget、request-guard、background-workers、timers | 直接服务用户硬需求；已在固定提交落地 |
| 保留但瘦身 | Web 工作台（src/web）、Persona、Vault 绑定、审计必要字段 | 自用界面可丑，但不能把资产控制权交出去 |
| 迁移/升级 | 六包 1.10.0 → 1.11.0（ADR-0027）；接入上游 NodeExecutionEnv + 原生文件/命令工具 | H8 支持升级兼容；H2/H4 支持原生工具方向 |
| 重写（薄适配） | 命令生命周期（Windows Job Object）、文件工具边界、project-context 补齐 progress/next | 验证已指出缺口；属于宿主薄层，不是第二套 SDK |
| 删除/停用 | 默认 Docker 沙箱路径当主路径、多层审批剧场、为“通用零信任”服务的重复封装、与上游平行的工具实现、过早的泛记忆自动归纳 | 沉没成本不保护它们；删前说清失去什么（见第 5 节） |
| 观察不迁入 | Pi Roam 应用本体、Radius 多人、插件花园作为主依赖 | 不是两年维护主体 |

GROK-ROUTE-004：现有资产能减少的未来工作——主要是个人数据模型与闸门语义（项目条目、记忆版本/墓碑、预算账户、请求权威绑定、研究/关注运行时）。它们不能减少的工作——通用 coding UX、漂亮多人协作、插件热更新平台。后者本就不该再自研。

## 5. 过度设计裁决

### 复杂零信任与多层审批

建议大幅删除默认强制路径。失去：对不可信多租户的教条式隔离叙事。真实风险：本机账户级执行本来就能摸到凭据与文件；用流程制造安全感是假安全感。保留：显式委托、可撤权、费用硬顶。

### 模型费用治理

不建议删核心硬顶与发送前复核。失去硬顶后的真实风险：失控账单与撤权后仍继续打模型。可删：过度精细的多池剧场、与用户无感的影子会计展示。

### 多数据库与恢复机制

治理库与 Durable 会话库分离可保留为最小必要；反对再加第三套“通用审计重放平台”。删复杂恢复编排会失去：少见灾难下的一键神话；真实风险有限，若有配对备份即可。

### 自研工具封装

与上游 read/edit/bash 平行的封装应删除或降为薄代理。失去：对字节级编辑的部分历史定制。真实风险：短期回归，换长期少维护。

### Docker 与本机执行边界

Docker 不应再是默认主路径。失去：目录级隔离叙事。真实风险：同账户越界——你已声明接受。隔离档可作可选，不作首版阻塞。

### 历史兼容与产品功能膨胀

大胆砍未验证的泛记忆自动配对、跨模型信任组、首版不需要的邮件/GitHub 写路径复杂度。失去：远期想象中的“什么都能管”。真实风险：产品面过大导致永远到不了三项验收。

## 6. 若选路线 B：可行架构

即使不推荐，仍应说清 B 怎样才算诚实实现，避免“装个 Roam 再慢慢想”的空话。

1. 主应用：官方 pi-roam（不 Fork 核心）。数据目录按官方 data.md 管理；接受 Node ≥ 26 与 Windows experimental。
2. 个人资产插件：独立仓库，facet 拆 server/worker/web；用 Things/文档存记忆与项目事实，或旁路本地 SQLite 服务——须写明数据归属与导出。
3. 闸门：优先 HarnessPlugins / thingHarness 贡献 Durable Extension；工具闸用 beforeTool（rc-approvals 模式）。发送前费用闸若要用 beforeProviderRequest，须先做补充验证证明 Roam 会话路径会调用到该 hook。
4. 后台：在官方 schedule tasks 交付前，自建外部调度器唤醒 Roam/插件——这会把“少维护”部分打回原形。
5. 明确禁止：为接特色能力而长期 Fork apps/roam；禁止把 AegisPi 整宿主藏进插件却仍维护两套主应用。

GROK-ROUTE-005：关键扩展接口（源码实证）——HarnessPlugins（Extension[] 聚合）、thingHarness 部件 hooks、UI registries（ui-extension-points.md）、plugin apply/reload（applying.ts：插件可热更新；改 base/src 需 restart）。公开资料未完整披露的：第三方稳定接管 beforeProviderRequest 的端到端合同、官方定时任务 API、生产级备份打开条件。

## 7. 投入与两年维护（定性）

| 阶段 | 路线 A | 路线 B |
| --- | --- | --- |
| 初期 | 升级 SDK、接原生工具、补 project-context、砍治理剧场、三项验收 | 安装 Roam、迁数据模型、重写特色为插件、证明闸门、自建调度填坑 |
| 一年内 | 追 Pi Durable/AI 小版本；自有 Web 小步改；特色能力按使用迭代 | 追 Roam Alpha→Beta 的 breaking 变更；插件与 target-api 适配；Windows 成熟度不确定 |
| 两年后单人压力 | 压力在特色产品是否仍值得；通用层已外包给 SDK | 压力在平台升级税 + 插件合同 + 官方是否吞掉你的差异化 |

GROK-ROUTE-006：未做迁移实验，故不编造人天。定性判断：对你这种“已有特色宿主资产、Windows 主用、要后台与费用闸”的画像，A 的两年期望维护更可控；B 的初期看似省掉工作台，却把不确定性堆进平台成熟度与插件适配。

## 8. ADR-0027～0030 逐项裁决

| ADR | 裁决 | 说明 |
| --- | --- | --- |
| 0027 SDK/执行环境 | 支持（作为路线 A 内决议） | 升 1.11.0、单一 Durable、不引入 pi-env、不分叉 Roam——与本评审用户路线 A 一致。H8/H4 证据方向支持。注意：其文中“路线 B”≠ 用户路线 B。 |
| 0028 本机信任与保证范围 | 支持方向，要求产品文案诚实 | 与用户“愿意信任账户级执行”一致。删除零信任剧场后，必须写清：不能承诺目录级无法逃逸。 |
| 0029 纯计算对账 / Code Mode | 支持设计，未验收 | QuickJS 无 Docker 无本机命令的对账方向合理。H3 仍缺测，不能当已交付。Roam 有 codemode 不等于有同等对账行为。 |
| 0030 项目背景与持续授权 | 支持留在 AegisPi 宿主 | 项目事实与授权绑定是差异化核心。不建议改由 Roam 插件首发实现；若未来官方提供稳定项目模型再评估卸载。 |

## 9. 最易被忽视的风险

### 路线 A 易忽风险

- 通用层追赶幻觉：删工具封装不彻底，两年后仍在维护平行 read/bash。
- Web 工作台债务：自有 UI 变舒适度陷阱，吸走本该花在接续/研究上的时间。
- 验收拖延：三项代表任务迟迟不封闭，架构决议空转。

### 路线 B 易忽风险

- Windows Alpha 税：主环境建立在官方标 experimental 的构建上，问题会表现为偶发不可用而非清晰报错。
- 后台缺口外置化：schedule 未交付时用外部 cron 补，表面上用了 Roam，实际仍维护调度宿主。
- 插件合同漂移：target-api 明示待建/会变；特色越深，升级夜越长。
- 闸门误判：有 beforeTool recipe 不等于已有发送前费用硬顶；撤权后仍计费是静默伤害。

## 10. 若由我长期维护

GROK-ROUTE-007：若由我独立开发并维护两年，我会选路线 A：把 AegisPi 收成“个人 Durable 宿主 + 硬需求模块”，通用执行尽量交给上游 SDK/工具，不做 Roam Fork，不把 Roam 当日常壳。我会给自己设硬停条件：若三项验收 90 天内无闭环，就砍功能面而不是扩平台；若上游 Roam 在 Windows 稳定、开放备份与调度，并且插件合同能干净承接费用闸与项目事实，再重新评估卸载宿主——那是切换条件，不是现在的默认路径。

## 11. 会改变结论的证据

- GROK-ROUTE-008：官方宣告 Windows 退出 experimental，且有可复核的日常稳定性证据。
- GROK-ROUTE-009：备份可用户开启 + 一等公民 schedule/timer API 进入正式发布说明（非博文愿望清单）。
- GROK-ROUTE-010：公开、稳定的第三方文档证明 beforeProviderRequest（或等价发送前钩子）在 Roam 会话路径可拦截计费请求，并有撤权后零发送的复现。
- GROK-ROUTE-011：出现可迁移的项目事实/记忆模型，使 AegisPi 数据可无损导出并在 Roam 插件中保持同一行为反例集。
- 反向：若 A 在接上游工具后仍无法完成三项验收，而 B 的最小插件原型用更少维护通过同等反例，则改选 B。

## 12. 最多三项补充验证

1. GROK-ROUTE-012（B 翻转关键）：在 Windows 上安装正式版 Roam，跑通会话 + 第三方/自写插件挂 beforeTool；再尝试 GenerationHooks.beforeProviderRequest 是否能在真实发送前拦截。失败则 B 的费用闸假设不成立。
2. GROK-ROUTE-013（A 减负关键）：在 AegisPi 接上游原生文件/命令工具后，复跑附件对账与项目修复反例，确认可删除平行封装。
3. GROK-ROUTE-014（需求闭环）：只做“一周后再继续”的最小产品验收——重启后新会话取得最新目标/决定/进展/下一步，含换项目与撤销再授权反例。

这三项是判定方法，不是要求本轮执行。当前证据已足够给出投资方向；真正可能翻转 A→B 的是第 12 项组合结果，而不是更多纸面比较。

## 13. 留给维护者的问题

- GROK-ROUTE-020：你是否接受把“多人协作 / 插件花园 / 漂亮工作台”明确降为非目标，以避免路线 A 变相做成山寨 Roam？
- GROK-ROUTE-021：费用硬顶与在途撤权是否仍是不可谈判项？若否，路线 B 的吸引力上升，但需书面接受失控账单风险。
- GROK-ROUTE-022：若官方日后内置稳定的备份、调度与项目接续，你希望个人模块可整体卸载，还是坚持自有主应用？
- GROK-ROUTE-023：原生 Linux 放行是否必须，还是可先以 WSL 为过渡证据？

## 14. 加深调研附录（本轮新证据）

事实 / 推断 / 缺口分开写，供其他工程师复核。

| 类型 | 内容 | 来源 |
| --- | --- | --- |
| 事实 | 最新正式版 v1.12.0；相对 v1.11.0 无平台级新能力 | GitHub Releases |
| 事实 | Roam package.json engines Node ≥ 26.15.1；依赖 chord/durable/ai/codemode/env/mcp 等 | apps/roam/package.json @ v1.12.0 |
| 事实 | HarnessPlugins 聚合多插件 Extension；rc-approvals 用 beforeTool 闸 bash | compose.ts；docs/recipes/rc-approvals/worker.ts |
| 事实 | apps/roam 内 beforeProviderRequest 代码搜索 0 命中 | GitHub search_code |
| 事实 | 官方博文：Alpha；无沙箱；Windows experimental；缺备份与 schedule tasks | earendil.com/posts/pi-roam |
| 事实 | AegisPi @5318c41 依赖六包 1.10.0；src 含 memory/project/research/watch/budget/request-guard/timers/wiki | package.json + git tree |
| 事实 | AegisPi request-guard / aegis-policy 直接使用 pi-durable 的 defineExtension + hook(GenerationTask/ToolTask) | src/runtime/pi-sdk/request-guard.ts 等 |
| 事实 | pi-env 是远程 ExecutionEnv，不是本机沙箱/费用闸 | packages/env/README.md |
| 事实 | 插件生态有公开活动（多人发插件、awesome 列表） | X search 2026-12-15 后 |
| 推断 | 第三方插件原则上可挂 Durable hooks，但费用级发送前闸尚未被 Roam 文档/示例证明 | 由 HarnessPlugins + Durable README 合成；标为推断 |
| 推断 | 对 Windows 主用且要后台的个人用户，A 的两年维护方差低于 B | 综合成熟度与资产迁移；非测量值 |
| 缺口 | 未在 Windows/Linux 实装 Roam；未读 Discord；未做迁移实验；H1/H3/H5–H7 产品验收仍缺；原生 Linux ≠ WSL | 本轮边界 |

## 证据边界与独立性声明

本评审独立于 Gemini 与既有 ADR 投票：附件 ADR 只作证据与待裁决对象。完整阅读附件需求/验证/ADR/v5 设计相关章节；加深轮次新读了 Roam v1.12.0 的 harness/compose/recipe/backup/runner/env/codemode/durable hooks、AegisPi 固定提交树与关键实现文件、Releases 节奏、官方博文、HN，以及 X 维护者/社区帖。

未执行附件命令；未修改任何仓库；未操作正式实例；未做迁移实验；未调用付费外部模型。Discord 未读。Page 为终评稿，不是“再等一轮评审”的草稿；若未来翻转，只应被第 11–12 节所列证据触发。

评审边界：只做研究与公开资料核对；仓库未被修改。
