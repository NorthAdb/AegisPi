# AegisPi v4.1 · 开发与验收

[功能全景](FEATURES.md) · [使用手册](GUIDE.md) · [部署维护](OPERATIONS.md) · [更新日志](CHANGELOG.md) · [文档中心](../README.md)

<a id="next"></a>

## 当前任务

**v4.1.1（在途撤权安全维护）**　[ADR-0026](../adr/0026-in-flight-revocation.md) · [维护任务书](V4.1.1-IMPLEMENTATION.md#status) · [Codex 审计交接](V4.1.1-GEMINI-HANDOFF.md)。发行基线为 v4.1.0（`57c41cf`）。

**v4.1.0**　[版本说明与限制](CHANGELOG.md#v410) · [交付与验收档案](../planning/V4.1.0-IMPLEMENTATION.md#status) · [PR #9 检查](https://github.com/NorthAdb/AegisPi/pull/9/checks)。[隔离实例试用记录](../planning/V4.1.0-IMPLEMENTATION.md#live-trial)列出真实模型表现、修复与未验证项。试用已停机，取消研究的一笔请求保留费用上界，实际费用待核。

## 修改前

1. 在仓库根目录执行 `git status -sb`，接续任务时核对分支与工作区，新任务从 `v4` 建分支。先查[工程约束](../../AGENTS.md)、[设计取舍](AEGISPI-V4-MASTER-BLUEPRINT.md)、[系统架构](ARCHITECTURE.md)和[决策索引](../README.md#架构决策)。
2. 按[安装说明](../../README.md#双端快速启动)准备锁定工具链与两套依赖。治理库 v25，Pi SDK 1.10.0。开发和测试只用隔离实例。
3. 按[开发手册](DEVELOPMENT.md)选择验收编号，在[测试指南](../../tests/README.md)查命令。提交前核对[通用门禁](DEVELOPMENT.md#gates)，记录平台、版本、提交、命令、退出码、首败与复验，区分本地和 CI、合成与真实。

<a id="m0-results"></a>

## 版本与验收记录

- [交付与延期](../planning/V4.1.0-IMPLEMENTATION.md#status) · [验收门禁](../planning/V4.1.0-IMPLEMENTATION.md#rc-gates) · [39 项审计处置](../planning/V4.1.0-GEMINI-REVIEW.md)
- [本地回归](../planning/V4.1.0-GEMINI-REVIEW.md#rc-local) · [独立复审与隔离操作](../planning/V4.1.0-GEMINI-REVIEW.md#rc-independent) · [双端 CI](../planning/V4.1.0-GEMINI-REVIEW.md#rc-ci)
- [冻结检索基线](../../evals/retrieval/frozen-results.json) · [研究合同](../../evals/research/acceptance-contract.json) · [关注合同](../../evals/follow/acceptance-contract.json) · [历史版本](CHANGELOG.md#history)
