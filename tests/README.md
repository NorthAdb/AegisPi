# AegisPi 测试与评测目录说明（`tests/` & `evals/`）

## 日常运行

从仓库根使用锁定工具链。下列命令只使用合成数据和本地替身。最后一行会执行所选分组，首个失败后停止，终端保留原始命令、耗时和退出状态。

```powershell
$env:Path = 'D:\AegisPi\tools\node-v22.23.5;' + $env:Path
node tests/check.ts
node tests/check.ts search
node tests/check.ts quick --run
```

| 使用场景 | 可选组名 | 前置条件 |
| --- | --- | --- |
| 快速定位 | `quick`、`search`、`review` | 根与 web 的锁定依赖、完整 Git 历史。quick 经 G04 执行基础检查 |
| 功能回归 | `access`、`inbox`、`wiki`、`research`、`follow` | 涉及宿主页面时先运行 `npm run build --prefix web` |
| 独立环境 | `browser`、`docker`、`watchdog` | 分别需要浏览器与生产构建、Docker 与基础镜像、空闲主机。不要并发跑重负载 |

完整 Stage 3、双检出、历史重放、独立性能对照和真实模型评测都有额外要求，未纳入快捷组。完整性和 CI 入口在[盘点报告](CI-AUDIT.md)中列出。加新测试时按行为命名，历史编号仅用于回查。CI 步骤名应写明被验证的行为。若属于日常回归，在 [check.ts](check.ts) 登记对应分组，并执行 `node tests/check-infrastructure.ts` 检查路径和报告。

## 按改动选测试

先看 [测试与 CI 盘点](CI-AUDIT.md)，其中列出了作业覆盖、时间门禁与 Docker 清理规则。以下是定位问题的入口，正式验收仍按各阶段手册执行。

在仓库根使用 Node 22.23.5、npm 10.9.9，首次运行安装根与 web 两套锁定依赖。Windows 可先执行 `$env:Path = 'D:\AegisPi\tools\node-v22.23.5;' + $env:Path`。浏览器用例先执行 `npm run build --prefix web`，使用独立临时目录与合成数据。

| 要查什么 | 先运行 | 进一步核对 |
| --- | --- | --- |
| 导入方向、冻结文件、依赖完整性 | `node tests/stage3/run-all.ts --check-foundation` | `npm run typecheck` 和 `npm run build --prefix web` |
| 权限、预算与 SDK | `npm run test:sdk-compat` | `npm run test:week1`、`node tests/stage2/run-p0-core.ts` |
| 模型循环与额外调用 | `node tests/stage3/run-watchdog.ts --loop-evidence` | 去掉参数测完整熔断与性能 |
| 投递、归档与恢复 | `node evals/v4-m2/run-e01-intake.ts` | `npm run eval:cognitive-bench:ci` 只跑离线流程 |
| Wiki 检索、授权与修订 | `node tests/v4/run-wiki-terms.ts` | `run-vault-privacy.ts`、`run-wiki-revisions.ts --paired`、`run-m2-decisions.ts` 均在 tests/v4 |
| 研究与引用 | `node tests/v4/run-m3-evidence.ts` | `node tests/v4/run-m3-recovery.ts` |
| 关注与定时复查 | `node tests/v4/run-m4-evidence.ts` | `node tests/v4/run-m4-runtime.ts` |
| 终审修复 | `node tests/v4/run-pilot.ts` | 同目录的 run-rc3 至 run-rc6 分别覆盖重试、采集、多源引用和派发前预算 |
| 浏览器交互 | `node tests/v4/run-g05-browser-e2e.ts` | `node tests/v4/run-v4-integration.ts --views` |
| Docker 回收 | `node tests/week2/run-docker-lifecycle.ts` | `node tests/stage3/run-docker-cleanup.ts`、`node tests/stage3/run-sandbox-pipeline.ts` |

## v4 候选版复验

