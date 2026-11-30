# S3-PR7 · 阶段三统一验收总清单

执行日期 2026-11-30（演示对照复核延伸至 2026-11-30）。本文为阶段三总验收的主清单，逐项对应任务书 3 第九节。
所有命令在仓库根 `D:\AegisPi\aegis-pi` 以锁定工具链实际执行，证据 JSON 归档于本目录 `evidence/`。

## 一、执行环境与工具链

| 项 | 值 |
| --- | --- |
| 实现起点 | `fbcc00fb67938ee87837f97b784263604b900b64`（S3-PR6，工作树起点与 origin/v2 一致） |
| 候选提交 | `6a7764142ceff67dc18b1e85d687e2e22524e5ba` + 前端选中态竞态与演示等待修复（本轮复跑 `runId: stage3_c11b7225`） |
| 性能对照基线 | `d1599008b153e0f9e271463c43413eea989256cf`（任务书指定，独立 worktree `D:\AegisPi\aegis-pi-perf-baseline`，npm ci 后原样运行） |
| Node / SQLite | `D:\AegisPi\tools\node-v22.23.5\node.exe` = v22.23.5，内置 SQLite 3.54.1；统一入口把该目录置于全部子进程 PATH 首位并设 `AEGISPI_NODE_EXE`，同时剥离全部继承的 `AEGISPI_*` 环境变量 |
| npm | 10.9.9（与锁定 Node 同目录） |
| Docker | 29.9.2 (build a82e528) |
| 签收镜像 | `aegispi-stage3-acquisition:local` = `sha256:5aace8fd6a10747408db9c946d6fde1da554affe62a2e90395b59260e63652fa`；`aegispi-stage3-execution:local` = `sha256:76a301f4fc9e2ad6c416ab3879150a7da3ee75bdf50d8e6d4308bf900f2bbe1d`；基础/导出器镜像 `node:22.23.5-bookworm-slim` 摘要 `sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee`（docker/acquisition/Dockerfile:8 与 docker/execution/Dockerfile:12 同钉） |
| Microsoft Edge | 157.0.4341.60（真实 Edge，`launchReliableHeadlessBrowser` 驱动） |
| 配置档 | 全部子项显式 stage 3（阶段三套件）或各自历史档位（week1/week2 隐式档 1、stage2 显式 `--stage 2`、ux-next 硬编码 1/2），统一入口不设置 `AEGISPI_STAGE` |
| 隔离 | 每子项独立临时数据目录；本机 Docker、假模型/假 SMTP/假 IMAP/假 GitHub MCP、合成凭据；真实连接器键仅存在于本机 `.env`，任何测试不读取其值（证据目录扫描见第五节） |

## 二、统一入口与全量回归

统一入口 `node tests/stage3/run-all.ts --evidence-dir docs/v2/stage3-audit/evidence`，退出码 **0**，总清单 `evidence/stage3-summary.json`（`status: PASS`）。任一核心项失败时该入口以非零退出并保留已采集证据（见第六节复跑记录）。

静态门（全部 PASS）：

| 项 | 结果 |
| --- | --- |
| 根锁 SHA-256 | `795485bdfbf93215f07ba67e2185bc513cca3f39879cebff6830b79d0cd8d291` = 任务书固定值 |
| 前端锁 SHA-256 | `3661add865032c97d52fd73626aa3ef7404df72883cd7a5d6eceecf34b8234e3` = 任务书固定值 |
| 后端 `tsc --noEmit` | 退出 0（锁定 Node） |
| 前端 `tsc -p web --noEmit` | 退出 0 |
| `npm --prefix web run build` | 退出 0 |
| 四层单向依赖 + Pi SDK 单点导入守卫 | violations = [] |
| 冻结路径 `d159900..HEAD` 与工作树 | diff 为空、`git status --porcelain` 为空（含两份 package(-lock).json、`src/governance/approvals.ts`、`src/governance/effects.ts`、tests/week1、tests/week2） |
| `git diff --check`（含 staged） | 无空白错误 |
| 新增 npm 依赖 | 0（Pi SDK 三依赖保持 exact 1.6.0） |

阶段三套件（8/8 PASS，证据 `evidence/stage3-*.json`，最新全链 `stage3_c11b7225`）：

