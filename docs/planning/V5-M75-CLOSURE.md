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

<a id="v30"></a>

## 批 6　从承诺查实现

以[批 1 基线](V5-IMPLEMENTATION.md#m751-evidence)、[批 2 接纳与恢复](V5-IMPLEMENTATION.md#m752d)、[批 3 分项](V5-IMPLEMENTATION.md#m753a)、[批 4 安装矩阵](V5-IMPLEMENTATION.md#m754)和以上批 5 记录为证据链。下表中的较早提交用于定位变更和相邻反例，最终源码、选择和本轮实跑另列。各行关联[原始处置条件](V5-IMPLEMENTATION.md#audit-map)。

| 维护点与审计编号 | 调用方、选择和复核依据 |
|---|---|
| AC-01　COD-004、GEM-009 | index → harness 仅一处装配。受限启动不恢复调度。自检、错配和正常重开分别看安装、审批审计和 SDK 暂停调度。摘要用途和所有者不同，见批 5a。 |
| AC-02　COD-006、COD-007、COD-018、COD-031、GEM-007 | 搜索沿用扩展实例，投影、嵌套、执行共用 toolAccess。名称不派生权限。通配、局部授权、后台、撤权和 T2 均有反例，Pi 新名字不自动进入。 |
| AC-03　RET-03　GEM-014、GEM-015、GEM-024 | 47af6cb、ADR-0034。退出 strict/standard 与旧单模型承诺。已核验模型仍供图片、出口和费用上界使用。catalog、missing-price、wire、late-usage、compact 与 Watchdog 分测。小窗夹具不外推生产。HTTP 400 尚无通用无误判的恢复映射，若阻断任务再按 0020 裁决。 |
| AC-04　COD-002、COD-021、GEM-026 | 12da47f 和 e4a93a4。先查原提交，再接纳一次委托，忙时仅本机拒绝，受管保留队列。原依据跨撤权重授、等待、重放及迟到结算。access → approvals → policy 所在运行环仍为七文件十边，冻结审批边界，提取判断须另裁决。 |
| AC-05　COD-003、COD-019、COD-023、GEM-003 | Docker 任务、导出、清理统一异步，环境探测保留同步。导入共享拒绝审计，回读、冲突、零安装和故障时点见工作区套件。 |
| AC-06　COD-005、COD-015、COD-024、COD-025、COD-026 | 76d08e3、12da47f。受管另存与本机原位读改不可互换。限根目录单个测试文件，token.test.cjs 仍被拦截。准备失败、终态丢失及清理分别判，不以猜测补发。M2 和 T2 核实际文件、命令回执。 |
| AC-07　GEM-006、GEM-016 | QuickJS、Pi 发现接口与 chord 接替重复协议。保留真实 TAP、纯计算无文件、工具图和附件目标校验。上游在线通知不接管掉电恢复。 |
| AC-08　RET-05　GEM-005 | e2355dd、a84616d、110e756。GitHub 个人前缀不再免审。拒绝越界目标，允许目标先审再发。邮件 strictPlainTextEmail、二次 CAS、UNKNOWN 不重发和原批准目标仍在。permissions 与控制台分验实际收件。 |
| AC-09　GEM-025 | MCP 共用协议部分与宿主 Pin、二进制漂移、参数限制、传输关闭分别验。内建 GitHub 写和自定义桥的目标约束与凭据来源不同，大规模合桥和扫描器改动受 0012 限制。web-settings、mcp、connector-redaction 覆盖相邻拒绝。 |
| AC-10　RET-06　COD-009、COD-030、GEM-028 | 6627f27。17 步迁移和尾补列改为直接 schema 5000，批 4 实库表 116 → 103、索引 179 → 164，保留 31 触发器、1 视图。按约束、外键、索引及读写者核验，审计状态和 Wiki 搜索保留。独立目录与同构建双库，离线还原不可直接开放服务。 |
| AC-11　RET-04　COD-008、COD-022、GEM-008、GEM-023 | 027b6b6、74c8efb。技能只读正文，退出脚本、候选、生产影子和模型分类器。Dreaming 留有实际记忆读者的产物，离线对照保留错误答案和费用隔离。 |
| AC-12　GEM-027 | 项目选择走真实关联和修订，纠正后新会话不改历史。九条积压按每轮四条继续处理，保留提醒与持久授权的区别。Wiki 冲突和 Vault 披露不由项目许可代替。 |
| AC-13　RET-02　COD-016、GEM-022 | a428798。数字阶段、同步 Worker 和阶段参数分流退出。默认受限，三种工作方式按授权与安装判定。例程、研究、关注仍生成不同业务产物，background 和 routines-worker 按网络实收与零本机派发判。 |
| AC-14　COD-013、COD-032、COD-035、COD-036、GEM-011、GEM-012 | bc3b232、12da47f。核初始化异常、空闲观察器、原键查询与授权失效。移除旧路由和测试帧注入，统一 Pin 主体与设置目标，真实订阅溢出、撤权清空及过期确认拒绝。 |
| AC-15　RET-01　COD-033、COD-034、COD-029、GEM-013、GEM-021 | e4a93a4、6ec0f45、13e1408、51b2580。四视图承接认证、审批、回执与恢复，旧页和 CSP 特例退出。失败键绑定任务，强杀后先核实再继续。保留租约心跳及断线补读，视图延迟加载，删除无人调用的 mu。 |
| AC-16　COD-014、GEM-017、GEM-018 | 67f146a。显式 Node 优先，status 不建目录，错实例不打开。CLI trace 用只读适配，在线数据库与 WAL、关闭后文件分别校验。不得为读旧轨迹运行迁移。 |
| AC-17　COD-011、COD-012、COD-017、COD-027、COD-028、GEM-001、GEM-002、GEM-010、GEM-020 | 32f2aa3、643c66e 和批 5。关注聚合失败传播、SDK 间接运行、短长 T2、独立清单与实跑分列。归档升级和旧速度对照，保留当前错误样本、负载、会话、取消、故障与浏览器。 |
| AC-18　COD-001、COD-010、COD-020、GEM-004、GEM-019 | 根锁随安装代次更新后保持不动，移除 vitest 和 daemon 孤项，六包精确锁定。两套锁按包位置和实际安装核，文档索引指向当前支持范围。总量、残留与回退见下文。 |

### 从行为复核 V01 至 V30

| 要求 | 复核入口与判定 |
|---|---|
| V01、V02、V03、V04 | 当前工具链、锁、SDK 合同、open、catalog、missing-price、wire、stream-recovery、compact-recovery 以及 in-flight-revocation-batch3 的同构建九组。打开前拒绝和提交后中断分别看物理请求、检查点和费用。历史升级题按 0033 归档。 |
| V05、V06、V07 | admission、check、repair 和 host。核启动、取消、父先退、工作进程失联、输出和清理。丢回执不自动重启命令。 |
| V08、V09、V10、V25 | installation、storage-and-budget、choices、permissions、在途撤权三组。当前版本内的永久选择、旧链失效、重授、账目和迟到回报独立判定。复查未引入第二条授权链。 |
| V11、V12、V26 | project-disclosure、project-events、report、host 与 mcp。T3 原记录不改，授权后纠正再开新会话，失去来源或版本变化拒绝复用。项目提醒不能隐式取代当前许可。 |
| V13、V14、V15、V16、V27 | files、report、code-mode、tool-image-validation、credential-leaks。T1 两套精确结果与来源匹配，纯计算、受管文件和隔离导入仍为不同边界。 |
| V17、V18、V19、V20、V28 | M6 文件、修复、短长主机及 M7 host-recovery。T2 先见原断言失败再核目标字节与测试通过。单次委托不跨重开，未知效果不补发。 |
| V21、V22、V29 | 批 2 实际停止、继续、错实例与断线专项，批 3 四视图接替，批 5 控制台、工作区恢复、operations 和长流程。前台回执仍从宿主与 Durable 取证，未另建客户端状态机。 |
| V23、V24 | 本轮核共享安全路径的专项。V23 同候选全套和 V24 最终候选门禁归 M8，未执行。 |
| V30 | 本地交叉查证见本页。任一必要反例重现，重开责任批和对应 V25–V29 后再核 V30。 |

### 从最终树反查

2026-12-28，在干净提交 `ef1c7a5`（树 `191f5a0`）复核批 5a `432e606`、5b `05cc080`、5c `ef1c7a5`。本机 batch6/r01 与批 5 同环境，命令、退出码及工作区指纹在同名 JSON，输出在 log。以下相对脚本名指此证据目录，工作目录是仓库根。以 Git 归档中无 NUL 的文件计物理行，末行无换行也计一行。比较范围包括测试和说明，不按净减行数判定职责。

| Git 快照 | src | web/src | tests | evals | scripts | docker | .github |
|---|---:|---:|---:|---:|---:|---:|---:|
| 规划 ffd101c | 60262 | 17243 | 62026 | 8501 | 526 | 860 | 696 |
| M2 673130c | 60884 | 17253 | 62152 | 9624 | 526 | 860 | 696 |
| M3b 33946f6 | 61201 | 17253 | 62295 | 9960 | 526 | 860 | 696 |
| M7 79aeefe | 62481 | 17512 | 62870 | 11318 | 558 | 860 | 698 |
| 批 4 与关联清理 866699f | 58496 | 17212 | 59544 | 11056 | 590 | 860 | 566 |
| 批 5 ef1c7a5 | 57445 | 17211 | 59631 | 11064 | 590 | 860 | 565 |

- `python -X utf8 reverse.py ef1c7a5`、`baseline.py ef1c7a5` 各 0。对 M7 以上目录 Git 差异 253 文件，增加 6039、删除 14970，业务合计 79993 → 74656。批 5 单独净减业务 1052 行，测试增加 87 行。脚本较 M7 增加 32 行，承担同一 Node 定位和真实实例校验。逐路径反查消失的 31 个文件，含六个评测、十一份源码、十四份测试与支持。旧建库分片由直接定义接替，旧工具文件由当前业务注册接替，旧升级与实验报告按退役表归档。删除路径不等于删除同等数量的职责。
- 静态匹配业务显式导出 1410 → 1366，工具注册、扩展和装配等调用形态 146 → 133。反查实际注册和能力投影，宿主构造与搜索扩展创建各一处。退出的同步任务等五个名字在生产中均为零，同步 Docker 命令还有定义与两处探测。保留 TAP 文件名解析、邮件正文一致性、本机忙拒绝。数字启动参数和旧档字段仅作拒绝，代次识别旧标记仅作拒绝。资源标签 io.aegispi.stage3 和 Durable 的 aegis.stage3.worker 供归属及恢复读取，不能删掉识别后留下无人接管的任务。以后更换资源协议时须同验取消清理与重启。
- `app` 字面路由 134 → 130。删除 GET /api/memory/events、/api/operator/settings、/api/skill-candidates 和 POST /api/routines/preview、/api/skill-candidates/:action，新增 PATCH /api/operator-settings。动态路由另查实际装配、浏览器与拒绝用例。仅靠参数词频会把 CSS 变量当作命令，故以 host-options、index 和管理脚本实跑判旧参数退出。
- `node edges.mjs` 0。治理层含类型的引用环保持 10 文件 27 边，按 TypeScript AST 排除纯类型后保持 7 文件 10 边。审批、授权、项目披露和连续性仍各有独立调用者。冻结审批与效果文件、模型出口、代次、Watchdog 计时脚本及两锁与批 4 相同。根锁含根位置 176 → 107，Web 196 不变。Windows 逐位置检查根 106/106、Web 145/195 版本相符，其余 50 项均标可选。六个直接 Pi 包保持 1.12.0。
- `match.py` 首次退出 1，默认 Git 归档换行与原始字节不一致。核对 Git blob 与 WSL V04 实测文件 SHA-256 均为 `4d5e8f86f5af27c7e8f7a88413fb550154ea3c99174bfc761247761b0e3c5f8e`。`match-lf.py ef1c7a5` 显式 LF 退出 0。两份 WSL 归档与提交的业务和依赖相同，首份还差 load 分组，后份差工作流、两份说明、清单自检、撤权及回归脚本。后续撤权与浅检出单验，不能把分轮结果称为同次全量。

### 门禁与验收结论

1. `python -X utf8 select-expanded.py final01` 退出 0。初次脚本把 eval:cognition:ci 的三条串联命令合为一条，补展开 recovery 和 quality --mode dry-run 后，工作流、npm、check 的平台命令实例由初算 208 修正到 210。按运行器标签与完整参数无同键重复，保留参数、条件与 cwd，未把内部子进程相加。push 仅 main、v3、v4，PR 另触发，两者都未远程执行。静态作业 9 → 8，平台实例 13 → 12，显式安装 39 → 22，旧桥 12 → 0，安装路径合计 51 → 22，当前 Web 构建 10 → 10、历史 4 → 0。不同独立检出仍各自构建，未引入跨作业产物信任。以上不推算 CI 耗时。
2. 逐文件反查 `test-index.csv` 的选择和引用，唯一无匹配的是需人工授权的 probe-deepseek-image-live，未执行。完整回归 54 个脚本路径中，39 个在上述展开内，web-settings 经研究套件调用。其余 14 个保留完整回归责任，分别是 browser 下 code-console、workflow-demo，runtime 下 attachments、cache-memory、chat、dreaming、native-thinking、sdk-durability、sdk-replay、sdk-streaming、stream-audit、stream-host、todo-reminders、workspace。手动专项和不同参数不得抵扣 M8 全量。v5-ci 双平台各 26 条，按日志顺序与每一条参数核同 Windows v5c 和 WSL l5v5。前次 v5a 缺 operator-workspace 的成功记录，未混算。
3. `node aggregate.mjs trial01` 退出 0。使用合成日志和子进程替身驱动真实 follow、research 聚合，两个父进程各退出 1。schema 错误和混入失败报告虽子项退出 0 均为 FAIL，退出 7 的错误如实保留，合法对照 PASS，缺视觉证据不能通过。此项只判汇总，不计作两个业务全组。干净提交上 `node node_modules/typescript/bin/tsc --noEmit`、`node tests/check.ts quick --run`、`node tests/suites/regression.ts --check-foundation` 均 0，覆盖 CLI、隐私、清单、分层、锁和冻结文件。
4. `python -X utf8 verify-final.py` 按表格独立校验编号、复算首败分位、核两端故障记录、分项退出码与安装版本。`python -X utf8 links.py` 核现行文档文件和工作流、清单、完整回归的入口。两者均退出 0。

**V30 按 M7.5 本地范围签收，停在 M8 前。** 当前证据来自 Windows 和 Ubuntu 24.04 WSL，Docker 生命周期由 Windows 端驱动。未做原生 Linux 独立主机、Linux Docker 任务全组、远程 CI、正式数据切换、真实服务或最终同树候选验收。WSL 首轮耗时波动继续保留。若再次出现超限，保留整轮样本，先隔离同机负载并复查计时和物理请求。若出现越权、资产或配对异常、漏账、重复效果、清理失效或独有断言丢失，停止对应入口，保全原实例与审计，逆序撤回责任组及其依赖变更。只在独立目录核对匹配构建的双库，禁止降级、覆盖或重发。按受影响范围重验 V25–V29 和 V30。
