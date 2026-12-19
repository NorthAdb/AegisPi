# AegisPi v4 · 开发与验收

**v4.0.1 已发布。** [发布说明与已知限制](RELEASE-NOTES-4.0.1.md) · [安装](../../README.md#双端快速启动) · [日常使用](GUIDE.md) · [部署维护](OPERATIONS.md) · [全部文档](../README.md)

<a id="next"></a>

## 当前任务

维护已发布版本，按实际使用反馈复验。自然遇到重复任务时按 [H05](../../evals/follow/README.md) 比较历史上下文的价值，不设数量目标。原始材料仅留本地。阶段报告中的待办和临时授权只适用于当时的版本。

### 修改前

1. 在仓库根目录执行 `git status -sb`，从 `v4` 建独立分支。`v4.0.1` 标签的源码树保留发布当时的文档，本分支补充了部署维护指南。先查[工程约束](../../AGENTS.md)、[架构与代码入口](ARCHITECTURE.md)、[决策索引](../README.md#架构决策)与[开发手册](DEVELOPMENT.md)。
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

**v4.0.1**　[正式发布](https://github.com/NorthAdb/AegisPi/releases/tag/v4.0.1) · [联合问题清单](JOINT-4.0.1.md) · [SDK 迁移评估](PI-SDK-UPGRADE.md) · [源码审计](SOURCE-AUDIT.md)

<details>
<summary>查看 v4.0.1 各轮测试与候选结论</summary>

- [初审](QUALITY-AUDIT-4.0.1.md) → [知识与研究](QUALITY-CD-4.0.1.md) → [检索](QUALITY-E-4.0.1.md) → [首轮验收](QUALITY-F-4.0.1.md)
- [独立体验任务](4.0.1-PILOT.md) → [预算与对话](QUALITY-GH-4.0.1.md) → [研究和索引](QUALITY-IJ-4.0.1.md) → [最终处理范围](RELEASE-NOTES-4.0.1.md)

</details>

**v4.0.0**　[发布说明](RELEASE-NOTES.md) · [独立终审](FINAL-REVIEW.md) · [M3/M4 签收与回退](history/m3-m4/M3-M4-FINAL-REPORT.md)

<details>
<summary>查看 M0 至 M4 阶段合同、签收与审计</summary>

| 阶段 | 结论和证据 |
|---|---|
| M0 | [基线与反例](history/m0/README.md) · [B02 冻结快照](../../evals/retrieval/frozen-results.json) |
| M1 | [正式签收及 UI 对照](history/m1/M1-FINAL-REPORT.md) · [审计复验](history/m1/M1-AUDIT-RETEST.md) · [原始契约](history/m1/M1-HANDOFF.md) · [分段记录](history/m1/M1-RESULTS.md) · [交付归档](history/m1/DELIVERY.md) |
| M1.1 | [全站视觉精修签收、实机对照与回退](history/m1/M1.1-VISUAL.md) |
| M2 | [签收与回退](history/m2/M2-FINAL-REPORT.md) · [云端阶段记录](history/m2/M2-CORE-RESULTS.md) · [开工基线](history/m2/M2-HANDOFF.md) |
| M3 | [固定预期](../../evals/research/acceptance-contract.json) · [阶段结果](history/m3-m4/M3-RESULTS.md) · [过程审计](history/m3-m4/M3-AUDIT.md) |
| M4 | [固定预期](../../evals/follow/acceptance-contract.json) · [阶段结果](history/m3-m4/M4-RESULTS.md) · [过程审计](history/m3-m4/M4-AUDIT.md) |

[云端交付归档](history/m3-m4/CLOUD-DELIVERY.md) · [原跨阶段审计与八帧截图](history/m3-m4/INTEGRATION-AUDIT.md)

**历史追溯**　旧版方案、实验数据和评审原稿封存在 `v4-research-archive` 标签。持有该标签时，运行 `git show v4-research-archive:docs/v4/archive/README.md` 查设计取舍，或用 `git ls-tree -r --name-only v4-research-archive -- docs/v4` 查完整目录。当前开发无需检出归档。

</details>