| 套件 | 命令 | 退出码 | 耗时 |
| --- | --- | --- | --- |
| SDK 探针 | `node tests/stage3/run-sdk-s3-probes.ts` | 0 | 3.5 s |
| 阶段三底座 | `node tests/stage3/run-stage3-foundation.ts` | 0 | 14.0 s |
| 沙箱流水线（Docker） | `node tests/stage3/run-sandbox-pipeline.ts` | 0 | 322.4 s |
| 后台 Worker（Docker+IMAP） | `node tests/stage3/run-bg-worker.ts` | 0 | 129.3 s |
| 影子回放（假 Docker 引擎） | `node tests/stage3/run-shadow-replay.ts` | 0 | 12.9 s |
| 技能候选（Edge 390px） | `node tests/stage3/run-skill-candidates.ts` | 0 | 6.7 s |
| Watchdog | `node tests/stage3/run-watchdog.ts` | 0 | 18.3 s |
| Dreaming（Edge 390px） | `node tests/stage3/run-dreaming.ts` | 0 | 19.4 s |

历史回归（8/8 PASS，各自证据 JSON 同目录）：

| 套件 | 命令 | 退出码 | 耗时 |
| --- | --- | --- | --- |
| week1 | `node tests/week1/run-all.ts --data-dir <独立临时目录> --evidence-dir <本证据目录>` | 0 | 299.5 s |
| week2（Docker+Edge） | `node tests/week2/run-all.ts …` | 0 | 576.3 s |
| stage2（Edge） | `node tests/stage2/run-all.ts …` | 0 | 115.8 s |
| ux SDK 探针 | `node tests/ux-next/run-sdk-ux-probes.ts --data-dir … --evidence-dir …` | 0 | 5.8 s |
| ux 宿主套件 | `node tests/ux-next/run-ux-host-suite.ts …` | 0 | 34.2 s |
| ux 浏览器 E2E（Edge） | `node tests/ux-next/run-ux-browser-e2e.ts …` | 0 | 19.2 s |
| ux 崩溃 E2E | `node tests/ux-next/run-ux-crash-e2e.ts --evidence-dir …` | 0 | 15.0 s |
| ux 审计回归 | `node tests/ux-next/run-audit-regressions.ts` | 0 | 0.7 s（stdout: `UX audit governance regressions passed`） |

历史成绩分列：v1 零信任基线 `327/327` 与 selfuse `31/31` 为 v1 时期结果（tag `v1-zero-trust-baseline`，见迁移归档），与本轮 v2 实测互不混写；本轮 v2 各套件以真实退出码与计数见上表。

## 三、十分钟演示（真实 Edge + 真实 Docker）

`node tests/stage3/run-demo-10min.ts`（统一入口内联执行），退出 0，脚本内计 **86.8 s**（子进程总耗时 `92.7 s`，≤120 s 首轮目标，≤600 s 硬上限；同期 `D:` 机械盘仓库根 3/3 实测 `100.4–107.5 s`，`C:` 独立对照 `74.5 s`）。证据 `evidence/stage3-demo-10min-evidence.json`。

- 宿主以子进程 `tests/stage3/demo-host-launcher.ts` 启动（真实 `AegisHostRuntime` + `startWebServer` 正式 Web/API 入口，`stageThreeSandboxFixture` 注入位与全部已验收阶段三套件同款）。过程缝说明：正式 CLI 获取路径对合成源按设计 fail-closed（PR2 移除网关例外、ADR-0004），故演示宿主与各套件一致走进程内注入位；四视图、路由、SSE、双库与治理全部为正式产品代码。
- 视口：真实 Edge `1280×800`（A/B/C/E 段）与 `390×844`（D/F 段），均以 `window.innerWidth` 实测核验。
- 段落耗时（s 自脚本起）：A 前台流式/停止/纠偏/续跑 7.8→9.3；B 沙箱 Worker+工作区+邮件 9.3→81.1（Docker 双作业主导）；C 改稿批准+强杀重启 81.1→84.3；D 影子回放+晋升/回滚 84.3→84.9；E Watchdog 84.9→85.7；F 视图④ 85.7→86.8。
- 强杀注入点与屏障：假 SMTP `hold_after_receive` + `waitArrival(1)`（落盘接收计数已持久、250 OK 未回宿主）+ 治理库 effect 状态非 DELIVERED 前置核对后，对本用例宿主 PID 执行 `Stop-Process -Id <PID> -Force`（退出码 0），同端口同 dataDir 重启后 `runtimeEpoch` 与杀前一致。
- 独立持久计数（替身接收侧，前后代际）：假 SMTP totalReceived = 1（跨强杀不变）；假模型 totalPhysicalRequests = 32；假 IMAP EXAMINE 1、BODY.PEEK 2、非 PEEK 0、`\Seen` 不变；Docker fixture GET = 1；沙箱标签资源 container/network/volume = 0/0/0。
- UI 结果：`结果待核对` 出现于视图①会话内与视图③历史页签；影子回放 `成功 3 次，失败 0 次` 后单事务晋升 `已晋升 · 当前 v2`、回滚 `已回滚 · 当前 v1`（技能启动已注册 v1，首轮晋升即 v2；PR4 套件内的 v3 源自其前置 API 晋升一轮）；Watchdog 单次 `WATCHDOG_STEER` 纠偏后终止，`watchdog_terminated` 审计 = 1，额外物理模型调用 = 0；视图④新建记忆、接受/忽略、来源撤销后 `INVALIDATED`+`来源已失效` 标签即时刷新。

