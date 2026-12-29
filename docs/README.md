# AegisPi 文档中心

## v5.0.0 主线

[快速启动](../README.md#双端快速启动) · [安装和登录](planning/V5-INSTALLATION.md#console) · [备份和恢复](planning/V5-INSTALLATION.md#普通重启和恢复) · [本机执行与撤权](planning/V5-INSTALLATION.md#local) · [更新日志](v5/CHANGELOG.md)

[当前工程与模型验收](planning/V5-M8-RESULTS.md#release-checks) · [架构决策](#v5-adrs) · [测试命令](../tests/README.md) · [已知限制](v5/CHANGELOG.md#使用限制)

v5 使用全新数据目录。下方 v4 手册仅供历史查阅。维护 v4 时请使用 [v4 分支](https://github.com/NorthAdb/AegisPi/tree/v4)。

## v5.1 本地开发

[开发版试用说明](planning/V5.1-PREVIEW.md)涵盖桌面配对、学习记录、工程与文件审阅、异常恢复和待办。仅供全新隔离实例使用。

[产品方案](planning/V5.1-PROPOSAL.md) · [实施任务书](planning/V5.1-IMPLEMENTATION.md) · [技术设计与一致性复核](planning/V5.1-REVIEW.md) · [验收矩阵](planning/V5.1-ACCEPTANCE.md)

已在独立分支启动开发。见[实施记录](planning/V5.1-RESULTS.md)和[任务事实与边界](adr/0037-v51-evidence.md)、[桌面认证和前台存活](adr/0038-local-desktop.md)、[发送前恢复和可选记录](adr/0039-limited-recovery-and-learning.md)。正式安装与使用仍以 v5.0.0 为准。

## v4 维护资料

[产品功能全景与使用场景](v4/FEATURES.md) · [版本对比](v4/FEATURES.md#versions) · [本地演示](v4/FEATURES.md#demo) · [面试介绍与证据](v4/FEATURES.md#interview)

**v4.1.0**　[安装](https://github.com/NorthAdb/AegisPi/blob/v4/README.md#双端快速启动) · [更新日志与限制](v4/CHANGELOG.md#v410) · [交付清单](v4/releases/V4.1.0-IMPLEMENTATION.md#status) · [双端 CI 记录](v4/releases/V4.1.0-GEMINI-REVIEW.md#rc-ci)

### 日常使用

| 我想做什么 | 从这里开始 |
| --- | --- |
| 打开已有实例、找登录口令、停止后台服务 | [Windows](v4/OPERATIONS.md#windows) · [Linux](v4/OPERATIONS.md#linux) |
| 接入模型，弄清哪些资料会发出去 | [配置模型和预算](v4/GUIDE.md#models) · [工作区和送模授权](v4/GUIDE.md#资料能送到哪里) |
| 第一次打开控制台 | [四项试用检查](v4/GUIDE.md#trial) |
| 记下项目决定、核对变化、换工具继续 | [项目接续](v4/GUIDE.md#v41-projects) · [本地交接演示](v4/FEATURES.md#demo) |
| 从一条收藏开始 | [投递与早报](v4/GUIDE.md#第一次投递) → [核对修订](v4/GUIDE.md#审阅一条修订) → [搜索 Wiki](v4/GUIDE.md#单独试一次正文搜索) |
| 比较多份资料，跟踪条件变化 | [委托研究](v4/GUIDE.md#research) · [持续关注](v4/GUIDE.md#watch) |
| 解决问题 | [找不到资料、费用或任务异常](v4/GUIDE.md#遇到异常) · [启动、登录和数据目录排查](v4/OPERATIONS.md#trouble) |
| 保护本地数据 | [备份与验证](v4/OPERATIONS.md#backup) · [恢复数据](v4/OPERATIONS.md#restore) · [停用和卸载](v4/OPERATIONS.md#retire) |

## 开发与规划

### v4.1.1 在途撤权维护

[ADR-0026](adr/0026-in-flight-revocation.md) 已实施，[PR #10](https://github.com/NorthAdb/AegisPi/pull/10) 已合入 v4。先看[小型维护任务书](v4/V4.1.1-IMPLEMENTATION.md)和[5A–5C 实证](planning/V5-VALIDATION.md#h9-maintenance)。v5 沿用合并后的原授权合同。

<a id="v5-adrs"></a>

### v5.0 架构裁决与放行条件

**分阶段验收**　[M0–M7 专项记录](planning/V5-IMPLEMENTATION.md#record) · [M7 隔离验收限制](planning/V5-IMPLEMENTATION.md#m7-evidence) · [M7.5 批次](planning/V5-IMPLEMENTATION.md#m75-order) · [双审计编号索引](planning/V5-IMPLEMENTATION.md#audit-map) · [退役范围](planning/V5-IMPLEMENTATION.md#retirement) · [V30](planning/V5-IMPLEMENTATION.md#v30) · [M7.6 通用前台执行](planning/V5-IMPLEMENTATION.md#m76) · [最终候选](planning/V5-IMPLEMENTATION.md#m8)

M6 已在隔离环境验证本机文本读改和 Node 测试，默认委托仍关闭。M7 已通过隔离专项。M7.5 [批 1](planning/V5-IMPLEMENTATION.md#m751-evidence)已完成判定器修订与清理前对照，[批 2](planning/V5-IMPLEMENTATION.md#m752d)已完成当前任务可靠性专项，[批 3、4](planning/V5-IMPLEMENTATION.md#m754)已完成产品退役和全新安装专项。见[安装与恢复](planning/V5-INSTALLATION.md)。[批 5 和 V30 反查](planning/V5-M75-CLOSURE.md)已完成本地签收。[M7.6 最终修正与本地签收](planning/V5-M76-REVIEW.md#m76-final-b)已完成。[M8 六批方案](planning/V5-M8-ACCEPTANCE.md#order)及[授权记录](planning/V5-M8-ACCEPTANCE.md#handoff)已落实到本轮验收。[工程结果](planning/V5-M8-RESULTS.md#engineering)和[真实取样](planning/V5-M8-RESULTS.md#live)分列。见[调整后的 v5.0 验收结论](planning/V5-M8-RESULTS.md#decision)。[Python 真实模型自主复验](planning/V5-PROPOSAL.md#v51-python)未验，移至 v5.1。短时接续和受控时钟用于发行前验证，自然跨周留待发布后补验。

**原方案与前置证据。** [产品愿景](planning/V5-PROPOSAL.md#vision) · [架构图与流程索引](planning/V5-PROPOSAL.md#flows) · [裁决与验收追踪](planning/V5-IMPLEMENTATION.md#trace) · [主方案与五项裁决](planning/V5-PROPOSAL.md#verdict) · [四条长期原则](planning/V5-PROPOSAL.md#principles) · [三组实证与证据边界](planning/V5-VALIDATION.md#evidence-e) · [宿主选型及评审处置](planning/V5-ROUTE-REVIEW.md#outcome)

**2026-12-26　首批四份 ADR 已采纳，M1 已实施 0027 的版本与打开保护。** 当时的发行基线为 v4.1.0。架构以本地 `35dc5e6`（已同步 v4 的 `5318c41`）为起点。M2 提交 `673130c` 按 [AGENTS.md](../AGENTS.md) 使用 Pi 1.12.0 与治理库 v25。M3a 组合升级至 v26，M3b 接入持久选择和原依据，仅在隔离副本验收。后续 0031–0035 在各自范围接替旧条款。下表仅规定 v5 的目标和例外，未授权改锁、迁移、放宽当前策略或发布。

| 决议与责任 | 取舍 | 实施后必须证明 |
|---|---|---|
| [0027 · 宿主、SDK 与执行环境](adr/0027-pi-sdk-and-execution-environment.md) · D1、D5 | AegisPi 唯一主应用，六包直接升 1.12.0，单 Durable，Node 加命令保护，首版不引入 pi-env | H8 目录、费用、凭据及误开保护，H4 双端回收，0026、真实压缩与同构建配对恢复 |
| [0028 · 工作方式与本机信任](adr/0028-work-modes-and-local-trust.md) · D3、D5、D6 | 默认受管、显式本机、隔离模板。单对话一套文件工具，复用认证与四视图 | H2 精确编辑、H4 真实修复与复跑、H9 撤权，冷启动与跨对话切换 |
| [0029 · 计算与工具结果](adr/0029-computation-and-tool-results.md) · D2、D7 | 获准普通前台默认纯计算，统一能力判断，运行中仅状态，结束后返回有界结果 | H3 计算、H5 正常资料与机密、H7 长循环及压缩，H1 独立交付 |
| [0030 · 持续许可与项目接续](adr/0030-project-continuity-and-grants.md) · D3、D4 | M3 治理库 v26，普通背景和目录显式复用，旧许可不升格，沿用 0026 | H6 跨周重启与变更失效，H9 同槽异用、混合来源及崩溃恢复 |
| [0031 · Watchdog](adr/0031-watchdog-latency.md) | 60 对增量延迟，M7 起执行 | 独立判定、物理请求与功能反例 |
| [0032 · 产品退役](adr/0032-v5-product-retirement.md) | 单一装配、四视图、取消档位与旧实验入口 | 未配置受限、旧参数拒绝、实际权限与效果 |
| [0033 · 全新安装](adr/0033-v5-fresh-install.md) | 退出旧版导入及升级门禁 | 当前构建双端备份恢复、错版无损拒绝 |
| [0034 · 模型出口阶段与影子分流](adr/0034-v5-model-retirement.md) | 补充 0032 的冻结文件范围 | 保留原授权、Worker、图片、披露与预算隔离 |
| [0035 · 可信本机通用前台执行与结果披露](adr/0035-trusted-local-execution.md) · D3、D5–D7 | M7.6 已本地签收，最终候选待验。单次监督、连续调用，三项许可分开 | [T2 扩展](planning/V5-IMPLEMENTATION.md#m76-t2)、真实新装入口、诊断检查、停止恢复与 V30 增量复核 |
| [0036 · M8 候选版本](adr/0036-m8-version.md) | 仅项目版本与指纹 | 依赖图不变，重新固定构建 |
| [0037 · v5.1 证据](adr/0037-v51-evidence.md) | 事实与权限 | 实验和产品分列 |
| [0038 · 桌面与前台](adr/0038-local-desktop.md) | 本机独立浏览器、任务发起页 | 不扩大远程权限与会话期限 |
| [0039 · 恢复与学习](adr/0039-limited-recovery-and-learning.md) | 已确认未发送、普通对话 | 重新核权与预留、两项独立选择 |
| [0040 · 5.1.0 候选](adr/0040-v51-candidate.md) | 项目版本和合成远程验证 | 依赖不变，独立构建和草稿 PR |
| [0041 · 本机审阅](adr/0041-local-review.md) | 图片与 Git 两个独立入口 | 仅本人直连、已有读取许可、禁止向模型转交 |

**三个结果逐项放行。** 无 Docker、无 Shell 交付复读正确的四文件报表。显式本机委托后自主发现入口、执行通用命令、诊断并修复，复跑原测试和独立样例。隔周重启后新对话按最新项目事实接续，撤权不复活。缺一项即不按 v5.0 放行。已授权普通流程以零重复确认、零人工代跑为目标。泄露、越权、误覆盖、预算突破、重复副作用、无法控制的进程残留或伪报验证均单独阻断。

**如何取证。** 按[验收设计](planning/V5-PROPOSAL.md#acceptance)固定正反例、留出题、次数、时间与费用上限。独立完成、提示后改正、代跑、正确拒绝、失败和缺测分列。H1 同模型对照与真实任务按[本轮授权](planning/V5-M8-ACCEPTANCE.md#handoff)后置，替身不能代替。最终候选按同一代码树核对[通用门禁](v4/DEVELOPMENT.md#gates)、完整回归、Windows 与 Linux CI、真实浏览器和配对恢复。记录平台、命令、退出码、首败与复验。维护版和隔离探针成绩不计作 v5 验收。

[第五版设计与架构图](planning/V5-PROPOSAL.md#route) · [Web 设想](planning/V5-PROPOSAL.md#web) · [范围](planning/V5-PROPOSAL.md#scope) · [后续规划](planning/V5-PROPOSAL.md#later) · [前置证据](planning/V5-VALIDATION.md#decisions) · [组合验证](planning/V5-VALIDATION.md#h8-adr26) · [三轮评审复核](planning/V5-PROPOSAL.md#review)

**宿主选型评审**　[原始问题](planning/V5-ROUTE-REVIEW.md) · [Gemini](planning/reviews/V5-GEMINI-ROUTE-REVIEW.md) · [Grok Bot](planning/reviews/V5-GROKBOT-ROUTE-REVIEW.md) · [复核与最终取舍](planning/V5-ROUTE-REVIEW.md#outcome)。原始报告保留当时判断，不替代 ADR。

<details>
<summary>三轮 Gemini 独立评审档案</summary>

| 评审对象 | 原始报告与问题编号 |
|---|---|
| 第三版 | [一审](planning/reviews/V5-GEMINI-REVIEW.md) · V5-R01 至 R16 |
| 第四版 | [二审](planning/reviews/V5-GEMINI-REVIEW-2.md) · V5-B01 至 B09 |
| 第五版候选稿 | [三审](planning/reviews/V5-GEMINI-REVIEW-3.md) · 14 项分歧与 V5-C01 至 C03 |

报告中的行号对应各轮评审时的快照。

</details>

### v4.1 维护与发行记录

| 想弄清的问题 | 从这里开始 |
|---|---|
| 当前产品如何工作，代码在哪里 | [系统架构](v4/ARCHITECTURE.md) · [按功能开发与验收](v4/README.md) |
| 如何查回早期范围稿和设计讨论 | [需求编号索引](v4/releases/V4.1.0-IMPLEMENTATION.md#scope-history) |
| v4.1.0 交付了什么、哪些延期、如何验收 | [实施任务书](v4/releases/V4.1.0-IMPLEMENTATION.md#status) · [验收与放行](v4/releases/V4.1.0-IMPLEMENTATION.md#rc-gates) |
| 一条 GEM 意见如何处理、对应哪个提交和反例 | [审计复核与处置](v4/releases/V4.1.0-GEMINI-REVIEW.md) |
| 设计目标和工程取舍 | [产品设计与取舍](v4/AEGISPI-V4-MASTER-BLUEPRINT.md) · [架构决策](#架构决策) |
| 修改前要检查什么 | [仓库约束](../AGENTS.md) · [开发手册](v4/DEVELOPMENT.md) · [测试命令](../tests/README.md) |
| 这版验过什么，还要试什么 | [版本与验收记录](v4/README.md#m0-results) · [真实模型试用与未验证项](v4/releases/V4.1.0-IMPLEMENTATION.md#live-trial) |

## 架构决策

[v5 目标决议 0027–0035](#v5-adrs) 与当前实现分列。下表保留 v4.1.0 及已合并的 0026 基线。v5.0 的替代范围见上表，0032、0033 已按批 3、4 实施。**现行有效**指该领域仍遵循这项决定。**部分被替代**只涉及表中指出的范围。原文保留当时的原因、选项和反例，旧版命令、版本号与一次性实施授权不随之延续。后续变更在新决议中写明替代范围，并更新此表。提案不改变现行规则。

### 运行时、模型与依赖

| 决议 | 适用状态 | 今天如何使用 |
|---|---|---|
| [0019 Pi 升级与成对回退](adr/0019-pi-sdk-upgrade.md) | 版本条款由 0027 接替 | v4 发行基线的 Pi 家族与 chord 锁定 1.10.0。用旧程序验证配对备份，旧版禁止直接打开迁移后的执行库。 |
| [0020 模型出口](adr/0020-model-egress.md) | 现行有效 | 只暴露受控调用与元数据查询。SDK 新增接口不自动开放。 |
| [0008 Pi 适配与宿主数据](adr/0008-v3-runtime-boundary-and-cross-platform-governance.md) | 部分被替代 | 保留适配边界、长期数据归属和跨平台治理。测试路径按 0016，SDK 版本按 0019。 |
| [0010 模型目录与工作台](adr/0010-v3-1-standard-provider-catalog-and-ux-hardening.md) | v4 有效，v5 档位由 0032 接替 | 区分标准档与严格档，核对模型切换和共享事件。出口方法另受 0020 限制。 |
| [0018 私有包版本](adr/0018-private-package-versions.md) | 现行有效 | 包版本跟随产品基线，文中的 4.0.0 是当次变更值。实际构建以提交为准。 |
| [0002 v2 工程迁移](adr/0002-v2-pi-durable-migration.md) | 部分被替代 | 保留原生 TypeScript 与隔离原则。分支切换已结束，Pi 版本按 0019。 |
| [0001 模型请求的归属](adr/0001-model-path-pi-host-execution.md) | 部分被替代 | 容器提议、宿主执行。Pi 1.5.2 与当时的实施状态仅作背景，版本及出口见 0019、0020。 |

### 数据、权限与恢复

| 决议 | 适用状态 | 今天如何使用 |
|---|---|---|
| [0011 Vault 权限](adr/0011-v4-vault-disclosure.md) | 现行有效 | 分开校验本地读取、索引和模型披露。旧许可不能放行仅本地资料。 |
| [0003 预算归属与双库配对](adr/0003-week1-budget-attribution-and-paired-recovery.md) | 现行有效 | 核对任务归属、硬上界和恢复代次。新引擎迁移见 0019，迟到回执见 0022。 |
| [0004 工作区与沙箱](adr/0004-stage3-workspace-and-boundaries.md) | 现行有效 | 冻结输入、隔离可写卷、写入前核验。Windows 路径复核见 0021，性能口径见 0017。 |
| [0006 只读 Code Mode](adr/0006-read-only-code-mode.md) | 现行有效 | 限定启用条件与只读能力。不会给研究任务自动增加工具。 |
| [0007 工具图片校验](adr/0007-tool-image-persistence-boundary.md) | 现行有效 | 检查持久化前的图片边界。 |
| [0022 用量回执与对话等待](adr/0022-budget-and-latency.md) | 现行有效 | 处理未发送、已发未知、可信迟到回执和流式等待。v4.1.0 保留三池金额硬顶。 |
| [0023 Wiki 索引容量](adr/0023-wiki-index-enumeration.md) | 现行有效 | 主题目录单独设限，禁止按部分列表对账或跨请求复用授权。 |
| [0024 项目状态、接续披露与用量归属](adr/0024-project-context-and-usage.md) | v4.1 有效 | 治理库 v25。新发送路径须另验撤权。 |
| [0025 一次性项目原句核对](adr/0025-project-quote-check.md) | v4.1 有效 | 独立确认、原典登记与撤权。 |
| [0026 在途撤权与连续执行](adr/0026-in-flight-revocation.md) | v4.1.1 已合并，未发布 | 补充 0020 的请求级复核。保留现有模型方法，授权依据、工具与恢复要求见[维护任务书](v4/V4.1.1-IMPLEMENTATION.md#acceptance)。 |

### 网页、研究与资料处理

| 决议 | 适用状态 | 今天如何使用 |
|---|---|---|
| [0012 技术文档与隔离摘要](adr/0012-standard-capture.md) | 部分被替代 | 保留扫描和隔离原则。可复核类别见 0013，提取范围按 0014、0015 分入口核对。 |
| [0013 运行时授权与文档提取](adr/0013-pilot-runtime.md) | 现行有效 | 模型热切换、暂停、指定 GitHub 文档和隔离摘要的特例。结合 0014、0015 使用。 |
| [0014 暂停、摘录与数值证据](adr/0014-r04-pilot.md) | 现行有效 | 检查传输属性、历史来源、摘录与数值界限。标题中的 R04 是当轮评审背景。 |
| [0015 主动投递与重新抓取](adr/0015-standard-recapture.md) | 现行有效 | 按入口区分正文范围。重新投递不复用旧授权，不扩展关注或研究权限。 |
| [0021 网页、路径与请求生命周期](adr/0021-joint-review.md) | 现行有效 | 区分传输大小和证据范围，保留地址固定、授权复核及已发未知请求保护。 |

### 界面、测试与性能

| 决议 | 适用状态 | 今天如何使用 |
|---|---|---|
| [0005 Web 界面与可访问性](adr/0005-web-elanor-native-ui.md) | 现行有效 | 连同 v4 补遗使用。改布局时保留可观察行为、主题和键盘操作。 |
| [0009 Docker 测试生命周期](adr/0009-week2-docker-test-lifecycle.md) | 现行有效 | 按本轮标识回收容器和卷，复查残留。现行测试入口见 0016。 |
| [0016 按功能组织测试](adr/0016-functional-test-layout.md) | 旧版门禁按 0033 退出 | 历史合同按原提交核对，当前命令见[测试指南](../tests/README.md)。 |
| [0017 沙箱与 Watchdog 性能](adr/0017-performance-targets.md) | 部分被替代 | 暖沙箱目标及 Watchdog 采样条件保留，v5 M7 起增量上限见 0031。 |
| [0031 Watchdog 配对耗时](adr/0031-watchdog-latency.md) | v5 M7 起有效 | 60 对增量 p50 ≤250 ms、p95 ≤1000 ms，每个会话两次物理请求。 |

## 旧版本与现行校验

旧版蓝图、方向调研、架构图和历次验收可从[发行标签](https://github.com/NorthAdb/AegisPi/tree/v4.0.1/docs)追溯，版本对应关系见[历史安全基线](../README.md#历史安全基线与封存-tag)。本地用 `git ls-tree -r --name-only v4.0.1 -- docs` 查找，再用 `git show v4.0.1:路径` 阅读。

两个旧目录名仍被当前工具使用。调整路径时需同步修改读取端和验证流程。

| 文件 | v4 仍然需要它的原因 |
|---|---|
| [主程序清单](v2/dependency-integrity.json)和[前端清单](v2/web-dependency-integrity.json) | [基础回归](../tests/suites/regression.ts)核对当前两套包清单与锁文件摘要 |
| [固定评测样本](v3/eval-reports/axis-a-live.json) | [计分回归](../evals/cognition/scoring-regression.ts)和[复算示例](v4/examples/verify-axis-a.mjs)核对分支、分母和逐样本结果 |
