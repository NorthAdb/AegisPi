# M7.5 批 5 实施记录与 V30 复核

本页补充[任务书](V5-IMPLEMENTATION.md#m75)的[验收记录](V5-IMPLEMENTATION.md#record)。口径见[覆盖要求](V5-IMPLEMENTATION.md#coverage)和[签收条件](V5-IMPLEMENTATION.md#v30)。不包含 M8 候选、正式目录、真实供应商或远程 CI。

## 批 5a　装配、工具与许可

起点 `866699f`，业务树 `48840b8`。Windows 隔离合成验证使用 Node 22.23.5、SQLite 3.54.1、npm 10.9.9、六包 1.12.0。本机证据批 5 的 r01 以运行名保存命令、基线提交与树、工作差异、环境、退出码和日志。早期 diff 摘要只含跟踪文件，新文件按分项提交和归档树核对。下列脚本从根目录用 node 启动，成功均为退出 0。

- COD-004、GEM-009。三处宿主构造合为一处。自检和配对失败共用受限报告，仅 READY 取得有效配置、附件与自定义 MCP。失败时不进入恢复、信号和调度。Dreaming 与交接摘要共用 invokeOfflineSummary，前者按记忆任务组织，后者按会话和请求键登记预算所有者。各自的取消、结算与清理仍归原调用方。安装 `tests/governance/installation.ts`（inst1）拒绝七种清单变体、三处中断和换库。项目 `tests/runtime/project-disclosure.ts`（t31）覆盖调用前后撤权、工具继续、用量与纠正后重启。
- COD-006、GEM-016。搜索扩展与名称从同一实例取得。计算入口消费 pi-codemode/discovery 的四个全局名，合同变化即拒绝。压缩借用 chord 的 withAbortSignal。sdk1 跑 `tests/runtime/sdk-compat.ts`，核 S1–S5 全文和环境、父子取消、底层迟到完成、在线 onRunEnd 与 withdrawn。等待取消不能证明操作已撤回，崩后仍须查账。图片结果在进入轨迹前核验。错误图片和超限结果不得落库，命令诊断只解析单路完整 stdout 的 TAP，保留 diagnosticFile。M2 的分块、跨流、截断、错文件反例接替合成 records。
- COD-007、COD-018、COD-031、GEM-007。受管名字与默认范围共用显式集合。report2 跑 `evals/v5-m5/report.ts`，通配范围下陌生 managed 名被拒，仅有读权时搜索、新建均拒。T1 两版各八次工具，复读总分 14505 和 13004。Watchdog 把 project_test 当进展观察，执行仍需本机委托。工作流沿用会话权，MCP 校验安装与参数、异步后重查 Pin，嵌套还受父工具和只读集合限制。aegis-policy 的四个检查分属不同调用者和生效时点，未整段移除。
- before1、after1 通过 `node --import <批5>/count.mjs evals/v5-m6/host.ts` 对照。按调用栈只统计工具投影经 tool-access 的 SQLite prepare。九类合计 1079 → 442，sessions 与 worker_execution_roots 各 52 → 13，directory_bindings 52 → 26。T2 两边均从 99/100 到 1/1，注销、重启、一次与持续委托结果一致。仅复用同步投影内事实，读写分开，跨等待不复用。
- 撤权 batch2、batch3（rev2、rev3）改用项目控制台真实选择和过期版本拒绝，移除 seam，保留 C1–C6、重试中断、轮次冲突和 A12/A13。项目事件 project1 经 `tests/inbox/project-events.ts` 验九条积压、重启和零发模，不延长或缩短许可。认知 fork 仅评测使用，迁到 evals，移动不计删除。bench1 跑 `evals/cognition/quality.ts --mode dry-run`，30 样本、90 次结清、六组配对，父与业务状态不变，错误答案仍被独立识别。

## 批 5b　隔离作业、生产入口与 HTTP

在 432e606 上收口。Windows 的分项测试分轮执行，早期验证从 866699f 工作区开始，编号可按 r01 追溯。

- 五个同步镜像验证、执行、导出、容器与卷清理函数退出，18 处测试调用迁到异步。剩余同步命令只做环境探测。异步 CLI 分流限 16 MiB，整流解码，超限、超时或管道异常等待关闭并拒绝半截结果。卷删除失败不再枚举并强删别人的容器。导入七处拒绝共用审计和回执，保留各逻辑键、原因、写者证据、导出器、写入前后二次核权与实时文件摘要。
- `node tests/check.ts docker --run` 的 life2 在溢出时遇到自动删除容器的竞态，改用两只显式标记并跟踪的测试容器。life3 两项通过，含控制组隔离、跨块 UTF-8、上限与多一字节、超时退出和重复清理。未按全机名称或空闲状态回收。
- `node tests/suites/workspace.ts` 的 docker1 暴露旧 MCP 升级预期和 Worker 时序。connector-redaction 改验本版重开、外键和服务端及工具 Pin。worker1 证明异步前台抢走了共用脚本，按模型区分。worker2 已有预算拒绝，不能证明删除执行根后的行为。worker3 在新 Worker 的实际调用期间移走根，验没有安装或重入。保留原拒绝。docker3 因 Pin 中间件误放在列表回调内，Web 注册失败。移到路由注册层后复跑。
- 生产进程不再解析故障选项，普通 CLI 明确拒绝。只有 tests/support/instrumented-host.ts 给同一 main 注入屏障、暂停和内存观察。permissions1 验 24 项，包括 SMTP 实收和 UNKNOWN，inst1 验错误参数。删除测试专用帧注入，queue1 经真实订阅积压得到 resync。生产 SSE 醒来与每次等待后复核会话和来源，失权先清队列。MCP 共用主体检查，批准另验摘要和当前定义。
- scope1 证实合法非默认作用域返回 403。使用实际路由槽、主体、作用域和规范化端点，读取请求体后重取确认目标，切换中不落授权。scope2 的独立 Hono 和 SQLite 用例验证仅目标作用域生效、读取中换模型和旧确认均拒绝，恢复后可撤回。console2 的真实浏览器验证审批前后 GitHub 实收增量 0/1、撤权和首 Token 数字。settings1 核 13 类注入。trace1 的真实 CLI 复核在线库和 WAL 字节不变，停机后全文件不变，工具耗时与低命中费用 50% 可读。
- 中间工作树 storage1、bg1 因同一 Pin 作用域错误中止，ops1 遇到构建身份变化，session1 清理时 EBUSY 掩盖首因，不追认。稳定源码后 `node tests/governance/storage-and-budget.ts`、`node tests/runtime/operations.ts`、`node tests/runtime/background-worker.ts`（storage2、ops2、bg2）退出 0。错版、篡改备份、旧 Cookie 与 SSE、预算池及跨日争用、错进程与错端口、备份拒覆盖均按预期。两处报告中断各只送达一次，真实隔离两阶段、运行中取消，容器、网络、卷各零残留。
- docker4 全组复验退出 0。queueAndBudget、connectorRedaction、workspaceImport、credentialLeaks、workspaceRecovery 五项通过，禁止命中 0，Docker 清理通过。均为隔离替身。若出现错授权、泄露、误装或残留，停对应入口和新任务，保留卷与审计，按提交逆序撤回相关组。

## 批 5c　测试选择、负载与失败传播

- `node tests/check.ts v5-ci --run` 从 M7 的 14 条到 26 条。双端各 18 条评测（M6 短版与 --long 各一次），另有 pinned-cancellation、stream-recovery、mcp、code-mode、tool-image-validation、late-usage、routines-worker、operator-workspace。S1–S5 由 sdk-compat 间接执行，本地 v5-m1 去掉同次重复。v41、compatibility-ci 和增量按实际参数判重。保持撤权三组不同断点。Linux 治理加 storage-and-budget，Linux 镜像任务加 background-worker，Windows 在 v41 后单跑 operations。三者 Windows 实跑见批 5b。
- Windows v5a 25/26，末项旧夹具漏带 resolve-node.ps1 和初始化步骤，修复后 opwork2 在双 PowerShell 验令牌复用与轮换、窄屏 390×844，模型替身四次。type1、type2 的未用符号、类型和导入问题及 type5 的首行解释器位置问题已修，type6、type7 退出 0。web1 用 `npm run build --prefix web` 通过，主 JS 514.34 kB，gzip 168.87 kB，保留分包提示。构建产物大小不代表冷启动实传。
- `node tests/check-infrastructure.ts`（infra3）从目录独立找评测，三份辅助模块分别由 M2 check、M6 host 与 M7 恢复/继续消费。缺项、错误参数、重复、无效入口都必须检出。真实选择器分别收到模块不存在和退出 7，首项失败、25 项未跑均可见。删除历史检出列和旧浏览器动态分流，保留当前提交、字体、契约摘要与 PR 头到被测提交的关系。quality1 的 quality-audit 仅观察 URL、目录覆盖与冲突引文，不以退出 0 计通过。
- 旧 SDK 对照退出，保留 `node tests/performance/pi-host.ts`（pih1）33 次请求和阶段耗时。session2 的 session-audit 核同会话 15、30、45、60 轮请求与回答分别相等。load1 因共用启动器先写空挂载目录而拒绝初始化，挂载改到夹具外层，演示先初始化完整配对再注入合成业务。load2 跑 `node tests/performance/compare.ts --evidence-dir <新目录>`，fork p95 2 ms，空闲及带载各 30 次首 Token 的 p95 为 201/248 ms，取消到清理 3928 ms。五次双阶段均完成且清理，最长 53478 ms，按归属核资源零残留。
- Windows watch1 用 `node tests/performance/watchdog.ts`，60 对配对增量 p50 1.64 ms、p95 17.58 ms。正常循环、引导前后中断各 1 次引导、0 次额外模型请求。保留候选脚本 blob、独立测量段摘要、物理请求数和 250/1000 ms 门限。退旧谱系查找，不更换计时器或声称已定位单一性能根因。


### 环境与补验

基于 `05cc080`（src 为 `ad29434`，web/src 为 `5cc48e6`）。批 5c 修改测试、工作流与说明。对照下列隔离归档的业务代码与最终提交，工具版本同批 5a。

- WSL Ubuntu 24.04，`linux5b.sh` 的 `19add99` 检出用独立 HOME、离线 npm 缓存和 Chrome for Testing Headless Shell 159.0.8154.112。根和 Web 安装、类型、基础门禁和 Web 构建均为 0。l5v5 从 09:52:45 到 10:10:30 跑满 26/26。l5sdk、l5inst、l5rev2/3、l5events、l5scope、l5t3、l5session、l5trace 分别复验 SDK、安装、撤权、项目事件、披露、T3、长会话和只读轨迹，均退出 0。本组总退出 2，下面两次失败各为 1。
- l5infra 以 LF 切步骤，CRLF 导致一次出现被误判为缺少。读取时规范化行尾，独立 LF 归档 `53ba7ff` 的 idleLF 及在另一份副本给工作流和计时脚本写入 CRLF 的 crlf01 都通过。idleLF 另验仅装根依赖、6000 块流式结果、基础门禁和计时脚本指纹。
- l5watch 的 p50/p95 增量为 −73.14/1122.89 ms。复算第 30、57 项，5 对超过 1000 ms。单独运行 `idle-lf.sh`（idleLF）退出 0，60 对增量 25.12/525.78 ms，关闭时完整会话 p50/p95 为 2557.61/3100.71 ms，开启时为 2555.30/3141.85 ms，无额外请求。观察到日志提交等待与 I/O 压力，尚不能确定首败原因。沿用 ADR-0031，不取两轮平均，保留波动风险。
- Windows v5b 在 compact-recovery 期间按用户要求暂停，前 14 项成功，未取得总退出码。v5c 从头执行（10:43:38–10:50:48），26/26，未跑 0。limits1 单跑 `node tests/runtime/code-mode.ts --limits`，内存超额拒绝，30 秒超时生效，未 Pin 或漂移目标实收均为零。perms2、inst2、sdk2、type8、infra5 重跑权限、安装、SDK、`tsc --noEmit` 和清单，均为 0。
- Windows Edge 159.0.4402.78，`node tests/browser/fonts.ts` 和 `touch.ts` 的默认、--guards、--reduced、--motion 均通过。demo1 的 `node tests/browser/workflow-demo.ts --evidence-dir <新目录>` 完成，末一阶段时间戳 95462 ms。分别给 `evals/v5-m7/continuation.ts`、`evals/v5-m6/host.ts`、`evals/v5-m7/host-recovery.ts` 加 --browser。continue1 复核迟到 A 返回 409、B 去重、断线重连。hostBrowser1 复核 0/3960/7951/11949/15957 ms 续期、关页零派发、启动后停止仅派发一次、主动丢失接纳响应后保留草稿。recoverBrowser1 在放行前、等待、启动后、交付四点各重开两次，未知效果不自动继续。三项退出 0。

### 反向补证

- V04。先前两组 503 重试只看恢复拒绝及零新增请求，C5 只计可见数，轮次冲突只计请求。给 `node tests/runtime/in-flight-revocation-batch3.ts` 增加父进程只读查询。子进程退出后比较中断前后持久事实。Windows rev4、WSL lrev5 均为 0。C5 和轮次冲突各仅原草稿一份，序号、身份、正文相同。两组重试草稿及恢复新增请求均为零，原请求、费用上界不变且仍为 HELD。C1 重开不重复，C2–4、C6 不写，C6 明确拒绝。lrev4 首次退出 1，隔离副本用符号链接复用依赖，真实路径校验在故障点前已拒绝。新目录离线 npm ci 后用相同测试字节复验，没有放宽代次判定。
- 原回归仍以历史性能提交取审批与效果冻结基线，且完整回归的 Git 调用仅看 stdout，命令失败可能被误读为空差异。将 `git ls-tree d159900` 的两个原对象与 100644 模式逐一核同 HEAD，固定路径、模式及对象，另查暂存与工作区，Git 异常直接失败。冻结文件无修改。四处检出退出全历史，研究和关注保留全历史核 PR 头。WSL shallow6 使用隔离 depth=1 副本，清单和 CLI 通过，只在测试副本追加注释后未暂存、暂存、提交三个状态的基础门禁均退出 1，均仅 frozenPaths 为 false。Windows type9、quick9、found9 类型、`node tests/check.ts quick --run` 3/3 和 `node tests/suites/regression.ts --check-foundation` 均为 0。
- 任一独有故障未检出、失效入口误计成功、阈值或计时合同漂移，恢复对应断言和调用，重新核对两个平台的选择与负例，再恢复签收。此批不修改锁、运行时代码或冻结对象。
