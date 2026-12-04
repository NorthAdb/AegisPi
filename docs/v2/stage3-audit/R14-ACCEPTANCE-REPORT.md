# R-14A–C 本地验收报告

2026-12-04 · stage3_1fa14ed6 · 受测提交 1f1549feb2c54beafeaa94cf51f0838dc536ce9f

| 批次 | 实现提交 | 定向结果 |
| --- | --- | --- |
| R-14A | f38a44d | 成功轮 4 次工具调用，失败轮 1 次。运行审计 4 条。中文与英文记忆检索、撤权后预览、草稿切换和 DPAPI 复制路径通过。环回模型独立记录 7 次请求。 |
| R-14B | 84fc7d2 | 流式预留 1,000 μUSD，单次实际结算 600 μUSD。美元 1.25 的预算提交值为 1,250,000 μUSD。同对话附件确认续用和新分支重发共 4 次环回模型请求。 |
| R-14C | 1f1549f | 目录替换、上标设备名、ADS 与上传超限门禁通过。中文夹具上下文水位估算 6,220 Token。披露拒绝时无摘要请求，凭据型输出未创建会话。环回模型 4 次请求，其中 2 次摘要结算。低缓存命中花费 1,800 / 2,400 μUSD，占 75%。图片探针另有 3 次请求，合法 PNG 持久化 2 张，SQL 和轨迹文件字节扫描均未发现损坏或超限图片原文。 |

## 命令和环境

Windows x64，Node 22.23.5，npm 10.9.9，SQLite 3.54.1，Docker 29.9.2 Linux 引擎，Edge 158.0.4370.45。所有命令在仓库根目录执行，宿主及假服务使用测试临时目录。

```powershell
$node = 'D:\AegisPi\tools\node-v22.23.5\node.exe'
$npm = 'D:\AegisPi\tools\node-v22.23.5\node_modules\npm\bin\npm-cli.js'
$env:Path = 'D:\AegisPi\tools\node-v22.23.5;' + $env:Path

& $node $npm run typecheck
& $node $npm --prefix web run typecheck
& $node $npm --prefix web run build

& $node tests/stage3/run-r14a.ts --evidence-dir .audit/r14
& $node tests/stage3/run-r14b.ts --evidence-dir .audit/r14
& $node tests/stage3/run-r14c.ts --evidence-dir .audit/r14
& $node tests/stage3/run-r14c-tool-images.ts

Get-ChildItem Env:AEGISPI_* | Remove-Item
& $node tests/stage3/run-all.ts --evidence-dir .audit/r14/acceptance
```

上述验收命令最终退出码均为 0。两份清单及锁文件、审批和效应模块、week1 和 week2 测试目录通过冻结校验。治理库保持版本 18。全量运行覆盖已有的配对备份迁移回滚，本批次没有新增 Schema 迁移。

## 新增套件和截图

Edge 覆盖 1280×800 与 390×844，均运行浅色和深色档。新增套件产生 24 张截图，页面 JS 错误、CSP 违规、ResizeObserver 告警、整页横向溢出和外部资源请求均为 0。另用隔离的剪贴板替身确认单块复制取得原始代码。[R-14A 侧栏](../../../.audit/r14/acceptance/screenshots/r14a/) · [R-14B 代码、成本与币种](../../../.audit/r14/acceptance/screenshots/r14b/) · [R-14C 水位与缓存成本](../../../.audit/r14/acceptance/screenshots/r14c/) · [补充图表与复制证据](../../../.audit/r14/extra/r14b/)

- 运行审计以预算请求 ID 回查受信任务绑定，按主体、作用域及当前运行代际复核。未获发送授权的文件只返回提示，模型仍可回答已获授权部分。
- 附件重发对新分支重新建立发送授权。当前缀含有旧附件时，新分支从选中的消息和附件开始。
- 交接摘要沿用单独预算池和关闭思考档，继承原对话的主体、作用域和模型。源对话的轨迹条目保持一致。只读诊断运行前后两个库文件的 SHA-256 一致。
- 图片在宿主结果边界与 SDK 钩子先后复核。工具图片保留通过有界像素流校验的 PNG。JPEG 和 WebP 工具结果用文字提示，用户上传附件保留原有格式契约。[图片持久化决议](../../adr/0007-tool-image-persistence-boundary.md)

## 全量验收

静态门 8/8、阶段三套件 33/33、十分钟演示 1/1、历史回归 8/8 均通过。[全量机读报告](../../../.audit/r14/acceptance/stage3-summary.json)

