# AegisPi v2 体验参考调研

2026-11-28 · 供体验讨论使用

| 议题 | 首方资料里的做法 | 对 AegisPi 的启发 |
| --- | --- | --- |
| 进度与历史 | GitHub Actions 为每次运行提供实时进度图，运行历史可查看各任务和步骤的状态。 [GitHub Actions 运行监控](https://docs.github.com/en/actions/how-tos/monitor-workflows) | 对话里从本轮进度打开详情，例程历史也可以指向同一次运行。前提是能够稳定关联。 |
| 操作记录 | GitHub 的组织审计页可查询操作者、动作和时间。 [GitHub 组织审计文档](https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/reviewing-the-audit-log-for-your-organization) | 操作记录按时间、动作类别和对象组织。用户可以从审批决定或外发结果跳回原任务。 |
| 运行列表与等待状态 | n8n 的总执行页按流程、状态和开始时间筛选，其中有独立的等待状态。Wait 节点可以把执行数据写入数据库并在条件满足时续跑。 [n8n 执行列表](https://docs.n8n.io/build/understand-workflows/understand-executions/view-all-executions) · [n8n Wait](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait) | 例程详情可沿用运行级等待状态。待处理项保留“等待谁做什么”和回到原对话的入口。 |
| 错过时刻与电脑唤醒 | Windows 任务计划程序把错过之后执行和到时唤醒电脑设为两个独立选项，错过之后执行还可能排队延迟。 [Microsoft StartWhenAvailable](https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-startwhenavailable) · [Microsoft WakeToRun](https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-waketorun) | 页面可同时显示计划时刻和实际触发时刻。电脑电源状态、有无唤醒能力和宿主在线状态各需自己的事实依据。 |
