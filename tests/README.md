# 按功能运行测试

**v5 接续。** 下列命令描述现有检出。M7.5 [批 1](../docs/planning/V5-IMPLEMENTATION.md#m751-evidence)将 follow 汇总的候选终点独立固定为 v26，保留 v22、v23 历史输入和失败时的版本断言。旧版支持和测试入口尚未移除。后续按[门禁映射](../docs/planning/V5-IMPLEMENTATION.md#coverage)先迁当前独有断言，按[同构建恢复](../docs/planning/V5-IMPLEMENTATION.md#rollback)验证，随入口变更同步更新本指南。旧锁与跨版命令用于追查原始证据，不作为新装候选的升级要求。

在仓库根运行 `node tests/check.ts` 查看分组。只给组名会显示实际命令，追加 `--run` 执行。单个脚本也可直接用 Node 启动。先在完整 Git 检出中安装锁定依赖。

```powershell
$env:Path = 'D:\AegisPi\tools\node-v22.23.5;' + $env:Path
node --version
npm --version
npm ci
npm ci --prefix web
npm run build --prefix web
node tests/check.ts quick --run
node tests/check.ts wiki
node tests/wiki/approval.ts
```

Linux 使用相同的 Node 22.23.5、npm 10.9.9，省略 PowerShell 的 PATH 行。涉及页面时先构建 web。所有默认入口用合成数据。不要在测试中连接个人 Vault 或注入真实凭据。

## v5 M0 旧版对照

只在 [M0 的检出](../docs/planning/V5-IMPLEMENTATION.md#m0)中运行 `node tests/check.ts v5-m0 --run`。使用原锁、1.10.0 和空的专用临时目录（Windows 设 TMP 和 TEMP，Linux 设 TMPDIR）。先按上文安装构建，并确认 PATH 以锁定工具目录开头。快速检查还需历史归档提交 `1c6623c`。完整克隆如缺此对象，从已有归档分支补齐。

环境检查核对两份锁文件和安装包，判定器生成公开合成输入并自测，最后启动回环替身并保留配对样本。输出目录见控制台。只将单题目录副本和对应题面交给被测端。原始目录包含答案、故障副本及只读备份，禁止作为工作目录或提交入库。旧 SDK 验备会执行迁移检查。每次先复制只读备份到独立可写目录，再用副本验备和恢复到空目录，保留旧程序和原件。

## v5 M1 打开保护和 SDK 升级

新检出构建后运行 `node tests/check.ts v5-m1 --run`。使用隔离的临时目录、回环替身及拦截传输。打开探针记录真实 SDK 入口，Linux 正常关闭另有一次检查点打开。跨版本对照另外串行运行以下三条，两个占位符分别换成可信的 M0 原锁独立安装路径和本机 M0 输出的合成配对目录。测试会加载旧目录的代码，禁止传入外部来源。

```text
node evals/v5-m1/catalog.ts "<旧检出>"
node evals/v5-m1/import.ts "<旧检出>" "<合成配对目录>"
node tests/runtime/in-flight-revocation-batch3.ts --from-v25 "<旧检出>"
```

历史恢复测试从 Git 中提取 `f338752` 并按旧锁单独安装，需完整历史及对应的 npm 缓存或安装源。旧版本先在隔离目录到 v25，随后通过[显式导入](../docs/v4/OPERATIONS.md#upgrade)交给 1.12.0。只把合成中断目录留作本地证据。

## v5 M2 前台单命令保护

在完整检出中用锁定 Node、npm 和独立临时目录运行 `node tests/check.ts v5-m2 --run`。Windows x64 需系统 PowerShell 5.1 可用且允许 Add-Type 和嵌套 Job，Git 在标准安装位置。Linux 需 Bash、可读的 /proc 和抽象 Unix 套接字。缺失保护能力时保持关闭，不调整机器策略。组内只为互不误杀用例并发两条命令。

- [准入](../evals/v5-m2/admission.ts)仅在测试进程替换保护程序，先证实故障点被命中，再核对启动文件不存在。另模拟派发后丢失清理证明，验证下一条被阻断。
- [进程与输出](../evals/v5-m2/check.ts)逐例派生隔离宿主。首行目录保留合成夹具，按每轮随机目录、启动时间、父子 PID、心跳、临时文件事件及回执复核。先观察至少四次心跳，崩溃等 1.2 秒，再观察 500 毫秒，早于 45 秒自退。Windows 持续输出可能等到外层截止，Linux 由组长报告 Bash 退出。进程退出不证明项目测试通过。
- [M2 取证与局限](../docs/planning/V5-IMPLEMENTATION.md#m2-evidence)说明既有相邻测试、嵌套反例和复算。专项没有注册工具、修改配置或启用用户操作。

<a id="v41-ci"></a>

## v5 M3–M7.5 回归选择

**M7.5 批 2。** `v5-m7` 和 `v5-ci` 共用的第五项 `node evals/v5-m7/continuation.ts` 连续制造两个失败，核对旧键拒绝、并发去重、终态和替身实收。第四项 host-recovery 还在第二次重开后实际提交继续和新输入，验证一次委托不复活。Web 构建后，分别给这两条独立命令追加 `--browser`，核对连点、迟到响应、断线重连，以及本机结果未知时的提示与草稿。另跑 `node evals/v5-m6/host.ts --browser` 验证慢回执、前台续期、关页和启动后停止。只使用独立合成环境，详见[批 2 记录](../docs/planning/V5-IMPLEMENTATION.md#m752d)。

从[任务书对应批次](../docs/planning/V5-IMPLEMENTATION.md#batches)选已有入口，逐批核对 [V25–V30](../docs/planning/V5-IMPLEMENTATION.md#checks)。V 编号是验收条件，不是新增脚本或分组名。提交前查实际脚本、命令行参数、当前版本和清单，按授权串行运行。暂未接入的入口记录缺测。

- **M3** 先看[v25 起点与 v26 目标](../docs/planning/V5-IMPLEMENTATION.md#m3-check)。治理版本用生成该副本的程序判定。见[双库切换](../docs/planning/V5-PROPOSAL.md#fig8a)与[撤销后重授](../docs/planning/V5-PROPOSAL.md#fig5a)。桥接旧备份应保持 v25，导入后的当前目标才是 v26。脚本默认目标、起点表和控制器参数须一致，单独验证 `26 25` 与历史 16→17。保留 `projects.ts` 原 24→25 中断点并另验 25→26 事务回滚。仅通过治理迁移不能签收 SDK 交叉恢复。
- **M3 本地专项** 用独立临时目录运行 `node tests/check.ts v5-m3 --run`，串行执行治理中断、[独立许可](../evals/v5-m3/choices.ts)和三组在途撤权。后两组含项目嵌套与重启反例。独立许可首行输出合成目录，复核预留、原选择和来源后按本轮目录归属处理。旧版中断用 `node tests/runtime/in-flight-revocation-batch3.ts --from-v25 OLD` 单跑，OLD 为原锁隔离检出，跳过仅 v26 才有的项目选择。配对导入、升级矩阵和[复核记录](../docs/planning/V5-IMPLEMENTATION.md#m3a-evidence)另计。
- **[M4a](../docs/planning/V5-IMPLEMENTATION.md#m4a) 与 M4b** 用旧范围重启和新范围作对照，捕获真实工具集合、发现后下一轮、脚本子集、Web 原因及命中数。先允许加载，随后撤销或禁用，复验按名、嵌套、后台和恢复。项目从用户操作到实收核对进展、待办、下一步的版本与撤权，不能只用 `seam.ts` 注入通过。
- **[M5](../docs/planning/V5-IMPLEMENTATION.md#trim5)** 分开测纯计算、关闭和旧只读桥接。用短文本、多行、超限、图片和中断核查临时目录、写入及可回读路径。受管普通提交不进入 Docker，单列旧参数、隔离导入与控制台身份。
- **[M6](../docs/planning/V5-IMPLEMENTATION.md#trim6)** 原生工具逐项核对文件身份、实际字节与 F2 反例。用真实测试程序输出补 M2 夹具，区分首次命令、未知效果恢复、用户明确复跑。观察实际启动、后代状态与结果接收方。
- **[M7](../docs/planning/V5-IMPLEMENTATION.md#trim7)** 在真实浏览器复验并发启动、断线、双标签、旧决定与失败恢复。对同一回执分别核对用户展示、Watchdog 和恢复。压缩、费用及回收各取独立证据。
- **M7.5** 清理前建立原用例到替代用例的映射。删同步 Docker 实现前要先证明原测试在异步入口仍能触发同一失败点，并保留进程和资源归属检查。对照实际运行的 CI 步骤与新增组，不能仅凭分组存在签收。见[清理边界](../docs/planning/V5-IMPLEMENTATION.md#m75)。

**M4 项目接续。** 依次运行 `node tests/governance/project-store.ts`、`node tests/governance/project-sources.ts`、`node tests/governance/project-http.ts`、`node tests/runtime/project-disclosure.ts`。最后一项内含两进程、跨 8 天受控时钟与回环请求实收，仍需另验自然跨周。构建 web 后串行跑 `node tests/browser/project-fallback.ts` 和 `node tests/browser/projects.ts`，覆盖持续选择、双标签草稿、旧临时确认和撤权。沿用 v41 分组，故障点不同的原句、回放、记忆和 Vault 用例见下文。

**M4 起的自足增量。** `node tests/check.ts v5-ci --run` 只执行 M1 的打开、缺价、线协议，M2 准入和回收，M3 选择、M5 文件与两版对账、M6 原生文件与前台修复、M7 长循环和压缩。长模式包含 M6 宿主修复，增量组省去同条件的短模式。与双端 v41 作业串行衔接，独立旧锁和配对输入仍须单验。首个失败后剩余项标 NOT_RUN。自检核对漏选和重复。工具权限变更按需串行运行 `node tests/runtime/<项>.ts`，包括 web-settings、operator-workspace、background-worker、routines-worker、mcp、in-flight-revocation-batch2。后台作业需已备本地镜像，浏览器先构建 web。

M7 浏览器验收先构建 web。单跑 `node tests/browser/workspace-and-memory.ts --evidence-dir <隔离目录>`，目检窄屏引用、权限和结果，核对断网重连前后的草稿及请求数。再分别执行 settings-refresh（空模型首发及本地浏览）和 in-flight-revocation（在途撤权与新轮）。

M7 另跑 `node evals/v5-m7/compact-recovery.ts "<旧检出>"`，使用 M1 的可信独立旧锁目录，不占原九组的名额。在旧版摘要请求抵达回环替身后强杀子进程，旧程序备份并验备，新程序恢复至空目录。核对原预留、唯一的新摘要及再开零增量。临时目录 m7-cross-* 留供只读复核。

**M7 专项。** 继承 M6 隔离要求，运行 `node tests/check.ts v5-m7 --run`。第一项复用 M6 宿主并追加 --long，先核对 12 页与真实修复，再停心跳、注销、重复读取、交替读改错误和连续分页触顶。第二项用回环替身和 Durable 压缩，检查手动、阈值、HTTP 413 自动压缩及再次 413 停止、摘要拒绝及在途撤权、HTTP 400 拒绝自动重试、显式恢复、中断、排队与重开。仅用宿主保留的 413 状态识别请求体过大，400 仍需显式恢复。第三项复用关注 HTTP 夹具，分委托前、研究在途授权、记住委托、关注在途撤销和撤销后五组核对研究、关注的实际工具、请求、费用和无本机派发。第四项在隔离宿主子进程内观察本机测试占位前、占位后、子程序启动后、回执已提交四个切点，退出 71 后各重开两次。读取会话实时状态再核对运行终态，断言没有追加模型请求或重复命令。真实缓存、跨版中断另计。Web 构建后按平台单跑 Windows `node tests/runtime/operations.ts` 或 Linux `node tests/runtime/posix-management.ts`。真实浏览器另跑下述 --browser，以及 sidebar、manual-stop、governance-console。详见 [M7 阶段记录](../docs/planning/V5-IMPLEMENTATION.md#m7-evidence)。

**M6 专项。** `node tests/check.ts v5-m6 --run` 串行运行文件队列和字节核验、Git 项目修复和两轮四点中断、登录后单次提交读改测。须使用隔离临时目录、本机 Git、锁定的 Node 及系统 PowerShell 或 Bash。仅夹具在独立治理库中设置四项工具范围。宿主用例在工作树根下创建合成项目，停止后只清理本轮项目。构建 web 后单跑 `node evals/v5-m6/host.ts --browser` 核对风险确认、发送、回执和仅分析草稿，再关闭第二标签、等前台许可失效，最后用新任务实测启动后停止及重载回执。M2 进程与输出回归另跑 `node tests/check.ts v5-m2 --run`。不要对真实项目运行中断夹具。详细边界见 [M6 证据](../docs/planning/V5-IMPLEMENTATION.md#m6-evidence)。

**M5 专项。** `node tests/check.ts v5-m5 --run` 串行执行文件、两版对账、旧桥接和工具图片。合成目录在普通工作树根下临时创建，须避开隐藏目录、浏览器资料与宿主数据目录。用 `node tests/runtime/code-mode.ts --limits` 实测堆、30 秒上限和启动后取消。构建 web 后可另跑 `node evals/v5-m5/report.ts --browser` 核对产物及引用。旧 Docker 路径单独使用 `npm run test:workspace` 与 `node tests/check.ts docker --run`。不以替身成绩代替真实模型验收。

**怎样确认 v5 专项真的跑了。** 先用 `node tests/check.ts v5-m1`、`node tests/check.ts v5-m2`、`node tests/check.ts v5-m3` 查看本检出命令，不带 `--run` 只列清单。对照[候选覆盖](../docs/planning/V5-IMPLEMENTATION.md#coverage)与实际作业日志。M3b 时点三组中撤权 batch1–3 有重叠，`v41` 和完整回归也不能替代全部 v5 专项。相同命令换平台、旧锁、参数或故障点需分别验证。用 [AC-17、AC-18](../docs/planning/V5-IMPLEMENTATION.md#cost-map) 核对入口、参数、独立断言、失败与未跑数。历史阶段停止扩建不等于批准删除回归。

## v4.1 候选版双端新增回归

在完整 Git 历史和锁定依赖下先构建 web。用 `node tests/check.ts v41` 查看命令，`node tests/check.ts v41 --run` 串行运行，与 Windows、Linux 矩阵共用同一清单。执行清单与迁移参数以对应提交的 [check.ts](check.ts) 和 [自检](check-infrastructure.ts) 为准。v25 与 v26 的目标参数不同，不沿用旧版命令数。任一脚本失败仍汇总余项，最终非零退出。用 `node tests/check-infrastructure.ts` 对照 v4.0.1 至 HEAD 的新增测试文件和参数，新增入口需显式登记。该组不替代完整 CI。

单项用 `node tests/<路径>.ts`。授权项目角色顺序、工具与压缩用 `runtime/project-disclosure`，三视角与溢出用 `governance/usage`、`browser/usage`，影子归属用 `runtime/shadow-replay`（需 Docker CLI，连接脚本内的本机替身）。`governance/usage-performance` 输出 1 万及 5 万笔混合记录的 HTTP 汇总与另一个会话的 SSE 回放首段耗时，断言已知总量、未知分类、快照一致性、取消及返回前撤权。耗时留作对照，不设机器相关的绝对阈值。见[第四批记录](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-4)。

<a id="v41-access"></a>

## v4.1 候选版授权与恢复专项

单项运行 `node tests/runtime/source-replay.ts`（SSE 回放与活跃流）、`node tests/runtime/conversations.ts`（后台资格和普通会话）、`node tests/runtime/project-disclosure.ts`（并发拒绝）、`node tests/runtime/project-quote.ts`（一次确认生命周期）或 `node tests/memory/v41-resident.ts`（域读权）。涉及浏览器先执行 `npm.cmd --prefix web run build`，按需串行运行 `node tests/browser/workspace-and-memory.ts`、`node tests/browser/project-fallback.ts`、`node tests/browser/projects.ts`。详细覆盖与未验证项见[第一批记录](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-1)。

## v4.1 候选版交互专项

[补充批](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-5)用 `node tests/memory/v41-recall.ts` 核对指定域、双字查询及稀疏命中检查次数，耗时仅作观察。`node tests/governance/project-store.ts` 验证摘录不能充当翻页父链接。构建后用 `node tests/browser/usage.ts` 验证丢失创建回执、首发 503 后切换视图并用原稿重试、页首跳转用量后的焦点与用量缺口，`node tests/inbox/supplement.ts` 验证重复补贴提示及迟到响应。

构建 web 后串行运行 `node tests/browser/settings-refresh.ts`（信任档、双目录、迟到响应）、`node tests/inbox/supplement.ts`（筛选、定位和补贴）、`node tests/browser/project-fallback.ts`（重解析、双标签冲突和撤权）、`node tests/browser/projects.ts`（提示、草稿、原句核对及刷新）。可加 `--evidence-dir <临时目录>` 留存截图。见[第三批记录](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-3)。

<a id="v41-quality"></a>

## v4.1 核心业务与数据质量专项

按影响逐项执行 `node tests/<路径>.ts`。提示规则用 `governance/project-match`，队列和复发用 `follow/project-watch`，真实来源与重开用 `governance/project-sources`，HTTP 和撤权用 `inbox/project-events`。记忆用 `memory/v41-recall`，材料分页和待审原典用 `inbox/material-search`、`wiki/review-browser`，单篇投递用 `inbox/capture-batch` 和 `inbox/cognitive-pipeline`。模型外层终态与用量用 `runtime/project-disclosure`。见[第二批记录](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-2)。

## 从改动找到测试

| 改了什么 | 快速分组或单独命令 | 继续定位 |
| --- | --- | --- |
| 分层、依赖、CLI、测试工具 | `quick` | [架构](architecture/) · [基础设施自测](check-infrastructure.ts) |
| 授权、凭据、数据披露 | `access` | [安全](security/) · [Vault](vault/) |
| 审批、防重发与预算 | `npm run test:permissions` | [治理](governance/) · [派发拒绝](governance/dispatch-denial.ts) |
| 模型、会话、后台任务 | `npm run test:sdk-compat` | [运行时](runtime/) · [模型热切换](runtime/model-reload.ts) |
| 投递、归档与恢复 | `inbox` | [收件箱](inbox/) · [投递评测](../evals/inbox/) |
| 召回、索引与引用 | `search` | [检索](search/) · [检索评测](../evals/retrieval/) |
| 提案、审批与写入 | `wiki` | [Wiki](wiki/) · [提案评测](../evals/wiki/) |
| 研究、证据与中断恢复 | `research` | [研究](research/) |
| 关注、复查、RSS 与简报 | `follow` | [关注](follow/) · [价值记录](../evals/follow/README.md) |
| 版本升级与双库恢复 | `compatibility` | [迁移](migration/) · 此组还含权限、检索和 Wiki，运行全部后汇总失败 |
| 文档、长文重试、多来源与预算 | `review` | 跨功能回归，包含会话浏览器测试 |
| 浏览器、键盘、触屏、视图 | `browser` | [浏览器](browser/) · 需 Edge 或 Chromium |
| 容器回收与隔离 | `docker` | [沙箱](sandbox/) · 工作区完整回归用 `npm run test:workspace` |
| 模型循环与耗时 | `watchdog` | [性能](performance/) · 单独运行 |

分组是选跑清单。具体覆盖以 [check.ts](check.ts) 为准。新增用例优先并入对应功能。文件名写行为，只有 Schema 版本、协议或冻结输入需要数字时才保留。模拟服务放 [fakes](fakes/)，共用启动、清理与报告放 [support](support/)，跨功能控制器放 [suites](suites/)。

## 离线评测

| 命令 | 用途 |
| --- | --- |
| `npm run eval:cognition:ci` | 模拟认知管线、强杀恢复与离线质量演练 |
| `node evals/retrieval/development.ts` | 快速检查相关页推荐与片段 |
| `node evals/retrieval/full.ts --full` | 全题集、历史引擎回放、两种预算，需 tar 与完整 Git 历史 |
| `node evals/retrieval/scale.ts` | 索引规模与延迟 |
| `node evals/wiki/proposal-core.ts` | 提案核心规则 |
| `node evals/wiki/proposal-review.ts` | 同源审阅、批准落盘与冲突 |
| `node evals/inbox/document-scanner.ts` | 文档注入拦截、正常样本与误报 |
| `node evals/follow/value.ts` | 价值计分演练 |

真实模型评测 `npm run eval:cognition:live` 会产生费用。它和联网探针都不在上述默认流程中。

## 组合验收

- `node tests/suites/regression.ts --check-foundation` 只检查分层、文件完整性与冻结路径。
- `node tests/suites/regression.ts --evidence-dir <新的绝对路径>` 串行运行基础检查、运行时、浏览器、沙箱、演示和兼容回归。总表为 `regression-summary.json`，按功能列出 `functionalSuites`、`workflow-demo` 和 `historicalRegressions`。单项结果为 `<功能>-result.json`，子套件另写 `<功能>-evidence.json` 或 `<功能>-summary.json`。故障定位看 command 和 stderrTail。
- `node tests/check.ts compatibility --run` 保留本机 22 项兼容检查。Windows CI 的 `compatibility-ci` 单跑其中 20 项，另外两项迁移由双端 `v41` 执行。研究控制器不再嵌套执行这组命令。
- `node tests/suites/research.ts --baseline <知识库签收检出> --out <新目录>` 对照 `fe8f8232d09785f55d68a9df51518ed5129d9c50`。
- `node tests/suites/follow.ts --baseline <研究签收检出> --out <新目录>` 对照 `1c6623cbf703653dd3463a0ac1ad6aed0aef475f`，含跨功能工作流。
- 本地 research、follow 组分别包含 `node tests/research/storage.ts` 和 `node tests/follow/migration.ts`。需要 git、tar 及上面两份历史提交。用[同版初始化器和预算写入器](support/historical-governance.ts)准备 v22、v23 旧账，再用候选程序升级。保留升级前逐表快照、事务中断与重开验证。
- 双检出必须干净、各自安装两套锁定依赖并构建 web。Windows 验证 Edge 和 Chrome，Linux 要有中日韩字体。截图自动校验不能代替真人评审。

## Docker 与性能

```sh
docker pull node:22.23.5-bookworm-slim
docker build -t aegispi-test-fetch:local docker/acquisition
docker build -t aegispi-test-offline:local docker/execution
node tests/check.ts docker --run
node tests/sandbox/download-and-execute.ts
```

三个镜像分别供工作区与导出、受限下载和断网执行使用。测试镜像只改标签，历史镜像可以保留。不要并行跑重负载、浏览器对照和计时门禁。作业范围与退出条件见 [CI 工作流](../.github/workflows/ci.yml)。历史签收命令在对应提交执行，迁移依据见 [ADR-0016](../docs/adr/0016-functional-test-layout.md)。

### 在 Docker Desktop 辨认测试资源

| 名称前缀 | 用途 |
| --- | --- |
| `aegispi-test-perf-http`、`-demo-http`、`-recovery-http`、`-sandbox-http` | 性能、演示、恢复、沙箱用的本地 HTTP 服务和隔离网络 |
| `aegispi-test-fetch` | 受控下载。proxy 限制出口，worker 获取文件 |
| `aegispi-test-offline` | 断网运行。worker 处理已核验输入 |
| `aegispi-test-workspace` | 工作区任务和输出卷 |
| `aegispi-test-cleanup` | 回收、跨任务隔离和故障模拟 |

两阶段的 mount 保持临时卷挂载，export 只读导出，output 是卷。末尾随机串或摘要用于区分并发任务。回收仍核对归属标签和资源身份，不能按名称前缀删除。非测试任务与老实例保留原命名，避免干扰崩溃恢复。

[工作区回收器](sandbox/resources.ts)与[隔离沙箱回收器](sandbox/cleanup.ts)使用不同归属标签。父进程被强杀、Docker 失联或子进程延迟创建资源时，按本次运行标识复核残留，见[隔离测试](sandbox/cleanup-isolation.ts)。回归报告用 `--evidence-dir` 放在仓库外，显式指定的目录由调用者管理。

Pi 版本对照使用 `node tests/performance/pi-host.ts <可信源码根目录>`。每个目录先按该版本的锁安装依赖。脚本在临时双库运行合成会话，phases 依次记录创建、提交、等待空闲的毫秒数。跨版恢复用 `node tests/migration/pi-upgrade.ts <已安装依赖的 b1c6a59 目录>`。两个命令都会加载目标目录中的代码。详见 [升级报告](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v4/PI-SDK-UPGRADE.md)。

性能对照输出 `performance-comparison.json`。按 [ADR-0017](../docs/adr/0017-performance-targets.md) 测量五轮暖沙箱，每轮 ≤60 秒。Watchdog 交替测量 60 对，每个会话恰好两次物理请求。按 [ADR-0031](../docs/adr/0031-watchdog-latency.md) 独立核对增量 p50 ≤250 毫秒且 p95 ≤1000 毫秒。使用 `--harvest-dir` 时传入同版本新生成的回归报告目录。历史报告使用对应提交的读取工具。
