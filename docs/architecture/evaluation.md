# 怎样判断 Agent 把任务做完了

[项目首页](../../README.md) · [架构导读](README.md) · [常驻调度](runtime.md) · [记忆](memory.md) · [知识](knowledge.md) · [工具](execution.md) · [治理](governance.md) · **评测**

一个看似正确的答案，可能来自错误的目录、错误的文档版本，或者一条根本没运行过的命令。AegisPi 把证据分成检索结果、工具轨迹、外部产物和客户端实际收到的答复。

<a id="demo"></a>

## 两组离线对照实验怎样复现

[首页工作台实拍](../../README.md#tour)展示了用户能查到的记录。下面两组实验额外覆盖撤权、拒绝修改等情况，使用独立的测试数据。计划次数、工具记录数和回执编号都以各自那次运行为准。

两张图来自 Windows 上的 `v5.1.0` 工程树（`22f62edc`），Node.js `22.23.5`、SQLite `3.54.1`。使用隔离目录、合成资料和本机模拟模型。取样时在测试进程中增加只读查询，提取触发记录和任务详情。随后用原始测试脚本分别运行 `node tests/runtime/routines-worker.ts` 和 `node evals/v5-m6/projects.ts --checks-only`，退出码均为 0。原始脚本输出汇总和启动顺序，不打印逐条回执。图中展示所选记录，不包含实际用户数据。[运行命令](../../README.md#开发与验证)

### 七次触发，两次模型请求

<a href="figures/routine-run.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="figures/routine-run-mobile.svg">
    <img src="figures/routine-run.svg" width="100%" alt="七个模拟计划时点，前三次读取未获授权。授权后首次分析，文件未变时跳过，更新后再分析，撤权后预检失败。总计两次模拟模型请求。">
  </picture>
</a>

例程记录取自 [`routines-worker.ts`](../../tests/runtime/routines-worker.ts) 的工作区片段。[首页的每日练习](../../README.md#routine-demo)也出现了与这里第 4 至第 6 次相同的结果。实验时钟每天推进一次，`routine_triggers` 依次记录三次 `FAILED`、一次 `SUCCEEDED`、一次 `SKIPPED`、一次 `SUCCEEDED` 和一次 `FAILED`。图中日期来自模拟时钟。工作区预检比较[文件元数据](../../src/capabilities/workspace/reader.ts)，包含路径、大小和时间戳。相同内容被重写后，元数据也可能变化。

### 七条工具记录，四条本机回执

<a href="figures/task-receipt.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="figures/task-receipt-mobile.svg">
    <img src="figures/task-receipt.svg" width="100%" alt="按任务回执与进程日志整理。A 和 B 首次检查均失败，重读并修复共享脚本后只复验 A。A 退出码为 0，输出 7。B 没有新输出。">
  </picture>
</a>

这次修复取自 `dualA`。取样时从工作台使用的[查询接口](../../src/web/conversation-writes-routes.ts)读取该次运行的 `run.local`。两条失败、一条写入、一条成功复验。图中标识只取末四位，重跑时会变化。核对时看最后一条 `recheckOf` 是否指向第一条操作，再从独立的启动日志和输出文件核实目录及产物。

[首页的任务时间线](../../README.md#receipt-demo)有 5 条工具记录，实验里有 7 条。除两次失败、一次写入和一次复验，还有一次重读和两次被拒绝的修改尝试。工具记录数和本机操作回执数因此不同。[任务查询逻辑](../../src/governance/task-facts.ts)按记录之间的关联取数。[工作台](../../web/src/components/TaskFacts.tsx)将已记录回答和送达未确认分开显示。

<a id="aba"></a>

## 为什么双目录实验需要四种顺序

<a href="figures/evaluation.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="figures/evaluation-mobile.svg">
    <img src="figures/evaluation.svg" width="100%" alt="双目录复验。只有 A 获得新输出。交换顺序与选定目标，独立核对进程日志、文件产物和回执关联。">
  </picture>
</a>

[工程用例](../../evals/v5-m6/projects.ts)让模型按脚本调用工具，真实 Python 进程在启动时记录工作目录。共享脚本读取当前目录的输入，因 `n//0` 报错。随后重读脚本并改成 `n//2`。两次失败都可关联时，用例先尝试不选目标和使用无效引用，两次都应拒绝。

| 首次检查顺序 | 写前选定 | 启动日志 | 应当读到 |
| --- | --- | --- | --- |
| A、B | A | `ABA` | 只有 A 输出 7 |
| A、B | B | `ABB` | 只有 B 输出 11 |
| B、A | A | `BAA` | 只有 A 输出 7 |
| B、A | B | `BAB` | 只有 B 输出 11 |

若实现只取最近一次失败，`ABB` 与 `BAA` 仍会看似正确。另两种顺序能暴露这个问题。用例还核对输入未被改写、输出文件、真实退出码和唯一的 `recheck_of` 关系。[复现命令](../../README.md#开发与验证)

<a id="live04"></a>

## 一道跨文件修复题，为什么改对了仍会判失败

| 真实取样 | 独立观察 | 结论 |
| --- | --- | --- |
| [第一轮](../v5.1/RESULTS.md#s5) | 未找到入口，重复探索后停止，文件未改 | 未交付 |
| [第二轮](../v5.1/RESULTS.md#s5--b1cafeaf-同题复验) | 已改对，另起的检查通过。但失败后漏读中间模块，原检查复验被拒，进程没有启动 | 功能与交付通过，原操作关联失败 |
| [第三轮](../v5.1/RESULTS.md#final-review) | 写前检查促使模型重读中间模块与目标，只改一处条件。原命令同参退出 0，有唯一关联，用户收到结果 | 通过 |

第二轮说明了两个判据的差异。独立检查能证明修改后的程序在这组输入上工作。要证明 Agent 自己完成了原任务，还要看它有没有按承诺复验原检查。

v5.1 核心六题首轮通过四题。后续针对失败题修复并复验，每题最近一次有效结果跨构建汇总为六题通过。重复用过的题目已经参与调试，不能再当作未见样本。扩展题 LIVE07 至 LIVE09 未运行。[完整交付审查](../v5.1/RESULTS.md#delivery)

<a id="retrieval"></a>

## 检索评测要检查引用窗口

[B02 计分器](../../evals/retrieval/score.ts)使用 [21 页 Wiki 与 46 条查询](../../evals/retrieval/bilingual-fixtures.ts)。它核对命中的路径、首个相关结果的排名、返回片段与原文件字节是否相符，还检查片段是否真的覆盖答案所在位置。标题命中却缺直接证据、混入相似但错误的页面，都有单独记录。

这组用例度量 Wiki 检索。记忆笔记的授权、按域召回和引用扩展另查[记忆测试](../../tests/memory/)。两者不能共用一组准确率。

### v5.1.0 本地复测

Windows，工程提交 `22f62edc813673bdb298510b4e6fad758624a3ed`，Node.js `22.23.5`，内置 SQLite `3.54.1`。在仓库根目录执行 `node evals/retrieval/full.ts --full`，退出码 0，K06 返回 `PASS`。仅使用仓库合成题集和临时数据库。此次未调用模型，也未在 Linux 或 CI 复测。

[评测入口](../../evals/retrieval/full.ts)先核对题集和基准文件指纹。[测量程序](../../evals/retrieval/measure.ts)在只读模式下查询两遍，核对计分结果一致。固定片段预算（`comparable`）和产品默认预算（`product`）下，下表各项结果相同。

| 题集 | 有答案 / 无答案 | 平均召回率 | 平均倒数排名 MRR | 首条片段含直接答案 | 无答案却返回页面 | 混入标注干扰页的查询 |
| --- | --- | --- | --- | --- | --- | --- |
| 开发集 | 23 / 3 | 97.83% | 1.00 | 22/23 | 0/3 | 8/26 |
| 留出集 | 17 / 3 | 100% | 1.00 | 17/17 | 0/3 | 6/20 |
| 合计 | 40 / 6 | 98.75% | 1.00 | 39/40 | 0/6 | 14/46 |

每题最多取 5 页。召回率和 MRR 只统计有答案的题目。MRR 用首个相关页的排名倒数取平均，相关页可以只提供背景。首条片段还需要覆盖标为直接答案的原文字节区间。干扰页统计检查整组候选，同一题即使混入多页也只计一次。因此，首位相关、引文不足和候选混入干扰页可以同时发生。

<a id="q37"></a>

### 第 37 题为什么排名满分，却缺少直接答案

开发集的 [`b02-q37`](../../evals/retrieval/bilingual-fixtures.ts) 用中文查询「配对备份 崩溃恢复 引擎不可用」。在产品默认片段预算下复查这道题，返回列表只有一页。

| 标注的页面 | 在题目中的作用 | 实际结果 |
| --- | --- | --- |
| `Long-Backup-Playbook.md` | 中文背景，介绍配对备份流程 | 排名第一，片段覆盖背景 |
| `CrossLang-Recovery.md` | 英文直接答案，说明执行引擎数据库不可用时的恢复范围 | 未召回 |

两页相关材料只找到一页，所以这题的召回率为 1/2。相关页排第一，倒数排名为 1。直接答案所在的页没有进入候选集，扩大已返回片段也无法补上这段证据。这是固定题集中的一次跨语言漏检，题面中的恢复设定不代表产品的[实际恢复合同](../v5/INSTALLATION.md#普通重启和恢复)。

复现时运行 [`node evals/retrieval/full.ts --full`](../../README.md#开发与验证)，查看 `budget` 为 `product` 的输出对象，在 `rows` 中查找 `b02-q37`。对照 `paths`、`background`、`direct` 和 `rank` 四个字段。

<a id="offline"></a>

## 从机制到可复现的测试

以下检查与上方 Wiki 复测使用相同的工程提交、Windows 和 Node.js 环境，单项退出码均为 0。使用临时目录或内存数据库，涉及模型的请求由本地测试程序应答。表中数字对应各自的合成样本。

| 运行命令 | 如何判定 |
| --- | --- |
| [`node tests/memory/v41-resident.ts`](../../tests/memory/v41-resident.ts) | 核对常驻容量、版本许可、撤权和重启后的快照 |
| [`node tests/memory/v41-recall.ts`](../../tests/memory/v41-recall.ts) | 4 条样例与 4 条留出问法首位均命中，6 条无关查询均返回空。另查跨域引用和返回条目登记 |
| [`node tests/runtime/dreaming.ts`](../../tests/runtime/dreaming.ts) | 检查安静时段与建议处理。默认摘要请求 0 次，主动启用的用例发起 1 次模拟摘要请求 |
| [`node evals/v5-m7/compact.ts`](../../evals/v5-m7/compact.ts) | [八种压缩场景](memory.md#compaction)覆盖手动、阈值、超窗、再次超窗、模糊错误、中断、拒权和撤权。核对实际请求、保留的消息和费用预留 |
| [`node tests/runtime/mcp.ts`](../../tests/runtime/mcp.ts) | [自定义 MCP 工作台实验](governance.md#mcp)使用已构建的前端、本机无头浏览器和模拟服务。定义变化后新增调用 0 次，另行审批的写入 1 次，脚本变动后连接返回 409 |
| [`node tests/research/citations-and-sources.ts`](../../tests/research/citations-and-sources.ts) | 校验引文、证据用途和独立来源判定 |
| [`node tests/runtime/code-mode.ts`](../../tests/runtime/code-mode.ts) | 只读桥接完成 3 次获准的 MCP 调用，写入次数为 0 |
| [`node tests/runtime/code-mode.ts --limits`](../../tests/runtime/code-mode.ts) | 40 MiB 分配被拒。脚本请求运行 90 秒，实测约 30.1 秒超时。另查主动取消 |
| [`node tests/governance/task-facts.ts`](../../tests/governance/task-facts.ts) | 查询未产生数据库写入，撤权后拒绝继续读取 |
| [`node tests/runtime/first-chat-recovery.ts`](../../tests/runtime/first-chat-recovery.ts) | 故障子进程退出 73，重放返回 409，没有新增会话或费用预留 |

## 工程验证和真实使用的边界

- [只读状态查询](../../tests/governance/task-facts.ts)、[首次提交中断](../../tests/runtime/first-chat-recovery.ts)和[模拟邮件接收](../../tests/governance/external-effect-recovery.ts)分别验证不同的失败位置。
- [学习接续最终取样](../v5.1/RESULTS.md#delivery-ui)收到四份正文和一张待选择卡。原脚本超时失败，不能把卡片算成已交付的第五份正文。自然跨周接续还缺实测。
- [重复任务对照设计](../../evals/follow/README.md)记录准备、审阅、纠错和维护时间。仓库里的合成计分演练无法证明现实中节省了多少时间。
