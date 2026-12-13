# M3 · 有界异步研究

## 实现前登记（2026-12-13）

依据 [C4](DEVELOPMENT.md#m3)、[持久化](DEVELOPMENT.md#storage)、[通用门禁](DEVELOPMENT.md#gates)、ADR-0003、ADR-0008、ADR-0011。起点及环境见[总表](CLOUD-DELIVERY.md)。本节是预期，不是实测成绩。[完整合成输入、正反例、逐组预期](../../evals/v4-m3/acceptance-contract.json)不能由产品判定反推。

| 契约 | 可观察结果与独立预期 | 预定入口（仓库根 `node tests/v4/…`） | 必过组数 | 初始 |
|---|---|---|---:|---|
| R01 | 选材/空白 × Quartz/Maple × 正反序 × 充足/可补/不可补，实际动作与请求可核对 | run-m3-runtime.ts、run-m3-browser.ts | 3 | NOT_RUN |
| R02 | 临界次数、费用、角色和池、竞争、截止、失败重试、重复与熔断，无超支 | run-m3-storage.ts、run-m3-runtime.ts | 6 | NOT_RUN |
| R03 | 浏览器关闭、五处进程强杀、复核后恢复、取消晚到；两轮重启不增加已完成或不明调用 | run-m3-recovery.ts、run-m3-browser.ts | 8 | NOT_RUN |
| R04 | 仅明确授权的范围和目的地可达，分清撤披露与撤读，计算关闭 | run-m3-evidence.ts、run-m3-runtime.ts、run-m3-browser.ts | 5 | NOT_RUN |
| R05 | 逐条定位冻结原文、矛盾与版本分开，完整记录才算对应环境实测 | run-m3-evidence.ts、run-m3-runtime.ts | 7 | NOT_RUN |
| R06 | 报告可重看，写入增量 0；独立原条目完整审阅并仅批准一次 | run-m3-runtime.ts、既有 E06 与浏览器 | 3 | NOT_RUN |

共 32 个必过组，组内枚举分别计数，不允许抵消。受控网页与本地替身只提出建议，不执行产品调度。迁移、G01–G06、双端与审计另列。未锁定自然收益、视觉偏好或真实性能阈值，不据此作放行判断。

## v23 权威键、事务与恢复约定

基线迁移最后为 `wiki-revision-schema.ts` 的 v22，v23 未占。先在治理库 IMMEDIATE 事务新增所需记录及版本；失败整体回滚。空库、v19/v20/v21/v22、保留旧提案与授权限制、二次打开、中断和配对恢复均需验证。仅可独立精确更新非冻结当前版本断言及输出，保留历史输入及旧版本断言。双库不假定共同事务。

| 宿主记录 | 约束与用途 |
|---|---|
| research_tasks | 主键 (task_id, revision)。主体、项目、Vault 与回执唯一，同意图重用，不同意图冲突。显式新修订不覆盖旧范围；运行代际、策略、取消和最终报告由宿主持有。唯一 owner_task_id 和 (runtime_epoch, pi_task_id) 绑定物理任务。 |
| research_steps | 主键 (task_id, revision, step)，单活动步骤。输入指纹不符禁止复用。每次模型或工具尝试独立编号；request_id 唯一关联原账本，实际预留与关联在同一事务。失败、重试消耗次数。 |
| research_snapshots | 按任务修订、来源及版本固定字节、覆盖、限制与 SHA；选材与任务、补查快照与对应步骤分别同事务提交。只允许回查有权版本，不使用临时检索引用。 |
| Pi SDK | 单独适配器，只存任务引用、代际与进度检查点。宿主先持久化业务结果，Pi 后推进。不写 Pi 私有表。模型每次实际发送前再检查目标、限制、取消、计费归属和期限。 |

| 断点 | 对账动作 |
|---|---|
| 委托已落库，Pi 未绑定 | 复核权限与配对代际，按同一任务和会话查找已创建任务，避免并行双发。 |
| 已开始或已预留，结果不明 | 核对步骤和账本；保留 HELD，按真实到期时间保守记账。无法确认则 partial，保留未核清标记，不重发。 |
| 结果已落库、检查点滞后 | 按任务、修订、步骤与输入指纹复用，下一步不得再次收取已完成费用。 |
| 可信暂停 | 保留范围和账目，显式恢复时重新校验代际、版本、权限、余额与时限。 |
| 终态保存前后 | 可由已提交步骤重建唯一终态，已保存的终态直接复用。取消后允许在途费用结清，不再启动下一步或发布晚到结果。 |

报告只读，不新增任何写回或订阅。计算关闭，不调用通用 Code Mode。未授权联网关闭。没有结果不能解释为反证。

## M3 存储首轮 · Linux 云端

用 `openGovernanceDb(":memory:")` 实测签收基线为 22，未占用 research 表。迁移前先把以下非冻结测试的**当前**断言或对应输出从精确 22 改为精确 23（共 10 文件、24 行），不动任何旧夹具阶段值、旧停点、历史成绩或容许范围。独立提交 `37000e3`。首次 `node tests/v4/run-wiki-revisions.ts` 退出 1：第 203 行空库仍为 22，未满足目标 23。增量迁移及原子预算关联提交 `7e2ff12`。

- `tests/v4/run-{vault-ledger,wiki-migration,wiki-revisions,m2-lint-pagination}.ts`：当前打开、迁移完成、重开与恢复后的版本和匹配摘要；原 19/20/21 的中断、旧授权及来源断言保留。
- `tests/v3/run-trust-profile-and-vault-writer.ts` 与 `tests/stage3/run-{stage3-foundation,r14a,r14c}.ts`：当前连接与 R14a 当前输出。
- `tests/stage3/run-post-stage3-migration.ts` 默认完成值与 `tests/stage3/run-all.ts` 的 R08c/d/f 当前目标；保留指定旧停点和其他门禁。

| 实际命令 | 退出码 | 当轮观测 |
|---|---:|---|
| `node tests/v4/run-m3-storage.ts` | 0 | v22→23→23；注入迁移中断停 22，12 张旧表逐行一致；上界 100、额度 200/199 允许 2/1 次；校正 80、取消在途后结算 50。两独立数据库连接的同一步竞争与同日竞争各仅 1 笔。 |
| `node tests/v4/run-wiki-revisions.ts` | 0 | v19/v21→23→23，保留 5 个旧提案。 |
| `node tests/v4/run-wiki-migration.ts` | 0 | v20→23→23。 |
| `node tests/v4/run-m2-lint-pagination.ts` | 0 | v21→23，历史 2；原待审 40、可见 3。 |
| `npm run typecheck` | 0 | 存储和专项加入后的阶段性检查，非产品候选整体验证。 |
| `node tests/v4/run-vault-ledger.ts`、`node tests/v4/run-m3-storage.ts --paired`、`node tests/v4/run-wiki-revisions.ts --paired` | 各 1 | 宿主启动于 lock.ts:67 抽象地址监听 EPERM，后续配对与相关断言 NOT_RUN；须在支持环境另跑。 |

以上为开发中分批实测，不代表物理出口、配对恢复、进程强杀、浏览器或首个候选的完整复验。
