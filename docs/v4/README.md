# AegisPi v4 · 开发与验收

**v4.0.1 已发布。** [发布说明与已知限制](RELEASE-NOTES-4.0.1.md) · [安装](../../README.md#双端快速启动) · [日常使用](GUIDE.md) · [部署维护](OPERATIONS.md) · [全部文档](../README.md)

<a id="next"></a>

## 当前任务

以 v4.0.1 为基线，先归并评审、部署验收和用户反馈中的问题，区分已修复、待复现与新增需求。下一步讨论 v4.1.0 范围，明确优先级、验收标准和回退条件后再分批实施。发布前在隔离环境完成交叉评审和回归。

v4.1.0 发布并完成升级验收后，安排 7～14 天日常使用。自然遇到重复任务时按 [H05](../../evals/follow/README.md) 比较历史上下文的价值，不设数量目标。原始材料仅留本地。

### 修改前

1. 在仓库根目录执行 `git status -sb`，从 `v4` 建独立分支。先查[工程约束](../../AGENTS.md)、[架构与代码入口](ARCHITECTURE.md)、[决策索引](../README.md#架构决策)与[开发手册](DEVELOPMENT.md)。
2. 按[安装说明](../../README.md#双端快速启动)准备锁定工具链与两套依赖。开发使用分支，复现已发布行为使用对应标签。治理库 v24，Pi SDK 1.10.0，升级与回退见 [ADR-0019](../adr/0019-pi-sdk-upgrade.md)。
3. 从[测试目录](../../tests/README.md)选择对应回归，提交前核对[通用门禁](DEVELOPMENT.md#gates)。区分本地与 CI、合成与真实、首败与重试，提交脱敏证据。

## 按手头的任务跳转

| 我在做什么 | 只看这一节 | 验收编号 |
|---|---|---|
| 复现问题，固定评测数据 | [M0 基线与反例](DEVELOPMENT.md#m0) | B01～B04 |
| 找对资料，返回命中原文 | [M1 检索与定位](DEVELOPMENT.md#m1) | K01～K06 |
| 重构全部界面，完成投递与阅读体验 | [M1 收尾 · 前端重构](DEVELOPMENT.md#ui) | G05 单独验收 |
| 对照新旧依据，安全更新 Obsidian | [M2 知识修订](DEVELOPMENT.md#m2) | E01～E07 |
| 委托研究，控制预算和恢复 | [M3 异步研究](DEVELOPMENT.md#m3) | R01～R06 |
| 复查历史决定，验证使用收益 | [M4 持续维护](DEVELOPMENT.md#m4) | H01～H05 |

**共用规则**　[仓库工程约束](../../AGENTS.md) · [授权与来源](DEVELOPMENT.md#access) · [验收计分](DEVELOPMENT.md#scoring)。

**按需打开**　[产品与架构蓝图](AEGISPI-V4-MASTER-BLUEPRINT.md) · [七个演练场景](AEGISPI-V4-MASTER-BLUEPRINT.md#scenarios) · [总审裁决](AEGISPI-V4-MASTER-BLUEPRINT.md#final-review)。


<a id="m0-results"></a>

## 版本与验收记录

[v4.0.1 验收与限制](RELEASE-NOTES-4.0.1.md#性能与验收) · [冻结检索基线](../../evals/retrieval/frozen-results.json) · [研究合同](../../evals/research/acceptance-contract.json) · [关注合同](../../evals/follow/acceptance-contract.json)

阶段任务书、候选审计、逐轮测试和对照截图保留在 [v4.0.1 标签](https://github.com/NorthAdb/AegisPi/tree/v4.0.1/docs)。本地可用 `git ls-tree -r --name-only v4.0.1 -- docs` 查找，再用 `git show v4.0.1:docs/v4/M3-M4-FINAL-REPORT.md` 阅读。早期设计探索可查 `v4-research-archive`。

后续维护将操作变化写入使用或运维指南，将验收结论与已知限制写入版本说明。临时派工和逐轮日志留在开发记录中。测试仍会读取的输入、架构决策和回退条件继续随代码维护。
