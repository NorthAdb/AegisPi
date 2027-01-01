# 从网页变化到可核对的知识

[项目首页](../../README.md) · [架构导读](README.md) · [常驻调度](runtime.md) · [记忆](memory.md) · **知识** · [工具](execution.md) · [治理](governance.md) · [评测](evaluation.md)

打开一份更新过的文档，通常要判断三件事。页面哪里变了？变化适用于我的环境吗？这条结论值得写回笔记吗？AegisPi 分别保留观察记录、研究证据和 Wiki 提案。

<a href="figures/knowledge.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="figures/knowledge-mobile.svg">
    <img src="figures/knowledge.svg" width="100%" alt="网页复查与原文证据。Atlas 示例仅完整平台范围满足条件，下一次有效观察与历史比较。研究与 Wiki 发布另行核对来源。">
  </picture>
</a>

## 网页变了，什么时候提醒

[关注用例](../../tests/follow/conditions.ts)里的 Atlas 2.0 是合成材料。它明确要求 macOS 或 Linux 上的 `tool run` 使用 Node.js 24.21.0 或更高版本。保持其他字段不变，只调整 `scope`，就能看出规则的边界。

| 范围 | `judgeWatch` 结果 | 如何解读 |
| --- | --- | --- |
| macOS 或 Linux | `met` | 适用范围和版本条件都符合 |
| Linux | `unknown` | 这个例子里，规则没有把组合范围拆成单个平台 |
| Windows 11 ARM64 | `unknown` | 原文没有该平台的依据 |

仓库用例覆盖第一行和第三行。第二行在同一夹具上把范围改成 Linux 就能复现。后两行都不能推出「不支持该系统」。

[关注运行时](../../src/runtime/watch-runtime.ts)读取页面，检查当前规则、来源和内容是否完整。模型可以建议原文片段，[条件判断](../../src/capabilities/cognitive/watch-condition.ts)还会验证引文、对象、平台与比较条件。网页截断或引文证据不足时，不能把未知当成未达到阈值。

[历史记录](../../src/governance/watch-history.ts)用最近一次有结论的观测作比较。第一次有效观测建立基线。之后要有变化事件、确实影响原判断或测量值，并满足规则，才发出提醒。页面换排版可能留下变化记录，单凭排版变化不会提醒。中间一次未知，也不会抹掉上一次有效测量。

[查看复查历史实拍](../v5.1/PREVIEW.md#watch-demo) · [研究待复验项与网页关注测试](../../tests/follow/document-and-watch.ts)

## 订阅、简报与研究怎样配合

[资料调度器](../../src/runtime/radar-scheduler.ts)分别处理 RSS 和关注复查。已启用的订阅按各自周期检查，简报按本地日期调度。关注检查和 RSS 使用独立的轮询路径，一项受阻时另一项仍可推进。[RSS 与简报测试](../../tests/follow/rss-and-briefing.ts)

<a id="steps"></a>

## 多轮研究如何决定继续还是停止

[工作台实拍](../../README.md#research-demo)中的研究只直接提供 Atlas 公告，Cedar 的 Wiki 页在允许补查的范围内。第一轮脚本模型选择 `locate`，工具定位第二份资料，第二轮选择 `finish`。宿主执行并记录这三步。展开“来源范围”和“执行记录”，可以把这里的 Wiki 版本号与[原文定位](../v5.1/PREVIEW.md#research-report)中的版本号对上。

[![两份已查资料、两次模型决策和一次工具定位。原文来自归档资料和允许补查的 Cedar Wiki 页。](../v5.1/assets/research-steps.jpg)](../v5.1/assets/research-steps.jpg)

这次读取到的 Cedar 句子在冻结快照中的 UTF-8 字节范围是 `[0, 40)`。独立核对时，按字节截取原文件再解码，并比对快照摘要。检索命中只能帮忙找到原句，确认项目是否实际运行过，还需独立的项目测试记录。

[研究循环](../../src/runtime/research-loop.ts)按步骤推进，每一步记录输入摘要、动作、状态和结果。模型可以在获准范围内提出下一步动作。宿主核对工具名、资料编号和网页编号，并在执行前后检查任务仍处于有效状态。

| 当前观察 | 下一步 |
| --- | --- |
| 首段材料被截断，允许查找或定位 | 根据问题提取关键词查找，或对该材料进一步定位 |
| 已有步骤结果，执行游标落后 | 将游标推进到已有记录之后，避免再次执行 |
| 上一步已启动但结果未知，或仍有未决用量 | 以 `partial` 保留已知结果和 `step_unknown` 原因 |
| 来源有缺口、调查停滞或预算用尽 | 记录部分完成及原因，保留待核实项 |
| 接收方或授权发生不允许的变化 | 阻止继续，等待重新核对 |

### 资料比较如何约束模型的结论

在没有网页 URL、已有可用证据且满足材料条件的选型或对比问题中，运行时可以进入专门的综合步骤。宿主按来源快照整理引文，去掉同一快照里的重复原句，优先选取各来源的首条材料，最多给模型 18 条。这样同一篇长文的多段摘录不会被误当成多个独立来源。

[证据整理](../../src/runtime/research-synthesis.ts)把候选结论与原文片段放入编号集合。模型按给定编号组织答案，宿主检查编号和用途。只说明限制的句子不能充当能力证明。引用可追溯仍需读者判断来源是否可靠。[引用与来源测试](../../tests/research/citations-and-sources.ts)

## Wiki 搜索怎样保证引用仍然有效

[索引查询](../../src/capabilities/cognitive/wiki-index.ts)先检查当前可见页面及其版本和内容摘要，再把可见页面 ID 限定到 FTS5 的候选查询中。评分前重新检查对应原件。如果页面已变化，标记索引滞后，跳过旧版本。先按全库排名截取前五条再过滤权限，可能会挤掉用户本来能够读到的页面。

排序采用可见页面本身的词项覆盖度，避免依靠全库文档频率。正文中不同查询词的命中数、标题和别名中的命中数分别加权，重复词频的加分小于 1。相同分数按相对路径排序。最终从当前文件截取片段，保留字节起止位置、起始行、内容摘要与版本，供[检索评测](evaluation.md#retrieval)回到原件检查。

## 一次 Wiki 更新要经过什么

[对照 Atlas 写入前后的工作台](../v5.1/PREVIEW.md#wiki-review)。同一条归档资料既能作为研究输入，也能参与资料编译。研究结束不会批准提案，修订已有页面还要单独核对依据。

投递资料后，原始材料和正式概念页各有位置。已有页面的改动先形成提案，你可以查看差异，再决定是否接受。研究结论也可以停留在报告里，发起研究不会自动批准改写。

- [审阅与发布](../../src/runtime/wiki-publication.ts)重新检查原始材料、来源版本、目标页和审阅摘要。旧页面已经改变时，先核对冲突。
- [Vault 写入器](../../src/capabilities/cognitive/vault-writer.ts)区分 `raw/`、`wiki/`、`briefings/` 与 `_conflicts/`。原始材料保留作核对依据。并发冲突时保留副本，避免直接覆盖他人的修改。
- [发布恢复测试](../../tests/wiki/publish-recovery.ts)覆盖写入与记录之间的中断。[来源测试](../../tests/wiki/provenance.ts)检查材料与提案的关联。

在对话里查看 Wiki 时，[获准的工具](../../src/runtime/extensions/scoped-tools.ts)用 `vault:` 区分知识库和普通工作区。能在本机读到材料、能将其建立索引、能把内容送给某个模型，仍需分别核对。
