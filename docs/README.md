# AegisPi 文档中心

[产品功能全景与使用场景](v4/FEATURES.md) · [版本对比](v4/FEATURES.md#versions) · [本地演示](v4/FEATURES.md#demo) · [面试介绍与证据](v4/FEATURES.md#interview)

**v4.1.0**　[安装](../README.md#双端快速启动) · [更新日志与限制](v4/CHANGELOG.md#v410) · [交付清单](v4/releases/V4.1.0-IMPLEMENTATION.md#status) · [双端 CI 记录](v4/releases/V4.1.0-GEMINI-REVIEW.md#rc-ci)

## 日常使用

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

[ADR-0026](adr/0026-in-flight-revocation.md) 已实施，[PR #10](https://github.com/NorthAdb/AegisPi/pull/10) 已合入 v4。先看[小型维护任务书](v4/V4.1.1-IMPLEMENTATION.md)和[5A–5C 实证](planning/V5-VALIDATION.md#h9-maintenance)。本次只裁决在途撤权，v5 的 SDK、信任方式和长期授权另议。

### v5 设计与下一步

[第五版总体设计](planning/V5-PROPOSAL.md)已定稿。先看[首版范围](planning/V5-PROPOSAL.md#scope)和[验收设计](planning/V5-PROPOSAL.md#acceptance)，再按[验证与裁决边界](planning/V5-PROPOSAL.md#decision-gates)确定需要的证据。[SDK 兼容性](planning/V5-VALIDATION.md#h8-results)、[本机命令](planning/V5-VALIDATION.md#h4-results)、[文件工具](planning/V5-VALIDATION.md#h2-results)、[授权撤销](planning/V5-VALIDATION.md#h9-results)和[跨版本恢复](planning/V5-VALIDATION.md#h83-results)已有首轮结果，正式 ADR 尚待裁决，现行工程约束仍有效。

下一步按[验证结果与裁决边界](planning/V5-VALIDATION.md#decisions)收敛未决条件，正式裁决后再编写实施任务书。评审意见的最终取舍见[逐项复核](planning/V5-PROPOSAL.md#review)。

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

下表以 v4.1.0 为准。**现行有效**指该领域仍遵循这项决定。**部分被替代**只涉及表中指出的范围。原文保留当时的原因、选项和反例，旧版命令、版本号与一次性实施授权不随之延续。后续变更在新决议中写明替代范围，并更新此表。提案不改变现行规则。

### 运行时、模型与依赖

| 决议 | 适用状态 | 今天如何使用 |
|---|---|---|
| [0019 Pi 升级与成对回退](adr/0019-pi-sdk-upgrade.md) | 现行有效 | Pi 家族与 chord 锁定 1.10.0。用旧程序验证配对备份，旧版禁止直接打开迁移后的执行库。 |
| [0020 模型出口](adr/0020-model-egress.md) | 现行有效 | 只暴露受控调用与元数据查询。SDK 新增接口不自动开放。 |
| [0008 Pi 适配与宿主数据](adr/0008-v3-runtime-boundary-and-cross-platform-governance.md) | 部分被替代 | 保留适配边界、长期数据归属和跨平台治理。测试路径按 0016，SDK 版本按 0019。 |
| [0010 模型目录与工作台](adr/0010-v3-1-standard-provider-catalog-and-ux-hardening.md) | 现行有效 | 区分标准档与严格档，核对模型切换和共享事件。出口方法另受 0020 限制。 |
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
| [0016 按功能组织测试](adr/0016-functional-test-layout.md) | 现行有效 | 历史合同按原提交核对，当前命令见[测试指南](../tests/README.md)。 |
| [0017 沙箱与 Watchdog 性能](adr/0017-performance-targets.md) | 现行有效 | 分别核对暖沙箱和增量延迟的测量条件。 |

## 旧版本与现行校验

旧版蓝图、方向调研、架构图和历次验收可从[发行标签](https://github.com/NorthAdb/AegisPi/tree/v4.0.1/docs)追溯，版本对应关系见[历史安全基线](../README.md#历史安全基线与封存-tag)。本地用 `git ls-tree -r --name-only v4.0.1 -- docs` 查找，再用 `git show v4.0.1:路径` 阅读。

两个旧目录名仍被当前工具使用。调整路径时需同步修改读取端和验证流程。

| 文件 | v4 仍然需要它的原因 |
|---|---|
| [主程序清单](v2/dependency-integrity.json)和[前端清单](v2/web-dependency-integrity.json) | [基础回归](../tests/suites/regression.ts)核对当前两套包清单与锁文件摘要 |
| [固定评测样本](v3/eval-reports/axis-a-live.json) | [计分回归](../evals/cognition/scoring-regression.ts)和[复算示例](v4/examples/verify-axis-a.mjs)核对分支、分母和逐样本结果 |
