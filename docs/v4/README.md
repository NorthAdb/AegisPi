# AegisPi v4 开发入口

**当前状态：[M0 基线与反例](DEVELOPMENT.md#m0)（B01～B04 与 G04 CLI 分层检查）已完成独立审查退回项修订与 Windows 复验，待复核签收，暂不进入 M1。** 运行代码仍是 v3，M0 尚未签收；WSL/Linux（本机 WSL 未安装锁定 Node 22.23.5）与 GitHub Actions（本阶段不推送远端）为 `NOT_RUN`，可重复验证入口为 `node evals/v4-m0/run-all.ts`。日常开发只看对应章节，提交前核对[通用门禁](DEVELOPMENT.md#gates)。[五项裁决](AEGISPI-V4-MASTER-BLUEPRINT.md#final-review)约束后续阶段，无需通读评审原稿。

**界面重构安排在 M1 检索与同源接口验收后、M2 开始前。** 四个视图统一改版，重点重排“等你处理”和“工作台”。查看[深色方向稿](assets/workbench-direction.png)与[浅色方向稿](assets/workbench-light.png)，实施时以[界面重构要求](DEVELOPMENT.md#ui)为准。[交互样机](prototype/index.html)只演示业务规则。

## 开工前确认

在 `codex/v4` 开发，`v3.1.1`（`ac333f0`）固定可回查的实现基线。`1.0` 是规划版本，v4 尚未发布。根目录和 Web 的私有包版本由完整性检查锁定，产品版本以 Git 标签为准。

使用 Node `22.23.5`、npm `10.9.9`、SQLite `3.54.1`。本机 Windows 在新 PowerShell 终端先运行下方命令，作用域仅限当前终端。Linux 使用相同版本。首次检出按[安装说明](../../README.md#双端快速启动)准备两套依赖。

~~~powershell
$env:Path = 'D:\AegisPi\tools\node-v22.23.5;' + $env:Path
node -p "process.versions.node + ' / SQLite ' + process.versions.sqlite"
npm.cmd --version
~~~

在仓库根目录执行 `git status -sb` 核对分支与已有改动。用 `git diff v3.1.1 -- src web/src` 查看运行代码相对起点的变化。按阶段提交，保留个人配置、真实资料和本地评测数据在版本库之外。

## M0 从这里开始

1. 先在仓库根目录运行下方两条命令，确认能重现“阅读等级改变检索结果”和“错误草稿进入待审”。脚本使用存档和替身模型，无需个人资料。
2. 从 B01 历史计分回归和 G04 现有 CLI 分层检查开始。再做 B02～B04，记录 v3 实际表现、独立预期及反例。M0 不改生产行为。
3. M0 完成后先核对 [M1 准入条件](DEVELOPMENT.md#m1)。安全边界变更走 ADR，检索改动从 K01 单独起步。

~~~sh
node docs/v4/examples/verify-axis-a.mjs
node docs/v4/examples/replay-v3.mjs
~~~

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
