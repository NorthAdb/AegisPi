# AegisPi v4.1 · 开发与验收

[功能全景](FEATURES.md) · [使用手册](GUIDE.md) · [部署维护](OPERATIONS.md) · [更新日志](CHANGELOG.md) · [文档中心](../README.md)

<a id="next"></a>

## 当前任务

**在 v5 分支接手时**，先看[任务书](../planning/V5-IMPLEMENTATION.md)和[当前证据](../planning/V5-IMPLEMENTATION.md#record)。[M3a](../planning/V5-IMPLEMENTATION.md#m3a-evidence) 与 [M3b](../planning/V5-IMPLEMENTATION.md#m3b-evidence) 已完成内部专项，[M4](../planning/V5-IMPLEMENTATION.md#m4-evidence) 已接入工具复核和标准档普通项目背景。[M5 隔离候选](../planning/V5-IMPLEMENTATION.md#m5-evidence)接入受管目录与纯计算。[M6](../planning/V5-IMPLEMENTATION.md#m6-evidence)在隔离范围内验证原生读改和 Node 测试，默认本机委托仍关闭。[M7 隔离验证](../planning/V5-IMPLEMENTATION.md#m7-evidence)已通过受管打开、恢复与长任务控制专项验收。真实浏览器补验另列，[M7.5 批 0](../planning/V5-IMPLEMENTATION.md#m75)已定范围，[批 1 判定器与复现](../planning/V5-IMPLEMENTATION.md#m751-evidence)已完成清理前对照，[批 2](../planning/V5-IMPLEMENTATION.md#m752d)已完成当前任务可靠性专项，[批 3、4](../planning/V5-IMPLEMENTATION.md#m754)已完成退役和新装专项。[批 5 与批 6](../planning/V5-M75-CLOSURE.md)已完成，V30 本地签收。[M7.6](../planning/V5-IMPLEMENTATION.md#m76) 批 0 已采纳 [0035](../adr/0035-trusted-local-execution.md)，下一步为[批 1 通用前台执行](../planning/V5-IMPLEMENTATION.md#m76-order)，待开发授权。M8 未开始。[0032](../adr/0032-v5-product-retirement.md) 和 [0033](../adr/0033-v5-fresh-install.md) 决定单一运行入口、全新安装及同构建恢复。当前命令见[安装指南](../planning/V5-INSTALLATION.md)。M4–M7 按[Pi 与宿主分工](../planning/V5-IMPLEMENTATION.md#pi-ownership)当批接替，M7.5 复核[全仓清单](../planning/V5-IMPLEMENTATION.md#cost-map)和[退出计划](../planning/V5-IMPLEMENTATION.md#retirement)，M8 签收最终代码树。

**v4.1.1 独立维护**　[在途撤权 ADR-0026](../adr/0026-in-flight-revocation.md) 已采纳。[维护任务书](V4.1.1-IMPLEMENTATION.md)列出[三批实施](V4.1.1-IMPLEMENTATION.md#batches)与[验收矩阵](V4.1.1-IMPLEMENTATION.md#acceptance)。[原始交接记录](V4.1.1-GEMINI-HANDOFF.md)保留审计前状态。[PR #10](https://github.com/NorthAdb/AegisPi/pull/10) 已合入 v4，发行基线仍为 v4.1.0。

**v5 设计与前置证据。** [愿景与流程](../planning/V5-PROPOSAL.md#flows)说明工作路径。[五项裁决与长期原则](../planning/V5-PROPOSAL.md#verdict)确定 AegisPi 为唯一主应用，六包已升至 1.12.0，首版不加 pi-env。见[v5 ADR 与共同放行条件](../README.md#v5-adrs)、[Web 设想](../planning/V5-PROPOSAL.md#web)、[选型复核](../planning/V5-ROUTE-REVIEW.md#outcome)和 [E1–E3 实证](../planning/V5-VALIDATION.md#evidence-e)。下文仍记录 v4.1 的开发与验收基线，v5 分支按 [ADR-0027](../adr/0027-pi-sdk-and-execution-environment.md) 锁定 1.12.0。

**v4.1.0 已发布**　[版本说明与限制](CHANGELOG.md#v410) · [交付与验收档案](releases/V4.1.0-IMPLEMENTATION.md#status) · [PR #9 检查](https://github.com/NorthAdb/AegisPi/pull/9/checks)。[隔离实例试用记录](releases/V4.1.0-IMPLEMENTATION.md#live-trial)列出真实模型表现、修复与未验证项。试用已停机，取消研究的一笔请求保留费用上界，实际费用待核。

## 修改前

1. 在仓库根目录执行 `git status -sb`，接续任务时核对分支与工作区，新的 v4 维护任务从 `v4` 建分支。先查[工程约束](../../AGENTS.md)、[设计取舍](AEGISPI-V4-MASTER-BLUEPRINT.md)、[系统架构](ARCHITECTURE.md)和[决策索引](../README.md#架构决策)。
2. 按[安装说明](../../README.md#双端快速启动)准备锁定工具链与两套依赖。治理库 v25，v4.1 发行基线使用 Pi SDK 1.10.0。开发和测试只用隔离实例。
3. 按[开发手册](DEVELOPMENT.md)选择验收编号，在[测试指南](../../tests/README.md)查命令。提交前核对[通用门禁](DEVELOPMENT.md#gates)，记录平台、版本、提交、命令、退出码、首败与复验，区分本地和 CI、合成与真实。

<a id="m0-results"></a>

## 版本与验收记录

- [交付与延期](releases/V4.1.0-IMPLEMENTATION.md#status) · [验收门禁](releases/V4.1.0-IMPLEMENTATION.md#rc-gates) · [39 项审计处置](releases/V4.1.0-GEMINI-REVIEW.md)
- [本地回归](releases/V4.1.0-GEMINI-REVIEW.md#rc-local) · [独立复审与隔离操作](releases/V4.1.0-GEMINI-REVIEW.md#rc-independent) · [双端 CI](releases/V4.1.0-GEMINI-REVIEW.md#rc-ci)
- [冻结检索基线](../../evals/retrieval/frozen-results.json) · [研究合同](../../evals/research/acceptance-contract.json) · [关注合同](../../evals/follow/acceptance-contract.json) · [历史版本](CHANGELOG.md#history)
