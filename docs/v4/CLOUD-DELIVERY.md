# 云端交付记录 · M3 → M4 → 总审

**当前：M3、M4 和[独立集成总审](INTEGRATION-AUDIT.md)均已通过限定云端技术复核。** 受审产品 `98eb50db4d` 的[完整 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543) 10/10；最后说明与证据版的 HEAD、合测检出及新 CI 分列在 [Draft PR #3](https://github.com/NorthAdb/AegisPi/pull/3)，不沿用产品版绿灯。 这是开发分支的续跑入口，不是签收、合并或发布记录。工作分支 `codex/v4-m3-m4`；只向 `codex/v4` 发一个草稿 PR。禁止向默认分支 `v3` 或基础分支提交。保留全部候选及失败记录；只追加普通修复提交。

## 起点与复现

- 2026-12-13 UTC。新建独立 Linux 云端检出，`git clone --branch codex/v4 --single-branch --no-tags`。签收基线 `fe8f8232d09785f55d68a9df51518ed5129d9c50`，产品 `1527c37b5648b1d4595d96182fc11363ab2a5f6b`。远端同名开发分支此前不存在。
- `git status -sb` 初始干净；`git rev-parse --is-shallow-repository` = false；`git fetch origin codex/v4`、`git merge-base --is-ancestor fe8f823 FETCH_HEAD`、`git switch -c codex/v4-m3-m4 FETCH_HEAD`、`git merge-base --is-ancestor fe8f823 HEAD` 均退出 0。`git log --oneline fe8f823..FETCH_HEAD` 为空，HEAD 为签收 SHA。
- Node 22.23.5、npm 10.9.9、SQLite 3.54.1。基线 `npm ci --no-fund --no-audit`、`npm ci --prefix web --no-fund --no-audit`、`npm run build --prefix web` 退出 0，保留 Vite 大块警告。未改锁定依赖。
- 基线截图初试：`AEGIS_VISUAL_REVIEW=1 AEGISPI_BROWSER_EXE=/usr/bin/chromium node tests/v4/capture-g05-evidence.ts --out /tmp/aegis-m3-fe8f823/before --label before --strict` 退出 1，Linux 云容器拒绝抽象地址监听，宿主锁初始化报 EPERM，截图 NOT_RUN。不降级锁语义；在托管 CI 同版基线及候选复验。
- 续跑先 `git status -sb`、`git rev-parse HEAD`、`git log --reverse --oneline fe8f823..HEAD`、`git diff --stat fe8f823..HEAD`，对照已有草稿和以下阶段记录。重复执行不得覆盖人工改动、旧证据或再建分支。

## 开工时的计划和状态（2026-12-13，非当前结论）

以下保存按当时进度写下的原始记录，后续结果以文末同版证据和总审为准。

1. [M3 结果与对账](M3-RESULTS.md)：[合成输入与固定预期](../../evals/v4-m3/acceptance-contract.json)先行。运行时、C1/C3、迁移、同源工作流、双入口与测试已接入。下一步：托管双端、浏览器及独立复核。能力有限时明确 NOT_RUN，不把替身、旧成绩或预期算成实测。
2. 在完整首个 M3 候选 SHA 上固定首测和 CI，独立按原契约复核 R01–R06 及 G01–G06。逐项记录复现、影响、修复与复测。所有关键行为有实证后才记录技术放行。
3. M4 暂未开始：先登记 H01–H05 独立预期，再实现显式关注、来源演进、复查、隔离恢复与价值记录，按同样方法审计。
4. M0–M4 总审、干净检出双端复跑、贯穿演示、回退与合并建议均 NOT_RUN。候选保留草稿，不代替项目负责人正式签收。真实模型、真实服务、自然任务收益与真人观感均 NOT_RUN。

**回退原则。** 保留权威治理记录、限制、撤权、原典及配对库，先关闭新入口。不得将升级库交给不识别新限制的旧进程或直接降版本。历史复现实验使用隔离合成副本。

## 首次远端续跑点 · [Draft PR #3](https://github.com/NorthAdb/AegisPi/pull/3)

- `e59df086fc55bb8245534d21f7b88b6c27e06ed7`：生产实现前登记 R01–R06 的 32 组必测输入和对账约定。基线已核实，GitHub 与云端树相同。
- `37000e3157a253807488f22093f6a96c979ff12e`：只更新非冻结当前目标版本及匹配输出。首轮 v22 实际值与预期 v23 不符，见阶段记录。
- `7e2ff12360f9fa5cc0abbfd68227a6883ecf9e68`：v23 任务、步骤与快照，宿主 reserveBudget 同事务关联。存储回归通过但未替代整机验证。这一组提交只供恢复，非首轮可交付候选。

- `163375c867b1c048ff5590e9990028f564cd20f1`：记录存储初测；预登记与该检查点的历史 CI 分别为 [49114561054](https://github.com/NorthAdb/AegisPi/actions/runs/49114561054) 与 [49115339608](https://github.com/NorthAdb/AegisPi/actions/runs/49115339608)，各 4/4，实际检出分别为 `82f266406f806fb27e307e6729fb9c6a67e6a3a4`、`49ecbcede22afbff5261b68c07b733b0adcd146a`。都不是完整 M3 候选。
- `d4e11402aa4511086e5fae6579fadacb67335c06`：限定本地原典、网页与 C3 原文引用。
- `f5bed753b4bee17c8eaf7615d695db79042d5185`：Pi 独立任务、宿主检查点和物理出口、HTTP 与适配器测试。
- `d331f02e3108c2e0ba2859ea9819d21db851a9ef`：R03 中断和 R06 独立 E06 复验。
- `3f8871eef9fcf775bf93de2685b1fed0e14d1a29`：双入口、任务回看、只读报告和浏览器矩阵。
- `d45aa1b82505c2497bb21a49d885490210cfc832` → `0eb83c94653c41873c3170a94a830975e35fcede`：候选前保存原字节损坏红测，再修正快照完整性与校正账单展示。
- `91e85d6b91207643b0e7cc8db3281431a07225da`：实际同源矩阵与证据整理器。每个命令单独记录退出码、平台与条件；强制门禁失败时仍留存本次结果。
- [M3 使用与 HTTP](M3-USER-GUIDE.md)；[详细测试和未运行项](M3-RESULTS.md)。首轮固定 SHA 后核对分支头与 Actions 实际检出树，保留最初结果，随后由未参与实现者依原契约独立复核。

## 首候选审计与续跑

- 固定分支头 `6d6598a6662b9e2081a08b8adc995380f743de1b`，首轮 [49117368650](https://github.com/NorthAdb/AegisPi/actions/runs/49117368650)，检出 `19eb663b088337793cf13009ec40b2db41a86b3e`。历史 4/4；新 Linux 10/12，Windows 16/35；中文视觉未通过。未参与实现的独审与开发者分开复核。
- [审计发现、红测、修复提交、原始退出码与下一轮范围](M3-AUDIT.md)。到 `e70228e8` 为第二轮测试与代码变更，先保留独立审计结论再统一验证。等待托管环境结果时仍补核原文定位时间、旧页独立 E06。实际 Actions 的检出 SHA 须另行记录。

## 第二轮固定候选

`da225ad2cd98a1daea9eb597924d416955478f47`，tree `f33cc576595ae5bdb50292680ac4e172b013e908`，相对签收点 58 文件 +8371/-41。干净工作区，`git diff --check fe8f823...HEAD` 和受保护文件精确核对 0。与首候选相比 22 文件 +1747/-79。[Actions 49119550848](https://github.com/NorthAdb/AegisPi/actions/runs/49119550848) 检出 `820f5f99f7e0d50568d2644e54c35ca56a044395`，独立原脚本 Watchdog 双端各 30 对样本，Linux 增量 p95 14.24238 ms，Windows 14.1084 ms，额外模型请求均为 0，门槛未改。另有 13 个独审组件命令通过，不能替代待核全链路。续跑：查两端 M3 成绩和 PNG，复核 `tests/v4/run-m3-evidence.ts` 的时间边界及 `tests/v4/run-m3-isolation.ts` 的独立旧页覆盖。

## 第二轮结论与下一步

第二轮 6/8 作业通过。Linux 新命令 11/11 但旧截图字体探针全空；Windows 33/34，原 G05 触摸焦点超时且签收探针首项空。两端各 156 张真实生产 PNG 已核尺寸和 SHA；同源、断点及 R06 新页均通过。详情见 [M3 复核表](M3-AUDIT.md#第二轮退回--2026-12-13-utc) 和 [精简实测](evidence/M3/retest-49119550848.json)。第三轮补测旧页、冻结评估时间、侧栏预算、触控焦点与真实可见详情字形。下一步检查同一检出全量门禁、独立复验与图证，只有技术放行才开始 M4。

### 第三轮退回与第四轮复验入口

固定 `87cb9bc4e1f59e6c14347ff31fc3a339263017d1`，与签收点相比 64 文件、40 个独立提交。重新获取远端历史，祖先、树、`git diff --exit-code` 与保护文件一致。实际 [运行 49121204884](https://github.com/NorthAdb/AegisPi/actions/runs/49121204884) 检出 `3450f51bccf898f400fbc223f18861e42b6c4c2f`，作业 7/8。历史四项成功、Watchdog 双端通过；Linux 16/16、Windows 35/40。[全部 56 项命令与状态](evidence/M3/retest-49121204884.json)、[定位与处置](M3-AUDIT.md#第三轮冻结核验时点与预算复验)。保留第三轮 Windows 签收/候选相同的移动焦点演示失败和配置保存异常。

下一轮核对：`node tests/v4/run-m3-browser.ts` 的 24 格、6 次预算核对和草稿；`node tests/v4/run-g05-browser-e2e.ts`、`node tests/v4/run-m3-touch.ts` 在同一机器两个检出的实际键盘焦点；`node tests/stage3/run-r08c-web.ts` 原时限；`node tests/v4/run-m3-ci.ts --baseline ../signed-m2 --out ../new-m3-evidence` 全量及独立审查。新 Windows 系统探针可能预热解释器，不等于冷启动已验证。未放行 M3，没有提前改动 M4。

### 第四轮退回与第五轮入口

第四轮 `ac8be2894d53b6e597bb5bfb00f97b5522f11993`，签收起 47 个独立提交；重新只读获取远端提交，树 `073a42c16dee0facafcdaa005a837dfc2a5d3643` 和本地一致，基线仍是 `fe8f8232`。[49123015435](https://github.com/NorthAdb/AegisPi/actions/runs/49123015435) 6/8。A15 两端均过，但 Windows 35/40，且 Linux 30 对 Watchdog p95 25.029128 > 20 ms。[保留 56 个命令和逐对样本](evidence/M3/retest-49123015435.json)，[A16 独审和失败定位](M3-AUDIT.md#第四轮ui-对账windows-条件与独立性能复核)。

- `7715a3a0` 先存 A16 失败，`622887f0` 和 `9b0fcbd5` 两轮修复。固定新增六组 72 个检查；独审另有 [100 组输入及初测](evidence/M3/A16-independent-scope.json) 和 `node tests/v4/run-m3-scope-audit.ts` 重放。真实前端首行核对项目范围。临时合成浏览器结果和持久宿主成绩分列。
- 本地云端：`node tests/v4/run-m3-scope-audit.ts`、同目录 `run-m3-evidence.ts`、`run-m3-storage.ts`、`run-m3-adapter.ts`、`run-m2-evidence.ts`、`run-m2-provenance.ts`、`node tests/stage3/run-all.ts --check-foundation`、`npm run typecheck`、`npm run typecheck --prefix web`、`git diff --check` 均 0，原 G05、R08C、Watchdog 未改。宿主与操作系统依赖项一律复验，不能以本地组件替代。
- `58402abb` 加签收 Watchdog 对照，两个检出都保留结果；`82dd0ee5` 加 Windows 独立系统及触控实测，浏览器原始时序与新增异常控制分开。候选 R08C/G05 均不能豁免。具体命令看 [测试入口](../../tests/README.md)。
- 续跑：从本分支干净检出，按 [M3 结果](M3-RESULTS.md) 执行两套构建和 `node tests/v4/run-m3-ci.ts --baseline ../signed-m2 --out ../new-m3-evidence`。双端检查本轮的产品头、检出、独立原门禁与签收对照诊断，不把历史版本自己的失败记为成功。待同版独审、CI 和视觉通过，再写技术决定；M4 仍未启动。

补充移动焦点：`f4018230` 记录浏览器版本和动画后焦点，`cbea2778` 在真实动画完成后仅对未成功且用户未换焦点的情形补一次。`aed34085` 全程减少动画控制仍在 20s 超时，`9e992b7a` 对窄屏下的继承 visibility 过渡作局部修复。原控制、`--guards` 和 `--reduced` 在 Chrome 151 合成传输预检均 0；不替代签收、候选、Edge、Chrome 操作系统实测。

### 第五轮退回与第六轮复核

固定 `66607be4951ba57ee4ef93f1865155259ea04169`，签收后 64 个提交。重新获取远端历史，树和祖先一致。真实 [运行 49125877914](https://github.com/NorthAdb/AegisPi/actions/runs/49125877914) 检出 `620d8712c90b6dff9664e304914ee562b6bad7e2`，7/8 作业。Linux 19/19。Windows 主命令 46/48，其中候选 44/44，未通过的两条是签收旧版本的 Chrome 焦点对照。另有 4 个单列的旧版诊断 1 成功 3 失败。原始时间、减动状态、触摸轨迹和实际结论见 [第五轮证据](evidence/M3/retest-49125877914.json)，不将旧失败重记为 PASS。签收和候选 R08C 均退出 0。两端 G05 前后图与 M3 图各 156/156 SHA 和尺寸已核。独审 21 个组件调用及 100 个合成范围对照的定义见[独审记录](M3-AUDIT.md)。

`1fdf7261` 固定首轮 Chrome 红况，`136e7d3c` 保留原生两浏览器真实结果，四个签收/候选同机常规动画正控另为必过条件。原候选和既有四个作业的门禁不动。没有 M4 生产改动。

续跑：安装锁定的两套依赖，执行 `node tests/v4/run-m3-ci.ts --baseline ../signed-m2 --out ../new-m3-evidence`、独立双端 Watchdog 和历史作业。检查同一受审树，核对两种原生浏览器、减动及明示常规动画、所有单列旧版诊断、跨视图结算展示、G01–G06 和独立审计；未实证一律不得放行。

A15b：`1534f844` 先固定侧栏展示红测，`53108d2b` 在有挂账时仅补一次默认到期窗口后的快照。云 Linux `node tests/v4/run-m3-sidebar.ts` 采用独立合成日账与页面时钟，真实账本和浏览器控制另列。另复跑 `node tests/v4/run-m3-{storage,adapter,evidence,scope-audit}.ts`、`node tests/v4/run-m2-{evidence,provenance,recovery,compile-recovery}.ts`（花括号表示分别执行每条）、`npm run typecheck`、`node tests/stage3/run-all.ts --check-foundation`、`git diff --check` 与受保护文件差异各退出 0。

## 第六轮退回，保留真实失败

受审 `ab9d14389fb9851e36246d8b45a40fa71a80ff86`，合并检出 `b74c39542c8c4febd44433fc7a887ba7a5764b42`。[49128513549](https://github.com/NorthAdb/AegisPi/actions/runs/49128513549) 6/8；独审 21/21、额外 A15b 10/10 与 312 张原始截图复核均不能抵消两处硬红。Linux 候选/签收 Watchdog 31.325452 / 31.310634ms；Windows Server 2025 现行候选 R08C:137 失败，签收版其后通过。完整[初始记录](evidence/M3/retest-49128513549.json) 于 `b6a14268` 固定，见[证据、原因及限制](M3-AUDIT.md)。

`2f926779` 仅在新增作业固定受支持的 Windows Server 2022 x64，加入一次无敏前置探针并保留后置探针。原四作业和产品代码未改。不重置成绩，不豁免 25s 辅助进程上限，原始 30 对和 20ms 限额不变。第七轮须完整重跑双端，并复核候选、对照与独立审计依据。恢复：核对本分支、Draft PR #3 与最近 Actions 实际 checkout，按 M3 结果文档运行同版命令；M4 仍未开工。

## 第七轮：固定同一产品，保留两次失败

受审产品 `5fbf40e4bf46c13897534395284597fcaa55a33e`，PR 实跑 `276ebfce5f66418c88b0ae9bb7a8190e09451778`。原 [首次尝试](https://github.com/NorthAdb/AegisPi/actions/runs/49131303389/attempts/1) 6/8，前置 Windows 非业务进程检查与 Linux Watchdog 失败。工具链、产品和工作流不变，仅对上述两项 [同版定向复验](https://github.com/NorthAdb/AegisPi/actions/runs/49131303389/attempts/2)，7/8，Linux 通过、Windows 前置仍失败。两个系统的候选主程序测试均通过，不把系统准备失败混作程序失败，也不由此宣布 CI 通过。独立复核仍为退回。原始命令、日志、两次对照、系统准备和 [完整审核](M3-AUDIT.md) 均保留。

下一步不再重跑该版，仅在同一分支的补充 Windows 作业准备一次原生 .NET 程序集后再启动原全部门禁，包含原限时 25 秒的前后检查；不改变 Ubuntu、生产参数、采样、超时和历史契约。准备后通过也不宣称冷启动通过。待核实实际 PR 检出和每个作业后再作技术裁决，仍不启动 M4。

## 第八轮：Windows 系统准备已测，Linux Watchdog 超限退回

[运行 49136470293](https://github.com/NorthAdb/AegisPi/actions/runs/49136470293)，候选 `d750973e8964d3ba3d697d910724e5eeb03b7cdd`、合并检出 `3804336aa0bf3983f0bb5abc87873cfe5b22cb47`，7/8。Windows 主 51/51、准备和原 25s 前后各两次均成功，Windows Watchdog 9.130600ms。Linux 主 20/20，Ubuntu 26.04 独立 Watchdog 候选 35.940194ms、签收 30.041058ms，均超过 20ms、退出 1。[两次原始 30 对及双端完整检查](evidence/M3/retest-49136470293.json)，[独审与运行边界](M3-AUDIT.md)。本版未放行，不再对本版重试。

续跑：只切换新增 Watchdog 作业的 Linux 代际，Windows、生产、测试、历史作业与阈值不改。完整历史下运行 `node tests/stage3/run-watchdog.ts`，再在同机签收检出依原工作流复核；同时核对新检出的全部 CI、原 20/51 条命令、7 项签收诊断及独审结论。核对本文件与分支最新 HEAD 后再继续，M4 尚未开始。

## 第九轮：在固定系统版本上完成技术复核，进入 M4

M3 产品 `1c6623cbf703653dd3463a0ac1ad6aed0aef475f`，PR 临时检出 `a063b04676eb15ca20aaec5152146a6e100a47ff`，独立复核记录 `d6093276985b527ceafb483d415f30c9ce16ee36`。[Actions 49138849374](https://github.com/NorthAdb/AegisPi/actions/runs/49138849374) 第九轮首跑 8/8。第七轮首跑及定向重跑、第八轮原始失败均保留。相较第八轮，仅将新增单独 Watchdog 的 Linux 镜像标签改为 `ubuntu-24.04`（实测 `20261129.29.1`），原四作业与研究主作业继续使用 `ubuntu-latest`（本轮 26.04 `20261129.15.1`）。不改脚本、阈值或抽样，不据此宣称 26.04 的 Watchdog 时延问题已解决。 Windows 指 GitHub 托管 Windows Server 2022 x64 `20261207.389.1`。原生框架单次准备 25,207ms（上限 90s），再实测独立 25s 探针前后各两次，不能宣称冷启动通过。Windows 2025 的间歇失败未认定修复。独立入口 R08C 候选 96,811ms、签收 94,888ms 都退出 0；Windows 完整 `tests/stage3/run-all.ts` **NOT_RUN**，该总控给 R08C 的 90s 外限另有超时风险，不能把直接脚本通过外推至整套。保留签收检出减动下的 6 处焦点失败；候选双浏览器原生触控、G05、补偿和不抢焦、常规动画正控均通过。 其余环境限制、保留的签收基线失败、测试矩阵和旧证据见 [阶段结果](M3-RESULTS.md#m3-release) 与 [阶段审计](M3-AUDIT.md)。技术判断限于本版，不是发布或正式签收。

续跑：从本分支重新进行包含完整 Git 历史的干净检出，核对上述祖先、受审产品和审计提交，再按交接单第六节和 [M4 契约](DEVELOPMENT.md#m4) 固定 H01～H05 与集成预期，先验证旧版调度、提醒和普通去重的现状，再改生产路径。以当前实际 v23 开始下一次迁移，保留受审版历史断言。继续跟进最后一次文档推送的 CI，不借用旧候选成绩。

## M4 开工与续跑

M3 放行 `e04c1c9c5c68ad38ec50216257be35290ea87500`；文档推送另触发 [49141502664](https://github.com/NorthAdb/AegisPi/actions/runs/49141502664)，与受审版实跑分开确认。当前从同一任务分支全历史干净检出，独立期望 `dd5d66344349bd084b302ceef85ef77be0e1d51e` 固定 7+7+6+5+6 组，先复现普通去重、提醒键及引用与数值真值的差异；见 [登记和命令](M4-RESULTS.md)。

下一步：精确更新当前版本断言并独立提交；从 v23 继续增量迁移，沿用雷达调度、显式授权、原物理预算与待办；补齐原话核验、来源追溯和同源入口。保留预登记与旧失败，未实测的不判通过。按 M4 结果文件的命令分别复验，首个可交付候选须固定普通 SHA 后再审。

## M4 首个候选：退回修复

[首次 49145873559](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559) 受审 `9025483cafbe59b4a1c6b1d82082ef134a26af81`，实际检出 `15f43a367e7906472cc72b7e75f4596e2fefc394`；6/10。原四项、M3 Linux 和 Windows Watchdog 均通过。M3 Windows 仅原 R08C 保存设置失败，实际保留 26,458 ms 退出 1。Linux Watchdog 超 20 ms。两个新矩阵都在总审第 4 帧后中断：签收的 M2 合法 Diff 附原始脚注，演示脚本误按裸行比较。详见 [逐项记录](M4-RESULTS.md)、[首次回执](evidence/M4/retest-49145873559.json) 和 [截图清单](evidence/M4/visual-9025483caf.json)。

续跑：先独立重放同版冲突与范围、跨指标提醒、旧授权待办可见性、慢请求与调度、短屏键盘和夜间说明；保留失败输入，按层修正。审批内容、冲突副本及回读引文应由合成输入和真实来源锚点独立复算。重建 web，执行 [M4 入口](../../tests/README.md) 和全量旧新工作流。所有判断以新受审版本结果为准，不重试抽取这次的偶然好成绩。

### M4 复验准备 · 2026-12-13 UTC

首版 [9025483caf / 49145873559](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559) 退回，未重跑。首轮异常及修复逐项见 [M4-AUDIT](M4-AUDIT.md)，[实测和原件](M4-RESULTS.md) 保持该时点的 6/10。已在云端合成数据上重验治理、陈述、跨指标与相邻反例；真实双端、自动化 UI、恢复与独立复审以新 SHA 为准。

下一步：核对草稿 PR 最新 head、实际 merge 测试树及同轮 10 项；按[测试说明](../../tests/README.md)复跑。先查 `node tests/v4/run-v4-integration.ts --views`、`node tests/stage3/run-watchdog.ts`、`node tests/stage3/run-r08c-web.ts`，并完整保留原历史、M3 和 M4 的每一项。不能用签收对照、旧绿灯或模块测试解除新失败。仅在独审同意后转入独立的跨阶段总审。

### M4 第二候选退回与下一步 · 2026-12-14 UTC

草稿分支 `dd7eb316d466f8fd6b3fb4e40e1208184c941cae`，实测 `5bf9a32e377e8a1bfe0ef32aa0d56eee72ed3cf2`。[初测](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/attempts/1) 8/10：Linux Watchdog 候选超限、同机签收未到计时；Windows M3 签收截图缺 20 张。[两个失败作业同 SHA 复验](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/attempts/2) 9/10：Windows 补测 51/51 命令、156/156 图；Linux 候选通过，但签收版增量 20.975178 ms > 20。第二候选不再重跑；[原始记录](M4-RESULTS.md)与[独审和计时干扰对照](M4-AUDIT.md)各自保留。

下一检出只做已复核的同机双树先安装、各固定静置 10 秒与整体计数记录，再全跑 10 项。先按 `node tests/stage3/run-watchdog.ts` 在同一 runner 独立核对两次进程的实际退出与分位数；复核最新合测 SHA、两端四包、原 107 步及新反例，作出独立 M4 阶段决定前不进入总审。无合并、标签或正式签收。


## M4 技术通过，转入独立集成总审 · 2026-12-14 UTC

[阶段决定与未覆盖项](M4-RESULTS.md#m4-release) · [独立复审](M4-AUDIT.md#m4-audit-result)。当前受审产品 `98eb50db4dedbf38484e143cb363d8633c1bf106`，PR 实测 `65061e804017318c7abe5456c53602b2f90f8de7`，树 `bb251fbe118f0de0c542914451681b6c4a9c39cc`，[Actions 49200490543](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543) 10/10。原有四项 107/107 步，双端 M3/M4 业务与回归入口 109/109，独立三次 Watchdog 均达标，四包 816/816 图。前两版的失败、六个旧焦点诊断及旧字体读数缺失保留，不与本阶段判断混用。

下一步：在上述产品的干净检出分别安装根和 web 锁定依赖，交叉复核三段差异及新旧门禁。用 [总演练](../../tests/v4/run-v4-integration.ts) 的 `--views` 对照实际宿主原始收据、库与磁盘、同源前端证据。总审另立决定，未合并，未签收。

## 集成技术复审完成 · 2026-12-14 UTC

[总审、同批八步演示、审计比较、迁移和安全停用](INTEGRATION-AUDIT.md)。M3 放行文档的独立 [49141502664](https://github.com/NorthAdb/AegisPi/actions/runs/49141502664) 八项通过。M4 [放行记录](https://github.com/NorthAdb/AegisPi/commit/804d711d2fd133d44013c53d885b50d3a727aeff) 单独保存后，在受审产品 `98eb50db4dedbf38484e143cb363d8633c1bf106` 对应的完整历史干净树上做总审。独立复核 148 份提交树、三段差异、同批合成演示、补充 Lumen 对照和四个官方包。实际合测 `65061e804017318c7abe5456c53602b2f90f8de7`，109 个强制命令全过，816/816 图已核。签收版六个历史焦点失败、此前退回、受限云壳的锁失败、真实使用缺口均保留。

下一步仅复核 [Draft PR #3](https://github.com/NorthAdb/AegisPi/pull/3) 的最终提交及另一次 Actions，不将确认结果再写回触发循环。完整历史下执行 `git status -sb`、`git log --reverse --oneline 98eb50db4d..HEAD`、`git diff --check fe8f8232...HEAD`、`git diff --stat fe8f8232...HEAD`、`git diff --exit-code 98eb50db4d HEAD -- . ':!docs/v4' ':!tests/README.md'`。核对目标仍为 `codex/v4`，受审产品后仅文档、合成图与证据。新 HEAD 任何硬失败均须报告并暂停合并建议，先核实原始日志，不拼接旧成绩或反复抽跑。未合并、未签收、未发布。
