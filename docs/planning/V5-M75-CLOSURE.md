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
