# 测试与 CI 盘点 · 2026-12-17

[运行指南](README.md) · [工作流](../.github/workflows/ci.yml) · [迁移决议](../docs/adr/0016-functional-test-layout.md)

## 按功能定位 CI

| 作业 | 检查范围 | 环境 |
| --- | --- | --- |
| typecheck-build-sdk | 类型、前端构建、分层、冻结文件、SDK、凭据、测试入口与历史来源 | Linux |
| historical-controls | 旧引擎的检索、提案、扫描与授权反例 | Linux，固定历史提交 |
| knowledge | 投递、文档扫描、提案、审批、检索、引用与跨功能回归 | Linux |
| linux-governance | 权限、认知评测、崩溃恢复、迁移、工作区与预算 | Linux |
| linux-docker-and-browser-e2e | 沙箱下载与执行、回收、浏览器与无障碍交互 | Linux |
| research | 多来源研究、隔离、触屏、视觉对照，另有独立的 Windows 兼容步骤 | Linux 与 Windows |
| watchdog | 模型循环、请求数、配对耗时 | Linux 与 Windows |
| follow | 关注复查、恢复、价值计分与跨功能流程 | Linux 与 Windows |

8 个定义展开为 11 个作业。浏览器和对照检出各自需要构建产物。Windows 兼容步骤沿用研究作业已安装的工具和依赖，单独报告结果。作业显示名已调整，引用旧名称的外部必需检查需核对。

## 删除与合并依据

| 原入口 | 当前执行位置与裁决 |
| --- | --- |
| evals/v4-m0 下的 run-all、run-b02-retrieval-baseline、run-b03-proposal-baseline | 当前树删除三份旧引擎控制代码。CI 在 c8c26684 上运行完整旧反例，在 137764e9 上另跑提案失败复现。当前检索用冻结输入逐字比对并回放，提案用新规则评分 |
| tests/stage2/run-all | 删除控制器。治理核心与浏览器分别运行并校验 PASS，分层和锁文件由统一基础检查负责 |
| 旧权限、工作区和控制台的重复类型检查 | 根 tsc 在完整回归执行一次，前端由 build 中的 tsc 执行。CI 各平台分别检查后端类型。权限和工作区单跑只验证各自行为 |
| SDK 合同与兼容性 | SDK 兼容入口调用合同并验证五份回执。完整回归执行该入口，权限套件不再启动同一个合同子进程 |
| 认知管线与强杀恢复 | 由 [恢复评测](../evals/resilience/recovery.ts) 调用一次，并验证崩溃点、卡住任务、覆盖写入和冲突副本 |
| CLI 与冻结路径、Windows 原生进程探针 | CLI 已执行基础检查。原生进程探针留在研究控制器，去掉 CI 外层重复调用 |
| 终审轮次脚本 | 把链接、标题、页面匹配、版本条件、来源卡片、文档安全、引文和预算断言归回相应功能。真实 HTTP 流程继续保留独立宿主 |
| 研究控制器中的 Windows 兼容回归 | 20 条独立命令集中在 [compatibility](check.ts)，逐项记录。研究控制器负责研究和界面对照 |

检索开发集走相关页面推荐，全量回放走带模式和预算的索引搜索。两者使用不同接口。提案核心与同源审阅分别验证规则和真实提交效果。迁移普通模式与配对模式验证不同恢复路径。上述检查均保留。

## 基线与计时

历史终审的命令和成绩属于原提交。使用 `git show 781ba78:tests/CI-AUDIT.md` 可查上一轮 Windows 数据和发布 CI 记录。要找旧路径的去向，可运行 `git diff --name-status -M 781ba78 HEAD -- tests evals`。历史合同、归档引用和 Watchdog 均保留内容校验。新报告按功能命名，原始报告按生成时版本解读。

Watchdog 固定 60 对交替样本，丢弃预热，取每对开启减关闭的增量，按 [ADR-0017](../docs/adr/0017-performance-targets.md) 要求 p50 ≤20 ms 且 p95 ≤100 ms。每次场景核对物理请求数，额外调用必须为零。Linux 同机顺序运行同一脚本对候选与 fe8f8232 运行时进行测量，各静置 10 秒。原始失败保留，负载只供诊断。Windows 直接运行候选。基础检查逐字核对签收场景、计时顺序、请求断言及清理步骤，历史签收脚本 blob 为 `0e560810ec09269e18d5e03cb01113d2fb6673fc`。

独立性能对照用 `node tests/performance/compare.ts --baseline-dir <历史检出> --evidence-dir <新目录>`。历史提交为 `d1599008b153e0f9e271463c43413eea989256cf`。两份检出各自安装根与 web 依赖并构建。将当前 compare.ts 原样复制为参考树的 `tests/stage3/run-perf-compare.ts`，脚本会验证内容。

五项必测为治理库暖打开增量、50 条历史 fork、负载首 Token、五轮暖沙箱和浏览器首 Token。全部达标退出 0，硬条件失败退出 1，缺少结果且无已知失败退出 2，仅暖启动耗时任一轮超出 60 秒目标时标为 TARGET_MISSED 并退出 3。[ADR-0004](../docs/adr/0004-stage3-workspace-and-boundaries.md) 记录了 Windows Docker Desktop 的既有裁决。任何一轮执行失败或资源残留仍算失败。空白或不含有效单位的首 Token 读数不当成 0。可用 `--skip-browser`、`--skip-load` 局部排错，此时不能得到完整通过。仅在显式指定 `--harvest-dir` 时附录其他套件的证据，附录不参与五项裁决。不要把历史目录当本轮输入。