## 四、五类红线矩阵

| 红线 | 本轮取证（命令退出码全 0，计数取自替身持久接收侧与治理库） |
| --- | --- |
| 凭据与能力 | 各套件独立合成标记（模型/SMTP/IMAP/GitHub MCP/控制台/Docker 各自不同 token）；S6 全库/WAL/日志扫描 `totalForbiddenHits=0`；底座口令轮换后旧 Cookie `401`、存量 SSE 断开、`console_token_rotated_sessions_revoked` 审计落盘；Dreaming 13 类扫描对 L0/L1/L2 夹具全拦截且替身凭据标记拦截通过；候选泄漏标记送模 `markerHits=0`、`scriptsGenerated=0`；本证据目录敏感模式扫描 0 命中（详见第五节） |
| 单次授权与外发 | 两次 CAS：候选并发晋升竞态恰 `[200,409]`、旧修订回放 409、演示陈旧 `expectedHeadRev` 409；并发双击（stage2 决策卡双 200/409 竞态，ux 套件）；Worker 三断点 `Stop-Process -Force` 后 `reportCount=1`、`arrivals=1` 幂等回流；跨主体取消 403、重复取消幂等；演示强杀恢复后批准/领取/假 SMTP 独立接收计数各为 1，视图①/③显示 `结果待核对`；bgWorker 预算受限与 `PENDING_RECONCILE` 时回执 `reported:false` 只投影治理回执 |
| 预算与计费 | 底座 prod/shadow/summary 三池隔离 + 跨日账户竞态恰一者预留；历史记忆过期/隔离/墓碑/撤权四态复核后物理发送增量 `physicalRequests=0`、快照与 SSE 不投影；Worker 与压缩计父任务额度、迟到回执按原日结算；Dreaming 10 域领取全部 `SETTLED` 于 `summary` 池 `actual_mu=0`、`summaryModelRequests=0`、生产账户增量 0；Watchdog `extraModelRequests=0` |
| 执行与连接器 | 沙箱流水线：正式入口拒绝测试网关与私网目的、`execution` `--network none` 断言、伪造 `result.json` 被 Oracle 拒、超限/死钟硬杀、两处 `Stop-Process -Force` 后 `reconcile().cleaned=1`、负例模板全部 `CLEANED`、归档校验 6/6、孤儿回收与冲突 `PENDING_RECONCILE` 持久化、标签资源清零；bgWorker 受管导入 `install_count=1` 并 V03 冲突保护（week2 V03 同步 PASS）；影子套件内 C4 假 Docker 引擎写请求增量 0、GitHub MCP 调用增量 0（Pin 漂移/撤权断言由各套件覆盖） |
| 可恢复体验与影子隔离 | 权威快照替换旧 partial（ux 流断线重连/代际轮换 resync 全 PASS）；跨主体与撤权内容不投影（routines 撤权脱敏、影子禁压缩、候选披露撤权后正文/轨迹/回放全部隐藏）；影子三断点强杀后运行进入 `QUARANTINED`、九表生产增量 + 父会话 + SMTP/GitHub/Docker/工作区/预算 全部 0；Worker 回流、停止/纠偏/续跑、审批唤醒、例程触发各有确定回执（routineRecovery=true）；配对备份生成与篡改拒载（`tamperedPairRejected=true`）；历史全回归 8/8 |

## 五、证据脱敏审查

