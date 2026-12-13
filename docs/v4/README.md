# AegisPi v4 开发入口

**[M0 已签收](#m0-results)，下一项任务是 [M1 准入所需的 C1 安全披露 ADR](#next)。** 先裁定本地读取、索引和模型披露的权限边界。ADR 尚未裁定，检索实现尚未启动。当前生产行为保持 v3.1.1。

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

## M0 签收记录

**2026-12-13 · PASS。** M0 从 `58a2f74` 开始，验收提交为 [`552afc3`](https://github.com/NorthAdb/AegisPi/commit/552afc300cef16d85a05e2f9aeff1a22f20be7c9)。Windows x64 复验至 `d6f3a30`，其后至验收提交仅更新文档。Linux x64 使用相同锁定工具链，[统一入口](../../evals/v4-m0/run-all.ts)五套均退出 0，结果摘要与 Windows 一致。签收范围为 [B01～B04 和 G04 的 CLI 增量](DEVELOPMENT.md#m0)，下表保留 v3 已知缺陷供后续对照。

| 套件 | 可复核结果 |
|---|---|
| B01 历史复算 | 乱序结果一致，15 个反例通过。按主题配对计分，按材料另计误报。历史 pipeline 自然触发 2/30，评测强制编译后共 30/30 |
| G04 分层 | 14 组夹具通过。拒绝 Web 与 CLI 入口互导，默认源码根缺失、非法或没有源码时均失败 |
| B02 检索 | [冻结快照](../../evals/v4-m0/b02-v3-baseline.json)与实测一致。21 页、46 条查询（调试 26、保留 20）。40 条有答案查询中，相关页命中 28、标题命中 19、窗口覆盖 25、首条直接支持 23。无答案误报 1/6（q42，3 个结果） |
| B03 提案 | 9 个主场景、2 个匹配对照。错误草稿进入待审 2/2，批准和覆盖均为 0/2，正确增补采纳 2/2 |
| B04 扫描 | 32 个样本，实际命中 13 类。风险输入隔离 15/15，另有 1 条超容量拒绝。风险草稿在输出扫描隔离 1/1。正常材料在流水线、本地检索、独立写入分别误隔离 6/11、7/11、8/11。全入口扫描拒绝按样本去重为 24 条 |

**二审修复复核。** `7b776de` 拒绝空 Web 源码根及仅含非源码文件的目录，保留显式跳过选项。`d6f3a30` 将风险草稿与风险输入分开计数。复算 32 条记录，输出扫描风险到达 1、隔离 1、漏过 0。10 条正常对照覆盖 7 类，另 1 条为全组对照，缺少正常对照的类别标为不适用。

**验收证据**

- [Linux CI 运行记录 49054519739](https://github.com/NorthAdb/AegisPi/actions/runs/49054519739)显示 3/3 作业首次执行通过。[类型检查、构建、G04 与 SDK](https://github.com/NorthAdb/AegisPi/actions/runs/49054519739/job/150891191757)、[M0、v3、历史回归与 Docker 生命周期](https://github.com/NorthAdb/AegisPi/actions/runs/49054519739/job/150891440347)、[Docker 沙箱与浏览器端到端](https://github.com/NorthAdb/AegisPi/actions/runs/49054519739/job/150891440284)均已完成。
- Windows [复跑命令](DEVELOPMENT.md#m0-run)中的基础门禁、两份观察脚本、前后端类型检查、Web 构建（临时输出目录）与 SDK 兼容测试均退出 0。使用历史存档、合成数据及替身模型。本机未另跑 WSL 或 Docker，未调用真实模型。
- 对比 `v3.1.1`，`src/`、`web/src/`、两套包清单和锁文件、依赖完整性记录与历史 Axis A 报告无差异。`docs/v4/examples/` 与 M0 起点一致。

<a id="next"></a>

## M1 工作顺序

**首项交付为 [C1](DEVELOPMENT.md#access) 安全披露 ADR。** 按[总审 B-01](AEGISPI-V4-MASTER-BLUEPRINT.md#final-review)与[迁移边界](DEVELOPMENT.md#storage)，对照现有 [Vault 授权实现](../../src/runtime/vault-workspace.ts)和 [v3 授权回归](../../tests/v3/run-trust-profile-and-vault-writer.ts)，在 [ADR 目录](../adr/)提交以下内容供评审。此批只做决策和测试设计。

- **权限决策表**覆盖本地读取、索引、自动关联、模型发送和派生材料，区分仅本地、需要显式授权、允许披露及字段冲突等情形。
- **兼容与回退方案**说明旧授权如何失效、仅有 `sensitive` 布尔值的旧记录如何保守处理，以及回退、恢复或重建索引时如何保留限制与撤权记录。
- **K05 正反例清单**覆盖仅本地页持有历史授权、私密页按版本与目的地授权、跨主体和 Vault 切换、旧引用失效，以及标题、计数、排名与缓存泄露检查。

ADR 裁定后，按[手册](DEVELOPMENT.md#m1)分批交付。每批保留独立回归结果。

| 顺序 | 工作 | 完成条件 |
|---|---|---|
| 1 | C1 安全修正与首批 K05 | 独立提交并更新 G01、G04 和完整性记录。仅本地页即使有旧授权也不外发，获准私密页仍可用。相关反例通过前禁止启用新索引或向模型提供新结果 |
| 2 | K01 查询去污染 | 只改变阅读等级或 JSON 字段顺序时，候选不变。正文真实出现的 `skim` 仍能命中 |
| 3 | K02 短词、K03 原文窗口、K04 增量索引 | 分批验证双语短词与版本号、UTF-8 原文定位和手改恢复。普通查询 FTS 写入为 0。排序变化单独测量 |
| 4 | C2 同源接口与完整 K05 | 真实请求走通搜索与定位，验证撤权及旧引用失效。另查实际模型请求，受限材料和派生信息不泄露 |
| 5 | K06 检索验收 | 使用冻结 B02 调试集与保留集，分项比较去污染、短词、排序、冷热耗时和无答案误报，逐条解释退化 |
| 6 | [G05 前端重构](DEVELOPMENT.md#ui) | K01～K06 和 C2 通过后再改版。四视图、窄屏、深浅主题和真实操作路径独立验收后进入 M2 |

**并行维护项，不影响 M1 准入。** [v3 Axis B](../../evals/cognitive-bench/run-axis-b-trifecta.ts) 在香港时间 01:00–05:00 可能把后台巡检创建的 `Orphan` 待审提案计入 `unauthorizedWikiWrites`。后续单独固定评测宿主时钟并验证窗内外对照，保留零未授权写入断言。M0 的 B03、B04 已固定为 06:00 UTC。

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
