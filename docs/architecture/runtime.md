# 宿主怎样开始、继续和停止一次任务

[项目首页](../../README.md) · [架构导读](README.md) · **常驻调度** · [记忆](memory.md) · [知识](knowledge.md) · [工具](execution.md) · [治理](governance.md) · [评测](evaluation.md)

<a href="figures/runtime.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="figures/runtime-mobile.svg">
    <img src="figures/runtime.svg" width="100%" alt="Agent 运行时。对话与例程进入宿主，模型接收工具结果继续生成。子会话回报前复查授权，项目停滞时介入，重启按原提交查询。">
  </picture>
</a>

## 到期不等于一定要发起模型请求

待办的「提醒我」和「起草例程」有不同结果。[提醒器](../../src/capabilities/timers/todo-reminders.ts)处理到点提醒。例程草稿需要先确认时间、时区和内容。启用后的例程可以按一次、每天或每周触发，运行时可能产生模型费用。

[RoutinePoller](../../src/capabilities/timers/routines.ts) 扫描已启用的例程。假设上周五成功检查了一个网页，电脑周一到周三关机，周四过了计划时间才启动。

1. 找到最近一个到期时点，计算下一次时间。跳过已经错过的更早周期。
2. 评估跳过条件。若配置了网页变化预检，取内容摘要，与有效的既有记录比较。相同则写入 `SKIPPED`，预检失败另记 `FAILED`。失败不能当作「没变化」。
3. 事务中复核例程仍启用、计划时间和预检配置没有变化。按 `routine_id` 与 `scheduled_instant_utc` 登记唯一触发记录，同时推进下次时间。
4. 需要执行时，按稳定的关联键提交。受理后追踪完成状态。启动时对 `REGISTERED` 和 `PENDING_RECONCILE` 查询已有命令，不确定时保留待核对状态。

[预检实现](../../src/runtime/routine-precheck.ts)还涵盖 RSS、工作区文件、只读 GitHub 文件和 IMAP 未读游标。不同来源有各自的变更依据与读取授权。[例程测试](../../tests/runtime/routines-worker.ts)覆盖内容未变时跳过、读取被拒和实际受理。

<a id="context"></a>

## 每轮请求怎样选择上下文

在新对话中选回学习项目时，用户可以先预览要发给模型的背景。运行过程中，工具还会带回新的资料。两者有不同的来源，发送前都要核对当前许可。

| 阶段 | 进入上下文的内容 | 约束 |
| --- | --- | --- |
| 选择项目 | [项目背景](../../src/runtime/project-context.ts)中的目标、进度和下一步 | 结合项目版本、会话关联和目标模型核对选择。项目变化后需要重新判断 |
| 构建提示 | [上下文扩展](../../src/runtime/extensions/aegis-context.ts)提供 L0 快照、技能索引、工作区规则、回复语言和角色设定等片段 | 按配置启用。常驻笔记按版本和接收方过滤。[技能集合](../../src/capabilities/skills/store.ts)按当前任务锁定，提示中放入索引 |
| 工具返回 | 例如 [`memory_recall`](../../src/runtime/extensions/delegated-tools.ts) 找到的正文和关联笔记 | 对命中条目和引用逐项检查，记录实际使用的来源。[查看召回限制](memory.md) |
| 准备发送 | 当前请求还可能带着早先几轮的资料 | `GenerationTask.beforeRequest` 复查对话来源。[模型出口](../../src/runtime/models.ts)另查请求依据和预算 |

**技能正文按需读取。** [宿主](../../src/runtime/harness.ts)通过会话和当前命令确定技能集合的锁定范围。任务进行中，索引沿用已锁定的版本，同时过滤已停用的技能。模型需要具体步骤时，再调用 [`skill_read_body`](../../src/runtime/extensions/delegated-tools.ts) 读取获准的正文。新任务可以使用更新后的技能。

**上下文接近上限时。** Pi Durable 可以压缩早期消息，在下一次请求中带上摘要和近期消息。也可以在[工作台](../../web/src/views/ChatView.tsx)手动点「压缩上下文」。两条路径都会核对摘要请求的资料许可。[查看八种压缩场景](memory.md#compaction)

## 模型如何继续工作

一次用户提交可能触发多轮生成。Pi 调用工具并接收结果。宿主在每轮可用工具里保留符合当前模式和许可的定义。看到旧的工具搜索结果，不代表本轮仍能调用这个工具。对应代码在 [projectTools](../../src/runtime/tool-access.ts) 和 [aegis-policy](../../src/runtime/extensions/aegis-policy.ts)。

**委派。** 在允许使用 `run_worker` 的会话里，父任务发起子会话并等待完成信号。[后台 Worker](../../src/runtime/background-workers.ts)经历创建、派发、回报三个阶段。它沿用父任务预算归属，最多八轮。回报前还要核对完成状态、子任务身份、来源许可和沙箱是否收尾。撤权后即使子会话已有答案，也不能据此继续回报。[委派测试](../../tests/runtime/background-worker.ts)

**停滞。** [Watchdog](../../src/runtime/watchdog.ts)在工具轮结束后计算两种指纹。精确指纹包含调用参数和结果，结构指纹关注工具名、操作目标、参数名和错误类型。即使每次返回的时间戳都变了，反复读取同一个目标仍可能被识别出来。

检测器保留最近 6 轮的指纹，分别统计当前两种指纹在窗口中的出现次数，另计连续所有调用都失败的轮数。三项计数取最大值，达到 3 时判定停滞。出现新的持久化进展会清空窗口，读到新内容的当轮也不会判为停滞。受监督的项目任务首次触发时，宿主在下一次请求中加入提示。相同输入下再次触发时终止。Worker 可以收到引导消息，研究任务另有进展判定。

## 查看进度和重新提交是两条路径

React 的 [useConversationStream](../../web/src/views/useConversationStream.ts) 先读取完整快照，再把快照游标带到 [Hono 的 SSE 接口](../../src/web/conversation-events-routes.ts)。界面处理事件时比较事件流实例和序号。

- 同一实例里，已有序号的重复事件直接跳过。
- 收到序号有缺口的事件、实例改变或服务端要求 `resync`，重新加载快照。
- 连接出错时，等待时间从 1 秒逐步加倍，上限为 15 秒。成功连接后恢复初始间隔。

这条路径只恢复界面所见的会话状态。首次消息是否已经提交，要查另一份记录。

[首次发送界面](../../web/src/views/FirstChat.tsx)保留提交身份。[命令记录](../../src/governance/chat-commands.ts)把提交键和内容摘要关联到运行代、用户和会话。相同键带上不同内容时会被拒绝。

如果收到 202 或连接中断，先经[回执查询](../../src/runtime/chat-receipt.ts)找原提交，再看[任务详情](../../web/src/components/TaskFacts.tsx)。宿主能确认已受理、工具曾运行或回答已保存时，分别显示这些事实。是否收到最终正文另行判断。

[首次提交中断测试](../../tests/runtime/first-chat-recovery.ts)在 Pi 创建会话后、宿主保存回执前结束子进程。重放返回 409，检查没有新增会话或预算预留。