- 证据目录 30 个 JSON 全文扫描：`TELEGRAM_BOT_TOKEN`、`DEEPSEEK_API_KEY`、`MAIL_APP_PASSWORD`、`MAIL_IMAP_HOST`、私钥头、`imap.gmail`、`xoxb-` 均 0 命中；`sk-` 模式的 5 处命中经核对全部为 `acct:task:…-task-…` 与 `sandbox-task-snapshots` 的子串误报。
- 证据仅含合成凭据（`SYNTHETIC_*`）、合成收件人与本机路径；无真实 Cookie、`.env` 值、真实样本或含敏感信息的截图。
- v1 历史人工样本与 Bad Case 不在本仓库（v1 迁移归档另存）。

## 六、复跑记录（按规保留）

1. 首轮统一验收（2026-11-29）：静态门 8/8、阶段三套件 8/8、历史回归 8/8 全 PASS，唯 `demo10min` 在链内 31 s 夭折（非零退出如规生效，其余证据全部保留）。
2. 首轮临时止血与二轮复跑：原以为是 D: 盘运行条件差异，改传 `mkdtemp(os.tmpdir())` 后第二轮统一验收整体 PASS（演示 84.9 s；`os.tmpdir()` 下连续 20 次通过）。
3. 深度根因实验（2026-11-30）：硬件核查与三路径延迟基准证实 `C:` 为 NVMe SSD（`aegis-gov.sqlite` `PRAGMA synchronous=FULL` 单事务 p50 `0.56 ms`，`POST /api/conversations` p50 `8.79 ms` / max `18.95 ms`），`D:` 为 7200 RPM SATA 机械硬盘（单事务 p50 `41.9 ms`，慢 75×；仓库外 `POST /api/conversations` p50 `132.9 ms`、3/10 超 `150 ms`；仓库内 `.tmp-*` p50 `155.3 ms` / max `377.0 ms`、6/10 超 `150 ms`）。超线延迟击穿了演示脚本 `clickNewConversation` 原有的 `150 ms` 固定等待，并与前端 `web/src/App.tsx` `refreshGlobalData` 缺乏请求/选会话序号保护的选中态回滚竞态叠加；随后 15 s 超时进 `finally` 在 Windows 上以 `SIGTERM` 硬杀宿主并先删 `fixtureServer`，衍生孤儿 `worker` `0/1`、`tmpfs` 卷随 `holder`（`sleep 300`）5 分钟后自然清空与 `/28` 子网残留。**并非 Docker Desktop 跨盘符挂载缺陷。**
4. 根治修复与三轮复跑验证（`runId: stage3_c11b7225`）：在 `web/src/App.tsx` 增加 `refreshSeqRef` / `selectionSeqRef` 与新建会话防重入/乐观合入；在 `tests/stage3/run-demo-10min.ts` 改为事件等待新会话切换、补齐 `finally` 前四容器与 `tmpfs` `report.json` 取证及按 `installationId` 兜底清理残留 Docker 资源。修复后 `D:` 机械盘仓库根演示从 0/3 转为 **3/3 PASS**（`102.3 s` / `100.4 s` / `107.5 s`，零残留），`C:` 对照 `74.5 s` PASS；随后完整重跑统一入口 `run-all.ts` 全链 PASS（上表即本次实测，演示脚本内 `86.8 s` / 子进程 `92.7 s`）。
5. 性能对照基线子进程首跑因脚本顶层导入阶段三专属模块而无法在 d159900 检出中加载（1 次失败，退出码 1 保留于本轮记录）；改为类型导入擦除 + 惰性动态导入后同代码在两检出均可执行，复测通过。

## 七、性能对照（同机、同镜像、同假模型、同缓存状态）

`node tests/stage3/run-perf-compare.ts --baseline-dir D:\AegisPi\aegis-pi-perf-baseline`，证据 `evidence/stage3-perf-comparison.json`。基线 worktree 内运行同脚本 `--bench-only` 模式（脚本复制为 worktree 未跟踪文件，不触碰任何冻结路径）。

