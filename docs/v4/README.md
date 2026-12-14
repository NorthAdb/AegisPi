# AegisPi v4 开发入口

先看 [Draft PR 审阅顺序与实际 CI](CLOUD-DELIVERY.md)。原有阶段决定针对下面所列的受审对象，最新 PR 另验。

**已签收：M0、M1、M1.1、M2。** 签收提交 `fe8f823`，对应产品 `1527c37` 和治理库 v22。独立开发分支 `codex/v4-m3-m4` 上 M3（治理库 v23，`1c6623cb`）、[M4](M4-RESULTS.md#m4-release)（v24，`98eb50db`）均经云端技术复审，[集成总审](INTEGRATION-AUDIT.md)通过；尚未合并或正式签收。[交付进度与续跑](CLOUD-DELIVERY.md)

<a id="next"></a>

## 当前状态与复验

1. 阅读 [M2 最终报告](M2-FINAL-REPORT.md)和[修订契约](DEVELOPMENT.md#m2)，按[测试说明](../../tests/README.md)复验。
2. 在「等你处理 → 提案」点击「核对依据」，查看双边原句和 Diff。手改冲突副本可在工作台查看。核对授权和修订后才可批准。
3. 继续遵守 [C1 披露边界](../adr/0011-v4-vault-disclosure.md)、[迁移要求](DEVELOPMENT.md#storage)和[通用门禁](DEVELOPMENT.md#gates)。
4. [M3 委托与回看](M3-USER-GUIDE.md) · [固定预期](../../evals/v4-m3/acceptance-contract.json) · [结果和复验](M3-RESULTS.md) · [独立审计](M3-AUDIT.md)。云端技术判断不替代正式签收。
5. [M4 关注与复查](M4-USER-GUIDE.md) · [固定预期](../../evals/v4-m4/acceptance-contract.json) · [实测和复验](M4-RESULTS.md) · [过程审计](M4-AUDIT.md)。治理库 v24，显式订阅；真实个人收益须另记，不能以[合成计分演练](../../evals/v4-m4/README.md)代替。

6. [M0–M4 同批资料演示与总审](INTEGRATION-AUDIT.md)：按八帧核对原文、研究、审批、复查及费用；检查适用环境、未测项、停用和合并条件。本次 PR 的实际 HEAD 和独立 CI 见 [Draft PR #3](https://github.com/NorthAdb/AegisPi/pull/3)。

<a id="m0-results"></a>

## 已签收基线

| 阶段 | 结论和证据 |
|---|---|
| M0 | [基线与反例](history/m0/README.md) · [B02 冻结快照](../../evals/v4-m0/b02-v3-baseline.json) |
| M1 | [正式签收及 UI 对照](M1-FINAL-REPORT.md) · [审计复验](M1-AUDIT-RETEST.md) · [原始契约](M1-HANDOFF.md) · [分段记录](history/m1/M1-RESULTS.md) · [交付归档](history/m1/DELIVERY.md) |
| M1.1 | [全站视觉精修签收、实机对照与回退](M1.1-VISUAL.md) |
| M2 | [签收与回退](M2-FINAL-REPORT.md) · [云端阶段记录](M2-CORE-RESULTS.md) · [开工基线](M2-HANDOFF.md) |

## 开工前确认

以 `codex/v4` 为目标分支，在独立开发分支工作。`v3.1.1`（`ac333f0`）固定可回查的实现基线。`1.0` 是规划版本，v4 尚未发布。根目录和 Web 的私有包版本由完整性检查锁定，产品版本以 Git 标签为准。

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
