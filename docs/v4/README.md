# AegisPi v4 · 开发与验收

**v4.0.1 已发布。** [发布说明与已知限制](RELEASE-NOTES-4.0.1.md) · [安装](../../README.md#双端快速启动) · [日常使用](GUIDE.md) · [部署维护](OPERATIONS.md) · [全部文档](../README.md)

<a id="next"></a>

## 当前任务

**v4.1.0 本地验收已核账，尚未放行。** 候选 `78bb412` 已修复首发跨视图重试。上一轮 `6f83fbf` 及补测 `f9ead73` 的 Windows 全组按命令合并复验通过，Linux 断网专项 19/19，B04 与正式版一致。见[本地证据与首败](../planning/V4.1.0-GEMINI-REVIEW.md#rc-local)和[交付清单](../planning/V4.1.0-IMPLEMENTATION.md#status)。GEM-017、031、037 暂缓。

[独立复审与隔离操作](../planning/V4.1.0-GEMINI-REVIEW.md#rc-independent)已通过。按裁决保留交接边界，未确认事项用「待决」。§8.2 已签收 3/4。[草稿 PR #9](https://github.com/NorthAdb/AegisPi/pull/9) 正在验收。首轮暴露旧库测试夹具不兼容和 Linux Watchdog 超限，见[双端 CI 记录](../planning/V4.1.0-GEMINI-REVIEW.md#rc-ci)。见[候选说明](RELEASE-NOTES-4.1.0.md)、[实施任务书 §8](../planning/V4.1.0-IMPLEMENTATION.md)及 [ADR-0024](../adr/0024-project-context-and-usage.md)。历史取舍见[设计讨论记录](../planning/V4.1.0-DESIGN-NOTES.md)。

### 修改前

1. 在仓库根目录执行 `git status -sb`，从 `v4` 建独立分支。先查[工程约束](../../AGENTS.md)、[架构与代码入口](ARCHITECTURE.md)、[决策索引](../README.md#架构决策)与[开发手册](DEVELOPMENT.md)。
2. 按[安装说明](../../README.md#双端快速启动)准备锁定工具链与两套依赖。开发分支治理库 [v25](../adr/0024-project-context-and-usage.md)，发行对照 v4.0.1 使用 v24，均为 Pi SDK 1.10.0。开发只用隔离实例，升级与回退见 [ADR-0019](../adr/0019-pi-sdk-upgrade.md)。
3. 从[测试目录](../../tests/README.md)选择对应回归，提交前核对[通用门禁](DEVELOPMENT.md#gates)。区分本地与 CI、合成与真实、首败与重试，提交脱敏证据。

## 按功能查开发与验收

先用[架构图和源码入口](ARCHITECTURE.md)确认谁负责鉴权、执行和持久化。下表中的编号用于查找回归用例，开发顺序由当轮确认的范围决定。

| 改动涉及 | 实现约束与反例 | 验收编号 |
|---|---|---|
| 身份、数据来源、撤权与双库恢复 | [授权与来源](DEVELOPMENT.md#access) · [存储与迁移](DEVELOPMENT.md#storage) | G01、G03、H04 |
| 对话、模型出口、费用与中断 | [请求与恢复](DEVELOPMENT.md#conversation) · [运行时决议](../README.md#运行时模型与依赖) | G01～G04 |
| 重现问题、固定输入与计算分母 | [基线与反例](DEVELOPMENT.md#m0) · [计分](DEVELOPMENT.md#scoring) | B01～B04 |
| 找到原文，返回命中窗口 | [检索与定位](DEVELOPMENT.md#m1) | K01～K06 |
| 投递与阅读体验、导航、主题和交互 | [工作台与浏览器](DEVELOPMENT.md#ui) | G05 |
| 新旧依据与 Obsidian 写入 | [知识修订](DEVELOPMENT.md#m2) | E01～E07 |
| 委托范围、恢复与只读报告 | [研究任务](DEVELOPMENT.md#m3) · [接口契约](DEVELOPMENT.md#research-api) | R01～R06 |
| 持续关注、复查与实际收益 | [规则与历史](DEVELOPMENT.md#m4) | H01～H05 |

产品设计见[蓝图](AEGISPI-V4-MASTER-BLUEPRINT.md)，可用[七个演练场景](AEGISPI-V4-MASTER-BLUEPRINT.md#scenarios)理解取舍。真实操作、验收和设计演示各自标明范围。

<a id="m0-results"></a>

## 版本与验收记录

[v4.0.1 验收与限制](RELEASE-NOTES-4.0.1.md#性能与验收) · [冻结检索基线](../../evals/retrieval/frozen-results.json) · [研究合同](../../evals/research/acceptance-contract.json) · [关注合同](../../evals/follow/acceptance-contract.json)

阶段任务书、候选审计、逐轮测试和对照截图保留在 [v4.0.1 标签](https://github.com/NorthAdb/AegisPi/tree/v4.0.1/docs)。本地可用 `git ls-tree -r --name-only v4.0.1 -- docs` 查找，再用 `git show v4.0.1:docs/v4/M3-M4-FINAL-REPORT.md` 阅读。早期设计探索可查 `v4-research-archive`。

后续维护将操作变化写入使用或运维指南，将验收结论与已知限制写入版本说明。临时派工和逐轮日志留在开发记录中。测试仍会读取的输入、架构决策和回退条件继续随代码维护。