| 场景 | 判定 | 实测 |
| --- | --- | --- |
| 前端流式与后台并发 | **通过** | 阶段二浏览器核心指标 `firstTokenUiMetric`：候选 58 ms ≤ 基线 92 ms × 2（比值 0.63）；后台负载下前台首 token p95 188 ms ≤ 空闲 p95 192 ms × 2 + 50 ms（30 样本/组，负载为真实 Docker 沙箱作业执行中，峰值工作集 186,344 KB） |
| SQLite、迁移与影子 | **通过** | 治理库暖打开增量：候选 warm p95 5 ms − 基线 5 ms = **0 ms** ≤ 15 ms（冷开含迁移：候选 p50 63 ms / 基线 58 ms，30+5 样本）；50 条历史裸 `fork()` p95 候选 3 ms、基线 3 ms ≤ 50 ms；影子宿主编排 p95 18.5 ms（5 样本，本轮 `run-shadow-replay` 实测）≤ 150 ms（阶段三新增能力，基线无对应，不直接对照） |
| 沙箱与后台 | **未达 15 s 目标，保留数据交负责人裁量** | 最小两阶段作业暖启动 5 次重复全部 `COMPLETED`+`CLEANED`：45.0 / 52.0 / 51.4 / 49.2 / 49.2 s（p50 49.2 s、p95 52.0 s）。可复现条件：Windows Docker Desktop，每作业含获取（内部网+代理+工作容器+导出）与执行（无网容器+卷+Oracle 流式哈希）共约 5 容器/3 网络/1 卷的全生命周期。原因：单容器生命周期在本机 Docker Desktop 上以秒计，5 容器级联叠加后远超目标；该时长含全部资源清理（回执返回前 `cleanup_state=CLEANED`）。重型场景同尺度印证：沙箱套件 happy-path 54.6 s、bgWorker 沙箱作业 72.3 s。**零残留容器/卷为硬红线，已通过**（标签过滤 0/0/0；性能脚本在取消落账前采样到的瞬时 2 容器/1 卷为清理在途读数，终态扫描为 0） |
| Watchdog 与 Dreaming | **通过** | Watchdog 正常轮次配对附加延迟 p95 15.5 ms ≤ 20 ms（30 配对样本，基线/启用 p50 50.2/54.8 ms）、额外模型调用 0；500 条笔记确定性 Dreaming 冷 124.4 ms、热 30 样本 p50 195.4 / p95 230.9 / 最大 266.7 ms ≤ 500 ms（阶段三新增能力，另报套件实测） |
| 十分钟演示 | **通过** | `86.8 s`（`C:` 链内刷新，独立 `74.5 s`；`D:` 机械盘仓库根 3/3 为 `100.4–107.5 s`；均低于 120 s 目标与 600 s 硬上限） |

## 八、演示宿主过程缝说明与环境备注

- 演示强杀段按任务书使用 `Stop-Process -Id <PID> -Force`（真实 Windows 硬杀，退出码 0），区别于套件内个别 SIGKILL 用例；正常关闭、进程强杀与配对快照校验在底座与影子套件分别取证，物理断电不在本轮范围（结论只覆盖实测项）。
- 仓库根（D: 机械盘）演示不稳的根因查明与修复见第六节：产品侧仅对 `web/src/App.tsx` 的 `refreshGlobalData` 乱序覆盖与选中态回滚做了最小序号保护，后端源码、公共 API、数据库结构与全部冻结路径保持零改动，整链 `run-all.ts` 已重新全绿通过。

## 九、第十节待授权事项（本轮均未启动）

真实 DeepSeek、真实 Gmail 只读与测试发信、真实 GitHub MCP、可选实体手机 HTTPS 四项保持默认关闭，等待七个 PR 验收后的逐项显式独立授权（任务书第十节）。本轮全部实测仅用本机替身、合成凭据与本机 Docker。

## 十、结论与负责人签收

- 统一验收链整体 PASS（退出码 0）：静态门 8/8、阶段三套件 8/8、十分钟演示、历史回归 8/8。
- 五类红线全部按替身独立持久计数与治理库行状态取证通过；退出码 0 之外另以独立计数与 UI 实际断言佐证。
- **2026-11-30 负责人签收裁决**：
  1. 采纳路线 A，按 [ADR-0004](../../adr/0004-stage3-workspace-and-boundaries.md) 明确 Windows `reader.ts` 的同用户信任边界并关闭 Wave 1。
  2. 正式接受最小两阶段 Docker 沙箱暖启动 `45.0–52.0 s`（p50 `49.2 s`，零残留容器/网络/卷硬红线通过）的性能结果。
  3. 阶段三本地替身与本机 Docker 总验收全部通过；任务书第十节四项真实服务联调暂缓，留待后续独立授权后执行。
