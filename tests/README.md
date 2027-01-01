# 按功能运行测试

**v5.1 选测。** 先看[阶段与增量入口](../docs/v5.1/archive/V5.1-ACCEPTANCE.md#execution)，按改动查[功能表](#从改动找到测试)、[组合验收](#组合验收)或 [Docker 与性能](#docker-与性能)。每批先验证直接影响和共享保护，[S4](../docs/v5.1/archive/V5.1-IMPLEMENTATION.md#s4)集中完整回归。仅用合成数据，真实取样另按[放行规则](../docs/v5.1/archive/V5.1-ACCEPTANCE.md#live-rules)执行。

**Git 只读审阅。** `node tests/runtime/git-scale.ts` 验证松散和打包对象，Linux 使用非 root 账户、系统 Git、prlimit、strace 与 /dev/shm。Windows x64 使用固定安装位置的 Git for Windows 和系统 .NET Framework。独立 ETW 观测仅在 GitHub 托管 Windows 合成运行器执行，先核文件和回环网络阳性对照，再查进程树、实际打开路径与网络。原始事件不上传，本机标记 NOT_RUN。`node tests/browser/local-review.ts` 走实际 HTTP 和浏览器。无浏览器的补充环境可传 `--http-only`，不计浏览器通过。

**怎样读旧批次。** 下方 M 和 v4 编号追溯现有脚本出处。实际分组查 [check.ts](check.ts)，平台与漏选查 [CI](../.github/workflows/ci.yml) 和[选择自检](check-infrastructure.ts)。安装按[当前格式](../docs/v5/INSTALLATION.md)，历史成绩见[按候选记录](../docs/v5.1/RESULTS.md#candidate03)。work-baseline 和 launch-boundary 只证明环境与协议前提，产品认证、撤权与停止另验。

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

## v5 合成对照、打开边界与安装

- `node tests/check.ts v5-m0 --run` 保留 H1 独立判题。旧锁对照只在[历史记录](../docs/v5/archive/V5-IMPLEMENTATION.md#m0)查阅。
- `node tests/check.ts v5-m1 --run` 包括目录、存储打开、缺价、线协议、SDK 和撤权检查。`node evals/v5-m1/open.ts` 独立记录上游打开次数、崩溃 WAL、错配和重复恢复。
- `node tests/governance/installation.ts` 验当前结构、错代、调包、同代水位回退和三处真实进程中断。Windows 管理入口另跑 `node tests/runtime/operations.ts`，Linux 使用 `node tests/runtime/posix-management.ts`。管理脚本只在隔离检出和合成环境运行。

## v5 M2 前台单命令保护

在完整检出中用锁定 Node、npm 和独立临时目录运行 `node tests/check.ts v5-m2 --run`。Windows x64 需系统 PowerShell 5.1 可用且允许 Add-Type 和嵌套 Job，Git 在标准安装位置。Linux 需 Bash、可读的 /proc 和抽象 Unix 套接字。缺失保护能力时保持关闭，不调整机器策略。组内只为互不误杀用例并发两条命令。

- [准入](../evals/v5-m2/admission.ts)仅在测试进程替换保护程序，先证实故障点被命中，再核对启动文件不存在。另模拟派发后丢失清理证明，验证下一条被阻断。
- [进程与输出](../evals/v5-m2/check.ts)逐例派生隔离宿主。首行目录保留合成夹具，按每轮随机目录、启动时间、父子 PID、心跳、临时文件事件及回执复核。先观察至少四次心跳，崩溃等 1.2 秒，再观察 500 毫秒，早于 45 秒自退。Windows 持续输出可能等到外层截止，Linux 由组长报告 Bash 退出。进程退出不证明项目测试通过。
- [M2 取证与局限](../docs/v5/archive/V5-IMPLEMENTATION.md#m2-evidence)说明既有相邻测试、嵌套反例和复算。专项没有注册工具、修改配置或启用用户操作。

<a id="v41-ci"></a>

## v5 M3–M7.5 回归选择

**M7.6 最终 B1–B3。** 运行以下同一组入口，不另设 CI 作业。files 核缓存原地覆盖、注释及净撤回。repair 核未派发后继、冷开和跨命令未决写入。projects 另查迭代验证的三次外部合成启动标记、每轮首次实收、无关编辑、随机子目录、原构建与部分写出、Python 缓存、Java 正确输出后非零、Git 用户文件、索引映射和发现后失效。外部标记只用于计数，不证明没有项目外效果。核对内部 NOT_RUN 和脚本退出码。仅用新合成实例，不能复用上一构建的库。

**M8 可信前台增量。** 模型 `shell` 每次必填 `verification`。在 projects 核对漏填零启动且无回执，普通工作失败后不能补声明复跑，Python 含空格路径需有唯一关联的失败与成功回执。files 核回溯路径边界。host 的分片输入也要显式传用途，确保能独立验证凭据保护。见[发行前复核](../docs/v5/archive/V5-M8-RESULTS.md#decision)。

**M7.6 自主复验。** 沿用 v5-m6 和 v5-ci。host 仅发送金额修复目标，实核原测试、TAP 及 0/99/100/101。projects 使用自然语言目标，核对两次失败、两文件读改、穿插独立命令、同轮阻断和 7/7/0 回执链。另验声明验证后追加写入并伪造诊断、缺工具和搜索无匹配。repair 中刻意追加计数的样本须核实后另发。预排回环工具调用只验接线，真实自主性留 M8。

**M7.6 修正 A–C。** repair 独立核操作号、原测试、执行前后计数和真实 TAP。包装层能掩盖失败，不能只核 pass 数。projects 在不同合成项目检查同轮校验拒绝、复验、未交付、真实文件差异、目录整理、工具身份与三项许可；资料样本在仓库父目录创建独占临时项目并逐级排除 Git。保留构建入口预排与真正自治的区别。仅在关库副本中注入缺行，恢复触发器后验新占位和冷开。另跑 `node evals/v5-m6/host.ts --browser`、`node evals/v5-m7/host-recovery.ts --browser` 和 `node evals/v5-m7/continuation.ts --browser`。

**M7.6 增量。** [批次与命令](../docs/v5/archive/V5-IMPLEMENTATION.md#m76-tests)沿用下列入口，运行 `node tests/check.ts v5-m6 --run`，含 files、repair、host 和 [projects](../evals/v5-m6/projects.ts)。后者经认证 HTTP、真实 Pi、回环替身和子程序验构建、诊断、编辑和复读。Python/JDK 缺失时列 NOT_RUN，本机不能用脚本退出码抵扣工具链缺测。在 GitHub Actions 中任一缺测会让该子项失败。请核实受控子进程能找到解释器和 javac，不能只看运行器 PATH。该组同时进入 v5-ci。项目专项会在独立合成目录创建无 pip 虚拟环境、Git 索引及指向合成兄弟目录的链接。末尾仅在一次性治理库模拟终态失败与回执缺行。另跑 `node evals/v5-m6/host.ts --browser` 验停止后刷新、回执核实和零自动重跑。无浏览器模式另验分片工具参数、SSE、WAL 和未授诊断的固定回包。[批 3 结果与缺测](../docs/v5/archive/V5-M76-REVIEW.md)按实际解释器和平台分列。[T2-A–G](../docs/v5/archive/V5-IMPLEMENTATION.md#m76-t2)用独立结果判定，真实模型与留出题另在 M8 验。先测无需改库的新装路径，再测平台监督、原始输出、首次持久化、撤权与未知效果。新增用例要同时核 [check.ts](check.ts)、[选择自检](check-infrastructure.ts)和 CI，尤其注意当前自动清单只枚举 v5-m1 至 v5-m7。不要把缺工具链、仅 WSL、替身预排、单项复验或未实际选择记成双端通过。

**M7.5 批 2。** 两个分组 `v5-m7` 和 `v5-ci` 共用 M7 清单。其中第六项 `node evals/v5-m7/continuation.ts` 连续制造两个失败，核对旧键拒绝、并发去重、终态和替身实收。第五项 host-recovery 还在第二次重开后实际提交继续和新输入，验证一次委托不复活。Web 构建后，分别给这两条独立命令追加 `--browser`，核对连点、迟到响应、断线重连，以及本机结果未知时的提示与草稿。另跑 `node evals/v5-m6/host.ts --browser` 验证慢回执、前台续期、关页和启动后停止。只使用独立合成环境，详见[批 2 记录](../docs/v5/archive/V5-IMPLEMENTATION.md#m752d)。

追溯 [v5.0 原批次](../docs/v5/archive/V5-IMPLEMENTATION.md#batches)时核对 [V25–V30](../docs/v5/archive/V5-IMPLEMENTATION.md#checks)。V 编号是验收条件，不是新增脚本或分组名。提交前查实际脚本、命令行参数、当前版本和清单，按授权串行运行。暂未接入的入口记录缺测。

- **M3** 在独立临时目录运行 `node tests/check.ts v5-m3 --run`，覆盖项目约束、选择、撤权、重授及故障恢复。
- **[M4a](../docs/v5/archive/V5-IMPLEMENTATION.md#m4a) 与 M4b** 用旧范围重启和新范围作对照，捕获真实工具集合、发现后下一轮、脚本子集、Web 原因及命中数。先允许加载，随后撤销或禁用，复验按名、嵌套、后台和恢复。项目从用户操作到实收核对进展、待办、下一步的版本与撤权，撤权夹具经项目控制台选择实际来源。
- **[M5](../docs/v5/archive/V5-IMPLEMENTATION.md#trim5)** 分开测纯计算、关闭和旧只读桥接。用短文本、多行、超限、图片和中断核查临时目录、写入及可回读路径。受管普通提交不进入 Docker，单列旧参数、隔离导入与控制台身份。
- **[M6](../docs/v5/archive/V5-IMPLEMENTATION.md#trim6)** 原生工具逐项核对文件身份、实际字节与 F2 反例。用真实测试程序输出补 M2 夹具，区分首次命令、未知效果恢复、用户明确复跑。观察实际启动、后代状态与结果接收方。
- **[M7](../docs/v5/archive/V5-IMPLEMENTATION.md#trim7)** 在真实浏览器复验并发启动、断线、双标签、旧决定与失败恢复。对同一回执分别核对用户展示、Watchdog 和恢复。压缩、费用及回收各取独立证据。
- **M7.5** 清理前建立原用例到替代用例的映射。删同步 Docker 实现前要先证明原测试在异步入口仍能触发同一失败点，并保留进程和资源归属检查。对照实际运行的 CI 步骤与新增组，不能仅凭分组存在签收。见[清理边界](../docs/v5/archive/V5-IMPLEMENTATION.md#m75)。

**M4 项目接续。** 依次运行 `node tests/governance/project-store.ts`、`node tests/governance/project-sources.ts`、`node tests/governance/project-http.ts`、`node tests/runtime/project-disclosure.ts`。最后一项内含两进程、跨 8 天受控时钟与回环请求实收，仍需另验自然跨周。构建 web 后串行跑 `node tests/browser/project-fallback.ts` 和 `node tests/browser/projects.ts`，覆盖持续选择、双标签草稿、旧临时确认和撤权。沿用 v41 分组，故障点不同的原句、回放、记忆和 Vault 用例见下文。

**M7.5 批 5。** [分项记录](../docs/v5/archive/V5-M75-CLOSURE.md)列出首败、复验和门禁范围。分组清单独立核对 M1–M7 的评测源文件，排除 M2 子进程、项目准备和浏览器辅助模块。清单外文件不会自动执行。研究与关注的字体、布局验收只加载当前检出的夹具，保留实测提交身份。`node tests/suites/quality-audit.ts` 仅供人工观察目录覆盖、URL 标点和冲突引文，不计分。

**M4 起的自足增量。** `node tests/check.ts v5-ci --run` 执行 M1 的模型目录、打开、缺价、线协议，M2 准入和回收，M3 选择、M5 文件与两版对账、M6 原生文件与前台修复、M7 长循环和压缩。分别执行短版与 --long，另跑取消、流恢复、MCP、计算、图片、迟到费用、例程和操作者工作区。存储与预算含真实卷恢复，在 Linux 治理任务执行，后台 Worker 由 Linux 镜像任务执行，Windows 管理单列。SDK 明细 S1–S5 从 sdk-compat 子进程输出。与双端 v41 作业串行衔接，同构建配对另验。首个失败后剩余项标 NOT_RUN。自检核对漏选和重复。工具权限变更按需串行运行 `node tests/runtime/<项>.ts`，包括 web-settings、operator-workspace、background-worker、routines-worker、mcp、in-flight-revocation-batch2。后台作业需已备本地镜像，浏览器先构建 web。

M7 浏览器验收先构建 web。单跑 `node tests/browser/workspace-and-memory.ts --evidence-dir <隔离目录>`，目检窄屏引用、权限和结果，核对断网重连前后的草稿及请求数。再分别执行 settings-refresh（空模型首发及本地浏览）和 in-flight-revocation（在途撤权与新轮）。

M7 的 `node evals/v5-m7/compact-recovery.ts` 在同一构建内核对崩溃后的压缩、实际请求数、摘要与账本。

**M7 专项。** 继承 M6 隔离要求，运行 `node tests/check.ts v5-m7 --run`。第一项复用 M6 宿主并追加 --long，先核对 12 页与真实修复，再停心跳、注销、重复读取、交替读改错误和连续分页触顶。第二项用回环替身和 Durable 压缩，检查手动、阈值、HTTP 413 自动压缩及再次 413 停止、摘要拒绝及在途撤权、HTTP 400 拒绝自动重试、显式恢复、中断、排队与重开。仅用宿主保留的 413 状态识别请求体过大，400 仍需显式恢复。第三项复用关注 HTTP 夹具，分委托前、研究在途授权、记住委托、关注在途撤销和撤销后五组核对研究、关注的实际工具、请求、费用和无本机派发。第四项在隔离宿主子进程内观察本机测试占位前、占位后、子程序启动后、回执已提交四个切点，退出 71 后各重开两次。读取会话实时状态再核对运行终态，断言没有追加模型请求或重复命令。真实缓存、跨版中断另计。Web 构建后按平台单跑 Windows `node tests/runtime/operations.ts` 或 Linux `node tests/runtime/posix-management.ts`。真实浏览器另跑下述 --browser，以及 sidebar、manual-stop、governance-console。详见 [M7 阶段记录](../docs/v5/archive/V5-IMPLEMENTATION.md#m7-evidence)。

**M6 专项。** `node tests/check.ts v5-m6 --run` 串行运行文件队列和字节核验、Git 项目修复和两轮四点中断、登录后单次提交读改测。须使用隔离临时目录、本机 Git、锁定的 Node 及系统 PowerShell 或 Bash。仅夹具在独立治理库中设置四项工具范围。宿主用例在工作树根下创建合成项目，停止后只清理本轮项目。构建 web 后单跑 `node evals/v5-m6/host.ts --browser` 核对风险确认、发送、回执和仅分析草稿，再关闭第二标签、等前台许可失效，最后用新任务实测启动后停止及重载回执。M2 进程与输出回归另跑 `node tests/check.ts v5-m2 --run`。不要对真实项目运行中断夹具。详细边界见 [M6 证据](../docs/v5/archive/V5-IMPLEMENTATION.md#m6-evidence)。

**M5 专项。** `node tests/check.ts v5-m5 --run` 串行执行文件、两版对账、旧桥接和工具图片。合成目录在普通工作树根下临时创建，须避开隐藏目录、浏览器资料与宿主数据目录。用 `node tests/runtime/code-mode.ts --limits` 实测堆、30 秒上限和启动后取消。构建 web 后可另跑 `node evals/v5-m5/report.ts --browser` 核对产物及引用。隔离作业单独使用 `npm run test:workspace` 与 `node tests/check.ts docker --run`。不以替身成绩代替真实模型验收。

**怎样确认 v5 专项真的跑了。** 先用 `node tests/check.ts v5-m1`、`node tests/check.ts v5-m2`、`node tests/check.ts v5-m3` 查看本检出命令，不带 `--run` 只列清单。对照[候选覆盖](../docs/v5/archive/V5-IMPLEMENTATION.md#coverage)与实际作业日志。M3b 时点三组中撤权 batch1–3 有重叠，`v41` 和完整回归也不能替代全部 v5 专项。相同命令换平台、参数或故障点需分别验证。用 [AC-17、AC-18](../docs/v5/archive/V5-IMPLEMENTATION.md#cost-map) 核对入口、参数、独立断言、失败与未跑数。历史阶段停止扩建不等于批准删除回归。

## v4.1 候选版双端新增回归

先构建 web。用 `node tests/check.ts v41` 查看命令，`node tests/check.ts v41 --run` 串行运行，与 Windows、Linux 矩阵共用同一清单。任一脚本失败仍汇总余项，最终非零退出。用 `node tests/check-infrastructure.ts` 核对选择、路径、参数、汇总和 Watchdog 判题。

单项用 `node tests/<路径>.ts`。授权项目角色顺序、工具与压缩用 `runtime/project-disclosure`，三视角与溢出用 `governance/usage`、`browser/usage`。`governance/usage-performance` 输出 1 万及 5 万笔混合记录的 HTTP 汇总与另一个会话的 SSE 回放首段耗时，断言已知总量、未知分类、快照一致性、取消及返回前撤权。耗时留作对照，不设机器相关的绝对阈值。见[第四批记录](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-4)。

<a id="v41-access"></a>

## v4.1 候选版授权与恢复专项

单项运行 `node tests/runtime/source-replay.ts`（SSE 回放与活跃流）、`node tests/runtime/conversations.ts`（后台资格和普通会话）、`node tests/runtime/project-disclosure.ts`（并发拒绝）、`node tests/runtime/project-quote.ts`（一次确认生命周期）或 `node tests/memory/v41-resident.ts`（域读权）。涉及浏览器先执行 `npm.cmd --prefix web run build`，按需串行运行 `node tests/browser/workspace-and-memory.ts`、`node tests/browser/project-fallback.ts`、`node tests/browser/projects.ts`。详细覆盖与未验证项见[第一批记录](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-1)。

## v4.1 候选版交互专项

[补充批](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-5)用 `node tests/memory/v41-recall.ts` 核对指定域、双字查询及稀疏命中检查次数，耗时仅作观察。`node tests/governance/project-store.ts` 验证摘录不能充当翻页父链接。构建后用 `node tests/browser/usage.ts` 验证丢失创建回执、首发 503 后切换视图并用原稿重试、页首跳转用量后的焦点与用量缺口，`node tests/inbox/supplement.ts` 验证重复补贴提示及迟到响应。

构建 web 后串行运行 `node tests/browser/settings-refresh.ts`（双目录、迟到响应）、`node tests/inbox/supplement.ts`（筛选、定位和补贴）、`node tests/browser/project-fallback.ts`（重解析、双标签冲突和撤权）、`node tests/browser/projects.ts`（提示、草稿、原句核对及刷新）。可加 `--evidence-dir <临时目录>` 留存截图。见[第三批记录](../docs/v4/releases/V4.1.0-GEMINI-REVIEW.md#batch-3)。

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
| 当前安装与双库恢复 | `compatibility` | [安装中断](governance/installation.ts) · 权限、检索和知识库 |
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
| `node evals/retrieval/full.ts --full` | 核验冻结双语题集与基准指纹，当前引擎按两种预算独立评分 |
| `node evals/retrieval/scale.ts` | 索引规模与延迟 |
| `node evals/wiki/proposal-core.ts` | 提案核心规则 |
| `node evals/wiki/proposal-review.ts` | 同源审阅、批准落盘与冲突 |
| `node evals/inbox/document-scanner.ts` | 文档注入拦截、正常样本与误报 |
| `node evals/follow/value.ts` | 价值计分演练 |

真实模型评测 `npm run eval:cognition:live` 会产生费用。它和联网探针都不在上述默认流程中。

## 组合验收

- `node tests/suites/regression.ts --check-foundation` 只检查分层、文件完整性与冻结路径。审批和外部效果对照原始 Git 对象和文件模式，另验暂存区和工作区干净，浅检出可运行。研究和关注套件另需核对 PR 头与被测提交的祖先关系。
- `node tests/suites/regression.ts --evidence-dir <新的绝对路径>` 串行运行基础检查、运行时、浏览器、沙箱、演示和兼容回归。总表为 `regression-summary.json`，按功能列出 `functionalSuites`、`workflow-demo` 和 `historicalRegressions`。单项结果为 `<功能>-result.json`，子套件另写 `<功能>-evidence.json` 或 `<功能>-summary.json`。故障定位看 command 和 stderrTail。
- `node tests/check.ts compatibility --run` 在本机验证安装、存储、权限及检索。双端 v41 已选安装与项目结构，Windows CI 只补剩余项。
- `node tests/suites/research.ts --out <新目录>` 与 `node tests/suites/follow.ts --out <新目录>` 使用干净的当前检出，先安装两套锁定依赖并构建 web。真实浏览器、字体、截图、退出码及实收判定仍按平台执行。
- 单跑 `node tests/research/storage.ts`、`node tests/research/storage.ts --paired`、`node tests/follow/paired.ts`、`node tests/follow/store.ts` 检查存储和还原。局部结果不能代替完整汇总。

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

当前构建单独运行 `node tests/performance/pi-host.ts`，核 33 次请求与创建、提交、等待空闲的分段耗时。`node tests/check.ts load --run` 先核流式结果跨块脱敏和撤权，再在同会话每 15 轮核请求与回复，至 60 轮，再跑当前构建空闲与 Docker 负载对照。使用本地测试镜像。治理库冷暖打开只记采样，首 Token 界面数值在 governance-console 另验。旧 SDK 升级及旧引擎比速已归档。真实图片探针 probe-deepseek-image-live 需另行授权，未加入本地自动组或 CI。

性能对照输出 `performance-comparison.json`。按 [ADR-0017](../docs/adr/0017-performance-targets.md) 测量五轮暖沙箱，每轮 ≤60 秒。Watchdog 交替测量 60 对，每个会话恰好两次物理请求。按 [ADR-0031](../docs/adr/0031-watchdog-latency.md) 独立核对增量 p50 ≤250 毫秒且 p95 ≤1000 毫秒。历史报告使用对应提交的读取工具。

**v5.1 产品增量。** 先构建 Web，再按 `node tests/check.ts v5-ci` 核对实际选择。新增 task-facts、unsent-recovery、治理与浏览器 learning-note、desktop-device、浏览器 desktop 和 todo-draft。后者核时区、草稿取消、原待办与派发次数。桌面测试只移交自己创建的临时浏览器配置。另跑 `node evals/v5-m6/host.ts --browser` 验隐藏、关闭、刷新、模拟断网和渲染页冻结。系统睡眠须单列。仅增量复验 Python 用 `node evals/v5-m6/projects.ts --python-only`，含 F08 正反例，CI 仍选择全套。均为合成模型，不计 LIVE。

**Windows 跨账户**　仅在 GitHub 托管的临时 Windows 作业中，由工作流为 `node tests/runtime/operations.ts` 显式开启。使用作业新建的合成实例和一个短期普通账户，核对第二个身份自己的 DPAPI 可用、不能使用实例所有者的受保护凭据、未登录请求不签发会话。按新账户的 SID 清理。普通本地回归不创建账户，不要在个人机器上启用这个开关。

**桌面窗口**　有交互式桌面时可单独运行 `node evals/v5-m6/host.ts --browser --minimize`。测试会打开专用浏览器，最小化 18 秒，核对窗口状态、原页租约、模型请求计数，恢复后再测隐藏和关闭。不要在测试窗口输入个人信息。此项与系统睡眠、整机重启分列。

- Windows 已有两个不同的 Chromium 浏览器时，将 AEGISPI_BROWSER_EXE 指向非默认测试浏览器，运行 `node evals/v5-m6/host.ts --browser --switch-app`，在两个独立资料目录间实测焦点和原页权限。观察期间不要操作窗口。
- 需要真人参与时，在隔离测试环境运行 `node evals/v5-m6/host.ts --browser --hands-on`。仅在测试页提示时用系统中文输入法输入“学习”，用空格选词，不发送。第二个提示出现后由本人自行选择系统睡眠，至少 20 秒后唤醒。程序不会操作电源。分开验收时，用 `--ime-only` 或 `--sleep-only` 替换 `--hands-on`。输入法单项在检查没有误发送后退出。睡眠单项需等待自动准备和蓝色提示，唤醒后等程序结束。中断或只见日志文件不能判定通过。同时核实系统电源事件、唤醒首次核权、旧租约不复活与未派发。系统无对应事件时不能签收。请先保存其他工作，避免另有任务正在运行。

**B01**　`node tests/governance/task-facts.ts` 检查只读与授权，`node evals/v5-m6/projects.ts --iterative-only` 仅核真实多轮修复和原任务查询。v5-ci 继续选择完整 projects。

**B02**　`node tests/governance/desktop-device.ts` 验签、并发、过期及撤销，`node tests/browser/desktop.ts` 从合成启动凭据走独立 TLS、浏览器签名、手工登记、自动进入与移除。需先构建 Web。用临时浏览器替代实际桌面弹窗。Windows 管理专项只在临时目录创建快捷方式。