## Docker 与临时目录

工作区需要 Node 基础镜像，下载与断网执行各需要一个隔离镜像。镜像共享基础层，复用镜像不计为泄漏。临时网络、容器、卷和测试服务器必须回收。只处理本次 UUID 或可验证安装身份的资源，禁止按项目前缀批量清理。

[工作区回收器](sandbox/resources.ts) 与 [隔离沙箱回收器](sandbox/cleanup.ts) 使用不同归属标签。[隔离测试](sandbox/cleanup-isolation.ts) 覆盖创建中断、重复回收和其他所有者。总回归对子进程失败或超时执行定向回收，保留失败状态。父进程被强杀、Docker 失联或子进程延迟创建资源仍需复查。

权限和工作区套件默认创建系统临时目录，成功或抛错后均回收。通过 `--evidence-dir` 保留报告，`--keep-data` 保留现场。显式指定的目录由调用者管理。完整回归默认保留带报告的临时目录，建议明确提供外部证据目录。

## Windows 实测（调整阈值前） · 2026-12-17

Node 22.23.5、npm 10.9.9、SQLite 3.54.1。相对 781ba78，31abc7d 的 tests 与 evals 下 TypeScript 合计净减 1,775 行，按 `git diff --no-renames --numstat 781ba78 31abc7d -- tests evals` 的 .ts 文件统计。原 Pilot 和 RC3–RC6 共 101 行断言文本逐行对照存在，另以实际运行核实。行数不代表用例数。

| 实际入口 | 退出码 | 结果 |
| --- | ---: | --- |
| `node tests/suites/regression.ts --evidence-dir <新目录>` | 0 | 80609d0，1,777 秒。静态 7/7，动态 49 项、演示 1 项、兼容回归 9 项全过。Watchdog 11.606 ms，额外请求 0 |
| `node tests/check.ts compatibility --run` | 0 | 80609d0 启动，20/20，880 秒。期间仅调整独立的浏览器对照路径和基础设施校验 |
| `node tests/suites/research.ts --baseline <fe8f8232> --out <新目录>` | 0 | 31abc7d，30/30，另有签收诊断 7/7。3 组 156 张截图自动校验通过 |
| `node tests/suites/follow.ts --baseline <1c6623cb> --out <新目录>` | 0 | 31abc7d，20/20，7 组 268 张截图自动校验通过 |
| `node tests/check.ts review --run`、`docker --run`、`quick --run` | 0 | 31abc7d，各组分别通过。跨功能组 9 项。容器、网络、卷按三组测试标签查询均为零 |
| `npm run typecheck`、`node tests/architecture/check-lineage.ts` | 0 | 31abc7d，类型、签收来源及篡改反例通过 |
| `node tests/performance/watchdog.ts`、签收树 `node tests/stage3/run-watchdog.ts` | 0 | 31abc7d 和 fe8f8232，依次各静置 10 秒，30 对 p95 分别为 17.097 和 14.8295 ms，额外请求均为零 |
| `node tests/performance/compare.ts --baseline-dir <d1599008> --evidence-dir <新目录>` | 3 | 31abc7d，五项硬条件全过，暖沙箱目标未达到。五轮分别为 41.625、48.000、47.254、45.722、47.258 秒，全部完成并回收。空闲和负载首 Token p95 为 196 和 227 ms，取消回收 3.873 秒，残留 0 |

31abc7d 另逐个执行下列脚本，每行以 `node` 启动，退出码均为 0。

```text
evals/inbox/document-scanner.ts
evals/inbox/intake.ts
evals/wiki/proposal-core.ts
evals/cognition/scoring-regression.ts
evals/retrieval/baseline.ts
evals/retrieval/development.ts
evals/retrieval/scale.ts
tests/search/wiki-terms.ts
tests/search/wiki-window.ts
tests/search/archive-window.ts
tests/search/wiki-index.ts
tests/search/wiki-refresh.ts
tests/search/wiki-references.ts
tests/search/wiki-http.ts
tests/security/cross-platform-credentials.ts
```

首轮回归在迁移期间执行，退出 1。Watchdog 增量 23.929 ms，另有七项因认知子进程引用旧路径失败。子进程已改用自身文件名。80609d0 研究对照退出 1，旧版采集脚本路径遗漏使基准截图未生成。31abc7d 统一两套视觉对照的路径映射，并用历史 Git 对象验证。没有重写首轮结果。

工作流完成 YAML 解析、步骤引用和脚本路径核对。本节记录时尚未触发远端 CI，未运行付费评测，未进行人工视觉验收。

## 性能目标复核 · 2026-12-17

Windows、Node 22.23.5、npm 10.9.9、Docker Engine 29.9.2。06d44dd 对应改动执行 `node tests/performance/watchdog.ts`，30 对增量 p95 23.310 ms，额外请求 0。执行上文独立性能对照，暖沙箱 46.176、57.066、49.659、48.256、47.763 秒，全部回收，空闲与负载首 Token p95 分别为 213 和 216 ms。两条命令均退出 0。

b371954 使用功能命名再次运行上述 Docker 性能对照，退出 0。五轮分别为 43.709、45.987、49.942、52.252、49.331 秒，零残留。`node tests/check.ts docker --run` 退出 0。两次本机对照与首轮 Watchdog 测量均早于 [ADR-0017](../docs/adr/0017-performance-targets.md) 最终的 60 对裁决。
