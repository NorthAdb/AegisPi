<picture>
  <source media="(max-width: 640px)" srcset="docs/v4/assets/tour/cover-mobile.svg">
  <img src="docs/v4/assets/tour/cover.svg" alt="AegisPi · 用原文核对每一次知识更新 · Obsidian 个人研究与知识工作台" width="100%">
</picture>

> **v5 开发分支**　[M7.6 已本地签收](docs/planning/V5-M76-REVIEW.md#m76-final-b)，[M8 候选](docs/planning/V5-M8-RESULTS.md)已通过[调整后的 v5.0 验收](docs/planning/V5-M8-RESULTS.md#decision)，尚未正式发布。Python 真实模型自主复验未验，移至 v5.1。自然跨周留待发布后补验。请先看[全新安装与同构建恢复](docs/planning/V5-INSTALLATION.md)。下文保留 v4 发行说明，请勿将旧数据目录用于 v5。

<div align="center">

**AegisPi v4.1 · 从原文核对项目决定，换个对话也能接着做。**

[快速启动](#双端快速启动) · [功能全景](docs/v4/FEATURES.md) · [使用场景](#从收藏到复查) · [系统设计](#架构与数据归属) · [评测结果](#开发与验证) · [使用指南](docs/v4/GUIDE.md) · [部署维护](docs/v4/OPERATIONS.md) · [文档中心](docs/README.md)

<a href="https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Av4"><img alt="v4 CI" src="https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml/badge.svg?branch=v4"></a> <img alt="Node.js 22.23.5" src="https://img.shields.io/badge/Node.js-22.23.5-276749"> <img alt="Windows 和 Linux" src="https://img.shields.io/badge/Windows_%C2%B7_Linux-3154AB">

</div>

AegisPi 是一个运行在自己电脑上的个人 AI 助手。你可以从微信手动复制一批收藏，接入 RSS，或直接交给它一个需要查证的问题。它把原文保存在 Obsidian 仓库里，整理可以回查的依据。几个月后，当你关心的条件发生变化，它还能提醒你重新看一眼当初的决定。

> **“新版已经宣布支持 Linux。我们能删掉项目里的兼容性提醒了吗？”**

这份研究找到了三条相关记录。公告说的是 **2.0**，项目实际测过的是 **1.0**，上次留下的决定是**保留提醒**。现在最有用的下一步，是在目标环境补测 2.0。再找十篇转载同一则公告的文章，也填不上这个缺口。

<picture>
  <source media="(max-width: 640px)" srcset="docs/v4/assets/tour/report-mobile.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/v4/assets/report-dark.png">
  <img alt="Quartz 的研究详情，把公告、项目实测记录和个人判断分列，每条都能定位原文" src="docs/v4/assets/report-light.png" width="100%">
</picture>

<sub>上图及下方提案、关注截图沿用 v4.0.1 的合成资料与替身模型。查看 [v4.1 真实模型试用与限制](docs/v4/releases/V4.1.0-IMPLEMENTATION.md#live-trial)。</sub>

![v4.1 项目主动提示，核对 Linux 的新版本要求与原决定](docs/v4/assets/trial-41/project-impact.jpg)

<sub>v4.1 候选 · 合成项目，DeepSeek deepseek-flash 整理资料，宿主在本机匹配。用户可忽略、保留或修改决定。</sub>

> [!IMPORTANT]
**v4.1.0**　[版本说明与限制](docs/v4/CHANGELOG.md#v410) · [工程验收](docs/v4/releases/V4.1.0-IMPLEMENTATION.md#rc-gates) · [无需模型的本地演示](docs/v4/FEATURES.md#demo)

## 把这次判断留给明天

1. **记下决定。** 在「工作台 → 我的项目」记录「保留 Linux 兼容性提醒」，注明原因和待补的 2.0 测试。只记项目无需先配置 Obsidian 或模型。
2. **核对变化。** 绑定知识库，确认决定的匹配条件，开启主动提示。新资料或关注变化可能影响决定时，在对话顶部核对原句，再选择保留、忽略或替代。本机比对不调用模型。
3. **继续工作。** 新对话可只关联项目，需要发送背景时再确认内容和模型。也可预览并复制六字段交接文本，请其他工具独立评审。到「记忆与成本」查看当前对话、今日与累计 Token。

## 从收藏到复查

**同一篇文章有三种用法。** 想留底，读完归档的原文就可以停下。想修订笔记，点「编译进 Wiki」生成提案。还拿不准文章里的说法，先「委托研究」查证。

<picture>
  <source media="(max-width: 640px)" srcset="docs/v4/assets/tour/paths-mobile.svg">
  <img src="docs/v4/assets/tour/paths.svg" alt="资料归档后，可以编译为待审提案，或限定材料与预算生成只读报告。研究不会直接写入 Wiki。" width="100%">
</picture>

### 读完一批收藏，找回一句原话

在 **等你处理 → 投递资料** 粘贴链接或文字，用空行隔开，每次最多 20 条。提交后看接收和去重数量，再展开资料，核对要点和原文。遇到隔离或提取不完整，先看原因。

- **找刚收藏的网页**　打开「等你处理 → 资料」，或去「工作台 → Vault 浏览器 → 原典」查看当时归档的内容。网页后来可能已经改变。
- **查笔记里的版本号**　在「工作台 → 检索知识库正文」输入版本号或中英文短词。搜索范围是 `wiki/topics/*.md`，点「定位原文」核对上下文。
- **回看以前的判断**　在「工作台 → 研究任务」或「等你处理 → 提案」核对当时选了哪些资料，结论适用于哪个版本，还有什么没查到。

想持续收集某个主题的新资料，可以在「工作台 → 雷达源与网页哨兵配置」配置 RSS / Atom、搜索词或网页哨兵。已经有一份早报，也可以在投递框选择「作为早报导入」。[从空目录试一遍 →](docs/v4/GUIDE.md#第一次投递)

### 更新笔记前，先核对这一行

旧笔记写着 *Cobalt 3.6 supports Linux.*，新公告谈的是 3.7。保留旧版记录、加上新声明和出处，通常比把全文替换成模型摘要更有用。

打开 **等你处理 → 提案 → 核对依据**，查看新旧原句、版本与差异。证据齐全且你同意时，再点「确认落盘」。如果你已在 Obsidian 手改了原页，写前检测到版本冲突时会保留手改，在有写权的情况下另存冲突副本。

<details>
<summary><b>查看提案截图</b> · 为什么确认按钮还是灰色的？</summary>

![提案列表与差异预览。旧版记录保留，新版声明附有外部来源标记，确认落盘暂不可用。](docs/v4/assets/tour/review.png)

当前还没核对依据。绿色的新增行展示拟写入的内容。核对后如果仍有缺口，可以补充材料、拒绝或稍后再审。批准一则外部声明也不会把它升级为项目实测。

[按步骤核对一次修订](docs/v4/GUIDE.md#审阅一条修订) · [了解写入与冲突处理](docs/v4/ARCHITECTURE.md#写入前还会发生什么)

</details>

### 离开电脑前，把一个问题交给它

从 **对话** 新建委托，或在归档详情点击 **委托研究**。例如，针对开头的例子，可以这样问。

```text
Quartz 2.0 在 Linux x64 上有我们项目的实测记录吗？
请区分版本公告、已有测试和当时保留兼容性提醒的理由。
```

1. **选范围。** 勾选归档资料、Wiki 和允许补查的页面。网页读取默认关闭，开启后也只访问逐项确认的地址。
2. **定上限。** 核对模型、工具、次数、费用和截止时间，确认提交。宿主运行时可以关闭浏览器。
3. **回来看依据。** 在「工作台 → 研究任务」核对步骤、费用和缺口。点「定位原文」查看支持某一条判断的句子。任务完成只表示已查完约定范围。

研究工具不会替你运行项目测试，也不会直接修改 Wiki。扩大范围或增加额度需要新建修订并重新确认。[研究操作与中断恢复 →](docs/v4/GUIDE.md#research)

### 以后条件变了，再来提醒我

假设你决定继续用一台双核机器。你想知道 Cobalt 3.7 的 Linux 页面何时把 CPU 要求提高到 **4 核或以上**。从已采纳结论或研究报告中可复验的条目发起关注，指定页面、指标、单位、阈值和检查间隔。

<picture>
  <source media="(max-width: 640px)" srcset="docs/v4/assets/tour/watch-rule-mobile.svg">
  <img src="docs/v4/assets/tour/watch-rule.svg" alt="规则示意。首次读到 2 核，第二次仍为 2 核，升至 4 核时新建复查待办，再次读到 4 核不重复提醒。" width="100%">
</picture>

第一次有效检查建立基线。网页只写了“4”却漏了单位时，结果保留为未知。提醒出现后，可以在 **工作台 → 关注与复查** 对照原句，决定是否要改配置或笔记。

<details>
<summary><b>查看实际检查历史</b> · 如何比较两次观测？</summary>

<picture>
  <source media="(max-width: 640px)" srcset="docs/v4/assets/tour/watch-mobile.png">
  <img src="docs/v4/assets/watch.png" alt="关注详情显示 Cobalt 3.7 的 CPU 要求、原文版本和历史记录" width="100%">
</picture>

上图是另一组浏览器演练。展开历史记录能看到当次原文和判断。阅读、批准和打开报告都不会自动订阅。已确认的关注可能在夜间检查，取消后已发生的费用和历史仍会保留。

[创建、修改和停止关注 →](docs/v4/GUIDE.md#watch)

</details>

## 双端快速启动

首次试用请选择空数据目录和未占用的端口。已有实例可查[日常启停](docs/v4/OPERATIONS.md)，要沿用旧数据请先看[兼容性说明](docs/v4/OPERATIONS.md#upgrade)。以下按 `v4.1.0` 标签安装。

准备 Git、Node.js **22.23.5**（SQLite **3.54.1**）与 npm **10.9.9**。普通 Standard 笔记操作无需 Docker。完整沙箱和浏览器测试另需 Docker、Edge 或 Chromium。

```sh
git clone --branch v4.1.0 https://github.com/NorthAdb/AegisPi.git
cd AegisPi
node -p "process.versions.node + ' / SQLite ' + process.versions.sqlite"
npm --version
npm ci
npm ci --prefix web
npm run build --prefix web
```

版本不符或任一步失败时先停止。Windows PowerShell 可将 `npm` 换成 `npm.cmd`。选择下面一个平台，在仓库根目录操作。以下示例使用独立的 v4.1 目录。若目录已有数据，请先停止操作并核对用途。

**Windows · PowerShell**　后台启动，登录前把口令复制到剪贴板。

```powershell
$node = (Get-Command node.exe).Source
$data = Join-Path $env:LOCALAPPDATA 'AegisPi-v4.1'
.\scripts\manage-local.ps1 -Action start -NodeExe $node -DataDir $data -Port 4310
```

确认启动成功后执行 `.\scripts\manage-local.ps1 -Action copy-token -DataDir $data`。粘贴登录后清理剪贴板。[日常启停和自启](docs/v4/OPERATIONS.md#windows)

**Linux · Bash**　后台启动，使用独立于代码目录的数据路径。

```bash
export AEGISPI_STAGE=3 AEGISPI_PORT=4310
export AEGISPI_DATA_DIR="$HOME/.local/share/aegispi-v4.1"
bash scripts/manage-local.sh start
bash scripts/manage-local.sh status
```

[找到 Linux 登录口令及管理同一实例](docs/v4/OPERATIONS.md#linux)。新终端需恢复同一组变量。

打开 [本机控制台](http://127.0.0.1:4310)。登录后可先试[记录项目并交接](docs/v4/FEATURES.md#demo)。要处理资料，再在「设置 → 工作区与预算」选择 **Standard**，绑定已创建的 `AegisWiki` 目录，设置预算。再到「设置 → 模型」选择供应商并配置凭据。调用远程模型可能向供应商发送获准的内容并产生费用。[配置模型、输出上限和预算](docs/v4/GUIDE.md#models)

**试一次投递**　在「等你处理 → 投递资料」粘贴下面两段公开示例，保留中间的空行。

```text
Quartz 2.0 的发布公告写明支持 Linux。

选型备忘录。上次只测过 Quartz 1.0，先保留兼容性提醒。
```

提交前看是否识别出两条。首次使用空目录时，等待归档后分别打开两条原典。第二段只是备忘录，不能充当项目测试记录。接下来可以[单独试一次正文搜索](docs/v4/GUIDE.md#单独试一次正文搜索)或[审阅一条修订](docs/v4/GUIDE.md#审阅一条修订)。

## 架构与数据归属

AegisPi 由一个本机宿主提供 Web 控制台、任务调度和数据访问。浏览器通过同源接口提交操作，Pi SDK 负责执行与检查点。**笔记、任务依据和权限由宿主保存**，关闭网页后仍可以回查。

<picture>
  <source media="(max-width: 640px)" srcset="docs/v4/assets/tour/architecture-mobile.svg">
  <img src="docs/v4/assets/tour/architecture.svg" alt="同源 Web、运行时、能力、治理四层。宿主保存 Markdown 与治理库，Pi 单独管理执行轨迹。" width="100%">
</picture>

| 本机位置 | 数据归属 |
| --- | --- |
| `AegisWiki/` | 直接用 Obsidian 阅读。原典在 `raw/`，笔记在 `wiki/`，简报在 `briefings/`，冲突副本在 `_conflicts/` |
| `aegis-gov.sqlite` | 宿主保存项目决定、授权、记忆、提案、用量、研究、关注和检索索引 |
| `pi-durable.sqlite` | Pi 保存执行轨迹与检查点，业务模块不读取私有表 |

备份时要保留同一时点的两份库、附属文件和 Vault。[沿一次搜索、一次委托和一次批准读源码 →](docs/v4/ARCHITECTURE.md)

### 哪些内容会离开电脑

选择 **Standard** 可使用个人知识工作台。普通资料通过出站检查后可能自动送模，私密资料需要匹配当前版本、用途和目标的许可。仅本地资料可以由获准用户手动检索，不能发送给模型。环回模型同样受限。

<picture>
  <source media="(max-width: 640px)" srcset="docs/v4/assets/tour/privacy-mobile.svg">
  <img src="docs/v4/assets/tour/privacy.svg" alt="标准档下的 Wiki 页面可本地查阅，送模要按全部来源另行复核。仅本地和分类不明的内容禁止发送。" width="100%">
</picture>

例如，一段摘要同时引用了公开公告和仅本地笔记，摘要也受后者限制。撤权会阻止后续披露，无法追回已经发出的内容。**Strict** 沿用受管沙箱和已核验模型合同，功能范围与 Standard 有别。[具体标记与授权规则](docs/adr/0011-v4-vault-disclosure.md) · [费用与凭据](docs/v4/ARCHITECTURE.md#模型请求如何计费)

## 开发与验证

[v4.1 工程验收](docs/v4/releases/V4.1.0-IMPLEMENTATION.md#rc-gates)包括本地回归、独立复审、隔离浏览器操作和双端 CI。[PR #9 验收记录](docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#rc-ci)中，`d74fe3b` 对应工作流 13/13，Windows 与 Linux 的 v4.1 清单各 27/27。试用修复与版本同步后的验收见 [PR 最终检查](https://github.com/NorthAdb/AegisPi/pull/9/checks) 和 [v4 合并回归](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Av4)。

[冻结检索样本](evals/retrieval/frozen-results.json)中，有答案问题的原文窗口覆盖 39/40，无答案误报 0/6。合成样本不能说明[日常使用收益](evals/follow/README.md)。

### 继续探索

| 如果你想 | 推荐阅读 |
| --- | --- |
| 日常使用，排查异常或迁移数据 | [使用手册](docs/v4/GUIDE.md) · [部署维护](docs/v4/OPERATIONS.md) |
| 理解设计取舍 | [架构导读](docs/v4/ARCHITECTURE.md) · [产品设计与取舍](docs/v4/AEGISPI-V4-MASTER-BLUEPRINT.md) · [架构决议](docs/README.md) |
| 修改代码或复现问题 | [仓库约束](AGENTS.md) · [开发手册](docs/v4/DEVELOPMENT.md) · [测试命令](tests/README.md) · [开发入口](docs/v4/README.md) · [版本验收](docs/v4/README.md#m0-results) |

提交问题时请附版本、系统、脱敏的复现步骤和预期结果。请勿上传真实 Vault、数据库、凭据、个人评测材料或含有这些信息的日志与截图。

## 历史安全基线与封存 Tag

| 版本 | 历史记录 |
| --- | --- |
| `v1-zero-trust-baseline` · `3a88b68` | 327/327 |
| `v2-zero-trust-runtime-baseline` · `6e5315c` | [Stage 1–3 与 R-14](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) |
| `v3.0.0` · `73477cd` | [交付验收](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3-FINAL-ACCEPTANCE.md) · [含真实模型的三轴评测](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md) |
| `v3.1.1` · `ac333f0` | [v4 起点与跨平台记录](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3.1-ACCEPTANCE.md) |
