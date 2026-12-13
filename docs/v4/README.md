# AegisPi v4 开发入口

**M1 审计复验**　首轮报告 `218a94e` 的 A01～A03 已整改。请从[整改记录、双端证据与回退范围](M1-AUDIT-RETEST.md)开始复核。无变化对账每页读取一次，搜索对命中候选另行重读核验。等待架构负责人签收。

**[M0 已签收](#m0-results)，M1（含 C1、C2、K01～K06 与 G05 全站前端重构）已完成开发自验与双端 CI，进入架构负责人独立签收。** 治理库版本 21。查看[最终交付与签收报告](M1-FINAL-REPORT.md)、[分段实测记录](M1-RESULTS.md)与[交接契约](M1-HANDOFF.md)。M2 未启动。

**G05 全站界面重构已在 M1 收尾完成。** 四个视图统一采用石墨深色与冷白浅色主题，重点重排“等你处理”主从布局与“工作台”C2 正文搜索/定位。查看[深色方向稿](assets/workbench-direction.png)、[浅色方向稿](assets/workbench-light.png)与[改版前后真实构建截图索引](M1-FINAL-REPORT.md#g05-evidence)，实施遵循[界面重构要求](DEVELOPMENT.md#ui)。[交互样机](prototype/index.html)只演示业务规则，M2～M4 能力未提前接入。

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

按 [M1 交接单](M1-HANDOFF.md) 一次委派，分段交付。下列决策已完成，开发人员按对应证据推进。

1. [ADR-0011](../adr/0011-v4-vault-disclosure.md) 规定读取、索引、披露、旧授权与回退。先过[首批 K05](../adr/0011-v4-vault-disclosure.md#k05)，再接入新检索。
2. [K01～K04](DEVELOPMENT.md#m1) 分开验证去污染、双语短词、原文窗口与增量索引。按 [C2](DEVELOPMENT.md#c2) 接通搜索和定位，完成 K05 与 [K06 对照](M1-HANDOFF.md#k06)。
3. 检索与接口通过双端验收后，按 [ADR-0005 补遗](../adr/0005-web-elanor-native-ui.md#v4-g05) 和 [G05](DEVELOPMENT.md#ui) 独立重构并验收前端，至此才能签收 M1。

**并行维护项（已修复并复验，不改变 M1 准入条件）。** [v3 Axis B](../../evals/cognitive-bench/run-axis-b-trifecta.ts) 已在 `1046868` 固定评测时钟（`06:00 UTC`，避开香港时间 01:00–05:00 静默窗口）并补齐自动 `kick()` 与手动 `/pull` 竞态核验，未改生产静默策略，保留零未授权写入断言，连续 3 轮与双端 CI 全部通过。M0 的 B03、B04 已固定为 06:00 UTC。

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
