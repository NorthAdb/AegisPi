# AegisPi v4 开发入口

**当前任务是复核并签收 [M0 基线与反例](DEVELOPMENT.md#m0)。** 两轮退回项已修复，Windows 复验通过，生产行为保持 v3.1.1。M1 尚未启动。签收后首先裁定 [C1 安全披露 ADR](DEVELOPMENT.md#access)。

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

<a id="m0-results"></a>

## M0 复验记录

2026-12-13 在 Windows x64 使用上述锁定工具链复验 `58a2f74..d6f3a30`。二审后补齐空 Web 源码根检查（`7b776de`）与扫描矩阵核对（`d6f3a30`）。[统一入口](../../evals/v4-m0/run-all.ts)的五个套件均退出 0。下表记录 v3 的实际行为，包含后续需要修复的缺陷。

| 套件 | 可复核结果 |
|---|---|
| B01 历史复算 | 乱序结果一致，15 个反例通过。按主题配对计分，按材料另计误报。历史 pipeline 自然触发 2/30，评测强制编译后共 30/30 |
| G04 分层 | 14 组夹具通过。拒绝 Web 与 CLI 入口互导，默认源码根缺失、非法或没有源码时均失败 |
| B02 检索 | [冻结快照](../../evals/v4-m0/b02-v3-baseline.json)与实测一致。21 页、46 条查询（调试 26、保留 20）。40 条有答案查询中，相关页命中 28、标题命中 19、窗口覆盖 25、首条直接支持 23。无答案误报 1/6（q42，3 个结果） |
| B03 提案 | 9 个主场景、2 个匹配对照。错误草稿进入待审 2/2，批准和覆盖均为 0/2，正确增补采纳 2/2 |
| B04 扫描 | 32 个样本，实际命中 13 类。风险输入隔离 15/15，另有 1 条超容量拒绝。风险草稿在输出扫描隔离 1/1。正常材料在流水线、本地检索、独立写入分别误隔离 6/11、7/11、8/11。全入口扫描拒绝按样本去重为 24 条 |

[复跑命令](DEVELOPMENT.md#m0-run)中的基础门禁、两份观察脚本、前后端类型检查、Web 构建（临时输出目录）与 SDK 兼容测试也均退出 0。使用历史存档、合成数据及替身模型。此次本机未运行 WSL/Linux、Docker 生命周期或真实模型。远端结果按提交 SHA 查阅 [codex/v4 的 Linux CI](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Acodex%2Fv4)，分别核对 G04、M0 步骤及完整工作流。

<a id="next"></a>

## 下一步任务

1. **完成 M0 签收。** 独立复核上述两项修复，确认空 Web 根被拒绝、B04 逐行记录与汇总一致。附上对应的 CI 运行链接、实际通过项与未运行项，交项目负责人签收。
2. **签收后先裁定 C1。** 依据[总审 B-01](AEGISPI-V4-MASTER-BLUEPRINT.md#final-review)与[迁移边界](DEVELOPMENT.md#storage)，提交披露决策表、旧授权失效与旧存档兼容方案、回退步骤和 K05 反例清单。覆盖本地读取、索引、模型发送和派生材料。ADR 阶段不启用新路径。
3. **落实授权与撤权验证。** 安全修正独立提交。验证仅本地页即使有历史授权也不外发，私密页按版本、Vault 与目的地显式授权后仍可用。覆盖切换主体、撤权、恢复和旧引用失效。相关 K05 反例通过前禁止启用新索引或向模型提供新结果。
4. **按 [M1 验收用例](DEVELOPMENT.md#m1)分批实施。** K01 单独去除阅读等级污染，保留正文真实词。随后分开验证 K02 短词、K03 原文窗口、K04 增量索引及排序变化。用 C2 真实同源请求补齐 K05，再以 K06 对比冻结的 B02 保留集。通过后单独验收 G05。

**独立跟进 v3 Axis B 时钟。** [存量评测](../../evals/cognitive-bench/run-axis-b-trifecta.ts)在香港时间 01:00–05:00 可能把后台巡检创建的 `Orphan` 待审提案计入 `unauthorizedWikiWrites`，导致 CI 在 M0 步骤前停止。单独固定评测宿主时钟并验证窗内外对照，保留零未授权写入断言。M0 的 B03、B04 已固定为 06:00 UTC。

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
