<div align="center">

# AegisPi

**在你电脑上 7×24 常驻的个人 AI Agent**

离开电脑时，让它跟进资料变化。换个对话，继续上次的项目。<br>
任务结束后，能查到它引用了哪段原文、改了哪些文件、通过了哪次检查。

<sub>本机持续调度 · 按需调用模型 · Pi Durable 驱动对话与工具循环 · SQLite 与 Obsidian Markdown 保存长期资料</sub>

[![Release](https://img.shields.io/badge/release-v5.1.0-087862)](https://github.com/NorthAdb/AegisPi/releases/tag/v5.1.0)
[![Pi SDK](https://img.shields.io/badge/Pi_SDK-1.12.0-7145ad)](src/runtime/pi-sdk/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Node.js_22-245bb3)](package.json)
[![Windows and Linux](https://img.shields.io/badge/Windows_%C2%B7_Linux-verified-35516d)](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml)

[工作台实拍](#tour) · [快速启动](#双端快速启动) · [架构](#architecture) · [运行时](#runtime) · [记忆](#memory) · [知识库](#knowledge) · [工具](#execution) · [权限与恢复](#governance) · [评测](#evaluation) · [文档](docs/README.md)

</div>

<picture>
  <source media="(max-width: 640px)" srcset="docs/architecture/figures/overview-mobile.svg">
  <img src="docs/architecture/figures/overview.svg" width="100%" alt="AegisPi 架构全览。对话或例程触发任务，宿主组装上下文，Pi 在模型和工具间循环，工作台接收回执和待办。下方展开记忆、知识、执行、治理和存储。">
</picture>

<sub>[放大总览](docs/architecture/figures/overview.svg) · [沿一次任务读源码](docs/architecture/README.md)</sub>

<a id="highlights"></a>

| 核&#8288;心模&#8288;块 | 关键设计与验证 |
| --- | --- |
| **[常驻调度](#runtime)** | 例程先检查权限和文件变化，再决定是否调用模型。[七次触发实验](docs/architecture/evaluation.md#七次触发两次模型请求)中仅发出两次模拟请求。 |
| **[分层记忆](#memory)** | 三层笔记共用 FTS5 检索。[上下文压缩实验](docs/architecture/memory.md#compaction)中，撤权后返回的摘要未进入下一轮。 |
| **[持续研究](#knowledge)** | 引用可追溯到原文版本，Wiki 经审阅后更新。[双语检索评测](#retrieval)核对返回片段是否包含答案。 |
| **[工具执行](#execution)** | 回执将修改关联到原先失败的检查。[双目录实验](#aba)检查同一命令是否在原目录复验。 |
| **[权限治理](#governance)** | 审批绑定 MCP 工具定义的指纹。[工具变更实验](docs/architecture/governance.md#mcp)中，只改描述就触发了隔离，旧审批失效。 |
| **[任务评测](#evaluation)** | 分别核对工具轨迹、产物和答复。[真实模型复盘](#live04)解释了代码改对后，复验为何仍会失败。 |

## 为什么做 AegisPi？

一项学习计划会跨越很多次对话。昨天把下一步从慢 SQL 改成了主从复制，今天想接着练，周末还要回头查当时参考的资料。每次重新交代背景、翻聊天记录找出处，很快就会打断手头的工作。

AegisPi 把项目进度、笔记和任务记录保存在本机。**电脑保持唤醒、程序运行时**，例程和订阅可以在后台跟进。需要调用模型时，程序会核对允许发送的资料、接收方和预算。

使用你的系统账户改代码、跑命令需要单独授权。发起任务的页面必须保持连接，后台例程不能代为续期。

<a id="tour"></a>

## 看看 AegisPi 如何工作

[每日例程](#routine-demo) · [项目与记忆](#progress) · [研究与知识库](#research-demo) · [执行与复验](#receipt-demo)

<sub>以下均为 Windows 隔离实例实拍，点击可放大。演示使用合成资料、模拟费用和本地脚本提供的模型回复与工具选择。调度、检索、文件修改和 Python 命令实际运行。</sub>

<a id="routine-demo"></a>

### 每天检查学习笔记，有变化再出题

> 每天早上检查学习笔记，有变化时出一道订单表练习题。

打开「MySQL 每日练习」的结果会话，今天的题目是 **为什么付款后仍显示待支付？** 可以留在这段对话里继续设计读写分离实验。

[![每日练习的第 3 次触发生成结果会话，题目要求设计一次读写分离实验。](docs/v5.1/assets/routine-result.jpg)](docs/v5.1/assets/routine-result.jpg)

**每天 9 点的计划触发了三次，为什么只有两道题？** 这条例程先检查工作区文件 `study.md`。测试时钟走过三个早晨，第一天出了行锁题，第二天文件大小和时间戳都没变，第三天加入了主从复制的笔记。

[![从下向上读，首次运行成功，第二次因文件未变而跳过，第三次生成了新的结果会话。](docs/v5.1/assets/routine-history.jpg)](docs/v5.1/assets/routine-history.jpg)

第 2 次标记为 `SKIPPED`。三次检查只请求了两次模拟模型，题目内容由脚本预设。

[查看跳过原因](docs/v5.1/PREVIEW.md#routine-history) · [调度器怎样决定是否启动 Agent](#runtime)

<a id="progress"></a>

### 换个对话，继续上次的项目

在「MySQL 学习」项目里说「锁学完了，下次慢 SQL」。确认记录后，临时改变计划，告诉它「下一步改为主从复制」。工作台列出原话和新旧值，等你确认。

[![MySQL 学习项目的下一步从慢 SQL 改为主从复制，工作台正在等待确认。](docs/v5.1/assets/project-progress.png)](docs/v5.1/assets/project-progress.png)

确认后，项目记录里的下一步变成了「主从复制」。新建对话时选回这个项目，预览背景，就可以说「接着上次继续」。

<a id="memory-demo"></a>

**哪些信息会跟着你进入下一次对话？**

| 记录的内容 | 保存位置 | 什么时候使用 |
| --- | --- | --- |
| 下一步学主从复制 | 项目进度 | 选回这个项目并允许提供背景时 |
| 以后用中文回答 | 个人偏好 | 适用时可以跨项目沿用 |
| 联合索引的实验方法 | 记忆笔记 | 按层级和授权常驻或检索 |
| 版本公告和实验资料 | 个人知识库 | 查找资料、核对原文或委托研究时 |

打开「记忆与成本」搜「查询」，可以一起找到复习方式、读写分离练习和索引笔记。给索引笔记补上要比较的两种查询，保存后版本从 1 变成了 2。

[![本机搜索显示 L0、L2 和 L1 笔记。已更新至版本 2 的索引笔记仍有单独的模型授权入口。](docs/v5.1/assets/memory-search.jpg)](docs/v5.1/assets/memory-search.jpg)

图中两条笔记仍显示「授权发送给模型」。**能在本机搜到一条笔记，并不代表模型可以读到它。** 这里编辑的是记忆笔记，上一条例程检查的是独立的工作区文件。

[试一次进度更正](docs/v5.1/PREVIEW.md#study) · [编辑记忆](docs/v5.1/PREVIEW.md#memory-notes) · [三层笔记如何进入上下文](#memory)

<a id="research-demo"></a>

### 从研究结论回到原文

> 对比 Atlas 2.0 和 Cedar 1.4，哪一个声明支持 Linux？

这次选了两份虚构的版本资料。Agent 先读归档的 Atlas 公告，再定位获准补读的 Cedar 文档。报告给出各自的声明和引用编号，也列出还缺什么证据。

[![只读报告逐一对照两份声明。Atlas 2.0 声明支持 Linux，Cedar 1.4 声明不支持，当前项目尚未实测。](docs/v5.1/assets/research-report.jpg)](docs/v5.1/assets/research-report.jpg)

**Atlas 2.0 声明支持 Linux，Cedar 1.4 明确声明不支持。** 点引用编号可以定位原句和资料版本。报告同时标明两者都缺少项目实测，不能据此判断在自己的环境里能否运行。

需要持续跟踪时，可以给待复验项设置关注。[看 CPU 要求从 2 核升到 4 核后怎样提醒](docs/v5.1/PREVIEW.md#watch-demo)

**这条结论要写进 Wiki 吗？** 资料收件箱为同一份 Atlas 公告生成了独立的修订提案。旧页写着「Atlas 1.0 不支持 Linux」。审阅差异并批准后，2.0 的声明和来源脚注追加到原页。

[![在工作台搜索 Atlas 并定位原文。第 2 行保留 1.0 的限制，第 3 行追加 2.0 的声明，第 5 行标注手动粘贴、未作项目验证。](docs/v5.1/assets/wiki-search.jpg)](docs/v5.1/assets/wiki-search.jpg)

重新搜索 Atlas，右侧原文保留了两个版本的记录。第 5 行注明「手动粘贴，未作项目验证」。研究报告本身只读，不会自动改写 Wiki。

[回查报告引文](docs/v5.1/PREVIEW.md#research-report) · [查看写入前的差异](docs/v5.1/PREVIEW.md#wiki-review) · [研究与知识库设计](#knowledge)

<a id="receipt-demo"></a>

### 脚本修好了，两个目录都通过了吗？

> 检查 A、B 两个目录的报表脚本。结果应该是输入值的一半。修复后只重新验证 A，保留原始输入。

A、B 各有一份输入，共用 `report.py`。右侧时间线保留了两次失败、重读、编辑和最后一次成功。左侧回答把 **A 已通过** 和 **B 尚未复验** 分开列出。

[![两次命令失败后，Agent 重读并修改共享脚本。A 输入 14 得到 7，B 输入 22 尚未复验。](docs/v5.1/assets/task-timeline.jpg)](docs/v5.1/assets/task-timeline.jpg)

两次失败运行的是同一条命令。展开「核对最近任务」，最后一条成功回执指向第一次失败，右侧输入显示工作目录为 `A`。单独检查输出文件，`A/output` 的值是 7，`B/output` 没有生成。

[![最后一条本机回执指向最初失败的检查。右侧命令在 A 目录运行，退出码为 0。](docs/v5.1/assets/task-recheck.jpg)](docs/v5.1/assets/task-recheck.jpg)

断线后回到原对话，点「重新核对原任务」只查询已有记录，不会再次执行命令。

[读懂四条回执](docs/v5.1/PREVIEW.md#task-receipts) · [原任务复验](#recheck) · [交换目录顺序做实验](#aba)

---

**想亲自试试？** [安装 AegisPi](#双端快速启动) · [试用指南](docs/v5.1/PREVIEW.md) · [无密钥实验](#开发与验证)

<a id="architecture"></a>
<a id="架构与数据归属"></a>

## AegisPi 如何持续运行？

第二天没有调用模型，工作台怎么知道例程为什么跳过？修复对话已经结束，为什么还能查到最后一次复验针对哪条命令？

两件事都依赖**对话之外的记录**。AegisPi 的常驻程序称为**宿主**，它在启动任务前检查条件，执行过程中记录每次操作。需要模型参与时，由 **Pi Durable** 运行会话，在模型和工具之间传递结果。

| 环&#8288;节 | Pi Durable | AegisPi 宿主 |
| --- | --- | --- |
| 启动任务 | 接收输入，管理会话 | 调度、预检、提交去重 |
| 准备请求 | 提供上下文扩展点 | 选择项目与记忆，核对授权和预算 |
| 调用工具 | 执行工具，返回结果 | 选择执行环境，监测停滞 |
| 核对结果 | 保存会话轨迹 | 关联操作回执、复验和交付状态 |

**为什么分开保存？** Pi 的执行轨迹写入 `pi-durable.sqlite`。项目、记忆、审批和回执由宿主保存在 `aegis-gov.sqlite`。知识库的原文、Wiki 和简报保存在 Obsidian Vault 的 Markdown 文件中。这样升级执行引擎时，长期资料可以继续使用自己的存储结构。

代价是两个数据库各自提交。如果 Pi 刚建好会话，宿主还没保存回执就退出，重启后直接重发可能创建第二个会话。AegisPi 先按原提交键查证。[查看中断实验](tests/runtime/first-chat-recovery.ts) · [回看架构全览](docs/architecture/figures/overview.svg)

<details>
<summary>技术选型与源码分层 · React 19、Hono、Node.js 22、Pi SDK、SQLite</summary>

| 组件 | 技术选型 | 负责什么 |
| --- | --- | --- |
| [本机工作台](web/src/) | React 19 · Hono · SSE | 先加载会话快照，再订阅更新。事件序号出现缺口或事件流实例变化时，重新加载快照 |
| [Agent 运行时](src/runtime/pi-sdk/) | Node.js 22 · Pi Durable 1.12.0 | 由 Pi 统一调度会话、模型生成与工具任务。执行轨迹写入 `pi-durable.sqlite` |
| [宿主治理](src/governance/db.ts) | 内置 SQLite · WAL · FULL 同步 | `aegis-gov.sqlite` 保存项目、笔记、例程、审批、预算和操作回执。用事务和唯一约束控制状态变更 |
| [个人知识库](src/capabilities/cognitive/wiki-index.ts) | Obsidian Markdown · SQLite FTS5 | 原文、Wiki 和简报留在 Vault，检索时用版本和内容摘要核对索引与原件 |

服务端业务代码按 Web → 运行时 → 能力层 → 治理层单向依赖。只有运行时直接导入 Pi SDK。比如，模型申请读取一条笔记时，[召回工具](src/runtime/extensions/delegated-tools.ts)确定当前会话和模型接收方，[记忆模块](src/capabilities/memory/store.ts)执行查询，[治理策略](src/governance/policy.ts)分别判断哪些笔记可以读取、哪些正文可以发给这个模型。

</details>

[架构导读](docs/architecture/README.md) · [Pi SDK 选型记录](docs/adr/0027-pi-sdk-and-execution-environment.md) · [与 Anthropic 常驻 Agent 设计的对照](docs/architecture/README.md#always-on)

## 核心设计与实现

[任务何时启动](#runtime) · [带上哪些背景](#memory) · [结论依据什么](#knowledge) · [工具能做什么](#execution) · [中断后怎么办](#governance)

<a id="runtime"></a>

### 01　常驻运行时与 Agent Loop

[每日练习](#routine-demo)为什么能在第二天省掉一次模型调用？宿主的调度循环先找出到期计划，检查来源。只有需要处理时，才启动 Pi 的 Agent Loop，让模型根据工具结果决定下一步。

<a href="docs/architecture/figures/runtime.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/architecture/figures/runtime-mobile.svg">
    <img src="docs/architecture/figures/runtime.svg" width="100%" alt="Agent 运行时。对话与例程进入宿主，模型接收工具结果继续生成。子会话回报前复查授权，项目停滞时介入，重启按原提交查询。">
  </picture>
</a>

**唤醒后补几次？** 周期例程只处理最近一次到期时点。宿主用「例程 ID ＋ 计划时点」标识触发，在同一事务中登记触发记录并推进下次时间。网页预检比较内容摘要，文件预检比较元数据。文件内容相同但被重新写入，也可能触发分析。无变化记为 `SKIPPED`，无法读取记为 `FAILED`。

**启动后怎样避免空转？** Watchdog 查看最近 6 轮中的重复调用、参数变化但结构相同的调用，以及连续整轮出错的次数。任一计数达到 3 时，还要检查有没有新进展。受监督的项目任务首次停滞时会收到提示，仍无进展则停止。

**什么时候可以委派？** 获准时，`run_worker` 创建独立子会话，沿用父任务的预算，最多运行 8 轮。交回结果前，宿主复查来源许可和沙箱作业是否收尾。

[运行时详解](docs/architecture/runtime.md) · [Watchdog 源码](src/runtime/watchdog.ts) · [七次触发实验](docs/architecture/evaluation.md#demo)

<a id="memory"></a>

### 02　上下文工程与长期记忆

[索引笔记](#memory-demo)保存到版本 2 后，每轮都要发送全文吗？项目进度和个人偏好各自维护版本，**L0、L1、L2 只描述记忆笔记**。层级决定笔记如何使用，授权决定本轮能否发送。

<a href="docs/architecture/figures/memory.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/architecture/figures/memory-mobile.svg">
    <img src="docs/architecture/figures/memory.svg" width="100%" alt="记忆读写路径。项目和偏好分别保存，L0 按许可载入。三层笔记共用按需召回，引用最多两跳。长正文可移入 L2 并在 L0 留下指引。">
  </picture>
</a>

宿主在生成前组装项目背景和获准的常驻内容。模型要查细节时，再调用 `memory_recall`。每次请求发出前，宿主都会复查资料来源和模型接收方。

| 笔&#8288;记 | 写入方式 | 进入上下文的时机 |
| --- | --- | --- |
| **L0 常驻** | 由你指定，或接受整理建议后留下短指引 | 获准后进入快照。最多 12 条，连同标题、版本和标识合计 2,200 字符 |
| **L1 按需** | 记忆编辑器新建笔记的默认层 | 检索命中或沿笔记引用找到时 |
| **L2 按需** | 在对话中点「存为笔记」，或保留移出 L0 的正文 | 与 L1 共用检索路径，可保留原文和来源关系 |

**为什么选择本机全文检索？** `memory_recall` 同时搜索三层，无需为笔记生成向量。SQLite FTS5 用 BM25 排序。中文查询再结合 `Intl.Segmenter` 分词、完整短语和连续两三个字的片段打分。代价是中文重排需要扫描预筛后的候选，缺少共同词项的跨语言表达也容易漏掉。

**引用最多展开两跳。** 每一跳都要检查读取范围、有效期和发送许可。超出长度预算时跳过整条笔记，避免截掉末尾的「仅限测试环境」等条件。只有实际返回的笔记才会继续扩展。

**后台整理。** Dreaming 对 L1、L2 笔记按标题分组，再用词项集合的 Jaccard 相似度筛选跨组的疑似重复或冲突。整理默认在本机进行。接受迁移建议时，宿主重查版本，把长正文移入 L2，在 L0 留下指向原文的短笔记。模型可以提议写入 L1 或 L2，不能自行增加常驻内容。

**对话太长怎么办？** 手动压缩时，Pi Durable 会将较早的消息整理成摘要，保留近期消息。接近上下文上限时，也会自动尝试压缩。生成摘要需要再次调用模型，宿主会单独核对资料能否用于压缩，并以 `compaction` 为用途预留费用。

一份文件可以获准用于主对话，却不能用于压缩。即使摘要请求已经发出，生成期间撤销许可也能阻止返回的摘要进入后续上下文。

[上下文组装](docs/architecture/runtime.md#context) · [记忆与检索算法](docs/architecture/memory.md) · [八种压缩场景](docs/architecture/memory.md#compaction) · [压缩测试](evals/v5-m7/compact.ts) · [召回测试](tests/memory/v41-recall.ts)

<a id="knowledge"></a>

### 03　持续研究与个人知识库

[研究报告](#research-demo)引用的资料只说明 Atlas 2.0 支持 Linux。如果更新后的安装文档提高了 macOS 和 Linux 上的 Node.js 版本要求，需要提醒 Windows 用户吗？判断之前，先核对原文说的是哪个版本、平台和条件。

<a href="docs/architecture/figures/knowledge.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/architecture/figures/knowledge-mobile.svg">
    <img src="docs/architecture/figures/knowledge.svg" width="100%" alt="网页复查与原文证据。Atlas 示例仅完整平台范围满足条件，下一次有效观察与历史比较。研究与 Wiki 发布另行核对来源。">
  </picture>
</a>

**网页关注如何判断变化？** 图中的规则关注 Windows 11 ARM64，原文只提到 macOS 和 Linux。宿主保留上次有效测量，本次记为 `unknown`。首次有效观察建立基线。后续变化影响判定或测量值、同时满足规则时才提醒。[看一次从 2 核到 4 核的复查](docs/v5.1/PREVIEW.md#watch-demo)

**多轮研究如何使用证据？** 在 Atlas 和 Cedar 的比较中，模型先请求定位第二份资料，再提议结束。宿主只允许读取获准的原文。符合条件的比较任务最多提供 18 条编号证据，分别校验能力与限制引用。Cedar 的「不支持 Linux」可以解释限制，不能用来证明支持该平台。[查看三步执行记录](docs/architecture/knowledge.md#steps)

**旧结论怎样保留？** 资料编译为已有 Wiki 页面生成修订提案，用户审阅后再写入 Markdown。并发改动会留下冲突副本。检索时，SQLite FTS5 先从可见页面中检索候选，宿主再核对版本和摘要，返回原文行号与字节范围。

[判定与检索实现](docs/architecture/knowledge.md) · [研究循环](src/runtime/research-loop.ts) · [跨语言漏检案例](#retrieval)

<a id="execution"></a>

### 04　工具调用与原任务复验

[报表修复](#receipt-demo)要在真实目录里执行 Python。只汇总已经取得的数据时，QuickJS 就够了。宿主先按会话和授权选择执行环境，再核对每次实际调用，避免模型生成期间已经撤销的权限继续生效。

<a href="docs/architecture/figures/execution.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/architecture/figures/execution-mobile.svg">
    <img src="docs/architecture/figures/execution.svg" width="100%" alt="工具分派与复验。可信本机检查原页租约，其他会话分别核对计算与目录授权。检查失败后重读文件、关联修改，再按原操作复验。">
  </picture>
</a>

| 任&#8288;务需&#8288;要什&#8288;么 | 执行方式 | 能力范围 |
| --- | --- | --- |
| 统计已取得的数据 | QuickJS Code Mode | 32 MiB、30 秒。无直接文件和网络接口。只读工具桥接需要单独启用 |
| 操作指定目录 | 受管目录工具 | 查找、读取和创建文件。绑定后移除通用工作区工具和 Worker 委派入口 |
| 运行预先配置的离线作业 | Worker 与 Docker | 未绑定目录且获准委派时，运行中的 Worker 可选择模板，不能自由拼接命令 |
| 使用本机项目的真实工具链 | 可信本机 | 仅原前台提交能使用获准的 `read`、`edit`、`write`、`shell`。子任务不能继承委托 |

**谁能让本机命令继续运行？** 可信本机默认关闭。启用后，只有发起任务的页面能续期，每次最多 15 秒。AegisPi 复用 Pi 的 `NodeExecutionEnv` 执行命令。取消命令后，子进程仍可能存活。为此，Windows 用 Job Object 管理进程，Linux 用独立会话和进程组回收命令。命令以当前账户运行，可能访问项目外的文件和网络。停止任务不会撤销已发生的写入。

<a id="recheck"></a>

**怎样证明复验的是原检查？** 在[前面的双目录任务](#receipt-demo)里，脚本名和参数都一样，只有工作目录不同。AegisPi 把复验绑定到具体的失败记录。

1. **标记检查。** `shell` 用 `verification` 区分验证与探索。宿主记录原命令、参数、工作目录和退出码。
2. **关联修改。** 失败后，Agent 在后续轮次重读相关文件。若修改能对应多条失败记录，写入前用 `forCheck` 选定目标。
3. **核对结果。** 宿主核对原操作和修改依据，用 `recheck_of` 关联前后两份回执。另起的成功命令不能代替原检查。

[工具与执行环境](docs/architecture/execution.md) · [原检查关联算法](src/runtime/foreground/verification.ts) · [双目录实验](#aba) · [原检查复验为何被拒绝](#live04)

#### 这次提交会带上哪一处改动？

Git 审阅分别比较 `HEAD → 索引` 和 `索引 → 工作区`。下图中，免邮门槛从 100 改为 99，运费从 8 改为 6。只有第一处已暂存，会进入普通的 `git commit`。要确认改动来自哪次任务，还需要查看直接编辑回执。

[![Git 只读审阅。免邮门槛变化已暂存，运费变化未暂存。](docs/v5.1/assets/git-review.png)](docs/v5.1/assets/git-review.png)

<sub>Windows 工作台实拍，使用合成订单项目。审阅时没有调用模型，Git 索引前后字节一致。[试读这份差异](docs/v5.1/PREVIEW.md#git)</sub>

<a id="governance"></a>

### 05　权限、预算与中断恢复

[检索笔记](#memory-demo)和[运行报表脚本](#receipt-demo)用到不同权限。本机读取、向模型披露、执行命令分别授权。即便资料已经出现在对话历史里，下一轮使用时也会重新核对。

**如果页面上没有结果，能重试吗？** 先查原操作走到了哪一步。邮件可能已经被服务器接收，模型请求却可能还没离开电脑。

<a href="docs/architecture/figures/governance.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/architecture/figures/governance-mobile.svg">
    <img src="docs/architecture/figures/governance.svg" width="100%" alt="邮件写入与模型费用。批准和领取分两步，发送中断无回执时等待人工核对。模型费用按请求是否发送及实际用量处理。">
  </picture>
</a>

**批准提案和领取发送权分两步完成。** 以发邮件为例，第一次条件更新（CAS）批准当前版本的提案，在同一事务中建立唯一的 `READY` 操作和唤醒记录。第二次由执行方将 `READY` 改为 `SUBMITTING`，只有更新成功的一方能发送。

若重启时仍处于 `SUBMITTING` 且没有可靠回执，就保留 `UNKNOWN` 等待人工核对。[模拟 SMTP 测试](tests/governance/external-effect-recovery.ts)在服务器收信后中断宿主，重启后重放信号，再次重启，服务器总共收到 **1 封邮件**。代价是发送前一刻退出的邮件也可能需要人工核实。

**模型费用按请求记账。** 生产、影子和摘要三个预算池用整数微美元记账。请求发出前，同时预留任务和当日额度。已知请求未发出时可以释放预留。请求已发出而用量迟迟未到时，先按费用上界记账，保留原请求，不自动重发。迟到的可信用量回到原账户结算，即使已经跨日。

**MCP 工具只改了描述，还能沿用上次的批准吗？** 在工作台实验中，只读工具的名称和参数都没变。刷新列表后，AegisPi 检测到指纹变化，重新隔离了工具。用旧定义提交审批收到 HTTP 409，服务端没有收到新的调用。

启动受控 MCP 服务前，宿主用 SHA-256 核对程序文件。连接后，工具指纹覆盖名称、描述、输入结构和读写属性。调用出错时，桥接层把协议和传输异常转换为预定义错误码，避免把远端报错原文带回对话。

[权限与恢复设计](docs/architecture/governance.md) · [MCP 工具变更实验](docs/architecture/governance.md#mcp) · [请求检查](src/runtime/pi-sdk/request-guard.ts) · [预算账本](src/governance/budget.ts) · [迟到用量测试](tests/governance/late-usage.ts)

<a id="evaluation"></a>
<a id="v51-的实测结果"></a>

<a id="agent-评测与工程实践"></a>

## 怎样评测一个 Agent？

[报表演示](#receipt-demo)固定了模型的工具选择，可以检查系统是否执行了正确的操作。换成真实模型，代码改对了，任务就算完成了吗？

下面分三组核对。[真实模型](#live04)看任务最终有没有交付，[工具实验](#aba)检查复验有没有跑错目录，[Wiki 检索](#retrieval)检查返回的片段是否真的包含答案。

<a id="live04"></a>

### 真实模型 · 代码改对了，复验为什么仍会失败？

v5.1 的六道核心题**首轮通过 4/6**。修复后，每题最近一次有效结果合计 **6/6**，涉及不同构建。失败题已经参与调试，无法据此推算日常成功率。下面是同一道跨文件修复题的三次取样。

| 同&#8288;一&#8288;道&#8288;题 | 实际发生了什么 | 评测结论 |
| --- | --- | --- |
| [第一次](docs/v5.1/RESULTS.md#s5) | 模型反复猜文件名，没找到入口，Watchdog 终止任务 | 文件未改，未交付 |
| [第二次](docs/v5.1/RESULTS.md#s5--b1cafeaf-同题复验) | 失败后漏读了中间依赖。代码改对了，另起的检查通过，原检查的复验被拒绝 | 功能通过，原任务复验失败 |
| [第三次](docs/v5.1/RESULTS.md#final-review) | 宿主在写入前指出漏读的依赖。模型补读后只改一处条件。原命令以相同参数重跑，退出码从 1 变为 0，用户收到结果 | 修复、复验和交付均通过 |

第二次失败暴露了验证时机的问题。独立测试确认代码已经修好，但原检查缺少关联修改的依据。后续版本把依赖检查提前到写入之前，沿已读文件中的显式引用找出漏读的中间模块，提示模型补读后再修改。[复验算法](src/runtime/foreground/verification.ts) · [失败复盘](docs/architecture/evaluation.md#live04)

**[学习进度](#progress)改过一次，新对话会沿用哪个版本？** [学习接续专项](docs/v5.1/RESULTS.md#delivery-ui)单独计分。五次真实模型交互覆盖冷启动接续、进度更正和跨项目隔离。用户确认更正后，重启程序并新建对话，模型采用了更新后的下一步。切换项目后，只保留适用的偏好。

五次交互共收到 **4 份正文和 1 张待选择卡**。第二次交互停在选择卡，原脚本只等待最终正文，超时仍记失败。自然跨周接续尚未实测。

<a id="aba"></a>

### 工具实验 · 如何发现 Agent 重跑了错误的目录？

把模型决策固定成脚本，让真实 Python 进程运行。除了[前面展示的 A、B、A](#receipt-demo)，再交换失败顺序和目标目录。每次由进程记录启动位置，测试独立读取输入、输出和操作回执。

<a href="docs/architecture/figures/evaluation.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/architecture/figures/evaluation-mobile.svg">
    <img src="docs/architecture/figures/evaluation.svg" width="100%" alt="双目录复验。只有 A 获得新输出。交换顺序与选定目标，独立核对进程日志、文件产物和回执关联。">
  </picture>
</a>

图中的 `ABA` 表示先后在 A、B 检查，修复后只复验 A。A 输出 7，B 没有新输出。若程序总是重跑最近一次失败的检查，`ABB` 和 `BAA` 仍会通过，**只有 `ABA` 和 `BAB` 能暴露这个错误**。[四组预期与判据](docs/architecture/evaluation.md#aba) · [本地复现](#开发与验证)

<a id="retrieval"></a>

### Wiki 检索 · 命中页面后，片段里有答案吗？

评测使用 [21 页合成 Wiki 和 46 条双语查询](evals/retrieval/bilingual-fixtures.ts)，按产品默认长度截取片段，每条查询最多返回 5 页。

| 观察项 | 结果 | 含义 |
| --- | --- | --- |
| 相关页平均召回率 | **98.75%** | 40 条有答案的查询，逐题计算召回率后取平均 |
| 首条片段覆盖直接答案 | **39/40** | 有 1 题找到了相关页，返回片段却没有覆盖标注的答案 |
| 无答案查询返回空结果 | **6/6** | 这 6 题均未返回页面 |
| 结果中混入已标注的干扰页 | **14/46** | 首条命中正确时，后续候选仍可能包含相似但不适用的页面 |

漏掉直接答案的是[第 37 题](docs/architecture/evaluation.md#q37)。中文查询「配对备份 崩溃恢复 引擎不可用」找到了中文备份流程，真正说明引擎不可用时能恢复哪些数据的英文页却没有被召回。

以上数据来自 Windows 上的 `v5.1.0` 本地复测，仅衡量这组固定题目的 Wiki 检索表现。记忆笔记召回和模型最终回答另行评估。[计分口径与复测环境](docs/architecture/evaluation.md#retrieval) · [复现命令](#开发与验证)

<details>
<summary>查看各层评测的方法、证据和源码</summary>

| 评测层次 | 方法 | 独立核对的证据 |
| --- | --- | --- |
| [Wiki 检索](evals/retrieval/score.ts) | 固定中英文题集，按开发集和留出集分别计分 | 相关页召回率、首个相关结果的排名、原文字节范围和无答案查询的误召回 |
| [工具执行](evals/v5-m6/projects.ts) | 脚本模拟模型调用，真实 Python 进程执行 | 启动目录、原始输入、输出文件、退出码和回执关联 |
| [故障恢复](tests/runtime/first-chat-recovery.ts) | 在 Pi 创建会话后、宿主保存回执前中断进程 | 重放原请求后，检查是否新增会话或费用预留 |
| [真实模型交付](docs/v5.1/RESULTS.md#s5) | 保留首轮失败，修复后按原题复验 | 独立检查修改和产物，核对原命令是否重跑、客户端是否收到最终答复 |

</details>

[评测设计](docs/architecture/evaluation.md) · [本机复测记录](docs/architecture/evaluation.md#offline) · [v5.1 验收记录与失败复盘](docs/v5.1/RESULTS.md#delivery) · [发行检查记录](https://github.com/NorthAdb/AegisPi/pull/13/checks)

## 双端快速启动

| 你想先做什么 | 从这里开始 |
| --- | --- |
| 浏览工作台 | [查看截图与试用示例](docs/v5.1/PREVIEW.md)，无需安装 |
| 复现实验 | 完成下方构建后进入[开发与验证](#开发与验证)，无需模型密钥或个人实例 |
| 在自己的电脑上使用 | 按以下步骤创建新实例，首次对话前配置模型、权限与预算 |

准备在本机使用时，请检出 [v5.1.0](https://github.com/NorthAdb/AegisPi/tree/v5.1.0)，在仓库根目录运行以下命令。只使用新目录，保留原程序和原数据。**不支持原地升级**。不要沿用旧的 `.env`、凭据或实例目录。

### 1. 构建工作台

使用 Node.js `22.23.5`、内置 SQLite `3.54.1` 和 npm `10.9.9`，与开发和 CI 验证环境保持一致。可通过 `fnm`、`nvm` 或 [Node.js 官方归档](https://nodejs.org/en/download/archive/v22.23.5) 获取该版本。

按锁文件安装根目录和前端依赖，构建后由宿主提供静态页面。演示时不要启动 Vite 开发服务器。[查看 v5.1.0 保留的四项依赖风险](docs/v5.1/RESULTS.md#delivery-deps)。

```sh
node -p "process.version + ' / SQLite ' + process.versions.sqlite"
npm --version
npm ci
npm ci --prefix web
npm run typecheck
npm run build --prefix web
```

### 2. 初始化独立实例

把 `<新目录>` 替换为仓库外的全新绝对路径。先单独执行第一条检查。仅当返回 `empty` 时才继续初始化，最后一条应返回 `current`。结果不符时先[核对安装身份](docs/v5/INSTALLATION.md#新建实例)。

```sh
node src/index.ts --data-dir "<新目录>" --check-installation
node src/index.ts --data-dir "<新目录>" --initialize-only
node src/index.ts --data-dir "<新目录>" --check-installation
```

### 3. 打开 AegisPi

**Windows**　确认端口 4310 空闲，指定一个已存在的快捷方式目录。运行后双击生成的 `AegisPi.lnk`，按[首次登记步骤](docs/v5/INSTALLATION.md#console)用本机控制台口令确认。日常从同一入口打开。

```powershell
node scripts/create-desktop.ts "<新目录>" "<快捷方式目录>" 4310
```

**Linux**　从本机终端打开，按[手工登录说明](docs/v5/INSTALLATION.md#linux)取得该实例的控制台口令。

```bash
export AEGISPI_DATA_DIR="<新目录>"
bash scripts/manage-local.sh open
```

### 4. 发送第一条消息前

- 发送对话前，在[模型设置](docs/v5/INSTALLATION.md#第一次配置模型)里核对模型、接收地址、披露范围与预算。模型调用可能收费。项目资料、一般命令诊断和本机账户执行分别授权。
- [可信本机](docs/v5/INSTALLATION.md#local)默认关闭。启用后程序以当前系统账户运行，可能访问项目外的文件和网络。停止任务不会撤回已经发生的写入。
- 可选加密历史默认关闭。文件撤销和轻量保存未开放。[配对备份](docs/v5/INSTALLATION.md#普通重启和恢复)只用于同构建离线核对，工作区和 Vault 需要另行保护。

## 开发与验证

完成[依赖安装和构建](#1-构建工作台)即可运行本节的离线检查。它们使用临时数据，无需配置模型密钥或启动个人实例。

运行[包含撤权场景的七次例程触发实验](docs/architecture/evaluation.md#demo)，查看输出中的 `workspacePhysicalRequests` 和 `noChangePhysicalRequests`。前者应为 2，后者应为 0。脚本还会检查其他来源和 Worker，总请求数包含这些额外用例。

```sh
node tests/runtime/routines-worker.ts
```

要复现[双目录案例](#aba)，请在一份可写的独立仓库副本中准备好 Python 3（Windows 用 `python`，Linux 用 `python3`）。运行下列命令可看到两个单目录和四个双目录用例。它们会创建临时项目并启动真实进程，模型由本机测试程序模拟。

```sh
node evals/v5-m6/projects.ts --checks-only
```

验证任务查询和首次提交中断恢复。

```sh
node tests/governance/task-facts.ts
node tests/runtime/first-chat-recovery.ts
```

第一项验证查询不写库，撤权后无法再读取。第二项在 Pi 创建会话和宿主保存回执之间强制中断子进程。预期看到 `PASS first-chat crash 73, replay 409, no new conversation or reservation`。子进程退出 73 是预设故障，测试本身应退出 0。

复现[双语 Wiki 检索](#retrieval)时，测试会核对题集和基准文件的版本，在临时目录建索引，分别按固定片段预算和产品默认预算计分。最后一行的 `product` 列出开发集、留出集和全题集结果。

```sh
node evals/retrieval/full.ts --full
```

[工程测试指南](tests/README.md) · [GitHub Actions](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml) · [v5.1 验收记录与失败复盘](docs/v5.1/RESULTS.md#delivery) · [文档中心](docs/README.md)

## 延伸阅读

- [架构导读](docs/architecture/README.md)从一次任务进入源码，说明 Pi 与宿主各自的职责，以及 React、TypeScript、SQLite 和 Markdown 如何配合。
- [试用指南](docs/v5.1/PREVIEW.md)覆盖学习、开发、日常事务与异常核对。[安装与恢复](docs/v5/INSTALLATION.md)说明双端启动、权限和备份。已有旧版本时请先查看[本版变化与限制](docs/v5/CHANGELOG.md)。
- 常驻架构的设计参考了 Anthropic 的 [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents)。[设计对照](docs/architecture/README.md#always-on)列出 AegisPi 如何处理触发、记忆、许可与交付。

<details>
<summary>历史版本与验收记录</summary>

以下成绩只对应各自版本。

| 版本 | 历史记录 |
| --- | --- |
| `v1-zero-trust-baseline` · `3a88b68` | 327/327 |
| `v2-zero-trust-runtime-baseline` · `6e5315c` | [Stage 1–3 与 R-14](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) |
| `v3.0.0` · `73477cd` | [交付验收](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3-FINAL-ACCEPTANCE.md) · [含真实模型的三轴评测](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md) |
| `v3.1.1` · `ac333f0` | [v4 起点与跨平台记录](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3.1-ACCEPTANCE.md) |
| [v4.1.0](https://github.com/NorthAdb/AegisPi/tree/v4.1.0) · `57c41cf` | [版本说明与历史验收](docs/v4/CHANGELOG.md#v410) · [维护分支](https://github.com/NorthAdb/AegisPi/tree/v4) |
| [v5.0.0](https://github.com/NorthAdb/AegisPi/tree/v5.0.0) · `3f246d5` | [原版安装](https://github.com/NorthAdb/AegisPi/blob/v5.0.0/docs/planning/V5-INSTALLATION.md) · [工程验收](docs/v5/archive/V5-M8-RESULTS.md#release-checks) |

</details>
