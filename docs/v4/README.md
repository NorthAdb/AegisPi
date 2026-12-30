# AegisPi v4.1 · 开发与验收

[功能全景](FEATURES.md) · [使用手册](GUIDE.md) · [部署维护](OPERATIONS.md) · [更新日志](CHANGELOG.md) · [文档中心](../README.md)

<a id="next"></a>

## 当前任务

本目录保留 v4 手册与历史验收。维护请使用 [v4 分支](https://github.com/NorthAdb/AegisPi/tree/v4)。v5.1 开发直接看[当前任务](../planning/V5.1-IMPLEMENTATION.md#s0)，v5.0 发行记录查[研发档案](../v5/archive/README.md)。

[设计](AEGISPI-V4-MASTER-BLUEPRINT.md) · [架构](ARCHITECTURE.md) · [开发手册](DEVELOPMENT.md) · [测试入口](../../tests/README.md) · [历史审计](releases/V4.1.0-GEMINI-REVIEW.md)

**v4.1.1 独立维护**　[在途撤权 ADR-0026](../adr/0026-in-flight-revocation.md) 已采纳。[维护任务书](V4.1.1-IMPLEMENTATION.md)列出[三批实施](V4.1.1-IMPLEMENTATION.md#batches)与[验收矩阵](V4.1.1-IMPLEMENTATION.md#acceptance)。[原始交接记录](V4.1.1-GEMINI-HANDOFF.md)保留审计前状态。[PR #10](https://github.com/NorthAdb/AegisPi/pull/10) 已合入 v4，v4 系列发行基线仍为 v4.1.0。

**v4.1.0 已发布**　[版本说明与限制](CHANGELOG.md#v410) · [交付与验收档案](releases/V4.1.0-IMPLEMENTATION.md#status) · [PR #9 检查](https://github.com/NorthAdb/AegisPi/pull/9/checks)。[隔离实例试用记录](releases/V4.1.0-IMPLEMENTATION.md#live-trial)列出真实模型表现、修复与未验证项。试用已停机，取消研究的一笔请求保留费用上界，实际费用待核。

## 修改前

1. 在仓库根目录执行 `git status -sb`，接续任务时核对分支与工作区，新的 v4 维护任务从 `v4` 建分支。先查[工程约束](../../AGENTS.md)、[设计取舍](AEGISPI-V4-MASTER-BLUEPRINT.md)、[系统架构](ARCHITECTURE.md)和[决策索引](../README.md#架构决策)。
2. 按[安装说明](https://github.com/NorthAdb/AegisPi/blob/v4/README.md#双端快速启动)准备锁定工具链与两套依赖。治理库 v25，v4.1 发行基线使用 Pi SDK 1.10.0。开发和测试只用隔离实例。
3. 按[开发手册](DEVELOPMENT.md)选择验收编号，在[测试指南](../../tests/README.md)查命令。提交前核对[通用门禁](DEVELOPMENT.md#gates)，记录平台、版本、提交、命令、退出码、首败与复验，区分本地和 CI、合成与真实。

<a id="m0-results"></a>

## 版本与验收记录

- [交付与延期](releases/V4.1.0-IMPLEMENTATION.md#status) · [验收门禁](releases/V4.1.0-IMPLEMENTATION.md#rc-gates) · [39 项审计处置](releases/V4.1.0-GEMINI-REVIEW.md)
- [本地回归](releases/V4.1.0-GEMINI-REVIEW.md#rc-local) · [独立复审与隔离操作](releases/V4.1.0-GEMINI-REVIEW.md#rc-independent) · [双端 CI](releases/V4.1.0-GEMINI-REVIEW.md#rc-ci)
- [冻结检索基线](../../evals/retrieval/frozen-results.json) · [研究合同](../../evals/research/acceptance-contract.json) · [关注合同](../../evals/follow/acceptance-contract.json) · [历史版本](CHANGELOG.md#history)
