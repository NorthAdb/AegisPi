# 沿一次任务读懂 AegisPi

[项目首页](../../README.md) · **架构导读** · [常驻调度](runtime.md) · [记忆](memory.md) · [知识](knowledge.md) · [工具](execution.md) · [治理](governance.md) · [评测](evaluation.md)

假设你建了一个学习项目，每天检查某个依赖的版本要求。有变化时，你希望知道它对手头练习有什么影响。等你回到电脑前，再决定是否运行检查。

这件事跨越了调度、资料读取、一次或多次模型请求和用户授权。下面沿图中的连线，说明每一步依靠哪份记录。

[![AegisPi 的控制流、记忆与知识读写、工具分派和账本。](figures/overview.svg)](figures/overview.svg)

## 按图追踪一次请求

1. **例程到点。** [轮询器](../../src/capabilities/timers/routines.ts)读出当前到期时点。配置了[变更预检](../../src/runtime/routine-precheck.ts)时，先判断内容有没有变化。符合条件才提交，已登记的时点有自己的身份。
2. **模型准备回答。** 宿主筛选[本轮工具](../../src/runtime/tool-access.ts)，在[模型出口](../../src/runtime/models.ts)核对接收方、请求依据和预算。Pi 管理会话、模型轮次和工具任务，工具结果可以进入后续轮次。
3. **你回来核对。** 可以在工作台看结果，在另一段对话里选回原项目。[项目背景](../../src/runtime/project-context.ts)按当前授权构建。研究报告里的引用可用来回查文档，文档中的命令没有执行权限。
4. **你决定运行检查。** 在前台单独开启[可信本机](../v5/INSTALLATION.md#local)，确认目录与授权。记录一次失败的原操作，修复后再复验。后台例程不能替你维持原页面租约。
5. **下次接续。** 你可以确认项目的下一步，也可以把回答存为按需笔记。项目状态、笔记、命令记录保留各自的来源和权限。保存过的材料在下次发送前仍须通过检查。

这些步骤由你在工作台里串起来。例程、资料研究和本机检查各有入口，开启例程不会自动开启后两项。

<a id="always-on"></a>

## 常驻架构的五个问题

Anthropic 的 [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents) 将跨会话运行拆成事件、定时器、记忆、权限与交付。AegisPi 按任务类型保存不同的记录。

| 问题 | 实现 | 什么时候会停下来 |
| --- | --- | --- |
| 这条消息处理过吗 | [对话命令](../../src/governance/chat-commands.ts)记录提交键和内容摘要。[例程](../../src/capabilities/timers/routines.ts)另用例程 ID 与计划时点去重 | 同键内容冲突，或受理结果仍不明 |
| 没人在对话时谁来触发 | [宿主](../../src/runtime/harness.ts)启动例程、提醒和记忆整理。[资料调度器](../../src/runtime/radar-scheduler.ts)轮询订阅和关注 | 机器休眠或宿主停止时不能执行 |
| 什么能带到下一轮 | [上下文扩展](../../src/runtime/extensions/aegis-context.ts)处理 L0 快照和技能。[按需召回](../../src/runtime/extensions/delegated-tools.ts)补充细节，[上下文压缩](memory.md#compaction)为长对话腾出空间 | 读取许可、版本或接收方不匹配 |
| 谁允许执行 | [工具策略](../../src/runtime/extensions/aegis-policy.ts)核查当前调用，[MCP 工具](governance.md#mcp)还要核对定义。敏感写入另走[提案审批](../../src/governance/approvals.ts) | 权限失效、预算不足或等待决定 |
| 用户实际收到了什么 | [任务事实](../../src/governance/task-facts.ts)区分提交、执行和答复。[信号发件箱](../../src/governance/signal-outbox.ts)负责唤醒审批流程 | 有已提交的回答也可能无法确认客户端收到了正文 |

<a id="storage"></a>

## 两个数据库与一个知识目录

| 谁负责 | 持久化内容 | 重启后如何使用 |
| --- | --- | --- |
| [Pi Durable](../../src/runtime/pi-sdk/) | `pi-durable.sqlite` 中的会话条目、执行轨迹、工具任务与已提交回答 | 经 SDK 查找原会话和提交 |
| [AegisPi 宿主](../../src/governance/schema.sql) | `aegis-gov.sqlite` 中的项目、记忆、资料版本、例程、审批、预算与操作回执 | 按请求或操作身份确认进度，重新检查权限 |
| [Vault](../../src/capabilities/cognitive/vault-writer.ts) | Markdown 原文、Wiki、简报与冲突副本 | 重新确认绑定和文件版本，和治理记录对照 |

两库独立提交。若 Pi 已经创建会话，而宿主还没写完回执就中断，页面先按原键查询。若邮件提交后没有回执，宿主保留待核对状态。两种中断的恢复动作不同，详见[中断恢复](governance.md)。

[配对备份](../v5/INSTALLATION.md#普通重启和恢复)用于同构建离线核对。Vault、工作目录和可选编辑历史需要另行保护。

## 源码分层

React 工作台在 [web/src](../../web/src/)。请求进入 [Web 接口](../../src/web/)，由[运行时](../../src/runtime/)协调 Pi 和[工具能力](../../src/capabilities/)，[治理模块](../../src/governance/)维护授权与持久化规则。业务源码中，Pi SDK 的直接依赖限于运行时。详见 [ADR 0027](../adr/0027-pi-sdk-and-execution-environment.md) 和 [v5.1 增量决策](../adr/README.md#v51)。
