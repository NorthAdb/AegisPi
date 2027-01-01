# 模型看见的工具，怎样变成一次实际操作

[项目首页](../../README.md) · [架构导读](README.md) · [常驻调度](runtime.md) · [记忆](memory.md) · [知识](knowledge.md) · **工具** · [治理](governance.md) · [评测](evaluation.md)

Pi 提供已安装的工具定义。AegisPi 先按会话筛选模型本轮可见的工具，收到调用后重新检查。授权可能在生成期间被撤销，过去的工具搜索记录也可能早已失效。

<a href="figures/execution.svg">
  <picture>
    <source media="(max-width: 640px)" srcset="figures/execution-mobile.svg">
    <img src="figures/execution.svg" width="100%" alt="工具分派与复验。可信本机检查原页租约，其他会话分别核对计算与目录授权。检查失败后重读文件、关联修改，再按原操作复验。">
  </picture>
</a>

## 先看会话绑定，再判断能做什么

[toolAccess](../../src/runtime/tool-access.ts) 的判断顺序解释了为什么切换工作方式会改变可用工具。以下选取与文件、计算和命令相关的路径。它们还受当前会话是否有效、暂停状态、分析模式、工具范围和配置限制。

**绑定可信本机目录。** 在这条路径上，实际操作限定为 `read`、`edit`、`write`、`shell` 的获准子集。工具必须来自当前前台提交。子 Worker 不能拿走这份委托，嵌套调用也不能绕过它。文件操作要有对应许可。允许命令执行后，若未允许返回诊断，模型仍无法据此自主排错。

**绑定受管目录。** [受管文件工具](../../src/runtime/extensions/managed-tools.ts)提供查找、读取和创建。只读时不能创建文件。绑定目录会排除一般工作区入口和 `run_worker`。因此，即便账户允许委派，这段会话也不能再用委派去操作该目录。

**未绑定目录。** 在当前范围允许、配置就绪时，模型可使用获准的工作区工具，也可通过 `run_worker` 委派子任务。[沙箱工具](../../src/runtime/extensions/scoped-tools.ts)接收模板 ID，只有[运行中的子 Worker](../../src/runtime/background-workers.ts)可以调用已配置的离线模板。模板不可用时不会自动切成本机命令。

**只需要计算。** 对非可信本机路径，宿主另行判断 [Code Mode](../../src/runtime/code-mode.ts) 是否可用。例如把已取得的数据交给 QuickJS 汇总，无需启动项目解释器。运行环境本身没有直接文件、网络、模型或持久存储接口。可选只读桥接需要明确开启，嵌套工具仍需通过各自授权。[计算边界测试](../../tests/runtime/code-mode.ts)

**调用自定义 MCP 工具。** 模型选中一项工具到真正调用之间，服务可能已经更新。以只读调用为例，[工具扩展](../../src/runtime/extensions/custom-mcp-tools.ts)先刷新列表，核对选中时的定义是否仍获批准。写入工具还要审阅具体操作。[只改工具描述，原来的批准还有效吗？](governance.md#mcp)

## 为什么把计算、离线作业和本机命令分开

对一批已经读到的数据求和，只需要可重复执行的计算。把任务交给 [QuickJS](../../src/runtime/code-mode.ts) 后，宿主可以限制脚本大小、内存和执行时间，脚本本身无需持有目录写权。即便启用只读桥接，嵌套调用仍要再次检查允许使用的工具。详见[计算与工具发现决策](../adr/0029-computation-and-tool-results.md)。

需要预装依赖的离线作业可以由 Worker 选择模板。[离线执行阶段](../../src/capabilities/sandbox/execution.ts)使用 Docker 的 `--network none`。依赖获取是[另一项独立操作](../../src/capabilities/sandbox/acquisition.ts)。这两步的权限和资源不能混为一谈。

需要项目在当前机器上的解释器、工具链和真实工作目录时，才进入可信本机路径。AegisPi 复用 Pi 的 [NodeExecutionEnv](../../src/runtime/foreground/exec.ts)，另行管理进程生存期。[选型实验](../adr/0027-pi-sdk-and-execution-environment.md)观察到，执行器报告取消后，后代进程仍可能存活。因此 Windows 通过 [Job Object](../../src/runtime/foreground/Job.cs)核对入组和回收，Linux 通过[独立会话和进程组](../../src/runtime/foreground/linux-gate.ts)管理。两者都不会缩小系统账户本身拥有的权限。

## 运行前台命令时，谁能继续授权

[前台租约](../../src/runtime/foreground/lease.ts)关联原页面和本次提交。切到编辑器后，原页面仍能证明存活时可继续。租约最长 15 秒，其他标签不能代续。关闭、刷新、失联或撤权会停止任务，已经发生的写入不会回滚。工作目录和进程回收无法隔离当前账户的其他文件或网络。

## 复验为什么要关联原检查

首次运行就要区分普通探索和准备复验的检查。[本机工具](../../src/runtime/extensions/local-tools.ts)要求 `shell` 指明 `verification`。同一份文件涉及多个失败时，助手需要在失败后另轮读取相关文件，写入前选择要修复的检查。

[复验逻辑](../../src/runtime/foreground/verification.ts)核对原命令、参数、目录与修改依据。[操作回执](../../src/governance/local-operation.ts)保留前后关系。若两个目录共用一个脚本，只在其中一个目录重跑，就只有这一个目录获得新证据。见[双目录评测](evaluation.md#aba)。

| 字段 | 使用时机 | 约束 |
| --- | --- | --- |
| `verification` | 首次运行命令时 | 从一开始标明这是可重复的检查。普通探索失败后不能追认 |
| `forCheck` | 多次失败都指向本次修改时 | 写入前选择唯一目标，错选、遗漏或引用失效都会阻止写入 |
| `recheck` | 按短引用重跑时 | 引用原操作，不允许同时覆盖命令、参数、目录或超时。跨提交、重启或失权即失效 |
| `recheck_of` | 回看持久化回执时 | 将已派发的复验关联到原检查。重新打开页面只读取事实，不产生新的复验资格 |

短引用用于本次执行，持久化回执用于事后核查。这样可以在重启后查清发生了什么，同时让旧引用失去再次派发的能力。见[原提交与复验决策](../adr/0042-v51-task-and-recheck.md)。

[任务审阅](../../src/runtime/foreground/task-review.ts)区分工具直接修改、命令期间观察到的变化和事后变化。Git 视图则区分 HEAD、索引和工作区。要回答「提交会带上什么」看后者，要回答「哪次任务改的」还要回查前者。[查看截图](../../README.md#这次提交会带上哪一处改动)
