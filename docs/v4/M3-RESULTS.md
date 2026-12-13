# M3 · 有界异步研究

## 实现前登记（2026-12-13）

依据 [C4](DEVELOPMENT.md#m3)、[持久化](DEVELOPMENT.md#storage)、[通用门禁](DEVELOPMENT.md#gates)、ADR-0003、ADR-0008、ADR-0011。起点及环境见[总表](CLOUD-DELIVERY.md)。本节是预期，不是实测成绩。[完整合成输入、正反例、逐组预期](../../evals/v4-m3/acceptance-contract.json)不能由产品判定反推。

| 契约 | 可观察结果与独立预期 | 预定入口（仓库根 `node tests/v4/…`） | 必过组数 | 初始 |
|---|---|---|---:|---|
| R01 | 选材/空白 × Quartz/Maple × 正反序 × 充足/可补/不可补，实际动作与请求可核对 | run-m3-runtime.ts、run-m3-browser.ts | 3 | NOT_RUN |
| R02 | 临界次数、费用、角色和池、竞争、截止、失败重试、重复与熔断，无超支 | run-m3-storage.ts、run-m3-runtime.ts；另补 run-m3-adapter.ts | 6 | NOT_RUN |
| R03 | 浏览器关闭、五处进程强杀、复核后恢复、取消晚到；两轮重启不增加已完成或不明调用 | run-m3-recovery.ts、run-m3-browser.ts | 8 | NOT_RUN |
| R04 | 仅明确授权的范围和目的地可达，分清撤披露与撤读，计算关闭 | run-m3-evidence.ts、run-m3-runtime.ts、run-m3-browser.ts | 5 | NOT_RUN |
| R05 | 逐条定位冻结原文、矛盾与版本分开，完整记录才算对应环境实测 | run-m3-evidence.ts、run-m3-runtime.ts | 7 | NOT_RUN |
| R06 | 报告可重看，写入增量 0；独立原条目完整审阅并仅批准一次 | run-m3-runtime.ts、既有 E06 与浏览器；主验收 run-m3-isolation.ts（新页和 --existing） | 3 | NOT_RUN |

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

## 候选前工程实测 · 2026-12-13 UTC

[操作路径、接口和错误语义](M3-USER-GUIDE.md)。下列为云端 Linux、Node 22.23.5、npm 10.9.9、SQLite 3.54.1、Pi 1.6.0，合成材料和环回替身；不是整机验收。每组直接调用入口，未改历史分数与限额。

| 命令（仓库根） | 退出码 | 观察及限制 |
|---|---:|---|
| `git diff --check`、`node node_modules/typescript/bin/tsc --noEmit --pretty false`、`node web/node_modules/typescript/bin/tsc -p web/tsconfig.json --noEmit`、`node tests/stage3/run-all.ts --check-foundation` | 各 0 | 无分层违规；锁完整、冻结路径未变。开发中曾有未完成的 Watchdog 导出、测试变量遮蔽和 JSX 括号导致类型检查 2，修正后复测 0。 |
| `node tests/v4/run-m3-storage.ts` | 1 → 0 | 合成临时库原文合法 U+FFFD，模拟存储字节变为无效 UTF-8；旧逻辑先解码后校验误认相同，`d45aa1b8` 的 snapshotBytes 断言失败。修复 `0eb83c94` 先校验原字节，再校验 UTF-8 往返。9 个治理库进程中断位置，各重开两次；并核对 RELEASED、HELD、SETTLED、保守计费及后续同值/异值纠正。 |
| `node tests/v4/run-m3-adapter.ts` | 0 | 真实 SDK MemoryStorage + 真实治理库 + 合成环回模型，16 次物理请求；上界和实账均 100，200/199 对应 2/1 次；日限竞争仅 1，重复动作、无进展、失去槽位及截止均受限，无归属/无上界零发送。非配对宿主。 |
| `node tests/v4/run-m3-evidence.ts` | 0 | 材料层 24/24；不可用/截断等 4/4、重复 2/2、更正 2/2、矛盾与不同范围 6/6、分类 4/4、实测缺字段 7/7、新修订 1/1；另有四个相邻对照。重开独立还原 7 锚点，7 次授权夹具请求、未授权 0、模型 0。 |
| `node tests/v4/run-m2-evidence.ts`、`run-m2-provenance.ts`、`run-m2-recovery.ts`、`run-m2-compile-recovery.ts`（同目录） | 各 0 | 既有语义否决 28、遗漏 15 等，合法批准 3 轮；E07 14 个边界、编译恢复 7 项。 |
| `node tests/v3/run-capture-batch.ts` | 0 | 既有采集解析。 |
| `node tests/v4/run-m3-runtime.ts`、`run-m3-recovery.ts`、`run-m3-isolation.ts`、`run-m3-browser.ts`、`run-cognitive-disclosure.ts`（同目录）、`node tests/stage3/run-r08c-web.ts` | 各 1 | 当前云环境在原有 `src/governance/lock.ts:67` 监听抽象地址报 EPERM，业务断言 NOT_RUN。未更改或绕过锁。托管机器逐项重新验证。 |

前端在锁定 Vite 生产构建、HeadlessChrome 151 与合成传输下做过 12 张基线、68 张候选预检，视口无溢出或控制台/CSP 报错。仅限临时 UI 过程检查，不计作真实宿主前后截图、双端验证或真人观感。正式截图和全流程门禁须从同一受审 SHA 的实际运行取得。

### 托管复验

既有作业保持原样；M3 增量验证采用独立的签收 M2 与候选完全检出，记录实际测试 SHA、合成计数和 PNG 摘要，禁止将日志或个人数据作为证据归档。两个检出均用锁定工具链执行 `npm ci`、`npm ci --prefix web`、`npm run build --prefix web`。从候选根目录：

```bash
M3_NPM_VERSION="$(npm -v)" node tests/v4/run-m3-ci.ts --baseline ../signed-m2 --out ../new-m3-evidence
```

首候选时 Windows 使用 Git Bash；第二轮两端入口改用原生 PowerShell，临时根需为真实绝对路径且 Windows 使用系统 tar。Linux 安装系统 Noto CJK 字体供签收版与候选共同复验。两端目标目录均须不存在。证据整理器不把缺失、NOT_RUN 或仅退出 0 的 M3 脚本视为通过。浏览器入口包括 24 个 R01 条件、人工确认、焦点与窄屏、回执丢失、关页、重连、恢复、报告定位、取消、撤权。双端历史范围以结果清单中的实际命令为准。R03 的五个真实宿主强杀断点、R06 的旧 E06 流程、R04 物理授权、严格 G05 和可见矩阵在取得结果前均无放行结论。

第二轮起，单独的双端干净作业仍强制执行 `node tests/stage3/run-watchdog.ts`，先以 `git diff --exit-code fe8f8232d09785f55d68a9df51518ed5129d9c50 HEAD -- tests/stage3/run-watchdog.ts` 验证脚本未变。30 个配对样本和 p95 20 ms 不变，未将该项转成可选。Windows 运行器命令：

```powershell
$env:M3_NPM_VERSION = (npm --version).Trim()
node tests/v4/run-m3-ci.ts --baseline ../signed-m2 --out ../new-m3-evidence
```

R02 的额度及时限还由 `tests/v4/run-m3-adapter.ts` 覆盖；R06 独立正向批准及零越界写入的主入口为 `tests/v4/run-m3-isolation.ts`。下文未登记结果的门禁仍待当前候选复跑。[首个固定候选及修复对照](M3-AUDIT.md)。

### 第四轮之后的同机对照

1. Linux 在原 Watchdog 候选之后独立检出签收版本。单独核对同一原始文件、30 对、额外模型调用和 p95 限额。只要候选不合格就不能通过。
2. Windows 上保留候选原版 R08C 脚本和 25s 辅助进程配置，之后再做系统预检。预检独立比较系统运行时加载、标准流和临时文件原子改名，不读取保护数据，也不以环境诊断代替业务通过。
3. G05 原始脚本未更改。Windows 预装的 Edge、Chrome 都须在候选通过 G05、原触控和新增焦点复核；Chrome 还直接运行原签收版 G05 和签收版触控。签收图片与候选图片仍用同机同浏览器。原始脚本从不代替应用程序聚焦，也不因失败加长 20s。
4. 为什么单列 Windows 签收对照：第三、四轮原签收检出自身在 Edge 上确实不能移焦，候选修复不可能改变历史版本。新增对照不是原四个作业的一部分。`signedDiagnostics` 分别列出签收 R08C、Edge 旧 G05、原触控与额外 trace 的真实退出码；仅这些明确的旧版路径、失败位置可另列，仍记 FAIL，其他错误、不执行、异常信号继续阻断。候选命令从无豁免。考察焦点的是可操作的真实按键，不能用抽屉已显示代替。
5. `node tests/v4/run-m3-scope-audit.ts` 在两个候选操作系统上按独审归档输入运行，不读取首次评分作为预期。完整匹配、两侧待核、错关分开报告；任何错关或整组全拒绝均失败。这是 R05 之外的补证。

第六轮起，主机原始模式下签收 M2 自身的 Windows 对照保留在 `signedDiagnostics`（两个浏览器原 G05、原触摸、只读探针各一次及原 R08C）。第五轮的签收 Chrome 两项硬红已归档。只有与原始实证**相同且同时具备正控**的签收旧问题单列；原始 G05 与候选门禁均不受影响。新增两个浏览器、两个检出 `node <候选>/tests/v4/run-m3-touch.ts --motion` 作为常规动画硬正控，当前产品还必须通过同机原 G05、原触控、`--guards` 和 `--reduced`。细节见[第五轮及补充条件](M3-AUDIT.md#增补签收正控)。

### 第七轮同版定向复验记录

受审产品 `5fbf40e4bf46c13897534395284597fcaa55a33e`，PR 实跑 `276ebfce5f66418c88b0ae9bb7a8190e09451778`。原 [首次尝试](https://github.com/NorthAdb/AegisPi/actions/runs/49131303389/attempts/1) 6/8，前置 Windows 非业务进程检查与 Linux Watchdog 失败。工具链、产品和工作流不变，仅对上述两项 [同版定向复验](https://github.com/NorthAdb/AegisPi/actions/runs/49131303389/attempts/2)，7/8，Linux 通过、Windows 前置仍失败。两个系统的候选主程序测试均通过，不把系统准备失败混作程序失败，也不由此宣布 CI 通过。独立复核仍为退回。原始命令、日志、两次对照、系统准备和 [完整审核](M3-AUDIT.md) 均保留。

从第七轮起，Windows 托管 M3 作业在主 runner 前和业务 R08C 后各执行一次 `node tests/v4/run-m3-windows-preflight.ts`。这是独立的空系统验证和后置读数。版本清单里的“后置”指 runner 内部的调用，不含 CI 外层的前置调用。参阅 [逐轮审计记录](M3-AUDIT.md)。