[终审记录](../docs/v4/FINAL-REVIEW.md)分列历史与当前检出。以下检查在仓库根运行，先按[快速启动](../README.md#双端快速启动)安装两套依赖并构建 Web。浏览器检查使用隔离数据与合成资料。

| 命令 | 本轮重点 |
| --- | --- |
| `node tests/v4/run-m2-evidence.ts` | 无效日期、跳过测试、原文锚点与合法本地测试记录 |
| `node tests/v4/run-m3-evidence.ts` | 同一版本的不同平台、单句纠错与整版撤回 |
| `node tests/v4/run-m4-evidence.ts` | 复查依据、已采纳结论与历史记录 |
| `node tests/v4/run-g05-browser-e2e.ts` | 知识库定位、文件删除后重新读取、折叠重开与触屏返回 |
| `node tests/v4/run-v4-integration.ts --views` | 投递至取消关注的八步流程。可用 `V4_FLOW_SCREENSHOTS` 指定仓库外截图目录 |

## v4 M4 关注与复查，以及跨阶段总审

PR #3 终审回归沿用原入口。运行 `node tests/v4/run-m3-evidence.ts` 核对未识别平台的缺口、相邻撤回及无关产品对照。运行 `node tests/v4/run-m4-store.ts` 核对 40 条阻塞关注与第 41 条正常关注的调度次序。运行 `node tests/v4/run-m4-runtime.ts` 核对同文定时复查，增加一轮后共 7 次定时检查，模型请求仍为 3 次。检查完整版本、判断、费用和实际请求数，保留歧义后重试。

来源正反例单独运行 `node tests/v4/run-m4-provenance.ts`，需要完整历史及 `origin/codex/archive-v4-m3-m4-44d4c93f`。CI 在类型与构建作业中执行，不计入 H01～H05 分母。

[正式技术签收](../docs/v4/M3-M4-FINAL-REPORT.md)汇总最终候选与合并记录。[原总审与复验步骤](../docs/v4/INTEGRATION-AUDIT.md)给出同批八步、两端原包、关停与恢复，以及可选的独立 Lumen 对照（纯文本，须先检查，仅 Linux 临时合成环境验证）。受审产品与最终说明版的新运行分开核实。

使用完整 Git 历史和锁定工具链，按 [M4 契约](../evals/v4-m4/acceptance-contract.json) 和 [实测表](../docs/v4/M4-RESULTS.md) 在仓库根运行，先为根和 web 分别 `npm ci`，完成类型检查及前端生产构建。使用临时双库、独立 Vault、合成资料、环回网页及替身模型。不要指向个人数据目录或真实服务。以下检查与既有 M0～M3、G01～G06 各自独立，不能互相代替。

| 命令 | 必查项 |
|---|---|
| `node tests/v4/run-m4-migration.ts` 及 `node tests/v4/run-m4-migration.ts --paired` | v22 分步或直升 v24、在途与终态研究、失败回滚、双库配对恢复；另行保护 Vault |
| `node tests/v4/run-m4-store.ts` | 同源复用与去重、观测和规则、事务中断、提醒去重与撤权 |
| `node tests/v4/run-m4-evidence.ts` | 数值和原话、范围反证、引文定位；获准依据手改、缺失、过期与撤权 |
| `node tests/v4/run-m4-projection.ts` | 生产模块和回环网页，含雷达调度与历史读取；不是宿主进程复验 |
| `node tests/v4/run-m4-runtime.ts`、`node tests/v4/run-m4-recovery.ts` | 实际同源宿主、受控请求、预算、真实待办触发和强杀重开 |
| `node tests/v4/run-m4-assets.ts` | 六类资产、执行库不可用、换模型、重建索引、配对恢复及故意缺原文 |
| `node evals/v4-m4/run-value.ts` | 合成三臂计分，不代表实测节省。另见[人工记录和隔离说明](../evals/v4-m4/README.md) |
| `node tests/v4/run-m4-materials.ts`、`node tests/v4/run-m4-browser.ts` | 同题异文选材、显式确认、待办、取消、撤权、双主题和宽窄屏。后者用 `M4_SCREENSHOTS` 指向独立空目录 |
| `node tests/v4/run-v4-integration.ts --views` | 同资料、双库、Vault 跨阶段演示。先设 `V4_FLOW_SCREENSHOTS` 为独立空目录；不带 `--views` 只复跑核心链路，不能代替浏览器版 |

[只读 CI 作业](../.github/workflows/ci.yml) 同时检出受审 M3 产品 `1c6623cbf703653dd3463a0ac1ad6aed0aef475f`。两树独立安装及构建后，按工作流设置版本、浏览器、字体和目录，再运行 `node tests/v4/run-m4-ci.ts --baseline <M3绝对路径> --out <独立空目录>`，不要在已有证据上覆写。原始 G05 采集与可见文字补测、M3 旧版与当前版、M4 业务和总审分开核对。


### 两份 Watchdog 检出怎样测

对照 [当前工作流](../.github/workflows/ci.yml) 的 `research-watchdog`。在同一临时 Ubuntu 24.04 x64 主机先备候选和签收 `fe8f8232d09785f55d68a9df51518ed5129d9c50`，各自用锁文件安装根与 web 依赖。先后核实两树、HEAD 和 `tests/stage3/run-watchdog.ts` 磁盘 blob `0e560810ec09269e18d5e03cb01113d2fb6673fc`。依次在候选、签收目录各固定静置 10 s，分别执行原命令 `node tests/stage3/run-watchdog.ts`，各 30 对交替、成对增量 p95 ≤20 ms、额外调用 0。任一失败均保留；不按时段、负载或结果筛选样本。若候选失败且未取消，已准备好的签收仍跑。测量前后的 CPU 和负载读数只作观察。Windows 仍执行原候选命令，不套用 Linux 设置。见 [M4 历次结果](../docs/v4/M4-RESULTS.md#m4-release)。

## v4 M3 异步研究

按 [M3 实测与环境](../docs/v4/M3-RESULTS.md) 从完整历史安装两套锁定依赖。先运行根与 web 的类型检查和生产构建，使用独立临时目录、合成资料和环回替身。不连接个人资料、真实账户或付费模型。以下各入口均在仓库根执行，不能只跑组件测试：

| 命令 | 核验内容 |
|---|---|
| `node tests/v4/run-m3-storage.ts`，另跑 `node tests/v4/run-m3-storage.ts --paired` | 旧库升级、配对、进程中断、并发和跨日结算 |
| `node tests/v4/run-m3-evidence.ts` | 两主题和相反顺序的证据输入、项目实测范围、引用及披露 |
| `node tests/v4/run-m3-scope-audit.ts` | 重放[独审范围输入](../docs/v4/evidence/M3/A16-independent-scope.json)。100 组，不按模糊字符串判答案；逐条区分精确、待核、错关 |
| `node tests/v4/run-m3-adapter.ts` | 真实 SDK 内存实例、模拟物理服务、预算边界和失效暂停。不能代替持久宿主 |
| `node tests/v4/run-m3-runtime.ts` | 同源 HTTP、宿主、实际步骤和出站计数。主题编号 0/1 依次是预登记 Q/N |
| `node tests/v4/run-m3-recovery.ts` | 五个真实进程强杀点、双重启、顺序和跨日控制。只中断脚本自己启动的合成子进程 |
| `node tests/v4/run-m3-isolation.ts`，另跑 `node tests/v4/run-m3-isolation.ts --existing` | 两个独立临时库分别验证新页与保留无关段落的旧页，核对研究零写入、报告重开、原始资料另走 M2 审阅及幂等 |
| `node tests/v4/run-m3-browser.ts` | 生产前端与真实宿主，登录、两个入口、后台完成、窄屏、键盘、撤权和中文轮廓。可把 `M3_SCREENSHOTS` 指向新临时目录 |
| `node tests/v4/run-m3-sidebar.ts` | 独立合成日账和单页时钟，真实构建与回环 HTTP/SSE，超时/仍挂/提前释放/隐藏/离线/换视图；不代替账本或真实宿主 |
| `node tests/v4/run-m3-fonts.ts`、`node tests/v4/run-m3-touch.ts` | 在各自已构建的工作目录，用相同候选脚本绝对路径分别验证签收版和候选。真实可见详情 8 组字形，200% 缩放恢复后原生触摸与 Escape 焦点。不是旧 G05 的替代 |
| `node tests/v4/run-m3-touch.ts --guards`，另跑 `--reduced` | 追加检查聚焦首次不可用、用户已换控件及全程减少动画；Windows 候选在 Edge 和 Chrome 运行，均另跑原生无干预入口 |
| `node tests/v4/run-m3-touch.ts --motion` | Windows 两引擎各在签收、候选真实检出按常规动画复核触摸；保留两侧操作系统原始设置结果，不改旧 G05 |
| `node tests/v4/run-m3-windows-preflight.ts` | 仅 Windows，CI 在一次显式原生框架准备后运行此 25s 预检；原样运行 R08C 后由主 runner 再测一次。两次都保留原计时并检查普通文本回显和临时目录。不可替代业务门禁或解释为冷启动通过 |
| `node tests/stage3/run-watchdog.ts` | 既有独立 30 对样本和动作门禁，不包含在第二轮以后的合并证据脚本中，仍须单跑 |

双端汇总、签收前后截图、G05 和历史门禁看 [CI](../.github/workflows/ci.yml)。[首轮审计记录](../docs/v4/M3-AUDIT.md) 保留最初失败与独立对照。若当前系统不支持宿主锁、浏览器或字体，保留实际错误并单列未执行行为，不替换实现来运行测试。

## v4 M2 可信修订

从完整 Git 历史安装锁定依赖，使用 Node 22.23.5、npm 10.9.9。先执行 `npm run typecheck` 与 `npm run build --prefix web`。在隔离的合成资料上按下列顺序复验。[签收记录与范围](../docs/v4/M2-FINAL-REPORT.md)列出双端环境、失败重测和计分。

| 命令 | 检查 |
|---|---|
| `node tests/v4/run-wiki-revisions.ts`，另跑 `node tests/v4/run-wiki-revisions.ts --paired` | v19、v21、重复打开、中断和配对恢复 |
| `node evals/v4-m2/run-e01-intake.ts` | 真实投递路径，自动与显式编译分列 |
| `node evals/v4-m2/run-b03-core.ts` 和 `node evals/v4-m2/run-b03-candidate.ts` | 分别验证服务和同源 HTTP，后者附四个独立负例。历史 B03 在隔离检出的 `137764e` 上运行 |
| `node tests/v4/run-m2-evidence.ts` 和 `node tests/v4/run-m2-provenance.ts` | UTF-8 引用、适用范围、记录来源和多次修订 |
| `node tests/v4/run-m2-http.ts` 和 `node tests/v4/run-m2-decisions.ts` | 完整宿主、审阅引用、旧批准、撤权、手改和去重 |
| `node tests/v4/run-m2-lint-pagination.ts` | 旧巡检提案与按可见记录分页 |
| `node tests/v4/run-m2-recovery.ts` 和 `node tests/v4/run-m2-compile-recovery.ts` | 分别强杀发布与编译子进程，重开核对 |
| `node tests/v4/run-m2-browser.ts` | 真实浏览器审阅、重建、失效、批准、拒绝和工作台冲突副本。可设置 `AEGIS_M2_SCREENSHOTS` 为新的临时目录保存合成截图 |

## v4 M1 披露与迁移

使用锁定工具链与完整 Git 历史。在当前提交执行以下合成回归。历史 B03 与当前候选分开运行。

| 命令 | 独立检查 |
|---|---|
| `node tests/v4/run-vault-privacy.ts` | 各类页头、歧义与正文举例 |
| `node tests/v4/run-vault-ledger.ts` | 旧授权、迁移中断、恢复及限制合并 |
| `node tests/v3/run-trust-profile-and-vault-writer.ts` | 仅本地禁止、精确私密许可、列表与历史、严格档 |
| `node tests/v4/run-cognitive-disclosure.ts` | 原典、摘要、派生页、撤销、重试及两槽位实际请求 |
| `node tests/stage3/run-shadow-replay.ts` | 工具输入、录制输出、答案与相邻退化分列 |

<a id="v4-m0"></a>

## v4 M0 基线与反例

在隔离检出的 `c8c26684e178a10e90abd453521ff57b58657f19` 仓库根目录运行 `node evals/v4-m0/run-all.ts` 查看五套结果，并运行当时的 Vault 回归。按[开发手册](../docs/v4/DEVELOPMENT.md#m0-run)复跑配套门禁。单项脚本输出更完整的 JSON，使用历史存档或合成夹具，无需个人 Vault 和真实模型。

| 单项命令 | 重点证据 |
|---|---|
| `node evals/v4-m0/run-b01-axis-a-regression.ts` | 历史计分单位、乱序不变性及错误输入 |
| `node tests/v4/run-g04-cli-boundary.ts` | 真实仓库基础门禁、CLI 分层、入口互导及源码根反例 |
| `node evals/v4-m0/run-b02-retrieval-baseline.ts` | 冻结快照一致性、计分反例、查询污染对照及冷热测量 |
| `node evals/v4-m0/run-b03-proposal-baseline.ts` | 单因素对照、模型请求标记、提案 Diff、数据库状态与磁盘结果 |
| `node evals/v4-m0/run-b04-scanner-baseline.ts` | `samples` 逐条记录、`byEntryPath` 入口统计、`byScannerClass` 分类对照及 `rejectionBreakdown` 全入口按原因去重的样本 ID |

B04 中，`NOT_REACHED` 表示上游拒绝，`NOT_APPLICABLE` 表示路径或该类正常对照不适用。输入风险和模型生成的风险草稿分开计数。正常对照由夹具预先标注，普通技术文本作为整组对照，未计入任一分类分母。

## v3 与历史回归

本目录覆盖 AegisPi v3（含 v3.1 演进）以及历史 v2 全部三个阶段（阶段一、阶段二、UX-Next、阶段三）的自动化验收、Pi SDK 金丝雀探针、三合一量化评测、浏览器端到端（Edge / Chromium CDP）、真实 Docker 沙箱流水线、崩溃强杀恢复与同机性能对照。

> **核心原则**：宿主进程、双 SQLite WAL 数据库、React 四视图、Edge/Chromium 浏览器与本机 Docker 均为**真实组件**；凡涉及外部计费或真实写入的远端服务（模型 API、SMTP、IMAP、GitHub MCP、外网下载源）一律由本机环回假替身（`tests/fakes/`）与私有隔离网络承载，并按替身独立落盘计数核验，避免误发真邮件或产生真实模型费用。仅显式执行 `npm run eval:cognitive-bench:live` 且提供 `DEEPSEEK_API_KEY` 时才会发起真实计费模型调用。

---

## 一、目录结构总览

```text
tests/
├── v4/             # v4 分层检查、C1/C2 披露与检索接口、G05 浏览器 E2E 与前后截图采集
├── v3/             # v3 专项套件：SDK 金丝雀、跨平台凭据、POSIX 管理、Trust Profile/Vault、v19 迁移、批投递/早报/哨兵/Lint、模型热加载、收件箱 E2E、流式投影基准
├── fakes/          # 本机环回测试替身（假模型、假 SMTP、假 IMAP、假 GitHub MCP、CONNECT 代理、自签 TLS、跨平台测试辅助）
├── stage3/         # 阶段三核心套件（46 项）、十分钟端到端演示、同机性能对照与全局统一验收入口（run-all.ts）
├── stage2/         # 阶段二 P0 核心治理与四视图/窄屏浏览器 E2E 回归
├── ux-next/        # 流式体验、断线重同步、宿主并发与崩溃恢复回归
├── week1/          # 历史安全基线：Pi SDK S1–S5 契约、单次授权矩阵、预算与双库恢复
└── week2/          # 历史安全基线：只读连接器、V01–V06、S6 凭据零泄漏、Docker 生命周期回收与 CLI 工具封装

evals/
├── v4-m0/          # M0 统一入口、基线、冻结快照及合成对照
└── cognitive-bench/ # v3 三合一量化评测（轴 A 质量/成本与 conv.fork A/B、轴 B 10/10 注入攻防、轴 C 5/5 崩溃恢复与幂等）
```

> **历史回归与冻结边界**：`src/governance/approvals.ts` 与 `src/governance/effects.ts` 为冻结路径。Week 1 和 Week 2 的安全与恢复断言沿用历史基线；[ADR-0008](../docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md) 授权跨平台测试辅助适配，[ADR-0009](../docs/adr/0009-week2-docker-test-lifecycle.md) 授权 Week 2 入口按 run UUID 统一回收 Docker 资源，[ADR-0010](../docs/adr/0010-v3-1-standard-provider-catalog-and-ux-hardening.md) 约束 v3.1 标准档模型目录与 SSE 复用测试。

---

## 二、各目录测试内容清单

### 0. `tests/v3/`（v3 / v3.1 核心套件与基准）与 `evals/cognitive-bench/`

| 文件 | 测试内容 |
| --- | --- |
| `tests/v3/run-sdk-compat.ts` | Pi SDK `1.6.0` 金丝雀探针（`npm run test:sdk-compat`）：S1–S5、`"pi.durable.phase"` WeakMap 身份、`pi.signal.*` memo、`ProviderDoc.sessionId` fork 与线协议字段 |
| `tests/v3/run-cross-platform-credentials.ts` | 跨平台凭据库：Windows DPAPI / Linux `AES-256-GCM`（`0600` 权限、错密钥与篡改拒绝、`.env` 注入、落盘零明文） |
| `tests/v3/run-posix-management.ts` | Linux/POSIX 本地管理：Unix Domain Socket `0600` 权限、令牌鉴权停机、`SIGTERM`/`SIGINT` 与双库 WAL 检查点（Windows 按设计跳过） |
| `tests/v3/run-trust-profile-and-vault-writer.ts` | `standard`/`strict` 双信任档位、Vault 免重启热加载、免 Docker 原子写、`raw/` 硬只读、Path Jail 与 `_conflicts/` 冲突副本保留 |
| `tests/v3/run-db-v19-migration.ts` | 治理库 `v18 -> v19` 停机配对备份、向前迁移、逐字节回滚与跨版本兼容 |
| `tests/v3/run-capture-batch.ts` | 微信批投递解析、中英文 Grok 早报识别与分组过滤、短标题与外链分离、配平 JSON 提取、本地时区偏移（含香港及半小时偏移） |
| `tests/v3/run-cognitive-pipeline.ts` | 三段式持久消化流水线（Triage / Critique / 跨库关联 / Wiki 编译）、双断点强杀续跑、0 重复归档与手写笔记保留 |
| `tests/v3/run-v31-model-reload.ts` | `ADR-0010` 专项：5 家内置官方供应商解析、自定义 OpenAI 兼容端点线请求、SSRF 私网拒绝、strict 档切换拦截、同代际 API Key 热轮换、4,096 默认输出与 3,276 压缩上限、环回免密与全库/WAL 零明文 |
| `tests/v3/run-rss-and-briefing.ts` | 纯 TS RSS/Atom 解析、SSRF 私网/环回/非 HTTP(S) 前置拒绝、失败计数恢复、定制早报手动刷新与去重 |
| `tests/v3/run-radar-grok-sentinel.ts` | Grok 只读 IMAP（`EXAMINE`/`BODY.PEEK`）与直贴融合、语义网页哨兵基线/变化/无变化 0 Token 预检与 SSE 推送 |
| `tests/v3/run-wiki-lint.ts` | 夜间静默窗口与手动 Wiki 巡检、上次巡检时间记录、孤儿页/断链/矛盾/过期提案生成与去重 |
| `tests/v3/run-inbox-e2e.ts` | 真实浏览器收件箱 E2E：消化队列筛选/忽略/恢复/重试/批量归档、后台会话隐藏、Vault 跳转与格式化 `critique.json`、宽松有序列表；附加 `--app-events` 参数额外校验应用级 SSE 复用、连接数与会话/作用域隔离 |
| `tests/v3/bench-stream-projection.ts` | 本地流式脱敏投影微基准（79,000 字符思考块 + 6,000 正文增量 + 跨增量密钥脱敏断言） |
| `evals/cognitive-bench/` | 三合一量化评测：`run-axis-a-live.ts`（`dry-run` / `live`）、`run-axis-b-trifecta.ts`（10/10 注入攻防）、`run-axis-c-resilience.ts`（5/5 故障注入），入口为 `npm run eval:cognitive-bench:ci` 与 `npm run eval:cognitive-bench:live` |

### 1. `tests/fakes/`（本机可控替身与客户端）

| 文件 | 作用 |
| --- | --- |
| `client.ts` | 锁定工具链路径常量（`D:\AegisPi\tools\node-v22.23.5\node.exe`）与各假服务的启动/停止/统计客户端 |
| `fake-model-server.ts` | 本机 OpenAI/Pi 兼容假模型服务，支持脚本化流式分块、HTTP 503 注入、工具调用、屏障阻塞（`hold_then_text`）及物理请求持久计数 |
| `fake-smtp-server.ts` | 本机假 SMTP 服务，支持正常发送与 `hold_after_receive`（已物理落盘接收但故意不回 250 OK，用于测试强杀恢复出 `结果待核对`） |
| `fake-imap-server.ts` | 本机假 TLS IMAP 服务，统计 `EXAMINE`、`BODY.PEEK` 与非 PEEK 拉取，验证只读不改 `\Seen` 标志 |
| `fake-github-mcp-server.ts` | 本机假 GitHub MCP stdio 服务，支持工具列表漂移与调用次数落盘计数（C4 Pin 校验） |
| `fake-connect-proxy.ts` / `tls-cert.ts` | 假 HTTP CONNECT 代理与本机合成 TLS 证书生成 |

### 2. `tests/stage3/`（阶段三套件与总验收入口）

| 文件 | 测试内容 |
| --- | --- |
| `run-all.ts` | **全局统一验收入口**：串联静态门、阶段三套件、十分钟演示与历史回归，输出 `stage3-summary.json`。Week 2 子进程异常退出或未报告成功清理时，按本轮标签兜底回收 |
| `run-sdk-s3-probes.ts` | Pi Durable 1.6.0 阶段三 SDK 行为探针（强开重入、子会话归属、原子 fork、工具后终止） |
| `run-stage3-foundation.ts` | 阶段三底座：数据库迁移回滚、`prod`/`shadow`/`summary` 三预算池、控制台口令轮换撤销旧 Cookie/SSE、配对快照备份与防篡改核验 |
| `run-native-thinking.ts` | `R-02` / `R-03` 原生 `thinkingLevel` wire 校验、压缩/摘要强制 `off` 与双槽位无重启热切隔离 |
| `run-operator-workspace.ts` | `R-01B` 工作区配置、预算持久化、L1/L2 与工作区版本化送模授权及 Edge `390×844` 窄屏验收 |
| `run-todo-reminders.ts` | `R-04` 个人待办 30 秒到期主动提醒、CAS 防重、主体隔离、SSE 快照/增量与 `11 → 14 → 11` 配对回滚演练 |
| `run-pwa-https.ts` | `R-05` 本机 HTTPS 同源 PWA 静态壳（Edge 临时 SPKI + Node 请求级 `ca`）、`__Host-` Cookie、离线提示与仅静态缓存校验 |
| `run-post-stage3-migration.ts` | `R-05B` 通用配对备份迁移回滚脚本（覆盖 `12 → 14`、`14 → 15`、`15 → 16`、`16 → 17`、`17 → 18` 停机配对备份、向前迁移、`--restore-paired-backup` 逐字节还原与旧版冷启动演练） |
| `run-r08c-web.ts` / `run-r08c-chat.ts` / `run-r08c-conversations.ts` / `run-r08c-operations.ts` | `R-08C` 防 SSRF 联网抓取/搜索、安全 Markdown/重生成/压缩、会话命名/FTS5/导出、失效工作区降级与 `manage-local.ps1` 命名管道优雅停机/自启/轮转备份 |
| `run-r08d-attachments.ts` / `run-r08d-workspace.ts` / `run-r08d-mcp.ts` | `R-08D` 多模态图片与文档附件、工作台在线预览/下载/上传与目录点选、通用 C4 Pin 受控 stdio MCP（含 `fixtures/r08d-stdio.cjs`） |
| `run-r08e-cache-memory.ts` / `run-r08f-routines-worker.ts` | `R-08E` 缓存分级与命中率落账、流式跨分片脱敏、记忆新鲜度与 L0 状态；`R-08F` 例程失败去重与只读预检、后台 Worker 活态观测与工具级软中断 |
| `run-r09-code-mode.ts` / `run-r09-sdk-replay.ts` / `run-r09b-console.ts` | `R-09` 只读 QuickJS Code Mode 与零前缀抖动 MCP 编排、SDK 重放探针；`R-09B` 标签页安全草稿、修订冲突、表格排序筛选与内联 SVG 成本/缓存图表（Edge 桌面/窄屏浅深色） |
| `run-r14a.ts` / `run-r14b.ts` / `run-r14c.ts` / `run-r14c-tool-images.ts` | `R-14A` 工作区目录前缀与未授权降级、审计 `runId` 深链、记忆检索、侧栏与小图预览、`copy-token`；`R-14B` 人民币/美元预算、流式预留分离、附件延续重发与成本页图表；`R-14C` Windows Path Jail 加固、中文校准水位与翻页交接、只读 `trace.ts`、Dreaming 事实纪律与工具图片持久化前校验 |
| `elanor-browser-evidence.ts` / `probe-deepseek-image-live.ts` | 共用 Edge 浅/深色桌面与窄屏截图/零报错审计助手；DeepSeek V4.1 Flash 实图 wire 显式授权探针 |
| `run-sandbox-pipeline.ts` | 真实 Docker 两阶段沙箱（`acquisition -> execution`）：私有目的拦截、归档越界/软硬链/gzip 炸弹 6 项校验、无网执行、Host Oracle 拒伪造 `result.json`、超限硬杀、双断点 `Stop-Process -Force` 孤儿回收与 `0/0/0` 零残留 |
| `run-bg-worker.ts` | 后台 Worker 异步委派、真实 Docker 沙箱作业、三断点强杀幂等回流、受管文件导入（V03 冲突保护）与跨主体取消鉴权 |
| `run-shadow-replay.ts` | 影子分支回放与三断点强杀 `QUARANTINED`，验证九表生产增量、父会话、外部替身与预算全部零副作用 |
| `run-skill-candidates.ts` | `R-08` 技能候选提案、手动辅助起草与失效重验、3 组配对 A/B 影子回放（并发峰值 2）、并发晋升 `[200, 409]` CAS、人工晋升/回滚、来源撤权隐藏正文及 Edge `390×844` 窄屏验收 |
| `run-watchdog.ts` | `R-06` 滑窗/保目标结构指纹/连错熔断/双源进展与预算收敛校验，验证默认额外物理模型请求恒为 `0` 及可选事务外裁判与失败回退 |
| `run-dreaming.ts` | `R-07` 静默时段（含跨午夜与 DST）记忆整理、中文跨标题相似度、可恢复归档、L0 预算、增量巡检、默认零摘要与显式授权摘要提案、13 类隐私扫描、视图④新建与来源撤销联动（Edge `390×844`） |
| `run-demo-10min.ts` | **十分钟全链路演示**（真实 Edge `1280×800` + `390×844` + 真实 Docker）：A 前台流式/停止/纠偏/续跑 → B 后台沙箱 Worker + 工作区 + 邮件 → C 改稿保存 409 + 批准后 `Stop-Process -Force` 强杀重启展示 `结果待核对` → D 影子回放晋升/回滚 → E Watchdog → F 视图④记忆与失效刷新 |
| `demo-host-launcher.ts` | 演示与性能脚本共用的正式宿主子进程启动器（`AegisHostRuntime` + `startWebServer`） |
| `run-perf-compare.ts` | 同机性能对照脚本（对比基线 `d159900` 与当前候选：SQLite 冷暖打开、50 条历史裸 `fork`、后台负载首 token、两阶段沙箱暖启动 5 轮、Stage 2 浏览器核心指标） |
| `docker-test-cleanup.ts` | 按测试 UUID 和独立宿主身份回收。用 `run-docker-cleanup.ts` 核验强杀回执与并行隔离 |

### 3. `tests/stage2/`（阶段二回归）

| 文件 | 测试内容 |
| --- | --- |
| `run-all.ts` | 阶段二汇总入口（锁校验、边界检查、`run-p0-core.ts`、`run-browser-e2e.ts`） |
| `run-p0-core.ts` | 阶段二 P0 核心治理：预算预留/结算、技能三级披露、30 秒幂等例程、C4 MCP Pin 校验、模型披露与撤权 |
| `run-browser-e2e.ts` | 真实 Edge 四视图交互、桌面/窄屏抽屉、审批改稿与草稿脏态拦截、首次引导配置、凭证轮换与记忆遗忘墓碑 |

### 4. `tests/ux-next/`（流式与崩溃体验回归）

| 文件 | 测试内容 |
| --- | --- |
| `run-sdk-ux-probes.ts` | SDK 流式与续跑探针 |
| `run-ux-host-suite.ts` | 宿主侧流式、工作回执、个人待办、SSE 断线重同步与代际轮换 |
| `run-ux-browser-e2e.ts` | 真实 Edge 桌面/窄屏审计抽屉、决策卡恢复、待办、人设保存与 `结果待核对` 恢复 |
| `run-ux-crash-e2e.ts` | 三处断点强杀（`before-signal` / `before-ack` / `before-tool-commit`）后的幂等恢复校验 |
| `run-audit-regressions.ts` | UX 审计缺陷定向治理回归 |

### 5. `tests/week1/` 与 `tests/week2/`（历史基线回归，阶段三冻结）

- **`tests/week1/`**：`run-sdk-contracts.ts`（S1–S5 契约）、`run-w1-a.ts` / `run-w1-b.ts`（审批/效应两次 CAS 与崩溃恢复）、`run-matrix.ts`（零信任权限矩阵）、`audit-regressions.ts`、`run-all.ts`。
- **`tests/week2/`**：`run-v02.ts`（只读连接器与脱敏）、`run-v03.ts`（受管工作区 Docker 导入与冲突保护）、`run-v04-v05.ts`（幂等入队与预算）、`run-v01-v06-browser.ts`（视图①与强杀恢复）、`run-s6.ts`（全库/WAL/日志/容器环境凭据零泄漏扫描）、`docker-lifecycle.ts` 与 `run-docker-lifecycle.ts`（`ADR-0009` 按 run UUID 回收与复查）、`cli-helpers.ts`（无头浏览器 CDP 启动器、端口分配与带重试目录清理）、`run-all.ts`。

---

## 三、Docker 镜像与临时容器机制

### 1. 依赖的 3 个本机镜像（Stage 3 固定基础摘要，Week 2 使用版本标签）

| 镜像 | 来源 | 用途 |
| --- | --- | --- |
| `node:22.23.5-bookworm-slim` | 官方基础镜像（`sha256:e9f565d3...`） | 基础镜像、只读导出器 `exporter`、演示/沙箱私有网假下载源 `fixtureServer` |
| `aegispi-stage3-acquisition:local` | [docker/acquisition/Dockerfile](../docker/acquisition/Dockerfile) | 受限获取镜像（低权限 `uid 999`，含 `downloader.mjs` 与 `proxy.mjs`，只下不执行） |
| `aegispi-stage3-execution:local` | [docker/execution/Dockerfile](../docker/execution/Dockerfile) | 无网执行镜像（低权限 `uid 999`，含 `runner.mjs`，`--network none` 运行） |

### 2. 两阶段沙箱容器生命周期与残留检查

每次阶段三沙箱作业均按「**能联网的不能跑代码，能跑代码的不能联网**」拆为两个隔离阶段：
1. **Acquisition（获取阶段）**：创建内部隔离网 `internal` + 出口网 + `16 MB` `tmpfs` 内存卷 `output` → 启动保活容器 `holder`（`sleep 300`，防止 `tmpfs` 在写者退出瞬间被内核卸载）→ 启动唯一跨网白名单代理 `proxy` → 启动内网下载器 `worker` → 写者退出后用 `exporter` 只读导出并验签 → 立即销毁本阶段所有容器、卷与网络。
2. **Execution（执行阶段）**：宿主冻结只读输入目录 → 新建 `tmpfs` 内存卷 + `holder` + 完全断网容器 `worker`（`--network none`、只读根文件系统、`1 CPU / 192 MB / 48 PID`）→ `exporter` 只读导出 → 宿主机 Host Oracle 独立裁决哈希与退出码 → 按 `io.aegispi.stage3.installation` 标签清零全部资源（硬红线 `0/0/0`）。

### 3. Week 2 强杀测试后的资源回收

`npm run test:week2`、`node tests/week2/run-all.ts`、单独运行 V03 或 V01/V06 浏览器用例，以及 Stage 3 和 Linux CI，均使用同一个回收逻辑。每轮给作业容器、只读导出器和输出卷加上唯一的 `io.aegispi.test.week2-run` 标签。恢复断言与证据采集结束后，按该标签先删容器，再删卷，再复查。查询失败或复查仍有资源会使入口以非零状态退出。Week 2 总入口将结果写入 `week2-summary.json` 的 `dockerCleanup` 字段。

用 `node tests/week2/run-docker-lifecycle.ts` 验证资源归属、删除失败和重试。此前无标签的残留需要按确认过的容器 ID 和卷名定向回收。Docker 镜像可继续用于后续测试。

---

## 四、临时数据目录与磁盘介质约定

- 大部分脚本在系统临时目录下创建合成数据。仅对明确解析参数的脚本使用 `--data-dir`、`--evidence-dir`、`--keep-data`。始终传入全新隔离目录，禁止使用正式 Vault 或日常宿主目录。
- 总审建议显式传入本轮独立证据目录。默认目录可能含截图、数据库和临时配置。异常退出或证据位于数据目录内时可能保留现场。不要按临时目录前缀批量删除。
- 记录性能时注明介质和并发负载。治理库同步写入对磁盘等待敏感。计时用 `performance.now()`，业务到期时间使用产品时钟或显式注入时间。

---

## 五、常用运行命令（Windows & Linux 锁定 Node `22.23.5`）

Windows 若存在锁定路径 `D:\AegisPi\tools\node-v22.23.5\node.exe` 优先显式调用；Linux / WSL / CI 直接使用同版本 `node`。

```powershell
$NODE = "D:\AegisPi\tools\node-v22.23.5\node.exe"

# 1. 静态门禁（分层边界、锁文件完整性、冻结路径）与 SDK 金丝雀
& $NODE tests/stage3/run-all.ts --check-foundation
npm run test:sdk-compat

# 2. v3 核心与 v3.1 专项套件 + 三合一评测（CI 替身）
& $NODE tests/v3/run-v31-model-reload.ts
& $NODE tests/v3/run-capture-batch.ts
& $NODE tests/v3/run-cognitive-pipeline.ts
& $NODE tests/v3/run-rss-and-briefing.ts
& $NODE tests/v3/run-radar-grok-sentinel.ts
& $NODE tests/v3/run-wiki-lint.ts
& $NODE tests/v3/run-inbox-e2e.ts
& $NODE tests/v3/run-inbox-e2e.ts --app-events
& $NODE tests/v3/bench-stream-projection.ts
npm run eval:cognitive-bench:ci

# 3. Week 2 Docker 生命周期回收验证（ADR-0009）
& $NODE tests/week2/run-docker-lifecycle.ts

# 4. 全量阶段三统一验收（8 静态门 + 49 阶段三套件 + 十分钟演示 + 8 历史回归）
& $NODE tests/stage3/run-all.ts --evidence-dir "$env:TEMP\aegis-stage3-evidence"
```

Linux / WSL 对应命令（同版本 Node `22.23.5`）：

```sh
npm run typecheck
npm run build --prefix web
node tests/stage3/run-all.ts --check-foundation
npm run test:sdk-compat
npm run eval:cognitive-bench:ci
node tests/v3/run-posix-management.ts
node tests/v3/run-v31-model-reload.ts
node tests/v3/run-inbox-e2e.ts --app-events
node tests/week2/run-docker-lifecycle.ts
```

## v4 M1 检索与披露

在仓库根目录按 [v4 锁定环境](../docs/v4/README.md)运行。Linux CI 分开运行历史 M0 与当前检出。历史引擎回放需要完整 Git 历史与 tar。
```sh
node tests/v4/run-vault-privacy.ts
node tests/v4/run-vault-ledger.ts
node tests/v4/run-wiki-migration.ts
node tests/v4/run-cognitive-disclosure.ts
node evals/v4-m1/run-k01.ts
node tests/v4/run-wiki-terms.ts
node tests/v4/run-wiki-window.ts
node tests/v4/run-archive-window.ts
node tests/v4/run-wiki-index.ts
node tests/v4/run-wiki-refresh.ts
node tests/v4/run-wiki-references.ts
node tests/v4/run-wiki-http.ts
node tests/v4/run-g05-browser-e2e.ts
node evals/v4-m1/run-dev.ts
node evals/v4-m1/bench-scale.ts
node evals/v4-m1/run-k06.ts --full
```

M1 审计回归使用合成数据。运行浏览器脚本前先执行 `npm run build --prefix web`。

- `run-wiki-index.ts` 在 A 页准入后、B 页检查时改变 A 页，覆盖删除、替换、读权失效、扫描拒绝与仅本地限制。检查候选补位、截断、索引滞后和可见版本。
- `run-g05-browser-e2e.ts` 从未选会话连续执行键盘操作，记录实际激活顺序及指针事件。单独延迟同源响应，检查跨搜索的旧定位、宿主拒绝后清屏、202 回执丢失后刷新零重发。移动端使用触控事件、200% 视口缩放和 20 条队列，返回时比对焦点与非零滚动位置。真人误点、卡点和真机体验不由自动化推断。

日常调试只运行 dev。`tests/v4/capture-g05-evidence.ts` 用于在同套合成数据、双视口（`1280×800` / `390×844`）与深浅主题下采集 34 张真实构建截图与零报错清单；`evals/v4-m1/bench-scale.ts` 用于测量 21/50/100/200 合成页的读写与索引开销。冻结候选后执行 `run-k06.ts --full`，标准输出为逐行 JSON，包含历史阶段、双预算、逐题差异及门禁结论。不得更新冻结快照。见 [M1 实测](../docs/v4/history/m1/M1-RESULTS.md) 与 [M1 最终交付报告](../docs/v4/M1-FINAL-REPORT.md)。
