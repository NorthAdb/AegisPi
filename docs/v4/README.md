# AegisPi v4.1 · 开发与验收

[功能全景](FEATURES.md) · [使用手册](GUIDE.md) · [部署维护](OPERATIONS.md) · [更新日志](CHANGELOG.md) · [文档中心](../README.md)

<a id="next"></a>

## 当前任务

**在 v5 分支接手时**，先看[任务书](../planning/V5-IMPLEMENTATION.md)和 [M8 交接](../planning/V5-M8-ACCEPTANCE.md#handoff)。M0–M7 的[专项记录](../planning/V5-IMPLEMENTATION.md#record)按原时点理解。[M7.5 V30](../planning/V5-M75-CLOSURE.md#v30)与 [M7.6 最终 B1–B3](../planning/V5-M76-REVIEW.md#m76-final-b)已本地签收。当前使用[全新安装与同构建恢复](../planning/V5-INSTALLATION.md)，可信本机按 [0035](../adr/0035-trusted-local-execution.md)默认关闭。[M8 候选](../planning/V5-M8-RESULTS.md)已完成真实模型取样。短时冷开、纠正、项目隔离和受控时钟已核对，[自然跨周](../planning/V5-M8-ACCEPTANCE.md#week)由用户发布后另验。[三项结论](../planning/V5-M8-RESULTS.md#decision)按用户调整后的范围分别记录。Python 真实模型自主复验未验，移至 v5.1。后续核对见 [v5.0.0 发行说明](../v5/CHANGELOG.md)与[最终候选复核](../planning/V5-M8-RESULTS.md#release-checks)。

**v4.1.1 独立维护**　[在途撤权 ADR-0026](../adr/0026-in-flight-revocation.md) 已采纳。[维护任务书](V4.1.1-IMPLEMENTATION.md)列出[三批实施](V4.1.1-IMPLEMENTATION.md#batches)与[验收矩阵](V4.1.1-IMPLEMENTATION.md#acceptance)。[原始交接记录](V4.1.1-GEMINI-HANDOFF.md)保留审计前状态。[PR #10](https://github.com/NorthAdb/AegisPi/pull/10) 已合入 v4，v4 系列发行基线仍为 v4.1.0。

**v5 设计与前置证据。** [愿景与流程](../planning/V5-PROPOSAL.md#flows)说明工作路径。[五项裁决与长期原则](../planning/V5-PROPOSAL.md#verdict)确定 AegisPi 为唯一主应用，六包已升至 1.12.0，首版不加 pi-env。见[v5 ADR 与共同放行条件](../README.md#v5-adrs)、[Web 设想](../planning/V5-PROPOSAL.md#web)、[选型复核](../planning/V5-ROUTE-REVIEW.md#outcome)和 [E1–E3 实证](../planning/V5-VALIDATION.md#evidence-e)。下文仍记录 v4.1 的开发与验收基线，v5 分支按 [ADR-0027](../adr/0027-pi-sdk-and-execution-environment.md) 锁定 1.12.0。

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
