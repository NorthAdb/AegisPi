# 测试与 CI 盘点 · 2026-12-16 至 17

[按功能选测试](README.md) · [工作流](../.github/workflows/ci.yml) · [通用门禁](../docs/v4/DEVELOPMENT.md#gates)

本次以 v4.0.0 的 `c853e062` 为基线。优先处理失败难定位、重复执行和退出后残留。历史文件名继续用于证据、脚本引用和签收校验。日常看 CI 的中文功能名，历史编号用于回查。

## 运行分布

基线有 144 个 tests 和 31 个 evals 下的 TypeScript 文件，其中 116 + 16 个文件名以 run- 开头。按 `git ls-files 'tests/**/*.ts' 'evals/**/*.ts'` 统计，包含控制器、可导入模块和手动评测。文件数不能换算成测试用例数。新增入口按下表后的运行方式选择。

| 发布时作业 ID | 主要职责 | 发布运行耗时 | 执行限制 |
| --- | --- | ---: | --- |
| typecheck-build-sdk | 类型、生产构建、分层与完整性、CLI 边界、历史来源、SDK 和凭据 | 49 秒 | Linux，15 分钟 |
| historical-m0 | 固定 c8c26684 的反例、授权与写入基线 | 52 秒 | Linux，20 分钟 |
| linux-core-and-v3-gates | 离线认知、投递、Wiki、检索、迁移、Stage 2 和早期回归，B03 另检出 137764e9 | 342 秒 | Linux，30 分钟 |
| linux-docker-and-browser-e2e | 下载与执行隔离、R14、PWA、收件箱与布局 | 201 秒 | Linux，30 分钟 |
| m3-research | 研究、配对恢复、触屏与签收 M2 对照 | Linux 288 秒，Windows 1061 秒 | 50 分钟，Windows 另跑历史链、Edge 与 Chrome |
| research-watchdog | 循环终止、额外请求、配对延迟 | Linux 76 秒，Windows 55 秒 | 15 分钟，Linux 另跑同机签收 M2 |
| m4-maintenance | 关注、条件证据、复查、跨阶段流程与 M3 对照 | Linux 376 秒，Windows 554 秒 | 50 分钟，双端独立验收 |

数据来自[发布运行 49802247753](https://github.com/NorthAdb/AegisPi/actions/runs/49802247753)的作业起止时间。7 个定义展开为 10 个作业，并行运行。单次最长的是 Windows 研究链，不能把各行相加当成等待时间。历史耗时不代表本轮提速。

### 日常、本地总审与托管检查

- **日常排错**。用 `node tests/check.ts` 按功能选组。例如 `node tests/check.ts wiki` 列出脚本，追加 `--run` 顺序执行，首错停止。在两端均使用当前锁定 Node，直接启动固定的子命令，不经 shell 拼接参数。没有真实模型入口。
- **每次 PR 与原有推送分支**。保留全部必跑检查。原 Linux 核心拆为知识库和治理两条，分别依赖基础作业，互不阻塞。8 个作业定义展开为 11 个作业。增加一次独立环境安装与 Web 构建，能更早区分检索和治理故障。未验证云端总等待时间或计费下降。其余矩阵与对照检出保持原样。外部规则若使用旧显示名，合并前须核对所引用的检查名称。
- **本地总审**。完整 Stage 3 串行执行。不要并发运行 Docker 性能对照、其他重 I/O 用例或另一套总审。不同套件存在共用 Docker 守护进程、固定子网和测量干扰。
- **签收与历史对照**。保留 G04 中的真实基础检查及反例。保留 M3 和 M4 控制器里的签收、恢复、浏览器对照与逐项结果。汇总表区分 paired、existing、motion 等白名单模式，不展示自由参数和日志。正式验收看原始退出码、截图完整性和签收报告。

### 哪些入口可以合并

- **已精简**。Web 的 build 先执行 tsc --noEmit。删去前置重复 tsc，基础作业 1 次，M3 和 M4 两端各 1 次，共 5 次。两份历史 UI 和当前候选仍各自安装、构建。CJK 字体和 Windows 框架探针复用 YAML 锚点，各机器照常执行。
- **已精简**。[认知韧性评测](../evals/cognitive-bench/run-axis-c-resilience.ts)已启动完整的 run-cognitive-pipeline.ts，并校验强杀、归档和冲突结果。去掉同一 Linux 作业内第二次直接启动。Stage 3 独立签收入口保留。该评测只取 Watchdog 的循环证据，完整性能作业仍然必要。
- **已补齐**。Pilot、R03–R06 原来没有直接接入工作流。现在核心作业分别执行五个合成回归，端到端作业加一次 Docker 回收对照。两组增删耗时不同，需在新 CI 上量实际差异。
- **继续保留**。Week 1 的 SDK、预算与权限，Week 2 的写入与容器，Stage 2 的治理和浏览器，Stage 3 的恢复与隔离，v3 的认知管线、凭据、迁移和热重载均覆盖现行行为。成对恢复、事件流模式、候选与历史检出、不同浏览器不能按文件名去重。
- **单独运行**。Stage 3 的 run-all.ts 在 CI 基础作业只跑 --check-foundation。完整本机套件还含 Worker、Dreaming、附件、MCP、提醒、十分钟演示及 UX 崩溃等。它也不包含全部 v4 业务验收。run-perf-compare.ts 是独立测量。真实模型评测仅按需授权运行。
- **依赖**。主路径使用 Node 直接执行 TypeScript 和 assert。没有发现仓库内的 Vitest 用例或配置入口。保留已锁定依赖，若要移除需单独审查依赖、ADR 和完整性清单。快捷组使用当前 Node 串行调用已有脚本，不改变锁定 manifest。

### 入口追踪

| 目录 | 基线 run- 文件数 | 如何进入 |
| --- | ---: | --- |
| tests/week1、week2 | 5、7 | 各自 run-all 组织子用例，Week 2 另验并行回收 |
| tests/stage2、ux-next | 3、5 | CI 分别执行核心和浏览器路径，Stage 3 本机总审补齐 UX 宿主、探针、崩溃与审计 |
| tests/stage3 | 32 | [总审清单](stage3/run-all.ts)、CI 定向命令、独立性能脚本 |
| tests/v3 | 12 | SDK 经 npm 脚本，管线经 Axis C，收件箱分普通与事件模式 |
| tests/v4 | 52 | 工作流直接执行或由 [M3](v4/run-m3-ci.ts) 与 [M4](v4/run-m4-ci.ts) 控制器调度 |
| evals/cognitive-bench、v4-m0、v4-m1、v4-m2、v4-m4 | 3、5、3、4、1 | npm 离线三轴、固定 M0、当前检索、提案与投递、关注价值。E01 archive 由 intake 导入 |

另有 bench-scale.ts、capture-g05-evidence.ts 等非 run- 入口。tests/fakes 提供替身服务。公开仓库不得写入真实个人样本或凭据。

## 时间相关失败

通过 `gh run list --limit 50` 取截至发布运行的最近 50 条记录，按运行 ID 统计 37 成功、13 失败。样本跨分支和开发提交，按各运行最终可见作业取数，未重建每次重跑。13/50 不能作为同一提交的偶发失败率。

| 现场 | 证据与判读 |
| --- | --- |
| Linux 独立 Watchdog | [49232433976](https://github.com/NorthAdb/AegisPi/actions/runs/49232433976)、[49149326074](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074)、[49145873559](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559)、[49136470293](https://github.com/NorthAdb/AegisPi/actions/runs/49136470293)、[49128513549](https://github.com/NorthAdb/AegisPi/actions/runs/49128513549)、[49123015435](https://github.com/NorthAdb/AegisPi/actions/runs/49123015435) 六次作业出现配对 p95 超过 20 ms。日志中有三种情况，候选和对照同时超标、仅对照超标、仅候选超标。首例为 34.16 / 22.54 ms。存在环境敏感性，不能单凭此归因于宿主或排除产品回归。 |
| 浏览器与断言同时失败 | [49795529397](https://github.com/NorthAdb/AegisPi/actions/runs/49795529397) 有 Linux M3 CDP 启动超时、Windows M4 历史 UI 截图失败和 E01 深相等断言失败。三个错误应分别定位。 |
| Windows 原生探针、写入、焦点 | [49131303389](https://github.com/NorthAdb/AegisPi/actions/runs/49131303389) 的独立探针失败。[49121204884](https://github.com/NorthAdb/AegisPi/actions/runs/49121204884) 有当前 R08C 写入断言和签收树焦点等待记录。应分别核对 checkout、必跑命令与 signedDiagnostics。 |
| 其他失败 | [49145873559](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559) 还涉及跨阶段视图，49232433976 同时有 M4 证据断言。[49087563080](https://github.com/NorthAdb/AegisPi/actions/runs/49087563080) 指向离线 Axis A 断言。错误可重叠，禁止将 13 次全部归为超时。 |

基线 tests 与 evals 的 TS 文件中按文本命中统计，setTimeout 202 处，Date.now 306 处，performance.now 64 处。包含业务时间戳、主动注入故障、轮询与采样，不能直接当成 202 次固定等待。

| 时间用途 | 处理方式 |
| --- | --- |
| 授权、过期、预算结算、调度 | 保留业务时钟。参照 [M3 恢复](v4/run-m3-recovery.ts) 注入边界时刻。不要整体冻结宿主时间，跨进程服务仍要推进。 |
| 浏览器就绪 | [公共启动器](week2/cli-helpers.ts) 交给 Chromium 原子分配端口，读取新配置目录的 DevToolsActivePort，直到页面目标出现即继续。每种模式上限从 12 秒调为 30 秒，保留提前退出检测。最坏情况下两次启动可占约 60 秒，仍受外层套件上限约束。页面行为断言不放宽。 |
| 运行时长、轮询和崩溃屏障 | 浏览器、SDK、Worker、迁移、沙箱、回放、演示及 M3/M4 控制器等改用单调计时。Stage 3 与 Axis C 区分子进程错误、信号和普通断言失败。M3/M4 作业摘要列出必跑命令失败、未执行与最慢五条通过项。截图完整性另查原报告。 |
| 性能签收 | [Watchdog](stage3/run-watchdog.ts) 与签收树逐字校验。30 对交替，按增量排序取第 29 项，故两对异常即可越线。保留 20 ms、零额外请求和原始失败。另保留十分钟演示 600 秒、Dreaming 500 ms 与缓存中位数 5 ms 约束。 |
| 独立测量 | [性能对照](stage3/run-perf-compare.ts) 分列数据库、fork、首 token、热沙箱和浏览器。独立脚本原来生成报告就输出 PASS。现以五项实测区分通过、失败、未测全与仅耗时未达目标，不属于托管必跑检查。 |

### Watchdog 裁决

保留 20 ms。该指标来自[既有签收要求](../docs/v4/evidence/M4/final-index.json)，量的是相邻两次完整会话从提交到空闲的时间差，包含调度、环回传输和数据库写入。它无法单独证明熔断算法耗费了多少 CPU。它也不控制生产熔断触发时间。把上限放到 30 或 50 ms 只会改变部分边缘结果，无法解释同机签收版的大幅波动。本轮没有新的产品延迟预算或独占 Linux 样本支持修改阈值。

- Windows 总审候选版增量 p95 为 19.377 ms，额外请求为 0。
- 诊断实验使用 Docker Desktop 的 Linux 容器，基础镜像 node:22.23.5-bookworm-slim，禁用外网。分别用 `git archive` 导出 c853e062 和 fe8f8232 的 src、tests 和根清单，共用同锁的离线安装依赖，执行原始 `node tests/stage3/run-watchdog.ts`。各完成一组 30 对，退出码各 1。候选和签收版增量 p95 分别为 578.93、2133.01 ms，关闭 Watchdog 时的单次会话 p50 已达 3518.55、4146.92 ms。测量期间观察到 Linux `/proc/pressure/io` 的 full avg10 多次高于 40，实验与 Windows 总审并行且磁盘负载不恒定。增量大于 20 ms 和小于 −20 ms 的配对数分别为 13/17 和 16/14，正反方向均有大幅波动。停止后续轮次，容器退出 137。此组只用于定位环境敏感性，不代表托管 Linux、不用于判断两版优劣。
- CI 保留原脚本哈希、顺序、原始退出状态和 20 ms 条件。记录测量前后 CPU、负载和可用的 I/O 压力，摘要提示哪一组超线。没有自动重试、选样或按机器负载放行。若持续出现高噪声，优先在固定磁盘、空闲且隔离的 Linux 环境按预先约定的轮次采样。不可用内存盘代替持久化路径签收。

### 独立性能报告

`node tests/stage3/run-perf-compare.ts --baseline-dir <历史检出> --evidence-dir <新目录>`。参考检出必须为 d1599008，跟踪文件干净，根与 web 分别安装锁定依赖并构建 web。将候选的同名脚本复制到参考检出的 tests/stage3 下，脚本会核对内容。两边须使用相同的浏览器和锁定运行环境。测试使用真实 Docker 和替身模型。

五项必测为治理库暖打开增量、50 条历史 fork、负载首 Token、五轮暖沙箱和浏览器首 Token。全部达标退出 0，硬条件失败退出 1，缺少结果且无已知失败退出 2，仅暖启动耗时超出 15 秒目标时标为 TARGET_MISSED 并退出 3。[ADR-0004](../docs/adr/0004-stage3-workspace-and-boundaries.md) 记录了 Windows Docker Desktop 的既有裁决。任何一轮执行失败或资源残留仍算失败。空白或不含有效单位的首 Token 读数不当成 0。可用 `--skip-browser`、`--skip-load` 局部排错，此时不能得到完整通过。仅在显式指定 `--harvest-dir` 时附录其他套件的证据，附录不参与五项裁决。不要把历史目录当本轮输入。

## Docker 与临时文件

- Week 2 工作区使用 node:22.23.5-bookworm-slim。Stage 3 固定同版本基础镜像摘要 e9f565d3…，另有 [下载与代理](../docker/acquisition/Dockerfile) 和 [离线执行](../docker/execution/Dockerfile) 两个构建。发布后本机 docker system df -v 显示共享层约 326.3 MB，两个自建镜像独占约 146.9 KB 和 135.1 KB。不要按三份完整镜像计算收益。保留这三者。
- 网络、代理、Worker、输出卷、占用卷的 holder 和导出器只随测试存在，故障恢复期间允许暂存。Week 2 以运行 UUID 归属，Stage 3 按临时宿主目录推导安装标签。生产也使用安装标签，不能只凭项目前缀批量清理。
- 初查两个历史沙箱的安装哈希与本机临时目录完全相符。删除 1 个已退出 holder、2 个空内部网络和 2 个对应卷。另删除 1 个挂载 Worker 测试临时目录的 Created 容器。3 个无归属标签的 Node 容器保持原状。没有清理其他项目或执行全局 prune。
- [回收器](stage3/docker-test-cleanup.ts) 为测试服务器和私网使用独立随机标签，顺序回收容器、卷和网络。即使 run 在创建之后失败也能匹配。最多三轮回收，复查并汇总失败。[回归](stage3/run-docker-cleanup.ts) 验证 Created、卷、网络、重复回收及其他运行的对照容器。完全强杀控制进程、Docker 守护进程失联仍可能绕过 finally。并发隔离用例仅验证回收，不保证两个使用相同固定子网的套件能同时启动。
- 系统临时目录初查含 foundation 50、SDK 42、shadow 36、sandbox 35、worker 30 个同名前缀目录。未批删。本次五条路径在成功关闭后校验真实路径、前缀和随机后缀再回收。失败现场、外部指定目录、历史证据和总审默认 evidence 保留。Stage 3 总审为沙箱、Worker 和演示开独立管道。子进程创建容器前登记标签和临时目录名。子进程失败或超时后，父进程按套件验证目录名、重算安装身份并执行定向回收。回收成功也保留原始失败。父进程本身被强杀、Docker 失联或后代进程迟到创建资源仍需人工复查。

只读复查可在 PowerShell 中执行以下命令。标签命中只说明资源归类，删除前仍须核对状态与所有者。

```powershell
docker system df -v
foreach ($label in 'io.aegispi.test.week2-run','io.aegispi.test.fixture','io.aegispi.stage3.installation') {
  docker container ls -a --filter "label=$label" --format '{{.Names}} {{.Status}}'
  docker network ls --filter "label=$label" --format '{{.Name}}'
  docker volume ls --filter "label=$label" --format '{{.Name}}'
}
```

## 首阶段本地复验

Windows x64，Node 22.23.5，npm 10.9.9，SQLite 3.54.1。基于发布提交的独立工作区改动，未使用真实模型。下列命令均在仓库根运行，表中花括号表示逐项替换文件名，非 PowerShell 语法。

| 命令 | 退出码 | 观察 |
| --- | ---: | --- |
| `npm run typecheck`、`npm run build --prefix web` | 各 0 | 根类型检查与前端类型、生产构建通过 |
| `node tests/stage3/run-all.ts --check-foundation` | 0 | 分层、锁文件、冻结路径通过 |
| `node tests/v4/run-{g04-cli-boundary,m4-provenance}.ts` | 各 0 | CLI 正反例、历史链 5 正例与 19 拒绝例 |
| `npm run eval:cognitive-bench:ci` | 0 | 三轴，Axis A 为 dry-run |
| `node tests/v4/run-{pilot,rc3,rc4,rc5,rc6}.ts` | 各 0 | 五项新增 CI 回归均在本机通过 |
| `node tests/v4/run-{g05-browser-e2e,m3-windows-preflight}.ts`、`node tests/stage3/run-r08c-web.ts` | 各 0 | 浏览器、原生探针和检索设置。另连续启动浏览器三次，核对脚本求值与临时配置目录清除 |
| `node tests/stage3/run-{sdk-s3-probes,stage3-foundation,shadow-replay,watchdog}.ts` | 各 0 | SDK、迁移恢复、强杀回放、原始性能断言 |
| `node tests/week2/run-docker-lifecycle.ts`、`node tests/stage3/run-{docker-cleanup,sandbox-pipeline,bg-worker}.ts` | 各 0 | 删除失败可见、并行隔离、沙箱恢复与运行中取消。结束后以上三组标签的容器、卷和网络均为 0 |
| `git diff --check` | 0 | 跟踪文件差异检查 |

第一阶段另用 PyYAML 展开工作流锚点，逐作业对比发布版本。排除展示名、复用探针新增的步骤 ID 及上述明确增删后，依赖关系、权限、条件、命令顺序、矩阵和超时一致。用合成命令结果核对摘要筛选、降序与参数隐藏。

## 最终复验 · Windows，2026-12-17

沿用上述环境。双检出在 6fd5462 运行，随后 2e463e1 和 0cebdd1 只调整独立性能报告、对应断言与负载采样。以下不计入 v4.0.0 发布成绩，未触发托管工作流。尖括号表示独立目录。

| 运行入口 | 退出码 | 结果 |
| --- | ---: | --- |
| `node tests/check.ts quick --run`、`node tests/check-infrastructure.ts`、`npm run typecheck` | 各 0 | 入口、结果优先级、摘要脱敏、基础和类型检查通过 |
| `node tests/stage3/run-docker-cleanup.ts` | 0 | 强杀子进程保留归属回执，拒绝错套件和路径越界，Created、卷、网络回收，保留其他运行的对照资源 |
| `node tests/v4/run-m4-ci.ts --baseline <1c6623cb> --out <新目录>` | 0 | 20/20，7 组 268 张图自动校验通过 |
| `node tests/v4/run-m3-ci.ts --baseline <fe8f8232> --out <新目录>` | 0 | 51/51，另有签收诊断 7/7，3 组 156 张图自动校验通过 |
| `node tests/stage3/run-all.ts --evidence-dir <首轮>` | 1 | 工作树调整中，静态 8/8、动态 57/58。并发 Linux 实验期间沙箱正常路径返回 sandbox_deadline_exceeded，保留失败，不降低产品 90 秒上限 |
| `node tests/stage3/run-sandbox-pipeline.ts` | 0 | 串行复验，正常路径 45.64 秒，容器、卷和网络均为 0 |
| `node tests/stage3/run-all.ts --evidence-dir <终轮>` | 0 | 0cebdd1 逐项串行。静态 8/8，阶段套件 49/49，演示 87.63 秒，历史 8/8，动态合计 58/58。沙箱正常路径 47.05 秒，Watchdog 增量 p95 10.859 ms、额外请求 0。Week 2 末轮回收 4 个容器和 5 个卷，三组标签分别查询容器、卷和网络均为 0 |

截图校验只代表控制器自动核验。本机 M3 最慢的三项为 K06 全量历史回放 466.84 秒、Week 1 218.46 秒、研究浏览器 188.18 秒。保留历史检出、双预算和两种浏览器。G05 键盘路径先核对输入值与提交按钮就绪，再断言焦点并提交一次。PWA 复用浏览器原子端口发现，保留独立证书指纹限制。控制器摘要按目录区分对照和候选，保留脚本名和固定模式。

### 性能对照的两次结果

1. 2e463e1 按上面的对照命令运行，另指定 `--harvest-dir <首轮>`，退出 1。负载首 Token 的 p95 为 253 ms，低于 438 ms 上限。问题在于取消 API 返回 200 后立刻统计资源，看到 2 个容器和 1 个卷。脚本结束后 Docker 三类归属资源均为 0。原判定保留。
2. 0cebdd1 按上面的对照命令运行，退出 3。负载采样前后都核实真实执行容器正在运行，取消后按 worker 身份等待执行记录进入 CANCELLED 和 CLEANED，再独立查询 Docker。实测从取消响应到观察到清理完成为 4334 ms。超时、错误任务、提前停止或残留仍失败，未重试业务断言。

| 终轮项目 | 实测 | 结论 |
| --- | --- | --- |
| 治理库暖打开 p95 | 候选 10 ms，对照 8 ms | 增量 2 ms ≤ 15 ms |
| 50 条历史 fork p95 | 候选 5 ms，对照 6 ms | ≤ 50 ms |
| 空闲与负载首 Token p95 | 30 + 30 次，208 / 238 ms | 238 ≤ 466 ms，清理后 0/0/0 |
| 浏览器首 Token | 候选 59 ms，对照 53 ms | 59 ≤ 106 ms |
| 暖沙箱 | 47.267、51.198、50.374、50.642、51.364 秒 | 5/5 完成并清理，0/0/0，未达 15 秒目标 |

工作流使用 PyYAML 展开锚点并对照发布版，原作业依赖、触发范围、矩阵、权限和超时保留。新增治理作业、验收入口和诊断步骤需在下一次获授权的远端运行中观察实际耗时。没有用本机结果推算托管通过率或提速比例。