| 套件 | 退出码 | 耗时 |
| --- | --- | --- |
| r14a | 0 | 7.52 s |
| r14b | 0 | 7.82 s |
| r14c | 0 | 6.05 s |
| r14cToolImages | 0 | 1.27 s |
| sdkS3Probes | 0 | 2.12 s |
| watchdog | 0 | 25.44 s |
| post-stage3-migration | 0 | 8.38 s |
| r08cMigration | 0 | 7.28 s |
| r08dMigration | 0 | 7.48 s |
| r08eMigration | 0 | 8.37 s |
| r08fMigration | 0 | 7.33 s |
| r08fRoutinesWorker | 0 | 4.75 s |
| r09CodeMode | 0 | 7.05 s |
| r09SdkReplay | 0 | 1.25 s |
| r09bConsole | 0 | 7.57 s |
| r08eCacheMemory | 0 | 2.28 s |
| stage3Foundation | 0 | 18.99 s |
| todoReminders | 0 | 10.54 s |
| pwaHttps | 0 | 37.48 s |
| nativeThinking | 0 | 6.58 s |
| operatorWorkspace | 0 | 17.09 s |
| r08cWeb | 0 | 4.30 s |
| r08cOperations | 0 | 21.11 s |
| r08cChat | 0 | 6.71 s |
| r08cConversations | 0 | 9.08 s |
| r08dAttachments | 0 | 6.88 s |
| r08dWorkspace | 0 | 7.08 s |
| r08dMcp | 0 | 15.61 s |
| sandboxPipeline | 0 | 274.59 s |
| bgWorker | 0 | 113.61 s |
| shadowReplay | 0 | 9.87 s |
| skillCandidates | 0 | 7.31 s |
| dreaming | 0 | 19.38 s |
| demo10min | 0 | 80.18 s |
| week1 | 0 | 92.97 s |
| week2 | 0 | 366.94 s |
| stage2 | 0 | 48.97 s |
| uxSdkProbes | 0 | 1.79 s |
| uxHostSuite | 0 | 4.07 s |
| uxBrowserE2e | 0 | 8.24 s |
| uxCrashE2e | 0 | 10.68 s |
| uxAuditRegressions | 0 | 0.56 s |

首轮全量运行的历史会话套件仍断言旧标题截断格式。修订断言以覆盖新增省略号后，独立复跑通过。并补齐共用浏览器点击辅助函数，以便异步控件挂载后再滚入视野。历史阶段二浏览器套件仍断言美元默认显示，补齐人民币折算与精确微美元详情的断言后复跑。首轮 PWA HTTPS 套件也曾失败，单独复跑及最终全量运行均通过。首轮聚合报告未保留 PWA 的失败断言。Vite 构建仍提示部分资源块大于 500 kB。[首轮日志](../../../.audit/r14/run-all.log)

本次验收仅使用合成凭据、环回替身和测试目录。真实 DeepSeek 付费请求为 0，真实本机数据目录与凭据未参与验收。v1 的 327/327 和自用 31/31 属于封存历史。

## 变更文件

```text
A	docs/adr/0007-tool-image-persistence-boundary.md
M	scripts/manage-local.ps1
M	src/capabilities/attachments/images.ts
M	src/capabilities/memory/dreaming.ts
M	src/capabilities/memory/store.ts
M	src/capabilities/workspace/console-files.ts
M	src/capabilities/workspace/path-jail.ts
M	src/capabilities/workspace/reader.ts
A	src/cli/trace.ts
M	src/governance/policy.ts
M	src/governance/runs.ts
M	src/index.ts
M	src/runtime/code-mode.ts
A	src/runtime/conversation-handoff.ts
M	src/runtime/conversation-transcript.ts
M	src/runtime/extensions/aegis-context.ts
M	src/runtime/extensions/aegis-policy.ts
A	src/runtime/extensions/tool-images.ts
M	src/runtime/harness.ts
M	src/runtime/mcp-bridge.ts
M	src/runtime/models.ts
M	src/runtime/routine-precheck.ts
M	src/runtime/workspace-console.ts
M	src/web/server.ts
M	tests/stage2/run-browser-e2e.ts
M	tests/stage3/elanor-browser-evidence.ts
M	tests/stage3/run-all.ts
M	tests/stage3/run-dreaming.ts
M	tests/stage3/run-r08c-conversations.ts
A	tests/stage3/run-r14a.ts
A	tests/stage3/run-r14b.ts
A	tests/stage3/run-r14c-tool-images.ts
A	tests/stage3/run-r14c.ts
M	web/src/App.tsx
M	web/src/client/api.ts
A	web/src/client/money.tsx
M	web/src/client/tab-drafts.ts
M	web/src/components/AuditLogDrawer.tsx
M	web/src/components/BudgetCharts.tsx
M	web/src/components/ChatMarkdown.tsx
M	web/src/components/ChatWorkspaceBridge.tsx
M	web/src/components/ConsoleShell.tsx
M	web/src/components/SortableTable.tsx
M	web/src/index.css
M	web/src/main.tsx
M	web/src/views/ApprovalsView.tsx
M	web/src/views/ChatView.tsx
M	web/src/views/MemoryView.tsx
M	web/src/views/SettingsPanel.tsx
M	web/src/views/WorkspaceDirectoryPicker.tsx
M	web/src/views/WorkspaceFiles.tsx
M	web/src/views/WorkspaceView.tsx
M	README.md
M	docs/v2/POST-STAGE3-ROADMAP.md
A	docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md
```
