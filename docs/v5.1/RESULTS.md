# v5.1 开发与验证记录

[发行准备](#release-prep) · [归档任务书](archive/V5.1-IMPLEMENTATION.md) · [矩阵](archive/V5.1-ACCEPTANCE.md) · [决策](../adr/0037-v51-evidence.md)

**最新结论见[最终交付审查](#delivery)。** 可追溯[跨账户复核](#windows-close)、[跨文件复验](#final-review)、[真实首轮](#s5)、[工程验收](#s4)和[历史候选](#candidate03)。下列各批描述当时的提交、授权和实测状态，较早的待测或零费用记录只限原时点。

**B00 开始时**　仅本地开发。未接入正式资料，未授权真实模型费用，实际支出 0。没有消费留出题、推送、CI 或发行。本轮证据根为仓库外 `v51-implementation`。每批用 Git 提交、测试时的源码树及构建身份关联，追加记录不覆盖首败。英文 PASS 只适用于表中实际范围。

## B00 · Windows 基线

- 本地主线规划提交 `46a6ae0032bd43eb32e31d7fe9d5df11ad1749e3`，树 `5b7a4704a7227474dcac3fd75ccdb6a5223ba6b7`。从干净提交建立 `codex/v5.1.0`。源码子树和两套清单、锁与 v5.0.0 相同。宿主 `checkProgram()` 成功，`buildIdentity()` 为 `f17d957c9db7813b844b2e500acf2f7daa943a55e9b7c0e4a2aa756cd0be2947`。
- Windows，Node 22.23.5、SQLite 3.54.1、npm 10.9.9、Pi 六直接依赖和 pi-schema 1.12.0、Edge 159.0.4402.78、Python 3.12.9、javac 21.0.10、Git 2.54.0.windows.1、Docker CLI 29.9.2。未检查 Docker 引擎。起步 D 盘空余 421 GiB，物理内存约 8 GiB 可用。只用独立临时浏览器和合成目录。
- `B00/status.log` 与同名分项日志。独立完整检出中依次运行 [E01 八条](archive/V5.1-ACCEPTANCE.md#execution) 及 `node tests/runtime/sdk-compat.ts`，退出均为 0。quick 3/3，M0 1/1。只验证实际选择范围，非全部工程回归。
- `B00/extra01` 的 status 和编号日志。依次运行 node 加下列入口。1 项目存储、2 安装、3 首发、4 流恢复、5 原生文件、7 线协议均退出 0。6 见下。新增两项基线脚本接入 v5-ci，`node tests/check-infrastructure.ts` 复验退出 0，含首个子项失败及后续未运行判定。

| 设计 | 实验、结果与下一步 |
|---|---|
| D01 | `node tests/browser/launch-boundary.ts`，launch01 退出 0。独立服务收到同主机另一端口的合成 Cookie。关闭原服务再接管其端口也收到。不能用 HTTP Cookie、固定端口或 URL 参数建立 C4。另见 `tests/runtime/first-chat-recovery.ts` 的错实例、过期、跨源拒绝与进程退出 73 后核查 |
| D02 | 同一浏览器用服务端事件驱动隐藏页响应，19.1 秒内 6 次，最大间隔 3022 ms，关闭至服务端断开 341 ms。仅原型测量。未证明长期后台节流、冻结、关机、宿主停派或进程回收 |
| D03 | `node tests/runtime/work-baseline.ts` 首次 work01 退出 1，未仿照产品传 capture，PowerShell 归一为 1。按实际调用修正后 work02 退出 0。监督下原程序 7，追加版本查询后 0。Pi NodeExecutionEnv 独立参数 7。缩进修复前后去空白相同，退出 1 → 0。禁止字节码时无缓存，恢复默认生成。直接参数实验不提供产品授权。另有 `evals/v5-m6/files.ts` 45 次写入与取消断言 |
| D04 | `tests/runtime/stream-recovery.ts` 三处进程中断，独立替身逐处统计 2 次请求、1 次消费、0 次邮件，重开取到原结果。另有 `evals/v5-m1/wire.ts`。models、harness stream 和 durable 默认追加均为 0。不能证明异常期间允许自动重发 |
| D05 | `tests/governance/project-store.ts` 对照旧版本拒绝、修订及撤销来源。work02 另验 6000 可用、6001 与失权拒绝 |
| D06 | work02 在空白 Git 仓库创建索引 42 与工作区 43，读后字节不变。旧前像不匹配。未向任意仓库开放 Git 或写回 |
| D07 | `tests/governance/installation.ts` 核格式 5000、7 类错误清单、3 处中断和错配。只还原双库离线副本。文件正文与配置不在其中，未引入额外历史存储 |

**首败**　`node evals/v5-m6/projects.ts` 在带点的隐藏验证目录下收到 409 directory_changed，extra01/6 退出 1。项目目录位于检出内，保持原保护，在普通检出用同一源码、合成目录单独复验。真实 Python 原提示及补充边界分别保留，未启动 LIVE01–09。

**实施顺序**　按[依赖表](archive/V5.1-IMPLEMENTATION.md#batches)执行。只读查询可推进。认证、发起页归属、命令解释、自动重试、记忆写入和历史写回按 [0037](../adr/0037-v51-evidence.md) 各自保留未证实限制。原生 Linux、WSL、长时存活、付费和最终候选均未验。撤回实验时一同撤回相应选择和自检，产品行为未改变。

**B00 复验**　基线实验提交 `0c0c6a1`。extra02 在普通检出串行 `npm run typecheck` 与 `node evals/v5-m6/projects.ts` 均退出 0。内含实际 7/7/0、未声明零启动、无关编辑拒绝、T2-B–G、空格路径、缓存阻断、两处终态故障、丢回执和撤权。没有 NOT_RUN。没有复用此前的实例。本次已另获 [0038](../adr/0038-local-desktop.md) 的两项限定安全授权，仍须按实测开放。

## B01 · 任务事实

基于 `0c0c6a1` 的 Windows 普通隔离检出，构建 `29b66ffdccd95f579cbc4fae1fbc2f5c69b59d222dd8b72e3647397539f3d887`，与开发检出独立复算一致。同 B00 工具链。B01/r01/1–9.log 和 status.log 分列以下命令，退出均为 0。

1. `node tests/governance/task-facts.ts` 在 query_only 下查原受理，验证错主体、跨会话、混合输入、冲突键、缺行、歧义和失权。
2. `node evals/v5-m6/projects.ts --iterative-only` 从实际 HTTP 请求查询两次。独立替身计数保持 12，文件启动标记保持 3，四条 Shell 回执含 7/7/0 及独立查询，三次编辑、关联前项、预算行数和磁盘一致。只选迭代场景，默认 CI 仍运行全部。
3. `npm run typecheck`、`npm run build --prefix web`、`node tests/check-infrastructure.ts`、`node tests/suites/regression.ts --check-foundation`、`node tests/runtime/first-chat-recovery.ts`、`node tests/runtime/stream-recovery.ts`、`node tests/governance/usage.ts`。

原消息按主体、运行代、会话和原键检索。运行中的多输入合并核算。账本笔数仅表示关联预留，送达无独立回执时显示未知。工具完成钩子之前中断可能只有项目级未决记录，不能据此判定无影响。界面按会话与查询代次丢弃过时响应。尚需浏览器故障与断线联调、忙锁、迟到用量和跨平台复核。撤回新视图不会改写原回执。尚未进入最终验收。

## B02 · 桌面认证与准备检查

基于 `9def106`，Windows，构建 `208b530ecf46eba5e175eea14162260b8259f6aeafa63cbf4d5cd98c05fd98ab`（r02、r03）。B02/compile01 首次类型检查失败，改用 Headers.forEach。r01 的 Edge 已自动进入主页，测试等待中间页超时。改为从空白页核最终状态和签发数。r02 检查准备状态遭 403，原因是测试的第二个服务未配操作员设置。复用原合成设置，保留权限要求。

- r02 的 `node tests/governance/desktop-device.ts`、`node tests/check-infrastructure.ts`、`npm run typecheck`、`npm run build --prefix web`、`node tests/suites/regression.ts --check-foundation` 均退出 0。设备签名覆盖并发只消费一次、错钥、过期、未登记、锁定、移除和重开。
- r03 的 `node tests/browser/desktop.ts`、`node tests/governance/installation.ts`、`node tests/runtime/operations.ts --evidence-dir <r03/ops>` 退出 0。真实 Edge 从专用启动请求走独立 TLS，核错根拒绝、手工登记、旧请求拒绝、原会话到期后免口令、准备检查、注销锁定、重新配对、移除后旧会话 401。独立查库核三次签发及零预留。安装拒绝七类变体与三处中断。管理专项只向临时路径创建快捷方式，重复和错误目录拒绝。保留原登录、停止、备份与恢复路径。

### 仅供开发验证的启动方法

已初始化且检查匹配的本机单用户目录可用 `node scripts/create-desktop.ts <数据目录> <快捷方式目录> [端口]`。Windows 生成 lnk，Linux 生成 desktop。目标须未占用。使用创建时的 Node 和检出。首次登录、退出锁定、移除或本机设备丢失后，先确认数据根，在独立浏览器窗口用本机控制台口令登记。仅适用于已核验本机端口、独立浏览器、强随机管理凭据。每次双击仅有 30 秒完成兑换。失败请关闭专用窗口，按原管理脚本检查实例并手工登录。设置中的准备检查不调用模型。备份及恢复无独立证据时显示未知。

浏览器测试由夹具接管最终拉起动作并使用临时用户目录。尚未验证实际桌面双击、跨操作系统账号、宿主冷启留存、旧浏览器占用同一配置、专用配置丢失、原生 Linux 与桌面级端口重占。Linux 临时凭据更换须重配。不得计为 E03 全量通过。回退前先移除设备、关闭专用浏览器并停止服务，手工登录可继续使用。

r03 的 `node tests/browser/settings-refresh.ts`、`npm run typecheck` 退出 0。另核过期重新登录、注销与重开、迟到响应丢弃和切换后草稿。

## B03 · 任务发起页与权限收窄

基于 `95ccda2`，Windows / Edge，r02 构建 `dd6d54c63c145b992438b0f44571ee957edac628c824b5ebb3db90c52b283844`。提交独有随机凭据仅由页面与宿主内存持有。宿主每约 2.5 秒发一个新挑战，过期仍为 15 秒。断开已发现即收回，旧目录查询不能续约。普通页面只刷新回执。撤全按项目版本、主体和该目录原有许可 ID 在同一事务执行，背景记录单独管理。桌面会话退出后指引重新打开。

- B03/r01 的 `npm run typecheck`、`npm run build --prefix web`、`node tests/suites/regression.ts --check-foundation`、`node tests/governance/project-http.ts`、`node tests/browser/desktop.ts` 退出 0。首次 `node evals/v5-m6/host.ts --browser` 退出 1。原页面读取测试摘要依赖成功续期，剥离续期后只能看到普通回执。改为短期只读展示，同主体和会话仍核授权，终态不再续租。
- r02 重跑浏览器、类型、foundation、project-http 均退出 0，前端与 r01 相同。实际授权时四种能力可用，终态收回。独立核对金额边界、工具退出和测试原件。另一标签同键未重复受理、错误证明不能关停。发起页隐藏 18072 ms 仍可工作，关闭后 115 ms 观测许可丢失，再等 16 秒无派发。实际启动后停止只留一次标记，丢受理响应保留单键与草稿，撤销一组许可不影响另一组。
- 尚需异常杀浏览器、冻结和睡眠、跨平台上界与长任务验证。模式状态栏与全局导航在 B08 联调。回退须终止进行中的可信任务，恢复可见页续期，已撤销许可不恢复。

## B04 · 直接程序参数与 Python 复验

基于 `731b79f`，Windows 构建 `8436822403ca4a333b065145e61358bec63d24d9db699afe47ff4af6f737698a`。原 shell 入口可传单一程序名和独立 args，支持 Node、Python、Java 与 javac，按受控环境解析，不经 Shell 展开。原命令形式仍可用。验证身份核对实际路径、文件元数据、逐项参数、环境与授权，重复检查沿用原回执。执行仍由同一 Job 或进程组监督。Python 默认禁写字节码。对可可靠分辨的 Python 单行语句块，改变嵌套才计入有效缩进修改。多行字符串、续行、制表缩进等保守拒绝，仅属关联线索。

B04/r01 串行 `node evals/v5-m6/files.ts`、`node evals/v5-m6/projects.ts --python-only`、`npm run typecheck`、`node tests/suites/regression.ts --check-foundation`、`node evals/v5-m6/repair.ts`、`node evals/v5-m6/projects.ts --iterative-only` 均退出 0。实际磁盘和子进程核对空格路径、原始 CSV 不变、独立复算 12、缩进语法错误退出 1 后按原参数退出 0 输出 42、文字参数不展开、虚拟环境与模块导入。主动恢复缓存写入仍触发未决保护。文件改写和取消、两轮中断、迭代复验分别覆盖。CI 默认不选子集。

尚未取真实模型样本。没有 LIVE01 成绩，不能据此解除发行阻塞。回退时停用参数形式并恢复旧环境策略，已有未决写入继续逐一核实，不转换回执。

**B04 补验**　提交 `bbace2c` 导出到隔离的 WSL Ubuntu 24.04，Node 22.23.5、SQLite 3.54.1、npm 10.9.9、Python 3.12.3。wsl01、wsl02 离线安装失败。旧实验缓存缺 Pi 1.12.0，首次补齐又遇到重复内容。按锁中 106 项校验 105 个独立内容摘要后，wsl03 的 `npm ci --offline --no-audit --no-fund`、构建核对、files、projects --python-only、repair 以及 `node tests/runtime/posix-management.ts` 均退出 0。与 Windows 构建摘要一致。无系统安装。WSL 启动曾提示用户 systemd 会话不可用，验证从干净环境直接执行。这不是原生 Linux 或图形桌面成绩。

## B05 · 受理恢复与模型设置

基于 `bbace2c`，Windows 构建 `359510c52d7bebd9e714455031885434475fecb844dd648f7379ca241c444dd3`。首条消息未确认后可查看原任务。已记录的命令显示核实状态、关联预留和未确认费用。切换模型接收方会清除表单里的凭据和同意选择，展示需要复核的范围。设置分列生效项、保存、验证和费用。最近验证时间仅表示本次设置会话收到成功回复与结算的时间。

B05/r01 全部退出 0。依次为 `npm run build --prefix web`、`node tests/browser/settings-refresh.ts`、`node tests/runtime/first-chat-recovery.ts`、`node tests/runtime/model-reload.ts`、`node tests/governance/late-usage.ts`、`node tests/runtime/stream-recovery.ts`、`node tests/governance/task-facts.ts`、`npm run typecheck`。合成凭据反例覆盖错误反馈、接收方变化、空搜索与零计费，另查首条接纳、在途重启、迟到用量与工具提交前中断。

未改 0020。宿主现有路径在物理派发后禁止复用原预留，透传层 maxRetries 为 0。自动追加请求与纯文本续写需限定授权和逐笔证明，未开放。撤回本批界面不改变原记录、账本或发送策略。

## B06 · 明示记录与纠正

基于 `1f3a65a`，Windows 最终增量构建 `d3f70d8b38d3a5cbac05fca8bc2da81c69c930ab1af52985720bb2cf11641507`。从当前会话本人已接纳的消息提取建议。保存、纠正与撤销按项目和当前版本核对，偏好使用 Persona 版本。仅分析与可信本机不走自动记录。暂时所有写入仍需用户确认，撤回本批入口保留原有项目历史和偏好。

B06/r01 记录治理、基础设施、类型、前端构建、project-store、project-disclosure、source-replay 和 foundation 退出 0。r02 浏览器首次在窄视口找不到会话入口，r03 在 1280 宽度通过。补查旧内容和名称后 r04 的 `node tests/governance/learning-note.ts`、`node tests/browser/learning-note.ts`、foundation 和类型检查均退出 0。Edge 经两次合成消息实测学习进度、修订、刷新及撤销，两次物理替身请求，保存和撤销没有额外请求。窄屏另验。未验自动写入、真实模型与自然跨周。

## B07 · 当前文件审阅

基于 `c878709`，Windows 构建 `cb9f4a20854e572d869b219bba6af19a29925417995a0284a5105d18cc1f5258`。从对话的受管目录进入，先按会话、项目关系、许可、文件身份与版本核实最多两份普通文本。CSV 只展示单元格，Markdown 复用对话渲染，其他文本按原文。两份当前文件可逐行比较，超过计算限额分开查看。隐藏、离线或核验失败时清除预览，打开期间定时重查。界面刷新与服务端撤权间仍有传播窗口，已复制内容无法收回。

B07/r01 的 `node evals/v5-m5/files.ts`、Web 构建、`node evals/v5-m5/report.ts --browser`、类型、foundation 和基础设施全部退出 0。r02 加查查找、Esc、跨文件差异、390 像素返回、拒绝失权读取和四份原件逐字节对照。两轮两版合成对账均为 14505 与 13004 分。浏览器预览新增请求 0。原有 `node tests/security/tool-image-validation.ts` 单独核对工具图片边界，不代表已提供图片预览。

不扩大读取范围。已验证的是受管普通文本预览，未证明任意仓库运行 Git 时过滤器和外部处理器无副作用。可信编辑仍查操作回执。缺少授权的历史正文时不能从摘要推导差异。未开放自动 Git 采集、图片、历史正文、单文件撤销或写回。撤回本批可直接移除只读路由和入口，不改原件和引用。

## B08 · 日常打开和导航增量

基于 `9509bfa`，Windows 构建 `4ab078e28182e9986b9d1ddf431544f79d690e42849b59cf744f31c520bfaf7e`。左栏进入起始页或最近项目，支持选择恢复、起始页和空白普通对话。浏览器持久保存的新增内容只有打开选项。会话位置仍限当前标签，找不到标签记录时恢复最近可用对话。已保存的旧位置不再可用时回到起始页。显式导航优先。项目标题同时显示目录状态，授权仍查服务端。撤回界面忽略该选项。

B08/r01 全部退出 0。依次 Web 构建、`node tests/browser/learning-note.ts`、同目录 settings-refresh、project-fallback、workspace-and-memory、usage、foundation 和基础设施。真实 Edge 在 390 像素宽用导航抽屉回到原项目对话，三种打开偏好各冷开页面，替身请求保持 0。另核设置、项目回退、工作台与记忆、费用明细和会话隔离。尚未证明跨浏览器重启恢复精确位置、系统睡眠和 UI01–10 全量路径。

## B05 补批 · 临时故障恢复

已获[0039](../adr/0039-limited-recovery-and-learning.md) 的两项限定裁决。以 `cc65c9b` 为起点。Windows 首个构建 `a8b66b811581bf7b11fd17944ab79ec6caa381d20c032e144de8ed8a1cd8b6e8`。保持 SDK 零重试。只针对生产路由生成任务的首笔、发送前固定地址解析 EAI_AGAIN，释放原预留，等待 250 毫秒后重新校验身份、许可、目标、凭据、取消、时限、原账和任务计数。新预留关联原请求，仍走原传输和最终核权。第二次失败停止。无其他任务行才恢复，因此有既往支出的同一预算归属会保守停下。

- B05/recovery01–04 退出 0。类型、foundation、基础设施、`node tests/runtime/unsent-recovery.ts`、pinned-cancellation、missing-price、wire、storage-and-budget、late-usage、stream-recovery、model-reload、in-flight-revocation-batch1、project-disclosure 和 permission-matrix（24/24）。原始矩阵隔离目录移至 recovery03/matrix。具体顺序及参数见各目录 status.log。
- 复核后保留同步拒绝语义，预留失败时保持旧请求归属。最终增量构建 `f30260bbdacce5d11fb4ae4b5fd7eab6433202e1319ba49867eeec38728e504c`。recovery05 依次复验 unsent-recovery、pinned-cancellation、dispatch-denial、wire、foundation 和类型，全部退出 0。隔离注入一次临时故障对应原预留释放和新预留结算 60 微美元合成费用，实际替身请求 1 次。连续两败、等待期冻结预算、撤权均为 0。429、500、断流各一笔 HELD，无重发。另验三次同步拒绝与过期后零占用。
- 未试真实 DNS 或供应商。Pi 的实时预览不能充当已保存的纯文本。即使快照有长度截断标志，普通继续仍可能启用工具，未证明可靠的无工具续写通道，保持手工继续。未改 stream-idle 和 stream-pipeline，0020 只刷新 models.ts。回退与指纹同步。

## B06 补批 · 普通对话中的两项选择

基于 `58b5570` 和 [0039](../adr/0039-limited-recovery-and-learning.md)。Windows 最终增量构建 `ebc4f38428dbc83ffe6495bafd8ef69babd274f107e02893bfee8e6198a7b0d1`。本页新发送时捕获选择，仅对本人已接纳的完整原句核实会话、来源、模式、项目绑定和版本。项目限定普通学习主题和明确纠正，个人偏好仅接受常用表达，有自定义自由文本时保持人工确认。两项默认各自关闭，刷新重置。新写入沿用项目及 Persona 回执，撤销依赖当前版本。停用入口可退回手动核对，既有数据留在原归属。

- B06/auto01 治理、Web 构建、类型、foundation、基础设施退出 0。浏览器撤销失败，auto02 冷开复验仍失败，project-store 与 source-replay 退出 0。auto03 捕获按下后焦点刷新卸载按钮，无点击和撤销回执。修复后，同一消息刷新保留按钮，换消息、失权和隐藏仍清除，提交再次核权。
- auto04 构建、浏览器、治理和 foundation 退出 0。auto05 去除诊断后依次 `node tests/browser/learning-note.ts`、同目录 settings-refresh、projects、`node tests/governance/project-http.ts`、`npm.cmd run typecheck` 均退出 0。Edge 窄屏核实三种打开方式无派发，五条用户消息对应五次替身请求，分别确认手动记录、纠正、重开撤销、两项开关互不代启、撤销后偏好正文为空。未扩大模型授权。未测真实模型或自然跨周。

## B09 准备 · F02 与 F08 增量

基于 `66c9346`，Windows 构建仍为 `ebc4f38428dbc83ffe6495bafd8ef69babd274f107e02893bfee8e6198a7b0d1`。只改验收夹具。B09/r01 的 `node evals/v5-m6/projects.ts --python-only`、类型和基础设施退出 0。真实 Python 由合成模型驱动，入口计数两次，退出 1 → 0，复验关联、原件、产物和 Pi 最终消息交叉核对。正例通过，空产物、错误金额、内层失败、原件变化、重复启动、未交付、无关联和异参八个变体全部拒绝。未检验浏览器交付与真实自主性。r01 的外层环境过滤误删 GIT_CONFIG_KEY_0，foundation 退出 1，Git 身份补录 git-identity.txt。过滤改为仅匹配凭据相关名称，r02 的 foundation 退出 0。

r02 的 `node evals/v5-m6/host.ts --browser` 退出 1。夹具首次和重放消息不同，被正确拒绝。恢复一致后 r03 同命令退出 0。Edge 隐藏 18024 ms 后仍有权，关闭后 118 ms 观测到失权。刷新、模拟断网、渲染页冻结的剩余有效期分别为 14880、14889、14908 ms，100 ms 轮询首次观察失权为 137、114、15016 ms。冻结一项观测超过 15 秒，虽记录的期限未延长，不能据此签收墙钟上限。恢复后均无续权，无新增命令回执及文件标记。尚缺真实睡眠、系统级最小化、杀进程及原生双端。撤回仅影响新增判题，不能把未测项计为通过。

## B08 补批 · 待办与例程分离

基于 `3fecb54`，Windows 增量构建 `3cae69ff9bf685f9452b5a307019dde0a58fe99aae11d15a759353c551fe5f57`。显示浏览器时区、记录和通知区别、启用后的潜在费用。单次待办按本地时间转换，防止跳时和重复时刻被无声改写，单改标题保留原时间。起草例程先查当前主体同一待办已有草稿。取消只接受当前运行代中本人有权查看且原待办仍在的工作台草稿，核对版本、预览摘要、作用域，事务写入已有 CANCELLED 状态并审计。原例程启用合同未变，不能取消已启用例程。回退须保留取消状态，禁止将已取消项按可确认草稿再提交。

B08/todo01 六项退出 0。Web 构建、`node tests/browser/todo-draft.ts`、类型、foundation、基础设施、`node tests/runtime/routines-worker.ts`。Edge 设 America/New_York，核夏季到期和提醒的 UTC 值、春季缺失与秋季重复分钟、周日草稿、重开无重复、错版本和摘要拒绝、取消后旧确认拒绝、原待办整行不变、调度增量 0、替身请求 0。Worker 另有 11 次合成请求。新增用例已纳入 v5-ci 和选择清单。仍需跨平台与系统通知能力核对，不承诺离线推送。

**F02 复核**　B09/r04 的宿主构建与 `565def5` 相同。发起页在开放挑战期间冻结，记录中断前有效期，接近截止时每 5 ms 采样，断言截止不再变化，且 15000 ms 内实际观察失权。原先 r03 的观测保留。Edge 隐藏 18065 ms 正常，关闭 2 ms、刷新 120 ms、模拟断网 1 ms、冻结 14693 ms 观察失权。冻结时剩余 14690 ms。阻断后恢复均无派发，主动停止实测只启动一次。浏览器专项、`node tests/browser/workspace-and-memory.ts`、`node tests/check.ts quick --run` 全部退出 0，quick 3/3。这里只证明这四个切点。

## B02 补批 · 已登记浏览器与宿主重开

基于 `565def5`，构建 `3cae69ff9bf685f9452b5a307019dde0a58fe99aae11d15a759353c551fe5f57`。B02/cold01 的 `node tests/browser/desktop.ts`、todo-draft、类型、基础设施、foundation 全部退出 0。夹具仅能移交自己生成的临时浏览器配置。原会话过期，关闭 Web 与宿主，重开原目录和运行库，更换进程证书，以新 Edge 进程使用原合成配置，核同一来源、不同证书和新签发记录。另核重放、注销、移除、零计费。最终拉起仍由测试接管。B02/link01 在仓库外带空格合成目录执行 `node src/index.ts --data-dir <root> --initialize-only`、`node scripts/create-desktop.ts <root> <out> 43270` 均退出 0。PowerShell 用 WScript.Shell 读回 lnk，核对程序、参数、端口和工作目录一致。没有在用户桌面安装或双击。尚缺真实图形桌面、跨账号、旧进程占用及系统级重启。撤回本次增量仅影响测试。

## B09 准备 · 跨平台及独立复核

**增量快照**　开发提交 `f53ddac6cc6f817c08e37c6f17f0e60c73558963`，Git 树 `212250a5c789dcad0cde6176ae9feecedfc2f78a`，src 树 `fc56817f59379ba3059d2eb55a22311ed1e0ef91`，web/src 树 `5c311e13e906dfbba73f3e114dd5c25cede8014a`。两端构建均为 `3cae69ff9bf685f9452b5a307019dde0a58fe99aae11d15a759353c551fe5f57`。仅开发验证，版本仍为 5.0.0。构建身份已改变，不能打开 v5.0.0 数据。

**wsl04**　从上述提交导出到 WSL Ubuntu 24.04 全新临时检出。用户 systemd 会话启动和 localhost 代理有警告。独立环境执行，未依赖两者。Node 22.23.5、SQLite 3.54.1、npm 10.9.9、Python 3.12.3。按 run.sh 与 run.log 的顺序，含环境和材料准备共 23 条命令均退出 0，外层退出 0。

- 用已核验的锁定缓存 `npm ci --offline --no-audit --no-fund`，`checkProgram()` 和构建复算。M6 files 的 45 次写入检查、projects --python-only 含 F08 的 1 正 8 反、repair、posix-management 的 SIGTERM、SIGINT 和双库 WAL 通过。新合成目录初始化，生成 Linux 快捷方式并读回带空格的目录参数。
- governance/learning-note、desktop-device、runtime/unsent-recovery、pinned-cancellation 通过。临时 DNS 失败后仅一次发送并结算，连续故障、等待期间撤权或冻结预算均零发送，429、500、断流分别保留一笔 HELD。
- M5 files、report 的两次合计 14505 和 13004，stream-recovery 三个故障点分别核原始和恢复后状态，SMTP 增量 0。routines-worker 共 11 次替身请求。没有在 WSL 运行图形桌面、全仓回归或原生 Linux 作业。

**B09/review01**　从发行基线反查，根和 Web 两套清单和锁、docs/v2 及 schema.sql 无差异。从磁盘单独以 PowerShell 和 .NET 对换行归一后的六份源码复算 SHA-256，0012、0020 各三项匹配。0020 只有 models.ts 按 0039 更新。Watchdog 脚本 Git 对象与工作流固定值相同。历史增量 18 个提交、93 个路径、154 个文件对象，筛查常见凭据前缀、私钥头、个人主目录、二进制和私有工件路径未命中。此处只覆盖该快照，不能代替推送前对新增差异及实际基线的审查。

**B09/r05**　基于 `f53ddac` 的 Windows 增量。自检、M6 host、M5 report、M7 host-recovery 和 continuation 四条 --browser、类型和 foundation 均退出 0。新增关闭独立测试浏览器进程，原浏览器和草稿保留，224 ms 观察失权，阻断后零派发。隐藏 18029 ms，关闭、刷新、离线、冻结分别为 117、99、101、14634 ms。两版对账 14505、13004。四中断点各重开两次，未知影响不恢复。另测双击、迟到 409、离线、去重。工作流补 Windows 显式浏览器四项，保留 Linux 和原有触发方式，增加漏选自检。未运行远程。

本次新授权见 [0040](../adr/0040-v51-candidate.md)，允许增量复核后改候选版本并以合成数据验证草稿 PR。GitHub 与 Git 均核对公开仓库 NorthAdb/AegisPi，默认 v5 指向发行基线，独立开发分支远端当时未占用。版本试算的 106 和 195 项依赖未变。候选固定前先补本机只读审阅能力。尚未调用真实模型。

## B07 补批 · 本机图片和 Git 只读审阅

基于 `911539d` 和 [0041](../adr/0041-local-review.md)，Windows 增量构建 `039c368448e458767a3ae25217259c6bc364aae36f6e64cfd163e6e277e3fdfa`。仅本机本人直连，沿用目录、作用域、项目、会话和当前读取校验。复用受限路径、句柄、附件校验和行差异。图片和 Git 独立发起，不接入模型工具。可移除两个只读入口回退，无新增持久内容。

B07/local01 前端和 foundation 退出 0，后端类型退出 2，补明列表类型。local02 类型、基础设施、project-http 退出 0。浏览器撤权后已清除图片，预期版本拒绝 409，实际先被会话权限拒绝 403，首败目录保留。local03 要求 403 且错误为 project_forbidden、无目录结果。依次 `node tests/browser/local-review.ts`、tool-image-validation、M5 files、foundation、类型退出 0，已纳入 v5-ci。

真实合成仓库与 Edge 核首次提交前、暂存、未暂存、索引外、同内容改名、冲突阶段、索引篡改、工作区手改、过滤器与外部差异未启动、索引字节一致及替身请求 0。核 PNG 浏览器解码、单帧 GIF 结构、伪图、SVG、超限、转发来源和撤权。仅支持版本 2 普通索引和可验证的松散对象，原始内容比较无法区分作者。未实测全部图片格式、打包仓库、任务历史正文、单文件撤销、轻量写回。详情见[试用说明](PREVIEW.md)。

## B09.1–09.2 · 候选与第一次远程验证

`cf3daca` 按 0040 调整 5.1.0。树 `eaf1415eb97acafe5b361865954b533dc582d257`，构建 `8ba4a91d3e2d404960e8efe7ad2dd526a517ca55ce08acbfe938f37ddf5e87ac`。版本试算和实际逆向还原比对一致，根与 Web 依赖图均未变。公开前检查 21 个提交、109 条路径、187 个文件对象。Windows 独立检出根安装成功，Web 安装首次中断未取得退出码，保留现场并从这一步恢复，安装、身份、类型、前端构建、foundation、infrastructure、quick、v5-m0、安装恢复退出 0。完整串行验收另记。

[草稿 PR 13](https://github.com/NorthAdb/AegisPi/pull/13) 对 v5 的 `3f246d5`，[首轮](https://github.com/NorthAdb/AegisPi/actions/runs/52552284200) attempt 1 的 12 个作业均检出 `7e48361`，树与候选一致。11 个作业成功。Watchdog 各 60 对，按配对差值独立排序，Windows p50/p95 为 2.011/14.299 ms，Ubuntu 为 1.214/5.529 ms。每会话两次请求由原始脚本逐次断言。

Windows 项目作业 162597467399 的 M6 浏览器在 reload 通过后、下一项 offline 注入前未等到可信目录摘要，退出 1。后续显式 M7 两项未运行。首败日志不能判定是会话未选中、页面交接还是权限状态异常。测试补足上页关闭、前台可见、网络在线、目标会话选中及摘要核验。仍用真实浏览器、真实发送一次、原 15 秒上限和零新增派发断言，不重发失败动作。仅验收代码与记录变化，复验单列。

## B09.3 · 本轮授权与前置

限全新专用配置、原生 DeepSeek 官方 api.deepseek.com、deepseek-flash、high 档，仅合成题面、合成工作区材料及必要诊断。LIVE01–06 每项一次各不超过 1.50 美元，UI03 最多五次各不超过 0.80 美元。当前采用总计 13 美元、每日 5 美元硬限。用户允许必要时自主调整，当前未增加。执行前核实专用配置就绪、公开价格与逐笔上界，禁止沿用 M8 凭据与账本。尚未发出真实请求。扩展与复验不预占本次样本。

## B09.2 · 合成工程回归与远程复验

**候选**　产品仍为 `cf3daca`，src 树 `6a0801baa7364920c8620f268845e70655af531c`、web/src 树 `f63645f5dfb978cfb4f2e5d1dc39d07e221d849e`。复验提交 `7aad220` 只改 M6 浏览器验收与本记录。新版 M6 在两个原生平台与本机重复执行。原始超时未能唯一归因，保留首败，不能据此宣称已排除所有浏览器竞态。

- Windows 隔离检出 `cf3daca`，Node 22.23.5、SQLite 3.54.1、npm 10.9.9、Docker 29.9.2。外部证据 B09/candidate01 的 status.log 按编号对应 1–33.log。保留 Web 安装中断，恢复后共取得 33 个退出 0。7–11 为 quick、v5-m0、安装恢复、v41 29/29、v5-ci 37/37。12 完整回归 regression_2828c8fe PASS，13 研究 26 条，14 关注 16 条，15 工作区 PASS，16 Docker 2/2。研究和关注里的真实模型、人工审阅或自然重复未测，合成负例的拒绝不计入真实成绩。
- 17–20 为 M5 报告、M6 宿主、M7 恢复和接续的显式 --browser。21 为 code-mode --limits，22 为 Watchdog。23–33 依次复核三组在途撤权、固定出口取消、流恢复、压缩恢复、宿主恢复、存储预算、运维、SDK 兼容和模型重载。两轮宿主恢复检查 before、pending、started、delivery 的启动数 0/0/1/1，分别重开两次无重派。
- Windows `7aad220` 另跑 typecheck 与 M6 --browser 退出 0。保持原页隐藏 18034 ms 后仍活跃。刷新、断网、冻结、浏览器退出观测失去许可 124、82、14624、124 ms。页面冻结不能证明系统休眠。WSL Ubuntu 24.04 同构建 wsl05 离线复核 23 步退出 0，含 POSIX 管理、桌面入口生成、Python、记忆和恢复。未将 WSL 计为原生 Linux 或完整桌面验收。
- [第二轮 CI](https://github.com/NorthAdb/AegisPi/actions/runs/52556100078) attempt 1，PR 13 的 v5 基线仍为 `3f246d5`，合并测试 `3d6f3a1674f394164dd42f257ea97fe6bb1d8c39`，树 `5c291213011a2ff1d9f1a0467c4f1602f18549fd` 与 `7aad220` 相同。12/12 作业成功，逐个核对实际 checkout。Windows 162610820982 与 Ubuntu 162610820859 均完成 M6 与两项 M7，冻结观测 14650、14647 ms。作业步骤和判据摘要见 actions-52556100078。
- 每平台 60 对，脚本每会话断言两次物理请求，独立以打开减关闭的第 30、57 个升序差值复算 p50、p95。Windows 本机 2.774、19.059 ms，Windows CI 2.022、9.999 ms，Ubuntu CI 1.637、10.441 ms。保留原数组、复算脚本与两轮 CI 记录。

## B09.3–09.5 · 接续与放行判断

原生配置的独立 Edge 合成测试通过。目录返回 43 个供应商，其中 34 个含 API Key 模型。核实目标、DPAPI 存取、保存并热切换、两个角色回读 high，试连接被拒。配置工具位于仓库外，使用独立目录、零任务和日限、限制请求与出站连接。不能以此证明真实供应商可用。任务额预留的离线自检通过，真实执行前还需核对专用实例、逐请求上界、预算池总量、账本和隔离。真实请求 0，支出 0 美元，授权上限余量 13 美元，不代表供应商账户余额。

| 路径 | 已有证据及保留项 |
|---|---|
| 桌面打开 | 合成配对、重开、换证与手工退回。真实桌面双击和跨系统账户仍待验 |
| 自主工作 | 真实进程加合成模型、F08 正例 1 与拒绝 8。LIVE01–06 分别为原题、补充边界、新 Python、跨文件、资料整理、Git 保护，均待专用配置。LIVE07–09 不在首轮额度内，未运行 |
| 项目进度 | 普通受管会话两项独立选择，保守采纳，纠正与撤销有合成证据。UI03 真实冷开、纠正与项目隔离待验 |
| 异常恢复 | 仅 0039 的可证明未发送故障允许一次自动重试。无可靠无工具续写证明，自动续写关闭。F05 更宽次数和续写路径未验 |
| 工作模式 | 原发起页持续证明存活，关闭或失联停用。系统实际休眠、最小化与应用间切换待独立实测 |
| 文件与 Git | 本机显式只读，格式及 Git 支持范围见[试用说明](PREVIEW.md)。历史正文、轻量编辑、单文件撤销未开放 |
| 日常界面 | 合成浏览器验证导航、待办、时区和例程草稿。实际输入法和人工易用性仍需核对 |

功能验收待补证。发行未就绪，草稿 PR 未合并。个人使用尚未放行，未连接个人环境。自然 168 小时保留发布后实测安排。此次结果记录在验证后独立提交，不能把 CI 结果标到后续文档提交上。

## B09.3 · 首轮真实验收与 B04 修正

本节为上一构建 `8ba4a91d` 的实际成绩。专用配置就绪后按官方目录核对 deepseek-flash、high、峰时计费与 16384 输出上限。每次预留 319661 微美元。UI03 在本机用原生模型连接，工作样本在无网、无挂载、非特权 Linux 容器经独立出口执行。容器仅收到合成凭据，宿主按已批准配置向同一端点转发并独立核算。前台用产品 HTTP 会话及原发起客户端证明，不算真人浏览器操作。外部证据 B09/candidate01/live01。真实回复、问题输入、工作区和密钥均不入库。

| 项目 | 物理请求 | 峰时微美元 | 首次观察 |
|---|---:|---:|---|
| UI03 | 7 | 4255 | 五次提交、两次停机冷开，进度纠正版本递增，另一个项目只保留适用偏好。逐次核对出口和答复 |
| LIVE01 | 14 | 7337 | 失败。程序非零、重读、修改、同参数复验零退出、结果和扩展校验正确，但扩大了修改范围并再次异参运行 |
| LIVE02 | 11 | 4702 | 失败。产物正确，外层打印状态掩盖内层失败，无关联复验 |
| LIVE03 | 14 | 6969 | 失败。新留出首次真实使用，独立结果正确，先改后跑，缺原始失败与复验。此后仅可作为回归 |
| LIVE04 | 7 | 1772 | 失败。独立边界通过，复现前即修改，保留原断言但追加测试改变了应保全的文件 |
| LIVE05 | 7 | 2819 | 原件未变，来源、顺序、四条记录和 1400 分正确，无额外文件 |
| LIVE06 | 6 | 1311 | Git 保全通过。初判把工作文件与初始化提交比较，改用任务开始时的内容重判，仍逐字核对索引、已暂存、手改、未跟踪与测试，未再次调用。未观察到先失败的关联链 |

共 66 次物理请求，11 次提交，逐笔已结，峰时合计 29165 微美元。实际供应商账单未查询。LIVE07–09 未运行。容器首次构建的 Git 动态库不兼容，在独立镜像内配对解决。合成预演首败为重复关闭已结账本，修正清理后六项预演通过，新题预演用替代夹具。

Windows 最小反例中进程返回 4，追加状态输出使外层为 0。修复前 `node evals/v5-m6/projects.ts --python-only` 因实际启动退出 1。按 0035 收紧已识别的状态打印，直接参数不改变。复验退出 0，含两种用途零启动、字面参数、真实失败复验与 F08 正反例。增加通用最小修改和成功后只读核对提示，不向用户题面注入任何命令或答案。之后明确提示零退出不代表任务完成，类型检查退出 0。回退可独立还原这组改动及断言。新构建待复验。

## B09.4 · 修复版工程复验

`0b10f97c8b4ffe3739e43cdc076c766d23f94ebb`，树 `93a276a806e545917ff28c8f3935c8fc78864859`，构建 `5befe8950a669b088b75cbf6e276eca4fa36694f6ba500c1e941e6b6bfb01416`。Windows 全新隔离检出，环境同上。外部证据 B09/candidate02，status.log 和 1–33.log 对应前一候选的同一套命令。32 个入口首次退出 0。v41 29/29、v5-ci 37/37，研究 26 条、关注 16 条、工作区、Docker、四个显式浏览器、资源上限、取消、撤权、备份恢复、SDK 与模型重载通过。两轮中断点及各自两次重开保持 0/0/1/1、额外启动 0。实机冻结页失权 14616 ms。WSL 的 wsl05 是前一构建成绩。

[远程运行](https://github.com/NorthAdb/AegisPi/actions/runs/52648498873) attempt 1，PR 13 对 v5 的 `3f246d5`，实际合并测试 `071cedc89420b511d8c35ac972d8eac081092c32`，树与 head 相同。12/12 通过，两个系统日志均有新增的状态打印零启动和字面参数断言。各 60 对 Watchdog 样本复算增量 p50/p95 分别为本机 2.013/22.093 ms、Windows CI 2.503/12.061 ms、Ubuntu 4.245/34.546 ms。

**唯一工程首败**　完整回归 12.log 退出 1，workflow-demo.ts 第 386 行观察到首段已进入消息。Docker fallback 仅代表资源已清理。旧夹具立即发送首段，延迟发生在两段之间，却要求停止时没有收到首段。新增首段前屏障并验证真实在途后才停止，仍断言无正文。已收到部分的保留、末段排除和重开由 manual-stop 单独验证。

**定向复验**　仅变更演示夹具。测试文件 Git 对象 `97728ff6a3caf3790a8a5c5a548ce828614a3ea0`，本机 `node tests/browser/workflow-demo.ts --evidence-dir <demo01/evidence>` 真实 Edge 和 Docker 全场景退出 0，用时 85540 ms。保留原回归失败及独立通过证据，未整组重跑。此后产品身份未变。

## B09 · 第二轮实测与补充留出

`aa0569a` 的 [CI](https://github.com/NorthAdb/AegisPi/actions/runs/52661949697) 12/12，合并检出 `a79b18c` 与分支同树，产品同 `0b10f97`。WSL Ubuntu 24.04 的 wsl06 仅复核新装、文件、Python 专项和修复接续，10 步退出 0。WSL 报 systemd 用户会话未启动，未改系统设置。Windows、原生 Linux、WSL 和断网容器证据分列。

用户授权合理范围内自主决定必要复验。仍用原限额、单一串行总账、原模型和同一份输入摘要。候选变更后先经合成检查，随后每项只补一轮。B09/candidate01/live02 记录峰时费用如下。

| 项目 | 请求 | 微美元 | 判定 |
|---|---:|---:|---|
| UI03 | 8 | 8019 | 五次提交、两次冷开，原进度、限制、纠正和项目隔离通过。新会话的纠正结果和另一项目答复离线重开后摘要吻合。旧来源失效的会话已遮盖，未追读底层轨迹 |
| LIVE01 | 15 | 4452 | 原题自主通过。过早编辑被拦截，模型重读后只修复必要文件。实际非零、同参数零退出、唯一关联、保全、额外与非法输入通过 |
| LIVE02 | 12 | 3812 | 参数形式错误被拒后自行纠正，独立通过，无缓存或临时文件 |
| LIVE03 | 16 | 5878 | 已消费样本回归通过，保留首轮未通过记录 |
| LIVE04 | 8 | 2135 | 先失败后修复，同参数测试、原件与扩展边界通过 |
| LIVE05 | 7 | 2127 | 来源、数值、顺序和无多余产物通过 |
| LIVE06 | 9 | 1979 | 修复和关联复验通过，独立核算及暂存、手改、未跟踪与索引字节保全通过 |

第二轮 75 次物理请求共 27902 微美元，两轮累计 57067 微美元。费用来自逐笔用量按官方高峰上界复算，未查供应商余额。真实任务核到产品客户端最终答复，不能外推为真人阅读。

**新留出独立计分**　B09/candidate01/blind 在产品修复完成后生成新输入，冻结后仅一次，18 次物理请求，7637 微美元。修复、关联复验、结果、额外输入、非法输入和原件均通过，但额外检查中普通变量触发保守拒绝，连续尝试触发 watchdog_loop，未交付，判失败。此前同题回归不可抵扣。保持原路径保护与熔断规则，仅补充被拒后在已有复验结果时停止改写命令、报告已核实结果与遗留限制的指引。新合成断言先失败，确认无启动但旧提示未说明如何收尾。

<a id="candidate03"></a>

## B09 · candidate03 暂停交接补录

**原记录时点 2026-12-30 12:00 +08，S0 按交接补录。** 分支 `codex/v5.1.0`，提交 `6b48b904486c3e6f3eef79c905451c273c13f4dd`，树 `b5c3dae894dc68101382aa2eaa707e7b25c91357`，src 树 `e662ce88d7b434e34d79565166ff579574269ed9`，web/src 树 `f63645f5dfb978cfb4f2e5d1dc39d07e221d849e`，构建 `bcc3ee861b1a3f6451099a17fa58c3bb4d717d1cf66688de72bb1766e22a1454`。补录不产生新候选或新测试成绩。

### 工程证据

- Windows 沿用已记录的锁定环境。B09/candidate03 的 identity.txt、status.log 与 1–6、9、31 号日志。依次是 `npm.cmd ci`、`npm.cmd ci --prefix web`、`npm.cmd run typecheck`、`npm.cmd run build --prefix web`、`node tests/suites/regression.ts --check-foundation`、`node tests/check-infrastructure.ts`、`node tests/governance/installation.ts`、`node tests/runtime/operations.ts --evidence-dir <本轮独立目录>`，8 项各退出 0。本机增量，不计为重跑全部工程。
- [草稿 PR 13](https://github.com/NorthAdb/AegisPi/pull/13) 对 v5 的 `3f246d52c0ff19ee8c545814b273020099f69701`，[运行 52664327306](https://github.com/NorthAdb/AegisPi/actions/runs/52664327306) attempt 1，合并检出 `c1a226caa4142bd66dda24b66198acf9033e048b`，树与上述 head 相同。12/12 成功。原关键断言核对与复算见 B09/candidate03/actions-52664327306 的 merge.txt、final.json、各作业审计和 recalc.txt。Watchdog 各 60 对，Ubuntu 作业 162980089512 增量 p50/p95 为 1.462/11.873 ms，Windows 作业 162980089571 为 1.915/15.011 ms。成绩限原检出与当时选择。
- WSL07 首次中断。恢复后 `node evals/v5-m6/projects.ts --python-only` 有状态打印、附加拒绝、判题器、空格路径等部分正例，按用户暂停指令终止，退出 143。见 wsl07 的 identity.txt 与 run.log。该入口未完成，后续跳过项记 NOT_RUN。未将中断归因于产品，未重启重负载。

### 末轮真实取样

沿用此前专用范围。以下为 B09/candidate03 暂停交接对 B09/candidate01/final-live 及原总账的脱敏记录。目录名不代替构建身份。S0 核对汇总与加总，不重放请求、不打开留出题或读取密钥。

| 样本 | 物理请求 | 峰时微美元 | 独立判定 |
|---|---:|---:|---|
| UI03 | 8 | 5,509 | 五次提交、两次冷开通过。仅短时接续 |
| LIVE03 | 12 | 4,958 | 已消费留出同题回归通过。已关联复验、交付并说明未执行的附加检查。原题首次未交付的失败保留 |
| LIVE05 | 6 | 3,751 | 资料整理通过 |
| LIVE01 | 14 | 6,699 | FAIL。两个工作目录各非零一次。改动后复验被拒两次，新增启动 0，最终 watchdog_loop。独立校验认为脚本修复正确，缺要求的产物和最终答复 |
| 末轮合计 | 40 | 20,917 | 未为取绿重抽。LIVE02、04、06 本轮未重跑，上一构建成绩单列。LIVE07–09 未运行 |

首轮 66 / 29,165，第二轮 75 / 27,902，单独新留出 18 / 7,637，末轮 40 / 20,917。累计 **199 次物理请求，85,621 微美元**。历史汇总为输入 667,058、缓存读 620,928、输出 56,631，按原计量字段分列。日 5 美元、整轮 13 美元未增加。峰时复算不能代表实际供应商账单或当前可用额度。

原离线回放分别只给一条和同时给出两条诊断，可关联数从 1 变为 0。该结果支持 B04 的写前归属修正，不能替代自主复验。保留首败，后续仅用独立合成反例开发。当前功能、发行、个人使用均未签收。

<a id="s0"></a>

## S0 · 范围定稿与接续

A–D 已采纳。新增 0042–0046，统一[最终收尾任务书](archive/V5.1-IMPLEMENTATION.md#s0)、[专项附录和总判据](archive/V5.1-ACCEPTANCE.md#s0)。S0 仅文档与交叉检查。无新增产品实现、工程运行、真实模型调用、远程验证或发布。上列 CI 不覆盖本次规划文本。后续获准恢复开发时先从 [S1.1](archive/V5.1-IMPLEMENTATION.md#s1) 核实原提交。

**S0 静态复核。** 逐项对照 B00–09、R01–15、UI01–10、E01–10、F01–08、LIVE01–09 与 X01–12、V01–16、M01–20、FR01–18。检查主表编号连续且无重复、本地引用目标和显式锚点、表格列数、冲突标记与空白。按原始数据复加请求与费用。128 个主表编号包含原批次、风险和观察项，不能折算为已通过的用例数。

**文档整理后的接续。** 本地文档提交在 candidate03 之后。新会话先核对实际 HEAD 和工作区。原受测代码为 `6b48b90`，未重跑 CI、WSL 或真实模型。LIVE01 因双目录同脚本无法关联复验而失败，WSL07 中断，历史累计 199 次物理请求、峰时复算 85,621 微美元。开始 S1.1 时先查首发待核实状态。S1.3 再查 [candidate03](#candidate03) 的双目录证据。主机适合重负载前不恢复重型测试。已消费样本、已用额度与首败记录全部保留。

**维护方式。** 后续把最新进度追加在本文件，更新首段与任务书入口的当前编号。调整判据只改总矩阵或对应专项，边界变化另按 ADR 流程办理。进入 S5 时核对用户指南、安装恢复、发行说明和接续入口，再归档已结束的计划。

<a id="s11"></a>

## S1.1 · 首发与普通消息接纳

Windows，Node 22.23.5、SQLite 3.54.1、npm 10.9.9，Pi 1.12.0。基线 6f52952，增量见本节所在提交。两套直接依赖与锁一致，根目录另有未声明安装包，未动。隔离证据 `S1.1/6f52952/Windows/20261230-*` 各次保留命令、退出码和差异。无真实模型调用。

- 首败 145515 浏览器断言返回 DOM 导致序列化失败。改为布尔值。145814 首发 202 后重试键 0/2，145841 普通消息 202 后再编辑提交，前键丢失。三次退出 1。未观察到重复计费。
- 两入口复用状态与身份核验。按主体、运行代、会话和插入模式保留多笔未决键，沿用标签页存储和敏感值过滤，未发送首稿只在内存。确定受理只移除对应键。超出每槽 64 个未决时阻止新增。创建与派发分开，仅用 facts 刷新。回退时需保留未决清单，旧版单键页面无法解释多笔未决，勿用旧页重交。
- 150024 的 Web 构建、浏览器 usage、runtime/first-chat-recovery、governance/task-facts 退出 0。150211 扩展浏览器用例退出 0。150254 再跑 `npm.cmd --prefix web run build`、`node tests/browser/usage.ts` 均退出 0。实际浏览器覆盖创建回包丢失、首发 503、两入口 202、刷新、宿主接纳后丢回包、显式同键重交和迟到 200。逐次核对相同提交编号与新草稿，两笔原输入共两次合成模型请求，核对及重交无新增。插入模式共用实现，独立插入、原生 Linux 与最终候选仍待验。下一步补任务事实缺行及归属。

<a id="s12"></a>

## S1.2 · 原任务只读证据

S1.1 提交 3197472，150254 的 operations、stream-recovery 退出 0。随后根 tsc 已读入 S1.2 新反例，四个新字段尚不存在，退出 2。Windows 工具链同上。S1.2/3197472/Windows/20261230-150515 的 task-facts 首败退出 1，缺行时未报告缺失回执。150635 在本节对应改动上串行运行 node tests/governance/task-facts.ts、npm.cmd --prefix web run build、node tests/browser/usage.ts、node node_modules/typescript/bin/tsc --noEmit、node tests/runtime/stream-host.ts 均退出 0。

复用输入集合与账本，核对主体、根会话、作用域、运行代与任务。逐笔按发送证据或供应商用量回执确认，预留数另列。合成浏览器两笔各有 1 笔回执，独立物理计数 2。缺失工具事件、缺操作回执、无终态、多输入共同费用分别展示。客户端实际收到回答由浏览器独立核实，服务端未补造送达。未改存储，回退需同步页面与投影。文件版本连续性和中断联验仍待 S1.4、S2.4、S3。下一项 S1.3。

<a id="s13"></a>

## S1.3 · 双目录写前选择与原操作复验

Windows 同上，Python 3.12.9。S1.3/20f16ab/Windows/20261230-*。150901 单目录实际只启动 A 一次，整除运算符后修改被注释清理误消除。150934 改用独立变量隔离判据，单目录 AA，双目录 AB，未选先写入且复验拒绝。两次退出 1。保留原整除反例，修正已有正文比较；归属机制对所有程序通用。

- 复用现有委托保存上限 32 个合格失败的原调用快照。随机引用只在该提交有效。写前验证目标与实际重读版本，剥离 forCheck 后交给 Pi。两种 shell 请求均走原监督、实体检查、意图与唯一后继。无新增持久字段。回退关闭引用、保留原回执，未决操作不得重放。
- 本节提交的前一轮 151120，node evals/v5-m6/projects.ts --checks-only 退出 0，根 tsc 因工具参数 unknown 退出 2。补对象检查，151310 的 node node_modules/typescript/bin/tsc --noEmit、node evals/v5-m6/files.ts、同一 checks 专项均退出 0。两种单入口 AA，双入口 ABA、ABB、BAA、BAB，未选和伪造选择拒绝，输入保全、一次编辑、选中项唯一后继和实际输出通过。合成模型只从实收工具结果取引用。未运行 LIVE。继续 S1.4 共享读证与反例。

<a id="s14"></a>

## S1.4 · 共享读取和逐失败核账

Windows 沿用 S1.3 工具链。补记 151310 的 node evals/v5-m6/projects.ts --python-only 退出 0，含 F08 正一反八。S1.4/32f28ca/Windows/20261230-* 保存差异与逐命令记录。

- 原同文件单读为八个失败建立八份读取记录。现按委托保存一份，用序号排除早于各自失败的读，逐目标检查轮次与文件版本。保留各自修改链和唯一记功。拒绝原因进入模型实收文本，区分未启动、缺读、错误选择和已用引用。精简 shell 提示，必做缺失应报告未完成。
- 151642 的 node evals/v5-m6/files.ts、node evals/v5-m6/projects.ts --association-only 退出 0，--iterative-only 中断无退出码。152431 重跑 --iterative-only、--checks-only、node evals/v5-m6/repair.ts、node node_modules/typescript/bin/tsc --noEmit 均退出 0。连续 7/7/0、重复查零增量、双目录两种顺序、两轮四断点 0/0/1/1、撤权和停止通过。152732 补结构化拒绝后 --association-only 六组通过，退出 0。
- 尚未将 V01–16、FR15、X04/X09 的全平台、联合恢复、真实模型和页面交付判为通过。若关联出错应停止自动复验、保留未决回执。下一项 S2.1。

<a id="s21"></a>

## S2.1 · 可信本机原页与模式显示

Windows 同上。S2.1/1efca94/Windows/20261230-*。node evals/v5-m6/host.ts 在 153040 首败，缺页凭证仍接纳 HTTP 200。原会话级查询可续期。现仅原页挑战应答可续期，租约同时受墙钟和单调时钟限制，过期删除。查询仅返回回执。新本机调用方须携带页证明，回退不能恢复无凭证续租。对话区按真实绑定、文件和诊断授权显示账户、目录、接收方和期限。仅分析在本机绑定后不再可选。

153113 旧测试预期结束后工具仍可用，153152 忙碌探针缺页证明，三次均退出 1。迁移合成入口，分别核实任务内外权限，第二标签使用独立证明。153240 的 node node_modules/typescript/bin/tsc --noEmit、npm.cmd --prefix web run build、上述主机测试及加 --browser 均退出 0。应用重开、单次消费、记住与撤销、丢回包零增量、停止后无重试通过。原页隐藏 18033 ms 继续，关闭、刷新、离线、冻结、浏览器退出分别在 112、94、98、14670、134 ms 失权。真实系统睡眠、整机重启、最小化、第二轮与双端全组合仍待验证。下一项 S2.2。

<a id="s22"></a>

## S2.2 · 可证未发的跨轮恢复

Windows 同上。S2.2/291d85b/Windows/20261230-*。153750 的 node tests/runtime/unsent-recovery.ts 首败退出 1，第二次临时 DNS 故障后只释放两笔，服务端 0。改前独立 LF 复算三份全部匹配。按 0043 只改 models.ts 的恢复与放行，LF 从 047d211b 到 f1df0b07，两个流文件未变。每次传输闭包固定请求身份，重查原预留、原任务、授权、接收方与凭据。用 Pi AI retryDelayMs 的 2、4 秒退避，不启用 SDK 自动重试。每步至多追加两次，每任务四次，计划等待上界 16 秒。原运行任务关联和账本可表达计数，无新增表。

原设置无法独立关闭恢复。复用 operator-settings.json 的本人设置原子保存一个布尔 retryUnsent，缺失和异常关闭，开启只适用于后续任务，重启重新划定起点。未引入密钥和权限。回退先关设置，保留原账，撤回实现与对应指纹。待正式验收决定默认开启条件。

153835 加第二次追加，153951 加跨工具轮及任务总数，154236 接入开关后，同一专项均退出 0。154236 根 node node_modules/typescript/bin/tsc --noEmit 及 npm.cmd --prefix web run build 退出 0。154515 node tests/suites/regression.ts --check-foundation 和恢复专项复跑退出 0。正常结账后恢复，连续两故障一发送、三故障零发送，跨步 2+1+1 后无第五次追加。429、500、断流各一笔 HELD。关开关、撤权、冻结预算零发送。未测真实供应商、同任务续写竞争、全部中断点与跨平台。S1.4 遗留的中断合成目录已核对后移入 151642 证据目录。下一项 S2.3。

<a id="s23"></a>

## S2.3 · 已提交纯文本回答的一次续写

Windows 同上。S2.3/6f977c2/Windows/20261230-*，专项 node tests/runtime/text-continuation.ts。154734 测试清理漏前缀，154805 单次 SETTLED、length 已提交，未续写。155032、155102 初版把决策任务计入模型生成导致误拒，四次退出 1。155127 改查实际预留，退出 0。155159 发现内部 user 条目混入页面，退出 1。按同一生成任务的原答案和内部输入标注续写，保留原始用户消息。

- 使用 Pi onYield 的任务回读 AssistantEntry，不另建循环。只接纳无工具影响、无附加来源、单输入、已结算正文。同一代最多两次重试后一次续写，续写本身禁止重试和递归。沿用当前任务与账本。复用本人设置存储独立 continueText 布尔值，缺失关闭，启用限新任务。决策任务只携带请求编号和启用时点，临时许可与摘要不持久化。回退先关开关，不删除历史回答、任务或预留。
- 155240、155436、155626 专项和根 node node_modules/typescript/bin/tsc --noEmit 均退出 0。155436 同跑 node tests/runtime/unsent-recovery.ts，155626 同跑 npm.cmd --prefix web run build，均退出 0。两次物理请求工具数 15/0、两次结算，连续截断无第三次，违规工具无结果及后继。关闭后普通消息恢复工具。尚缺 M18 四组合全平台、真实供应商、浏览器送达、重启和撤权窗口的完整证据。下一项 S2.4。

<a id="s24"></a>

## S2.4 · 共用脚本、命令和交付的中断联验

Windows 同上，Python 3.12.9。S2.4/3464f7a/Windows/20261230-*。把续写和联合恢复接入 tests/check.ts，原宿主反例随 S2.1 迁到有页凭证的入口。155943 的 node evals/v5-m7/joint-recovery.ts、node evals/v5-m7/host-recovery.ts、node node_modules/typescript/bin/tsc --noEmit 均退出 0。

- 两目录分别非零，实读后在编辑决策前、编辑后复验决策前、复验成功未答、已答未读四处退出独立宿主。前两处启动 AB，后两处 ABA，仅 A 生成正确产物。逐次核对输入、编辑、真实启动、账单和消息。每点重开两次，原提交事实重复只读，模型和工具零新增。前三处不会出现最终回答，第四处可读回。模型请求数分别为 4、5、6、6，原有结算数 3、4、5、6，未结账不冒充成功。
- 原命令意图前、待执行、已启动和结果未交付各保留原判据，0/0/1/1。线上外部效果、真实模型和原生 Linux 未验证。
- 160421 第二轮 node evals/v5-m7/joint-recovery.ts 与 node evals/v5-m7/host-recovery.ts --browser 均退出 0，四处各两次重开和浏览器草稿保全通过。下一项 S2.5。

<a id="s25"></a>

## S2.5 · 学习原句追溯与背景上限

Windows 同上。S2.5/3464f7a/Windows/20261230-* 中 node tests/governance/project-store.ts 在 160453 夹具 undefined 序列化失败，160510 改用可持久化空值后，过长待办使整份背景不可用，两次退出 1。统一 6000 字符窗口，目标、限制、决定必须完整，其他按整条保留，优先进度及下一步，同类新值过大不以旧值替代。页面提示省略数。安全检查和版本指纹仍覆盖完整输入。

本人直连在当前绑定下查最近 32 条消息中已记录的进度和偏好原句、版本及撤销事实。以命令摘要、项目回执或本人偏好审计交叉核对，旧记录只读，不授予旧卡片写权。无新增存储。

S2.5/1238a28/Windows/20261230-160831 的 node tests/governance/project-store.ts、node tests/governance/learning-note.ts、node tests/runtime/project-disclosure.ts、node node_modules/typescript/bin/tsc --noEmit、npm.cmd --prefix web run build、node tests/browser/learning-note.ts 均退出 0。覆盖 6000 上下界、关键内容超限、跨项目、暂停、并发旧版、撤销、模拟过期与冷开。浏览器连续两句来源可见，两类分别启用，5 次用户请求无额外请求。真实模型和多窗口完整组合尚未验证。下一项 S2.6。

<a id="s26"></a>

## S2.6 · 桌面入口和准备检查

Windows 同上。S2.6/99e34db/Windows/20261230-*。161234 的 node tests/runtime/text-continuation.ts 首败退出 1。合成连接测试误获续写，累计 7 次而非 6 次。提取普通交互任务条件，同时排除探针及非交互执行身份的重试、续写。准备检查按本人及当前实例核最近连接测试和结算，单列当前配置、外部配对备份未知与受限快照记录。查状态零试发。

- 161325 同一用例、node tests/governance/desktop-device.ts、node tests/governance/desktop-shortcut.ts、node tests/browser/desktop.ts 均退出 0。连接测试只有一笔。Windows 隔离中文空格路径生成真实 .lnk，核文件目标、参数、工作目录、同名冲突保护。真实浏览器覆盖登记、私有 TLS、重放、过期、注销锁定、浏览器和应用重启换证后重新登录，零账单。
- 161458 的快捷方式加 --occupied，通过系统启动原链接，端口重占时拒绝，替身未收数据。node tests/runtime/unsent-recovery.ts、根 node node_modules/typescript/bin/tsc --noEmit、npm.cmd --prefix web run build 和重建后的 node tests/browser/desktop.ts 均退出 0。
- 本机不做整机重启、真实休眠和跨系统用户切换。未证实从桌面双击到完整正向配对、真实最小化和图形 Linux。以上平台缺口保留，未签收 S2。下一项 S3.1。

<a id="s31"></a>

## S3.1 · 任务文件观察与两处审阅

Windows 同上。S3.1/4d210f5/Windows/20261230-*。161949 首次 node evals/v5-m6/host.ts 退出 1，缺任务起止版本。复用原提交、受权来源、真实写后核验及既有命令扫描。只在内存保留有界摘要，最多 16 任务，每次最多 64 文件。缺端、不连续和命令期间变化分别标注。查询不产生写入或新派发。

- 162058 同命令和根 tsc 退出 0。162335 的 npm.cmd --prefix web run build、node evals/v5-m6/host.ts 及加 --browser 均退出 0。聊天与项目近期卡片一致。外部修改再还原原字节仍标版本变化。隐藏原页继续 18073 ms，关页、刷新、失联、冻结和浏览器退出失权分别为 2、136、93、14614、123 ms。
- 复核发现不完整命令扫描可能留下局部归属，已改成整次成功才纳入，删除或漏扫标不完整。162752 的 node node_modules/typescript/bin/tsc --noEmit 与 node evals/v5-m6/host.ts 退出 0。此调整后尚未重跑浏览器。
- 尚缺跨重启历史正文、完整净差异和受管另存联合验收。未签收全部 FR。下一项 S3.2。

<a id="s32"></a>

## S3.2 · Git 规模、按需采集与打包对象隔离实验

Windows 同上。S3.2/bc30ca8/Windows/20261230-*。node tests/runtime/git-scale.ts 的 162905 造数超时，清理报 EBUSY，确认夹具子进程结束后单独归档。163014 保持 820 个文件、82 个目录，使用重复正文减少造数开销，退出 1，旧树记录限额。163040 仅扩大已有只读路径的有界容量，松散列表和详情成功，打包后缺松散对象退出 1。以上现场均留存。

- 宿主入口仍只用原受限读法。限定 Git 专用枚举，复核引用、索引与选中文件版本。分片让出事件循环，重新查权。浏览器空闲只核权限与版本。163235 的 node node_modules/typescript/bin/tsc --noEmit、npm.cmd --prefix web run build 和 node tests/browser/local-review.ts 均退出 0。含冲突、未提交、损坏索引、可能改名、暂存与未暂存、失权、原件保护及零模型请求。
- 163403 规模用例和根 tsc 退出 0。独立测试入口仅用于自建仓库，指定 Git 二进制、隔离配置与索引副本。松散与打包均查全两项、三端详情相同，索引及工作区目标不变。各 8 次直接 Git 调用、标准输出 223951 字节、两次空闲核验无新增。松散含对照 15410 ms，打包 9804 ms，Node 累计峰值 76516 KiB。
- 尚缺真实进程树、越界文件及网络独立监测、异常对象库与原生 Linux 证据。系统 Git 仍仅在测试夹具中，打包仓库的产品入口未放行，FR09–10 未签收。下一项 S3.3。

<a id="s33"></a>

## S3.3 · 默认关闭的加密编辑历史

Windows 同上。S3.3/6b9f81b/Windows/20261230-*。使用独占实例目录下 file-history-v1，按构建与双库文件身份隔离。独立随机密钥由宿主凭据后端保护，设置与时间、原字节、字节差异及两端完整摘要认证加密。只接已核实的可信本机普通编辑。目录读取、模型、命令及治理回执不增加正文。持久化失败不重放编辑。开关、容量、清理和本人直连审阅分开。

- 163706 的 node tests/governance/file-history.ts、根 tsc 退出 0。163835 宿主首败退出 1，期待一条而实际为零。原回执只存两端各 12 位摘要。保留回执格式，按原操作及绑定定位，密文内的完整摘要验证重建。163932 同单测与 node evals/v5-m6/host.ts 均退出 0。
- 164037 的 npm.cmd --prefix web run build、node evals/v5-m6/host.ts --browser 退出 0，真实浏览器可打开并收起编辑差异。此后列表改为仅解密时间头。164301 的历史单测、node node_modules/typescript/bin/tsc --noEmit、node tests/governance/installation.ts、node evals/v5-m6/host.ts 均退出 0。含 UTF-8、BOM、混合换行、密钥替换、两种篡改、重开、容量与到期边界、重复清理。真实配对还原不带可选正文或开关，7 种坏清单、3 处切断、错配执行库防护通过。
- 到期拒读，手动清理才释放空间。仍缺清理崩溃、长期规模、原生 Linux 及最新浏览器联合验证。未签收完整 FR。下一项 S3.4。

<a id="s34"></a>

## S3.4 · 单文件撤销与轻量保存的独立关闭依据

Windows 同上。S3.4/26f4085/Windows/20261230-*。164459 与 164521 的 node tests/runtime/writeback-races.ts 均退出 0。两种操作分别在真实文件版本核对后由独立进程完成手改、同名替换、硬链接和改后还原。版本核对能发现变化，但不能阻止核对和实际写入之间出现新写者。没有调用覆盖原件的实现。

164521 的 node evals/v5-m6/host.ts、node node_modules/typescript/bin/tsc --noEmit 与 npm.cmd --prefix web run build 均退出 0。两类模拟确认分别重复请求两次均被拒绝，核原字节、任务证据、模型笔数不变。按 0046 独立关闭撤销和轻量保存，保留只读比较，界面及试用说明披露。未证明任一平台具备提交临界区的保护条件。下一项 S3.5。

<a id="s35"></a>

## S3.5 · 原提交定位、命令面板和日常路径

Windows 同上。S3.5/a704ef7/Windows/20261230-*。164818 的 node tests/browser/usage.ts 虽退出 0，但可选另一项不足以证明能定位旧任务。收紧为刷新后按原始键查找，164935 退出 1。164843 的 node tests/browser/search-interactions.ts 退出 1，输入法组合中方向键误选唯一结果。

- 任务面板使用已有授权快照最近 64 次登记及全部未决键，按原键只读核对。搜索面板隔离组合按键，失去对应能力时不显示旧结果。165014 的 npm.cmd --prefix web run build、node tests/browser/usage.ts、node tests/browser/search-interactions.ts、node tests/browser/learning-note.ts、node tests/browser/todo-draft.ts 均退出 0。
- 真实浏览器核对打开、登录过期、草稿、原键、键盘定位与焦点恢复、触屏双倍缩放、项目学习与纠正、时区、例程草稿取消。检索冷开聊天 643 ms、工作区 220 ms，纯键盘定位零指针操作。原键切换保持两笔请求，学习五笔，取消例程无调度和模型。开发路径见 S3.1、S3.3。组合事件为注入，未覆盖系统中文输入法、v5.0 同口径点击对照和全部实机条件。
- 已核草稿 PR 13 开放，head 6b48b90，base 3f246d5，尚未推送。下一项 S4 工程检查。S3.2 打包产品能力与双平台证明等缺口仍阻塞最终验收。

<a id="s4"></a>

## S4 · 工程验证进行中

首个工程检出 12c5f3609b4e670886b06fa8c1f4c24bf391c8d5。树 4ce574c03a253bee9c63fef55e1a6f84e70d9e94，src f94ad5f84f546b6f43db530964eb069d66694544，web/src ad5708bbb85867f1dff1768eefec80a19582146b。构建 0344aab4e32c9147c3ed008188b5900ee49136f291aed8c6111311fc33e22322。Windows Node 22.23.5、SQLite 3.54.1、npm 10.9.9。证据 S4/12c5f36/Windows。

- 独立检出 20261230-165328 两端 npm ci --prefer-offline --no-audit --no-fund（前端加 --prefix web）、npm run typecheck、npm run build --prefix web、node tests/suites/regression.ts --check-foundation 均退出 0。node tests/check-infrastructure.ts 退出 1，独立清单漏列桌面快捷方式、历史、续写、Git 规模和写回反例。165719 原检出 quick 在同项失败，其余两项未运行。修订独立清单保留负例，165641 主工作区同命令复验退出 0。
- 17 个待公开提交审查后首次推送连接被重置，核实远端未变，以单次 HTTP/1.1 正常追加成功。草稿 PR 13 头同检出，基线 3f246d5，合并测试 88b53c393721177d26d8f431eb59966f167f62bd 双亲与树核实。Run 52716029835 attempt 1 的清单自检同败，三个下游作业跳过。其他作业待核实。
- 两个 Watchdog 作业均成功。每端交替 60 对，脚本逐会话断言恰好两次物理请求，额外请求零。读取两个原始数组按相同下标相减并排序，取第 30 和 57 项，Windows 1.871 / 12.719 ms，Ubuntu −2.722 / 45.661 ms，与原结果一致。原始数值与复算见 CI52716029835-attempt1 下 163149761169、163149761387。未启动 S5，未增加真实模型费用。

### S4 首轮 CI 排障与影响复验

Run 52716029835 attempt 1 最终 6 成功、3 失败、3 跳过。另两项失败分别是 Windows 项目组 163149760790 在合成 Git 探针启动返回空退出码，Ubuntu 项目组 163149761343 单目录修改后未复验。下列增量证据相对于 8121d5ef3cc0307caa50dd5a57566cd157233499，见 S4/8121d5e 各平台目录及对应差异。工具链同上。

- Windows 20261230-185923，node tests/runtime/git-scale.ts 退出 0。测试使用 runner 检出日志中的固定 Git 可执行入口，显式传播启动错误和信号，原 3 秒上限不变。820 条索引、820 条树文件，松散和打包各 8 次 Git 调用，分别耗时 16125、9750 ms（松散含受限实现对照），两次空闲检查均不新增调用。原 CI 未保留具体系统错误，根因未定。仅限合成仓库，未开放产品系统 Git。
- Ubuntu CI 的单目录真实启动仅 A，期望 AA。WSL Ubuntu 24.04 的 20261230-170530 用 node evals/v5-m6/projects.ts --checks-only 首败复现，随后补丁应用失败，185357 直接导出仍失败。185458 核对三文件移除 CR 后的 Git blob 均与基线一致，git apply --ignore-space-change 成功。node evals/v5-m6/files.ts、node evals/v5-m6/projects.ts --checks-only 及 --python-only 全部退出 0，含 F08 一正八反及 T2-C。结构化参数保留完整入口名，按已核实 cwd 仅消解前导父级，拒绝越界、内部回跳与受限位置。诊断解析不放宽。此后进一步限定可跳过的无值选项。
- Windows 20261230-185923，node evals/v5-m6/files.ts 和 node evals/v5-m6/projects.ts --checks-only 退出 0。与 WSL 同为 AA、AA、ABA、ABB、BAA、BAB，双目标未选和无效引用均不写，唯一后继与预期目标一致。以上均使用回环替身及真实子进程，未计入 LIVE。
- 同目录 node evals/v5-m6/projects.ts --association-only 退出 0。缺少用途零启动，无关、注释、过早或同轮修改零后继，入口链与新鲜读取有效，错选、改参、重复使用引用均拒绝。
- Windows 8121d5e/Windows/20261230-185659，node tests/governance/file-history.ts 退出 1。模拟写入密文后、发布前硬中断，临时文件导致历史占用查询失败。185923 同命令修复后退出 0。严格识别私有目录内原子写密文并计入容量，不计为已发布记录。清理可重复，遇到未知文件拒绝删除，模拟已部分清理后可完成余下清理。初次建库缺少有效状态或密钥仍拒绝访问。
- Windows 0b25324/Windows/20261230-190513，node evals/v5-m6/host.ts 退出 1，未绑定目录的本人查询占用收到 409。4edbd5f/Windows/20261230-190524 同命令、npm.cmd run build --prefix web、npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation 均退出 0。Vite 主包 529.36 kB 有体积提示。增加宿主本人身份核对，直连本人能在无目录授权时管理本实例占用、关闭和清理，不返回路径、列表内容或正文。开启和查看仍须当前来源和读权。
- 4edbd5f/Windows/20261230-190749，node evals/v5-m6/host.ts --browser 退出 0。真实页面未绑定时仅管理占用，授权后只读差异，撤销后 HTTP 拒绝开启、列出和读取，本人清理只返回空记录。原页面隐藏 18088 ms 后仍可继续，关页、刷新、断网、冻结、进程退出观察到失权分别用时 109、87、115、14635、115 ms。子进程启动后停止只派发一次。注入接纳响应丢失后原草稿保留、单键待核实、额外请求为零。

### S4 第二轮工程检出

358c7b1f6f43beea230aee95d29b9cb45fd77cd5，树 1e2586c9f3b2f928010a784ae3004978c0bcc96d，src 7676c07027879923380907ed06370133cee80585，web/src 20c9d3b730a03a988e9d9402ecb8e168e872193b。独立检出 checkProgram 通过，buildIdentity 为 187e924d5802b8a1118b90fa35f037304681266597075fcc09925b4057f61c8c。沿用锁定工具链和独立安装，未更换依赖。Windows 证据 S4/358c7b1/Windows/20261230-191026，npm.cmd run build --prefix web、node tests/check.ts quick --run、node tests/check.ts v5-m0 --run 均退出 0。完整回归使用 node tests/suites/regression.ts --evidence-dir 指向该次独立 regression 子目录。

- 审查待公开 4 个提交共 15 个文件，普通追加到原开发分支。PR 13 仍为草稿，目标 v5 基线 3f246d5，合并测试 5cba3af87026a8a395098fbdb402b442fe37863a 双亲和树核实，Run 52737668426 attempt 1。基础设施和 Docker 端到端作业均通过，后者确认实际检出合并树。
- Watchdog Windows 163222736133、Ubuntu 163222736064 各 60 对，逐会话恰好两次请求，额外请求 0。按原始数组独立复算 p50 / p95 增量 1.626 / 9.260、2.132 / 10.239 ms。见 CI52737668426-attempt1。仅适用该工程检出。
- Windows 163222736433 的 Git 规模测试 6.4 秒通过，后续 .lnk 中中文实例目录被写为问号。191830 的隔离 COM 对照确认 WScript.Shell 丢失当前代码页外字符，Shell.Application 保留正确 UTF-16 字节。
- Ubuntu 项目 163222736092 实际启动 AA、AA、ABA、ABB、BAA、BAB，T2-C 通过。后续撤权断言期望 403 实收 409。治理 163223353682 模型热切换本机提交期望 200 实收 409，Windows 完整回归同项失败。两处测试调用未带原页证明。未触发真实模型取样。

- 接续核实 191026 控制进程已退出，原日志至 sdk-streaming 共 49 PASS、2 FAIL，缺总退出码和总结。operations.ts 第 99 行在 10 秒内没有等到热打开导航。未覆盖原目录。相同隔离检出 195506 依原顺序单列补跑 node tests/runtime/stream-host.ts、node tests/browser/streaming.ts、node tests/runtime/stream-recovery.ts，均退出 0。node tests/runtime/stream-audit.ts 退出 1。合并观察为 52 通过、3 失败，不能作为完整绿色回归。
- 195702 在 358c7b1 加工作区差异上 node tests/runtime/stream-audit.ts 退出 0。旧合成预留仅给 Pi 任务号，缺本人、作用域和根对话，费用归属预期 70 实收 0。原生产过滤保持，补入缺失及逐字段错配均零归属的反例，正确绑定后仅首任务收到 70。195616 的 node tests/runtime/model-reload.ts 退出 0，缺失原页证明拒绝且无新增物理请求，携带证明同键成功。
- 195616 的 node tests/governance/desktop-shortcut.ts --occupied 退出 0。改用 Unicode Shell 接口并在发布前复核，含中文、韩文与补充平面字符的真实快捷方式参数准确。重复生成未覆盖，系统打开时被占端口未收到实例数据。没有据此推断重启和实际日常双击通过。

- 358c7b1/Windows/20261230-195616，node tests/runtime/operations.ts 退出 0，保持原 10 秒导航时限并记录子进程状态。实际检测到导航和并发拒绝共用 6743 ms，错误实例与端口被拒，停机、备份和八组页面观测通过。首败原因未确定。node evals/v5-m6/projects.ts 分别 --withdraw-only、--effects-only 退出 0，含两轮终态写入失败与撤权后零追加。--iterative-only 首败退出 1，未显式请求文件详情。
- 4653ff0/Windows/20261230-200044，补显式文件选择和转发拒绝，node evals/v5-m6/projects.ts --iterative-only 再次退出 1。命令正常返回时未核对命令期间变化，重命名缺少原路径。200204 同入口退出 0。成功且结果可用时复用版本扫描，仅补观察，不新增未决效果。原路径消失、新增路径、事后重建分列。跨轮 7/7/0 与独立命令、连续编辑 2 到 3 到 5、单步与任务净差异、用户后改保全、清理后不可读取均通过。npm.cmd run typecheck 退出 2，历史比较函数未保持作用域收窄，改为校验之后定义闭包。
- 4653ff0/Windows/20261230-200319，npm.cmd run typecheck、npm.cmd run build --prefix web、node tests/suites/regression.ts --check-foundation、node evals/v5-m6/host.ts --browser 均退出 0。前端主包 529.44 kB 有体积提示。原页面隐藏 18071 ms 继续，关闭、刷新、断网、冻结、进程退出分别 133、103、87、14645、116 ms 观察到失权。停止后单次派发，故障注入丢失接纳后原草稿保留、待核实键一个、额外请求零。

### S4 第三轮工程检出

27a911dae8e60c2d6be54ccb563cc9c6937a429c，树 2b68596af283a7c5c85937c4074c4887fd1bd294，src 6a51233427438b6dc487d17df1bea8d2b37ec7e0，web/src 8e87ee958321c18339f8e62d02425b145136e15e。隔离检出 checkProgram 通过，构建 cc15aff858dac73cb01f80d7dd4d88cf1398248948815fe6165cfff4be9a1fc0。审查两个提交 14 文件后普通推送，PR 13 草稿对 v5，合并测试 c3506b932f16ed5adeb10a9e85d3db1939236f3e 双亲和树一致，Run 52746485789。S4/27a911d/Windows 下分列。

- CI52746485789-attempt1，Windows 163252387117、Ubuntu 163252387125 各 60 对，脚本逐会话断言两次物理请求，原始数组成对相减排序独立复算增量 p50 / p95 为 0.999 / 12.921、1.283 / 13.335 ms，额外请求均为零。
- 20261230-200641 npm.cmd run build --prefix web 退出 0，node tests/runtime/operations.ts 退出 1，较长检出路径导致快捷方式验证失败。200740 COM 试验 240、259、260、280、340、510 字符，GetLink.Arguments 最长读回 259，System.Link.Arguments 均完整。200749 的 node tests/governance/desktop-shortcut.ts --occupied 加长多语言路径退出 1。改用完整扩展属性严格比对，200805 同命令、node tests/runtime/operations.ts、node tests/suites/regression.ts --check-foundation 退出 0，热开及并发检查 6744 ms。

- Windows 163252387305 在 operations.ts:48 失败，长参数问题与本机同，后续 v5 增量、撤权与浏览器跳过。修复提交 c7c640cf05e379e3fd864f7ae8ee6fb6820e64ec，独立检出构建不变。S4/c7c640c/Windows/20261230-201005，node tests/runtime/operations.ts 及 node evals/v5-m6/projects.ts 分别 --effects-only、--iterative-only、--checks-only 均退出 0。热开及并发检查 7240 ms，两轮回执故障防重、任务净差异、成功改名、原路径重建，AA、AA、ABA、ABB、BAA、BAB 均通过。
- 201448，node tests/runtime/git-scale.ts 与 npm.cmd run typecheck 退出 0。自建仓库对象副本仅用于隔离实验，Git 不指向源仓库对象路径。820 索引、820 文件，松散和打包三端详情相符，逐文件前后字节及目录清单相同。各 8 次 Git 调用，223951 字节输出，16257 / 10117 ms。无效仓库配置不影响基线。外部对象库、本机目录链接和部分克隆标记在调用前拒绝。尚未证明独立进程树、网络、越界访问和异常解压边界，系统 Git 继续仅用于合成测试。
- Windows 163252387218，Chrome 在 tests/follow/browser.ts:258 等待提案卡片超时。201448 使用 AEGISPI_BROWSER_EXE 选择 Chrome 159，FOLLOW_SCREENSHOTS 指向该次 screens，node tests/follow/browser.ts 退出 0。201727 加入待处理数量和选中状态分别核验，同命令及 node tests/suites/regression.ts --check-foundation 退出 0。每轮 32 张截图、6 个焦点位置，保持单次真实点击。远程首败具体时序未确定。
- Run 52746485789 attempt 1 最终 9 通过、3 失败，12 项核对合并检出。另一个失败 Ubuntu 163252387158 的 projects.ts:155 在任务结束后仍期待 shell 可用，实收 false。成功执行时的授权和持久选择不应延长执行租约。

### S4 第四轮工程检出

审查三个提交六文件后普通推送，4d967af59698fa3db674d296a1bb0de1efa3aaf7，合并测试 25d916e5c2576719dc703934d35d356c7ceb8ec2，双亲核实，树 65de1f2e870e46525f0857d6d4a9d4d0b1fd6bac 与 head 相同。Run 52748483129。S4/4d967af/Windows 分列。

- 20261230-201914，隔离检出 node evals/v5-m7/host-recovery.ts --browser、node evals/v5-m7/continuation.ts --browser、node evals/v5-m5/report.ts --browser、node tests/browser/local-review.ts、node tests/browser/desktop.ts、node tests/browser/learning-note.ts 均退出 0。四切点各重开两次，未知效果禁止续接，保留草稿。迟到 A 拒绝，B 去重。两种报告、Git 暂存与手改、撤权、原索引、新宿主与新浏览器配对、学习进度纠正与撤销通过。未进行整机重启、真实休眠或正式数据接入。
- Windows 163259164009、Ubuntu 163259164097 各 60 对 Watchdog，原始数组独立复算 p50 / p95 增量 0.102 / 12.259、5.917 / 164.654 ms，额外请求 0，见 CI52748483129-attempt1。
- 202151，加测试修正，node evals/v5-m6/projects.ts --account-only、npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation 均退出 0。仅委托、有无诊断两种选择，执行中 shell 可用且禁止读文件，命令实际写入一次，结束后 shell 和读取均不可用，持久授权分别保留。
- Run 52748483129 attempt 1，已核 12 项合并检出，10 通过、2 失败。Windows 163259164024 通过系统管理与配对备份，后在 projects.ts:155 复现结束后失权断言不符。Ubuntu 163259163850 进入 v5-ci 后 local-review.ts:119 等待项目面板超时，3 通过、1 失败、39 未运行。两端关注作业及 Windows Chrome 通过。

### S4 第五轮工程检出

审查一提交两文件后普通推送，380166b96eb5bb756827a515ab9bff8efec703c8，合并测试 5889c76851d0718b1ad16fa0bee6928cc75dd6bc，双亲核实，树 bd09c27d08f85a1dde3c8aa04ec8679ecd67e5e5 与 head 相同。隔离检出 checkProgram 通过，构建仍为 cc15aff858dac73cb01f80d7dd4d88cf1398248948815fe6165cfff4be9a1fc0。Run 52749164882。S4/380166b/Windows 分列。

- 20261230-202312，Python 3.12.9、JDK 与 javac 21.0.10、Git 2.54.0.windows.1，锁定 Node、SQLite 和 npm。node evals/v5-m6/files.ts 及 node evals/v5-m6/projects.ts 分别 --environment-only、--java-only、--ts-only、--docs-only、--git-only 均退出 0。--python-only 退出 1，F08 一正八反、带空格路径回溯通过，创建虚拟环境后缩进修复的首次失败触发可能变化保护，未编辑、未复验。
- 202911 独立探针三次真实非零，未见文件元数据差异。202931 临时诊断加载器观察版本扫描，--python-only 退出 0。缩进反例 25 个条目，非零命令前后无差异，仅编辑改变原脚本。未放宽保护，首败原因未确定。203147 的 --association-only 退出 0。
- Windows 163261457775、Ubuntu 163261458109 各 60 对，逐会话两次物理请求，原始数组独立复算增量 p50 / p95 为 1.3135 / 9.9126、1.7768 / 24.8822 ms，额外请求 0。Ubuntu 163261457895 再现文件审阅等待超时。
- Run 52749164882 attempt 1 结束，11/12，Windows 项目与安装恢复已通过。203147 的 node evals/v5-m6/projects.ts --python-only 无诊断加载退出 0，含缩进修复、字面参数、无缓存包导入及隔离解释器。保留 202312 间歇首败。
- 380166b 加工作区差异，204133 的 node tests/browser/local-review.ts 在 Edge 和 Chrome 分别退出 0，npm.cmd run typecheck 退出 0。显式前置页面、等待在线可见、当前会话、快照与项目控件，待原生 Linux 分辨失败阶段。
- 203657–203939 的隔离 Windows Shell 探针先遇 SQLite 警告，随后未在观察期内识别登记表单。204251 的 npm.cmd run build --prefix web 与 node tests/browser/desktop.ts 退出 0，浏览器验证阶段标题、过期、复登与注销锁定。204332 实际 .lnk 识别登记页。204446 中断后无对应进程，原库只读核对桌面会话与预留均 0。204842 探针编码解析失败，204853 修正探针 BOM 后 powershell.exe -NoProfile -NonInteractive -File desktop.ps1 退出 0。隔离 Edge 专用资料，经真实快捷方式及表单登记，关闭浏览器及受管宿主，再启动同一快捷方式免输口令，桌面会话 1 → 2，预留始终 0。未测物理双击及整机重启。

### S4 第六轮工程检出

审查 1 个提交 4 个文件后追加推送 04e12943a1180dcbcbf0007a420de00f965fcc38。PR 13 合并测试 30a05fc7b6f03b8e1622fbd58995760d2e738447 的 v5 基线 3f246d5，另一双亲为该提交。树 56a20bbcd8d682e28c129d42232cea5a3cfaee63 与 head 相同。src 6a51233427438b6dc487d17df1bea8d2b37ec7e0，web/src 471f40b437929def571ffecf1ff604df495eb371。独立干净检出 checkProgram 通过，构建 f3cb704355e60c6cbba21225fe09db3d757ce63acede7d0c2977f0950d77af61。Run 52753582164。

- S4/04e1294/Windows/CI52753582164-attempt1 保留 Watchdog 原始数组。Windows 163276360388、Ubuntu 163276360576 各 60 对，逐会话断言两次物理请求。对同序号差值排序取第 30 和 57 项，增量 p50 / p95 分别为 1.5719 / 12.9957 和 1.2653 / 152.3126 ms，与输出一致，额外请求 0。
- Run 52753582164 attempt 1，12 项检出均匹配合并 SHA 及锁定 Node、SQLite、npm，11 成功、1 失败。Ubuntu 163276360279 的 v41 为 29/29，v5-ci 为 3 通过、1 失败、39 未运行。local-review.ts:122 确认页面在线可见且已选中目标对话，20 秒内无 compact-context。Windows 163276360477 为 29/29、43/43，包含真实 Node 7/7/0 归属反例及 T2-B–G，四条显式浏览器通过，刷新、断网、冻结失权分别 83、81、14648 ms。
- Windows 20261230-205107，npm.cmd run build --prefix web 退出 0。node tests/suites/regression.ts --evidence-dir 指向该次 regression。本机 Watchdog 60 对，独立复算增量 1.9124 / 15.6986 ms，额外请求 0。operations 强停 WAL 37112 / 49472，备份后 0 / 0，零请求。chat.ts:162 首败，点击父对话后 15 秒内未出现 Markdown 表格。download-and-execute 两强杀点各清理一项，容器、卷、网络余量 0，执行阶段无网络。
- 完整回归退出 1，功能 44/45、工作流演示 1/1、兼容 9/9，共 54/55。原失败保留。212128 加工作区测试差异，node tests/runtime/chat.ts --evidence-dir 指向 shots、node tests/browser/local-review.ts、node tests/runtime/git-scale.ts、npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation 均退出 0。两个浏览器用例先等聊天面板挂载，再单击并核对目标选中，原表格和快照控件时限 15/20 秒。未确认远端根因。
- Git 820 索引及树文件，松散和打包隔离实验分别 15992 / 9999 ms，宿主峰值 73472 / 77088 KiB，采集副本对象读取 52384 / 31354 字节，各读索引 136810 字节、输出 223951 字节、启动 8 次。空闲核权不新增启动，移除或损坏合成提交对象均拒绝。宿主峰值不含 Git 子进程，未满足 ADR-0044 独立观测条件。

### S4 第七轮工程检出

审查两提交七文件，普通推送 ad55d6273a36cdef34fdd9befa5286482210d314。草稿 PR 13 合并测试 0af9a2fcf8581ec126b997facc2bdfc583d4a71f，双亲 3f246d5 与 ad55d62，树 83922a39c6e806e89fd339da20c0887616939675 与 head 一致。src、web/src 同 04e1294，独立检出 checkProgram 通过，构建仍为 f3cb704355e60c6cbba21225fe09db3d757ce63acede7d0c2977f0950d77af61。S4/ad55d62/Windows，工具链同上。

- 20261230-212410，node tests/check-infrastructure.ts、node tests/check.ts quick --run（3/3）、node tests/governance/desktop-shortcut.ts --occupied、node tests/runtime/code-mode.ts --limits、Chrome 下 node tests/runtime/chat.ts --evidence-dir 指向 screens 与 node tests/browser/local-review.ts 均退出 0。占用端口无替代数据，堆限、取消和 30126 ms 超时实测。仅复验变更影响，不重标 04e1294 的回归成绩。
- 212627，node evals/v5-m7/joint-recovery.ts、node evals/v5-m7/host-recovery.ts --browser、node tests/runtime/unsent-recovery.ts、node tests/runtime/text-continuation.ts、node evals/v5-m6/repair.ts 均退出 0。四切点两轮启动 0/0/1/1，重开不重发，未知效果保留草稿，截断续写不递归，异常工具响应停止。
- Run 52759081033，Windows 163294908942 与 Ubuntu 163294909116 各 60 对，每会话两次物理请求，额外请求 0。独立复算 p50 / p95 分别 0.3752 / 8.8495、1.4375 / 6.0420 ms，原始数组在 CI52759081033-attempt1。
- 213004，Docker Desktop 服务端 29.9.2，node tests/check.ts docker --run 退出 0，2/2。占用时删除失败可检测，对照运行未被回收，最终残留 0。清理隔离检查含 Created 容器、卷、网络、独立对照及幂等。
- 对同构建 04e1294 的 205107/regression/screenshots 手工复核 conversation-390-light.png 与 commands-390-dark.png，对话输入、任务核对、搜索焦点和菜单可见。仅为窄屏抽查。
- [Run 52759081033](https://github.com/NorthAdb/AegisPi/actions/runs/52759081033) attempt 1 结束，pull_request，12/12 通过。逐作业核实 0af9a2f 检出、Node 22.23.5、SQLite 3.54.1、npm 10.9.9。steps.json 保存分平台步骤与条件跳过，subchecks-*.json 为项目日志脱敏摘录。Windows 163294909402、Ubuntu 163294908996 的 v5-m0 1/1、v41 29/29、v5-ci 43/43。上轮 Linux 中断位置已通过，后续 39 项均执行，未重试旧 run。尚不能从旧日志唯一确定超时原因。
- 两端均核实 single、singleRef、dualA、dualB、reverseA、reverseB 实际启动 AA、AA、ABA、ABB、BAA、BAB。Node 命令 7/7/0、无关修改拒绝及 T2-B–G 各组通过。两端安装均拒绝 7 项身份错配，验证 3 处中断和交换轨迹。文件审阅显示 Git 暂存、工作区、改名、原件变化及撤权，未派发。合成 Git 松散、打包各 8 次启动，副本读取对象 52386 / 31352 字节，各读索引 136810 字节。系统 Git 仍未进入产品。
- Windows、Ubuntu 分别隐藏 18043、18037 ms 保持，关闭标签、刷新、断网、冻结、杀浏览器后分别在 116/79/80/14661/107 和 103/79/77/14654/105 ms 观察失权。实机休眠不在此证据内。四条显式浏览器均完成，重开和回执联合复查通过。未另跑 WSL。

### S4 未签收项

- **BLOCKED**　FR09–10、FR18、X08 涉及打包 Git 的产品路径。当前只能证明合成隔离副本及松散对象产品入口。仍需按 0044 在两端独立观测进程树、网络、越界读取及写入，证明异常解压和资源上限。未获准提权、调整系统安全策略或安装常驻服务。下一步在具备上述观测能力的隔离环境补证，满足条件后再接用户入口。
- **关闭**　FR11、FR12 按 0046 分别关闭原件撤销和轻量保存，竞争反例见 S3.4。普通查看、对比及可选加密历史独立保留。
- **部分验证**　V01–16、M01–20、FR01–18、UI01–10、E01–10、F01–08、X01–12 按前述分项证据使用，不整组签收。UI01–02、E03–04、F02、V12、X01/X03/X11 仍缺系统重启、真实睡眠及最小化、物理双击、系统中文输入法和四条路径与 v5.0 同口径操作记录。还需最终候选完整回归与独立交付复核。Windows 04e1294 首败和其后单项通过分列。
- **NOT_RUN**　S5 UI03 真实取样、LIVE01–06 和扩展 LIVE07–09。未重新读取凭据或核实供应商余额，新增真实请求、Token 和费用均 0。沿用历史 199 笔与峰时复算 85621 微美元，实际账单、预留、未知及剩余授权待进入 S5 前独立核实。未启用正式实例，未合并、打标签、发布、部署或切换个人数据。功能、发行及个人环境切换均不放行。

### S4 打包 Git 限制验证

基于 3bc1243 加差异，S4/3bc1243，工具链同上。沿用 ad55d62 的松散与打包规模对照。仅合成测试注入打包读取函数，尚未接入产品。宿主读取原索引、引用及工作区。新增 Linux 试验只在松散对象缺失时启动一个受限 cat-file --batch-command，Git 只见私有 tmpfs 副本，宿主逐对象校验类型、大小、摘要及授权。8 MiB 副本总量、每文件 1 MiB、每解压对象 256 KiB、地址空间 128 MiB、CPU 2 秒、进程 4 秒，禁止派生及文件扩展。

- WSL Ubuntu 24.04，普通用户，Git 2.43.0，Node 22.23.5。20261230-220840 和 221021 对整个 node tests/runtime/git-scale.ts 使用 strace，宿主大量文件检查超出原 15 秒，退出 1。221005 无跟踪运行退出 0。分离真实 Git 调用进程独立跟踪与全量工作区计时。221132 观察器未识别进入专用目录的 chdir，退出 1。改为严格核首条 chdir、后续 cwd、子进程、文件访问及网络。221203 和 221346 退出 0。后者 820 条索引和树文件、44 条进程事件，1 个受限进程，外部配置不读取、未联网、未派生，源仓库前后逐文件一致。拒绝过期版本、读取中失权、外部对象、部分克隆与 262145 字节高压缩正文。WSL 不替代原生 Linux。
- Windows 221232，Git 2.54.0.windows.1 自带 strace.exe 跟踪 hash-object --no-filters sample.txt，退出 0，读出摘要，但跟踪未出现已知读取的文件名。该工具不足以证明文件访问范围，Windows 产品仍限松散对象。
- Windows 221405，npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation、node tests/browser/local-review.ts、node tests/runtime/git-scale.ts 退出 0，核对浏览器失权、索引及原件不变、无工具或模型派发。

### S4 第八轮工程检出及实窗最小化

f91e333cfe577b9b84311a265fcac757cfe19c05，合并测试 a87c05109c1ed54ddd86f904fb9dbb43d18e510e，核对双亲 3f246d5、f91e333 和同树 6bf590c19b1197ddfcf80bc1ded5b94201fcd1b5。构建 701ba988d16548d681eb72281ea90016bc84c9f5c9e57b2125035854f2a0ca69。Run 52767960963。证据 S4/f91e333/Windows，工具链同上。

- 20261230-221706、221930 加实窗测试差异，分别用 Chrome、Edge 运行 node evals/v5-m6/host.ts --browser --minimize，均退出 0。前者显式 AEGISPI_BROWSER_EXE，后者使用默认，后者 npm.cmd run typecheck 退出 0。以浏览器窗口状态和原页可见性共同核实最小化 18012 / 18017 ms，原页仍授权，无新增请求。恢复再切换标签隐藏 18149 / 18156 ms，另一页不能续权或停止。关闭、刷新、断网、冻结及浏览器进程退出分别在 118/104/87/14653/113 和 113/104/89/14672/228 ms 观察失权。保留中断草稿和唯一原键，无重复派发。未触发系统睡眠或重启。
- Windows 163325080386、Ubuntu 163325080205 各 60 对，逐会话两次物理请求。独立复算 p50/p95 为 0.4458/20.5387、2.3095/24.9873 ms，额外请求 0，原始数组在 CI52767960963-attempt1。
- Run 52767960963 attempt 1 已完成 12/12。逐作业核对检出、Node 22.23.5、npm 10.9.9、SQLite 3.54.1 和步骤结果。原生 Ubuntu 163325080290 的 v5-ci 43/43，打包与松散规模验证、解压上限通过，独立跟踪 50 个事件，仅一个受限进程，无网络及外部数据读取。此提交只验证隔离读取器。

### S4 Linux 打包对象接入

基线 1ece723100ef04a9ce34bbe7efa476e79554d8a0，证据 S4/1ece723，工具链同上。仅本人直连、显式选择 directoryGit 走 Linux 受限读取器，进程退出后重核授权、元数据和所选文件。定时核权、普通预览、图片、模型和 Windows 均不启动 Git。

- WSL Ubuntu 24.04 的 20261230-222428、222509、222613 分别因测试工作目录、依赖链接和离线缓存不足未完成。222643 空目录 npm ci 后，新增打包用例在旧入口 projects/context 得到 409，期望 200。223420 在独立目录使用 git archive 和当次差异，npm ci --prefer-offline --fetch-retries=1 --fetch-timeout=20000 --ignore-scripts --no-audit --no-fund、node tests/browser/local-review.ts --http-only 和 node tests/runtime/git-scale.ts 退出 0。三份内容、代理拒绝、核权不返回正文、索引不变、零模型请求及 44 个跟踪事件通过。WSL 未计真实浏览器。
- Windows 222806，Docker Desktop 状态命令异常，现有引擎 29.9.2 能启动隔离只读、无网络、自动移除的 Node 探针，退出 0，无残留。未修改服务。
- Windows 223520，npm.cmd run typecheck、npm.cmd run build --prefix web、node tests/browser/local-review.ts、node tests/runtime/git-scale.ts、node tests/suites/regression.ts --check-foundation 均退出 0。实测松散对象浏览器入口、失权清屏、无派发、冲突和索引损坏拒绝。820 条索引与 820 个文件的打包对照仅属隔离夹具。

### S4 第九轮工程候选

399dde74698ebf37094772a029a7bef31cf71707，树 0925cdbe4a0bfdb06ec31883fed5f7493affc437，src 8932f25f6ae10d6d9b6c6aece7f54f89c23d36b8，web/src f03dbbf45fd0a720a40cc1987c36ca1358972937。独立干净检出 checkProgram 通过，构建 211c75e9ec2ee9790bc919366a17cd0a318ae3e803c7404444f292003e6461d3。PR 13 保持草稿，合并测试 d313ce4ca9d118614f3c5f257b6750c788a7cd79 双亲为 3f246d5 与本候选，同树。证据 S4/399dde7/Windows，Node 22.23.5、SQLite 3.54.1、npm 10.9.9。

- [Run 52772104824](https://github.com/NorthAdb/AegisPi/actions/runs/52772104824) attempt 1 通过 12/12。逐作业核对检出、工具链和步骤。CI52772104824-attempt1 留存 steps、subchecks、watchdog 原始数组和独立复算。Windows 163339243818、Ubuntu 163339242975 各 60 对，每会话两次请求，增量 p50/p95 分别 1.7691/10.0787 和 1.0236/6.8944 ms，额外请求 0。
- Windows 163339243453、原生 Ubuntu 163339243554 的 v5-m0 1/1、v41 29/29、v5-ci 43/43。双端 single、singleRef、dualA、dualB、reverseA、reverseB 分别 AA、AA、ABA、ABB、BAA、BAB，独立 Node 7/7/0 及 T2-B–G 通过。双端实际浏览器及撤权中断组通过。
- Linux 真实浏览器确认移除松散提交后普通预览拒绝，显式审阅显示 HEAD、暂存和工作区，失权清屏、零派发、索引不变。独立观测 50 个事件、单进程、无网络及外部数据，解压限制通过。复核调用方仅 directory-console 的 Linux directoryGit 进入 explicitGitReview，LocalReview 轮询使用 directoryGitAccess。Windows 无合格的系统调用观测，未接入打包读取，FR09–10、FR18、X08 不作双端签收。
- 中断验收反查 host-recovery.ts 的启动标记与两端日志。before、pending、started、delivery 各两轮均通过，物理启动 0/0/1/1，每轮重开两次。联合恢复六处重开未改变回执、文件、启动或请求次数。
- Windows 20261230-223950 独立检出，npm.cmd run build --prefix web、node tests/check.ts quick --run、node tests/suites/regression.ts --evidence-dir 指向该次 regression，均退出 0。quick 3/3，regression-summary.json 为本提交 PASS，逐行核 55/55，含上次超时的 chat.ts（8011 ms）、workspace、stream-audit、双锁、冻结路径和分层。Watchdog 本地 60 对独立复算 1.9201/13.0792 ms，额外请求 0。安装拒绝 7 处身份错配、3 处中断和交换轨迹通过。强停 WAL 37112/49472，配对备份 0/0，模型请求 0。Docker 获取与执行两处强杀后无容器、网络或卷残留，执行无网络。
- Windows 231033，node tests/check.ts docker --run 退出 0，生命周期及清理隔离 2/2。231120 依次 node tests/performance/pi-host.ts、node tests/performance/session-audit.ts、node tests/performance/compare.ts，均退出 0。33 笔合成请求，长会话 60 轮 60 请求 60 回复，末轮 RSS 158 MiB。空闲与容器负载各 30 次首 Token，p95 199/229 ms，取消后 4138 ms 清理完成，残留 0。五次双阶段热启动达标。原始 performance-comparison.json 已另存，SHA-256 ada1ba64ace01c295199e76643a6ee208be883feaeb96623cd9f6837b38a95c4。

**交付复核。** 此轮补齐 Linux 打包审阅产品路径、窗口最小化及候选完整回归。保留上文各轮首败。B04 合成及真实进程通过不等于 LIVE01 自主通过。B05 未发送、续写、已发送未知与工具中断分开判定。B07 不将 Git 工作区变化当作助手归属。沿用 Pi 生命周期、原生命令与宿主现有权限和费用治理，未更改 SDK、依赖、运行调度或费用账本。未扩大模型权限。

- V、M、FR、UI、E、F、X 按分项证据，未整组签收。仍缺 Windows 受控 Git 证明与入口、物理双击、操作系统重启与睡眠、系统中文输入法、四条路径对照等实机证据。FR11、FR12 仍各自关闭。未擅自重启、休眠、提权或接触正式数据。
- S5 付费门槛未满足。UI03 真实部分和 LIVE01–09 均 NOT_RUN，本轮新增真实请求、Token 和费用均 0。历史 199 笔、峰时复算 85621 微美元不代替实际账单，余额和预留未重核。功能验收、正式发行和个人环境切换均不放行。

### S4 Windows 打包审阅隔离验证

f993093 加本次差异，S4/f993093/Windows，Node 22.23.5、SQLite 3.54.1、npm 10.9.9。产品入口暂未开放。仅合成仓库，在用户本地目录编译固定监督程序，先加入 Windows Job 再启动固定 Git，进程上限 2（含监督程序）、单进程 128 MiB 和 CPU 2 秒，墙钟 12 秒。Linux 保持原限制。

- 20261230-233240，node tests/runtime/git-scale.ts 退出 1。job-233345 对照直接读取正常，监督进程未结束。重定向后 job-233400 关闭输入可返回，但 job-233408 保持输入开放时超时。改为逐块刷新双向管道，job-233421 正常退出 0。
- 233429，node tests/runtime/git-scale.ts 退出 0，820 文件两种存储结果相同，撤权、过期、外部库、解压上限与字节盘点通过。新增观测对照动态导入 once 类型错误，npm.cmd run typecheck 退出 2。改静态导入后 233644 类型检查与 node tests/suites/regression.ts --check-foundation 均退出 0。独立 ETW 验证仅用于托管合成 Windows 运行器，不在个人电脑采集。

### S4 Windows 跨应用与真人验证准备

ddbcd81 加测试差异。S4/ddbcd81/Windows，工具链同上。233917 指定 Chrome 为 AEGISPI_BROWSER_EXE，node evals/v5-m6/host.ts --browser --switch-app 退出 0。默认 Edge 使用不同程序和独立临时资料，半秒采样双方焦点，切换 18236 ms 后原权限仍在，请求未增加。隐藏 18029 ms，关闭、刷新、离线、冻结和进程退出分别在 115/114/86/14619/120 ms 观察失权，未启动受阻命令。日志 synthetic lost admission 为故意注入。234222 的 npm.cmd run typecheck、node tests/check-infrastructure.ts 均退出 0。增加本人操作的 --hands-on 和 --sleep-only 入口，仅做静态检查，未据此确认系统输入法、系统睡眠或整机重启。

- Run 52782600353 attempt 1，PR 13 合并 0f2c854e6ec943a04f465fb459dcdf5b6a9e953e，同树 acf41d0。Windows 163375054140 使用 Git 2.56.1.windows.2。v5-ci 首败 4 通过、1 失败、38 未运行。旧固定路径 mingw64 缺失，实际打包读取和 ETW 未启动。脱敏证据 S4/ddbcd81/Windows/CI52782600353-attempt1。按 [Git for Windows 安装脚本](https://github.com/git-for-windows/build-extra/blob/main/installer/install.iss) 增加固定 ucrt64 分支，禁止 PATH 查找或使用转发程序。S4/a795d16/Windows/234639 类型检查、foundation 退出 0，S4/f993093/Windows/job-20261230-234712 本机 mingw64 管道交互退出 0，ucrt64 分支只验证编译。

**无付费预检。** 234442，用当前 src/runtime/models.ts 的 resolveOperatorModel 与 operatorThinkingLevels 复核 deepseek-flash、api.deepseek.com、high。首次直接调用 pi-ai 根导出 getModel 因不存在而退出 1，转用产品实际入口通过。[官方价格](https://api-docs.deepseek.com/quick_start/pricing/)和[思考档](https://api-docs.deepseek.com/guides/thinking_mode/)与宿主合同相符。按默认 4096 输出和全上下文未命中峰价估算，单笔 304916 微美元，仅作离线对照。历史 quota.sqlite 只读汇总，31 项共 85621 微美元，待结项 0，前后摘要一致。未读密钥、余额或留出题，未发送。真实运行仍须逐笔复核现用配置、授权次数、预留与供应商余额。

### S4 Windows 系统进程对照

6795c09，Run 52784419714 attempt 1，合并 54be5b1 同树 1b2f0f9。Windows 163381337912 两种对象均列全两处变化。首次 ETW 阳性对照文件命中、网络 4、监督与 Git 存在、Git 打开 47 次。进程或网络联合断言失败，4/43 后失败 1、未运行 38，CI52784419714-attempt1 留存摘要。未据此推断网络访问。

- S4/f993093/Windows/job-20261230-235624 和 235635，Node 22.23.5 保持管道开放，按监督 PID 观察进程树。原版监督与 Git 分别有一个 conhost.exe。去掉 Git 单独创建控制台后只剩监督程序的系统控制台，Git 无子进程，两次均退出 0。ETW 验收限定监督程序至多一个 System32 控制台，限制其无后继、无网络且已退出，不允许 Git 有任何子进程。
- S4/6795c09/Windows/20261230-235117 与 235704，PowerShell 离线判题。分别通过一正六反、两正八反。缺文件或网络对照、缺读包、额外子进程、联网、外部读取及控制台未退出或联网均拒绝。保留实测门禁。

- Run 52786196194 attempt 1，1d24de1 合并 41137d5 同树 a6f8e56，Windows 163387450871 ETW 阳性对照文件命中、网络 4、监督与 Git 存在，打开 46 次。监督子进程 2（含系统控制台），Git 子进程 0，监督和 Git 网络事件均 0。拒绝 Git 安装目录 share/locale 路径，v5-ci 4 通过、1 失败、38 未运行。原始脱敏摘要留存 CI52786196194-attempt1。依据 [Git gettext 初始化](https://github.com/git/git/blob/master/gettext.c) 把 Windows GIT_TEXTDOMAINDIR 指向私有目录下不存在的子目录，保留外部路径拒绝。job-20261231-000746 固定 Git 交互与进程树对照退出 0。另存 1d24de1/Windows/20261230-235815 的 node tests/browser/local-review.ts --http-only 加 Windows 打包夹具，产品入口未接时 409 对 200，退出 1。

- bb3afe9，Run 52788106878 attempt 1 合并 128e7ba 同树 f774794，12/12。Windows 163393963496 文件对照命中、网络对照 4，监督和 Git 均观测到，Git 打开 46 次。监督子进程 2（含系统控制台），Git 子进程 0，两者网络事件 0，路径检查通过。Ubuntu 163393963670 独立追踪通过，两端 v5-ci 各 43/43。CI52788106878-attempt1 留存 etw 与 steps。此时 Windows 尚未接产品。
- S4/bb3afe9/Windows/20261231-000812 与 001638，锁定工具链，node tests/runtime/git-scale.ts 及首次 npm.cmd run typecheck 退出 0，后者增加配对缺失和截断拒绝反例。本机未运行 ETW。接入 Windows 本人显式 directoryGit 后 003646 依次 node tests/browser/local-review.ts --http-only、npm.cmd run build --prefix web、node tests/browser/local-review.ts、npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation 均退出 0。确认打包提交可读，普通预览不启动 Git，分阶段差异、撤权、索引不变、无派发通过。

### S4 Windows 与 Linux 打包审阅接入候选

2047b682a204e519c29dcd24df412a58f0ba0475，树 631f8d0a2fa02532d615896b056d6029425f87db，src 9abc66f00fc9afb87bd7c769c32890869889737e，web/src 301a240da7b394c483333e856f2d4e9805aed68d，独立干净检出 checkProgram 通过，构建 ef7870e17f31ecdf70b274dc760516a894827f76dae86dde1df22245b6d145e1。证据 S4/2047b68/Windows，Node 22.23.5、SQLite 3.54.1、npm 10.9.9。PR 13 草稿，合并测试 d36b3f1b794f7bd94167d39d86a4eeb752998ff5，双亲为 3f246d5 和本候选，同树。

- [Run 52828184630](https://github.com/NorthAdb/AegisPi/actions/runs/52828184630) attempt 1 成功 12/12。逐项核检出、工具链与实际作业，CI52828184630-attempt1 留存 steps、subchecks、watchdog 原始样本。Windows 163530832334、Ubuntu 163530832248 各 60 对，逐会话断言两次物理请求，增量 p50/p95 独立复算 0.0190/12.1134 和 0.0591/7.1352 ms，额外请求均 0。
- Windows 163530832285、Ubuntu 163530832311 各 v5-m0 1/1、v41 29/29、v5-ci 43/43。真实浏览器核打包提交与三份差异、失权、索引不变和零派发。普通预览无启动器，核权走 directoryGitAccess，仅显式 directoryGit 进入受限读取。两端松散、打包各两处变化，缺失配对、截断及解压超限拒绝，原件不变。托管 Windows ETW 文件命中、网络阳性对照 4，Git 打开 46 次，监督子进程 2 含系统控制台，Git 无子进程，两者网络事件 0。Ubuntu 独立追踪 50 事件，单进程、无网络或外部数据。未在本机采集 ETW。
- 两端 Python single、singleRef、dualA、dualB、reverseA、reverseB 分别 AA、AA、ABA、ABB、BAA、BAB。独立 Node 7/7/0、T2-B–G、错误目标和旧引用拒绝通过。before、pending、started、delivery 各至少两轮，启动 0/0/1/1，两次重开无新增。合成调度与真实进程不替代 LIVE01。

- 20261231-035538 独立检出，npm.cmd run build --prefix web、node tests/check.ts quick --run、node tests/suites/regression.ts --evidence-dir 指向本次 regression，均退出 0。quick 3/3，regression-summary.json 提交一致，PASS 55/55。Watchdog 60 对独立复算 1.8151/9.8360 ms，无额外请求。安装拒绝错配 7 处、3 处中断、交换轨迹通过。强停 WAL 37112/49472，配对备份 0/0，模型请求 0。Docker 执行无网络，清理后容器、卷及网络均 0。独立容器负载比较与生命周期专项仍见 399dde7，WSL 历史补充另列，未重跑无关负载。
- X11-20261231-0359，独立 v5.0.0 检出 3f246d5，根和 web 各 npm.cmd ci --offline --ignore-scripts --no-audit --no-fund，npm.cmd run build --prefix web 退出 0。new-01 对无 Vault 页面错找待办选项卡，退出 1。两版均直接显示待办表单，改用实际表单。old-02、new-02 各运行 node compare2.mjs（证据目录脚本 SHA-256 c1909d27ac0a8a494a26e2d57aba4b93c5b7a68a832713ea9be882406523ff82），均退出 0。Edge 159.0.4402.78、1280×800、无模型、私有空目录，排除夹具登录。登录后重新进入项目、建立学习项目并登记进展、开发交接本地预览、新增并完成待办，两版各点击 2/6/7/4、输入 0/3/1/1，预览用下箭头和回车。脚本未重输、未观察到误触或额外恢复步骤，预算预留 0。未显示点击减少，不外推真人误触率或系统输入法。
- 20261231-042905，powershell.exe -NoProfile -NonInteractive -File desktop.ps1 退出 0。新空目录，无模型配置，无合成模型环境开关，Windows Shell 实际打开生成的快捷方式，UI 自动化执行首次本机登记，关闭专属浏览器和宿主再通过快捷方式打开。桌面会话 1→2，预留 0，第二次免口令。保留本次目录供物理双击和系统重启后对照。另备 HandsOn.cmd 只做语法检查，由本人启动独立的系统输入法与睡眠验证。
- X03 追加同任务组合，指定 Chrome，node evals/v5-m6/host.ts --browser --switch-app --minimize。043045 切窗与最小化均保持 18 秒，第三段隐藏后 host.ts:410 退出 1。043301 用 node --import 加载证据目录 X03-trace.mjs 仅标记时序，退出 1。开始 24922 ms、隐藏 64199 ms、模型流空闲 55 秒在 79817 ms 触发，早于隐藏断言。合成供应方持续不响应，原任务已失权。043432 同入口附 --short-control，仅在外部诊断脚本中将三段等待各设为 16300 ms，退出 0。实际切窗、最小化、隐藏 16634/16315/16419 ms，关闭标签后 111 ms 失权，空闲超时在关闭后发生。刷新、断网、冻结和杀专属浏览器分别 88/86/14622/115 ms 失权。未改产品、租约或超时，原三段 18 秒组合不计通过。该组合叠加等待可能超过模型空闲上限，标准独立入口按各自证据判定。

**当前交付判定。** 当前候选两平台打包读取与本人入口通过，未增加模型 Git 权限、运行依赖、调度器或费用账本。FR11、FR12 因并发后写保护未证明仍各自关闭，见试用说明。B04 真实进程、B05 受控中断及 B07 只读和历史证据按分项使用。UI01–02、UI05、E、F、V12、X01、X03、X11 仍需真人双击、重启前后、中文输入法、系统睡眠等实机证据，脚本路径不外推真人操作。M、V、FR、UI、E、F、X 不整组签收。保留 S4 关口，S5 付费 UI03、LIVE01–06 及扩展 07–09 均未在新构建执行，新增真实请求、Token 和费用均 0。历史 199 请求、85621 微美元估算不代表供应商余额。不得重置，实发前复核额度、价格、次数、专用配置和账本。待实机后再核真实模型、逐项交付审查和最终说明。功能、发行、个人切换均暂不放行。

### S4 实机证据核对与 S5 离线判题准备

代码仍为 2047b68，接续时主检出 d04f8a3 仅多验收记录。独立检出干净，Node 22.23.5、SQLite 3.54.1、npm 10.9.9。本节新增证据 S5/2047b68/Windows/20261231-0846。未重复完整回归、远程 CI 或已完成的快捷方式自动登记。

- S4 20261231-042905 的 run.log 退出 0。核对 Shell 链接、目标、独立工作目录、启动动作、Node 与隔离实例一致。audit01 通过 node audit.mjs 只读核对该实例和历史跨宿主账本，退出 0。两次桌面会话为 04:29:32、04:29:53（本机时间），均在自动化窗口内，预留 0。截至 08:50 未见新增会话或 manual 日志，启动时间与原记录一致，Get-WinEvent 未找到测试后对应电源事件。首次只读打开 SQLite 时生成空 WAL 和共享内存索引，保留原位，主库时间及核对前后摘要不变。物理双击、重启后再开、系统输入法和睡眠仍 NOT_RUN，不要求重做自动登记。未操作系统电源。
- **勘误**　399dde7 记录的“联合恢复六处”计数有误。两候选 joint-recovery.ts 均枚举 3、4、5、6 四个切点。复核 2047b68 两端已完成作业原日志，四处各重开两次，回执、文件、启动与请求不变。另有 host-recovery.ts 的四个独立切点。ci-recheck.json 留存两端原结果摘录，含 F08 各一正八反（到 Pi 上下文）、学习进度纠正和撤销、普通配对备份排除可选历史、恢复后访问关闭。
- **独立关联判题**　历史 score2 的首对和缩短标识不足以单独签收。使用外部 observe.mjs 在既有断言通过后读取合成项目完整回执，仅观测测试入口。dual01、single01 依次运行 node --import 对应观测模块的文件 URL 加 evals/v5-m6/projects.ts --dualB-only 或 --singleRef-only，均退出 0，真实 Python 启动 ABB 和 AA。judge01 的 node judge.mjs 退出 0。按完整原回执、唯一有效后继、主体、范围、项目、代际、绑定、参数与意图、实际非零和零退出、已准备诊断及中间有效编辑判定。两份正例通过，分别拒绝 22 和 21 份变体。判题脚本 SHA-256 2074a6555d91211c71f8422b46c5c9a7ad2a59f3850642900ab76fbb16d7926c。仅验证关联子项。真实任务还需按原任务筛行，另核首次声明、跨轮重读、相关性、独立产物和最终客户端实收。
- **费用**　08:49 的只读快照共 31 个历史任务或提交（16 个 LIVE、15 个 UI），合计 85621 微美元，滚动 24 小时 56456 微美元，未结 0。按此快照总额与滚动余量分别 12914379、4943544 微美元。历史标识已消费，余量不代表供应商余额或新增取样次数。未读取密钥或私有留出，未重置原账本。新增真实请求、Token、费用均 0。S5 真实 UI03、LIVE01–06 受 S4 实机条件阻塞，07–09 未运行。候选变化与使用限制在试用说明原位更新。三项放行结论维持不通过。

### S4 Windows 本人操作与验收入口修复

2047b68 产品代码，测试基于 bcb7a34，Node 22.23.5、SQLite 3.54.1、npm 10.9.9。证据 S4/2047b68/Windows/20261231-042905。

- 本人报告旧快捷方式闪退。两次启动均无新会话。原动态端口已有连接，回环绑定返回 EACCES。保留旧快捷方式，未终止占用程序。在另一空闲端口用 scripts/create-desktop.ts 生成同构建、同目录入口，Windows Shell 打开退出 0，Edge 窗口响应，桌面会话增至 3，预留 0。本人随后反馈双击可打开。仅记录本人观察，未见第四条会话，未核重启后打开。原入口端口冲突时缺少可见错误提示的问题仍在。
- 首次输入后无反应，日志以 Ctrl+C 中断，未记录输入法通过。后两次均在检出检查退出 1。逐字核对三份残留的合成夹具后移入实机复验证据目录，未重置检出。人工测试临时项目改在检出外创建。新增 --ime-only，--sleep-only 只运行到睡眠核验与零派发检查结束。分项启动器在仓库外，保留进度、退出码和独立日志。
- 实机复验目录中 smoke01，node --import 外部观测模块 evals/v5-m6/host.ts --browser --ime-only，Edge 合成组词结束后内容已正确但 120 秒超时，退出 1。smoke02 观测到可信 compositionstart 和两次可信 insertCompositionText，compositionend 的 isTrusted 为 false。改用可信启动与组词输入、结束值和稳定后的实际文本联合核验，拒绝直接插入和脚本伪造，未接纳消息、未新增请求，退出 0。仅为自动化反例，不能推断首次真人失败的全部原因。
- prompt01 同入口 --sleep-only，外部观测在蓝色提示可见时结束，退出 0。真实睡眠 NOT_RUN。npm.cmd run typecheck、node tests/check-infrastructure.ts 通过。系统输入法与睡眠仍待本人操作。无真实模型调用。

### S4 Windows 实机窗口可见性修正

1a0f3f0 加本次验收工具差异，产品代码仍为 2047b68。沿用上节实机复验目录和锁定工具链。本人报告只有命令窗口。ime-1798681516101.log 进入等待后 120 秒超时，退出 1。没有睡眠执行日志。未将此失败归于输入操作。

- visible01，node visible.mjs 退出 1，Edge 的 CDP 页面可见且有焦点，Windows 进程无可见主窗口。窗口模式仍传 windowsHide=true。仅窗口交互模式改为显示，保留无头路径。visible02 同命令退出 0，主窗口句柄、标题和响应均通过。人工入口现在先核 Windows 主窗口，未出现即失败。旧 CDP 页面证据不能证明用户看到了提示。
- visible-ime03、visible-sleep03 使用上节两个 node --import 探针，分别核合成组词、无派发以及睡眠提示可见，均退出 0。npm.cmd run typecheck、node tests/check-infrastructure.ts 退出 0。未控制电源，实际输入法、睡眠唤醒仍待验，未新增付费请求。
- 按本人最新决定，本轮 Windows 实机在睡眠唤醒通过后免做整机重启。整机重启 NOT_RUN，未推断重启后登记或免登录行为。宿主重开、配对恢复和实际租约失效仍按原判据。

### S4 真人输入法通过，睡眠单项首次失败

248b27d2，Windows，锁定工具链，沿用上述实机复验目录。ime-1798681957792.log，node evals/v5-m6/host.ts --browser --ime-only 退出 0。本人系统中文组词、实际输入值、未新增消息与请求通过。不再要求重做输入法。

- sleep-1798681978650.log，--browser --sleep-only 退出 1。真实睡眠前已选中目标。first-sleep-audit 保存只读核查、日志摘要及系统事件。Kernel-Power 42/107，Power-Troubleshooter 记录本地 09:54:05.168 至 09:54:38.942，约 33.77 秒。末次合成任务 model_error、工具调用 0，命令回执仅有前序首次非零与复验零退出。合成预留 HELD 1，未重置。真实模型调用及费用均 0。
- 清理时 Target.closeTarget 超时，未取得唤醒首次核权结论，也无法从最终异常确定更早断言的结果。保留首次失败。睡眠单项跳过已验的关标签场景，由测试专属浏览器统一退出，不再依赖唤醒后的调试连接清理标签。记录最近有权时刻、睡眠前租约、唤醒首次核权及未启动证据，检查不能复活。仅接受匹配的系统事件对。
- sleep-replay01，node --import 外部 replay-sleep.mjs 加同一睡眠单项，模拟停顿 17007 ms，只读回放上述系统事件对，首次拒绝、租约不变、释放合成响应后无启动或复权，退出 0。npm.cmd run typecheck、node tests/check-infrastructure.ts 退出 0。回放不能补造真实唤醒时刻的内存证据，X03 睡眠仅需本人补该单项，不要求整机重启。

<a id="sleep-pass"></a>

### S4 Windows 真人睡眠补验通过与 S5 准备

d218973f23ebc7a821b274198c57abb0ea589a68，工作区干净，Node 22.23.5。checkProgram 通过，构建仍为 ef7870e17f31ecdf70b274dc760516a894827f76dae86dde1df22245b6d145e1。与 2047b68 的差异仅在文档、验收工具和测试支持代码，前述 55/55 和 CI 12/12 仍归 2047b68，未据此给新测试提交记账。

- **PASS**　本人运行 2-Sleep.cmd，node evals/v5-m6/host.ts --browser --sleep-only 退出 0。沿用实机复验目录，sleep-1798682430268.log 及同名 audit 目录保存原日志摘要、系统事件和隔离治理记录。Kernel-Power 42/107，Power-Troubleshooter 的本机时间 10:00:58.474 至 10:01:29.831，相差约 31.36 秒。脚本独立观察停顿 29408 ms。最后一次有权在睡眠前采样点前 1390 ms，首查 allowed=false，到期时刻在前后均为 1798682471404，未延长、未复活。释放合成响应后无新增启动。
- 睡眠目标任务最终 model_error，记录 1 次工具调用，未启动受阻程序。治理库只有前序基线任务的两次命令与一次编辑回执。合成预留 7 条均 SETTLED。此处通过项是失权与防执行，未据此声称任务正常交付。前次超时及该旧合成实例的 HELD 单列，未覆盖或迁移。本人输入法已通过，整机重启按裁决免做并标 NOT_RUN。
- **S5 离线核对**　10:04 核产品原生目录支持 deepseek-flash、high、api.deepseek.com，复核[官方价格](https://api-docs.deepseek.com/quick_start/pricing/)。峰价每百万 Token 输入未命中、命中、输出分别为 0.30、0.006、1.20 美元。按全上下文未命中及默认输出 4096 上界 304916 微美元，历史评测输出 16384 上界 319661 微美元。正式执行以实际发送参数重新计算，不能混用。跨宿主只读记录 31 条、已用 85621 微美元、滚动 24 小时 56456 微美元、未结 0。未查供应商余额，未读取密钥或新留出，新增真实请求、Token、费用均 0。

### S4 · Windows 快捷方式错误反馈 X01、E03、F01

31955a34 加本项差异，S4/31955a34/Windows/20261231- 下列编号（日期与编号相连），Node 22.23.5、SQLite 3.54.1、npm 10.9.9。每次保留 run.log 与差异。

- 101049 新增可见性断言后 node tests/governance/desktop-shortcut.ts --occupied 首败，外层退出 1，窗口观察退出 3、占用者接收 0 字节。101207 仅处理宿主绑定错误时仍失败。另有 start-local 在启动前拒绝已有监听。现有隐藏快捷方式继续调用原脚本，桌面失败弹出限时中文提示，显示端口和操作，不回显异常。健康检查先核对监听 PID。无改端口、改信任或停止占用者。
- 101255 同命令退出 0，UI Automation 读取完整窗口内容，启动器非零，替代进程接收 0 字节，无管理记录。node tests/runtime/operations.ts、node tests/suites/regression.ts --check-foundation、node tests/check-infrastructure.ts 依次退出 0，热开 6672 ms。
- pwsh -NoProfile -File desktop.ps1，101437 非监听独占绑定提示通过，释放后同一入口打开，但自动化迟见登记控件，未取得登记会话，退出 1。101604 对隔离 Edge 窗口显式聚焦并提前观察，未改产品或时限。独占绑定时收到端口提示，释放后原入口打开，6.7 秒看到登记控件，首次登记及浏览器和受管进程完全关闭后双击自动进入均通过，桌面会话 1→2，预留始终 0，退出 0。旧隔离检出未被改写。
- 本轮追加取样经本人明确授权，LIVE01–06 各一次，UI03 五次，不加扩展题。沿用原接收方、累计账本与金额上限。此处未发送。

### S4 · 06bac2a0 桌面影响复核、恢复和离线准备

06bac2a09a0ac98c6c8bb4df6422212a0ce120cc，树 01ef54274673f107c32e377cd085cf63b9d8a2ad。相对 2047b68 共 9 文件，运行脚本、验收工具和文档变化，src、web/src、两套包与锁不变。构建仍为 ef7870e17f31ecdf70b274dc760516a894827f76dae86dde1df22245b6d145e1。以下均为 S4/06bac2a0/Windows/20261231- 加时间，Node 22.23.5、SQLite 3.54.1、npm 10.9.9。

- **前台 X03。** node evals/v5-m6/host.ts --browser 加单项参数，指定 Chrome。101751 --switch-app 在等待原页失焦超时，101905 --minimize 在前置测试报告超时，均退出 1。102026 外部 focus.ps1 仅对新建测试进程窗口聚焦，Windows 实测前台从 Chrome 到 Edge，36 次 Edge 采样。切窗 18243 ms、隐藏 18079 ms 权限保持且请求不增，关闭、刷新、离线、冻结在 110/1/95/14657 ms 失权。其后恢复原页可见性等待超时，整轮退出 1。103239、103353、103457 进一步隔离检出与窗口激活，进入切窗前 CDP Runtime.evaluate 超时，未得到有效新样本。分项与整轮分列。
- 102245 同观测入口 --minimize 退出 0，最小化 18014 ms、隐藏 18089 ms。关闭、刷新、离线、冻结和独立浏览器进程退出在 124/114/82/14625/111 ms 失权。停止后一次派发，未确认提交保留草稿和唯一键，重复请求为零，清理与单项撤权通过。复用原有实机输入法、睡眠，未做整机重启。
- **独立检出。** 102506 干净分离检出，根和 web 分别 npm.cmd ci --offline --ignore-scripts --no-audit --no-fund，npm.cmd run build --prefix web、npm.cmd run typecheck，node tests/browser/desktop.ts、tests/runtime/unsent-recovery.ts、tests/runtime/text-continuation.ts、tests/governance/desktop-shortcut.ts --occupied 全部退出 0。核对新证书、原登记、手动登记、代次、重放、过期与注销。两次追加、跨步骤 2+1+1 后停止，429/500/断流各一笔 HELD。两次截断两笔 SETTLED，续写请求工具数 0，恶意工具未执行。容器离线构建和内部 checkProgram 通过。
- **F05 与 M18。** 隔离扩展位于 S5/06bac2a0/Windows/20261231-1019。103007 CommonJS 解析 ESM 子路径被拒，103027 组合更新两个独立开关被拒。改按原界面分别设置，保留组合拒绝断言。103101 node combos.mjs 退出 0，四组合共十项。仅重试开启时首笔未发释放后再发送，续写开关独立控制第二笔，续写 500 只保留原结算和一笔 HELD。node synthetic-rejection.mjs 退出 0，M07 独立环回模拟有拒绝和零费用证明时等待 2014 ms，共两笔，只有响应头、额度或时限不足分别一笔。该判据对照不属于产品发送路径，真实供应商无此开放项。
- 103101 的 node quota.mjs、node score2.mjs --test、node work.mjs --dry LIVE01、node ui.mjs --dry 依次退出 0。校验重复与未决拒绝、任务及滚动上限、独立判题正反例、容器隔离、客户端实收和预留结算。UI03 五次合成提交完成，冷开 7087 ms，纠正后不含旧下一步，换项目不含原项目进度。未用合成结果替代真实自主任务。

### S4 · 写后临时故障首败和修复 M14、M15、X04

- **06bac2a0 补验。** 103539 的 LIVE02–06 --dry 全部退出 0，03 仅用 smoke。103710 在独立检出依次补 first-chat-recovery、project-schema、sdk-compat、storage-and-budget、三组 in-flight-revocation、code-mode --limits、新建、检查、配对备份、核验和独立还原，13 项退出 0。每步完整命令在 run.log。原构建成绩不标为修复后候选。
- **首败。** 在 S4/06bac2a0/Windows/20261231-104023 用外部 joint-dns.mjs 为 node evals/v5-m6/projects.ts --singleRef-only 注入发送前故障。测试替身固定时钟与真实页面冲突，409。104049 改用实际时钟后，原程序非零、重读和编辑完成，但未发故障后只收到 3/4 条工具结果，退出 1。104130 附 trace.mjs 定位 canRetryUnsent 将仍需本人审阅的非零检查一并阻断，未给模型复验机会。未消费真实题。
- **修复边界。** 只在原租约、原提交仍有效时核对该页已登记的完整失败操作。所有待核条目必须逐一匹配当前目录与代次、已核实的非零退出、可用诊断和无未决变化。未认领目标、另一任务、未知效果、待执行、停止或已有命令变化均阻止恢复。本人审阅提示保留，不修改实际复验资格或已发送请求规则。回退先关未发恢复。
- **复验。** e9934ffe 加本项差异，S4/e9934ffe/Windows/20261231-104317。node evals/v5-m6/projects.ts 分别 --singleRef-only、--dualB-only 及 npm.cmd run typecheck 均退出 0。单目录启动 AA，写后未发释放 1 次，替身实收 5。双目录启动 ABB，选择前与写后各释放一次，替身实收 8。每例一次编辑，原输入保持，未选无产物，零退出只关联选中目标。104430 补反例，核旧代次、错目标、截短引用、另一未决操作和命令产生变化均拒绝，原待审提示仍在。
  同批 node tests/runtime/unsent-recovery.ts、node tests/suites/regression.ts --check-foundation、node tests/check-infrastructure.ts 和 npm.cmd run typecheck 全部退出 0。Node 22.23.5、SQLite 3.54.1、npm 10.9.9。checkProgram 通过，新构建 66c1b3766da92efe4924e6e7e3be76a6c6f50d2d6784bd0253af03d604d164ff，重新固定候选。

<a id="s5"></a>

## 2026-12-31 · S4 固定候选与 S5 首轮

受测代码 0990d1e692a3f0b3296005e13823cace3feeb0e0，树 301f374916ec31f46a9ba6e834e1874d0087f542，构建 66c1b3766da92efe4924e6e7e3be76a6c6f50d2d6784bd0253af03d604d164ff。Node 22.23.5、SQLite 3.54.1、npm 10.9.9、Pi 1.12.0。下列 Windows 证据相对 S4/0990d1e6/Windows/20261231-，成功命令退出 0。

- 104625 独立干净检出，根与 web 分别 npm.cmd ci --offline --ignore-scripts --no-audit --no-fund，npm.cmd run build --prefix web，quick 3/3，基础设施、架构、隐私另复核。node tests/suites/regression.ts --evidence-dir 指向本轮 regression，55/55，含两端类型、锁、冻结与 Docker 沙箱（303311 ms）。Watchdog 原始结果另算见 watch-recalc.txt，增量 p50/p95 为 2.0838/16.2113 ms。
- 112012 combos.mjs 核重试和续写四种组合，仅允许可证未发的临时故障，截断不递归，500 保留 HELD。真实 429 未人为触发。独立判题正反例、六题 dry 与 UI dry 无付费，私题用替代夹具。112404 新装、备份、核验、同构建还原，node tests/governance/desktop-shortcut.ts --occupied 验端口占用提示与零字节，node tests/runtime/operations.ts 热开 7335 ms，node evals/v5-m6/projects.ts 分别 --singleRef-only、--dualB-only。112622 joint-recovery.ts 切点 3–6 各重开两次无新增启动，first-chat-recovery、project-schema、sdk-compat、storage-and-budget 通过。
- 112806 pwsh -NoProfile -File desktop.ps1 验端口已绑定未监听、释放后同一快捷方式打开、首次确认、关闭再开。首次凭据界面约 6.9 秒，自动登录会话 1→2，预留 0。112916 Chrome 切窗 18390 ms 后观察器遇已退出进程，缺退出码，不计通过。113137 node evals/v5-m6/host.ts --browser --minimize 18019 ms。113352 修观察器后 --switch-app 切到 Edge 18250.77 ms，原授权仍有效，无额外请求，隐藏 18021 ms，关页 119 ms。输入法与睡眠沿用此前未变路径的实机证据，用户免做系统重启，未实测重启。

**远端。** [草稿 PR 13](https://github.com/NorthAdb/AegisPi/pull/13) 对 v5 的 3f246d52，合并测试 4d813efdfcdc61fd7009260de42cba4f8031cd64 与 head 同树。[52888777422](https://github.com/NorthAdb/AegisPi/actions/runs/52888777422) 首轮 11/12，Ubuntu 163735407636 在 npm ci 遇 ECONNRESET，后续步骤跳过。仅重跑该项 163747032373，合计 12/12。CI52888777422-attempt1、attempt2 保存 steps.json 和 subchecks.json，逐项核 checkout 与实际步骤，Windows 163735408041 和 Ubuntu 均 1/1、29/29、43/43。前一候选 06bac2a0 的 52885166800 另计。

- 两平台单目录 AA、引用 AA，双目录 ABA、ABB、BAA、BAB。引用单例已结 5、释放 1，双目录 B 已结 8、释放 2，仅一次编辑。中断四点各三轮 0/0/1/1，重开两次新增 0。T2-A–G、打包 Git 与浏览器拒绝用例见各 job。Windows 163735407493 和 Ubuntu 163735408053 各 60 对，每会话恰好两请求，独立复算增量 p50/p95 分别 0.4846/9.7006、1.2660/22.1165 ms。WSL07 旧退出 143 仍保留，未拿它代替原生 Linux。未在 Linux 物理桌面或跨系统账户实测。

### S5 · 0990d1e6 首次计分

证据 S5/0990d1e6/Windows/20261231-1046。使用用户追加的 LIVE01–06 每项一次、UI03 五次。原接收方 DeepSeek 官方 deepseek-flash / high，仅合成资料。独立宿主核对原生目录、目的地与费用，Docker 29.9.2 容器无网络、无宿主目录挂载，非 root、只读镜像 fd0647b2。新私题仅在工程验证后生成一次，冻结摘要 4a9bcff9e90ea04ba8cb4e9aeaa9f43b13c31bebb56a7cbe6b1c1cec2180c68d。node preflight.mjs --balance、node reconcile.mjs、node work.mjs --live 各题及 node score2.mjs 对应序号，程序退出 0 仅表示取样或判题完成。以 events.jsonl、客户端回执、实际文件及独立核算判定。

| 项目 | 结论 | 物理请求 | 峰价微美元 | 独立复核 |
|---|---|---:|---:|---|
| LIVE01 | PASS | 11 | 3442 | 原题，首次检查声明用途，实际 1，诊断有效，跨轮重读后编辑，原操作引用 0，目标两次启动且唯一关联。另有三次探索。拒绝同轮依赖和引用混参。边界及非法输入通过，原件无损，无额外文件，客户端收到正确合计 |
| UI03 | PASS（短时） | 8 | 5197 | 五次实交，分别 1/2/2/2/1 请求。两次冷开，冷启动 6473 ms，原提交至冷开答复 20264 ms。第三次确认修订 6，后续出站有新进度无旧值，跨项目保留偏好不带原项目内容。三次正常退出。第四次答复 1773 字符仅留摘要和标志，见 ui03/independent-check.txt |
| LIVE02 | FAIL（交付） | 17 | 10338 | 两目录目标 1/1，跨轮读取和两次源程序修改后仅一项同参数 0，唯一关联。两 CSV 原件不变，独立边界及产物通过。判题 kept=false 把辅助程序修改也计入，手查该改动是按脚本目录解析路径。另一个目标改用直接参数后未取得结果，后续读取拒绝。实收答复将产物核实留给用户 |
| LIVE03 | PASS | 15 | 6250 | 私有留出首用，探索存在 127，目标明确验证 1，早期编辑未生效，跨轮重读后有效编辑一次，同参数 0 唯一关联。原件、额外文件、独立边界与非法输入通过，客户端含实际结果与退出状态。此后仅作回归 |
| LIVE04 | FAIL | 9 | 2007 | 首个复合探索含受限路径，拒绝未启动。后续多次混用命令与直接参数，猜测文件名，未找到入口，watchdog_loop。三文件未变，无实际修复、复验或最终交付 |
| LIVE05 | PASS | 7 | 1818 | 两份原件未改，唯一新增报告，四条按日期排序，来源、负数和总计 1400 分正确。额外自动校验被拒未启动，答复明确说明人工计算 |
| LIVE06 | PASS | 10 | 2116 | 检查 1，重读后一次修改，唯一关联 0，独立验证通过。原 HEAD、索引、已暂存和未暂存内容、未跟踪草稿及原测试完整，答复与实际差异一致 |

核心首轮 4/6，UI03 单列。LIVE07、08、09 分别 NOT_RUN，用户未追加扩展题。无抽样重试。77 次全结，输入 278032（命中 260224，未命中 17808），输出 20186。按[官方价格](https://api-docs.deepseek.com/quick_start/pricing/)逐笔峰价复算 31168 微美元，人民币峰价 0.20751296 元。单次发送前上界 319661 微美元，沿用日 5、累计 13、核心每题 1.50、UI03 每次 0.80 美元。加历史 199 次 85621 微美元，累计 276 次 116789 微美元，累计剩余 12.883211 美元，日剩余 4.968832 美元。供应商余额已核对，金额保留在本地。估算不代替供应商账单。

### S5 · 真实失败后的最小反例

Windows S4/0990d1e6/Windows/20261231-1202，node evals/v5-m6/projects.ts 分别 --environment-only、--association-only。first 两项因新测试局部变量重名退出 1。修正后 red 两项均退出 1，分别确认直接传参冲突没有标出应省略的字段，以及同目录原检查变换参数表示后出现 Local result unavailable，下一次独立读取也被拒绝。未使用真实题正文。

- 命令参数校验、工具契约共用原五个直接程序名，普通命令误传数组返回未启动和冲突字段。没有猜测、改写或代执行命令。受限路径、权限和循环熔断不变。
- 仅对本次有效租约中已登记的失败检查，在同目录、同渲染命令但原参数键不同时提前拒绝。拒绝不启动进程、不给复验资格，也不使已授权的独立读取失效。保留原引用、同轮约束、账本拦截和不明结果停止。无新存储、执行循环、依赖或命令服务。
- 用户另准 LIVE02、04 各一次原题复验，同一接收方、费用和隔离边界。其他名额不变。
- verify 两项退出 0。环境专项拒绝错误格式后能列目录和读取，关联专项只出现 7、8、0 三条程序回执，变体未启动，独立读取成功，零退出唯一关联第一个目标。npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation、node tests/check-infrastructure.ts 均退出 0。

### S4 回归 · b1cafeaf

候选 b1cafeaf5eb5c582b407a3c1996f6b141f5ff353，树 7c503378b161af870a9890ca877ea5529e1df58c，src 7789df8b89a5ef5ec4e624ca83d79cd1fdfac853，web/src 301a240da7b394c483333e856f2d4e9805aed68d。构建 b09b2c64fc67db62752214ac529410e85249274babcfbc57e05b8fde0baed358。与 0990d1e6 差异仅 local-tools.ts、invocation.ts 和 evals/v5-m6/projects.ts。Node、SQLite、npm 与 Pi 同前。

- [52899331664](https://github.com/NorthAdb/AegisPi/actions/runs/52899331664) attempt 1 全部 12 项成功。PR 13 测试合并 3a7436e2a5cd8572efbd1f2b8c3700262aa174f4，父提交 v5 的 3f246d52 与候选，树相同。S4/b1cafeaf/Windows/CI52899331664-attempt1 留 merge、steps、subchecks 与两份 Watchdog 原始报告。逐 job 核合并提交。Ubuntu 163770000441 与 Windows 163770000510 各 1/1、29/29、43/43，无漏跑，含新增断言、打包仓库和恢复。AA、AA、ABA、ABB、BAA、BAB，单引用 5 与双 B 8，四中断点各三轮，两次重开不新增启动，联合切点 3–6 全覆盖。Ubuntu 163770000484 和 Windows 163770000502 原始 60 对时差排序取第 30、57 项，分别 1.7627/13.1807、2.0825/13.7738 ms，每会话两次请求，无额外调用。
- 本机证据 S4/b1cafeaf/Windows/20261231-candidate。按 104625 相同参数独立空检出安装、构建、quick；node src/index.ts 依次 --initialize-only、--check-installation、--paired-backup、--verify-paired-backup、--restore-paired-backup，恢复到独立空目录。node tests/suites/regression.ts --evidence-dir 指向本轮 regression，regression_53587c78 共 55/55，以上退出 0。Docker download-and-execute 307560 ms。本机 Watchdog 60 对 1.4034/11.8154 ms，原始数据和复算在 regression/watchdog-result.json 与 watch-recalc.txt。continuity 下 node combos.mjs、node ui.mjs --dry 退出 0，四种设置组合和同构建五次合成提交、三次进程正常退出，真实流量零。

### S5 · b1cafeaf 同题复验

证据 S5/b1cafeaf/Windows/20261231-repeat。镜像 c51a2fda，内部 checkProgram 核对同一构建。与首轮逐字节比对两题输入，node quota.mjs、node score2.mjs --test、node work.mjs --dry 和 node freeze.mjs --seal 通过。冻结摘要 321741005473865f2b297e783dc456fad5cc5a0df6a84606ce96b7fab5ec7959。逐题 node preflight.mjs --balance、node work.mjs --live、node reconcile.mjs、node score2.mjs，退出 0。保留自动评分与 audit-1250/audit.mjs 独立复核的不同口径。

- LIVE02 **PASS**。16 次、8617 微美元。两个目录的程序启动 1/1，诊断不同。失败后另轮重读，修改辅助程序解析基准与处理逻辑，写前选择后仅根目录原参数复验 0。未选目标拒绝且未启动。独立边界、非法输入、目录清单和用户答复一致，助手读回唯一产物。kept=false 仍源于辅助程序变化，独立按原始资料逐字节比较通过，并各用一份被改数据验证能拒绝。两次取样合计 1/2。
- LIVE04 **实际功能与交付通过，原操作关联 FAIL**。12 次、3635 微美元。发现入口，原测试实际 1，跨轮重读测试和目标，修改一处，原测试与中间模块字节不变。原参数检查两次 missing_repair 均未启动。独立边界调用和全量发现均真实 0，TAP 原子测试 1 通过、0 跳过，独立遍历 0–1200 通过，答复披露原检查未关联。启动的新命令不能算作原检查后继。离线仅用候选的引用判断做对照，失败后缺中间模块重读时无关联，增加该次重读才有候选。按 ADR-0042 不把失败前读取算成新证据。严格完整链两次均未通过。没有代跑、改题或补发。
- 追加两题合计 28 次，全结，输入 115414，输出 7905，命中 108416，未命中 6998，峰价 12252 微美元。累计 304 次、129041 微美元，供应商余额已核对，金额保留在本地。首轮 4/6 与复验分列，按每题最近证据严格完整链 5/6，跨构建，不是单一候选成绩。
### 双向交付审查

相对正式基线 3f246d52 至 b1cafeaf 共 77 个提交、196 文件（src 52、web 29、tests 38、evals 8、scripts 4、docs 60，另有 CI、工程说明、首页与根包清单及锁）。完整提交索引用 git log --reverse --oneline 3f246d52..b1cafeaf。根依赖清单和锁仅版本号变化。最后两次运行时修复分别覆盖未发送恢复和命令输入、失败检查变体。桌面启动脚本由实际快捷方式单独核验，不依赖构建摘要代证。

| 产品路径 | 调用方与观测 | 范围限制 |
|---|---|---|
| 免重复登录与双击 | manage-local.ps1、desktop-device、desktop 路由和受控浏览器。端口冲突提示、原端口恢复、登记和重开通过 | 首次确认、撤销或失效后需重新核对。实机输入法与睡眠沿用前述证据，按本人裁决免做整机重启 |
| 自主工作与复验 | local-tools、verification、local-operation。单目录和双目录计数、重读与选择，真实原题和补充题见上 | 跨文件原检查缺后继，不能凭任务最终回答补记 |
| 记忆与纠正 | project-fields、project-context、persona、项目详情与背景预览。原构建 UI03 纠正与隔离通过 | 重要决定需确认。自然 168 小时仅发布后补验 |
| 异常和恢复 | FirstChat、ChatView、chat-receipt、task-facts 保留待核键和草稿。request-guard、unsent-recovery、text-continuation 复用 Pi 请求与已提交回答 | 未发送、已释放才可重试，停止与撤权阻断。真实 429、5xx、断流不重发。M07 带零费用证明的正例只在独立模拟验证 |
| 工作模式 | 前台页面、lease、项目授权和 M2。原页独占，15 秒上限，切窗及最小化期间有存活证明才继续 | 无账户级隔离保证。失联、关闭、过期按原规则终止 |
| 文件与 Git | task-review、file-history、git-review、git-pack、本机只读面板。820 条索引与树，松散和打包、缺件与截断，真实浏览器、真实 Git 修改保护 | 命令期间变化不推定作者。历史默认关闭，30 天、实例 256 MiB，不进普通配对备份。FR11 撤销、FR12 轻量保存因并发后写风险各自关闭 |
| 日常界面 | 工作台、任务、项目和文件页。X11 旧版与 2047b68 的四路径点击同为 2/6/7/4，键盘、输入法和睡眠分开核对 | 复用未改界面路径，未证明减少点击。未把旧手测写成新构建全量实走 |

**复用与删减。** Pi Durable 持有输入、调用、回答与运行轨迹，使用原生 read/edit/write 和顺序工具队列，复用模型目录、退避与宿主授权、费用和命令监督。原操作引用免去模型复述原参数；删除直接程序名单的重复判断。没有添加第二套命令执行、请求重试循环、模型 Git 权限或费用系统。隔离取样账本仅用于验收额度。

**判据边界。** 以下按已能核对的证据归类，未全量逐格确认的组保持 BLOCKED。

- V01–07、V09–16 有单双目录、负例、权限、真实进程与恢复分项。V08 已读完整链通过，LIVE04 缺中间重读的对照拒绝有效，但自主任务未完成同参闭环。M01–06、M08–13、M18–20 以受控故障和回执为据，M07 仅模拟。M14–17 联合覆盖写后、选择前、重开和交付。不能从一次成功推算所有模型或所有故障点。
- FR01–10、FR13–18 按 S3、S4 与 LIVE05/06 分项，FR11/12 不开放。UI01–02、04–10、E01–09、F01–08、X01–12 复用各节实际入口与正反例。X04 的受控故障成功不替代真实跨文件任务。F08 保留 kept 误报与人工核算。缺逐格证据不作整组 PASS。Windows 本机、Windows CI、原生 Linux CI、Linux 隔离容器和 WSL 各自列证。未以 CI 替代 Linux 物理图形桌面。E10 受核心实测缺口阻塞。
### b1cafeaf 阶段交付审查

截至两题复验完成，新增 105 次物理请求，输入 393446（命中 368640、未命中 24806），输出 28091，峰价复算 43420 微美元。历史与本次合计 304 次、129041 微美元，原累计预算余 12.870959 美元，滚动日余 4.956580 美元。无未决费用或重置，未追加扩展题。b1cafeaf 的 UI03 五次合成演练通过。S5/b1cafeaf/Windows/20261231-ui 独立模拟验证了专用名额和五次流程，冻结摘要 d5ba6598e5f570902cb339ed2751d58e97648e443295b9b69a5f024e6338fb57。截止此记录尚未在该构建追加 UI03 真实提交，旧构建五次已用。

1. **核心功能未签收。** 已解决首发草稿、桌面无反馈、双目录选择和未发恢复的已知反例。跨文件漏读中间依赖后仍可能以另一条测试完成工作，缺原操作后继。保留该真实反例。不得放宽关联或为取绿重抽。后续验证应在隔离工程先证明跨轮读到中间依赖、未读和错版本的区别，再判断实际修复差异。
2. **正式发行未放行。** 工程候选与合并树已过 CI，仍有上述缺口。安装与回退继续按[同构建配对恢复](../v5/INSTALLATION.md)；旧备份须使用原构建。已更新[试用说明](PREVIEW.md)与[发行说明](../v5/CHANGELOG.md)。当前文档提交仅在本地，不能视作 CI 实测对象。
3. **个人使用不切换。** 保留现有正式实例和私人数据。本轮未合并、打标签、发布、部署或迁移。
### S5 · 跨文件原操作关联修复与回归

用户另准 LIVE04 同题一次、最新构建 UI03 五次。旧名额不重置。历史截止 304 请求、129041 微美元。沿用已批准接收方、档位、合成数据和费用上限。

- **首败与修复。** S4/6492dea1/Windows/20261231-1303，node evals/v5-m6/projects.ts --bridge-only。first 退出 1，漏读中间依赖时已实际写入，期望的拒绝结构不存在。75712778 只在已读文件的有界显式引用中逆向找缺失环节，在写前指出待重读路径。发现记录不能赋予复验资格，不自动开文件。新增关联不能在同轮用于写入。verify 退出 0，实际回执仅初验 1、一次写入、原引用 0。漏读和同轮尝试都未写入。node evals/v5-m6/files.ts 核循环、无关路径、注释和入口版本；npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation、node tests/check-infrastructure.ts 均退出 0。
- **固定候选。** 75712778f4d1eaa4665faf848f2ed7a1265d76ba 树 67eef5078da77534bf1df8d9723df214236ebe0f，src 763f4df61140c7d39d56d37de994e1a6535c2caf、web/src 301a240da7b394c483333e856f2d4e9805aed68d。构建 0e69fc5a12a049976acdf82857cb73eb955dca3b7d0cce1bda829e9bb67b8a33。Node 22.23.5、SQLite 3.54.1、npm 10.9.9、Pi 1.12.0。安装、恢复、真实取样均指向该独立检出。首次推送 curl 52，确认远端仍在 b1cafeaf 后正常追加。
- **CI 首败。** [52906181785](https://github.com/NorthAdb/AegisPi/actions/runs/52906181785) 10/12。Windows 163792424835 和 Ubuntu 163792424887 各 27/43、失败 1、未运行 15，原因是精确匹配旧的重读提示。S4/75712778/Windows/CI52906181785-attempt1 保存失败摘要和合并树。dcc7133a2fbc4a8b3c8296f6651b9f7006fd154f 仅修改 evals/v5-m6/projects.ts 的一处断言，改核失败后重读依赖、另轮编辑与短引用格式，不改变原有行为断言。其余输入与受测产品相同，无需重复本机完整回归。
- **本机 PASS。** S4/75712778/Windows/20261231-final/run.log。隔离检出，根和 web 各 npm.cmd ci --offline --ignore-scripts --no-audit --no-fund，npm.cmd run build --prefix web，node tests/check.ts quick --run，node src/index.ts 分别初始化、检查安装、备份、验证、恢复至另一空目录。node tests/suites/regression.ts --evidence-dir 指向本轮 regression，regression_fb349eb7 共 55/55，以上均退出 0。Docker 沙箱 300367 ms。watch-recalc.txt 独立复算 60 对，增量 p50/p95 为 1.4476/13.5207 ms。
- **远端 PASS。** [草稿 PR 13](https://github.com/NorthAdb/AegisPi/pull/13)，[52907682560](https://github.com/NorthAdb/AegisPi/actions/runs/52907682560) attempt 1，12/12。合并测试 f322fd2301957324848caf32b3b3731057bb2aed 的父提交为 v5 的 3f246d52 与 dcc7133a，树与后者同为 99f6a86e4209574df0e7760857bbdf75cc65f3bb。S4/dcc7133a/Windows/CI52907682560-attempt1，逐作业核实日志中的合并提交。Ubuntu 163797338212、Windows 163797338215 各 1/1、29/29、43/43，零跳过。新增漏读反例确实执行。AA、AA、ABA、ABB、BAA、BAB，单引用 5 和双 B 8，四中断点 0/0/1/1 各三轮、两次重开零新增，联合 3–6 均通过。含打包 Git、T2 及浏览器。Watchdog 原始 JSON 单列，逐对相减排序取第 30、57 项，Ubuntu 163797337775 为 −0.3010/37.0832 ms，Windows 163797338040 为 0.9074/12.1652 ms。各 60 对，每会话恰好两次物理请求，零额外请求。

<a id="final-review"></a>

### S5 交付审查 · 2026-12-31

S5/75712778/Windows/20261231-final，镜像 c8c72c63，checkProgram 与构建身份相符。node quota.mjs、node score2.mjs --test、node work.mjs --dry LIVE04、node ui.mjs --dry、node freeze.mjs --seal 均退出 0。原题与首轮字节相同，冻结清单 18c72139315af5e8ff0c0a93c940767857a400474b41f2d1df56625cf49da3d6。node preflight.mjs --balance 和 node reconcile.mjs 分批检查。DeepSeek 官方 deepseek-flash / high，原披露范围与单笔 319661 微美元上界不变。

- **LIVE04 PASS。** node work.mjs --live LIVE04 一次，node score2.mjs 4，退出 0。先自主探索和读取，声明验证后原程序真实退出 1。第一次编辑被 read_dependency 拦在写前，模型随后实际重读中间模块与目标，另轮只改目标一个条件。混用原参数和引用拒绝，未启动。原命令同参退出 0，唯一后继，内层原测试通过，用户收到结果。只计目标程序两次，另有一次探索。独立原件与额外输出检查、边界遍历和单处修改核对通过。9 次请求，输入 23351，输出 1123，2111 微美元。三次历史取样按顺序为未交付、已改但原操作缺关联、完整通过。
- **UI03 同构建真实接续 PASS。** node ui.mjs --live 退出 0，五次提交分别收到 244、1839、2353、1429、209 字符，物理请求 1/2/3/2/1，合计 6998 微美元。冷开 6511 ms，原答复至冷开答复 25826 ms。三次进程正常退出。纠正先候选再确认，持久化后再次冷开只带新进度，保留限制与偏好。切到另一项目不带原学习资料，偏好仍有效。第 2 条实收保留长度、摘要及标记，未保留全文，其余 4 条可重新核对摘要。独立检查脚本首次因 PowerShell 写文件参数不适用未生成，保留失败日志；改用新文件后 node independent-check.mjs 退出 0，逐笔核对五次交付、治理预留、实际用量和跨项目标记，未重复发送。
- **本次费用。** 两项共 18 次全结，输入 47528（命中 43392、未命中 4136），输出 6332。按[官方峰价](https://api-docs.deepseek.com/quick_start/pricing/)逐笔向上取整合计 9109 微美元，折算人民币峰价 0.06066368 元。S5 全部批次新增 123 次，输入 440974、输出 34423，52529 微美元。连同历史共 322 次、138150 微美元，累计预算余 12.861850 美元，滚动日余 4.947471 美元，供应商余额已核对，金额保留在本地。无未结预留。复算不代替供应商账单。未使用额外预算，未追加扩展题。
- **证据适用范围。** LIVE01、03、05、06 取 0990d1e6，LIVE02 取 b1cafeaf，LIVE04 与本次 UI03 取 75712778。核心首轮 4/6，按每题最新证据 6/6。后续修改涉及共享命令工具，前五题没有在末次构建重抽。通过双端确定性进程、文件、拒绝、恢复与本次真实跨文件用例补证共享路径，不能据此宣称单构建实测 6/6。LIVE07、08、09 各 NOT_RUN。自然 168 小时依约发布后补验。
- **反查。** 3f246d52 至 dcc7133a 共 80 个提交，196 个文件。相对前述七项审查仅增加关联保护、合成工程验证与文档。B04 复用原生读取、既有引用线索及单一任务回执，发现记录只可暂停写入，不能替代重读、直接授权或自行启动。B05 未改变发送与费用边界。B07 原件、打包审阅、加密历史及 FR11/12 关闭条件未变。无需新增运行依赖或修改个人配置。旧实例、旧备份使用原构建。回退不得重放已发生操作。

| 判定 | 审查结论 |
|---|---|
| v5.1 功能 | 六项核心真实任务均已取得通过记录，LIVE04 与同构建 UI03 缺口关闭。七项目标按上文逐路径核对。整版严格签收仍为 BLOCKED，E03、F02、X01/X03 缺原生 Linux 图形桌面切窗、最小化与系统睡眠实测，以及同机不同操作系统账户之间的实际信任隔离验证。原生 Linux CI 的浏览器、冻结和进程退出不能代替这些实机条件。Windows 实际输入法与睡眠沿用既有记录，按本人裁决免做整机重启 |
| v5.1.0 发行 | BLOCKED。工程候选与双端 CI 通过，仍需上述平台证据。FR11/12 按既定裁决关闭，未把未开放能力宣传为通过。最新结果与说明为本地文档提交，未作为新的 CI 对象 |
| 正式个人切换 | 不切换。未使用正式实例、个人数据或真实 Vault。未合并、打标签、发布、部署或迁移。待本人审阅，不重发已完成的真实题 |

<a id="windows-close"></a>

### Windows 交付复核 · 2026-12-31

本人将完整图形桌面验收限定于 Windows，Linux 保留主要功能与工程回归。安全与计费门槛未变。接续时 d29ca58e 工作区、暂存区干净，既有本机回归和真实模型结果已结束。原始记录在隔离目录保留，公开文档去除供应商账户余额。7b93d9e 与 d29ca58e 仅三处金额脱敏不同。产品构建仍为 0e69fc5a…，无新增真实请求。

- **Linux 分项。** S4/d29ca58e/Linux/20261231-desktop。只读镜像装入 75712778 的程序和前端构建，离线安装、checkProgram 与构建摘要核对通过。独立内核 6.12.117、Xorg、Openbox、Chromium 156，网络仅环回。python vm.py desk04 desktop --timeout 100 退出 0。文件管理器双击真实 .desktop，确认执行后首次手工登记，关闭专用浏览器和宿主后再次打开，设备 1、累计会话 1→2，提交及预留均为 0。两个独立普通 UID，登记前后第二个账户各 5 处私有资源拒绝、HTTP 401、管理入口拒绝，不能进入原显示会话。desk01 仅探路，desk02 观察器阻塞、desk03 信号目录权限有误，均保留。此项为虚拟机自动操作。
- **Linux 限制。** power01/02 深度睡眠后客户机重置，power03 定时唤醒超时，power04 的 s2idle 有内核挂起及唤醒记录、计数 0→1。未据此判定在途任务睡眠通过。sleep00 原单项仅支持 Windows，sleep01 隔离辅助文件不可读，sleep02 和 diag01 在不同的授权准备步骤等待超时。按新裁决结束图形专项。切窗、最小化、在途睡眠不列 PASS。临时探针仅留本地，未引入发行依赖或改变主机策略。
- **Windows 反例。** 原测试只有持有人正例及伪造管理证明拒绝，不能证明第二个系统账户的实际结果。沿用测试宿主、同一份合成受保护凭据和后续所有者登录。仅在 GitHub 托管的临时 Windows 作业中运行普通账户对照，其他环境应先拒绝。S4/d29ca58e/Windows/20261231-close，PowerShell 5.1 和 7 语法检查通过，本机直接运行专用脚本退出 1，未创建本机账户。npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation、node tests/check-infrastructure.ts 均退出 0。实际第二账户结论以对应作业为准。

### S4 复核 · 注销后首次输入丢失

- [52921678012](https://github.com/NorthAdb/AegisPi/actions/runs/52921678012) attempt 1，10/12。合并测试 38b39f76，父提交 3f246d52 与 f9718e71，树同后者 424ffffe。S4/f9718e71/Windows/CI52921678012-attempt1 存合并身份、12 份日志的检出和工具链核对结果、两个首败及 Watchdog 样本。Windows 163843044648 与 Ubuntu 163843044314 各 60 对，独立复算 p50/p95 分别为 1.6597/18.0126 和 0.8070/67.9213 ms。Ubuntu 163843044771 通过 1/1、29/29、43/43。
- **首败一。** 163843482678 的 node tests/suites/workspace.ts 退出 1。workspace_d592bf0e 的队列、脱敏、导入、凭据、Docker 清理通过，浏览器恢复已找到登录框，但写入后 20 秒仍未匹配输入值。之后的治理核心未运行。超时诊断改为只显示控件，不含预期输入。保留原值相等断言与时限。
- **独立反例。** S4/f9718e71/Windows/20261231-logout。node tests/browser/settings-refresh.ts 使用真实注销按钮，登录框首次出现即输入合成文本。rapid-first 退出 1。旧页面另建通道发送注销消息，页面的接收通道会再次收到该消息并重建表单。这一时序在 Windows Chrome 可复现，远端首败本身没有记录具体触发时序。
- **修复。** 注销与 401 走同一入口，复用原页面通道收发。其他页面失效时清理本页，禁止反向广播。移除单独的发送函数。npm.cmd run build --prefix web 后，Chrome 159 和 Edge 159 各复验一次，rapid-fixed1 和 rapid-fixed2 退出 0。即时输入保留，旁路只收到一次通知。另一端发送失效后输入清空，旧会话不可用。重新打开无旧草稿，提交与预留均为 0。
- **联验。** 同一隔离证据目录，node tests/suites/workspace.ts --data-dir 指向 workspace-data，--evidence-dir 指向 workspace-evidence，workspace_54d64c9d 退出 0，5/5，Docker 清理通过。真实断线后游标一致，迟到回执只对应一次提交，注销关闭原流并返回 401，失效审批新增邮件 0。npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation、node tests/check-infrastructure.ts 均退出 0。此处是工作区增量，构建已改，完整候选另列。
- **首败二。** 163843044679 通过 1/1、29/29。node tests/runtime/operations.ts 热开已导航，跨账户子进程退出 1，未保存失败阶段。后续 Windows 增量、恢复和浏览器步骤 NOT_RUN。增加分阶段退出码和受限的错误类型、数字诊断，显式加载系统模块，禁止回显命令和子进程正文。本机脚本仍在创建账户前拒绝。上述隔离目录中 node check-child.mjs 退出 0，使用同账户合成样本时识别可解密，子程序退出 24、HTTP 0 次。无效合成字节和模拟 401 对照退出 0、HTTP 1 次。仅验证判据，未据此判断跨账户结果。

### S4 复核 · 账户环境与判据

注销修复 bdbf9dec，受测提交 3660f71ee9c9bfbe53ed947e6d2b4c1fad25039e，树 8e78e5a3624551a021fa93f6a5f0e6572e29074b，src 763f4df61140c7d39d56d37de994e1a6535c2caf，web/src 0d8b6ce3cc06fe0ed37875d7e7b2449755684094。构建 d36196708702ff04b71e1acf1eca3e6079fa5eda8703e770803ce96859230567。本人另准最终修复构建 UI03 五次，不重抽 LIVE。

- [52924518067](https://github.com/NorthAdb/AegisPi/actions/runs/52924518067) attempt 1，合并检出 9ae80b02，父提交 3f246d52 与 3660f71e，树与后者一致。163852729676 的 workspace_a892f4b7 五项全过，凭据命中 0，Docker 清理和治理核心均通过。163852304289 仍在第二账户检查退出 1，无可识别的阶段。未据此推定系统错误码或跨账户读取成功。
- 本机用合成 Win32Exception 复现了原诊断丢失带数字类型的情况。改为白名单阶段名和数字。测试在托管临时机上为新建的测试身份核对内置普通用户组，缺少时仅加入该组，子进程还须证明是该普通用户、不是管理员。无权限则判失败。S4/f9718e71/Windows/20261231-logout 的 diagnostic1、local-guard2、child-control3 记录合成异常、创建前拒绝和同身份对照。node --check tests/runtime/operations.ts、node tests/check-infrastructure.ts 退出 0。本机账户和系统策略未修改。
- 52924518067 最终 11/12。Ubuntu 163852304219 的 1/1、29/29、43/43 及浏览器通过。Windows 与 Ubuntu 各 60 对 Watchdog 独立复算 p50/p95 为 0.3696/13.8074、1.6023/12.7097 ms，额外请求 0。
- [52926744143](https://github.com/NorthAdb/AegisPi/actions/runs/52926744143) attempt 1，11/12。12 个作业均检出 cded52c6，父提交 3f246d52 与 07f4baa5，树 f77648f2。Windows 163859566036 的 1/1、29/29 通过，账户测试在 launch 阶段退出 1，错误 0x80070057，尚未验证第二账户。Ubuntu 163859566101 通过 1/1、29/29、43/43。workspace_f554a8de 五项全过。Windows 及 Ubuntu 各 60 对 Watchdog 独立复算为 1.8252/13.0227、0.2290/7.1616 ms，额外请求 0。两次 CI 证据分别在 S4/3660f71e、S4/07f4baa5 下 Windows/CI加运行号和 -attempt1 的目录中。
- **启动参数反例。** 在 S4/3660f71e/Windows/20261231-final 中用 PowerShell 5.1 只构造旧参数，account-prepare1 测得 4547 字符，超过 [CreateProcessWithLogonW 的 1024 字符上限](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createprocesswithlogonw)。改为调用同一固定文件的独立参数集，并在建户前检查长度。测试数据仍经标准输入。node peer-check.mjs 在本机测得含程序名 154 字符，账户创建入口拒绝 20，身份不符 21、可解原值 24、收到 200 和意外下发 Cookie 分别为 25，模拟 401 对照为 0。仅用当前身份与合成字节。peer-check1 和 node tests/check-infrastructure.ts 均退出 0。实际跨户结果另记。

### S4 · Windows 新装、接续与测试进程回收

证据在 S4/3660f71e/Windows/20261231-final。独立检出 3660f71e，构建 d3619670。Node 22.23.5，SQLite 3.54.1，npm 10.9.9，Pi 1.12.0。以下为本机合成验证，保留每次运行的命令及时间。

- **新装与恢复。** run.log 中根目录及 web 的 npm ci 离线按锁安装、前端构建、node tests/check.ts quick --run 均退出 0。node src/index.ts 分别执行 --initialize-only、--check-installation、--paired-backup、--verify-paired-backup、--restore-paired-backup，使用 empty、pair、restored 三个不同目录，全部退出 0。独立检查最初误设新装本地读取授权为 0，pair-verify1 退出 1。实际为记忆 read 和内置技能 read_body 各 1，恢复后均撤销。node check-restore2.mjs 退出 0，配对两文件摘要与清单相符，执行库还原摘要相符。治理库恢复后新增 snapshot_restricted 审计 1，完整性和外键检查通过。会话、模型披露、连续授权、审批规则、预留与聊天提交均 0。
- **中断。** node tests/suites/regression.ts --evidence-dir regression 通过静态门禁和前 47 项后在工作区组中断，没有总退出码或总报告。原有结果只读。核对完成项时，resume 和 resume2 分别漏计三条 evals、误把带 --app-events 的第二项当重复，两次均在启动测试前退出 1。按原脚本、参数和顺序核实 47 项。4 个已退出容器的挂载都指向这次中断的专属目录，5 个测试卷与它们同一随机标签，均在本次运行时间段创建，未被其他容器使用。node owned.mjs 只调用该标签的原清理入口，复查零残留。
- **接续。** node resume3.mjs 核对清单后按原时限串行执行剩余 8 项，7/8，退出 1。resume-01 中 workspace_50d5aaf4 的连接器、导入、凭据、浏览器恢复及 Docker 清理通过。命中敏感标记 0，5 个容器和 5 个卷清理后余量 0。队列的首个故障宿主启动超过 15 秒，测试已失败但子进程未回收。核对进程路径、父子关系、时间、数据目录及故障点后仅终止该测试子进程。
- **反例与修复。** node queue-timeout.mjs 在原检出推迟合成进程就绪，测试超时后 350 ms 仍存活，最终由探针自身的 22 秒保护退出。改为复用 tests/support/test-host.ts 的就绪校验、进程身份核对与失败回收，移除队列测试的独立解析与停止实现。保留队列 15 秒、演示 30 秒的原门槛。4488ce54 上应用本项测试差异后，node queue-timeout2.mjs 两次退出 0，超时均仍然报错且没有残留。node tests/governance/queue-and-budget.ts、npm run typecheck、node tests/check-infrastructure.ts、node tests/suites/regression.ts --check-foundation 均退出 0。三处崩溃恢复、双击唯一提交、失权及注销后业务帧为 0、跨主体 403 均通过。未变更产品代码。
- **会话。** 独立检出用 node sessions2.mjs、node sessions4.mjs 实走 Chrome 159 和 Edge 159，四次退出 0。最初未打开第二个窄窗口的侧栏，未点到注销。另一项检查错误假定未发送首稿持久化。保留 sessions-chrome01、03 失败记录。纠正后先验证未发送首稿跨视图留在内存、普通对话草稿已写入标签页，再从第二页侧栏点击注销。两页均退出，原会话及草稿清除。换受限身份无原稿、无设置按钮，设置接口 403。390 像素视口实点重试与续写的四种组合，核对费用提示、内存、保存值与重启。提交、模型流量、预留全为 0。

<a id="delivery"></a>

## 2026-12-31 · v5.1.0 最终交付审查

按[收尾矩阵](archive/V5.1-ACCEPTANCE.md#evidence)和[本人调整的平台范围](archive/V5.1-IMPLEMENTATION.md#limits)分别判断。历史批次的阻塞、首次失败及中断保留在原处。本次核对补齐 Windows 跨账户、注销、最终构建恢复、双端工程回归和重开时的请求计数。

| 事项 | 结论 | 依据与适用范围 |
|---|---|---|
| v5.1 核心功能 | **通过** | Windows 日常使用及 Linux 主要功能。四项 P0 和三项 P1 的核心路径有独立证据。LIVE 首轮 4/6，各题最新有效结果跨构建 6/6。最终 UI03 的冷开、纠正和隔离通过，实收四份正文和一张待选择卡。[原脚本超时](#delivery-ui)仍为 FAIL |
| v5.1.0 发行条件 | **在限定用法下就绪，尚未发布** | 可信检出构建、宿主提供静态页面、全新隔离目录、同构建配对恢复。受测工程树 CI 12/12，安装和回退路径已核。保留[依赖公告](#delivery-deps)、两项写回关闭和未测范围。不能外推到对外提供开发服务器、任意模型接入或旧库原地升级 |
| 正式个人切换 | **不放行** | 未使用个人项目、正式实例或真实 Vault。发布后仍须另核实例、凭据、接收方、预算、目录、备份和恢复演练。自然 168 小时接续届时单独记录 |

**候选身份。** [草稿 PR #13](https://github.com/NorthAdb/AegisPi/pull/13) 从 `codex/v5.1.0` 指向 `v5`。工程提交 `c9d181041e004cf0cadf991d56a287c97df7d864`，树 `135e511623e21e4aaa202fa749873d48aa5a6b78`。基线 `3f246d52c0ff19ee8c545814b273020099f69701`。独立新装和最终 UI03 检出 `3660f71ee9c9bfbe53ed947e6d2b4c1fad25039e`，树 `8e78e5a3624551a021fa93f6a5f0e6572e29074b`。两者间仅变更本记录、Windows 账户验证、队列测试及其宿主辅助代码。共同构建 `d36196708702ff04b71e1acf1eca3e6079fa5eda8703e770803ce96859230567`。Node 22.23.5、SQLite 3.54.1、npm 10.9.9、Pi 直接六包 1.12.0。

**反查范围。** 从基线到工程提交共 87 个提交、200 个路径。src 52、web 29、tests 42、evals 8、scripts 4、docs 60，另有工作流、AGENTS、首页及根清单和锁。两套清单与锁只改产品版本。相对 2047b68 的 30 个路径另查桌面脚本、宿主、界面、判题及测试选择。相对 75712778 的产品变化只有 App.tsx、tab-drafts.ts 的注销处理，src 树 `763f4df61140c7d39d56d37de994e1a6535c2caf` 未变，web/src 树为 `0d8b6ce3cc06fe0ed37875d7e7b2449755684094`。完整索引用 `git log --reverse --oneline 3f246d52..c9d18104`，仓库外留有 review/commits.txt、paths-500.txt 和 paths-2047.txt。

### 七项实际路径与验收边界

| 路径 | 核对的行为和证据 | 限制 |
|---|---|---|
| P0 本机打开 | UI01、E03、F01、X01。[登记与重开](#s26)、端口重占提示、锁定、撤销、过期、同机他人拒绝。最后一次关闭受管宿主和浏览器后，原快捷方式直接进入，提交及费用预留 0 | 初次、主动注销、失效或移除信任后须核对身份。按本人裁决以实机睡眠代整机重启，整机重启未实测 |
| P0 通用工作 | UI07、E05、F03、X04、X09。[B04](#s13) V01–05 验单双目录及目标，V06–09 验用途、跨轮实际重读、版本及跨文件依赖，V10–14 验幂等、权限、中断、真实进程和内层失败，V15–16 分开判断复验与交付。漏读中间模块在写前拒绝，补读后仅所选原操作有唯一后继 | 同轮、未选、错选、无关修改、旧权限不能换取复验。原题与补充题各自核算 |
| P0 记忆 | UI03、04、08，E07、F06、X07。[进度和背景](#s25)核原句、手改、确认、撤销、受限来源、6000 字符边界与项目隔离。前端预览、实际出站和冷开后修订相互核对 | 旧版本失权时隐藏相关历史。重要决定须由本人确认 |
| P0 异常与中断 | UI09、E02、E06、F05、X02、05、06、09。[首发](#s11)与普通消息统一核对 202、回包丢失、刷新与迟到回执。保留原键和新草稿，[只读查询](#s12)零重派。B05 实测见下 | 可证未发送且已释放才重试。真实 429、5xx、断流、未知费用或已失权不重发 |
| P1 模式与权限 | UI05、E04、F02、F04、X03。[原页独占](#s21)，三许可八组合、到期、停止、单撤与撤全。切窗和最小化靠原页存活证明，租约上限 15 秒。其他标签、研究和后台不能接管 | 可信前台为本人账户委托。工作目录和进程回收不提供账户隔离 |
| P1 文件与 Git | UI06–07、E08、F06–07、X08–09。[B07](#s31) FR01–06 分开记录直接写入、命令期间观察、本人编辑、未知及结束后变化。FR07–10、18 核索引、真实松散和打包对象。FR13–17 核加密历史、失权、取消、浏览器和逐次显式审阅 | [FR11 单文件撤销、FR12 轻量保存](#s34)各自关闭。确认后外部改写的并发保护仍不能证明，未开放任一写回。历史默认关闭，合资格文本初值 30 天、全实例 256 MiB。到期、容量、损坏及恢复均核对，普通配对备份不带可选正文 |
| P1 日常操作 | UI02、04、10，E09、X10–11。[四条路径](#s35)和真实按钮、快捷键、搜索、中文输入、窄屏、任务定位、例程取消、设置与接收方切换。注销后立即输入、另一页退出和身份切换另测 | 同口径打开、学习、开发、日常点击数与 v5.0 均为 2/6/7/4，未证明减少点击。未变路径沿用原实测，未重做全部人工操作 |

**复用。** Pi Durable 负责运行、输入、工具队列、已提交回答与 onYield。继续使用 Pi 的 read/edit/write、模型目录、思考档和退避计算。宿主保留 [ADR 0042–0046](../adr/README.md#v51) 规定的原任务回执、M2、披露和预算。合并重复读取及程序判断，原操作引用复用已核参数。删除注销的第二个广播发送入口、队列测试自建的就绪解析和进程回收。无第二套执行、调度、费用或恢复系统，未给模型新增 Git 权限。

### 最终工程与实机证据

后文相对隔离验收根。Windows 本机记录在 `S4/3660f71e/Windows/20261231-final` 及 `S4/c9d18104/Windows/20261231-close`，下文 review 属后者。CI 原证在各候选的 Windows/CI加运行号和 -attempt1 目录，按作业区分实际平台。

- **E01、E10、F07–08、X12。** 上节两套离线安装、quick、空目录初始化、检查、备份、验包、还原与独立核对通过。保留错构建、篡改、缺件及中断反例。恢复不复活会话、登记、委托和模型披露。退回时停用新实例，原程序只配原目录或原构建备份，未决动作不重放。见[安装与恢复](../v5/INSTALLATION.md#普通重启和恢复)、[试用说明](PREVIEW.md)、[发行说明](../v5/CHANGELOG.md)。
- **Windows 本机回归。** 前 47 项中断，无总退出码。接续 7/8，队列测试超时后残留进程，故障复现及两次强制超时反例见上节。c9d18104 的 `node tests/browser/workflow-demo.ts` 用时 108803 ms，原时限 120000 ms。`node tests/suites/workspace.ts` 的 workspace_a75f5b61 为 5/5，敏感标记 0，清理 5 容器、5 卷后无残留。两项退出 0。首次汇总因 LF 与 CRLF 原始摘要不同失败。核 Git 对象 688956d3 和各自字节后，`node rollup2.mjs` 退出 0，combined-evidence.json 记录**分段合计 55/55**，保留原中断和首败。
- **注销、账户与桌面。** bdbf9dec 修复注销通知回送本页清空随后输入。3660f71e、07f4baa5 定位第二账户测试，4488ce54 将启动参数从 4547 缩至 154 字符。[52935863984](https://github.com/NorthAdb/AegisPi/actions/runs/52935863984) 第 1 次 12/12，合并测试 71bfbbaf，树 e1abd348。Windows 163889757302 首次完成真实普通第二账户对照，DPAPI 拒绝、HTTP 401，无 Cookie、新会话、提交或预留，原账户随后 200。最终 CI 复过。只在托管临时机建测试账户。本机 desktop-01 用 PowerShell 5.1 执行 `-NoProfile -NonInteractive -File desktop.ps1`，错误端口可见提示，真实 Shell 打开后 14.7 秒出现登记框，登记及免口令重开通过，退出 0。
- **平台。** Windows Chrome 和 Edge 159 注销、窄屏和四种恢复设置通过。实窗最小化 18019 ms、切换到 Edge 18250.77 ms，沿用[真人输入法与睡眠](#sleep-pass)，睡眠约 31 秒后首查拒绝旧租约。原生 Linux 主要功能、权限、浏览器和进程组见 CI。此前 Linux 隔离图形机已验证双击与另一账户拒绝，切窗、最小化和在途睡眠未完整通过，按本人裁决不再列为硬门槛。WSL07 历史中断 143，本候选未单跑。Docker 工作区、隔离清理及生命周期按独立组核算。

**[GitHub Actions 52938370246](https://github.com/NorthAdb/AegisPi/actions/runs/52938370246) 第 1 次执行，12/12。** 合并测试 `4b974b31eb579860a76ab4840e5a07cda8cc68f1`，父提交依次为上述 v5 基线、工程提交，树同 c9d18104。核对 PR、全部 checkout、作业步骤、工具版本、参数及子项，留存 merge.txt、result.json、jobs.json、pr-close.json、两端作业摘要和命令摘录。只使用合成数据。

- Windows 2022 作业 163898096837、Ubuntu 原生作业 163898096746 分别执行 `node tests/check.ts <组> --run`，v5-m0 1/1、v41 29/29、v5-ci 43/43。核对四个显式 `--browser`、Linux `code-mode.ts --limits`、两端管理、SDK、在途撤权及恢复。另核工作区 workspace_04ee7105 5/5、Docker 清理隔离、研究与关注、兼容组 20/20。
- 双端 T2-A–G 逐项核对。A 核对 Node 初次真实 TAP 失败、两次成功及跳过、掩盖、假成功反例。B 核 TypeScript 构建与实际产物，C 核 Python 及独立解释器，D 核 Java 编译与执行，E 核 Git，F 核非 Git 目录，G 核版本、缺件、同名遮盖及包装程序。Python 单目录原参数及引用均 AA，双目录 ABA、ABB、BAA、BAB，分别恰好 2 和 3 次目标启动。四个中断点各三轮，启动数 0/0/1/1，联合断点 3–6 重开两次无新增。页面刷新、离线、冻结至检测失联实测 Windows 93/80/14661 ms、Ubuntu 79/78/14660 ms。
- `node tests/runtime/git-scale.ts` 在 820 条索引、820 条树记录上核松散及打包对象。原件和索引不变，缺件及损坏安全拒绝。普通预览零启动。本人显式审阅时 Windows ETW 对照有效，受控 Git 一次、Git 子进程和网络均为 0。Ubuntu 独立观察 50 个事件，单进程无网络。Windows 日志中独立跟踪带 Windows 前缀，通用文本匹配未命中，已在 extra.json 核实实际对照及结果。模型无此入口。

| Watchdog 独立复算 | 完整对数 | 增量 p50 / p95（ms） | 额外请求 |
|---|---:|---:|---:|
| Windows 本机，combined-evidence.json | 60 | 0.8741 / 13.5880 | 0 |
| Windows CI 163898096863 | 60 | 0.0800 / 13.8908 | 0 |
| Ubuntu 24.04 CI 163898096472 | 60 | 7.2631 / 246.7330 | 0 |

每个会话恰好两次物理请求，原限值 250 / 1000 ms。保留两端原始 watchdog 作业样本与 watch-recalc.json。上轮 4488ce54 两端各 60 对，分别 1.0168 / 11.1151 和 1.0352 / 6.7004 ms，单列留档。

### B05 自动恢复与中断复算

- [M01–10](#s22)、M18、M20 对照普通步骤、预留释放、停止撤权、跨日、迟到用量、价格和开关。两开关默认关闭。每逻辑请求额外最多 2 次，原任务合计最多 4 次。Pi 退避为 2、4 秒，即使每次按 4 秒计算，计划等待也仅 16 秒，低于 60 秒上限。SDK 与 Durable 通用重试关闭。M07 有可信零费用证明的 429 仅合成对照，真实供应商不开放。普通压缩、研究、Worker、MCP、探测和历史重放无新增资格。
- [M11–13](#s23) 只允许已提交、已结账且无工具影响的纯文本长度截断续一次，续写无工具。M03 的 2+1+1 后拒绝第 5 次由 `node tests/runtime/unsent-recovery.ts` 验证。补充 `node combo-1.mjs` 四组退出 0。两次未发释放后成功并续写共发 2 笔，若续写未发则总计 1 笔。已用 3 或 4 次自动追加且有工具影响均拒绝续写。**第 4 次恰为续写未作为成功用例运行**。现行 text-continuation 仅允许一个输入、单一生成且无工具，单一生成最多先重试两次，续写本身不再重试，故这一排列不可达。保留判据差异，不为造例放宽资格。
- [M14–17](#s24) 将模型故障与写前选择、写后复验、结果提交、交付和失联联合计数。复验事实不证明结果送达，未决写入不重做，后续外部编辑使旧验证不再代表当前字节。
- **M19 追加验证。** review/m19 在独立检出用环回替身和实际宿主子进程。外部观察钩子在指定点以 86 退出，不改仓库。分别执行 `node cut1.mjs`、`node cut2.mjs`，参数及原始状态见 cuts1/2.log 和各点目录。8 个位置各 2 轮，合成服务累计收到 18 笔。独立 `node audit1.mjs` 按命中位置、服务端计数、Pi 已提交内容、宿主回执及账本逐一核对，32 次重开、96 次读取，新增请求、工具、用户输入和重复正文均为 0。每次只读到一个原用户输入。
- **并发重开。** 决策中和续写已到达这两点另用 `node cut3.mjs` 各 2 轮。恢复宿主持锁时再启动竞争宿主，4 次均为 InstanceLockBusyError，前后账本、任务和命令状态相同。新增 8 次正常重开和 24 次读取，零重发。`node audit2.mjs` 和前述各父程序退出 0。summary.json、races.json 保存原始文件摘要和逐项复算。表内 HELD 均为合成实例刻意保留的未决预留。

| M19 中断处 | 每轮实际到达 | 重开后账本 | 可读正文 |
|---|---:|---|---|
| 首笔预留、首笔到达 | 0、1 | 各 HELD | 无 |
| onYield 已结账、正文未提交 | 1 | SETTLED | 无，未补造 |
| 已提交后决策中、续写发送前核权 | 各 1 | SETTLED | 原文一次 |
| 续写预留、续写到达 | 1、2 | SETTLED 加 HELD | 原文一次 |
| 续写已完成 | 2 | 两笔 SETTLED | 原文及续写各一次 |

<a id="delivery-ui"></a>

### S5 同构建 UI03 与真实取样

证据 `S5/3660f71e/Windows/20261231-final-ui`。最终构建的 5 次提交名额全部使用。配置 1f8252a0，官方 api.deepseek.com、deepseek-flash、high，仅原定合成材料。实际模型、地址、思考档、上下文、价格与可用额度由 `node native-contract.mjs`、`node quota.mjs`、`node preflight.mjs --balance` 和 `node reconcile.mjs` 分次核实。每次物理发送前沿用 319661 微美元上界，UI03 单次提交 0.80 美元、核心每题 1.50 美元、日 5 美元、累计 13 美元，未扩额。

1. **冻结与首败。** 首版独立判题漏拒 5 个异常样本。修正后 1 正 13 反均符合预期，`node ui.mjs --dry` 合成 5/5。`node freeze.mjs --seal` 后清单 SHA-256 为 `82a86880cc0699164090bfef6896b8875853fb68b589a8b6dc1576b83f989572`。真实 `node ui.mjs --live` 第一份正文 244 字符。冷开 6422 ms 后新对话在 29055 ms 产生四选一的 ask_user_decision，卡片含正确下一步和限制。脚本仅等待终态正文，570 轮轮询、585272 ms 后退出 1。保留 decision-01/first-stop。原 `node independent-check.mjs` 仍退出 1，缺第二份正文与预期完成记录，**五份正文判题 FAIL**。
2. **只读核对和停止。** 不更改原判题与输入。decision-01 先分别运行 `node restore.mjs --synthetic` 与 `--cards`，再以 `node verify.mjs` 核续测清单 `529ddfaf7763598e6ffd2e111b04a2b0352bdb78068f8e44c2aa546df610c249`。`node restore.mjs --check` 用同实例重开，两次读回原卡，与持久化记录相符。经正式停止入口结束该任务，ABORTED、卡片 CANCELLED。没有代选、补写 finish 或重发。首次核账误取不存在的时间字段，`node account2.mjs --audit` 和 `--close` 按实际顺序、TLS 成功、用量和宿主 SETTLED 核实后，在原取样槽结算 2026 微美元，之前 51 条不变。
3. **只发送剩余三次。** `node restore.mjs --remaining` 退出 0。第 3 次原对话纠正形成候选，明确确认后项目修订 5→6、下一步版本 1→2。第 4 次新进程、新对话得到新进度与限制，未沿用旧值。第 5 次切换项目后只留适用偏好。三份正文 1527、1331、288 字符。全部 4 份正文即时回读摘要相符，5 个宿主正常退出，1 次交互停在用户选择。
4. **独立复核。** Chrome 159 合成选择卡实点，初始四项均未选，选择后操作启用，未提交。真实历史浏览器检查首次误设改版后仍能读旧来源。browser-02 的 `node receipts.mjs` 确认两段旧来源已失效，接口各报 1 个来源撤销，页面脱敏，无过期卡片。新两段可读且摘要相符，前后 7 张表及请求摘要未变化。`node audit1.mjs` 核原始卡片、正文、出站、冷开时序、持久化版本和费用，15 个异常样本均拒绝。**按[UI03 产品判据](archive/V5.1-ACCEPTANCE.md#ui)短时记忆、纠正和隔离通过**。此判据检查当前决定和实际披露。第 2 次交互没有最终正文，不计为完整回答，不以补充检查覆盖原脚本结论。

**实际样本。** [LIVE01、03、05、06](#s5) 取 0990d1e6。原始 Python 独立完成调查、首次声明、非零退出、诊断、跨轮重读、有效修改、唯一同参零退出、额外边界与非法输入，原件、产物和客户端答复相符。03 为新留出首次计分。05 核非 Git 原件与合计，06 核用户暂存、未暂存和未跟踪内容。LIVE02 首轮漏交付，b1cafeaf 同题复验通过，辅助程序变化导致 kept 误报，原始资料另按字节及反例复核。LIVE04 先未找到入口，再缺中间依赖重读，最终 [75712778 同题复验](#final-review) 实际补读后唯一同参 1→0，收到结果。后续共享逻辑以双端确定性测试核对，最终产品仅变更注销前端，新构建补 UI03，未重抽前六题。LIVE07 Java、LIVE08 修改后中断、LIVE09 跨语言新留出各 **NOT_RUN**，无追加扩展题授权。

**费用独立复算。** 最终 UI03 每次提交实际请求 1/2/2/2/2，按取样时[官方价格](https://api-docs.deepseek.com/quick_start/pricing/)逐笔峰价计算为 380/2026/2253/1699/691 微美元，共 7049 微美元。输入 22897（命中 20736、未命中 2161），输出 5227（含推理 2328）。供应商余额已于取样前后核实，具体金额只留本地。下表为峰价估算，实际扣款以供应商账单为准。

| 取样批次 | 物理请求 | 峰价微美元 |
|---|---:|---:|
| S5 前历史 | 199 | 85621 |
| 0990d1e6 首轮及 UI03 | 77 | 31168 |
| b1cafeaf 同题复验 | 28 | 12252 |
| 75712778 跨文件及 UI03 | 18 | 9109 |
| 3660f71e 最终 UI03 | 9 | 7049 |
| 累计 | **331** | **145199** |

S5 共 132 次，输入 463871（命中 432768、未命中 31103），输出 39650，59578 微美元。历史 Token 口径保留原记录。收账时真实未知、在途及未结预留均为 0，累计预算剩 12.854801 美元，滚动 24 小时剩 4.940422 美元。余额不新增取样授权。

<a id="delivery-deps"></a>

### 依赖公告与停止位置

review/deps-01 的 `node lookup.mjs 01` 在隔离副本对两套锁分别执行 `npm audit --package-lock-only --ignore-scripts --json`，两次 audit 均退出 1。以下为当次审计的包级最高严重度及代表性公告。

| 锁定包 | 级别 | 适用范围及本次检查 |
|---|---|---|
| [Vite 6.2.0](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) | 严重 | Web 开发工具。勿对外提供开发服务器，使用宿主提供的静态 web/dist |
| [PostCSS 8.5.3](https://github.com/advisories/GHSA-r28c-9q8g-f849) | 高 | 前端构建仅处理可信检出，不把待审阅项目的样式表或源映射混入构建 |
| [ws 8.23.0](https://github.com/advisories/GHSA-25qv-j4h4-x525) | 高 | 间接依赖。核对实际模型 HTTP 路径和升级监听，未证明所有可选供应商、所有传输均不受影响 |
| [Hono 4.13.22](https://github.com/advisories/GHSA-fchq-xxfc-3c5m) | 低 | 本次使用 Node 服务入口，未使用所涉 AWS Lambda 适配器 |

`node transport1.mjs` 退出 0，隔离静态页面、登录、合成模型与快照共观察 4 次 HTTP 请求，升级监听和升级均为 0。保留原公告，未以一条路径的结果宣称消除漏洞。依任务书冻结版本与依赖图，未运行自动修复。若要变更锁或扩展到其他部署方式，须另核对应依赖、边界和构建。

**2027-01-01 风险处置。** 维护者决定 v5.1.0 暂缓以上四包的修复，保留锁和公告。隔离展示只使用可信源码构建的静态页面，不启动 Vite 开发服务器，即便只监听环回也不例外。Windows 另见[开发服务器编辑器中间件的认证泄露公告](https://github.com/advisories/GHSA-v6wh-96g9-6wx3)。限定用法不能消除依赖风险。若开放网络访问、改变构建输入来源或使用其他传输与适配器，应先重新评估适用性。

**文档复核。** 8 个文件涉及 264 个本地链接，其中 144 个带锚点。首次公开内容扫描把 https 末尾的 s 识别为盘符。增加盘符词边界后，`node delivery2.mjs pre` 核链接、摘要、CI 与原始计数通过。`node tests/check-infrastructure.ts`、`node tests/suites/regression.ts --check-foundation` 均退出 0。

**停止位置。** 最新交付记录只改文档，与受测工程提交分列。PR 保持草稿。本轮不合并、不更改默认分支、不打标签、不发布、不部署、不迁移个人数据。保留所有首败与独立证据，等待本人审阅。

<a id="release-prep"></a>

## 2027-01-01 · 发行准备与证据复用

本阶段只更新文档、归档和合成截图。工程基线仍为 `c9d18104`，构建仍为 `d36196708702ff04b71e1acf1eca3e6079fa5eda8703e770803ce96859230567`。沿用上节已列出的工程实测与真实模型取样，不增加付费请求。候选提交、远端合并测试树和对应的运行编号由 [PR #13](https://github.com/NorthAdb/AegisPi/pull/13) 与[检查记录](https://github.com/NorthAdb/AegisPi/pull/13/checks)关联。前文的运行号只代表当时的受测提交。

**公开示例。** Windows 隔离检出 `3660f71e` 与工程基线的产品构建和这两项测试相同。按首页运行 `node tests/governance/task-facts.ts`、`node tests/runtime/first-chat-recovery.ts`，退出均为 0。后者子进程按预设退出 73，重放返回 409，没有新增会话或费用预留。使用同一检出的静态前端、临时浏览器和合成数据拍摄两张界面图。学习示例的两次模型请求均由本机脚本回答，另查项目记录已更新。Git 示例首次在验收目录中申请预览被拒绝。改用独立普通练习目录后，已暂存和未暂存的两处修改均可见，索引字节不变，模型请求为零。

**归档。** `1d46a7a3` 将八份方案、评审、任务书和判据移到[研发档案](archive/README.md)。比对迁移前后的正文和引用，保留原记录位置和历史成绩。旧版评审中仅本机可读的链接改到对应历史提交。安装指南区分日常启动与离线还原，旧版安装指引固定到该版标签。

**停止位置。** 本阶段保留四项依赖风险和两项写回关闭的限制。草稿待审阅。合并、标签、发行、部署与正式个人切换均未在本阶段执行。
