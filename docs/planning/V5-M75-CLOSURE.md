# M7.5 批 5 实施记录与 V30 复核

本页补充[任务书](V5-IMPLEMENTATION.md#m75)的[验收记录](V5-IMPLEMENTATION.md#record)。口径见[覆盖要求](V5-IMPLEMENTATION.md#coverage)和[签收条件](V5-IMPLEMENTATION.md#v30)。不包含 M8 候选、正式目录、真实供应商或远程 CI。

## 批 5a　装配、工具与许可

起点 `866699f`，业务树 `48840b8`。Windows 隔离合成验证使用 Node 22.23.5、SQLite 3.54.1、npm 10.9.9、六包 1.12.0。本机证据批 5 的 r01 以运行名保存命令、基线提交与树、工作差异、环境、退出码和日志。早期 diff 摘要只含跟踪文件，新文件按分项提交和归档树核对。下列脚本从根目录用 node 启动，成功均为退出 0。

- COD-004、GEM-009。三处宿主构造合为一处。自检和配对失败共用受限报告，仅 READY 取得有效配置、附件与自定义 MCP。失败时不进入恢复、信号和调度。Dreaming 与交接摘要共用 invokeOfflineSummary，前者按记忆任务组织，后者按会话和请求键登记预算所有者。各自的取消、结算与清理仍归原调用方。安装 `tests/governance/installation.ts`（inst1）拒绝七种清单变体、三处中断和换库。项目 `tests/runtime/project-disclosure.ts`（t31）覆盖调用前后撤权、工具继续、用量与纠正后重启。
- COD-006、GEM-016。搜索扩展与名称从同一实例取得。计算入口消费 pi-codemode/discovery 的四个全局名，合同变化即拒绝。压缩借用 chord 的 withAbortSignal。sdk1 跑 `tests/runtime/sdk-compat.ts`，核 S1–S5 全文和环境、父子取消、底层迟到完成、在线 onRunEnd 与 withdrawn。等待取消不能证明操作已撤回，崩后仍须查账。图片结果在进入轨迹前核验。错误图片和超限结果不得落库，命令诊断只解析单路完整 stdout 的 TAP，保留 diagnosticFile。M2 的分块、跨流、截断、错文件反例接替合成 records。
- COD-007、COD-018、COD-031、GEM-007。受管名字与默认范围共用显式集合。report2 跑 `evals/v5-m5/report.ts`，通配范围下陌生 managed 名被拒，仅有读权时搜索、新建均拒。T1 两版各八次工具，复读总分 14505 和 13004。Watchdog 把 project_test 当进展观察，执行仍需本机委托。工作流沿用会话权，MCP 校验安装与参数、异步后重查 Pin，嵌套还受父工具和只读集合限制。aegis-policy 的四个检查分属不同调用者和生效时点，未整段移除。
- before1、after1 通过 `node --import <批5>/count.mjs evals/v5-m6/host.ts` 对照。按调用栈只统计工具投影经 tool-access 的 SQLite prepare。九类合计 1079 → 442，sessions 与 worker_execution_roots 各 52 → 13，directory_bindings 52 → 26。T2 两边均从 99/100 到 1/1，注销、重启、一次与持续委托结果一致。仅复用同步投影内事实，读写分开，跨等待不复用。
- 撤权 batch2、batch3（rev2、rev3）改用项目控制台真实选择和过期版本拒绝，移除 seam，保留 C1–C6、重试中断、轮次冲突和 A12/A13。项目事件 project1 经 `tests/inbox/project-events.ts` 验九条积压、重启和零发模，不延长或缩短许可。认知 fork 仅评测使用，迁到 evals，移动不计删除。bench1 跑 `evals/cognition/quality.ts --mode dry-run`，30 样本、90 次结清、六组配对，父与业务状态不变，错误答案仍被独立识别。
