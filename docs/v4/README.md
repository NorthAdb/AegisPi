# AegisPi v4 · 使用与开发

[快速启动](../../README.md#双端快速启动) · [使用与升级](GUIDE.md) · [系统设计与代码入口](ARCHITECTURE.md) · [终审记录](FINAL-REVIEW.md) · [开发手册](DEVELOPMENT.md)

[4.0.1 发布说明](RELEASE-NOTES-4.0.1.md) · [4.0.1 体验审计](QUALITY-AUDIT-4.0.1.md) · [知识与研究验证](QUALITY-CD-4.0.1.md) · [检索性能与使用体验验证](QUALITY-E-4.0.1.md)

[独立体验任务](4.0.1-PILOT.md) · [F 批候选验收记录](QUALITY-F-4.0.1.md) · [联合归并](JOINT-4.0.1.md) · [预算与对话](QUALITY-GH-4.0.1.md) · [I、J 批候选验收](QUALITY-IJ-4.0.1.md)

**M0 至 M4 已完成技术签收。** [PR #3](https://github.com/NorthAdb/AegisPi/pull/3) 合并于 `c90fd9f`，治理库 v24。查看[签收范围、复验结果和回退步骤](M3-M4-FINAL-REPORT.md)。R06 独立终审通过，见 [v4.0.0 发布说明与已知边界](RELEASE-NOTES.md)。长期个人收益仍需自然任务对照。

<a id="next"></a>

## 使用与复验

当前工作是验证实际使用体验。出现自然重复的任务时再做 H05 对照，不设投递数量或天数目标。

1. 在「等你处理」核对归档资料。更新 Wiki 前先核对双方原句和 Diff，遇到手改冲突时保留原页。
2. 从归档详情或「对话」[委托研究](M3-USER-GUIDE.md)，在「工作台」回看范围、原文、费用和缺口。
3. 对已采纳结论或明确的待复验项[建立关注](M4-USER-GUIDE.md)。收到提醒后核对当时依据和本次变化。
4. 按[测试说明](../../tests/README.md)复验。沿用 [C1 披露边界](../adr/0011-v4-vault-disclosure.md)、[迁移要求](DEVELOPMENT.md#storage)和[通用门禁](DEVELOPMENT.md#gates)。
5. 有自然重复任务时按 [H05](../../evals/follow/README.md) 记录真实成本和决策变化。私人原始记录留在本地。

<a id="m0-results"></a>

## 已签收基线

| 阶段 | 结论和证据 |
|---|---|
| M0 | [基线与反例](history/m0/README.md) · [B02 冻结快照](../../evals/retrieval/frozen-results.json) |
| M1 | [正式签收及 UI 对照](M1-FINAL-REPORT.md) · [审计复验](M1-AUDIT-RETEST.md) · [原始契约](M1-HANDOFF.md) · [分段记录](history/m1/M1-RESULTS.md) · [交付归档](history/m1/DELIVERY.md) |
| M1.1 | [全站视觉精修签收、实机对照与回退](M1.1-VISUAL.md) |
| M2 | [签收与回退](M2-FINAL-REPORT.md) · [云端阶段记录](M2-CORE-RESULTS.md) · [开工基线](M2-HANDOFF.md) |
| M3 | [固定预期](../../evals/research/acceptance-contract.json) · [阶段结果](M3-RESULTS.md) · [过程审计](M3-AUDIT.md) |
| M4 | [固定预期](../../evals/follow/acceptance-contract.json) · [阶段结果](M4-RESULTS.md) · [过程审计](M4-AUDIT.md) |

[云端交付归档](history/m3-m4/CLOUD-DELIVERY.md) · [原跨阶段审计与八帧截图](INTEGRATION-AUDIT.md)

## 开工前确认

以 `v4` 为目标分支，在独立开发分支工作。`v3.1.1`（`ac333f0`）固定可回查的实现基线。`1.0` 是规划版本。根目录和 Web 的私有包版本由完整性检查锁定，产品版本以 Git 标签为准。

使用 Node `22.23.5`、npm `10.9.9`、SQLite `3.54.1`。本机 Windows 在新 PowerShell 终端先运行下方命令，作用域仅限当前终端。Linux 使用相同版本。首次检出按[安装说明](../../README.md#双端快速启动)准备两套依赖。

~~~powershell
$env:Path = 'D:\AegisPi\tools\node-v22.23.5;' + $env:Path
node -p "process.versions.node + ' / SQLite ' + process.versions.sqlite"
npm.cmd --version
~~~

在仓库根目录执行 `git status -sb` 核对分支与已有改动。用 `git diff v3.1.1 -- src web/src` 查看运行代码相对起点的变化。按阶段提交，保留个人配置、真实资料和本地评测数据在版本库之外。

## 按手头的任务跳转

| 我在做什么 | 只看这一节 | 验收编号 |
|---|---|---|
| 复现问题，固定评测数据 | [M0 基线与反例](DEVELOPMENT.md#m0) | B01～B04 |
| 找对资料，返回命中原文 | [M1 检索与定位](DEVELOPMENT.md#m1) | K01～K06 |
| 重构全部界面，完成投递与阅读体验 | [M1 收尾 · 前端重构](DEVELOPMENT.md#ui) | G05 单独验收 |
| 对照新旧依据，安全更新 Obsidian | [M2 知识修订](DEVELOPMENT.md#m2) | E01～E07 |
| 委托研究，控制预算和恢复 | [M3 异步研究](DEVELOPMENT.md#m3) | R01～R06 |
| 复查历史决定，验证使用收益 | [M4 持续维护](DEVELOPMENT.md#m4) | H01～H05 |

**共用规则**　[仓库工程约束](../../AGENTS.md) · [授权与来源](DEVELOPMENT.md#access) · [验收计分](DEVELOPMENT.md#scoring)。切换阶段时更新本页的当前任务，具体要求只维护在开发手册里。

**按需打开**　[产品与架构蓝图](AEGISPI-V4-MASTER-BLUEPRINT.md) · [七个演练场景](AEGISPI-V4-MASTER-BLUEPRINT.md#scenarios) · [总审裁决](AEGISPI-V4-MASTER-BLUEPRINT.md#final-review)。

**历史追溯**　旧版方案、实验数据和评审原稿封存在 `v4-research-archive` 标签。持有该标签时，运行 `git show v4-research-archive:docs/v4/archive/README.md` 查设计取舍，或用 `git ls-tree -r --name-only v4-research-archive -- docs/v4` 查完整目录。当前开发无需检出归档。
