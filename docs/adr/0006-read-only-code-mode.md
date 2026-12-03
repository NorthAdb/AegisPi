# ADR-0006 · 阶段三只读 Code Mode

状态：接受。适用范围为 R-09。宿主通过可信连接器配置的 `codeModeEnabled: true` 启用，配置重启后生效。

`@earendil-works/pi-durable@1.6.0/codemode` 要求宿主传入 `CodemodeSandbox`。Windows Node 22.23.5 探针确认，沙箱调用在 `models: false` 时仍通过 `ToolTask.beforeTool` 和 `ToolTask.afterTool`。探针重开持久轨迹后复用已结算的第一次读取，重新执行被关闭打断的第二次读取。沙箱在内存超限时返回 `out of memory`，空转脚本由墙钟超时终止。

根依赖清单新增精确版本 `@earendil-works/pi-codemode@1.6.0`。该版本原来位于 `pi-durable` 的传递依赖路径，锁定版 npm 安装将同一版本及相同完整性摘要提升到根。根清单与锁文件的校验更新为此次安装所得的 SHA-256。

Code Mode 将模型侧工具说明保持恒定。脚本通过 `searchTools()` 和 `describeNamespace()` 发现当前授权的只读能力。受控 MCP 的只读工具属于 `mcp__<server>` 命名空间。每次嵌套执行都经宿主作用域、工具授权与 C4 Pin 检查。写工具继续在普通对话中使用既有审批链路。

宿主限制每个 QuickJS 实例使用 32 MiB 内存、每次脚本最多运行 30 秒。嵌套入参在持久桥接前检查。工具返回值和脚本输出经凭据与注入扫描后截断，脚本输出上限为 8 KiB。禁用 SDK 的模型能力和脚本对会话存储的持久写入，输出只作为文本回传。
